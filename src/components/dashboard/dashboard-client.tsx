'use client';

import { useRouter } from 'next/navigation';
import { I } from '@/components/common/icons';
import { InfoTooltip } from '@/components/common/info-tooltip';
import { BannerOperativo } from '@/components/dashboard/banner-operativo';
import { Q } from '@/lib/utils';
import { explicar } from '@/lib/explicaciones';
import { colorServicio } from '@/lib/db/lineas-negocio';
import type { AgingEntry, MonthlyEntry, AIInsight } from '@/lib/types';
import type { DashboardKPIs, TopDeudor, LineStatsCC } from '@/lib/db/kpis';
import type { AnalisisCliente, ClienteClasificacion, Tendencia } from '@/lib/db/clientes-analisis';
import type { KPIsPagosPendientes } from '@/lib/db/planillas';

interface Props {
  /** META Y ESCENARIOS (038): avance de la meta del mes (null = sin meta guardada o rol sin acceso). */
  tarjetaMeta?: { meta: number; facturado: number; avance: number; faltan: number } | null;
  kpis: DashboardKPIs;
  lineStats: LineStatsCC[];
  aging: AgingEntry[];
  topDeudores: TopDeudor[];
  clientesRiesgo: AnalisisCliente[];
  alertaDeudasVencidas?: {
    montoTotal: number;
    cantidad: number;
    diasPromedio: number;
  } | null;
  pendientesKpis?: KPIsPagosPendientes;   // F-038.4
  esOperativo?: boolean;
  /** F-045: NCs pendientes de aprobación — solo se pasa si el usuario es admin. */
  alertaNCsPendientes?: { cantidad: number; monto: number } | null;
  /** FIX-DASHBOARD-ANALITICA-HIT: serie real facturado/cobrado 12m (antes mock MONTHLY). */
  evolucion: MonthlyEntry[];
  /** FIX-DASHBOARD-ANALITICA-HIT: alertas calculadas en vivo (antes mock AI_INSIGHTS). */
  alertas: AIInsight[];
  /** Saludo real por deploy: dueño de la config + fecha de Guatemala. */
  saludo: { saludo: string; nombre: string; fecha: string };
}

const RIESGO_BADGE: Record<ClienteClasificacion, { cls: string; text: string }> = {
  perdido:    { cls: 'badge-wine',    text: 'Perdido' },
  en_riesgo:  { cls: 'badge-warn',    text: 'En riesgo' },
  en_declive: { cls: 'badge-outline', text: 'En declive' },
  sano:       { cls: 'badge-olive',   text: 'Sano' },
  nuevo:      { cls: 'badge-mute',    text: 'Nuevo' },
  episodico:  { cls: 'badge-mute',    text: 'Episódico' },
};

function TendenciaIcon({ t }: { t: Tendencia }) {
  if (t === 'creciente')  return <I.ArrowUp size={11} style={{ color: 'var(--olive)' }} />;
  if (t === 'decreciente') return <I.ArrowDown size={11} style={{ color: 'var(--wine)' }} />;
  return <span style={{ display: 'inline-block', width: 9, height: 2, background: 'var(--ink-4)', borderRadius: 1 }} />;
}

