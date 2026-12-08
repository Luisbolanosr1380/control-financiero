/**
 * INTERMEDIARIOS (migración 040) — LECTURA en Supabase.
 *
 * El catálogo, quién paga cada expediente de una empresa de forma A (facturacion_pagador / pagador_alias) y la cola
 * por intermediario. Sin la 040 todo devuelve vacío (la app sigue igual que antes). Las escrituras están en
 * `intermediarios-acciones.ts` (necesitan re-resolver expedientes).
 */
import { supabase, fetchAll } from '@/lib/supabase/client';
import { nitComparable, nitEsPlaceholder } from '@/lib/clientes/nit';
import { claveAlias, resumirIntermediarios, type EmpresaAgenda, type FilaIntermediario, type Intermediario, type Pagador, type ResumenIntermediario } from '@/lib/facturacion-agenda/intermediarios';

const FUENTE = 'agenda';
const rpcNoExiste = (e: { code?: string; message: string }) => e.code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(e.message);
/** La tabla / columna no existe: la base no tiene la 040. */
const falta040 = (msg: string) => /intermediarios|facturacion_pagador|pagador_alias|pagador_por_expediente|intermediario_id/i.test(msg);

export const FALTA_040 = 'Falta aplicar la migración 040_intermediarios en esta base.';

interface IntRow { id: string; airtable_id: string; nombre: string; prefijo_agenda: string | null; activo: boolean; tarifa_nit?: string | null }
const rowToIntermediario = (r: IntRow): Intermediario => ({ id: r.id, airtableId: r.airtable_id, nombre: r.nombre, prefijoAgenda: r.prefijo_agenda, activo: !!r.activo, tarifaNit: r.tarifa_nit ? nitComparable(r.tarifa_nit) : null });

/** Catálogo de intermediarios (activos e inactivos). [] sin la 040. */
export async function getIntermediarios(): Promise<Intermediario[]> {
  const sb = supabase(); if (!sb) return [];
  const { data, error } = await sb.from('intermediarios').select('id, airtable_id, nombre, prefijo_agenda, activo, tarifa_nit').order('nombre');
  if (error) { if (!falta040(error.message)) console.error('intermediarios:', error.message); return []; }
  return ((data ?? []) as IntRow[]).map(rowToIntermediario);
}

/** true si la 040 está aplicada en esta base. */
export async function intermediariosDisponible(): Promise<boolean> {
  const sb = supabase(); if (!sb) return false;
  const { error } = await sb.from('intermediarios').select('id').limit(1);
  return !error;
}

export interface Pagadores { deExpediente: Map<string, Pagador>; alias: Map<string, Pagador> }

/** La TABLA no existe (base sin la 040). Una columna que falta u otro error NO cuenta: eso es una falla de lectura. */
const sinTablaPagadores = (msg: string) => /facturacion_pagador|pagador_alias/i.test(msg) && /could not find the table|relation .* does not exist/i.test(msg);

/**
 * Quién paga, para la resolución del cliente (forma A): las asignaciones por expediente y los alias, ya traducidos al NIT
 * comparable del cliente. Un cliente inactivo o sin NIT no resuelve (el expediente vuelve a «falta asignar quién paga»).
 *
 * Solo «la tabla no existe» (base sin la 040) devuelve vacío. Cualquier otra falla de lectura SE LANZA: un vacío acá se
 * lee como «nadie tiene quién paga», y el sync o «Re-resolver» devolverían a «falta asignar» expedientes ya asignados
 * (8-dic-2026: la lectura ordenaba por una columna `id` que estas tablas no tienen y el error se tragaba como «falta la 040»).
 */
