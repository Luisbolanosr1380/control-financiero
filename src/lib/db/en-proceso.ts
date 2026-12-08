/**
 * POR FACTURAR · «En proceso (al terminar)» — lectura (solo servidor).
 *
 * Trae las pruebas `pendiente` sin factura de expedientes vivos (una consulta paginada: no depende del tope de 1,000
 * filas de PostgREST) y las valora con la ÚNICA regla, `estimacionEnProceso` (pura). No hay agregado en SQL a
 * propósito: el estimado sale del mensaje que dejó el motor del tarifario, y repetir esa lectura en SQL sería una
 * segunda regla que mantener en paridad. No escribe nada.
 */
import { supabase } from '@/lib/supabase/client';
import { antesDelArranque } from '@/lib/facturacion-agenda/mapeo';
import { RESUMEN_EN_PROCESO_VACIO, estimacionEnProceso, pruebaEnProceso, sumarEnProceso, type ResumenEnProceso } from '@/lib/facturacion-agenda/en-proceso';
import { FUENTE_AGENDA, type EstadoTarifa, type Situacion } from '@/lib/facturacion-agenda/tipos';

export interface GrupoEnProceso extends ResumenEnProceso { clave: string; nit: string | null; empresaIdExterno: string; nombreExterno: string; fechaIngresoMasAntigua: string | null }
export interface VistaEnProceso { total: ResumenEnProceso; grupos: GrupoEnProceso[] }

interface Fila {
  id: string; servicio: string; situacion: Situacion; estado_tarifa: EstadoTarifa; detalle_tarifa: string | null; monto_calculado: number | string | null; monto_ajustado?: number | string | null; detalle_id: string | null; factura_id: string | null;
  facturacion_expediente: { nit_resuelto: string | null; empresa_id_externo: string | null; empresa_nombre_externo: string | null; estado_tarifa: EstadoTarifa; terminado: boolean; cancelado: boolean; eliminado: boolean; fecha_ingreso: string | null; status_proceso: string | null; status_cobro_externo: string | null; estatus_pago_externo: string | null };
}
const EMBED = 'facturacion_expediente!inner(nit_resuelto, empresa_id_externo, empresa_nombre_externo, estado_tarifa, terminado, cancelado, eliminado, fecha_ingreso, status_proceso, status_cobro_externo, estatus_pago_externo)';
const num = (v: number | string | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));
export const hoyGuatemala = (): string => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guatemala' });

/**
 * El trabajo en proceso, total y por grupo (`n-<nit>` o `e-<empresa.id>`, la misma clave que la lista).
 * `arranque`: empresa.id → fecha de arranque de la facturación (022), igual que la cola. Fail-soft: sin la 024 → vacío.
 */
export async function vistaEnProceso(arranque: ReadonlyMap<string, string> = new Map(), hoy: string = hoyGuatemala()): Promise<VistaEnProceso> {
  const sb = supabase();
  const vacio: VistaEnProceso = { total: RESUMEN_EN_PROCESO_VACIO(), grupos: [] };
  if (!sb) return vacio;
  const filas: Fila[] = [];
  const PAGE = 1000;
  for (let p = 0; ; p++) {
    const { data, error } = await sb.from('facturacion_componente').select(`*, ${EMBED}`).eq('fuente', FUENTE_AGENDA).eq('situacion', 'pendiente').is('factura_id', null)
      .eq('facturacion_expediente.eliminado', false).eq('facturacion_expediente.cancelado', false).order('id').range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) { if (!/facturacion_componente/.test(error.message)) console.error('vistaEnProceso:', error.message); return vacio; }
    const rows = (data ?? []) as unknown as Fila[]; filas.push(...rows);
    if (rows.length < PAGE) break;
  }
  const total = RESUMEN_EN_PROCESO_VACIO();
  const grupos = new Map<string, GrupoEnProceso>();
  for (const f of filas) {
    const e = f.facturacion_expediente;
    const desde = arranque.get(e.empresa_id_externo ?? '');
    const exp = { terminado: e.terminado, cancelado: e.cancelado, eliminado: e.eliminado, estadoTarifa: e.estado_tarifa, statusCobroExterno: e.status_cobro_externo, estatusPagoExterno: e.estatus_pago_externo, arranqueExcluido: antesDelArranque(e.fecha_ingreso, desde) };
    if (!pruebaEnProceso({ situacion: f.situacion, facturaId: f.factura_id, detalleId: f.detalle_id, cubiertaPor: null }, exp)) continue;
    const x = estimacionEnProceso({ situacion: f.situacion, estadoTarifa: f.estado_tarifa, detalleTarifa: f.detalle_tarifa ?? '', montoCalculado: num(f.monto_calculado), montoAjustado: num(f.monto_ajustado) }, { statusProceso: e.status_proceso, fechaIngreso: e.fecha_ingreso }, hoy);
    if (!x) continue;
    sumarEnProceso(total, x);
    const clave = e.nit_resuelto ? `n-${e.nit_resuelto}` : `e-${e.empresa_id_externo ?? ''}`;
    const g = grupos.get(clave) ?? { ...RESUMEN_EN_PROCESO_VACIO(), clave, nit: e.nit_resuelto, empresaIdExterno: e.empresa_id_externo ?? '', nombreExterno: e.empresa_nombre_externo ?? '', fechaIngresoMasAntigua: null };
    sumarEnProceso(g, x);
    if (e.fecha_ingreso && (!g.fechaIngresoMasAntigua || e.fecha_ingreso < g.fechaIngresoMasAntigua)) g.fechaIngresoMasAntigua = e.fecha_ingreso;
    grupos.set(clave, g);
  }
  return { total, grupos: [...grupos.values()] };
}
