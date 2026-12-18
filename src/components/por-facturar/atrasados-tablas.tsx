/**
 * «ATRASADOS POR MES»: totales por mes y las tres tablas (Prioridad 1, Prioridad 2, Sin mapear). Sin estado ni
 * eventos: lo usan igual la pantalla y la versión para imprimir (mismas columnas).
 */
import Link from 'next/link';
import { textoHace, totalCelda } from '@/lib/facturacion-agenda/antiguedad';
import { NOTA_ATRASADOS, enlaceSinMapear, textoPorMes, textoPruebasMonto, tituloDespues, totalSinMapear, type AtrasadosPorMes, type EmpresaSinMapearAtraso, type FilaAtraso } from '@/lib/facturacion-agenda/atrasados-por-mes';
import { etiquetaMesCorta } from '@/lib/facturacion-agenda/antiguedad';

const COLOR = { anterior: 'var(--wine, #8A2A2A)', corte: 'var(--amber, #B8801C)' };

function Tabla({ titulo, nota, filas, datos, imprimir, clave }: { titulo: string; nota: string; filas: FilaAtraso[]; datos: AtrasadosPorMes; imprimir: boolean; clave: string }) {
  const vacio = clave === 'p1' ? `Ningún cliente con pruebas anteriores a ${etiquetaMesCorta(datos.corte)}.` : `Ningún cliente con pruebas solo de ${etiquetaMesCorta(datos.corte)}.`;
  return (
    <section className={imprimir ? undefined : 'card'} style={{ marginBottom: 14 }} data-tabla={clave} data-filas={filas.length}>
      <div className={imprimir ? undefined : 'card-head'} style={imprimir ? { margin: '14px 0 4px' } : undefined}>
        <div className={imprimir ? undefined : 'card-title'} style={imprimir ? { fontSize: 13, fontWeight: 700 } : undefined}>{titulo} <span style={{ fontWeight: 400, opacity: 0.7 }}>({filas.length})</span></div>
        <div className={imprimir ? undefined : 'card-actions'}><span className="cell-mute" style={{ fontSize: 11 }}>{nota}</span></div>
      </div>
      <table className={imprimir ? 'doc-tabla' : 'table'}>
        <thead><tr><th>Cliente</th><th>Más vieja</th><th className="num">Anteriores</th><th className="num">{etiquetaMesCorta(datos.corte)}</th><th className="num">{tituloDespues(datos.corte, datos.mesActual)}</th><th className="num">Sin tarifa</th><th>En detalle</th></tr></thead>
        <tbody>
          {filas.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', padding: imprimir ? 8 : 22, opacity: 0.6 }}>{vacio}</td></tr>}
          {filas.map(f => (
            <tr key={f.clave} data-cliente={f.clave} data-anteriores={totalCelda(f.anteriores)} data-corte={totalCelda(f.corte)}>
              <td>{imprimir ? <strong>{f.nombre}</strong> : <Link href={`/por-facturar/${encodeURIComponent(f.clave)}`} className="cell-strong" style={{ textDecoration: 'none', color: 'var(--ink)' }}>{f.nombre}</Link>}{f.nit ? <div className="cell-mute num" style={{ fontSize: imprimir ? 9 : 11 }}>NIT {f.nit}</div> : null}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{f.masVieja ?? '—'}{f.diasMasVieja !== null ? <div className="cell-mute" style={{ fontSize: imprimir ? 9 : 11 }}>{textoHace(f.diasMasVieja)}</div> : null}</td>
              <td className="num" style={{ whiteSpace: 'nowrap', fontWeight: totalCelda(f.anteriores) ? 600 : undefined, color: totalCelda(f.anteriores) ? COLOR.anterior : undefined }}>{textoPruebasMonto(f.anteriores) || '—'}</td>
              <td className="num" style={{ whiteSpace: 'nowrap', color: totalCelda(f.corte) ? COLOR.corte : undefined }}>{textoPruebasMonto(f.corte) || '—'}</td>
              <td className="num" style={{ whiteSpace: 'nowrap' }}>{textoPruebasMonto(f.despues) || '—'}</td>
              <td className="num">{f.sinTarifa || '—'}</td>
              <td style={{ fontSize: imprimir ? 9 : 12 }}>{f.detalles.length ? f.detalles.map((d, i) => <span key={d.id}>{i ? ', ' : ''}{imprimir ? d.correlativo : <Link href={`/por-facturar/detalle/${d.id}`} style={{ color: 'var(--ink)' }}>{d.correlativo}</Link>}</span>) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function AtrasadosTablas({ datos, sinMapear, imprimir = false }: { datos: AtrasadosPorMes; sinMapear: EmpresaSinMapearAtraso[]; imprimir?: boolean }) {
  const sm = totalSinMapear(sinMapear, datos.corte);
  const caja: React.CSSProperties = imprimir ? { border: '1px solid #999', padding: '4px 8px', minWidth: 92 } : { border: '1px solid var(--line, #ddd)', borderRadius: 8, padding: '8px 12px', minWidth: 120 };
  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }} data-totales-por-mes>
        {datos.meses.length === 0 && <div className="cell-mute" style={{ fontSize: 13 }}>Nada listo y sin facturar.</div>}
        {datos.meses.map(m => (
          <div key={m.mes || 'sin-fecha'} style={{ ...caja, borderColor: m.posicion === 'anterior' ? COLOR.anterior : m.posicion === 'corte' ? COLOR.corte : undefined }} data-mes={m.mes} data-posicion={m.posicion} data-pruebas={totalCelda(m)} data-monto={m.monto}>
            <div style={{ fontSize: imprimir ? 9 : 11, opacity: 0.75 }}>{m.etiqueta}{m.posicion === 'corte' ? ' · corte' : m.mes === datos.mesActual ? ' · en curso' : ''}</div>
            <div style={{ fontSize: imprimir ? 11 : 15, fontWeight: 600 }}>{textoPruebasMonto(m)}</div>
            {m.sinTarifa ? <div style={{ fontSize: imprimir ? 9 : 11, opacity: 0.75 }}>{m.sinTarifa} sin tarifa</div> : null}
          </div>
        ))}
        <div style={caja} data-sin-mapear={sm.total}>
          <div style={{ fontSize: imprimir ? 9 : 11, opacity: 0.75 }}>Sin mapear</div>
          <div style={{ fontSize: imprimir ? 11 : 15, fontWeight: 600 }}>{sm.total} prueba{sm.total === 1 ? '' : 's'} sin mapear</div>
          <div style={{ fontSize: imprimir ? 9 : 11, opacity: 0.75 }}>{sm.hastaCorte} hasta {etiquetaMesCorta(datos.corte)} · {sm.empresas} empresa{sm.empresas === 1 ? '' : 's'}</div>
        </div>
      </div>

      <Tabla clave="p1" titulo="Prioridad 1" nota={`pruebas de antes de ${etiquetaMesCorta(datos.corte)} · ${textoPruebasMonto(datos.totalAnteriores) || 'nada'} · de mayor a menor monto`} filas={datos.prioridad1} datos={datos} imprimir={imprimir} />
      <Tabla clave="p2" titulo="Prioridad 2" nota={`solo tienen de ${etiquetaMesCorta(datos.corte)} · de mayor a menor monto`} filas={datos.prioridad2} datos={datos} imprimir={imprimir} />

      <section className={imprimir ? undefined : 'card'} style={{ marginBottom: 14 }} data-tabla="sin-mapear" data-filas={sinMapear.length}>
        <div className={imprimir ? undefined : 'card-head'} style={imprimir ? { margin: '14px 0 4px' } : undefined}>
          <div className={imprimir ? undefined : 'card-title'} style={imprimir ? { fontSize: 13, fontWeight: 700 } : undefined}>Sin mapear <span style={{ fontWeight: 400, opacity: 0.7 }}>({sinMapear.length})</span></div>
          <div className={imprimir ? undefined : 'card-actions'}><span className="cell-mute" style={{ fontSize: 11 }}>empresas de la Agenda sin cliente: sin monto hasta mapearlas</span></div>
        </div>
        <table className={imprimir ? 'doc-tabla' : 'table'}>
          <thead><tr><th>Empresa de la Agenda</th><th>Más vieja</th><th>Pruebas por mes</th><th className="num">Pruebas</th><th>Servicio</th></tr></thead>
          <tbody>
            {sinMapear.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', padding: imprimir ? 8 : 22, opacity: 0.6 }}>Ninguna prueba por cobrar de empresas sin mapear.</td></tr>}
            {sinMapear.map(e => (
              <tr key={e.empresaIdExterno} data-empresa={e.empresaIdExterno}>
                <td>{imprimir ? <strong>{e.nombre || e.empresaIdExterno}</strong> : <Link href={enlaceSinMapear(e)} className="cell-strong" style={{ textDecoration: 'none', color: 'var(--ink)' }} title="Ver esta empresa en la lista «Sin mapear» para mapearla">{e.nombre || e.empresaIdExterno} <span className="cell-mute" style={{ fontWeight: 400 }}>· mapear →</span></Link>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{e.masVieja ?? '—'}</td>
                <td style={{ fontSize: imprimir ? 9 : 12 }}>{textoPorMes(e.porMes)}</td>
                <td className="num">{e.pruebas}</td>
                <td style={{ fontSize: imprimir ? 9 : 12 }}>{e.servicios.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p style={{ fontSize: imprimir ? 9.5 : 12, opacity: 0.75, margin: '6px 0 0' }} data-nota-pie>{NOTA_ATRASADOS}.{datos.soloDespues ? ` ${datos.soloDespues} cliente${datos.soloDespues === 1 ? '' : 's'} más solo tiene${datos.soloDespues === 1 ? '' : 'n'} pruebas de después del corte: no se listan.` : ''} Pruebas · monto sin IVA; las pruebas sin tarifa cuentan en cantidad, no en monto.</p>
    </>
  );
}