export async function leerPagadores(): Promise<Pagadores> {
  const out: Pagadores = { deExpediente: new Map(), alias: new Map() };
  let asignados: { id_externo: string; cliente_id: string }[], alias: { empresa_id_externo: string; nombre_normalizado: string; cliente_id: string }[];
  try {
    // Las dos tablas tienen llave compuesta, sin columna `id`: fetchAll necesita `llave`.
    [asignados, alias] = await Promise.all([
      fetchAll<{ id_externo: string; cliente_id: string }>('facturacion_pagador', { select: 'id_externo, cliente_id', eq: { fuente: FUENTE }, llave: ['fuente', 'id_externo'] }),
      fetchAll<{ empresa_id_externo: string; nombre_normalizado: string; cliente_id: string }>('pagador_alias', { select: 'empresa_id_externo, nombre_normalizado, cliente_id', llave: ['empresa_id_externo', 'nombre_normalizado'] }),
    ]);
  } catch (e) { const m = e instanceof Error ? e.message : String(e); if (sinTablaPagadores(m)) return out; throw new Error(`No se pudo leer quién paga (facturacion_pagador / pagador_alias): ${m}`); }
  if (!asignados.length && !alias.length) return out;
  const clientes = await fetchAll<{ id: string; nit: string | null; activo: boolean | null }>('clientes', { select: 'id, nit, activo' });
  const nitDe = new Map<string, string>();
  for (const c of clientes) { const k = nitComparable(c.nit); if (k && !nitEsPlaceholder(k) && c.activo !== false) nitDe.set(c.id, k); }
  for (const a of asignados) { const nit = nitDe.get(a.cliente_id); if (nit) out.deExpediente.set(a.id_externo, { nit, clienteId: a.cliente_id }); }
  for (const a of alias) { const nit = nitDe.get(a.cliente_id); if (nit) out.alias.set(`${a.empresa_id_externo}|${a.nombre_normalizado}`, { nit, clienteId: a.cliente_id }); }
  return out;
}
export { claveAlias };

interface ResumenRow { intermediario_id: string; airtable_id: string; nombre: string; pagador_por_expediente: boolean; nit_resuelto: string | null; empresa_id_externo: string | null; empresa_nombre_externo: string | null; expedientes: number; pruebas: number; total_sin_iva: number | string }

/** Filas crudas de la cola por intermediario (RPC de la 040, misma regla de cola que el resto). null sin la 040. */
export async function filasIntermediarios(): Promise<FilaIntermediario[] | null> {
  const sb = supabase(); if (!sb) return null;
  const { data, error } = await sb.rpc('facturacion_intermediarios_resumen', { p_fuente: FUENTE });
  if (error) { if (!rpcNoExiste(error)) console.error('facturacion_intermediarios_resumen:', error.message); return null; }
  return ((data ?? []) as ResumenRow[]).map(r => ({ intermediarioId: r.intermediario_id, airtableId: r.airtable_id, nombre: r.nombre, pagadorPorExpediente: !!r.pagador_por_expediente, nit: r.nit_resuelto, empresaIdExterno: r.empresa_id_externo, empresaNombreExterno: r.empresa_nombre_externo ?? '', expedientes: Number(r.expedientes ?? 0), pruebas: Number(r.pruebas ?? 0), totalSinIva: Number(r.total_sin_iva ?? 0) }));
}

/** La cola por intermediario, lista para la pantalla. [] sin la 040 o sin intermediarios en cola. */
export async function resumenIntermediarios(): Promise<ResumenIntermediario[]> {
  return resumirIntermediarios((await filasIntermediarios()) ?? []);
}

/** Empresas del espejo con su etiqueta (para sugerir prefijos). [] sin la 040. */
export async function empresasAgenda(): Promise<EmpresaAgenda[]> {
  const sb = supabase(); if (!sb) return [];
  const { data, error } = await sb.rpc('facturacion_empresas_agenda', { p_fuente: FUENTE });
  if (error) { if (!rpcNoExiste(error)) console.error('facturacion_empresas_agenda:', error.message); return []; }
  return ((data ?? []) as { empresa_id_externo: string; empresa_nombre_externo: string | null; expedientes: number; intermediario_id: string | null }[])
    .map(r => ({ empresaIdExterno: r.empresa_id_externo, empresaNombreExterno: r.empresa_nombre_externo ?? '', expedientes: Number(r.expedientes ?? 0), intermediarioId: r.intermediario_id }));
}

/** empresa.id de la Agenda → nombre de su intermediario, para una lista de empresas (chip «vía …», «Generado por: …»). */
export async function intermediarioPorEmpresa(empresasIdExterno: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const sb = supabase(); const ids = [...new Set(empresasIdExterno.filter(Boolean))];
  if (!sb || !ids.length) return out;
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await sb.from('cliente_externo').select('empresa_id_externo, intermediarios(nombre)').eq('fuente', FUENTE).in('empresa_id_externo', ids.slice(i, i + 300)).not('intermediario_id', 'is', null);
    if (error) { if (!falta040(error.message)) console.error('intermediarioPorEmpresa:', error.message); return out; }
    for (const r of (data ?? []) as unknown as { empresa_id_externo: string; intermediarios: { nombre: string } | { nombre: string }[] | null }[]) {
      const n = Array.isArray(r.intermediarios) ? r.intermediarios[0]?.nombre : r.intermediarios?.nombre;
      if (n) out.set(r.empresa_id_externo, n);
    }
  }
  return out;
}