export function DashboardClient({ kpis, lineStats, aging, topDeudores, clientesRiesgo, alertaDeudasVencidas, pendientesKpis, esOperativo, alertaNCsPendientes, evolucion, alertas, saludo, tarjetaMeta }: Props) {
  const router = useRouter();

  const agingTotal = aging.reduce((s, b) => s + b.amount, 0);
  const vencidoPct = kpis.porCobrarTotal > 0 ? (kpis.vencidoTotal / kpis.porCobrarTotal) * 100 : 0;
  const plus90 = aging[aging.length - 1];

  return (
    <div className="page">
      {/* Banner educativo para operativos (F-030 parte I) */}
      <BannerOperativo mostrar={!!esOperativo} />

      {/* Banner deudas vencidas (F-027 parte D) */}
      {alertaDeudasVencidas && (
        <button
          type="button"
          onClick={() => router.push('/deudas')}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
            width: '100%', textAlign: 'left',
            background: 'rgba(138, 42, 42, 0.08)', border: '1px solid var(--wine)',
            borderLeft: '4px solid var(--wine)', borderRadius: 6,
            padding: '12px 16px', marginBottom: 18, cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--wine)' }}>
            <I.Alert size={16} />
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>
              {Q(alertaDeudasVencidas.montoTotal)} en mora — {alertaDeudasVencidas.cantidad} deudas, {alertaDeudasVencidas.diasPromedio.toFixed(0)} días promedio.
            </span>
          </div>
          <span style={{ fontSize: 12.5, color: 'var(--wine)', display: 'flex', alignItems: 'center', gap: 4 }}>
            Ver detalle <I.ChevDown size={12} style={{ transform: 'rotate(-90deg)' }} />
          </span>
        </button>
      )}

      {/* F-045: banner NCs pendientes de aprobación (solo admin) */}
      {alertaNCsPendientes && (
        <button
          type="button"
          onClick={() => router.push('/notas-credito?estado=pendientes')}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
            width: '100%', textAlign: 'left',
            background: '#FBF1DC', border: '1px solid var(--warn)',
            borderLeft: '4px solid var(--warn)', borderRadius: 6,
            padding: '12px 16px', marginBottom: 18, cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--ink-2)' }}>
            <I.Alert size={16} style={{ color: 'var(--warn)' }} />
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>
              {alertaNCsPendientes.cantidad} nota{alertaNCsPendientes.cantidad === 1 ? '' : 's'} de crédito espera{alertaNCsPendientes.cantidad === 1 ? '' : 'n'} tu aprobación · <span className="num">{Q(alertaNCsPendientes.monto)}</span>
            </span>
          </div>
          <span style={{ fontSize: 12.5, color: 'var(--ink-2)', display: 'flex', alignItems: 'center', gap: 4 }}>
            Revisar <I.ChevDown size={12} style={{ transform: 'rotate(-90deg)' }} />
          </span>
        </button>
      )}

      {/* Header / saludo */}
      <div className="page-header">
        <div>
          <h1 className="page-title">{saludo.saludo}, <em>{saludo.nombre}</em>.</h1>
          <div className="page-subtitle">{saludo.fecha}</div>
        </div>
        <div className="page-actions">
          <button className="btn btn-secondary"><I.Refresh size={13} /> Sincronizar</button>
          <button className="btn btn-secondary"><I.Download size={13} /> Exportar</button>
        </div>
      </div>

      {/* AI Summary — TODO F-009: narrativa generada por IA (hoy texto estático) */}
      <div className="card" style={{ marginBottom: 20, background: 'var(--paper)', borderColor: 'var(--line-2)' }}>
        <div style={{ display: 'flex', padding: '22px 26px', gap: 18, alignItems: 'flex-start' }}>
          <div className="ai-avatar" style={{ width: 32, height: 32, flexShrink: 0 }}></div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--ink-4)', fontWeight: 500, marginBottom: 8 }}>
              Auros · Resumen del día
            </div>
            <p className="serif" style={{ fontSize: 19, lineHeight: 1.5, margin: 0, color: 'var(--ink)', maxWidth: 920, letterSpacing: '-0.005em' }}>
              La cartera total no cobrada suma <span className="num" style={{ fontWeight: 500 }}>{Q(kpis.carteraTotal)}</span> ({kpis.numCarteraTotal} facturas: {kpis.numPorCobrar} por cobrar + {kpis.numPendientes} pendientes), de los cuales <span className="num" style={{ fontWeight: 500, color: 'var(--wine)' }}>{Q(kpis.vencidoTotal)}</span> están <em style={{ fontStyle: 'italic', fontWeight: 400 }}>vencidos</em> en <span className="num" style={{ fontWeight: 500 }}>{kpis.numVencidas}</span> facturas. La tasa de cobranza global es <span className="num" style={{ fontWeight: 500 }}>{kpis.tasaCobranza.toFixed(1)}%</span>.
            </p>
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button className="btn btn-primary" onClick={() => router.push('/ai')}>
                <I.Sparkles size={13} /> Ver insights completos
              </button>
              <button className="btn btn-secondary" onClick={() => router.push('/facturacion')}>Revisar cartera vencida</button>
              <button className="btn btn-ghost">Marcar como leído</button>
            </div>
          </div>
        </div>
      </div>

      {/* META Y ESCENARIOS (038): «Meta del mes: 62 % · faltan Q133k» (solo admin y contador, y solo si hay meta guardada) */}
      {tarjetaMeta && (
        <button type="button" onClick={() => router.push('/meta')} className="card" data-tarjeta="meta-del-mes" title="Abrir Meta y escenarios"
          style={{ display: 'block', width: '100%', textAlign: 'left', cursor: 'pointer', padding: '12px 16px', marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'baseline', marginBottom: 6 }}>
            <span style={{ fontSize: 14 }}><strong>Meta del mes: {Math.round(tarjetaMeta.avance * 100)} %</strong> · {tarjetaMeta.faltan > 0 ? `faltan ${Q(Math.round(tarjetaMeta.faltan))}` : 'meta cubierta'}</span>
            <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{Q(Math.round(tarjetaMeta.facturado))} de {Q(Math.round(tarjetaMeta.meta))} sin IVA · ver escenarios →</span>
          </div>
          <div style={{ height: 8, borderRadius: 4, background: 'var(--bg-2)', overflow: 'hidden' }}><div style={{ width: `${Math.min(tarjetaMeta.avance, 1) * 100}%`, height: '100%', background: tarjetaMeta.avance >= 1 ? 'var(--olive)' : 'var(--accent)' }} /></div>
        </button>
      )}

      {/* KPIs */}
      <div className="kpi-grid" style={{ marginBottom: 6 }}>
        <Kpi label="Facturado · total"      value={kpis.facturadoTotal} info={explicar.facturadoTotal()} />
        <Kpi label="Cobrado · total"        value={kpis.cobradoTotal}   info={explicar.cobradoTotal()} />
        <Kpi label="Cartera total"          value={kpis.carteraTotal}   note={`${kpis.numCarteraTotal} facturas (emitida + pendiente)`} info={explicar.carteraTotal()} />
        <Kpi label="Por cobrar (emitida)"   value={kpis.porCobrarTotal} note={`${kpis.numPorCobrar} facturas activas`} info={explicar.porCobrarTotal()} />
        <Kpi label="Vencido · total"        value={kpis.vencidoTotal} tone="neg" note={`${kpis.numVencidas} facturas · crítico`} info={explicar.vencidoTotal(kpis.numVencidas)} />
        <Kpi label="Tasa de cobranza"    value={kpis.tasaCobranza} format="percent" info={explicar.tasaCobranza(kpis.tasaCobranza)} />
        <Kpi label="Facturas vencidas"   value={kpis.numVencidas} format="count" info={explicar.numVencidas(kpis.numVencidas)} />
      </div>
      {kpis.numServiciosActivos > kpis.numFacturasActivas && (
        <div style={{ fontSize: 11, color: 'var(--ink-4)', fontStyle: 'italic', marginBottom: 22 }}>
          * Los conteos son facturas consolidadas por NO.FACTURA. Algunas facturas incluyen múltiples servicios
          ({kpis.numServiciosActivos} servicios facturados en {kpis.numFacturasActivas} facturas activas).
        </div>
      )}
      {kpis.numServiciosActivos <= kpis.numFacturasActivas && <div style={{ marginBottom: 22 }} />}

      {/* F-038.4 + F-038.4.bis: card de pagos pendientes a empleados.
            Borde y mensaje principal priorizan la alerta MÁS CRÍTICA. */}
      {pendientesKpis && pendientesKpis.totalEmpleadosPendientes > 0 && (() => {
        const { alertasRojas: rojas, alertasNaranja: naranja, alertasAmarillas: amarillas } = pendientesKpis;
        const nivel: 'roja' | 'naranja' | 'amarilla' | 'normal' =
          rojas > 0 ? 'roja' : naranja > 0 ? 'naranja' : amarillas > 0 ? 'amarilla' : 'normal';
        const conf = {
          roja:     { borderColor: 'var(--wine)', bg: 'rgba(123, 28, 45, 0.05)', titulo: `🔴 ${rojas} requieren decisión`, color: 'var(--wine)' },
          naranja:  { borderColor: '#D97A1A',     bg: 'rgba(217, 122, 26, 0.05)', titulo: `⚠ ${naranja} por confirmar`,    color: '#D97A1A' },
          amarilla: { borderColor: 'var(--warn)', bg: undefined,                   titulo: `${amarillas} esperando pago`,   color: 'var(--ink-2)' },
          normal:   { borderColor: 'var(--line-2)', bg: undefined,                 titulo: `${pendientesKpis.totalEmpleadosPendientes} esperando pago`, color: 'var(--ink-2)' },
        }[nivel];
        return (
          <div className="card" style={{ marginBottom: 22, borderColor: conf.borderColor, background: conf.bg }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', padding: '14px 20px', gap: 14, alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 11.5, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--ink-4)', marginBottom: 6 }}>
                  ⏸ Pagos pendientes a empleados
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}>
                  <span className="num" style={{ fontSize: 22, fontWeight: 600, color: 'var(--ink)' }}>{Q(pendientesKpis.montoTotalPendiente)}</span>
                  <span style={{ fontSize: 12.5, color: conf.color, fontWeight: nivel === 'normal' ? 400 : 500 }}>{conf.titulo}</span>
                  {amarillas > 0 && nivel !== 'amarilla' && (
                    <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>· {amarillas} amarilla{amarillas === 1 ? '' : 's'}</span>
                  )}
                  {naranja > 0 && nivel !== 'naranja' && (
                    <span style={{ fontSize: 11, color: '#D97A1A' }}>· {naranja} naranja</span>
                  )}
                </div>
              </div>
              <button className="btn btn-secondary" onClick={() => router.push('/planillas/pendientes')}>
                Ver todos <I.ArrowRight size={11} />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Dos columnas: líneas + alertas */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 380px', gap: 20, marginBottom: 22 }}>
        <div className="card">
          <div className="card-head">
            <div className="card-title">Líneas de negocio<InfoTooltip text={explicar.lineasNegocio()} /></div>
            <div className="card-actions">
              <span style={{ fontSize: 11, color: 'var(--ink-4)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                {lineStats.filter(l => l.ccId !== null).length} líneas activas
              </span>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(Math.max(lineStats.length, 1), 4)}, 1fr)` }}>
            {lineStats.map((ln) => <LineCard key={ln.ccId ?? 'otros'} ln={ln} />)}
          </div>
        </div>

        {/* Alertas calculadas en vivo desde la base del deploy */}
        <div className="card">
          <div className="card-head">
            <div className="card-title">Alertas activas<InfoTooltip text={explicar.alertasAi()} /></div>
            {alertas.length > 0 && <span className="badge badge-wine">{alertas.length}</span>}
            <div className="card-actions">
              <button className="btn btn-ghost" style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => router.push('/ai')}>
                Ver todas <I.Chevron size={11} />
              </button>
            </div>
          </div>
          <div style={{ padding: 0 }}>
            {alertas.length === 0 ? (
              <div style={{ padding: '26px 20px', textAlign: 'center', fontSize: 12.5, color: 'var(--ink-4)' }}>
                Sin alertas activas — la cartera está bajo control.
              </div>
            ) : (
              alertas.map((al, i) => (
                <AlertRow key={al.id} alert={al} last={i === alertas.length - 1} />
              ))
            )}
          </div>
        </div>
      </div>

      {/* Chart + Aging */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 460px', gap: 20, marginBottom: 22 }}>
        {/* Evolución real: facturado por mes de emisión, cobrado por mes de cobro */}
        <div className="card">
          <div className="card-head">
            <div className="card-title">Evolución 12 meses<InfoTooltip text={explicar.evolucion12m()} /></div>
            <span style={{ fontSize: 11, color: 'var(--ink-4)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>Facturado vs Cobrado</span>
            <div className="card-actions">
              <button className="btn btn-ghost" style={{ padding: '3px 8px', fontSize: 11 }}>12M</button>
              <button className="btn btn-ghost" style={{ padding: '3px 8px', fontSize: 11, color: 'var(--ink-4)' }}>6M</button>
              <button className="btn btn-ghost" style={{ padding: '3px 8px', fontSize: 11, color: 'var(--ink-4)' }}>YTD</button>
            </div>
          </div>
          <div className="card-pad">
            <TrendChart data={evolucion} />
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">Aging de cartera<InfoTooltip text={explicar.aging()} /></div>
            <div className="card-actions">
              <span className="num" style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>{Q(agingTotal)}</span>
            </div>
          </div>
          <div className="card-pad">
            <AgingBars data={aging} />
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 14, lineHeight: 1.55, paddingTop: 12, borderTop: '1px solid var(--line-3)' }}>
              <strong style={{ color: 'var(--wine)', fontWeight: 600 }}>{vencidoPct.toFixed(1)}%</strong> de la cartera está vencida. El bucket <strong style={{ color: 'var(--ink)' }}>+90 días</strong> concentra <span className="num">{Q(plus90?.amount ?? 0)}</span> en <span className="num">{plus90?.count ?? 0}</span> facturas.
            </div>
          </div>
        </div>
      </div>

      {/* Top deudores */}
      <div className="card">
        <div className="card-head">
          <div className="card-title">Top 5 deudores<InfoTooltip text={explicar.topDeudores()} /></div>
          <div className="card-actions">
            <button className="btn btn-ghost" style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => router.push('/clientes')}>
              Ver todos los clientes <I.Chevron size={11} />
            </button>
          </div>
        </div>
        <table className="table" style={{ tableLayout: 'fixed' }}>
          <thead>
            <tr>
              <th style={{ width: 26 }}></th>
              <th style={{ width: '32%' }}>Cliente</th>
              <th className="num" style={{ width: '14%' }}>Saldo total</th>
              <th className="num" style={{ width: '12%' }}>Vencido</th>
              <th className="num" style={{ width: '10%' }}>% vencido</th>
              <th style={{ width: 140 }}>Aging</th>
              <th className="num" style={{ width: '10%' }}>Facturas</th>
              <th style={{ width: 80 }}></th>
            </tr>
          </thead>
          <tbody>
            {topDeudores.map((c, i) => {
              const pct = c.balance > 0 ? Math.round((c.vencido / c.balance) * 100) : 0;
              return (
                <tr key={c.custId} className="clickable" onClick={() => router.push(`/clientes/${c.custId}`)}>
                  <td className="num cell-mute">{i + 1}</td>
                  <td className="cell-strong" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.name}>{c.name}</td>
                  <td className="num cell-strong" style={{ whiteSpace: 'nowrap' }}>{Q(c.balance)}</td>
                  <td className="num" style={{ color: c.vencido > 0 ? 'var(--wine)' : 'var(--ink-3)', whiteSpace: 'nowrap' }}>{Q(c.vencido)}</td>
                  <td className="num" style={{ whiteSpace: 'nowrap' }}>{pct}%</td>
                  <td><MiniAgingBar balance={c.balance} vencido={c.vencido} /></td>
                  <td className="num cell-mute" style={{ whiteSpace: 'nowrap' }}>{c.numFacturas}</td>
                  <td><button className="modal-close"><I.More size={14} /></button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Clientes en riesgo (retención) */}
      <div className="card" style={{ marginTop: 22 }}>
        <div className="card-head">
          <div className="card-title">Clientes en riesgo<InfoTooltip text={explicar.clientesRiesgo()} /></div>
          <span style={{ fontSize: 11, color: 'var(--ink-4)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
            ventana 12 meses · ordenados por impacto
          </span>
          <div className="card-actions">
            <button className="btn btn-ghost" style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => router.push('/clientes')}>
              Ver todos <I.Chevron size={11} />
            </button>
          </div>
        </div>
        {clientesRiesgo.length === 0 ? (
          <div className="card-pad" style={{ textAlign: 'center', color: 'var(--ink-4)', padding: 32, fontSize: 12.5 }}>
            Sin clientes en riesgo en la ventana.
          </div>
        ) : (
          <table className="table" style={{ tableLayout: 'fixed' }}>
            <thead>
              <tr>
                <th style={{ width: '34%' }}>Cliente</th>
                <th style={{ width: '14%' }}>Clasificación</th>
                <th className="num" style={{ width: '18%' }}>Facturaba (prom./mes)</th>
                <th className="num" style={{ width: '14%' }}>Sin facturar</th>
                <th style={{ width: '14%' }}>Tendencia</th>
                <th style={{ width: 40 }}></th>
              </tr>
            </thead>
            <tbody>
              {clientesRiesgo.map(c => {
                const badge = RIESGO_BADGE[c.clasificacion];
                return (
                  <tr key={c.custId} className="clickable" onClick={() => router.push(`/clientes/${c.custId}`)}>
                    <td className="cell-strong" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.nombre}>{c.nombre}</td>
                    <td><span className={'badge ' + badge.cls}>{badge.text}</span></td>
                    <td className="num cell-strong" style={{ whiteSpace: 'nowrap' }}>{Q(c.montoPromedio)}</td>
                    <td className="num" style={{ color: c.mesesSinFacturar > 2 ? 'var(--wine)' : 'var(--ink-2)', whiteSpace: 'nowrap' }}>
                      {c.mesesSinFacturar.toFixed(1)} m
                    </td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>
                        <TendenciaIcon t={c.tendencia} />
                        {c.tendencia === 'creciente' ? 'creciente' : c.tendencia === 'decreciente' ? 'decreciente' : 'estable'}
                      </span>
                    </td>
                    <td><button className="modal-close"><I.More size={14} /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/* ============= Subcomponentes ============= */

interface KpiProps {
  label: string;
  value: number;
  format?: 'currency' | 'percent' | 'count';
  tone?: 'neg';
  note?: string;
  info?: string;
}

function Kpi({ label, value, format = 'currency', tone, note, info }: KpiProps) {
  return (
    <div className="kpi">
      <div className="kpi-label" style={{ display: 'flex', alignItems: 'center' }}>
        {label}
        {info && <InfoTooltip text={info} ariaLabel={`Más información sobre ${label}`} />}
      </div>
      <div className="kpi-value">
        {format === 'percent' ? (
          <>{value.toFixed(1)}<span style={{ fontSize: 14, color: 'var(--ink-3)', marginLeft: 2 }}>%</span></>
        ) : format === 'count' ? (
          <>{value.toLocaleString('en-US')}</>
        ) : (
          <><span className="currency">Q</span>{Math.round(value).toLocaleString('en-US')}</>
        )}
      </div>
      {note && (
        <div className={'kpi-delta ' + (tone ?? '')}>
          <I.Alert size={11} /> {note}
        </div>
      )}
    </div>
  );
}

function LineCard({ ln }: { ln: LineStatsCC }) {
  const color = colorServicio(ln.name);
  const sinMovimiento = ln.facturado === 0 && ln.count === 0;
  const healthDot = sinMovimiento ? 'var(--ink-4)' : { good: 'var(--olive)', warn: 'var(--amber)', bad: 'var(--wine)' }[ln.health];
  const healthLabel = sinMovimiento ? 'Sin movimiento' : { good: 'Saludable', warn: 'Riesgo', bad: 'Crítico' }[ln.health];
  return (
    <div style={{ padding: 18, borderRight: '1px solid var(--line-3)', position: 'relative' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
        <span className="dot" style={{ background: color }}></span>
        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>{ln.name}</span>
        <span style={{ marginLeft: 'auto', fontSize: 10, color: 'var(--ink-4)', fontFamily: 'var(--mono)' }}>{ln.count}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 4 }}>
        <span className="num" style={{ fontSize: 22, fontWeight: 500, letterSpacing: '-0.02em' }}>{ln.tasa.toFixed(1)}%</span>
        <span style={{ fontSize: 10.5, color: 'var(--ink-4)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>tasa cobranza</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, marginBottom: 10 }}>
        <span style={{ width: 6, height: 6, borderRadius: '50%', background: healthDot }}></span>
        <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>{healthLabel}</span>
      </div>
      <div style={{ height: 4, background: 'var(--bg-2)', borderRadius: 2, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${Math.min(ln.tasa, 100)}%`, background: healthDot, borderRadius: 2 }}></div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 11, color: 'var(--ink-3)' }}>
        <span>Facturado <span className="num" style={{ color: 'var(--ink-2)' }}>{Q(ln.facturado)}</span></span>
        <span>Cobrado <span className="num" style={{ color: 'var(--ink-2)' }}>{Q(ln.cobrado)}</span></span>
      </div>
    </div>
  );
}

