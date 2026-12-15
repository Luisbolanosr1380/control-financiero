'use client';

/**
 * TARIFARIO · DETALLE de una empresa: encabezado con KPIs propios (incluye
 * tarifas estancadas y desde cuándo no se le revisa precio), "Aprobar todas
 * las de este cliente" (lote: pendientes con monto; las Q0 quedan fuera;
 * confirmación en línea, sin diálogos del navegador) y la matriz scoped al
 * NIT con todo lo del listado (alta, edición inline con motivo, histórico).
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { I } from '@/components/common/icons';
import { usePuede } from '@/components/auth/permisos';
import { aprobarTarifasPorNitAction } from '@/app/(app)/tarifario/actions';
import { esSinTarifa } from '@/lib/tarifario/canon';
import type { Tarifa } from '@/lib/tarifario/lookup';
import { aprobablesDe, semaforoDe } from '@/lib/tarifario/resumen';
import { fechaDesdeTexto, precioDesdeMasAntiguo, type AntiguedadPrecio } from '@/lib/tarifario/antiguedad';
import { TarifasTabla } from './tarifas-tabla';
import { GenerarTarifas } from './generar-tarifas';
import { CambiarNitModal } from '@/components/clientes/cambiar-nit-modal';
import { PaquetesSection } from '@/components/paquetes/paquetes-section';
import type { Paquete } from '@/lib/paquetes/paquete';

interface Props { nit: string; tarifas: Tarifa[]; antiguedad: Record<string, AntiguedadPrecio>; umbralMeses: number; /** 034: paquetes prepagados del cliente */ paquetes?: Paquete[]; hoy?: string }

