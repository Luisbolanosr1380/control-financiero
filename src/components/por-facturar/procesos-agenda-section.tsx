import Link from 'next/link';
import { Q } from '@/lib/utils';
import { ETIQUETA_WRITEBACK } from '@/lib/facturacion-agenda/tipos';
import type { ProcesosDeFactura } from '@/lib/db/facturacion-agenda';
import { ReintentarWritebackButton } from './reintentar-writeback-button';
import { LiberarProcesosButton, ReintentarAvisoLiberacionButton } from './liberacion-botones';
import { ETIQUETA_LIBERACION, sinConfirmarAgenda } from '@/lib/facturacion-agenda/liberacion';
import { formatearFecha } from '@/lib/utils/fechas';

/**
 * Detalle de factura · "qué procesos de la Agenda cubre": un renglón por servicio
 * (un COMPLETO = polígrafo + socio) con su monto sin IVA y el estado del write-back.
 * Server component (sin estado); el botón de reintento es cliente.
 */
export function ProcesosAgendaSection({ noFactura, procesos, nombresCC = {}, facturaInactiva = false }: { noFactura: string; procesos: ProcesosDeFactura; nombresCC?: Record<string, string>; /** 044: la factura está anulada o refacturada */ facturaInactiva?: boolean }) {
  const wb = procesos.writeback;
  const pendientes = wb.pendientes + wb.conflictos + wb.errores;
  const nit = procesos.expedientes.find(e => e.nitResuelto)?.nitResuelto ?? null;
  // 044: factura anulada / refacturada → sus procesos se liberaron (o falta liberarlos)
  if (procesos.liberacion || facturaInactiva) return <ProcesosLiberados noFactura={noFactura} procesos={procesos} nombresCC={nombresCC} nit={nit} />;
  return (
    <div className="card" style={{ marginBottom: 22 }} data-seccion="procesos-agenda">
      <div className="card-head">
        <div className="card-title">Procesos de la Agenda que cubre esta factura</div>
        <div className="card-actions" style={{ gap: 8 }}>
          {wb.confirmados > 0 && <span className="badge badge-olive" style={{ fontSize: 10 }}>{wb.confirmados} confirmado{wb.confirmados === 1 ? '' : 's'} en Agenda</span>}
          {wb.omitidos > 0 && <span className="badge badge-mute" style={{ fontSize: 10 }} title={ETIQUETA_WRITEBACK.omitido}>{wb.omitidos} sin enviar</span>}
          {wb.pendientes > 0 && <span className="badge badge-warn" style={{ fontSize: 10 }} title={ETIQUETA_WRITEBACK.pendiente}>{wb.pendientes} falta confirmar</span>}
          {wb.conflictos > 0 && <span className="badge badge-wine" style={{ fontSize: 10 }} title={ETIQUETA_WRITEBACK.conflicto}>{wb.conflictos} conflicto{wb.conflictos === 1 ? '' : 's'}</span>}
          {wb.errores > 0 && <span className="badge badge-wine" style={{ fontSize: 10 }} title={ETIQUETA_WRITEBACK.error}>{wb.errores} error{wb.errores === 1 ? '' : 'es'}</span>}
          {wb.parciales > 0 && <span className="badge badge-warn" style={{ fontSize: 10 }} title={ETIQUETA_WRITEBACK.parcial}>{wb.parciales} con otra prueba por cobrar</span>}
          {procesos.detalleFacturacion && <a className="btn btn-secondary" style={{ fontSize: 11, padding: '2px 8px' }} href={`/imprimir/detalle/${procesos.detalleFacturacion.id}`} target="_blank" rel="noopener" title={`Pre-liquidación ${procesos.detalleFacturacion.correlativo}${procesos.detalleFacturacion.aprobadoPor ? ` · aprobada por ${procesos.detalleFacturacion.aprobadoPor}` : ''}`} data-accion="imprimir-detalle">Imprimir detalle</a>}
          {pendientes > 0 && <ReintentarWritebackButton noFactura={noFactura} compacto />}
          {nit && <Link href={`/por-facturar/${encodeURIComponent('n-' + nit)}`} style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Ver cliente en Por facturar →</Link>}
        </div>
      </div>
      {/* 040: dato INTERNO (quién trajo el negocio). No va al PDF del detalle ni al link público. */}
      {procesos.generadoPor ? <div className="card-pad" style={{ fontSize: 12.5, borderBottom: '1px solid var(--line-2)' }} data-observaciones-internas={procesos.generadoPor}><span className="cell-mute">Observaciones internas:</span> <strong>{procesos.generadoPor}</strong> <span className="cell-mute">· intermediario; no sale al cliente</span></div> : null}
      <table className="table">
        <thead><tr><th>Persona</th><th>Expediente</th><th>Prueba · resultado</th><th>Categoría</th><th>Territorio</th><th>Centro de costo</th><th className="num">Monto sin IVA</th></tr></thead>
        <tbody>
          {procesos.detalle.map(d => {
            const e = procesos.expedientes.find(x => x.idExterno === d.idExterno);
            return (
              <tr key={d.id}>
                <td>{d.persona || e?.persona || '—'}</td>
                <td className="num cell-mute" style={{ fontSize: 11 }}>{d.idExterno}</td>
                <td>{d.resultado || d.tipoPrueba || '—'}{d.resultado && e?.writebackEstado === 'parcial' ? <div className="cell-mute" style={{ fontSize: 11 }}>el candidato tiene otra prueba por cobrar</div> : null}</td>
                <td>{d.categoria === 'UNICA' ? '—' : d.categoria || '—'}</td>
                <td>{d.territorio === 'UNICA' ? '—' : d.territorio || '—'}</td>
                <td className="cell-mute" style={{ fontSize: 12 }}>{d.centroNombre || (d.centroCostoId ? nombresCC[d.centroCostoId] : '') || '—'}</td>
                <td className="num">{Q(d.monto)}</td>
              </tr>
            );
          })}
          <tr style={{ background: 'var(--bg-2)' }}><td colSpan={6} className="num" style={{ textAlign: 'right', color: 'var(--ink-3)' }}>Subtotal sin IVA ({procesos.detalle.length} servicio{procesos.detalle.length === 1 ? '' : 's'} · {procesos.expedientes.length} expediente{procesos.expedientes.length === 1 ? '' : 's'})</td><td className="num cell-strong">{Q(procesos.subtotal)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

/**
 * 044 · Factura ANULADA o REFACTURADA: los procesos que cubría ya no son de ella. Dice «Liberados el dd/mm por X», cómo
 * quedó el aviso a la Agenda (confirmados / pendientes / omitidos) y enlaza al detalle cerrado. Los montos son históricos.
 * Si todavía hay procesos ligados (anulada antes de la 044, o la liberación falló), lo avisa y ofrece «Liberar procesos».
 */
function ProcesosLiberados({ noFactura, procesos, nombresCC, nit }: { noFactura: string; procesos: ProcesosDeFactura; nombresCC: Record<string, string>; nit: string | null }) {
  const lib = procesos.liberacion ?? null;
  const ligado = procesos.ligado ?? { procesos: 0, pruebas: 0, detalles: 0 };
  const a = lib?.agenda;
  const falta = a ? sinConfirmarAgenda(a) : 0;
  const det = procesos.detalleFacturacion;
  return (
    <div className="card" style={{ marginBottom: 22, borderColor: ligado.pruebas > 0 || falta > 0 ? 'var(--wine)' : undefined }} data-seccion="procesos-agenda" data-liberada={lib ? 'si' : 'no'} data-ligadas={ligado.pruebas}>
      <div className="card-head">
        <div className="card-title">Procesos de la Agenda que cubría esta factura</div>
        <div className="card-actions" style={{ gap: 8 }}>
          {a && a.confirmados > 0 && <span className="badge badge-olive" style={{ fontSize: 10 }} title={ETIQUETA_LIBERACION.confirmado}>{a.confirmados} PENDIENTE en Agenda</span>}
          {a && a.noRequiere > 0 && <span className="badge badge-mute" style={{ fontSize: 10 }} title={ETIQUETA_LIBERACION.no_requiere}>{a.noRequiere} ya pendiente{a.noRequiere === 1 ? '' : 's'}</span>}
          {a && a.pendientes > 0 && <span className="badge badge-warn" style={{ fontSize: 10 }} title={ETIQUETA_LIBERACION.pendiente}>{a.pendientes} sin avisar</span>}
          {a && a.omitidos > 0 && <span className="badge badge-warn" style={{ fontSize: 10 }} title={ETIQUETA_LIBERACION.omitido}>{a.omitidos} omitido{a.omitidos === 1 ? '' : 's'}</span>}
          {a && a.conflictos > 0 && <span className="badge badge-wine" style={{ fontSize: 10 }} title={ETIQUETA_LIBERACION.conflicto}>{a.conflictos} conflicto{a.conflictos === 1 ? '' : 's'}</span>}
          {a && a.errores > 0 && <span className="badge badge-wine" style={{ fontSize: 10 }} title={ETIQUETA_LIBERACION.error}>{a.errores} error{a.errores === 1 ? '' : 'es'}</span>}
          {falta > 0 && <ReintentarAvisoLiberacionButton noFactura={noFactura} />}
          {nit && <Link href={`/por-facturar/${encodeURIComponent('n-' + nit)}`} style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Ver cliente en Por facturar →</Link>}
        </div>
      </div>
      {lib && (
        <div className="card-pad" style={{ fontSize: 12.5, borderBottom: '1px solid var(--line-2)', lineHeight: 1.55 }} data-liberados>
          <strong>Liberados el {formatearFecha(lib.en, 'dd/MM')} por {lib.por || 'sistema'}.</strong> Los procesos volvieron a Por facturar: se arma un detalle nuevo y se factura otra vez.
          {det ? <> El detalle <Link href={`/por-facturar/detalle/${det.id}`} style={{ color: 'var(--ink-2)' }} data-detalle-cerrado={det.correlativo}>{det.correlativo}</Link> quedó cerrado.</> : null}
          {falta > 0 ? <div style={{ color: 'var(--wine)', marginTop: 4 }} data-sin-confirmar={falta}><strong>{falta} proceso{falta === 1 ? '' : 's'} sin confirmar en la Agenda.</strong> {a?.omitidos ? 'Actualizá el cobro en la Agenda (PENDIENTE, sin número de factura). ' : ''}Mientras la Agenda diga FACTURADO, el próximo sync {falta === 1 ? 'lo' : 'los'} vuelve a sacar de la cola.{a?.detalle ? <span className="cell-mute"> {a.detalle}</span> : null}</div> : null}
        </div>
      )}
      {ligado.pruebas > 0 && (
        <div className="card-pad" style={{ fontSize: 12.5, borderBottom: '1px solid var(--line-2)', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }} data-atrapados={ligado.pruebas}>
          <div style={{ flex: 1, minWidth: 260 }}><strong>Esta factura está anulada y {ligado.procesos === 1 ? 'su proceso sigue ligado' : `sus ${ligado.procesos} procesos siguen ligados`} a ella ({ligado.pruebas} prueba{ligado.pruebas === 1 ? '' : 's'}).</strong> No {ligado.procesos === 1 ? 'está' : 'están'} en Por facturar ni se {ligado.procesos === 1 ? 'puede' : 'pueden'} poner en un detalle nuevo hasta liberar{ligado.procesos === 1 ? 'lo' : 'los'}.</div>
          <LiberarProcesosButton noFactura={noFactura} />
        </div>
      )}
      {procesos.generadoPor ? <div className="card-pad" style={{ fontSize: 12.5, borderBottom: '1px solid var(--line-2)' }} data-observaciones-internas={procesos.generadoPor}><span className="cell-mute">Observaciones internas:</span> <strong>{procesos.generadoPor}</strong> <span className="cell-mute">· intermediario; no sale al cliente</span></div> : null}
      <table className="table">
        <thead><tr><th>Persona</th><th>Expediente</th><th>Prueba · resultado</th><th>Categoría</th><th>Territorio</th><th>Centro de costo</th><th className="num">Monto sin IVA</th></tr></thead>
        <tbody>
          {procesos.detalle.map(d => {
            const e = procesos.expedientes.find(x => x.idExterno === d.idExterno);
            const estado = e?.liberadoDe === noFactura ? e.liberacionEstado : null;
            return (
              <tr key={d.id} style={{ color: 'var(--ink-3)' }}>
                <td>{d.persona || e?.persona || '—'}</td>
                <td className="num cell-mute" style={{ fontSize: 11 }}>{d.idExterno}</td>
                <td>{d.resultado || d.tipoPrueba || '—'}{estado && estado !== 'confirmado' && estado !== 'no_requiere' ? <div style={{ fontSize: 11, color: 'var(--wine)' }} title={e?.liberacionDetalle ?? ''}>{ETIQUETA_LIBERACION[estado]}</div> : null}</td>
                <td>{d.categoria === 'UNICA' ? '—' : d.categoria || '—'}</td>
                <td>{d.territorio === 'UNICA' ? '—' : d.territorio || '—'}</td>
                <td className="cell-mute" style={{ fontSize: 12 }}>{d.centroNombre || (d.centroCostoId ? nombresCC[d.centroCostoId] : '') || '—'}</td>
                <td className="num">{Q(d.monto)}</td>
              </tr>
            );
          })}
          <tr style={{ background: 'var(--bg-2)' }}><td colSpan={6} className="num" style={{ textAlign: 'right', color: 'var(--ink-3)' }}>Lo que cubría, sin IVA ({procesos.detalle.length} servicio{procesos.detalle.length === 1 ? '' : 's'} · {procesos.expedientes.length} expediente{procesos.expedientes.length === 1 ? '' : 's'}) · factura anulada: ya no es un monto vigente</td><td className="num cell-mute" style={{ textDecoration: 'line-through' }}>{Q(procesos.subtotal)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}
