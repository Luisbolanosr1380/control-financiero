/**
 * «NO APLICA» POR PRUEBA (migración 045) — LECTURA en Supabase.
 *
 * `facturacion_prueba_no_aplica` guarda la excepción «a este candidato no se le cobra esta prueba». No vive en
 * `facturacion_componente` porque el sync recalcula esa tabla y la borraría: el mapeo la lee de acá, antes que el
 * tarifario. Una marca nunca se borra: deshacer llena `revertido_por` / `revertido_en`. Sin la 045 todo devuelve vacío
 * (la app sigue igual que antes). Las escrituras están en `no-aplica-acciones.ts` (necesitan re-resolver expedientes).
 */
import { supabase, fetchAll } from '@/lib/supabase/client';
import { claveNoAplica, type MarcaNoAplica } from '@/lib/facturacion-agenda/mapeo';

export const TABLA_NO_APLICA = 'facturacion_prueba_no_aplica';
export const FALTA_045 = 'Falta aplicar la migración 045_no_aplica_tarifa en esta base.';
/** La tabla no existe: la base no tiene la 045. */
export const sinTablaNoAplica = (msg: string): boolean => /facturacion_prueba_no_aplica/i.test(msg) && /could not find the table|relation .* does not exist|schema cache/i.test(msg);

interface Fila { id_externo: string; servicio: string; motivo: string; creado_por: string; revertido_en: string | null }

/** claveNoAplica(idExterno, servicio) → marca VIGENTE (sin revertir). Mapa vacío sin la 045. */
export async function leerNoAplica(): Promise<Map<string, MarcaNoAplica>> {
  const out = new Map<string, MarcaNoAplica>();
  let filas: Fila[];
  try { filas = await fetchAll<Fila>(TABLA_NO_APLICA, { select: 'id, id_externo, servicio, motivo, creado_por, revertido_en' }); }
  catch (e) { const m = e instanceof Error ? e.message : String(e); if (sinTablaNoAplica(m)) return out; throw new Error(`No se pudieron leer las marcas «no aplica» (${TABLA_NO_APLICA}): ${m}`); }
  for (const f of filas) if (!f.revertido_en) out.set(claveNoAplica(f.id_externo, f.servicio), { motivo: f.motivo, usuario: f.creado_por });
  return out;
}

/** true si la 045 está aplicada en esta base (existe la tabla de marcas). */
export async function noAplicaPruebaDisponible(): Promise<boolean> {
  const sb = supabase(); if (!sb) return false;
  const { error } = await sb.from(TABLA_NO_APLICA).select('id').limit(1);
  return !error;
}
