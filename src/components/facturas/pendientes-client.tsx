'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { I } from '@/components/common/icons';
import { Q, formatDate } from '@/lib/utils';
import { AGING_BUCKETS, AGING_LABEL, type PendientesCobro, type FacturaPendiente } from '@/lib/db/facturas-pendientes';
import { GestionCobroModal } from '@/components/facturas/gestion-cobro-modal';
import { SeguimientoFacturaModal, colorSeguimiento } from '@/components/facturas/seguimiento-factura-modal';
import type { ResumenGestiones } from '@/lib/db/gestiones-cobro';
import { ChipEtiqueta } from '@/components/common/etiquetas-chips';
import type { Etiqueta } from '@/lib/db/etiquetas';
import type { AgingBucket } from '@/lib/types';

interface Props {
  data: PendientesCobro;
  gestiones: ResumenGestiones;
  /** F-ETIQUETAS: mapa facturaAppId → etiquetas (metadata, sin efecto contable). */
  etiquetasFacturas?: Record<string, Etiqueta[]>;
}

type SortKey = 'diasVencidos' | 'saldo' | 'cliente' | 'fechaEmision' | 'fechaVencimiento' | 'pagoPrometido';
type EstatusFiltro = 'todas' | 'vencidas' | 'por_vencer' | 'propias' | 'cedidas';
type GestionFiltro = 'todas' | 'sin_gestion' | 'promesa_vencida';

const BUCKET_COLOR: Record<AgingBucket, string> = {
  corriente: 'var(--olive)',
  '1-30':    'var(--amber)',
  '31-60':   'var(--amber)',
  '61-90':   'var(--wine)',
  '90+':     'var(--wine)',
};

// FIX-UI-PENDIENTES: la línea como badge compacto (nombre completo en tooltip).
const LINEA_BADGE: Record<string, { abrev: string; color: string; bg: string }> = {
  'Poligrafia':      { abrev: 'Polí',  color: '#1d4ed8', bg: 'rgba(37, 99, 235, 0.10)' },
  'Poligrafia Xela': { abrev: 'PolíX', color: '#1d4ed8', bg: 'rgba(37, 99, 235, 0.10)' },
  'Socioeconomicos': { abrev: 'Socio', color: 'var(--olive)', bg: 'var(--olive-bg)' },
  'TalentTrackAI':   { abrev: 'TT',    color: '#6d28d9', bg: 'rgba(124, 58, 237, 0.10)' },
  'Administrativo':  { abrev: 'Admin', color: 'var(--ink-3)', bg: 'var(--bg-2)' },
};

function LineaBadges({ centros }: { centros: string[] }) {
  if (centros.length === 0) return <span style={{ color: 'var(--ink-4)' }}>—</span>;
  return (
    <span style={{ display: 'inline-flex', gap: 4 }} title={centros.join(' + ')}>
      {centros.map(c => {
        const b = LINEA_BADGE[c] ?? { abrev: c.slice(0, 5), color: 'var(--ink-3)', bg: 'var(--bg-2)' };
        return (
          <span key={c} className="badge" style={{ color: b.color, background: b.bg, fontSize: 10.5, padding: '2px 7px' }}>
            {b.abrev}
          </span>
        );
      })}
    </span>
  );
}

