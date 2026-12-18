import Link from 'next/link';
import { exigirPagina } from '@/lib/auth/guard';
import { I } from '@/components/common/icons';
import { vistaAtrasados } from '@/lib/db/atrasados-por-mes';
import { atrasadosPorMes, corteValido, mesesDeCorte } from '@/lib/facturacion-agenda/atrasados-por-mes';
import { etiquetaMesCorta } from '@/lib/facturacion-agenda/antiguedad';
import { AtrasadosTablas } from '@/components/por-facturar/atrasados-tablas';
import { AtrasadosCorte } from '@/components/por-facturar/atrasados-corte';

export const dynamic = 'force-dynamic';

/**
 * POR FACTURAR · ATRASADOS POR MES: lo listo y sin facturar por mes de la fecha de resultado, contra un mes de corte
 * (`?corte=YYYY-MM`; por defecto, el mes anterior). Prioridad 1 = clientes con pruebas anteriores al corte;
 * Prioridad 2 = los que solo tienen del mes de corte; sin mapear aparte. Solo lectura. Ver: 'ver'.
 */
export default async function AtrasadosPorMesPage({ searchParams }: { searchParams: Promise<{ corte?: string }> }) {
  await exigirPagina('ver');
  const sp = await searchParams;
  const v = await vistaAtrasados();
  const corte = corteValido(sp.corte, v.hoy);
  const datos = atrasadosPorMes(v.clientes, corte, v.hoy);
  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Atrasados por mes</h1>
          <div className="page-subtitle">Pruebas listas y sin facturar, por mes de su fecha de resultado. Corte: <strong>{etiquetaMesCorta(corte)}</strong>. Primero lo de meses anteriores al corte.</div>
        </div>
        <div className="page-actions">
          <Link href="/por-facturar" className="btn btn-ghost">← Por facturar</Link>
          <AtrasadosCorte corte={corte} meses={mesesDeCorte(v.clientes, v.sinMapear, v.hoy)} />
          <a className="btn btn-secondary" href={`/imprimir/atrasados?corte=${corte}`} target="_blank" rel="noopener" data-accion="imprimir-atrasados"><I.Print size={13} /> Imprimir</a>
        </div>
      </div>
      {!v.disponible && <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 16 }} role="status"><div className="card-pad" style={{ fontSize: 13 }}>Falta aplicar la migración <strong>016_facturacion_agenda</strong> en esta base.</div></div>}
      {v.disponible && !v.conAntiguedad && <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 16 }} role="status"><div className="card-pad" style={{ fontSize: 13 }}>Falta aplicar la migración <strong>046_antiguedad_por_facturar</strong> en esta base: sin ella no hay antigüedad por cliente.</div></div>}
      <AtrasadosTablas datos={datos} sinMapear={v.sinMapear} />
    </div>
  );
}
