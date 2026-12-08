/**
 * INTERMEDIARIOS (migración 040) — ESCRITURA.
 *
 *  · marcar una empresa de la Agenda como intermediario (forma A: cada expediente lo paga una empresa distinta; o solo
 *    etiqueta) y confirmar un prefijo sugerido («WALMART/…» → Walmart). Nada se marca solo: siempre lo pide una persona.
 *  · asignar QUIÉN PAGA un expediente de forma A: escribe facturacion_pagador (el expediente) y pagador_alias (para el
 *    próximo del mismo proveedor) y re-resuelve SOLO ese expediente y los otros del mismo alias.
 *
 * El sync, el webhook y «Re-resolver» nunca escriben estas tablas: solo las leen para resolver el cliente.
 */
import { supabase } from '@/lib/supabase/client';
import { uuidRequerido } from '@/lib/supabase/writes';
import { nitComparable, nitEsPlaceholder } from '@/lib/clientes/nit';
import { normalizarTexto } from '@/lib/tarifario/canon';
import { calzaPrefijo, claveAlias, indicePagadores, nombreAlias, nombreDesdePrefijo, prefijoExcluido, resolverPagador, sugerirPagador, sugerirPrefijos } from '@/lib/facturacion-agenda/intermediarios';
import { getClientes } from './clientes';
import { cargarContexto, formaAPorEmpresa, getMapeos, reclasificar, type EmpresaRef } from './facturacion-agenda';
import { FALTA_040, empresasAgenda, getIntermediarios, leerPagadores } from './intermediarios';

const FUENTE = 'agenda';
const es040 = (msg: string) => /intermediarios|facturacion_pagador|pagador_alias|pagador_por_expediente|intermediario_id/i.test(msg) && /does not exist|could not find|schema cache/i.test(msg);
const errorDe = (msg: string, que: string) => (es040(msg) ? FALTA_040 : `${que}: ${msg}`);

export type IntermediarioResult = { ok: true; intermediario: string; aplicadas: number; reclasificados: number } | { ok: false; error: string };