function csvEscape(v: string | number): string {
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function PendientesCobroClient({ data, gestiones, etiquetasFacturas = {} }: Props) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [centro, setCentro] = useState('');
  const [estatus, setEstatus] = useState<EstatusFiltro>('todas');
  const [gestionF, setGestionF] = useState<GestionFiltro>('todas');
  const [bucket, setBucket] = useState<AgingBucket | ''>('');
  const [mes, setMes] = useState('');
  const [fEtiqueta, setFEtiqueta] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('diasVencidos');
  const [sortAsc, setSortAsc] = useState(false);
  const [modalCliente, setModalCliente] = useState<{ custId: string; cliente: string } | null>(null);
  const [modalSeguimiento, setModalSeguimiento] = useState<FacturaPendiente | null>(null);

  // F-COBRANZA: promesa vigente de una fila — la específica de la factura
  // pisa a la general del cliente.
  const promesaDe = (f: FacturaPendiente): { fecha: string; vencida: boolean } | null => {
    const porFac = gestiones.porFactura[f.noFactura];
    if (porFac) return { fecha: porFac.fechaPromesa, vencida: porFac.promesaVencida };
    const porCli = gestiones.porCliente[f.custId];
    if (porCli?.fechaPagoPromesa) return { fecha: porCli.fechaPagoPromesa, vencida: porCli.promesaVencida };
    return null;
  };
  // 8-dic-2026: el seguimiento es POR FACTURA (la última gestión que la nombra), no la del cliente.
  const ultimaGestionDe = (f: FacturaPendiente) => gestiones.seguimientoPorFactura?.[f.noFactura] ?? null;

  const centrosDisponibles = useMemo(
    () => [...new Set(data.filas.flatMap(f => f.centros))].sort(),
    [data.filas],
  );
  const etiquetasDisponibles = useMemo(() => {
    const m = new Map<string, Etiqueta>();
    for (const f of data.filas) for (const e of etiquetasFacturas[f.id] ?? []) m.set(e.nombre, e);
    return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.filas, etiquetasFacturas]);

  const mesesDisponibles = useMemo(
    () => [...new Set(data.filas.map(f => f.mesEmision).filter(Boolean))].sort().reverse(),
    [data.filas],
  );

  const filas = useMemo(() => {
    let rows = data.filas;
    if (search.trim()) {
      const q = search.toLowerCase();
      rows = rows.filter(f => f.cliente.toLowerCase().includes(q) || f.noFactura.toLowerCase().includes(q));
    }
    if (centro)  rows = rows.filter(f => f.centros.includes(centro));
    if (bucket)  rows = rows.filter(f => f.bucket === bucket);
    if (estatus === 'vencidas')   rows = rows.filter(f => f.vencida);
    if (estatus === 'por_vencer') rows = rows.filter(f => !f.vencida);
    // FACTORAJE: separar cartera propia de la cedida al financiador.
    if (estatus === 'propias')    rows = rows.filter(f => !f.cedida);
    if (estatus === 'cedidas')    rows = rows.filter(f => !!f.cedida);
    // F-COBRANZA: "sin gestión reciente" = nunca contactado o hace más de 7 días.
    if (gestionF === 'sin_gestion') rows = rows.filter(f => {
      const g = ultimaGestionDe(f);
      return !g || g.diasDesdeUltima > 7;
    });
    if (gestionF === 'promesa_vencida') rows = rows.filter(f => promesaDe(f)?.vencida);
    if (mes)     rows = rows.filter(f => f.mesEmision === mes);
    if (fEtiqueta) rows = rows.filter(f => (etiquetasFacturas[f.id] ?? []).some(e => e.nombre === fEtiqueta));

    const dir = sortAsc ? 1 : -1;
    return [...rows].sort((a, b) => {
      switch (sortKey) {
        case 'saldo':            return (a.saldo - b.saldo) * dir;
        case 'cliente':          return a.cliente.localeCompare(b.cliente) * dir;
        case 'fechaEmision':     return a.fechaEmision.localeCompare(b.fechaEmision) * dir;
        case 'fechaVencimiento': return a.fechaVencimiento.localeCompare(b.fechaVencimiento) * dir;
        case 'pagoPrometido': {
          // Sin promesa al final, independiente de la dirección.
          const pa = promesaDe(a)?.fecha ?? '';
          const pb = promesaDe(b)?.fecha ?? '';
          if (!pa && !pb) return 0;
          if (!pa) return 1;
          if (!pb) return -1;
          return pa.localeCompare(pb) * dir;
        }
        default:                 return (a.diasVencidos - b.diasVencidos) * dir;
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.filas, gestiones, etiquetasFacturas, search, centro, bucket, estatus, gestionF, mes, fEtiqueta, sortKey, sortAsc]);

  const saldoFiltrado = filas.reduce((s, f) => s + f.saldo, 0);

  const onSort = (key: SortKey) => {
    if (key === sortKey) setSortAsc(!sortAsc);
    else { setSortKey(key); setSortAsc(key === 'cliente' || key === 'pagoPrometido'); }
  };
  const flecha = (key: SortKey) => (sortKey === key ? (sortAsc ? ' ↑' : ' ↓') : '');

  const exportarCsv = () => {
    const encabezado = [
      'No. Factura', 'Cliente', 'Fecha emisión', 'Mes', 'Total', 'Saldo por cobrar',
      'Días crédito', 'Fecha vencimiento', 'Días vencidos', 'Estatus', 'Tramo', 'Centro de costo',
      'Pago prometido', 'Última gestión', 'Etiquetas', 'Cedida a factoraje',
    ];
    const lineas = filas.map(f => [
      f.noFactura, f.cliente, f.fechaEmision, f.mesEmision, f.total.toFixed(2), f.saldo.toFixed(2),
      f.diasCredito, f.fechaVencimiento, f.diasVencidos, f.vencida ? 'VENCIDA' : 'POR VENCER',
      AGING_LABEL[f.bucket], f.centros.join(' + '),
      promesaDe(f)?.fecha ?? '', ultimaGestionDe(f)?.ultimaGestion ?? '',
      (etiquetasFacturas[f.id] ?? []).map(e => e.nombre).join(' | '),
      f.cedida ? `${f.cedida.financiador} (${f.cedida.montoCedido.toFixed(2)})` : '',
    ].map(csvEscape).join(','));
    // BOM para que Excel abra el UTF-8 con acentos bien.
    const blob = new Blob(['﻿' + [encabezado.join(','), ...lineas].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pendientes-cobro-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const thSort = (key: SortKey, label: string, num = false) => (
    <th
      className={num ? 'num' : undefined}
      style={{ cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
      onClick={() => onSort(key)}
      title="Ordenar"
    >
      {label}{flecha(key)}
    </th>
  );

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Pendientes de cobro</h1>
          <div className="page-subtitle" style={{ fontSize: 14, color: 'var(--ink-2)' }}>
            <span className="num" style={{ fontWeight: 500 }}>{Q(data.totales.saldoTotalQ)}</span> por cobrar
            {' · '}
            <span className="num">{data.totales.numFacturas}</span> facturas de todos los meses
          </div>
          <div className="page-subtitle" style={{ fontSize: 11.5, color: 'var(--ink-4)', marginTop: 2 }}>
            Vencido: <span className="num" style={{ color: 'var(--wine)' }}>{Q(data.totales.saldoVencidoQ)}</span> ({data.totales.numVencidas})
            {' · '}
            Por vencer: <span className="num" style={{ color: 'var(--olive)' }}>{Q(data.totales.saldoPorVencerQ)}</span> ({data.totales.numPorVencer})
            {data.totales.numCedidas > 0 && (
              <>{' · '}Cedidas a factoraje: <span className="num" style={{ color: '#6d28d9' }}>{Q(data.totales.saldoCedidoQ)}</span> ({data.totales.numCedidas}) — las cobra el financiador, no suman al por cobrar propio</>
            )}
          </div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignSelf: 'flex-start' }}>
          <Link href="/facturacion" className="btn btn-secondary"><I.Receipt size={13} /> Facturación</Link>
          <button className="btn btn-primary" onClick={exportarCsv}><I.Download size={13} /> Exportar CSV</button>
        </div>
      </div>

      {/* Aging: el corazón de la vista — clic en un tramo lo filtra. */}
      <div className="kpi-grid" style={{ gridTemplateColumns: `repeat(${AGING_BUCKETS.length}, 1fr)`, marginBottom: 14 }}>
        {data.aging.map(t => {
          const activo = bucket === t.bucket;
          return (
            <button
              key={t.bucket}
              className="kpi"
              onClick={() => setBucket(activo ? '' : t.bucket)}
              style={{
                textAlign: 'left', cursor: 'pointer', background: activo ? 'var(--bg-2)' : 'transparent',
                border: 'none', borderRight: '1px solid var(--line-3)', fontFamily: 'inherit',
              }}
              title={activo ? 'Quitar filtro' : `Ver solo ${t.etiqueta}`}
            >
              <div className="kpi-label" style={{ color: BUCKET_COLOR[t.bucket] }}>{t.etiqueta}</div>
              <div className="kpi-value" style={{ fontSize: 18 }}>{Q(t.montoQ)}</div>
              <div className="kpi-delta"><span className="num">{t.cantidad}</span>&nbsp;facturas</div>
            </button>
          );
        })}
      </div>

      <div className="toolbar">
        <div className="toolbar-search">
          <I.Search size={13} style={{ color: 'var(--ink-4)' }} />
          <input placeholder="Cliente o No. factura…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select className="input" style={{ width: 'auto' }} value={centro} onChange={e => setCentro(e.target.value)}>
          <option value="">Todas las líneas</option>
          {centrosDisponibles.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="input" style={{ width: 'auto' }} value={estatus} onChange={e => setEstatus(e.target.value as EstatusFiltro)}>
          <option value="todas">Vencidas y por vencer</option>
          <option value="vencidas">Solo vencidas</option>
          <option value="por_vencer">Solo por vencer</option>
          <option value="propias">Solo cartera propia (sin cedidas)</option>
          <option value="cedidas">Solo cedidas a factoraje</option>
        </select>
        <select className="input" style={{ width: 'auto' }} value={gestionF} onChange={e => setGestionF(e.target.value as GestionFiltro)}>
          <option value="todas">Gestión: todas</option>
          <option value="sin_gestion">Sin gestión reciente</option>
          <option value="promesa_vencida">Promesa vencida</option>
        </select>
        {etiquetasDisponibles.length > 0 && (
          <select className="input" style={{ width: 'auto' }} value={fEtiqueta} onChange={e => setFEtiqueta(e.target.value)}>
            <option value="">Todas las etiquetas</option>
            {etiquetasDisponibles.map(e => <option key={e.id} value={e.nombre}>{e.nombre}</option>)}
          </select>
        )}
        <select className="input num" style={{ width: 'auto' }} value={mes} onChange={e => setMes(e.target.value)}>
          <option value="">Todos los meses</option>
          {mesesDisponibles.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
        <div style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>
          {filas.length} facturas · <span className="num" style={{ fontWeight: 500 }}>{Q(saldoFiltrado)}</span>
        </div>
      </div>

      <div className="table-wrap" style={{ borderRadius: '0 0 var(--r-3) var(--r-3)', borderTop: 'none', overflowX: 'auto' }}>
        <table className="table">
          <thead>
            <tr>
              <th style={{ whiteSpace: 'nowrap' }}>No. Factura</th>
              {thSort('cliente', 'Cliente')}
              {thSort('fechaEmision', 'Emisión', true)}
              {thSort('saldo', 'Saldo', true)}
              <th className="num">Créd.</th>
              {thSort('fechaVencimiento', 'Vence', true)}
              {thSort('diasVencidos', 'Días venc.', true)}
              <th>Estatus</th>
              {thSort('pagoPrometido', 'Prometido', true)}
              <th style={{ whiteSpace: 'nowrap' }}>Seguimiento</th>
              <th style={{ whiteSpace: 'nowrap' }}>Línea</th>
              <th className="col-acciones" style={{ width: 92, minWidth: 92 }}></th>
            </tr>
          </thead>
          <tbody>
            {filas.length === 0 ? (
              <tr><td colSpan={12} style={{ height: 140, textAlign: 'center', color: 'var(--ink-4)' }}>
                <div style={{ padding: 36, fontSize: 13 }}>Sin facturas pendientes con estos filtros.</div>
              </td></tr>
            ) : filas.map(f => (
              <tr key={f.id} className="clickable" onClick={() => router.push(`/facturacion/${f.id}`)}>
                <td className="num cell-strong" style={{ whiteSpace: 'nowrap' }}>
                  {f.noFactura}{f.esParcial && <span className="badge badge-mute" style={{ marginLeft: 6 }}>parcial</span>}
                  {f.cedida && (
                    <span className="badge" style={{ marginLeft: 6, color: '#6d28d9', background: 'rgba(124, 58, 237, 0.10)', fontSize: 10 }}
                      title={`Cedida a factoraje: ${f.cedida.financiador} · ${Q(f.cedida.montoCedido)} el ${f.cedida.fechaCesion}. Su cobro corresponde al financiador.`}>
                      Cedida · {f.cedida.financiador}
                    </span>
                  )}
                  {(etiquetasFacturas[f.id] ?? []).slice(0, 2).map(e => (
                    <span key={e.id} style={{ marginLeft: 4 }}><ChipEtiqueta etiqueta={e} size={9.5} /></span>
                  ))}
                  {(etiquetasFacturas[f.id]?.length ?? 0) > 2 && (
                    <span style={{ marginLeft: 3, fontSize: 9.5, color: 'var(--ink-4)' }}
                      title={(etiquetasFacturas[f.id] ?? []).map(e => e.nombre).join(', ')}>
                      +{(etiquetasFacturas[f.id]!.length - 2)}
                    </span>
                  )}
                </td>
                <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.cliente}>
                  {f.cliente}
                </td>
                <td className="num cell-mute" style={{ whiteSpace: 'nowrap' }} title={`Mes ${f.mesEmision}`}>{formatDate(f.fechaEmision)}</td>
                <td className="num cell-strong" style={{ whiteSpace: 'nowrap' }} title={`Total ${Q(f.total)}`}>{Q(f.saldo)}</td>
                <td className="num cell-mute">{f.diasCredito}d</td>
                <td className="num cell-mute" style={{ whiteSpace: 'nowrap' }}>{f.fechaVencimiento ? formatDate(f.fechaVencimiento) : '—'}</td>
                <td className="num" style={{ color: f.diasVencidos > 0 ? 'var(--wine)' : 'var(--ink-3)', fontWeight: f.diasVencidos > 60 ? 600 : 400 }}>
                  {f.diasVencidos > 0 ? f.diasVencidos : '—'}
                </td>
                <td>
                  <span className={'badge ' + (f.vencida ? 'badge-wine' : 'badge-olive')}>
                    {f.vencida ? AGING_LABEL[f.bucket] : 'Por vencer'}
                  </span>
                </td>
                <td className="num" style={{ whiteSpace: 'nowrap' }}>
                  {(() => {
                    const p = promesaDe(f);
                    if (!p) return <span style={{ color: 'var(--ink-4)' }}>—</span>;
                    return (
                      <span style={{ color: p.vencida ? 'var(--wine)' : 'var(--olive)', fontWeight: p.vencida ? 600 : 400 }}
                        title={p.vencida ? 'Prometió y no cumplió' : 'Pago prometido'}>
                        {formatDate(p.fecha)}{p.vencida ? ' ⚠' : ''}
                      </span>
                    );
                  })()}
                </td>
                <td style={{ whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()}>
                  {(() => {
                    const g = ultimaGestionDe(f);
                    const c = colorSeguimiento(g ? g.diasDesdeUltima : null);
                    return (
                      <button type="button" onClick={() => setModalSeguimiento(f)}
                        title={g ? `Última gestión ${g.ultimaGestion} por ${g.ultimoPor || '—'} · ${g.numGestiones} gestión(es) — clic para ver el historial` : 'Sin seguimiento — clic para ver o registrar'}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: g ? 'none' : '1px dashed var(--line-2)', background: c.fondo, color: c.color, borderRadius: 999, padding: '2px 9px', fontSize: 11.5, cursor: 'pointer' }}>
                        <span style={{ width: 7, height: 7, borderRadius: 999, background: g ? c.color : 'var(--line-2)' }} />
                        {c.texto}{g && g.numGestiones > 1 ? ` · ${g.numGestiones}` : ''}
                      </button>
                    );
                  })()}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}><LineaBadges centros={f.centros} /></td>
                <td className="col-acciones" onClick={e => e.stopPropagation()}>
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    {f.adjuntoUrl && (
                      <a href={f.adjuntoUrl} target="_blank" rel="noreferrer" className="btn btn-ghost" title="Ver PDF" style={{ padding: 4 }}>
                        <I.Receipt size={13} />
                      </a>
                    )}
                    <button
                      className="btn btn-ghost"
                      title="Bitácora de cobranza — histórico y registrar gestión"
                      style={{ padding: 4 }}
                      onClick={() => setModalCliente({ custId: f.custId, cliente: f.cliente })}
                    >
                      <I.Clock size={13} />
                    </button>
                    <Link href={`/facturacion/${f.id}`} className="btn btn-ghost" title="Registrar cobro (en el detalle)" style={{ padding: 4 }}>
                      <I.Coins size={13} />
                    </Link>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modalSeguimiento && (
        <SeguimientoFacturaModal
          noFactura={modalSeguimiento.noFactura}
          cliente={modalSeguimiento.cliente}
          saldo={modalSeguimiento.saldo}
          onRegistrar={() => { const f = modalSeguimiento; setModalSeguimiento(null); setModalCliente({ custId: f.custId, cliente: f.cliente }); }}
          onClose={() => setModalSeguimiento(null)}
        />
      )}

      {modalCliente && (
        <GestionCobroModal
          custId={modalCliente.custId}
          cliente={modalCliente.cliente}
          facturas={data.filas.filter(f => f.custId === modalCliente.custId).map(f => ({
            id: f.id, noFactura: f.noFactura, saldo: f.saldo, diasVencidos: f.diasVencidos,
          }))}
          onClose={() => setModalCliente(null)}
        />
      )}

      {data.porCentro.length > 0 && (
        <div style={{ marginTop: 10, fontSize: 11.5, color: 'var(--ink-3)' }}>
          Por línea de negocio:{' '}
          {data.porCentro.map((c, i) => (
            <span key={c.centro}>
              {i > 0 && ' · '}
              {c.centro} <span className="num" style={{ fontWeight: 500 }}>{Q(c.saldoQ)}</span> ({c.cantidad})
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
