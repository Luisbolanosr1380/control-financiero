import { exigirPagina } from '@/lib/auth/guard';
import { configAgenda } from '@/lib/facturacion-agenda/config';
import { kpisPorFacturar } from '@/lib/facturacion-agenda/resumen';
import { anticipadasSinResultado, facturacionAgendaDisponible, vistaPorFacturar, type VistaPorFacturar } from '@/lib/db/facturacion-agenda';
import { listarDetalles, resumenAperturasPorDetalle } from '@/lib/db/detalle-facturacion';
import { detallesConFirmado } from '@/lib/db/detalle-archivo';
import { PorFacturarClient } from '@/components/por-facturar/por-facturar-client';

export const dynamic = 'force-dynamic';

/**
 * FACTURACIÓN AGENDA · "Por facturar": expedientes de evaluación terminados que
 * la Agenda de Golden tiene con cobro pendiente, agrupados por cliente, con su
 * precio del tarifario. Ver: 'ver'; traer / mapear / facturar: 'facturar_agenda'.
 * ESCALA: la lista NO carga el espejo (7,878 filas en Golden): agregados en SQL (017) o
 * consultas livianas; sin mapear y psicométricas solo se cuentan; la pestaña "Sin mapear"
 * se pide on demand, por empresa y paginada.
 */
export default async function PorFacturarPage({ searchParams }: { searchParams: Promise<{ pestana?: string; q?: string }> }) {
  await exigirPagina('ver');
  const sp = await searchParams;
  const pestanaInicial = sp.pestana === 'sin_mapear' ? 'sin_mapear' as const : 'facturables' as const;
  const disponible = await facturacionAgendaDisponible();
  const vista: VistaPorFacturar = disponible ? await vistaPorFacturar() : { grupos: [], kpis: kpisPorFacturar([]), sync: null, total: 0, sinMapear: { expedientes: 0, empresas: 0 }, noFacturan: [], clientes: [], detalles: { borrador: { n: 0, total: 0 }, enviada: { n: 0, total: 0 }, con_observaciones: { n: 0, total: 0 }, aprobada: { n: 0, total: 0 }, facturada: { n: 0, total: 0 }, anulada: { n: 0, total: 0 }, anulada_por_factura: { n: 0, total: 0 } }, agregadoEnSql: false };
  const detallesLista = disponible ? await listarDetalles({ limite: 300 }) : [];
  // 032: ícono «firmado en papel» en los detalles con archivo vigente
  const firmados = disponible ? await detallesConFirmado(detallesLista.map(d => d.id)) : [];
  // 031: Visto / Sin abrir de los enviados (aperturas del último link, sin las de la red de quien envió)
  const aperturas = disponible ? await resumenAperturasPorDetalle(detallesLista.filter(d => d.estado === 'enviada').map(d => d.id)) : {};
  const cfg = configAgenda();
  // 048: aviso «Anticipadas sin resultado» (pruebas facturadas por anticipado que quedaron sin cobro en la Agenda)
  const sinResultado = disponible ? await anticipadasSinResultado() : undefined;
  return <PorFacturarClient anticipadasSinResultado={sinResultado} detallesLista={detallesLista} aperturas={aperturas} firmados={firmados} disponible={disponible} configurada={cfg.apiKey.length > 0} writeback={cfg.writeback} grupos={vista.grupos} kpis={vista.kpis} sync={vista.sync} total={vista.total} sinMapear={vista.sinMapear} noFacturan={vista.noFacturan} clientes={vista.clientes} detalles={vista.detalles} agregadoEnSql={vista.agregadoEnSql} paquetesPorNit={vista.paquetesPorNit} intermediarios={vista.intermediarios} enProceso={vista.enProceso} antiguedad={vista.antiguedad} pestanaInicial={pestanaInicial} qSinMapear={pestanaInicial === 'sin_mapear' ? String(sp.q ?? '').slice(0, 80) : ''} />;
}
