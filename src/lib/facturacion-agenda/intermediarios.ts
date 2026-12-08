/**
 * FACTURACIÓN AGENDA · INTERMEDIARIOS (040) — PURO (sin IO).
 *
 * Un intermediario trae el negocio pero no paga (Cibus, Grupo Apolo, Walmart). Es solo una etiqueta para saber quién
 * generó el negocio: no hay comisión. Llega de dos formas:
 *   A · una sola empresa en la Agenda y el que paga viene en el nombre del expediente (`pagadorPorExpediente`): el
 *       cliente sale de `facturacion_pagador` (la asignación de ese expediente) o, si no hay, de `pagador_alias`
 *       (empresa + nombre normalizado, lo que se asignó la vez anterior al mismo proveedor);
 *   B · una empresa por pagador con el intermediario como prefijo («WALMART/GTL»): el mapeo de cada empresa no cambia.
 *
 * Nada se marca solo: los prefijos se SUGIEREN y los confirma una persona.
 */
import { normalizarTexto } from '@/lib/tarifario/canon';
import { nombreBase } from '@/lib/tarifario/lookup';
import { nitComparable, nitEsPlaceholder } from '@/lib/clientes/nit';

export interface Intermediario { id: string; airtableId: string; nombre: string; prefijoAgenda: string | null; activo: boolean; /** 041: NIT (o llave INT…) cuyo tarifario se cobra a todo lo que llega por este intermediario. null = manda el del cliente. */ tarifaNit?: string | null }

/** Detalle del expediente de forma A que todavía no tiene quién paga (va a `detalle_tarifa`). */
export const DETALLE_FALTA_PAGADOR = 'Intermediario: falta asignar quién paga';

/** Quién paga un expediente: NIT comparable (el tarifario va por NIT) y el uuid del cliente de financiero. */
export interface Pagador { nit: string; clienteId: string }

/** Lo que necesita la resolución del cliente para la forma A. */
export interface ContextoPagador {
  /** empresa.id de la Agenda de las empresas de forma A. */
  pagadorPorExpediente?: ReadonlySet<string>;
  /** id del expediente → quién paga (facturacion_pagador). */
  pagadorDeExpediente?: ReadonlyMap<string, Pagador>;
  /** `claveAlias(empresa, nombre)` → quién paga (pagador_alias). */
  pagadorAlias?: ReadonlyMap<string, Pagador>;
  /** 041: empresa.id de la Agenda → tarifario de su intermediario. Lo que llega POR el intermediario se cobra a su precio;
   *  si al intermediario le falta ese servicio, manda el tarifario del cliente que paga. */
  tarifaIntermediario?: ReadonlyMap<string, { nit: string; nombre: string }>;
}

/** Nombre del expediente como llave del alias (mismo normalizado que `pagador_alias.nombre_normalizado`). */
export const nombreAlias = (nombre: string | null | undefined): string => normalizarTexto(nombre);
export const claveAlias = (empresaIdExterno: string, nombre: string | null | undefined): string => `${empresaIdExterno}|${nombreAlias(nombre)}`;

/** ¿La empresa es de forma A (cada expediente lo paga una empresa distinta)? */
export const esFormaA = (empresaIdExterno: string, ctx: ContextoPagador): boolean => !!empresaIdExterno && !!ctx.pagadorPorExpediente?.has(empresaIdExterno);

/**
 * Quién paga un expediente de forma A, por este orden: 1) la asignación del expediente; 2) el alias de la empresa con
 * el nombre del expediente. null = falta asignar.
 */
export function resolverPagador(exp: { id: string; nombre?: string | null; empresa?: { id?: string | null } | null }, ctx: ContextoPagador): (Pagador & { por: 'asignado' | 'alias' }) | null {
  const directo = ctx.pagadorDeExpediente?.get(exp.id);
  if (directo) return { ...directo, por: 'asignado' };
  const empresaId = String(exp.empresa?.id ?? '').trim();
  if (!empresaId || !nombreAlias(exp.nombre)) return null;
  const alias = ctx.pagadorAlias?.get(claveAlias(empresaId, exp.nombre));
  return alias ? { ...alias, por: 'alias' } : null;
}

// ── Prefijos (forma B) ──────────────────────────────────────────────────────

/** Prefijo de una empresa de la Agenda: lo que va antes de la primera «/», normalizado. '' si no hay «/». Gemela de intermediario_prefijo en SQL. */
export function prefijoDe(nombreEmpresa: string | null | undefined): string {
  const s = String(nombreEmpresa ?? '');
  const i = s.indexOf('/');
  return i > 0 ? normalizarTexto(s.slice(0, i)) : '';
}
/** Lo que va después de la primera «/» (la empresa que paga, en la forma B). */
export function restoDe(nombreEmpresa: string | null | undefined): string {
  const s = String(nombreEmpresa ?? '');
  const i = s.indexOf('/');
  return i >= 0 ? normalizarTexto(s.slice(i + 1)) : '';
}

