/**
 * «NO APLICA» EN POR FACTURAR (migración 045) — ESCRITURA.
 *
 * Nivel 2 (excepción por prueba): marcar / deshacer en `facturacion_prueba_no_aplica` y re-resolver ese expediente al
 * momento (el mismo camino que la edición de tarifa: `reclasificar`), sin esperar al próximo sync.
 * Con «Aplicar a todo este cliente para este servicio» NO se crean marcas sueltas: se deja la regla de fondo en el
 * tarifario (Nivel 1) y se re-resuelven los expedientes de ese NIT.
 *
 * No se marca una prueba ya facturada, ni una reservada en un detalle de facturación vigente (primero se anula la
 * factura o se libera el detalle), ni una cubierta por un paquete prepagado (ya está pagada).
 */
import { supabase } from '@/lib/supabase/client';
import { nitComparable, nitEsPlaceholder } from '@/lib/clientes/nit';
import { normalizarTexto } from '@/lib/tarifario/canon';
import { reclasificar } from './facturacion-agenda';
import { noAplicaClienteServicio } from './tarifario';
import { FALTA_045, TABLA_NO_APLICA, sinTablaNoAplica } from './no-aplica';

export const MOTIVO_MIN = 5;
/** Estados de un detalle que ya no reservan la prueba (igual que la regla de cola + la liberación de la 044). */
const DETALLE_LIBRE = ['anulada', 'anulada_por_factura'];

export interface NoAplicaInput { motivo: string; /** «Aplicar a todo este cliente para este servicio»: crea la regla en el tarifario */ todoElCliente?: boolean }
export type NoAplicaResult =
  | { ok: true; nivel: 'prueba' | 'cliente'; reclasificados: number; /** nivel cliente: filas del tarifario que quedaron «no aplica» */ filasTarifario?: number; mensaje: string }
  | { ok: false; error: string };

interface Comp { id: string; fuente: string; id_externo: string; servicio: string; situacion: string; estado_tarifa: string; factura_id: string | null; detalle_id: string | null; expediente_id: string }
const esUuid = (v: unknown): boolean => /^[0-9a-f-]{36}$/i.test(String(v ?? ''));
type SB = NonNullable<ReturnType<typeof supabase>>;

async function leerPrueba(sb: SB, componenteId: string): Promise<Comp | null> {
  const { data } = await sb.from('facturacion_componente').select('id, fuente, id_externo, servicio, situacion, estado_tarifa, factura_id, detalle_id, expediente_id').eq('id', componenteId).maybeSingle();
  return (data as Comp | null) ?? null;
}

/** Por qué la prueba no se puede tocar ('' = se puede). */
async function bloqueo(sb: SB, c: Comp): Promise<string> {
  if (c.factura_id) return 'La prueba ya está facturada: primero anulá la factura.';
  if (c.detalle_id) {
    const { data } = await sb.from('detalle_facturacion').select('estado, correlativo').eq('id', c.detalle_id).maybeSingle();
    const d = data as { estado: string; correlativo: string | null } | null;
    if (d && !DETALLE_LIBRE.includes(d.estado)) return `La prueba está en el detalle ${d.correlativo ?? ''} (${d.estado}): primero quitala del detalle o anulalo.`.replace('  ', ' ');
  }
  const { data: consumo, error } = await sb.from('paquete_consumo').select('id').eq('componente_id', c.id).is('revertido_en', null).limit(1);
  if (!error && (consumo ?? []).length) return 'La prueba está cubierta por un paquete prepagado: ya está pagada.';
  return '';
}

/** Marca vigente de la prueba (id) o null. */
async function marcaVigente(sb: SB, c: Comp): Promise<{ id: string } | null | { error: string }> {
  const { data, error } = await sb.from(TABLA_NO_APLICA).select('id, servicio').eq('id_externo', c.id_externo).is('revertido_en', null);
  if (error) return { error: sinTablaNoAplica(error.message) ? FALTA_045 : error.message };
  const f = ((data ?? []) as { id: string; servicio: string }[]).find(x => normalizarTexto(x.servicio) === normalizarTexto(c.servicio));
  return f ? { id: f.id } : null;
}