function AlertRow({ alert, last }: { alert: AIInsight; last: boolean }) {
  const sevMap = {
    critical: { icon: 'Alert' as const, cls: 'wine',   label: 'Crítico' },
    warning:  { icon: 'Alert' as const, cls: 'warn',   label: 'Atención' },
    info:     { icon: 'Info' as const,  cls: 'indigo', label: 'Info' },
  };
  const sev = sevMap[alert.severity];
  const Ico = I[sev.icon];
  const bgMap = { wine: 'var(--wine)', warn: 'var(--amber)', indigo: 'var(--indigo)' };
  return (
    <div style={{ padding: '14px 20px', borderBottom: last ? 'none' : '1px solid var(--line-3)' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 6 }}>
        <div style={{ width: 18, height: 18, borderRadius: 4, background: bgMap[sev.cls as keyof typeof bgMap], color: 'var(--paper)', display: 'grid', placeItems: 'center', flexShrink: 0, marginTop: 1 }}>
          <Ico size={11} />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 10, color: 'var(--ink-4)', letterSpacing: '0.08em', textTransform: 'uppercase', fontWeight: 500, marginBottom: 3 }}>{sev.label}</div>
          <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink)', lineHeight: 1.35, marginBottom: 4 }}>{alert.title}</div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.5 }}>{alert.body}</div>
        </div>
        <span className="num" style={{ fontSize: 11.5, color: alert.severity === 'info' ? 'var(--olive)' : 'var(--wine)', fontWeight: 500, whiteSpace: 'nowrap' }}>{alert.impact}</span>
      </div>
    </div>
  );
}