export function EmpresaDetalle({ nit, tarifas, antiguedad, umbralMeses, paquetes = [], hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guatemala' }) }: Props) {
  const router = useRouter();
  const puede = usePuede();
  const puedeAprobar = puede('catalogos');
  // 023: "Cambiar NIT" por NIT (también sirve para tarifas huérfanas en un NIT sin cliente); al aplicar, navega al NIT nuevo.
  const puedeCambiarNit = puede('emitir_factura');
  const [cambiandoNit, setCambiandoNit] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [generando, setGenerando] = useState(false);
  const [busy, setBusy] = useState(false);
  const activas = tarifas.filter(t => t.activo);
  const razonSocial = tarifas.find(t => t.razonSocial)?.razonSocial ?? '';
  const sinTarifa = activas.filter(t => !t.noAplica && esSinTarifa(t.monto)).length;
  const noAplican = activas.filter(t => t.noAplica).length;   // 045
  const aprobables = aprobablesDe(tarifas);
  const aprobadas = activas.length - sinTarifa - aprobables.length - noAplican;
  const sem = semaforoDe({ pendientes: aprobables.length, sinTarifa });
  const conPrecio = activas.filter(t => !esSinTarifa(t.monto)).map(t => antiguedad[t.id]).filter((a): a is AntiguedadPrecio => !!a);
  const estancadas = conPrecio.filter(a => a.estancada).length;
  const precioDesde = precioDesdeMasAntiguo(conPrecio);

  const aprobarTodas = async () => {
    setBusy(true);
    try {
      const r = await aprobarTarifasPorNitAction(nit);
      if (r.ok) { toast.success(r.mensaje); setConfirmando(false); router.refresh(); } else toast.error(r.error);
    } finally { setBusy(false); }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div style={{ fontSize: 12, marginBottom: 4 }}><Link href="/tarifario" style={{ color: 'var(--ink-3)', textDecoration: 'none' }}>← Tarifario</Link></div>
          <h1 className="page-title">{razonSocial || `NIT ${nit}`}</h1>
          <div className="page-subtitle"><span className="num">NIT {nit}</span> · precios sin IVA por tipo de prueba, categoría y territorio.</div>
        </div>
        <div className="page-actions">
          {puedeCambiarNit && !confirmando && <button className="btn btn-ghost" onClick={() => setCambiandoNit(true)} data-accion="cambiar-nit" title="Corregir el NIT de estas tarifas y del cliente, su mapeo, expedientes y detalles, de una sola vez"><I.Refresh size={13} /> Cambiar NIT</button>}
          {puedeAprobar && !confirmando && !generando && <button className="btn btn-secondary" onClick={() => setGenerando(true)} data-accion="generar-tarifas"><I.Plus size={13} /> Generar tarifas faltantes</button>}
          {puedeAprobar && !confirmando && (
            <button className="btn btn-primary" disabled={aprobables.length === 0 || busy} title={aprobables.length === 0 ? 'No hay tarifas pendientes con monto' : undefined} onClick={() => setConfirmando(true)}>
              <I.Check size={13} /> Aprobar todas las de este cliente{aprobables.length ? ` (${aprobables.length})` : ''}
            </button>
          )}
        </div>
      </div>

      {generando && <GenerarTarifas nit={nit} razonSocial={razonSocial} modo="tarjeta" />}
      {cambiandoNit && <CambiarNitModal objetivo={{ nitViejo: nit }} nitActual={nit} nombre={razonSocial || `NIT ${nit}`} onClose={() => setCambiandoNit(false)} onHecho={r => router.push(`/tarifario/${encodeURIComponent(r.nitNuevo)}`)} />}

      {confirmando && (
        <div role="alertdialog" aria-label="Confirmar aprobación en lote" className="card" style={{ marginBottom: 14, borderColor: 'var(--olive)' }}>
          <div className="card-pad" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
            <div style={{ flex: 1, minWidth: 280, lineHeight: 1.45 }}>
              Se aprueban <strong>{aprobables.length}</strong> tarifa{aprobables.length === 1 ? '' : 's'} pendiente{aprobables.length === 1 ? '' : 's'} de <strong>{razonSocial || nit}</strong> con tu usuario y la fecha de hoy.
              {sinTarifa > 0 && <> Las <strong>{sinTarifa} en Q0</strong> quedan fuera: sin tarifa definida no se aprueba.</>}
            </div>
            <button className="btn btn-ghost" onClick={() => setConfirmando(false)} disabled={busy}>Volver</button>
            <button className="btn btn-primary" onClick={() => void aprobarTodas()} disabled={busy}>{busy ? <><I.Refresh size={13} /> Aprobando…</> : 'Confirmar aprobación'}</button>
          </div>
        </div>
      )}

      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(5, 1fr)', marginBottom: 14 }}>
        <div className="kpi"><div className="kpi-label">Tarifas activas</div><div className="kpi-value">{activas.length}</div><div className="kpi-delta"><span className="vs">{tarifas.length - activas.length} inactivas</span></div></div>
        <div className="kpi"><div className="kpi-label">Aprobadas</div><div className="kpi-value">{aprobadas}</div><div className="kpi-delta"><span className="vs">gobierno: aprobado por / en</span></div></div>
        <div className="kpi"><div className="kpi-label">Pendientes de aprobación</div><div className="kpi-value" style={{ color: aprobables.length ? 'var(--burnt, #b5651d)' : undefined }}>{aprobables.length}</div><div className="kpi-delta"><span className="vs">con monto, sin aprobar</span></div></div>
        <div className="kpi"><div className="kpi-label">Sin tarifa (Q0)</div><div className="kpi-value" style={{ color: sinTarifa ? 'var(--wine)' : undefined }}>{sinTarifa}</div><div className="kpi-delta"><span className="vs">{sem === 'rojo' ? 'falta pactar precio' : sem === 'amarillo' ? 'solo falta aprobar' : 'todo al día'}</span></div></div>
        <div className="kpi" data-kpi="estancadas"><div className="kpi-label">Estancadas (&gt; {umbralMeses} meses)</div><div className="kpi-value" style={{ color: estancadas ? 'var(--wine)' : undefined }}>{estancadas}</div><div className="kpi-delta"><span className="vs">{precioDesde ? `precio sin revisar desde ${fechaDesdeTexto(precioDesde)}` : 'sin dato de antigüedad'}</span></div></div>
      </div>

      {/* 034: paquetes prepagados del cliente */}
      <PaquetesSection nit={nit} razonSocial={razonSocial} tarifas={tarifas} paquetes={paquetes} hoy={hoy} />

      <TarifasTabla disponible tarifas={tarifas} nitFijo={nit} razonSocialFija={razonSocial} antiguedad={antiguedad} umbralMeses={umbralMeses} />
    </div>
  );
}