/** «No aplica» de UNA prueba (o, con `todoElCliente`, la regla del tarifario para ese cliente y servicio). */
export async function marcarNoAplicaPrueba(componenteId: string, input: NoAplicaInput, actor: string): Promise<NoAplicaResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  if (!esUuid(componenteId)) return { ok: false, error: 'La prueba no existe.' };
  const motivo = String(input?.motivo ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (motivo.length < MOTIVO_MIN) return { ok: false, error: `Escribí el motivo (al menos ${MOTIVO_MIN} letras): por qué no se cobra.` };
  const c = await leerPrueba(sb, componenteId);
  if (!c) return { ok: false, error: 'La prueba no existe.' };
  const b = await bloqueo(sb, c);
  if (b) return { ok: false, error: b };
  const previa = await marcaVigente(sb, c);
  if (previa && 'error' in previa) return { ok: false, error: previa.error };

  if (input.todoElCliente) {
    const { data: e } = await sb.from('facturacion_expediente').select('nit_resuelto, empresa_nombre_externo').eq('id', c.expediente_id).maybeSingle();
    const exp = e as { nit_resuelto: string | null; empresa_nombre_externo: string | null } | null;
    const nit = nitComparable(exp?.nit_resuelto);
    if (!nit || nitEsPlaceholder(nit)) return { ok: false, error: 'El expediente no tiene un cliente con NIT: mapealo primero. La regla del tarifario va por NIT.' };
    const r = await noAplicaClienteServicio({ nit, tipoPrueba: c.servicio, motivo }, actor);
    if (!r.ok) return r;
    const reclasificados = await reclasificar({ nit });
    const filas = r.marcadas + r.creadas;
    return { ok: true, nivel: 'cliente', reclasificados, filasTarifario: filas, mensaje: `Regla en el tarifario: ${c.servicio} no se le cobra a este cliente (${filas} fila${filas === 1 ? '' : 's'}) · ${reclasificados} expediente${reclasificados === 1 ? '' : 's'} re-resuelto${reclasificados === 1 ? '' : 's'}` };
  }

  if (previa) return { ok: false, error: 'La prueba ya está marcada «No aplica».' };
  if (c.estado_tarifa === 'no_aplica') return { ok: false, error: 'A este cliente este servicio ya no se le cobra por una regla del tarifario.' };
  const { error } = await sb.from(TABLA_NO_APLICA).insert({ id_externo: c.id_externo, servicio: c.servicio, motivo, creado_por: actor });
  if (error) return { ok: false, error: sinTablaNoAplica(error.message) ? FALTA_045 : /uq_|duplicate key/i.test(error.message) ? 'La prueba ya está marcada «No aplica».' : `No se pudo marcar: ${error.message}` };
  const reclasificados = await reclasificar({ idsExternos: [c.id_externo] });
  return { ok: true, nivel: 'prueba', reclasificados, mensaje: `${c.servicio}: no aplica. Salió de «Falta tarifa» y de lo por cobrar.` };
}

/** Deshace la marca por prueba: no borra nada, llena `revertido_por` / `revertido_en`, y re-resuelve el expediente. */
export async function deshacerNoAplicaPrueba(componenteId: string, actor: string): Promise<NoAplicaResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  if (!esUuid(componenteId)) return { ok: false, error: 'La prueba no existe.' };
  const c = await leerPrueba(sb, componenteId);
  if (!c) return { ok: false, error: 'La prueba no existe.' };
  const m = await marcaVigente(sb, c);
  if (m && 'error' in m) return { ok: false, error: m.error };
  if (!m) return { ok: false, error: c.estado_tarifa === 'no_aplica' ? 'Este «No aplica» viene de una regla del tarifario: se cambia en el Tarifario del cliente.' : 'La prueba no está marcada «No aplica».' };
  const { error } = await sb.from(TABLA_NO_APLICA).update({ revertido_por: actor, revertido_en: new Date().toISOString() }).eq('id', m.id).is('revertido_en', null);
  if (error) return { ok: false, error: `No se pudo deshacer: ${error.message}` };
  const reclasificados = await reclasificar({ idsExternos: [c.id_externo] });
  return { ok: true, nivel: 'prueba', reclasificados, mensaje: `${c.servicio}: se deshizo «No aplica». La prueba vuelve a su estado anterior.` };
}