const compacto = (s: string) => normalizarTexto(s).replace(/[^A-Z0-9]/g, '');
/** TalentTrack en cualquiera de sus grafías («TALENT TRACK AI», «TALENTTRACKAI|», «TALENT TRANCK AI»). */
export const esTalentTrack = (s: string | null | undefined): boolean => /TALENTTRA/.test(compacto(String(s ?? '')));
/** Prefijos que nunca son un intermediario: TalentTrack y Golden Talent (son canales propios, no terceros). */
export const prefijoExcluido = (prefijo: string): boolean => esTalentTrack(prefijo) || compacto(prefijo).startsWith('GOLDENTALENT');

/**
 * ¿El nombre de la empresa calza con el prefijo de un intermediario? «WALMART/XYZ» y «WALMART / XYZ» calzan con WALMART;
 * no calza si después de la «/» viene TalentTrack («NOVEX /TALENT TRACK AI» es otra cosa).
 */
export function calzaPrefijo(nombreEmpresa: string | null | undefined, prefijo: string | null | undefined): boolean {
  const p = normalizarTexto(prefijo);
  return !!p && prefijoDe(nombreEmpresa) === p && !esTalentTrack(restoDe(nombreEmpresa));
}

export interface EmpresaAgenda { empresaIdExterno: string; empresaNombreExterno: string; expedientes: number; intermediarioId: string | null }
export interface SugerenciaPrefijo { prefijo: string; /** nombre propuesto para el intermediario («Grupo Asys») */ nombre: string; empresas: EmpresaAgenda[]; expedientes: number }