/** Busca el intermediario por su id de app (`sbw…`) o por nombre; si el nombre es nuevo, lo crea. */
async function asegurarIntermediario(ref: { intermediarioAppId?: string; nombre?: string; prefijo?: string | null }, actor: string): Promise<{ id: string; nombre: string } | { error: string }> {
  const sb = supabase(); if (!sb) return { error: 'Supabase no está configurado.' };
  const todos = await getIntermediarios();
  const appId = String(ref.intermediarioAppId ?? '').trim();
  if (appId) {
    const i = todos.find(x => x.airtableId === appId && x.activo);
    return i ? { id: i.id, nombre: i.nombre } : { error: 'El intermediario elegido no existe.' };
  }
  const nombre = String(ref.nombre ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (nombre.length < 2) return { error: 'Escribí el nombre del intermediario.' };
  const prefijo = ref.prefijo ? normalizarTexto(ref.prefijo) : null;
  const previo = todos.find(x => x.activo && normalizarTexto(x.nombre) === normalizarTexto(nombre));
  if (previo) {
    if (prefijo && !previo.prefijoAgenda) { const { error } = await sb.from('intermediarios').update({ prefijo_agenda: prefijo }).eq('id', previo.id); if (error) return { error: errorDe(error.message, 'No se pudo guardar el prefijo') }; }
    return { id: previo.id, nombre: previo.nombre };
  }
  const { data, error } = await sb.from('intermediarios').insert({ nombre, prefijo_agenda: prefijo, creado_por: actor }).select('id, nombre').single();
  if (error || !data) return { error: errorDe(error?.message ?? 'sin respuesta', 'No se pudo crear el intermediario') };
  return data as { id: string; nombre: string };
}

/** Deja la etiqueta (y la forma) en las empresas; conserva el mapeo que tuvieran (NIT, cliente, «no se factura»). */
async function etiquetar(empresas: readonly EmpresaRef[], intermediarioId: string, pagadorPorExpediente: boolean, actor: string): Promise<string | null> {
  const sb = supabase(); if (!sb) return 'Supabase no está configurado.';
  const previos = new Map((await getMapeos()).map(m => [m.empresaIdExterno, m]));
  const ahora = new Date().toISOString();
  const { error } = await sb.from('cliente_externo').upsert(empresas.map(e => { const p = previos.get(e.empresaIdExterno); return {
    fuente: FUENTE, empresa_id_externo: e.empresaIdExterno, empresa_nombre_externo: (e.empresaNombreExterno ?? '').trim() || p?.empresaNombreExterno || null,
    nit: p?.nit ?? '', cliente_id: p?.clienteId ?? null, activo: p ? p.activo : false, creado_por: p?.creadoPor || actor,
    intermediario_id: intermediarioId, pagador_por_expediente: pagadorPorExpediente, updated_at: ahora,
  }; }), { onConflict: 'fuente,empresa_id_externo' });
  return error ? errorDe(error.message, 'No se pudo marcar el intermediario') : null;
}

const limpias = (empresas: readonly EmpresaRef[]): EmpresaRef[] => {
  const vistos = new Set<string>(); const out: EmpresaRef[] = [];
  for (const e of empresas ?? []) { const id = String(e?.empresaIdExterno ?? '').trim(); if (id && !vistos.has(id)) { vistos.add(id); out.push({ empresaIdExterno: id, empresaNombreExterno: (e.empresaNombreExterno ?? '').trim() }); } }
  return out;
};

/**
 * «Es intermediario»: marca una o varias empresas de la Agenda con un intermediario (existente o nuevo).
 * `pagadorPorExpediente` = «¿cada expediente lo paga una empresa distinta?»: Sí = forma A (el cliente sale de quién
 * paga cada expediente); No = solo la etiqueta (forma B: el mapeo de la empresa sigue igual).
 */
export async function marcarIntermediario(input: { empresas: EmpresaRef[]; intermediarioAppId?: string; nombre?: string; pagadorPorExpediente: boolean }, actor: string): Promise<IntermediarioResult> {
  const empresas = limpias(input.empresas);
  if (!empresas.length) return { ok: false, error: 'Elegí al menos una empresa.' };
  if (empresas.length > 500) return { ok: false, error: 'Hasta 500 empresas por lote.' };
  const i = await asegurarIntermediario({ intermediarioAppId: input.intermediarioAppId, nombre: input.nombre }, actor);
  if ('error' in i) return { ok: false, error: i.error };
  const err = await etiquetar(empresas, i.id, input.pagadorPorExpediente === true, actor);
  if (err) return { ok: false, error: err };
  const reclasificados = await reclasificar({ empresasIdExterno: empresas.map(e => e.empresaIdExterno) });
  return { ok: true, intermediario: i.nombre, aplicadas: empresas.length, reclasificados };
}

export interface PrefijoSugerido { prefijo: string; nombre: string; empresas: number; expedientes: number; ejemplos: string[] }

/** Prefijos que parecen un intermediario (WALMART (32), GRUPO ASYS (4)…). Solo sugiere. */
export async function sugerenciasPrefijo(): Promise<PrefijoSugerido[]> {
  const [empresas, intermediarios] = await Promise.all([empresasAgenda(), getIntermediarios()]);
  return sugerirPrefijos(empresas, intermediarios).map(s => ({ prefijo: s.prefijo, nombre: s.nombre, empresas: s.empresas.length, expedientes: s.expedientes, ejemplos: s.empresas.slice(0, 4).map(e => e.empresaNombreExterno) }));
}

/**
 * Confirma un prefijo sugerido: crea el intermediario con ese `prefijo_agenda` y le liga las empresas del espejo cuyo
 * nombre empieza con él. Solo pone la etiqueta (forma B): no mapea ninguna empresa a un cliente ni cambia un mapeo.
 * Desde ahí, una empresa nueva con ese prefijo queda etiquetada sola en el sync.
 */
export async function confirmarPrefijo(input: { prefijo: string; nombre?: string }, actor: string): Promise<IntermediarioResult> {
  const prefijo = normalizarTexto(input.prefijo);
  if (!prefijo || prefijo.includes('/')) return { ok: false, error: 'Prefijo inválido.' };
  if (prefijoExcluido(prefijo)) return { ok: false, error: `«${prefijo}» no es un intermediario (TalentTrack y Golden Talent son canales propios).` };
  const empresas = (await empresasAgenda()).filter(e => !e.intermediarioId && calzaPrefijo(e.empresaNombreExterno, prefijo));
  const i = await asegurarIntermediario({ nombre: (input.nombre ?? '').trim() || nombreDesdePrefijo(prefijo), prefijo }, actor);
  if ('error' in i) return { ok: false, error: /intermediarios_prefijo_activo|duplicate key/i.test(i.error) ? `El prefijo «${prefijo}» ya es de otro intermediario.` : i.error };
  if (empresas.length) { const err = await etiquetar(empresas, i.id, false, actor); if (err) return { ok: false, error: err }; }
  return { ok: true, intermediario: i.nombre, aplicadas: empresas.length, reclasificados: 0 };
}

/** Quita la marca de intermediario de una empresa: vuelve a su mapeo (si lo tenía) o a «cliente sin mapear». Las asignaciones de quién paga se conservan por si se vuelve a marcar. */
export async function quitarIntermediario(empresaIdExterno: string): Promise<IntermediarioResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const empresaId = String(empresaIdExterno ?? '').trim();
  if (!empresaId) return { ok: false, error: 'Falta la empresa de la Agenda.' };
  const { error } = await sb.from('cliente_externo').update({ intermediario_id: null, pagador_por_expediente: false, updated_at: new Date().toISOString() }).eq('fuente', FUENTE).eq('empresa_id_externo', empresaId);
  if (error) return { ok: false, error: errorDe(error.message, 'No se pudo quitar la marca') };
  return { ok: true, intermediario: '', aplicadas: 1, reclasificados: await reclasificar({ empresaIdExterno: empresaId }) };
}

