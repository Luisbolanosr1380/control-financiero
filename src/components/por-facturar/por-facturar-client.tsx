'use client';

/**
 * POR FACTURAR · AGENDA — maestro: KPIs globales, estado del sync ("Traer ahora")
 * y dos pestañas: "Facturables" (una fila por cliente con expedientes en cola
 * resueltos o sin tarifa) y "Sin mapear" (empresas de la Agenda agregadas en SQL,
 * paginadas y pedidas on demand). Las psicométricas solo se cuentan. Nunca se
 * carga el espejo completo. Click → detalle del cliente. Sin diálogos del navegador.
 */
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { I } from '@/components/common/icons';
import { usePuede } from '@/components/auth/permisos';
import { textoAvisoAnticipadas, type ResumenAnticipadasSinResultado } from '@/lib/facturacion-agenda/anticipadas';
import { Q } from '@/lib/utils';
import { formatearFechaConHora } from '@/lib/utils/fechas';
import { reresolverPreciosAction, sincronizarAgendaAction } from '@/app/(app)/por-facturar/actions';
import { filtrarGrupos, type GrupoCliente, type KpisPorFacturar } from '@/lib/facturacion-agenda/resumen';
import { estadoEfectivo, type Paquete } from '@/lib/paquetes/paquete';
import type { EmpresaNoFactura, SyncEstado } from '@/lib/facturacion-agenda/tipos';
import { quitarNoFacturaAction } from '@/app/(app)/por-facturar/actions';
import { SinMapearLista } from './sin-mapear-lista';
import type { ClienteSlim, VistaPorFacturar } from '@/lib/db/facturacion-agenda';
import { nitComparable } from '@/lib/clientes/nit';
import { BADGE_ESTADO_DETALLE, ETIQUETA_ESTADO_DETALLE, type DetalleFacturacion, type EstadoDetalle } from '@/lib/facturacion-agenda/detalle';
import { badgeVisto, type ResumenAperturas } from '@/lib/detalle-link/aperturas';
import { formatearFechaCompacta } from '@/lib/utils/fechas';
import { formatearFechaCorta } from '@/lib/utils/fechas';
import { textoVia, viaPorNit, type ResumenIntermediario } from '@/lib/facturacion-agenda/intermediarios';
import { totalEnProceso } from '@/lib/facturacion-agenda/en-proceso';
import { COLOR_TRAMO, DIAS_ATRASO, ETIQUETA_TRAMO, csvAtrasados, esAtrasado, kpiAtrasados, ordenarPorAtraso, resumirAntiguedad, textoHace, totalCelda, tramoDe, type CeldaAntiguedad, type TramoAntiguedad } from '@/lib/facturacion-agenda/antiguedad';

interface Props { disponible: boolean; configurada: boolean; writeback: boolean; grupos: GrupoCliente[]; kpis: KpisPorFacturar; sync: SyncEstado | null; total: number; sinMapear: { expedientes: number; empresas: number }; noFacturan: EmpresaNoFactura[]; clientes: ClienteSlim[]; detalles: VistaPorFacturar['detalles']; detallesLista: DetalleFacturacion[]; agregadoEnSql: boolean; /** 031: resumen de aperturas del último link por detalle enviado (Visto / Sin abrir) */ aperturas?: Record<string, ResumenAperturas>; /** 032: detalles con el papel firmado subido */ firmados?: string[]; /** 034: paquetes prepagados vigentes por NIT */ paquetesPorNit?: Record<string, Paquete[]>; /** 040: la cola por intermediario (bloque «Intermediarios» y chip «vía …») */ intermediarios?: ResumenIntermediario[]; /** «En proceso (al terminar)»: total y clientes que solo tienen trabajo en proceso */ enProceso?: VistaPorFacturar['enProceso']; /** 046: antigüedad de lo listo (ausente = falta la migración 046) */ antiguedad?: VistaPorFacturar['antiguedad']; /** `?pestana=sin_mapear&q=…`: abrir en esa pestaña con la búsqueda puesta (enlace desde «Atrasados por mes») */ pestanaInicial?: Pestana; /** 048: pruebas facturadas por anticipado que quedaron sin cobro en la Agenda */ anticipadasSinResultado?: ResumenAnticipadasSinResultado; qSinMapear?: string }
export type Pestana = 'facturables' | 'sin_mapear' | 'no_facturan' | 'detalles';

