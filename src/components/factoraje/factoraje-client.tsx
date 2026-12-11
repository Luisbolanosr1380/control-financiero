'use client';

/**
 * FACTORAJE — pantalla (escritorio). Izquierda: factorajes por financiador.
 * Derecha: el factoraje elegido con sus facturas cedidas y acciones.
 * Los botones siguen al rol (usePuede); el servidor revalida cada acción.
 */

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { I } from '@/components/common/icons';
import { Q } from '@/lib/utils';
import { usePuede } from '@/components/auth/permisos';
import { DeudaFormModal } from '@/components/deudas/deuda-form-modal';
import type { Acreedor } from '@/lib/db/deudas';
import type { Cesion, EstadoCesion, Factoraje } from '@/lib/db/factoraje';
import type { AsientoFactorajePreview } from '@/lib/factoraje/asiento-config';
import { cambiarEstadoCesionAction, contabilizarFactorajeAction, previewAsientoFactorajeAction } from '@/app/(app)/factoraje/actions';
import { ModalCederFacturas } from './modal-ceder-facturas';
import { ModalBase } from '@/components/conciliacion/modal-base';

interface Props {
  disponible: boolean;
  factorajes: Factoraje[];
  seleccionadoId: string | null;
  acreedores: Acreedor[];
  centros: Array<{ id: string; nombre: string }>;
  asientoHabilitado: boolean;
  /** Cuentas bancarias (nombre) para registrar el pago de la deuda al marcar una factura «Pagada». */
  cuentasBanco?: string[];
}

const ESTADO_CLS: Record<EstadoCesion, string> = { Cedida: 'badge-warn', Liberada: 'badge-mute', Recomprada: 'badge-outline', Pagada: 'badge-olive' };
const fmtFecha = (f: string) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '—');
const pct = (x: number) => (x ? `${(x * 100).toFixed(2)}%` : '—');

/** Hoy en Guatemala (UTC−6), como 'YYYY-MM-DD'. */
const hoyGT = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);
const pendiente = (f: Factoraje) => f.saldoPendiente > 0.005 && !/pagad|liquidad/i.test(f.estadoDeuda);

/** Cuándo toca pagar, en palabras: «Atrasado 15 días», «Hoy», «Mañana», «En 6 días». */
function cuandoToca(fecha: string, hoy: string): { txt: string; cls: string; atrasado: boolean } {
  if (!fecha) return { txt: 'Sin fecha', cls: 'badge-mute', atrasado: false };
  const d = diasEntre(hoy, fecha);
  if (d < 0) return { txt: `Atrasado ${-d} día${d === -1 ? '' : 's'}`, cls: 'badge-wine', atrasado: true };
  if (d === 0) return { txt: 'Hoy', cls: 'badge-warn', atrasado: false };
  if (d === 1) return { txt: 'Mañana', cls: 'badge-warn', atrasado: false };
  return { txt: `En ${d} días`, cls: d <= 7 ? 'badge-warn' : 'badge-outline', atrasado: false };
}