// ── Quién paga (forma A) ────────────────────────────────────────────────────

export type PagadorResult = { ok: true; asignados: number; reclasificados: number; clientes: number; detalle: string } | { ok: false; error: string };

interface ExpMin { id: string; id_externo: string; empresa_id_externo: string | null; persona: string | null; factura_id: string | null; eliminado: boolean }

async function expedientesMin(filtro: { idsExternos?: string[]; empresasIdExterno?: string[] }): Promise<ExpMin[]> {
  const sb = supabase()!; const out: ExpMin[] = [];
  const valores = filtro.idsExternos ?? filtro.empresasIdExterno ?? [], col = filtro.idsExternos ? 'id_externo' : 'empresa_id_externo';
  for (let i = 0; i < valores.length; i += 150) {
    for (let p = 0; ; p++) {
      const { data, error } = await sb.from('facturacion_expediente').select('id, id_externo, empresa_id_externo, persona, factura_id, eliminado').eq('fuente', FUENTE).in(col, valores.slice(i, i + 150)).order('id_externo').range(p * 1000, p * 1000 + 999);
      if (error) throw new Error(`facturacion_expediente: ${error.message}`);
      out.push(...((data ?? []) as ExpMin[]));
      if ((data ?? []).length < 1000) break;
    }
  }
  return out;
}

/** Expedientes (uuid) con alguna prueba ya facturada o reservada en un detalle vivo: su cliente no se cambia sin anular el detalle. */
async function comprometidos(expedienteIds: readonly string[]): Promise<Set<string>> {
  const sb = supabase()!; const out = new Set<string>();
  const filas: { expediente_id: string; factura_id: string | null; detalle_id: string | null }[] = [];
  for (let i = 0; i < expedienteIds.length; i += 300) {
    const { data, error } = await sb.from('facturacion_componente').select('expediente_id, factura_id, detalle_id').in('expediente_id', expedienteIds.slice(i, i + 300)).or('factura_id.not.is.null,detalle_id.not.is.null');
    if (error) throw new Error(`facturacion_componente: ${error.message}`);
    filas.push(...((data ?? []) as typeof filas));
  }
  const dets = [...new Set(filas.filter(f => !f.factura_id && f.detalle_id).map(f => f.detalle_id!))];
  const anulados = new Set<string>();
  for (let i = 0; i < dets.length; i += 300) { const { data } = await sb.from('detalle_facturacion').select('id, estado').in('id', dets.slice(i, i + 300)); for (const d of (data ?? []) as { id: string; estado: string }[]) if (d.estado === 'anulada') anulados.add(d.id); }
  for (const f of filas) if (f.factura_id || (f.detalle_id && !anulados.has(f.detalle_id))) out.add(f.expediente_id);
  return out;
}