/** «GRUPO ASYS» → «Grupo Asys» (las siglas cortas quedan en mayúsculas: «ILP», «GTL»). */
export function nombreDesdePrefijo(prefijo: string): string {
  return normalizarTexto(prefijo).split(' ').map(w => (w.length <= 3 && !/^(DE|DEL|LA|EL|Y)$/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
}

/** Mínimo de empresas con el mismo prefijo para sugerirlo: una sola «A/B» suele ser un nombre, no un intermediario. */
export const MIN_EMPRESAS_PREFIJO = 2;

/**
 * Prefijos que PARECEN un intermediario: varias empresas de la Agenda que comparten lo que va antes de la «/».
 * Nunca se sugieren TALENT TRACK*, GOLDEN TALENT* ni las empresas con TalentTrack después de la «/». Tampoco un prefijo
 * que ya es de un intermediario, ni las empresas que ya tienen etiqueta. Solo sugiere: lo confirma una persona.
 */
export function sugerirPrefijos(empresas: readonly EmpresaAgenda[], intermediarios: readonly Pick<Intermediario, 'prefijoAgenda' | 'activo'>[] = []): SugerenciaPrefijo[] {
  const yaSon = new Set(intermediarios.filter(i => i.activo && i.prefijoAgenda).map(i => normalizarTexto(i.prefijoAgenda)));
  const porPrefijo = new Map<string, EmpresaAgenda[]>();
  for (const e of empresas) {
    const p = prefijoDe(e.empresaNombreExterno);
    if (!p || e.intermediarioId || yaSon.has(p) || prefijoExcluido(p) || esTalentTrack(restoDe(e.empresaNombreExterno))) continue;
    (porPrefijo.get(p) ?? porPrefijo.set(p, []).get(p)!).push(e);
  }
  return [...porPrefijo]
    .filter(([, l]) => l.length >= MIN_EMPRESAS_PREFIJO)
    .map(([prefijo, l]) => ({ prefijo, nombre: nombreDesdePrefijo(prefijo), empresas: l.sort((a, b) => a.empresaNombreExterno.localeCompare(b.empresaNombreExterno, 'es')), expedientes: l.reduce((s, e) => s + e.expedientes, 0) }))
    .sort((a, b) => b.empresas.length - a.empresas.length || b.expedientes - a.expedientes || a.prefijo.localeCompare(b.prefijo, 'es'));
}

// ── Sugerencia de quién paga (forma A) ──────────────────────────────────────

export interface ClientePagador { id: string; name: string; nit: string; razonSocial?: string; nombreComercial?: string }

/**
 * Índice nombre → cliente para sugerir quién paga: la razón social y el nombre de la empresa, sin tildes, sin puntuación
 * y sin la forma societaria («Empresa, Sociedad Anónima,» = «EMPRESA, S.A.»). Un nombre que comparten dos clientes
 * distintos no sugiere nada (lo elige una persona). Los clientes sin NIT no entran: el tarifario va por NIT.
 */
export function indicePagadores<T extends ClientePagador>(clientes: readonly T[]): Map<string, T | null> {
  const m = new Map<string, T | null>();
  for (const c of clientes) {
    const nit = nitComparable(c.nit);
    if (!nit || nitEsPlaceholder(nit)) continue;
    for (const n of new Set([c.razonSocial, c.name].map(nombreBase).filter(Boolean))) {
      const previo = m.get(n);
      m.set(n, previo === undefined || previo?.id === c.id ? c : null);
    }
  }
  return m;
}
/** Cliente sugerido para el nombre de un expediente (coincide con su razón social o su nombre de empresa), o null. */
export const sugerirPagador = <T extends ClientePagador>(nombre: string | null | undefined, indice: ReadonlyMap<string, T | null>): T | null => {
  const k = nombreBase(nombre);
  return k ? indice.get(k) ?? null : null;
};

// ── Resumen de la cola por intermediario ────────────────────────────────────

/** Fila de facturacion_intermediarios_resumen: (intermediario, cliente que paga) o, sin cliente, la empresa de la Agenda. */
export interface FilaIntermediario { intermediarioId: string; airtableId: string; nombre: string; pagadorPorExpediente: boolean; nit: string | null; empresaIdExterno: string | null; empresaNombreExterno: string; expedientes: number; pruebas: number; totalSinIva: number }

export interface ResumenIntermediario {
  id: string; airtableId: string; nombre: string;
  /** forma A: cada expediente lo paga una empresa distinta */
  pagadorPorExpediente: boolean;
  /** expedientes en cola */
  expedientes: number;
  /** con cliente al que facturarle */
  conPagador: number;
  /** falta asignar quién paga (forma A) o mapear la empresa (forma B) */
  faltan: number;
  totalSinIva: number;
  /** NIT de los clientes que pagan: para filtrar los grupos y poner el chip «vía …» */
  nits: string[];
  /** empresas de la Agenda con expedientes sin cliente (forma A: donde se asigna quién paga) */
  pendientes: { empresaIdExterno: string; empresaNombreExterno: string; expedientes: number; pruebas: number }[];
}

export function resumirIntermediarios(filas: readonly FilaIntermediario[]): ResumenIntermediario[] {
  const m = new Map<string, ResumenIntermediario>();
  for (const f of filas) {
    const r = m.get(f.intermediarioId) ?? m.set(f.intermediarioId, { id: f.intermediarioId, airtableId: f.airtableId, nombre: f.nombre, pagadorPorExpediente: false, expedientes: 0, conPagador: 0, faltan: 0, totalSinIva: 0, nits: [], pendientes: [] }).get(f.intermediarioId)!;
    r.expedientes += f.expedientes; r.totalSinIva = Math.round((r.totalSinIva + f.totalSinIva) * 100) / 100;
    if (f.pagadorPorExpediente) r.pagadorPorExpediente = true;
    if (f.nit) { r.conPagador += f.expedientes; if (!r.nits.includes(f.nit)) r.nits.push(f.nit); }
    else { r.faltan += f.expedientes; if (f.empresaIdExterno) r.pendientes.push({ empresaIdExterno: f.empresaIdExterno, empresaNombreExterno: f.empresaNombreExterno, expedientes: f.expedientes, pruebas: f.pruebas }); }
  }
  return [...m.values()].sort((a, b) => b.faltan - a.faltan || b.totalSinIva - a.totalSinIva || a.nombre.localeCompare(b.nombre, 'es'));
}

/** NIT → nombres de los intermediarios con expedientes en cola de ese cliente (chip «vía Cibus», «vía Cibus +1»). */
export function viaPorNit(resumen: readonly ResumenIntermediario[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const r of resumen) for (const nit of r.nits) (out[nit] ??= []).push(r.nombre);
  return out;
}
/** Texto del chip: «vía Cibus» o, si hay varios, «vía Cibus +1». */
export const textoVia = (nombres: readonly string[]): string => (nombres.length ? `vía ${nombres[0]}${nombres.length > 1 ? ` +${nombres.length - 1}` : ''}` : '');
/** Línea de observaciones internas de una factura o un detalle: «Generado por: Cibus». '' si no hay intermediario. */
export const textoGeneradoPor = (nombres: readonly string[]): string => (nombres.length ? `Generado por: ${[...new Set(nombres)].join(', ')}` : '');
