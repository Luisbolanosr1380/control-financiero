'use client';

/**
 * POR FACTURAR · INTERMEDIARIO de forma A (040): la empresa de la Agenda trae el negocio pero cada expediente lo paga
 * una empresa distinta (Cibus, Grupo Apolo). Acá se elige QUIÉN PAGA cada expediente:
 *  · `IntermediarioBanner`: qué es, cuántos faltan y «Aplicar sugerencias» para todos a la vez;
 *  · `QuienPagaCelda`: la columna de la tabla (el cliente asignado, la sugerencia por nombre o «Elegir…»);
 *  · `QuienPagaDialogo`: buscador de clientes y «Crear cliente» con el nombre del expediente prellenado.
 * Al asignar, el sistema lo recuerda para el próximo expediente del mismo proveedor. Sin diálogos del navegador.
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { I } from '@/components/common/icons';
import { usePuede } from '@/components/auth/permisos';
import { aplicarSugerenciasPagadorAction, asignarPagadorAction, quitarIntermediarioAction, quitarPagadorAction } from '@/app/(app)/por-facturar/actions';
import { ModalClienteForm } from '@/components/clientes/modal-cliente-form';
import { buscarClientes } from '@/lib/clientes/buscar';
import { etiquetaOpcionCliente } from './etiqueta-cliente';
import type { ClienteSlim, GrupoDetalle } from '@/lib/db/facturacion-agenda';

type Pagador = NonNullable<GrupoDetalle['pagadores']>[string];

export function IntermediarioBanner({ datos, puede }: { datos: GrupoDetalle; puede: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirmarQuitar, setConfirmarQuitar] = useState(false);
  const sugeridos = Object.keys(datos.sugerenciasPagador ?? {}).length;
  const porAsignar = datos.intermediario?.porAsignar ?? 0;
  const aplicar = async () => {
    setBusy(true);
    try {
      const r = await aplicarSugerenciasPagadorAction(datos.empresaIdExterno);
      if (r.ok) { toast.success(`${r.asignados} expediente${r.asignados === 1 ? '' : 's'} con quién paga (${r.detalle}) · ${r.reclasificados} re-resuelto${r.reclasificados === 1 ? '' : 's'}`); router.refresh(); } else toast.error(r.error);
    } finally { setBusy(false); }
  };
  const quitar = async () => {
    setBusy(true);
    try {
      const r = await quitarIntermediarioAction(datos.empresaIdExterno);
      if (r.ok) { toast.success(`"${datos.nombreExterno}" ya no es un intermediario · ${r.reclasificados} expediente(s) re-resueltos`); router.push('/por-facturar'); } else toast.error(r.error);
    } finally { setBusy(false); setConfirmarQuitar(false); }
  };
  return (
    <div className="card" role="region" aria-label="Intermediario" data-intermediario-banner style={{ borderColor: porAsignar ? 'var(--wine)' : 'var(--olive)', marginBottom: 14 }}>
      <div className="card-pad" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
        <div style={{ flex: 1, minWidth: 300, lineHeight: 1.45 }}>
          <strong>{datos.intermediario?.nombre} es un intermediario:</strong> trae el negocio pero no paga. Cada expediente lo paga la empresa que viene en su nombre, con su propia factura.
          {' '}{porAsignar ? <>Elegí en la columna <strong>Quién paga</strong> a qué cliente se factura cada uno; el sistema lo recuerda para la próxima vez.</> : <>Todos los expedientes tienen quién paga.</>}
          <div className="cell-mute" style={{ fontSize: 12, marginTop: 2 }}>Se factura desde el grupo de cada cliente que paga (link en la columna). Es solo para identificar quién generó el negocio: no hay comisión.</div>
        </div>
        {puede && sugeridos > 0 && <button className="btn btn-primary" onClick={() => void aplicar()} disabled={busy} data-accion="aplicar-sugerencias">{busy ? <><I.Refresh size={13} /> Aplicando…</> : <><I.Check size={13} /> Aplicar sugerencias ({sugeridos})</>}</button>}
        {puede && (!confirmarQuitar
          ? <button className="btn btn-ghost" style={{ fontSize: 12 }} onClick={() => setConfirmarQuitar(true)} disabled={busy} data-accion="quitar-intermediario">No es intermediario</button>
          : <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12 }}>Vuelve al mapeo de la empresa. ¿Seguro? <button className="btn btn-secondary" style={{ fontSize: 12 }} onClick={() => void quitar()} disabled={busy} data-accion="confirmar-quitar-intermediario">Sí, quitar</button><button className="btn btn-ghost" style={{ fontSize: 12 }} onClick={() => setConfirmarQuitar(false)} disabled={busy}>No</button></span>)}
      </div>
    </div>
  );
}

/** Columna «Quién paga» de un expediente de forma A. */
export function QuienPagaCelda({ idExterno, nombre, pagador, sugerido, bloqueado, puede, onElegir }: { idExterno: string; nombre: string; pagador?: Pagador; sugerido?: ClienteSlim; /** ya facturado o fuera del flujo: solo lectura */ bloqueado: boolean; puede: boolean; onElegir: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const aceptar = async () => {
    if (!sugerido) return;
    setBusy(true);
    try {
      const r = await asignarPagadorAction({ idsExternos: [idExterno], clienteAppId: sugerido.id });
      if (r.ok) { toast.success(`${nombre || idExterno} → ${sugerido.name} · ${r.reclasificados} expediente(s) re-resuelto(s)`); router.refresh(); } else toast.error(r.error);
    } finally { setBusy(false); }
  };
  if (pagador) return (
    <div data-quien-paga={pagador.nit} data-por={pagador.por}>
      <Link href={`/por-facturar/${encodeURIComponent('n-' + pagador.nit)}`} className="cell-strong cell-ellipsis" style={{ textDecoration: 'none', color: 'var(--ink)' }} title={`Facturar desde el grupo de ${pagador.nombre}`}>{pagador.nombre} →</Link>
      <span className="cell-mute num" style={{ fontSize: 11, display: 'block' }}>NIT {pagador.nit}{pagador.por === 'alias' ? ' · recordado' : ''}{puede && !bloqueado ? <> · <button type="button" onClick={onElegir} style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', color: 'var(--ink-3)', textDecoration: 'underline', fontSize: 11 }} data-accion="cambiar-pagador">cambiar</button></> : null}</span>
    </div>
  );
  if (bloqueado) return <span className="cell-mute">—</span>;
  return (
    <div data-quien-paga="" style={{ display: 'grid', gap: 3 }}>
      <span className="badge badge-wine" style={{ fontSize: 10, justifySelf: 'start' }}>Falta asignar</span>
      {puede && sugerido && <button type="button" className="btn btn-secondary" style={{ fontSize: 11.5, padding: '2px 8px', justifySelf: 'start', maxWidth: 240 }} onClick={() => void aceptar()} disabled={busy} data-accion="aceptar-sugerencia" data-sugerido={sugerido.nit} title={`Sugerido: su nombre coincide con ${sugerido.razonSocial || sugerido.name} (NIT ${sugerido.nit})`}><span className="cell-ellipsis">{busy ? 'Asignando…' : `Sugerido: ${sugerido.name}`}</span></button>}
      {puede && <button type="button" onClick={onElegir} disabled={busy} style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', color: 'var(--ink-3)', textDecoration: 'underline', fontSize: 11.5, justifySelf: 'start' }} data-accion="elegir-pagador">{sugerido ? 'Elegir otro…' : 'Elegir quién paga…'}</button>}
    </div>
  );
}

/** Modal «Quién paga»: buscador de clientes, sugerencia y «Crear cliente» (con el nombre del expediente prellenado). */
export function QuienPagaDialogo({ idExterno, nombre, intermediario, clientes, sugerido, actual, onClose, onHecho }: { idExterno: string; nombre: string; intermediario: string; clientes: ClienteSlim[]; sugerido?: ClienteSlim; actual?: Pagador; onClose: () => void; onHecho: () => void }) {
  const puede = usePuede();
  const [filtro, setFiltro] = useState('');
  const [clienteId, setClienteId] = useState(actual?.clienteAppId ?? sugerido?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [crear, setCrear] = useState(false);
  const opciones = useMemo(() => buscarClientes(clientes, filtro), [clientes, filtro]);
  useEffect(() => { if (filtro.trim() && opciones.length === 1 && clienteId !== opciones[0].id) setClienteId(opciones[0].id); }, [filtro, opciones, clienteId]);
  useEffect(() => { const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && !busy && !crear) onClose(); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [busy, crear, onClose]);
  const elegido = clientes.find(c => c.id === clienteId);
  const asignar = async (id: string, nombreCliente: string) => {
    setBusy(true);
    try {
      const r = await asignarPagadorAction({ idsExternos: [idExterno], clienteAppId: id });
      if (r.ok) { toast.success(`${nombre || idExterno} → ${nombreCliente} · ${r.reclasificados} expediente(s) re-resuelto(s). Queda recordado para la próxima vez.`); onHecho(); } else toast.error(r.error);
    } finally { setBusy(false); }
  };
  const quitar = async () => {
    setBusy(true);
    try {
      const r = await quitarPagadorAction(idExterno);
      if (r.ok) { toast.success(`${nombre || idExterno}: vuelve a «falta asignar quién paga»`); onHecho(); } else toast.error(r.error);
    } finally { setBusy(false); }
  };
  return (
    <div role="dialog" aria-modal="true" aria-label="Quién paga" data-dialogo="quien-paga" style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(0,0,0,0.35)', display: 'grid', placeItems: 'center', padding: 16 }} onClick={() => { if (!busy && !crear) onClose(); }}>
      <div className="card" style={{ width: 'min(620px, 100%)', maxHeight: '90vh', overflow: 'auto' }} onClick={ev => ev.stopPropagation()}>
        <div className="card-head"><div className="card-title">¿Quién paga este expediente?</div><div className="card-actions"><button className="btn btn-ghost" onClick={onClose} disabled={busy} aria-label="Cerrar">✕</button></div></div>
        <div className="card-pad" style={{ display: 'grid', gap: 10, fontSize: 13 }}>
          <div><strong>{nombre || idExterno}</strong> <span className="cell-mute">· vía {intermediario}</span><div className="cell-mute" style={{ fontSize: 12 }}>La factura sale a nombre del cliente que elijas, con su tarifa. {intermediario} queda solo como «Generado por» (dato interno).</div></div>
          {sugerido && <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}><span className="cell-mute" style={{ fontSize: 12 }}>Sugerido por nombre:</span><button type="button" className={'btn ' + (clienteId === sugerido.id ? 'btn-secondary' : 'btn-ghost')} style={{ fontSize: 12 }} onClick={() => setClienteId(sugerido.id)}>{sugerido.name} <span className="cell-mute num" style={{ fontSize: 11 }}>NIT {sugerido.nit || '—'}</span></button></div>}
          <input className="input" placeholder="Buscar por nombre, razón social, marca o NIT…" value={filtro} onChange={e => setFiltro(e.target.value)} aria-label="Buscar cliente que paga" autoFocus disabled={busy} />
          <select className="input" value={clienteId} onChange={e => setClienteId(e.target.value)} aria-label="Cliente que paga" disabled={busy} size={Math.min(Math.max(opciones.length + 1, 2), 7)}>
            <option value="">{filtro.trim() ? `${opciones.length} coincidencia${opciones.length === 1 ? '' : 's'}…` : 'Elegí el cliente…'}</option>
            {opciones.slice(0, 200).map(c => <option key={c.id} value={c.id}>{etiquetaOpcionCliente(c, filtro)}</option>)}
          </select>
          {filtro.trim() && opciones.length === 0 && <div className="cell-mute" style={{ fontSize: 12 }}>Ningún cliente coincide con &quot;{filtro.trim()}&quot;. Probá otro nombre o NIT, o creá el cliente.</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {puede('emitir_factura') && <button type="button" className="btn btn-ghost" onClick={() => setCrear(true)} disabled={busy} data-accion="crear-cliente-pagador" title="El que paga no existe en financiero: crearlo acá y dejarlo asignado"><I.Plus size={13} /> Crear cliente</button>}
            {actual && <button type="button" className="btn btn-ghost" onClick={() => void quitar()} disabled={busy} data-accion="quitar-pagador">Quitar la asignación</button>}
            <button className="btn btn-ghost" style={{ marginLeft: 'auto' }} onClick={onClose} disabled={busy}>Cancelar</button>
            <button className="btn btn-primary" onClick={() => { if (elegido) void asignar(elegido.id, elegido.name); }} disabled={busy || !elegido} data-accion="confirmar-pagador">{busy ? <><I.Refresh size={13} /> Asignando…</> : <><I.Check size={13} /> {elegido ? `Paga ${elegido.name}` : 'Asignar'}</>}</button>
          </div>
        </div>
      </div>
      {crear && <ModalClienteForm onClose={() => setCrear(false)} nombreInicial={nombre} exigirNit subtitulo={`para facturarle "${nombre || idExterno}" (vía ${intermediario})`} onCreado={c => { setCrear(false); void asignar(c.id, c.name); }} />}
    </div>
  );
}
