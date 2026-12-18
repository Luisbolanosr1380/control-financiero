/**
 * «ATRASADOS POR MES» — carga (solo lectura). Junta lo que ya existe: la antigüedad por cliente y día de la RPC de
 * grupos (046), los detalles sin facturar de cada cliente y las pruebas de empresas sin mapear. Sin migración.
 */
import { nitComparable } from '@/lib/clientes/nit';
import { obtenerFechaHoyGuatemala } from '@/lib/utils/fechas';
import { agruparSinMapear, type ClienteAtraso, type DetalleRef, type EmpresaSinMapearAtraso } from '@/lib/facturacion-agenda/atrasados-por-mes';
import { facturacionAgendaDisponible, pruebasSinMapearEnCola, vistaPorFacturar } from './facturacion-agenda';
import { listarDetalles } from './detalle-facturacion';

export interface VistaAtrasados {
  /** false = la base no tiene Por facturar · Agenda. */
  disponible: boolean;
  /** false = la RPC de grupos todavía no devuelve la antigüedad (falta la migración 046). */
  conAntiguedad: boolean;
  hoy: string;
  clientes: ClienteAtraso[];
  sinMapear: EmpresaSinMapearAtraso[];
}

export async function vistaAtrasados(): Promise<VistaAtrasados> {
  const hoy = obtenerFechaHoyGuatemala();
  if (!(await facturacionAgendaDisponible())) return { disponible: false, conAntiguedad: false, hoy, clientes: [], sinMapear: [] };
  const [vista, vivos, sueltas] = await Promise.all([
    vistaPorFacturar(),
    listarDetalles({ estados: ['borrador', 'enviada', 'con_observaciones', 'aprobada'], limite: 1000 }).catch(() => []),
    pruebasSinMapearEnCola().catch(() => []),
  ]);
  const detallesPorNit = new Map<string, DetalleRef[]>();
  for (const d of vivos) { const k = nitComparable(d.nit); if (!k) continue; (detallesPorNit.get(k) ?? detallesPorNit.set(k, []).get(k)!).push({ id: d.id, correlativo: d.correlativo }); }
  for (const l of detallesPorNit.values()) l.sort((a, b) => a.correlativo.localeCompare(b.correlativo));
  const clientes: ClienteAtraso[] = [...vista.grupos, ...(vista.antiguedad?.soloEnDetalle ?? [])]
    .filter(g => (g.antiguedad?.length ?? 0) > 0)
    .map(g => ({ clave: g.clave, nombre: g.nombre, nit: g.nit, antiguedad: g.antiguedad ?? [], detalles: g.enDetalle > 0 && g.nit ? detallesPorNit.get(nitComparable(g.nit)) ?? [] : [] }));
  return { disponible: true, conAntiguedad: !!vista.antiguedad, hoy, clientes, sinMapear: agruparSinMapear(sueltas) };
}