const hoyGt = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guatemala' });
export function PorFacturarClient({ disponible, configurada, writeback, grupos, kpis, sync, total, sinMapear, noFacturan, clientes, detalles, detallesLista, agregadoEnSql, aperturas = {}, firmados = [] , paquetesPorNit, intermediarios = [], enProceso, antiguedad, pestanaInicial = 'facturables', anticipadasSinResultado, qSinMapear = '' }: Props) {
  const [pestana, setPestana] = useState<Pestana>(pestanaInicial);
  const router = useRouter();
  const puede = usePuede();
  const puedeFacturar = puede('facturar_agenda');
  const [q, setQ] = useState('');
  const [soloAccion, setSoloAccion] = useState(false);
  const [busy, setBusy] = useState(false);
  // 040: clic en un intermediario → solo los grupos de los clientes que pagan lo que él trajo
  const [via, setVia] = useState<string | null>(null);
  const intermediarioSel = intermediarios.find(i => i.id === via) ?? null;
  const viaNit = useMemo(() => viaPorNit(intermediarios), [intermediarios]);
  // «En proceso»: clic en el KPI → solo los clientes con trabajo en proceso (también los que hoy no tienen nada listo), ordenados por lo que viene.
  const [soloEnProceso, setSoloEnProceso] = useState(false);
  const ep = enProceso?.total ?? null;
  // 046: «Atrasados (+30 días)»: lo listo y sin facturar con 30 días o más. Suma a los clientes que tienen todo reservado en detalles sin facturar.
  const [soloAtrasados, setSoloAtrasados] = useState(false);
  const conAntiguedad = useMemo(() => [...grupos, ...(antiguedad?.soloEnDetalle ?? [])], [grupos, antiguedad]);
  const atrasados = useMemo(() => kpiAtrasados(conAntiguedad, hoyGt), [conAntiguedad]);
  // Orden por defecto: primero los que tienen «+60 días», del más viejo al más nuevo; después el orden de siempre.
  const gruposBase = useMemo(() => (soloEnProceso ? [...grupos.filter(g => g.enProceso), ...(enProceso?.soloEnProceso ?? [])].sort((a, b) => (b.enProceso?.valor ?? 0) - (a.enProceso?.valor ?? 0) || a.nombre.localeCompare(b.nombre, 'es')) : ordenarPorAtraso(soloAtrasados ? conAntiguedad.filter(g => esAtrasado(g, hoyGt)) : grupos, hoyGt)), [grupos, enProceso, soloEnProceso, soloAtrasados, conAntiguedad]);
  const exportarAtrasados = () => {
    const r = csvAtrasados(conAntiguedad, hoyGt);
    if (!r.clientes) { toast.message('No hay clientes con pruebas de 30 días o más sin facturar.'); return; }
    const blob = new Blob(['\uFEFF' + r.csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `por-facturar-atrasados-${hoyGt}.csv`; a.click(); URL.revokeObjectURL(a.href);
    toast.success(`${r.clientes} cliente${r.clientes === 1 ? '' : 's'} con atraso · ${r.meses.length} mes${r.meses.length === 1 ? '' : 'es'}`);
  };
  const filas = useMemo(() => filtrarGrupos(gruposBase, q, soloAccion).filter(g => !intermediarioSel || (!!g.nit && intermediarioSel.nits.includes(g.nit))), [gruposBase, q, soloAccion, intermediarioSel]);
  const irASinMapear = () => setPestana('sin_mapear');
  const alternarEnProceso = () => { setPestana('facturables'); setSoloAtrasados(false); setSoloEnProceso(v => !v); };
  const alternarAtrasados = () => { setPestana('facturables'); setSoloEnProceso(false); setSoloAtrasados(v => !v); };

  const traer = async () => {
    setBusy(true);
    try {
      const r = await sincronizarAgendaAction();
      if (r.omitido) toast.message(r.omitido);
      else if (r.ok) toast.success(`Agenda: ${r.leidos} expediente(s) en ${r.paginas} página(s)${r.reclasificados ? ` · ${r.reclasificados} re-resueltos` : ''}`);
      else toast.error(r.error ?? 'No se pudo traer de la Agenda');
      router.refresh();
    } finally { setBusy(false); }
  };
  // "Re-resolver precios": solo la cola local contra mapeo + tarifario actuales (no va a la Agenda; más rápido que "Traer ahora").
  const reresolver = async () => {
    setBusy(true);
    try {
      const r = await reresolverPreciosAction();
      if (r.ok) toast.success(r.reclasificados ? `${r.reclasificados} expediente${r.reclasificados === 1 ? '' : 's'} re-resuelto${r.reclasificados === 1 ? '' : 's'} con el mapeo y el tarifario actuales` : 'La cola ya estaba al día: nada cambió');
      else toast.error(r.error);
      router.refresh();
    } finally { setBusy(false); }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Por facturar · Agenda</h1>
          <div className="page-subtitle">Expedientes de evaluación <strong>terminados</strong> con cobro pendiente en la Agenda de Golden, con su precio del tarifario (<strong>sin IVA</strong>). Psicométricas quedan fuera (trato aparte).</div>
        </div>
        <div className="page-actions">
          {disponible && <Link href="/por-facturar/produccion" className="btn btn-ghost" data-accion="produccion" title="Producción por mes de terminación: terminado vs facturado vs cobrado, backlog y sin fecha"><I.TrendUp size={13} /> Producción por mes</Link>}
          {disponible && <Link href="/por-facturar/atrasados" className="btn btn-ghost" data-accion="atrasados-por-mes" title="Lo listo y sin facturar por mes de resultado, contra un mes de corte: Prioridad 1 (meses anteriores), Prioridad 2 (mes de corte) y sin mapear. Se puede imprimir."><I.Calendar size={13} /> Atrasados por mes</Link>}
          {puedeFacturar && disponible && (
            <button className="btn btn-ghost" onClick={() => void reresolver()} disabled={busy} data-accion="re-resolver" title="Vuelve a clasificar la cola local contra el mapeo y el tarifario actuales, sin ir a la Agenda">
              <I.Coins size={13} /> Re-resolver precios
            </button>
          )}
          {puedeFacturar && disponible && (
            <button className="btn btn-secondary" onClick={() => void traer()} disabled={busy || !configurada} title={configurada ? 'GET /expedientes?cambiadosDesde=… de la Agenda' : 'Este deploy no tiene llave de la Agenda'}>
              <I.Refresh size={13} /> {busy ? 'Trayendo…' : 'Traer ahora'}
            </button>
          )}
        </div>
      </div>

      {!disponible && (
        <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 16 }} role="status">
          <div className="card-pad" style={{ fontSize: 13 }}>Falta aplicar la migración <strong>016_facturacion_agenda</strong> en esta base.</div>
        </div>
      )}
      {disponible && !configurada && (
        <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 16 }} role="status">
          <div className="card-pad" style={{ fontSize: 13 }}>Este deploy no tiene <strong>FACTURACION_API_KEY_AGENDA</strong>: no se trae nada de la Agenda ni se le escribe. Lo que se vea acá viene de pruebas o de un webhook.</div>
        </div>
      )}
      {/* 048: solo un aviso (no crea ningún documento): se facturaron por anticipado y la Agenda las cerró sin cobro */}
      {anticipadasSinResultado && anticipadasSinResultado.n > 0 && (
        <div className="card" style={{ borderColor: 'var(--wine)', marginBottom: 16 }} role="status" data-aviso-anticipadas={anticipadasSinResultado.n} data-monto={anticipadasSinResultado.monto}>
          <div className="card-pad" style={{ fontSize: 13, display: 'grid', gap: 6 }}>
            <div><strong>{textoAvisoAnticipadas(anticipadasSinResultado, Q)}</strong> <span className="cell-mute">sin IVA · se facturaron por anticipado y en la Agenda quedaron sin cobro (desiste, no se presentó, cancelado). Revisá con el cliente si corresponde una nota de crédito: el sistema no crea ningún documento.</span></div>
            <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
              {anticipadasSinResultado.filas.slice(0, 20).map(f => (
                <li key={f.componenteId} data-anticipada-sin-resultado={f.componenteId}>
                  <span className="cell-strong">factura {f.noFactura || '—'}</span> · {f.nit ? <Link href={`/por-facturar/${encodeURIComponent('n-' + f.nit)}?cobro=todos`} style={{ color: 'var(--ink)' }}>{f.cliente}</Link> : f.cliente} · {f.persona || f.idExterno} · {f.servicio.toLowerCase()} · <span className="cell-mute">{f.estadoPrueba || f.motivo || 'sin cobro'}</span> · <span className="num">{Q(f.monto)}</span>
                </li>
              ))}
            </ul>
            {anticipadasSinResultado.n > 20 && <div className="cell-mute" style={{ fontSize: 12 }}>y {anticipadasSinResultado.n - 20} más.</div>}
          </div>
        </div>
      )}
      {disponible && configurada && !writeback && (
        <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 16 }} role="status">
          <div className="card-pad" style={{ fontSize: 13 }}><strong>FACTURAR_WRITEBACK apagado</strong>: facturar deja todo en financiero pero no escribe el cobro de vuelta a la Agenda (corrida en seco).</div>
        </div>
      )}

      <div className="kpi-grid" style={{ gridTemplateColumns: `repeat(${ep ? 9 : 8}, 1fr)`, marginBottom: 14 }}>
        <div className="kpi" data-kpi="listos"><div className="kpi-label">Listos para facturar</div><div className="kpi-value">{kpis.listos}</div><div className="kpi-delta"><span className="vs">{kpis.clientes} cliente{kpis.clientes === 1 ? '' : 's'} · {total} expedientes en total</span></div></div>
        <div className="kpi" data-kpi="pendientes" title="Pruebas que esperan resultado en la Agenda (polígrafo en cola / agendado, socio en proceso…): se cobran cuando la Agenda cargue el resultado"><div className="kpi-label">Pendiente de resultado</div><div className="kpi-value" style={{ color: 'var(--ink-3)' }}>{kpis.pendientes}</div><div className="kpi-delta"><span className="vs">{kpis.pendientesExpedientes} candidato{kpis.pendientesExpedientes === 1 ? '' : 's'}{kpis.parciales ? ` · ${kpis.parciales} con cobro parcial` : ''}</span></div></div>
        {ep && <div className="kpi" data-kpi="en-proceso" role="button" tabIndex={0} aria-pressed={soloEnProceso} onClick={alternarEnProceso} onKeyDown={e => { if (e.key === 'Enter') alternarEnProceso(); }} style={{ cursor: 'pointer', outline: soloEnProceso ? '2px solid var(--ink-3)' : undefined }} title={`Lo que ya está agendado o en curso y se va a poder facturar cuando termine. Es un estimado, sin IVA: ${Q(ep.valorConPrecio)} con precio (${ep.conPrecio}) + ${Q(ep.valorEstimado)} estimado con el precio metropolitano porque todavía no hay visita (${ep.estimadas}). En riesgo (desiste / no se presentó): ${Q(ep.valorEnRiesgo)}, no suma. Clic: ver los clientes con trabajo en proceso.`}><div className="kpi-label">En proceso (al terminar)</div><div className="kpi-value" style={{ color: 'var(--ink-2, var(--ink-3))' }}>{Q(ep.valor)}</div><div className="kpi-delta"><span className="vs">{ep.pruebas} prueba{ep.pruebas === 1 ? '' : 's'}<br />+ {ep.sinEstimar} sin estimar · {ep.enRiesgo} en riesgo{ep.estancadas ? ` · ${ep.estancadas} con más de 90 días` : ''}</span></div></div>}
        <div className="kpi" data-kpi="total"><div className="kpi-label">Total sin IVA</div><div className="kpi-value">{Q(kpis.totalSinIva)}</div><div className="kpi-delta"><span className="vs">con IVA {Q(kpis.totalConIva)}</span></div></div>
        <div className="kpi" data-kpi="sin-tarifa"><div className="kpi-label">Sin tarifa</div><div className="kpi-value" style={{ color: kpis.sinTarifa ? 'var(--burnt, #b5651d)' : undefined }}>{kpis.sinTarifa}</div><div className="kpi-delta"><span className="vs">falta cargarla en el tarifario</span></div></div>
        <div className="kpi" data-kpi="sin-mapear" role="button" tabIndex={0} onClick={irASinMapear} onKeyDown={e => { if (e.key === 'Enter') irASinMapear(); }} style={{ cursor: 'pointer' }} title="Ver las empresas sin mapear"><div className="kpi-label">Cliente sin mapear</div><div className="kpi-value" style={{ color: kpis.sinMapear ? 'var(--wine)' : undefined }}>{kpis.sinMapear}</div><div className="kpi-delta"><span className="vs">{sinMapear.empresas} empresa{sinMapear.empresas === 1 ? '' : 's'} de la Agenda · mapear →</span></div></div>
        <div className="kpi" data-kpi="detalles" role="button" tabIndex={0} onClick={() => setPestana('detalles')} onKeyDown={e => { if (e.key === 'Enter') setPestana('detalles'); }} style={{ cursor: 'pointer' }} title="Detalles de facturación pendientes de aprobación del cliente"><div className="kpi-label">Detalles por aprobar</div><div className="kpi-value" style={{ color: detalles.enviada.n || detalles.con_observaciones.n ? 'var(--burnt, #b5651d)' : undefined }}>{detalles.borrador.n + detalles.enviada.n + detalles.con_observaciones.n}</div><div className="kpi-delta"><span className="vs">{detalles.con_observaciones.n ? <span className="badge badge-wine" style={{ fontSize: 10, marginRight: 4 }} data-badge-observaciones>{detalles.con_observaciones.n} con observaciones</span> : null}{detalles.aprobada.n} aprobado{detalles.aprobada.n === 1 ? '' : 's'} listo{detalles.aprobada.n === 1 ? '' : 's'} para facturar →</span></div></div>
        <div className="kpi" data-kpi="facturados"><div className="kpi-label">Facturados desde acá</div><div className="kpi-value">{kpis.facturados}</div><div className="kpi-delta"><span className="vs" style={{ color: kpis.writebackPendiente ? 'var(--wine)' : undefined }}>{kpis.writebackPendiente ? `${kpis.writebackPendiente} sin confirmar en Agenda` : 'todos confirmados en Agenda'}</span></div></div>
        <div className="kpi" data-kpi="excluidos"><div className="kpi-label">Excluidos de la cola</div><div className="kpi-value" style={{ color: 'var(--ink-3)' }}>{kpis.excluidos + kpis.excluidosNoFactura}</div><div className="kpi-delta"><span className="vs">{kpis.excluidos} psicométricas · {kpis.excluidosNoFactura} de empresas que no se facturan</span></div></div>
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-pad" style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5 }}>
          <div><span className="cell-mute">Última corrida:</span> <span data-sync="ultima">{sync?.ultimaCorrida ? formatearFechaConHora(sync.ultimaCorrida) : 'nunca'}</span></div>
          <div><span className="cell-mute">Resultado:</span> {sync?.ultimoResultado || '—'}</div>
          <div><span className="cell-mute">Sincronizado hasta:</span> <span className="num">{sync?.ultimoActualizadoEn ? formatearFechaConHora(sync.ultimoActualizadoEn) : '—'}</span></div>
          <div className="cell-mute">{sync?.corridas ?? 0} corrida{(sync?.corridas ?? 0) === 1 ? '' : 's'} · cron cada 15 min + webhook</div>
          {disponible && !agregadoEnSql && <div className="cell-mute" role="status" title="Sin la 017 los conteos se hacen con consultas livianas; con ella, en SQL">· falta la migración 017 (agregados en SQL)</div>}
        </div>
      </div>

      <div role="tablist" aria-label="Pestañas" style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
        <button role="tab" aria-selected={pestana === 'facturables'} className={'btn ' + (pestana === 'facturables' ? 'btn-secondary' : 'btn-ghost')} onClick={() => setPestana('facturables')}>Facturables <span className="cell-mute">({grupos.length} cliente{grupos.length === 1 ? '' : 's'})</span></button>
        <button role="tab" aria-selected={pestana === 'sin_mapear'} className={'btn ' + (pestana === 'sin_mapear' ? 'btn-secondary' : 'btn-ghost')} onClick={irASinMapear} data-tab="sin-mapear">Sin mapear <span className="cell-mute">({sinMapear.empresas} empresa{sinMapear.empresas === 1 ? '' : 's'} · {sinMapear.expedientes} exp.)</span></button>
        <button role="tab" aria-selected={pestana === 'detalles'} className={'btn ' + (pestana === 'detalles' ? 'btn-secondary' : 'btn-ghost')} onClick={() => setPestana('detalles')} data-tab="detalles">Detalles <span className="cell-mute">({detalles.borrador.n + detalles.enviada.n} por aprobar · {detalles.aprobada.n} aprobado{detalles.aprobada.n === 1 ? '' : 's'})</span>{detalles.con_observaciones.n ? <span className="badge badge-wine" style={{ fontSize: 10, marginLeft: 6 }}>{detalles.con_observaciones.n} respuesta{detalles.con_observaciones.n === 1 ? '' : 's'} del cliente</span> : null}</button>
        <button role="tab" aria-selected={pestana === 'no_facturan'} className={'btn ' + (pestana === 'no_facturan' ? 'btn-secondary' : 'btn-ghost')} onClick={() => setPestana('no_facturan')} data-tab="no-facturan">No se facturan <span className="cell-mute">({noFacturan.length} empresa{noFacturan.length === 1 ? '' : 's'} · {kpis.excluidosNoFactura} exp.)</span></button>
      </div>

      {pestana === 'detalles' ? <DetallesLista detalles={detallesLista} aperturas={aperturas} firmados={firmados} clientes={clientes} /> : pestana === 'no_facturan' ? <NoFacturanLista empresas={noFacturan} puede={puedeFacturar} /> : pestana === 'sin_mapear' ? <SinMapearLista qInicial={qSinMapear} totalEmpresas={sinMapear.empresas} totalExpedientes={sinMapear.expedientes} clientes={clientes} puede={puedeFacturar} /> : <>
      {intermediarios.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }} data-bloque="intermediarios">
          <div className="card-head"><div className="card-title">Intermediarios</div><div className="card-actions"><span className="cell-mute" style={{ fontSize: 11 }}>traen el negocio pero no pagan: se factura a quien paga cada expediente. Clic en una fila para ver solo sus clientes.</span></div></div>
          <table className="table">
            <thead><tr><th>Intermediario</th><th className="num">Expedientes en cola</th><th className="num">Con quién paga</th><th className="num">Faltan</th><th className="num">Total sin IVA</th><th style={{ width: 320 }}></th></tr></thead>
            <tbody>
              {intermediarios.map(i => (
                <tr key={i.id} className="clickable" style={{ cursor: 'pointer', background: via === i.id ? 'var(--bg-2)' : undefined }} onClick={() => setVia(v => (v === i.id ? null : i.id))} data-intermediario={i.nombre} aria-selected={via === i.id}>
                  <td><span className="cell-strong">{i.nombre}</span> <span className="badge badge-outline" style={{ fontSize: 10, marginLeft: 4 }}>Intermediario</span></td>
                  <td className="num">{i.expedientes}</td>
                  <td className="num">{i.conPagador || '—'}</td>
                  <td className="num" style={{ color: i.faltan ? 'var(--wine)' : undefined }} data-faltan={i.faltan}>{i.faltan || '—'}</td>
                  <td className="num">{i.totalSinIva ? Q(i.totalSinIva) : '—'}</td>
                  <td style={{ fontSize: 12 }}>
                    {i.pagadorPorExpediente
                      ? i.pendientes.map(pn => <Link key={pn.empresaIdExterno} href={`/por-facturar/${encodeURIComponent('e-' + pn.empresaIdExterno)}`} onClick={ev => ev.stopPropagation()} className="badge badge-wine" style={{ fontSize: 10.5, textDecoration: 'none', marginRight: 4 }} data-por-asignar={pn.expedientes}>{i.nombre} · Intermediario · {pn.expedientes} por asignar quién paga →</Link>)
                      : i.faltan > 0 ? <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={ev => { ev.stopPropagation(); irASinMapear(); }}>{i.pendientes.length} empresa{i.pendientes.length === 1 ? '' : 's'} sin mapear →</button> : null}
                    {i.faltan === 0 && <span className="cell-mute">todo con quién paga</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-pad" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5 }}>
          <input className="input" placeholder="Buscar cliente por nombre o NIT…" value={q} onChange={e => setQ(e.target.value)} style={{ minWidth: 300 }} aria-label="Buscar cliente" />
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={soloAccion} onChange={e => setSoloAccion(e.target.checked)} aria-label="Solo con tarifas faltantes" />
            Solo con tarifas faltantes <span className="cell-mute">({grupos.filter(g => g.sinTarifa).length})</span>
          </label>
          {antiguedad && <button type="button" className={'btn ' + (soloAtrasados ? 'btn-secondary' : 'btn-ghost')} style={{ fontSize: 12, color: atrasados.clientes && !soloAtrasados ? (atrasados.mas60 ? 'var(--wine)' : 'var(--amber)') : undefined }} onClick={alternarAtrasados} aria-pressed={soloAtrasados} data-chip-atrasados={atrasados.clientes} data-monto-atrasado={atrasados.monto} title={`Clientes con pruebas listas y sin facturar cuya fecha de resultado tiene ${DIAS_ATRASO.ambar} días o más (incluye lo que está en un detalle todavía sin facturar). Monto sin IVA; las pruebas sin tarifa cuentan en cantidad, no en monto. Clic: ver solo esos clientes.`}>Atrasados (+{DIAS_ATRASO.ambar} días): {atrasados.clientes} cliente{atrasados.clientes === 1 ? '' : 's'} · {Q(atrasados.monto)}</button>}
          {antiguedad && <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={exportarAtrasados} disabled={!atrasados.clientes} data-accion="exportar-atrasados" title="CSV para la gestión de cobro: cliente, NIT, pruebas y monto por mes de la fecha de resultado, la fecha más vieja y si hay pruebas sin tarifa"><I.Download size={12} /> Exportar atrasados</button>}
          {disponible && !antiguedad && <span className="cell-mute" role="status" title="Las columnas «+60 días» y «30–60 días» salen de la RPC de grupos de la migración 046">· falta la migración 046 (antigüedad)</span>}
          {intermediarioSel && <span className="badge badge-outline" data-filtro-via={intermediarioSel.nombre} style={{ fontSize: 11 }}>vía {intermediarioSel.nombre} <button type="button" onClick={() => setVia(null)} aria-label="Quitar el filtro de intermediario" style={{ border: 0, background: 'none', cursor: 'pointer', padding: '0 0 0 4px', color: 'inherit' }}>✕</button></span>}
          {soloAtrasados && <span className="badge badge-outline" data-filtro-atrasados style={{ fontSize: 11 }}>Solo atrasados (+{DIAS_ATRASO.ambar} días) <button type="button" onClick={() => setSoloAtrasados(false)} aria-label="Quitar el filtro de atrasados" style={{ border: 0, background: 'none', cursor: 'pointer', padding: '0 0 0 4px', color: 'inherit' }}>✕</button></span>}
          {soloEnProceso && <span className="badge badge-outline" data-filtro-en-proceso style={{ fontSize: 11 }}>Con trabajo en proceso <button type="button" onClick={() => setSoloEnProceso(false)} aria-label="Quitar el filtro de en proceso" style={{ border: 0, background: 'none', cursor: 'pointer', padding: '0 0 0 4px', color: 'inherit' }}>✕</button></span>}
          <span style={{ marginLeft: 'auto', color: 'var(--ink-4)' }}>{filas.length} cliente{filas.length === 1 ? '' : 's'}</span>
        </div>
      </div>

      <div className="card">
        <div className="table-scroll">
        <table className="table table-clientes" data-lista="clientes">
          <thead><tr><th className="col-cli">Cliente</th><th className="num">Listos</th><th className="num" title={`Pruebas listas y sin facturar con más de ${DIAS_ATRASO.rojo} días desde su fecha de resultado: cantidad · monto sin IVA`}>{ETIQUETA_TRAMO.mas60}</th><th className="num" title={`Pruebas listas y sin facturar con ${DIAS_ATRASO.ambar} a ${DIAS_ATRASO.rojo} días desde su fecha de resultado: cantidad · monto sin IVA`}>{ETIQUETA_TRAMO.de30a60}</th><th className="num">Total sin IVA</th><th className="num">Con IVA</th><th className="num" title="Lo que viene: pruebas agendadas o en curso, con su valor estimado sin IVA. No se puede facturar todavía.">En proceso</th><th className="num">Sin tarifa</th><th className="num">Sin mapear</th><th className="num">Facturados</th><th title="Fecha de resultado más vieja de lo listo y sin facturar">Desde</th><th>Estado</th></tr></thead>
          <tbody>
            {filas.length === 0 && <tr><td colSpan={12} style={{ textAlign: 'center', padding: 28, color: 'var(--ink-4)' }}>{soloEnProceso && !q && !intermediarioSel ? 'Ningún cliente con trabajo en proceso.' : soloAtrasados && !q && !intermediarioSel ? `Ningún cliente con pruebas de ${DIAS_ATRASO.ambar} días o más sin facturar.` : grupos.length === 0 ? (sinMapear.expedientes ? 'Ningún cliente con precio resuelto todavía: mapeá las empresas en la pestaña "Sin mapear".' : configurada ? 'Todavía no hay expedientes: corré "Traer ahora" o esperá el cron.' : 'Sin expedientes en esta base.') : intermediarioSel ? `Ningún cliente con expedientes en cola vía ${intermediarioSel.nombre}${intermediarioSel.faltan ? ': falta asignar quién paga' : ''}.` : 'Ningún cliente con esa búsqueda.'}</td></tr>}
            {filas.map(g => {
              const href = `/por-facturar/${encodeURIComponent(g.clave)}`;
              const ant = g.antiguedad ? resumirAntiguedad(g.antiguedad, hoyGt) : null;
              return (
                <tr key={g.clave} className="clickable" style={{ cursor: 'pointer' }} onClick={() => router.push(href)} data-grupo={g.clave}>
                  <td className="col-cli">
                    <Link href={href} onClick={ev => ev.stopPropagation()} className="cell-strong" style={{ textDecoration: 'none', color: 'var(--ink)' }}>{g.nombre}</Link>
                    {g.nit && viaNit[g.nit]?.length ? <span className="badge badge-outline" style={{ fontSize: 10, marginLeft: 6 }} data-chip-via={viaNit[g.nit].join(', ')} title={`Tiene expedientes en cola que trajo: ${viaNit[g.nit].join(', ')}`}>{textoVia(viaNit[g.nit])}</span> : null}
                    <div className="cell-mute" style={{ fontSize: 11 }}>{g.nit ? <span className="num">NIT {g.nit}{g.nombreExterno && g.nombreExterno !== g.nombre ? ` · en la Agenda: ${g.nombreExterno}` : ''}</span> : <span>Empresa de la Agenda sin mapear</span>}</div>
                  </td>
                  <td className="num cell-strong">{g.listos || '—'}</td>
                  <CeldaTramo c={ant?.mas60} tramo="mas60" />
                  <CeldaTramo c={ant?.de30a60} tramo="de30a60" />
                  <td className="num">{g.totalSinIva ? Q(g.totalSinIva) : '—'}</td>
                  <td className="num cell-mute">{g.totalConIva ? Q(g.totalConIva) : '—'}</td>
                  <td className="num" data-en-proceso={g.enProceso ? totalEnProceso(g.enProceso) : 0} title={g.enProceso ? `${g.enProceso.pruebas} con valor (${g.enProceso.estimadas} estimada${g.enProceso.estimadas === 1 ? '' : 's'}) · ${g.enProceso.sinEstimar} sin estimar · ${g.enProceso.enRiesgo} en riesgo${g.enProceso.estancadas ? ` · ${g.enProceso.estancadas} con más de 90 días` : ''}` : undefined}>{g.enProceso ? <>{g.enProceso.valor ? <span style={{ fontStyle: g.enProceso.estimadas ? 'italic' : undefined }}>{Q(g.enProceso.valor)}</span> : <span className="cell-mute">sin estimar</span>}<div className="cell-mute" style={{ fontSize: 11 }}>{totalEnProceso(g.enProceso)} prueba{totalEnProceso(g.enProceso) === 1 ? '' : 's'}{g.enProceso.enRiesgo ? ` · ${g.enProceso.enRiesgo} en riesgo` : ''}</div></> : <span className="cell-mute">—</span>}</td>
                  <td className="num" style={{ color: g.sinTarifa ? 'var(--burnt, #b5651d)' : undefined }}>{g.sinTarifa || '—'}</td>
                  <td className="num" style={{ color: g.sinMapear ? 'var(--wine)' : undefined }}>{g.sinMapear || '—'}</td>
                  <td className="num">{g.facturados || '—'}{g.writebackPendiente ? <span className="badge badge-wine" style={{ fontSize: 10, marginLeft: 6 }} title="Factura creada, falta confirmar en Agenda">{g.writebackPendiente} sin confirmar</span> : null}</td>
                  <td className="num cell-mute" style={{ fontSize: 12, whiteSpace: 'nowrap' }} data-desde={ant?.masVieja ?? ''} data-dias={ant?.diasMasVieja ?? ''} title={ant ? (ant.masVieja ? 'Fecha de resultado más vieja de lo listo y sin facturar' : 'Nada listo con fecha') : 'Ingreso más antiguo en cola'}>{ant ? (ant.masVieja ? <>{ant.masVieja}<div style={{ fontSize: 11, color: COLOR_TRAMO[tramoDe(ant.diasMasVieja)] }}>{textoHace(ant.diasMasVieja)}</div></> : '—') : g.fechaIngresoMasAntigua ?? '—'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {g.sinMapear > 0 && <span className="badge badge-wine" style={{ fontSize: 10 }}>Sin mapear</span>}
                    {g.sinTarifa > 0 && <span className="badge badge-warn" style={{ fontSize: 10, marginLeft: g.sinMapear ? 4 : 0 }}>Sin tarifa</span>}
                    {!g.sinMapear && !g.sinTarifa && g.listos > 0 && <span className="badge badge-olive" style={{ fontSize: 10 }}>Listo</span>}
                    {!g.sinMapear && !g.sinTarifa && !g.listos && <span className={'badge ' + (g.enDetalle ? 'badge-warn' : 'badge-mute')} style={{ fontSize: 10 }} title={g.enDetalle ? 'Todo lo listo está reservado en detalles que todavía no se facturan' : undefined}>{g.enDetalle ? 'En detalle' : g.enProceso && !g.facturados ? 'En proceso' : 'Al día'}</span>}
                    {g.conMegapaca > 0 && <span className="badge badge-outline" style={{ fontSize: 10, marginLeft: 4 }} title="Expedientes con cobro Megapaca aparte">Megapaca</span>}
                    {g.nit && (paquetesPorNit?.[g.nit] ?? []).map(pq => { const est = estadoEfectivo(pq, hoyGt); return est === 'por_agotarse' || est === 'agotado' || est === 'vence_pronto' || est === 'vencido' ? <span key={pq.id} className={'badge ' + (est === 'por_agotarse' || est === 'vence_pronto' ? 'badge-warn' : 'badge-wine')} style={{ fontSize: 10, marginLeft: 4 }} data-badge-paquete={est} title={`Paquete ${pq.correlativo}`}>{est === 'por_agotarse' ? 'Por agotarse' : est === 'agotado' ? 'Agotado' : est === 'vence_pronto' ? 'Vence pronto' : 'Paquete vencido'}</span> : <span key={pq.id} className="badge badge-outline" style={{ fontSize: 10, marginLeft: 4 }} data-badge-paquete={est} title={`Paquete ${pq.correlativo}`}>Paquete</span>; })}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </div>
      </>}
    </div>
  );
}

/** 046: «3 · Q1,200 (+1 sin tarifa)» en rojo (+60) o ámbar (30–60); «—» si no hay nada en ese tramo. */
function CeldaTramo({ c, tramo }: { c: CeldaAntiguedad | undefined; tramo: TramoAntiguedad }) {
  const n = c ? totalCelda(c) : 0;
  return <td className="num" style={{ whiteSpace: 'nowrap', fontSize: 12.5, color: n ? COLOR_TRAMO[tramo] : undefined, fontWeight: n ? 600 : undefined }} data-tramo={tramo} data-pruebas={n} data-monto={c?.monto ?? 0} title={n && c ? `${n} prueba${n === 1 ? '' : 's'} con ${ETIQUETA_TRAMO[tramo]}${c.sinTarifa ? ` · ${c.sinTarifa} sin tarifa (no suman monto)` : ''}` : undefined}>{n && c ? <>{c.pruebas ? `${c.pruebas} · Q${Math.round(c.monto).toLocaleString('en-US')}` : null}{c.sinTarifa ? <div style={{ fontSize: 11, fontWeight: 400, opacity: 0.85 }}>{c.pruebas ? '+' : ''}{c.sinTarifa} sin tarifa</div> : null}</> : <span className="cell-mute">—</span>}</td>;
}

/** 018: empresas marcadas "no se factura" por este flujo, con motivo y botón para revertir (facturar_agenda). */
function NoFacturanLista({ empresas, puede }: { empresas: EmpresaNoFactura[]; puede: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const quitar = async (e: EmpresaNoFactura) => {
    setBusy(e.empresaIdExterno);
    try {
      const r = await quitarNoFacturaAction(e.empresaIdExterno);
      if (r.ok) { toast.success(`"${e.empresaNombreExterno}" vuelve a la cola · ${r.reclasificados} expediente(s) re-resueltos`); router.refresh(); } else toast.error(r.error);
    } finally { setBusy(null); }
  };
  return (
    <div className="card">
      <div className="card-head"><div className="card-title">Empresas que no se facturan por evaluaciones</div><div className="card-actions"><span className="cell-mute" style={{ fontSize: 11 }}>internas / intercompany / reclutamiento (Fase A). Sus expedientes quedan fuera de la cola; es reversible.</span></div></div>
      <table className="table" data-lista="no-facturan">
        <thead><tr><th>Empresa en la Agenda</th><th>Motivo</th><th className="num">Expedientes</th><th>Marcada por</th><th style={{ width: 200 }}></th></tr></thead>
        <tbody>
          {empresas.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', padding: 28, color: 'var(--ink-4)' }}>Ninguna empresa marcada. Se marca desde el detalle de una empresa sin mapear: &quot;No se factura (interno / no aplica)&quot;.</td></tr>}
          {empresas.map(e => (
            <tr key={e.empresaIdExterno} data-empresa={e.empresaIdExterno}>
              <td><Link href={`/por-facturar/${encodeURIComponent('e-' + e.empresaIdExterno)}`} className="cell-strong" style={{ textDecoration: 'none', color: 'var(--ink)' }}>{e.empresaNombreExterno || '—'}</Link><div className="cell-mute" style={{ fontSize: 11 }}>{e.empresaIdExterno}</div></td>
              <td style={{ fontSize: 12.5 }}>{e.motivo || <span className="cell-mute">—</span>}</td>
              <td className="num">{e.expedientes}</td>
              <td className="cell-mute" style={{ fontSize: 12 }}>{e.marcadoPor || '—'}</td>
              <td>{puede && <button className="btn btn-ghost" style={{ fontSize: 12 }} onClick={() => void quitar(e)} disabled={busy === e.empresaIdExterno} aria-label={`Quitar la marca de ${e.empresaNombreExterno}`}>{busy === e.empresaIdExterno ? 'Quitando…' : 'Volver a la cola'}</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 019: tablero de detalles de facturación (pre-liquidaciones) por estado: qué espera aprobación del cliente y qué ya se puede facturar. 031: Visto / Sin abrir en los enviados. 032: ícono de firmado en papel. */
function DetallesLista({ detalles, aperturas, firmados, clientes }: { detalles: DetalleFacturacion[]; aperturas: Record<string, ResumenAperturas>; firmados: string[]; clientes: ClienteSlim[] }) {
  // nombre del cliente por NIT (antes solo se veía «NIT …»)
  const nombrePorNit = new Map<string, string>();
  for (const c of clientes) { const k = nitComparable(c.nit); if (k && !nombrePorNit.has(k)) nombrePorNit.set(k, (c.name || c.razonSocial || '').trim()); }
  const router = useRouter();
  const conFirmado = new Set(firmados);
  const [estado, setEstado] = useState<EstadoDetalle | 'vivos' | 'todos'>('vivos');
  const filas = detalles.filter(d => estado === 'todos' ? true : estado === 'vivos' ? !['facturada', 'anulada', 'anulada_por_factura'].includes(d.estado) : d.estado === estado);
  const conObs = detalles.filter(d => d.estado === 'con_observaciones').length;
  const n = (e: EstadoDetalle) => detalles.filter(d => d.estado === e).length;
  return (
    <>
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-pad" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5 }}>
          {([['vivos', `En curso (${n('borrador') + n('enviada') + n('con_observaciones') + n('aprobada')})`], ['borrador', `Borrador (${n('borrador')})`], ['enviada', `Enviada al cliente (${n('enviada')})`], ['con_observaciones', `Respuestas del cliente (${conObs})`], ['aprobada', `Aprobada · lista para facturar (${n('aprobada')})`], ['facturada', `Facturada (${n('facturada')})`], ['anulada', `Anulada (${n('anulada')})`], ['anulada_por_factura', `Anulado por factura (${n('anulada_por_factura')})`], ['todos', `Todos (${detalles.length})`]] as const).map(([k, label]) => (
            <button key={k} className={'btn ' + (estado === k ? 'btn-secondary' : 'btn-ghost')} style={{ fontSize: 12 }} onClick={() => setEstado(k)} data-filtro-detalle={k}>{label}</button>
          ))}
          <span className="cell-mute" style={{ marginLeft: 'auto' }}>Flujo: generar → enviar al cliente → aprobado → facturar</span>
        </div>
      </div>
      <div className="card">
        <table className="table" data-lista="detalles">
          <thead><tr><th>Detalle</th><th>Cliente</th><th>Estado</th><th className="num">Procesos</th><th className="num">Total con IVA</th><th>Enviado</th><th>Aprobado</th><th>Factura</th></tr></thead>
          <tbody>
            {filas.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', padding: 28, color: 'var(--ink-4)' }}>{detalles.length === 0 ? 'Todavía no hay detalles: se generan desde el cliente, seleccionando sus expedientes.' : 'Ningún detalle con ese filtro.'}</td></tr>}
            {filas.map(d => (
              <tr key={d.id} className="clickable" style={{ cursor: 'pointer' }} onClick={() => router.push(`/por-facturar/detalle/${d.id}`)} data-detalle={d.correlativo}>
                <td><Link href={`/por-facturar/detalle/${d.id}`} onClick={ev => ev.stopPropagation()} className="cell-strong" style={{ textDecoration: 'none', color: 'var(--ink)' }}>{d.correlativo}</Link><div className="cell-mute" style={{ fontSize: 11 }}>{formatearFechaCorta(d.createdAt)} · {d.creadoPor || '—'}</div></td>
                <td style={{ fontSize: 12.5 }} data-cliente-detalle><span className="cell-strong">{nombrePorNit.get(nitComparable(d.nit)) || '—'}</span>{d.titulo ? <div className="cell-mute" style={{ fontSize: 11 }}>{d.titulo}</div> : null}<div className="cell-mute num" style={{ fontSize: 11 }}>NIT {d.nit}</div></td>
                <td><span className={'badge ' + BADGE_ESTADO_DETALLE[d.estado]} style={{ fontSize: 10 }} data-estado-detalle={d.estado}>{ETIQUETA_ESTADO_DETALLE[d.estado]}</span>{d.version > 1 ? <span className="cell-mute" style={{ fontSize: 11, marginLeft: 4 }}>v{d.version}</span> : null}{conFirmado.has(d.id) && <span title="Detalle firmado en papel subido (respaldo en el sistema)" aria-label="Firmado en papel" style={{ marginLeft: 6, color: 'var(--olive)', verticalAlign: 'middle' }} data-firmado="si"><I.Paperclip size={12} /></span>}</td>
                <td className="num">{d.expedientes}</td>
                <td className="num cell-strong">{Q(d.total)}</td>
                <td className="cell-mute" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{d.enviadaEn ? formatearFechaCorta(d.enviadaEn) : '—'}{d.estado === 'enviada' && d.enviadaEn && (() => { const b = badgeVisto(aperturas[d.id], d.enviadaEn, formatearFechaCompacta); return <span className={'badge ' + (b.visto ? 'badge-olive' : 'badge-mute')} style={{ fontSize: 10, marginLeft: 6 }} title={b.title} data-visto={b.visto ? 'si' : 'no'}>{b.texto}</span>; })()}</td>
                <td className="cell-mute" style={{ fontSize: 12 }}>{d.aprobadaEn ? `${formatearFechaCorta(d.aprobadaEn)} · ${d.aprobadoPor}` : '—'}</td>
                <td style={{ fontSize: 12 }}>{d.noFactura ? <Link href={`/facturacion/${d.facturaAppId ?? ''}`} onClick={ev => ev.stopPropagation()} className="cell-strong" style={{ textDecoration: 'none', color: 'var(--ink)' }}>{d.noFactura}</Link> : <span className="cell-mute">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