/** Re-resuelve una lista de expedientes (en tandas) con UN contexto. */
async function reresolver(idsExternos: readonly string[]): Promise<number> {
  const ids = [...new Set(idsExternos)]; if (!ids.length) return 0;
  const ctx = await cargarContexto(); let n = 0;
  for (let i = 0; i < ids.length; i += 150) n += await reclasificar({ idsExternos: ids.slice(i, i + 150) }, ctx);
  return n;
}

/**
 * Núcleo: asigna quién paga a varios expedientes (cada uno a su cliente, por id de app). Escribe facturacion_pagador y
 * pagador_alias y re-resuelve solo esos expedientes y los otros del mismo alias. Si el alias de un proveedor cambia de
 * cliente, los expedientes viejos de ese alias que ya tienen factura o detalle vivo se quedan con el cliente anterior.
 */
async function asignar(pares: readonly { idExterno: string; clienteAppId: string }[], actor: string): Promise<PagadorResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  if (!pares.length) return { ok: false, error: 'Elegí al menos un expediente.' };
  if (pares.length > 500) return { ok: false, error: 'Hasta 500 expedientes por vez.' };
  try {
    const clientes = await getClientes();
    const uuidDe = new Map<string, string>(); const nombres: string[] = [];
    for (const appId of new Set(pares.map(p => p.clienteAppId))) {
      const c = clientes.find(x => x.id === appId);
      if (!c) return { ok: false, error: 'El cliente elegido no existe.' };
      if (c.activo === false) return { ok: false, error: `El cliente ${c.name} está inactivo.` };
      if (nitEsPlaceholder(nitComparable(c.nit))) return { ok: false, error: `El cliente ${c.name} no tiene NIT: cargáselo antes de asignarlo (el tarifario va por NIT).` };
      uuidDe.set(appId, await uuidRequerido('clientes', appId, 'asignarPagador (cliente)')); nombres.push(c.name);
    }
    const exps = await expedientesMin({ idsExternos: pares.map(p => p.idExterno) });
    const porId = new Map(exps.map(e => [e.id_externo, e]));
    const formaA = formaAPorEmpresa(await getMapeos());
    for (const p of pares) {
      const e = porId.get(p.idExterno);
      if (!e || e.eliminado) return { ok: false, error: 'Algún expediente ya no está en el espejo: recargá la pantalla.' };
      if (!formaA.has(e.empresa_id_externo ?? '')) return { ok: false, error: `${e.persona || e.id_externo}: su empresa no es un intermediario con pagador por expediente.` };
      if (e.factura_id) return { ok: false, error: `${e.persona || e.id_externo}: ya está facturado; no se cambia quién paga.` };
    }
    const bloqueados = await comprometidos(exps.map(e => e.id));
    const b = exps.find(e => bloqueados.has(e.id));
    if (b) return { ok: false, error: `${b.persona || b.id_externo}: tiene una prueba facturada o en un detalle. Anulá el detalle antes de cambiar quién paga.` };

    const ahora = new Date().toISOString();
    // Alias nuevos (empresa + nombre del expediente → cliente). Si dos expedientes con el mismo nombre van a clientes distintos, manda el último.
    const alias = new Map<string, { empresa_id_externo: string; nombre_normalizado: string; cliente_id: string }>();
    for (const p of pares) { const e = porId.get(p.idExterno)!; const n = nombreAlias(e.persona); if (n && e.empresa_id_externo) alias.set(claveAlias(e.empresa_id_externo, e.persona), { empresa_id_externo: e.empresa_id_externo, nombre_normalizado: n, cliente_id: uuidDe.get(p.clienteAppId)! }); }
    // Los otros expedientes de esos alias (misma empresa, mismo nombre) que no tienen asignación propia.
    const hermanos = (await expedientesMin({ empresasIdExterno: [...new Set([...alias.values()].map(a => a.empresa_id_externo))] })).filter(e => !e.eliminado && alias.has(claveAlias(e.empresa_id_externo ?? '', e.persona)) && !pares.some(p => p.idExterno === e.id_externo));
    // Congelar: un alias que cambia de cliente no mueve lo que ya está facturado o en un detalle vivo con el cliente anterior.
    const previos = await leerPagadores();
    const comprometidosHermanos = hermanos.length ? await comprometidos(hermanos.map(e => e.id)) : new Set<string>();
    const congelar = hermanos.filter(e => { const k = claveAlias(e.empresa_id_externo ?? '', e.persona); const antes = previos.alias.get(k); return !!antes && antes.clienteId !== alias.get(k)!.cliente_id && !previos.deExpediente.has(e.id_externo) && (!!e.factura_id || comprometidosHermanos.has(e.id)); });
    const filasPagador = [
      ...pares.map(p => ({ fuente: FUENTE, id_externo: p.idExterno, cliente_id: uuidDe.get(p.clienteAppId)!, asignado_por: actor, asignado_en: ahora })),
      ...congelar.map(e => ({ fuente: FUENTE, id_externo: e.id_externo, cliente_id: previos.alias.get(claveAlias(e.empresa_id_externo ?? '', e.persona))!.clienteId, asignado_por: `${actor} (conserva el cliente anterior del alias)`, asignado_en: ahora })),
    ];
    const { error: eP } = await sb.from('facturacion_pagador').upsert(filasPagador, { onConflict: 'fuente,id_externo' });
    if (eP) return { ok: false, error: errorDe(eP.message, 'No se pudo guardar quién paga') };
    if (alias.size) {
      const { error: eA } = await sb.from('pagador_alias').upsert([...alias.values()].map(a => ({ ...a, creado_por: actor, created_at: ahora })), { onConflict: 'empresa_id_externo,nombre_normalizado' });
      if (eA) return { ok: false, error: errorDe(eA.message, 'No se pudo guardar el alias') };
    }
    const reclasificados = await reresolver([...pares.map(p => p.idExterno), ...hermanos.filter(e => !e.factura_id).map(e => e.id_externo)]);
    return { ok: true, asignados: pares.length, reclasificados, clientes: uuidDe.size, detalle: nombres.length === 1 ? nombres[0] : `${nombres.length} clientes` };
  } catch (e) { return { ok: false, error: errorDe(e instanceof Error ? e.message : String(e), 'No se pudo asignar quién paga') }; }
}