function TrendChart({ data }: { data: MonthlyEntry[] }) {
  const W = 720, H = 220, P = { l: 40, r: 12, t: 16, b: 28 };
  // Base vacía → serie en Q0: evitar división por cero (escala mínima Q1K).
  const maxV = Math.max(Math.max(...data.flatMap(d => [d.fact, d.cob])), 1000) * 1.05;
  const xs = (i: number) => P.l + ((W - P.l - P.r) * i) / (data.length - 1);
  const ys = (v: number) => H - P.b - ((H - P.t - P.b) * v) / maxV;
  const pathFact = data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xs(i)} ${ys(d.fact)}`).join(' ');
  const pathCob  = data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xs(i)} ${ys(d.cob)}`).join(' ');
  const areaCob  = pathCob + ` L ${xs(data.length - 1)} ${H - P.b} L ${xs(0)} ${H - P.b} Z`;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(t => t * maxV);

  return (
    <div>
      <div style={{ display: 'flex', gap: 18, marginBottom: 8, fontSize: 11.5, color: 'var(--ink-3)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 10, height: 2, background: 'var(--ink)', display: 'inline-block' }}></span> Facturado
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 10, height: 2, background: 'var(--amber)', display: 'inline-block' }}></span> Cobrado
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 220, display: 'block' }}>
        <defs>
          <linearGradient id="cobArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--amber)" stopOpacity="0.15" />
            <stop offset="100%" stopColor="var(--amber)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {yTicks.map((t, i) => (
          <g key={i}>
            <line x1={P.l} x2={W - P.r} y1={ys(t)} y2={ys(t)} stroke="var(--line-3)" strokeDasharray={i === 0 ? '0' : '2 4'} />
            <text x={P.l - 6} y={ys(t) + 3} fontSize="9.5" fill="var(--ink-4)" textAnchor="end" fontFamily="var(--mono)">
              {t === 0 ? '0' : 'Q' + Math.round(t / 1000) + 'K'}
            </text>
          </g>
        ))}
        <path d={areaCob} fill="url(#cobArea)" />
        <path d={pathFact} fill="none" stroke="var(--ink)" strokeWidth="1.5" />
        <path d={pathCob} fill="none" stroke="var(--amber)" strokeWidth="1.5" />
        {data.map((d, i) => (
          <g key={i}>
            <circle cx={xs(i)} cy={ys(d.fact)} r="2.5" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" />
            <circle cx={xs(i)} cy={ys(d.cob)} r="2.5" fill="var(--paper)" stroke="var(--amber)" strokeWidth="1.5" />
            <text x={xs(i)} y={H - 10} fontSize="9.5" fill="var(--ink-4)" textAnchor="middle">{d.m}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function AgingBars({ data }: { data: AgingEntry[] }) {
  const total = data.reduce((s, d) => s + d.amount, 0) || 1;
  return (
    <div>
      <div style={{ display: 'flex', height: 34, borderRadius: 5, overflow: 'hidden', border: '1px solid var(--line)' }}>
        {data.map((b, i) => {
          const w = (b.amount / total) * 100;
          return (
            <div key={i} className={'aging-seg ' + b.cls} style={{ flex: w, minWidth: 24 }}>
              {w > 10 && <span style={{ fontFamily: 'var(--mono)', fontSize: 10.5, fontWeight: 600 }}>{w.toFixed(0)}%</span>}
            </div>
          );
        })}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', marginTop: 12, gap: 0 }}>
        {data.map((b, i) => (
          <div key={i} style={{ textAlign: 'center', borderRight: i < 4 ? '1px solid var(--line-3)' : 'none', padding: '0 4px' }}>
            <div style={{ fontSize: 10, color: 'var(--ink-4)', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 4 }}>{b.label}</div>
            <div className="num" style={{ fontSize: 12.5, color: i === 4 ? 'var(--wine)' : 'var(--ink)', fontWeight: 500 }}>
              {Q(b.amount)}
            </div>
            <div style={{ fontSize: 10, color: 'var(--ink-4)', marginTop: 2 }} className="num">{b.count} fact.</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function MiniAgingBar({ balance, vencido }: { balance: number; vencido: number }) {
  const corriente = Math.max(balance - vencido, 0);
  const segs = [
    { v: corriente,      cls: 'aging-current' },
    { v: vencido * 0.15, cls: 'aging-1-30' },
    { v: vencido * 0.20, cls: 'aging-31-60' },
    { v: vencido * 0.20, cls: 'aging-61-90' },
    { v: vencido * 0.45, cls: 'aging-90' },
  ];
  return (
    <div style={{ display: 'flex', height: 14, width: 120, borderRadius: 3, overflow: 'hidden', border: '1px solid var(--line-3)' }}>
      {segs.map((s, i) => s.v > 0 && (
        <div key={i} className={s.cls} style={{ flex: s.v, height: '100%' }}></div>
      ))}
    </div>
  );
}