export function FactorajeClient({ disponible, factorajes, seleccionadoId, acreedores, centros, asientoHabilitado, cuentasBanco = [] }: Props) {
  const router = useRouter();
  const puede = usePuede();
  const puedeGestionar = puede('factoraje');
  const puedeCeder = puede('ceder_factura');

  const [sel, setSel] = useState<string | null>(seleccionadoId ?? factorajes[0]?.id ?? null);
  const [verHistorial, setVerHistorial] = useState(false);
  const [modal, setModal] = useState<'nuevo' | 'ceder' | null>(null);
  const [preview, setPreview] = useState<AsientoFactorajePreview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filtroFin, setFiltroFin] = useState('');

  const fact = factorajes.find(f => f.id === sel) ?? null;
  const financiadores = useMemo(() => [...new Set(factorajes.map(f => f.financiador))].sort(), [factorajes]);
  const hoy = hoyGT();
  // Orden de pago: primero lo que falta pagar, de la fecha más próxima (o atrasada) a la más lejana;
  // lo ya pagado va al final.
  const ordenados = useMemo(() => [...factorajes].sort((a, b) => {
    const pa = pendiente(a), pb = pendiente(b);
    if (pa !== pb) return pa ? -1 : 1;
    return (a.fechaVencimiento || '9999').localeCompare(b.fechaVencimiento || '9999');
  }), [factorajes]);
  const lista = ordenados.filter(f => !filtroFin || f.financiador === filtroFin);
  const turno = useMemo(() => {
    const m = new Map<string, number>();
    ordenados.filter(pendiente).forEach((f, i) => m.set(f.id, i + 1));
    return m;
  }, [ordenados]);
  const pagos = useMemo(() => {
    const pend = factorajes.filter(pendiente);
    const atrasados = pend.filter(f => f.fechaVencimiento && f.fechaVencimiento < hoy);
    const futuros = pend.filter(f => f.fechaVencimiento && f.fechaVencimiento >= hoy);
    const prox = futuros.map(f => f.fechaVencimiento).sort()[0] ?? '';
    const enProx = futuros.filter(f => f.fechaVencimiento === prox);
    return {
      atrasados, montoAtrasado: atrasados.reduce((s, f) => s + f.saldoPendiente, 0),
      prox, enProx, montoProx: enProx.reduce((s, f) => s + f.saldoPendiente, 0),
      siguientes: futuros.filter(f => f.fechaVencimiento !== prox).sort((a, b) => a.fechaVencimiento.localeCompare(b.fechaVencimiento)).slice(0, 3),
    };
  }, [factorajes, hoy]);
  const totales = useMemo(() => ({
    activos: factorajes.filter(f => f.numCedidas > 0).length,
    cedido: factorajes.reduce((s, f) => s + f.totalCedidoActivo, 0),
    adelantado: factorajes.reduce((s, f) => s + f.montoOriginal, 0),
    saldo: factorajes.reduce((s, f) => s + f.saldoPendiente, 0),
  }), [factorajes]);

  const correr = async (key: string, fn: () => Promise<{ ok: true; mensaje: string } | { ok: false; error: string }>) => {
    setBusy(key);
    try {
      const r = await fn();
      if (r.ok) { toast.success(r.mensaje); router.refresh(); } else toast.error(r.error);
    } finally { setBusy(null); }
  };

  // «Pagada» abre un diálogo: cómo se pagó, para registrar el pago en la deuda del factoraje.
  const [pagando, setPagando] = useState<{ c: Cesion; modo: 'cliente' | 'debito'; cuenta: string; fecha: string; nota: string } | null>(null);
  const cuentaPorDefecto = (fin: string) => cuentasBanco.find(x => fin.toLowerCase().includes('industrial') ? /industrial/i.test(x) : fin.toLowerCase().includes('banrural') ? /banrural/i.test(x) : false) ?? cuentasBanco[0] ?? '';
  const hoyGTx = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);

  const cambiar = (c: Cesion, estado: Exclude<EstadoCesion, 'Cedida'>) => {
    if (estado === 'Pagada') { setPagando({ c, modo: 'cliente', cuenta: cuentaPorDefecto(fact?.financiador ?? ''), fecha: hoyGTx(), nota: '' }); return; }
    const txt = { Liberada: 'Liberar (vuelve a estar disponible para ceder)', Recomprada: 'Marcar como recomprada (le pagamos al banco y la factura vuelve a ser nuestra)', Pagada: 'Marcar como pagada (el cliente pagó al banco o el banco ya hizo el débito)' }[estado];
    const nota = window.prompt(`${txt} — factura ${c.noFactura} (${Q(c.montoCedido)}).\nNota (opcional):`);
    if (nota === null) return;
    correr(c.id, () => cambiarEstadoCesionAction({ cesionId: c.id, estado, nota }));
  };

  const verAsiento = async () => {
    if (!fact) return;
    const r = await previewAsientoFactorajeAction(fact.id);
    if (r.ok) setPreview(r.preview); else toast.error(r.error);
  };

  const cesionesVisibles = fact ? fact.cesiones.filter(c => verHistorial || c.estado === 'Cedida') : [];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Factoraje</h1>
          <div className="page-subtitle">Facturas cedidas a financiadores: con quién, cuánto, a qué plazo y con qué términos. Una factura cedida no puede cederse dos veces.</div>
        </div>
        <div className="page-actions">
          {puedeGestionar && disponible && (
            <button className="btn btn-primary" onClick={() => setModal('nuevo')}><I.Plus size={13} /> Nuevo factoraje</button>
          )}
        </div>
      </div>

      {!disponible && (
        <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 16 }}>
          <div className="card-pad" style={{ fontSize: 13 }}>Falta aplicar la migración <strong>010_factoraje_facturas</strong> en esta base.</div>
        </div>
      )}

      {(pagos.prox || pagos.atrasados.length > 0) && (
        <div className="card" style={{ marginBottom: 16, borderColor: pagos.atrasados.length ? 'var(--wine)' : 'var(--warn)' }}>
          <div className="card-pad" style={{ display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            {pagos.prox && (
              <div>
                <div style={{ fontSize: 10.5, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Próximo pago</div>
                <div style={{ fontSize: 22, fontWeight: 600 }} className="num">{fmtFecha(pagos.prox)} · {Q(pagos.montoProx)}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                  {cuandoToca(pagos.prox, hoy).txt} · {pagos.enProx.map(f => f.nombre || f.financiador).join(' · ')}
                </div>
              </div>
            )}
            {pagos.atrasados.length > 0 && (
              <div>
                <div style={{ fontSize: 10.5, color: 'var(--wine)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Atrasados</div>
                <div style={{ fontSize: 22, fontWeight: 600, color: 'var(--wine)' }} className="num">{Q(pagos.montoAtrasado)}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{pagos.atrasados.length} factoraje(s) con la fecha ya pasada. Si ya se pagaron, registrá el pago en la deuda.</div>
              </div>
            )}
            {pagos.siguientes.length > 0 && (
              <div style={{ marginLeft: 'auto' }}>
                <div style={{ fontSize: 10.5, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Después vienen</div>
                {pagos.siguientes.map(f => (
                  <div key={f.id} className="num" style={{ fontSize: 12.5 }}>{fmtFecha(f.fechaVencimiento)} · {Q(f.saldoPendiente)} <span style={{ color: 'var(--ink-4)' }}>· {f.financiador}</span></div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)', marginBottom: 16 }}>
        <div className="kpi"><div className="kpi-label">Factorajes</div><div className="kpi-value" style={{ fontSize: 20 }}>{factorajes.length}</div><div className="kpi-delta"><span className="vs">{totales.activos} con facturas cedidas</span></div></div>
        <div className="kpi"><div className="kpi-label">Cartera cedida (activa)</div><div className="kpi-value" style={{ fontSize: 20 }}>{Q(totales.cedido)}</div><div className="kpi-delta"><span className="vs">no suma al por cobrar propio</span></div></div>
        <div className="kpi"><div className="kpi-label">Monto financiado</div><div className="kpi-value" style={{ fontSize: 20 }}>{Q(totales.adelantado)}</div></div>
        <div className="kpi"><div className="kpi-label">Saldo con financiadores</div><div className="kpi-value" style={{ fontSize: 20 }}>{Q(totales.saldo)}</div></div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '380px 1fr', gap: 16, alignItems: 'start' }}>
        {/* Lista */}
        <div className="card">
          <div className="card-head">
            <div className="card-title">Factorajes</div>
            <div className="card-actions">
              <select className="input" style={{ fontSize: 12, padding: '3px 6px' }} value={filtroFin} onChange={e => setFiltroFin(e.target.value)}>
                <option value="">Todos los financiadores</option>
                {financiadores.map(f => <option key={f} value={f}>{f}</option>)}
              </select>
            </div>
          </div>
          {lista.length === 0 ? (
            <div className="card-pad" style={{ textAlign: 'center', color: 'var(--ink-4)', padding: 28, fontSize: 12.5 }}>
              Sin factorajes{filtroFin ? ' de ese financiador' : ''}. {puedeGestionar ? 'Creá uno con "Nuevo factoraje".' : ''}
            </div>
          ) : lista.map(f => {
            const pend = pendiente(f);
            const c = cuandoToca(f.fechaVencimiento, hoy);
            const n = turno.get(f.id);
            return (
            <div key={f.id} className="clickable" onClick={() => { setSel(f.id); setPreview(null); setVerHistorial(false); }}
              style={{ padding: '10px 16px', borderTop: '1px solid var(--line-3)', background: f.id === sel ? 'var(--olive-bg)' : undefined, cursor: 'pointer', opacity: pend ? 1 : 0.6,
                borderLeft: pend && n === 1 ? '3px solid var(--warn)' : c.atrasado && pend ? '3px solid var(--wine)' : '3px solid transparent' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <div style={{ fontSize: 13, fontWeight: 500 }}>
                  {n && <span className="num" style={{ fontSize: 11, color: 'var(--ink-4)', marginRight: 6 }}>{n}.</span>}
                  {f.financiador}
                </div>
                {pend
                  ? <span className={'badge ' + c.cls} style={{ fontSize: 10 }}>{c.txt}</span>
                  : <span className="badge badge-olive" style={{ fontSize: 10 }}>Pagado</span>}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{f.nombre || 'Sin nombre'} · {f.conRecurso ? 'con recurso' : 'sin recurso'}</div>
              {pend && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 4 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: c.atrasado ? 'var(--wine)' : 'var(--ink)' }}>Pagar el {fmtFecha(f.fechaVencimiento)}</span>
                  <span className="num" style={{ fontSize: 14, fontWeight: 600, color: c.atrasado ? 'var(--wine)' : 'var(--ink)' }}>{Q(f.saldoPendiente)}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginTop: 3, color: 'var(--ink-3)' }}>
                <span className="num">Financiado {Q(f.montoOriginal)}</span>
                <span className="num" style={{ color: f.numCedidas ? 'var(--ink-3)' : 'var(--ink-4)' }}>{f.numCedidas} factura(s) · {Q(f.totalCedidoActivo)}</span>
              </div>
            </div>
            );
          })}
        </div>

        {/* Detalle */}
        <div className="card">
          {!fact ? (
            <div className="card-pad" style={{ textAlign: 'center', color: 'var(--ink-4)', padding: 40 }}>Elegí un factoraje.</div>
          ) : (
            <>
              <div className="card-head">
                <div className="card-title">{fact.financiador} · {fact.nombre || 'Factoraje'}</div>
                <div className="card-actions" style={{ display: 'flex', gap: 6 }}>
                  <a className="btn btn-ghost" style={{ fontSize: 12 }} href={`/deudas/${fact.id}`}>Ver deuda</a>
                  {puedeGestionar && <button className="btn btn-secondary" style={{ fontSize: 12 }} onClick={verAsiento}>Ver asiento propuesto</button>}
                  {puedeCeder && <button className="btn btn-primary" style={{ fontSize: 12 }} onClick={() => setModal('ceder')}><I.Plus size={12} /> Ceder facturas</button>}
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', borderBottom: '1px solid var(--line-3)' }}>
                {[
                  ['Financiado', Q(fact.montoOriginal)], ['Saldo', Q(fact.saldoPendiente)], ['Reserva', pct(fact.reservaPct)],
                  ['Comisión', pct(fact.comisionPct)], ['Interés anual', pct(fact.interesPct)], ['Pagar el', `${fmtFecha(fact.fechaVencimiento)}${pendiente(fact) ? ` · ${cuandoToca(fact.fechaVencimiento, hoy).txt.toLowerCase()}` : ''}`],
                ].map(([l, v]) => (
                  <div key={l} style={{ padding: '10px 14px', borderRight: '1px solid var(--line-3)' }}>
                    <div style={{ fontSize: 10.5, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{l}</div>
                    <div className="num" style={{ fontSize: 14, fontWeight: 500 }}>{v}</div>
                  </div>
                ))}
              </div>
              <div style={{ padding: '8px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--ink-3)' }}>
                <span>{fact.numCedidas} factura(s) cedida(s) · {Q(fact.totalCedidoActivo)} · {fact.conRecurso ? 'Con recurso: si el cliente no paga, respondemos nosotros.' : 'Sin recurso: el riesgo de no pago lo asume el financiador.'}</span>
                <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={verHistorial} onChange={e => setVerHistorial(e.target.checked)} /> ver historial</label>
              </div>
              {fact.cesiones.some(c => c.estado === 'Cedida') && (
                <div style={{ margin: '0 14px 10px', padding: '8px 12px', border: '1px solid var(--line-3)', borderRadius: 6, fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.55 }}>
                  <strong style={{ color: 'var(--ink-2)' }}>Cómo cerrar una factura cedida.</strong> Las tres la sacan del factoraje y quedan en el historial.
                  <div><strong>Pagada:</strong> el factoraje de esa factura se terminó de pagar (el cliente le pagó al banco, o el banco ya hizo el débito pactado).</div>
                  <div><strong>Recomprar:</strong> nosotros le pagamos al banco antes del vencimiento, o porque el cliente no pagó, y la factura vuelve a ser nuestra.</div>
                  <div><strong>Liberar:</strong> se deshace la cesión sin pago de por medio (se cedió por error o el banco soltó la garantía). La factura queda disponible para cederla otra vez.</div>
                </div>
              )}
              <table className="table">
                <thead><tr><th>Factura</th><th>Cliente</th><th style={{ width: 95 }}>Cedida el</th><th className="num" style={{ width: 120 }}>Monto cedido</th><th style={{ width: 100 }}>Estado</th><th style={{ width: 230 }}></th></tr></thead>
                <tbody>
                  {cesionesVisibles.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--ink-4)' }}>Sin facturas cedidas{verHistorial ? '' : ' activas'}.</td></tr>}
                  {cesionesVisibles.map(c => (
                    <tr key={c.id} style={{ opacity: c.estado === 'Cedida' ? 1 : 0.65 }}>
                      <td><a href={`/facturacion/${c.facturaAppId}`} className="num cell-strong">{c.noFactura}</a>{c.nota && <div style={{ fontSize: 11, color: 'var(--ink-4)' }}>{c.nota}</div>}</td>
                      <td style={{ fontSize: 12.5 }}>{c.cliente}</td>
                      <td className="num">{fmtFecha(c.fechaCesion)}</td>
                      <td className="num cell-strong">{Q(c.montoCedido)}<div style={{ fontSize: 10.5, color: 'var(--ink-4)' }}>de {Q(c.totalFactura)}</div></td>
                      <td><span className={'badge ' + ESTADO_CLS[c.estado]}>{c.estado}</span>{c.estadoPor && c.estado !== 'Cedida' && <div style={{ fontSize: 10, color: 'var(--ink-4)' }}>{fmtFecha((c.estadoEn ?? '').slice(0, 10))}</div>}</td>
                      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        {c.estado === 'Cedida' && (puedeGestionar ? (
                          <>
                            <button className="btn btn-ghost" style={{ fontSize: 11.5 }} disabled={busy === c.id} title="El factoraje de esta factura se terminó de pagar (el cliente pagó al banco o el banco ya debitó)" onClick={() => cambiar(c, 'Pagada')}>Pagada</button>
                            <button className="btn btn-ghost" style={{ fontSize: 11.5 }} disabled={busy === c.id} title="Le pagamos al banco antes del vencimiento o porque el cliente no pagó; la factura vuelve a ser nuestra" onClick={() => cambiar(c, 'Recomprada')}>Recomprar</button>
                            <button className="btn btn-ghost" style={{ fontSize: 11.5, color: 'var(--wine)' }} disabled={busy === c.id} title="Se deshace la cesión sin pago (error o el banco soltó la garantía); la factura queda disponible para cederla otra vez" onClick={() => cambiar(c, 'Liberada')}>Liberar</button>
                          </>
                        ) : <span style={{ fontSize: 11, color: 'var(--ink-4)' }}>🔒 Contador/Admin</span>)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {preview && (
                <div style={{ borderTop: '1px solid var(--line-3)', padding: '12px 16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>Asiento propuesto del adelanto · {preview.tipo === 'con_recurso' ? 'con recurso' : 'sin recurso'}</div>
                    <span className={'badge ' + (asientoHabilitado ? 'badge-olive' : 'badge-warn')}>{asientoHabilitado ? 'Generación habilitada' : 'Apagado — pendiente de validación del contador'}</span>
                  </div>
                  <table className="table">
                    <thead><tr><th style={{ width: 90 }}>Cuenta</th><th>Descripción</th><th className="num" style={{ width: 120 }}>Debe</th><th className="num" style={{ width: 120 }}>Haber</th></tr></thead>
                    <tbody>
                      {preview.partidas.map((p, i) => <tr key={i}><td className="num">{p.cuentaCodigo}</td><td style={{ fontSize: 12.5 }}>{p.descripcion}</td><td className="num">{p.debe ? Q(p.debe) : ''}</td><td className="num">{p.haber ? Q(p.haber) : ''}</td></tr>)}
                      <tr><td></td><td style={{ fontWeight: 600 }}>Total {preview.balanceado ? '✓ balanceado' : '✗ NO balanceado'}</td><td className="num" style={{ fontWeight: 600 }}>{Q(preview.totalDebe)}</td><td className="num" style={{ fontWeight: 600 }}>{Q(preview.totalHaber)}</td></tr>
                    </tbody>
                  </table>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 6 }}>{preview.nota}</div>
                  {puedeGestionar && (
                    <button className="btn btn-secondary" style={{ marginTop: 8, fontSize: 12 }} disabled={busy === 'asiento'} onClick={() => correr('asiento', () => contabilizarFactorajeAction(fact.id))}>
                      Contabilizar adelanto
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {modal === 'nuevo' && (
        <DeudaFormModal
          acreedores={acreedores} centros={centros} modo="crear" tipoInicial="Factoraje"
          onClose={() => setModal(null)}
          onCreado={(id) => { setModal(null); router.push(`/factoraje?f=${encodeURIComponent(id)}`); router.refresh(); }}
        />
      )}
      {pagando && fact && (
        <ModalBase titulo={`Factura ${pagando.c.noFactura} pagada`} ancho={520} onClose={() => setPagando(null)}
          pie={<>
            <button className="btn btn-ghost" onClick={() => setPagando(null)} disabled={busy === pagando.c.id}>Cancelar</button>
            <button className="btn btn-primary" disabled={busy === pagando.c.id || !pagando.cuenta || !pagando.fecha} onClick={() => {
              const p = pagando; setPagando(null);
              correr(p.c.id, () => cambiarEstadoCesionAction({ cesionId: p.c.id, estado: 'Pagada', nota: p.nota, pago: { modo: p.modo, cuentaBancoName: p.cuenta, fecha: p.fecha } }));
            }}>Marcar pagada y registrar el pago</button>
          </>}>
          <div style={{ display: 'grid', gap: 12, fontSize: 13 }}>
            <div style={{ color: 'var(--ink-3)' }}>
              Se registra en la deuda del factoraje un pago por lo cedido ({Q(pagando.c.montoCedido)}), con tope en su saldo ({Q(fact.saldoPendiente)}). Así el factoraje deja de aparecer como pendiente.
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                <input type="radio" checked={pagando.modo === 'cliente'} onChange={() => setPagando({ ...pagando, modo: 'cliente' })} />
                <span><strong>El cliente le pagó al banco</strong><br /><span style={{ color: 'var(--ink-4)', fontSize: 12 }}>No sale dinero nuestro: se registra como compensación.</span></span>
              </label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                <input type="radio" checked={pagando.modo === 'debito'} onChange={() => setPagando({ ...pagando, modo: 'debito' })} />
                <span><strong>El banco lo debitó de nuestra cuenta</strong><br /><span style={{ color: 'var(--ink-4)', fontSize: 12 }}>Salida de dinero: se registra como débito domiciliado.</span></span>
              </label>
            </div>
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: '1fr 1fr' }}>
              <label style={{ display: 'grid', gap: 4 }}>Cuenta
                <select className="input" value={pagando.cuenta} onChange={e => setPagando({ ...pagando, cuenta: e.target.value })}>
                  {cuentasBanco.map(x => <option key={x} value={x}>{x}</option>)}
                </select>
              </label>
              <label style={{ display: 'grid', gap: 4 }}>Fecha del pago
                <input className="input" type="date" value={pagando.fecha} onChange={e => setPagando({ ...pagando, fecha: e.target.value })} />
              </label>
            </div>
            <label style={{ display: 'grid', gap: 4 }}>Nota (opcional)
              <input className="input" value={pagando.nota} onChange={e => setPagando({ ...pagando, nota: e.target.value })} />
            </label>
          </div>
        </ModalBase>
      )}
      {modal === 'ceder' && fact && (
        <ModalCederFacturas factoraje={fact} onClose={() => setModal(null)} onListo={() => { setModal(null); router.refresh(); }} />
      )}
    </div>
  );
}