/** «Quién paga»: asigna UN cliente a uno o varios expedientes de una empresa de forma A. Queda quién y cuándo. */
export async function asignarPagador(input: { idsExternos: string[]; clienteAppId: string }, actor: string): Promise<PagadorResult> {
  const ids = [...new Set((input.idsExternos ?? []).map(x => String(x ?? '').trim()).filter(Boolean))];
  const clienteAppId = String(input.clienteAppId ?? '').trim();
  if (!clienteAppId) return { ok: false, error: 'Elegí el cliente que paga.' };
  return asignar(ids.map(idExterno => ({ idExterno, clienteAppId })), actor);
}

/**
 * «Aplicar sugerencias»: a cada expediente de la empresa que todavía no tiene quién paga y cuyo nombre coincide con la
 * razón social o el nombre de UN cliente, le asigna ese cliente. Los ambiguos y los que no coinciden quedan para asignar a mano.
 */
export async function aplicarSugerenciasPagador(empresaIdExterno: string, actor: string): Promise<PagadorResult> {
  const empresaId = String(empresaIdExterno ?? '').trim();
  if (!empresaId) return { ok: false, error: 'Falta la empresa de la Agenda.' };
  try {
    const [exps, clientes, pag] = await Promise.all([expedientesMin({ empresasIdExterno: [empresaId] }), getClientes(), leerPagadores()]);
    const indice = indicePagadores(clientes.filter(c => c.activo !== false));
    const ctx = { pagadorDeExpediente: pag.deExpediente, pagadorAlias: pag.alias };
    const pares: { idExterno: string; clienteAppId: string }[] = [];
    for (const e of exps) {
      if (e.eliminado || e.factura_id || resolverPagador({ id: e.id_externo, nombre: e.persona, empresa: { id: empresaId } }, ctx)) continue;
      const s = sugerirPagador(e.persona, indice);
      if (s) pares.push({ idExterno: e.id_externo, clienteAppId: s.id });
    }
    if (!pares.length) return { ok: false, error: 'No hay sugerencias para aplicar: ningún expediente sin pagador coincide con el nombre de un cliente.' };
    // Los que ya tienen una prueba en un detalle vivo no se tocan en lote (se asignan a mano, después de anular el detalle).
    const bloqueados = await comprometidos(exps.filter(e => pares.some(p => p.idExterno === e.id_externo)).map(e => e.id));
    const libres = pares.filter(p => !bloqueados.has(exps.find(e => e.id_externo === p.idExterno)!.id));
    return asignar(libres.slice(0, 500), actor);
  } catch (e) { return { ok: false, error: errorDe(e instanceof Error ? e.message : String(e), 'No se pudieron aplicar las sugerencias') }; }
}

