/**
 * META · RESUMEN EJECUTIVO CON IA (039) · capa de datos del servidor.
 *
 * LECTURA: `getEstadoAnalisis(mes)` trae el análisis vigente del mes, sus versiones anteriores y si el último intento
 * falló la validación. Es lo único que usa la página: ENTRAR A /meta NUNCA LLAMA A LA IA (acá no se importa ningún SDK).
 * `armarHechosMeta(mes, meta)` arma el paquete de hechos con la misma carga de solo lectura que /meta.
 * PERMISO: `autorizadosAnalisisMeta()` lee la lista de correos de app_config (clave generar_analisis_meta).
 * ESCRITURA: solo meta_analisis, por la RPC meta_analisis_guardar (deja el anterior como no vigente en la misma transacción).
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { supabase } from '@/lib/supabase/client';
import { cargarCrudoMeta } from '@/lib/db/meta';
import { primerDia } from '@/lib/meta/calendario';
import { armarHechos, type PaqueteHechos } from '@/lib/meta/hechos';
import { PERMISO_ANALISIS_META, correoNormal, correosAutorizados, type Intento, type ResumenMeta } from '@/lib/meta/resumen';

type Fila = Record<string, unknown>;
const tablaNoExiste = (e: { code?: string; message: string }): boolean => e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || /does not exist|could not find the (table|function)|schema cache/i.test(e.message);
const txt = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const num = (v: unknown): number => (v === null || v === undefined || v === '' ? 0 : Number(v));
export const FALTA_039 = 'Falta aplicar la migración 039_meta_resumen_ia en esta base: todavía no se puede generar ni guardar el análisis con IA.';

export interface AnalisisMeta {
  id: string; mes: string; metaSinIva: number; hechos: PaqueteHechos; resultado: ResumenMeta; vigente: boolean;
  modelo: string; promptVersion: string; tokensIn: number; tokensOut: number; costoUsd: number; creadoPor: string; creado: string;
}
export interface EstadoAnalisis {
  /** false = falta aplicar la 039 en esta base. */
  migracion: boolean;
  vigente: AnalisisMeta | null;
  /** Versiones anteriores válidas del mes, de la más nueva a la más vieja. */
  anteriores: AnalisisMeta[];
  /** El intento más reciente del mes no pasó la validación (y es posterior al vigente, si hay). */
  ultimoFallido: { creado: string; errores: number } | null;
}

const aAnalisis = (f: Fila, mes: string): AnalisisMeta => ({
  id: txt(f.id), mes, metaSinIva: num(f.meta_sin_iva), hechos: f.hechos as PaqueteHechos, resultado: f.resultado as ResumenMeta, vigente: !!f.vigente,
  modelo: txt(f.modelo), promptVersion: txt(f.prompt_version), tokensIn: num(f.tokens_in), tokensOut: num(f.tokens_out), costoUsd: num(f.costo_usd), creadoPor: txt(f.creado_por), creado: txt(f.created_at),
});

/** El análisis guardado del mes. Solo lee: no llama a la IA. */
export async function getEstadoAnalisis(mes: string): Promise<EstadoAnalisis> {
  const vacio: EstadoAnalisis = { migracion: false, vigente: null, anteriores: [], ultimoFallido: null };
  const sb = supabase();
  if (!sb) return vacio;
  const { data, error } = await sb.from('meta_analisis').select('id, meta_sin_iva, hechos, resultado, valido, errores, vigente, modelo, prompt_version, tokens_in, tokens_out, costo_usd, creado_por, created_at')
    .eq('mes', primerDia(mes)).order('created_at', { ascending: false }).limit(30);
  if (error) { if (tablaNoExiste(error)) return vacio; throw new Error(`meta_analisis: ${error.message}`); }
  const filas = (data ?? []) as Fila[];
  const validas = filas.filter(f => f.valido && f.resultado).map(f => aAnalisis(f, mes));
  const vigente = validas.find(a => a.vigente) ?? null;
  const primero = filas[0];
  return {
    migracion: true, vigente, anteriores: validas.filter(a => !a.vigente),
    ultimoFallido: primero && !primero.valido ? { creado: txt(primero.created_at), errores: Array.isArray(primero.errores) ? primero.errores.length : 0 } : null,
  };
}

/** Correos con el permiso generar_analisis_meta. null = falta la 039 (nadie puede generar). */
export async function autorizadosAnalisisMeta(): Promise<string[] | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data, error } = await sb.from('app_config').select('valor').eq('clave', PERMISO_ANALISIS_META).maybeSingle();
  if (error) { if (tablaNoExiste(error)) return null; throw new Error(`app_config: ${error.message}`); }
  return correosAutorizados(data?.valor);
}
export async function puedeGenerarAnalisisMeta(email: string): Promise<boolean> {
  const lista = await autorizadosAnalisisMeta().catch(() => null);
  return !!lista && !!email && lista.includes(correoNormal(email));
}

/** El paquete de hechos del mes: la misma carga de solo lectura que /meta, con los supuestos medidos. */
export async function armarHechosMeta(mes: string, meta: number, hoy?: string): Promise<PaqueteHechos | null> {
  const crudo = await cargarCrudoMeta(hoy);
  return crudo ? armarHechos(crudo, mes, meta) : null;
}

export const hashHechos = (p: PaqueteHechos): string => createHash('sha256').update(JSON.stringify(p.hechos)).digest('hex');

export interface GuardarAnalisisInput { mes: string; meta: number; paquete: PaqueteHechos; intento: Intento; modelo: string; promptVersion: string; costoUsd: number }
/** Guarda un intento. Si es válido pasa a vigente y el anterior queda como versión vieja (RPC transaccional). */
export async function guardarAnalisisMeta(input: GuardarAnalisisInput, actor: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const sb = supabase();
  if (!sb) return { ok: false, error: 'Base de datos no configurada.' };
  const { data, error } = await sb.rpc('meta_analisis_guardar', {
    p_actor: actor, p_mes: primerDia(input.mes),
    p_analisis: {
      meta_sin_iva: input.meta, hechos: input.paquete, hechos_hash: hashHechos(input.paquete), resultado: input.intento.valido ? input.intento.resultado : (input.intento.resultado ?? null),
      valido: input.intento.valido, errores: input.intento.errores, modelo: input.modelo, prompt_version: input.promptVersion,
      tokens_in: Math.round(input.intento.tokensIn), tokens_out: Math.round(input.intento.tokensOut), costo_usd: Number(input.costoUsd.toFixed(6)),
    },
  });
  if (error) return { ok: false, error: tablaNoExiste(error) ? FALTA_039 : `No se pudo guardar el análisis: ${error.message}` };
  return { ok: true, id: txt(data) };
}