/** Quita quién paga un expediente (y el alias de su nombre): vuelve a «falta asignar quién paga». */
export async function quitarPagador(idExterno: string): Promise<PagadorResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  try {
    const [e] = await expedientesMin({ idsExternos: [String(idExterno ?? '').trim()] });
    if (!e) return { ok: false, error: 'El expediente ya no está en el espejo.' };
    if (e.factura_id || (await comprometidos([e.id])).size) return { ok: false, error: 'Tiene una prueba facturada o en un detalle. Anulá el detalle antes de cambiar quién paga.' };
    const { error } = await sb.from('facturacion_pagador').delete().eq('fuente', FUENTE).eq('id_externo', e.id_externo);
    if (error) return { ok: false, error: errorDe(error.message, 'No se pudo quitar') };
    const n = nombreAlias(e.persona);
    let hermanos: ExpMin[] = [];
    if (n && e.empresa_id_externo) {
      const todos = (await expedientesMin({ empresasIdExterno: [e.empresa_id_externo] })).filter(x => !x.eliminado && x.id_externo !== e.id_externo && nombreAlias(x.persona) === n);
      // Los del mismo alias que ya tienen factura o detalle vivo conservan su cliente (asignación propia) antes de borrar el alias.
      const previos = await leerPagadores(); const antes = previos.alias.get(claveAlias(e.empresa_id_externo, e.persona));
      const fijos = todos.length ? await comprometidos(todos.map(x => x.id)) : new Set<string>();
      const congelar = antes ? todos.filter(x => !previos.deExpediente.has(x.id_externo) && (!!x.factura_id || fijos.has(x.id))) : [];
      if (congelar.length) { const { error: eC } = await sb.from('facturacion_pagador').upsert(congelar.map(x => ({ fuente: FUENTE, id_externo: x.id_externo, cliente_id: antes!.clienteId, asignado_por: 'sistema (conserva el cliente del alias quitado)' })), { onConflict: 'fuente,id_externo' }); if (eC) return { ok: false, error: errorDe(eC.message, 'No se pudo quitar') }; }
      const { error: eA } = await sb.from('pagador_alias').delete().eq('empresa_id_externo', e.empresa_id_externo).eq('nombre_normalizado', n);
      if (eA) return { ok: false, error: errorDe(eA.message, 'No se pudo quitar el alias') };
      hermanos = todos.filter(x => !x.factura_id);
    }
    return { ok: true, asignados: 0, clientes: 0, detalle: '', reclasificados: await reresolver([e.id_externo, ...hermanos.map(x => x.id_externo)]) };
  } catch (err) { return { ok: false, error: errorDe(err instanceof Error ? err.message : String(err), 'No se pudo quitar') }; }
}
