/**
 * «WRAPPED» ANUAL (050) · datos, mensaje de cierre, foto del año y enlaces — SOLO SERVIDOR.
 *
 * `getWrapped(anio, empresa)` calcula todo desde la base con la misma regla que los reportes (ver
 * `src/lib/wrapped/calculo.ts`) y SOLO LEE: no necesita la migración 050. La 050 guarda lo que no se calcula:
 * el mensaje de cierre, la foto («Cerrar el año») y los enlaces públicos con sus aperturas.
 *
 * Enlaces: mismo patrón de seguridad que los del detalle (`detalle-link`): token aleatorio de 32 bytes, en la base
 * solo su sha256, vencen, se renuevan y se revocan, se registran las aperturas (dispositivo, navegador y hash de la
 * red) y a la página pública nunca sale un ID interno, un NIT ni un número de factura.
 */
import 'server-only';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { supabase } from '@/lib/supabase/client';
import { empresaConfig } from '@/lib/config/empresa';
import { esLineaInactiva } from '@/lib/facturacion-agenda/estado-factura';
import { obtenerFechaHoyGuatemala } from '@/lib/utils/fechas';
import { generarToken, hashIp, hashToken, igualSeguro, secretoLink, tokenValido } from '@/lib/detalle-link/token';
import { clasificarUserAgent } from '@/lib/detalle-link/aperturas';
import { configCorreo, enviarCorreo } from '@/lib/correo/resend';
import { calcularWrapped, cierrePorDefecto, esWrappedDatos, paraPublico, type BaseWrapped, type CierreWrapped, type FilaCobro, type FilaEvaluacion, type FilaFactura, type WrappedDatos } from '@/lib/wrapped/calculo';
import { correoWrapped, diasValidos, vencimientoRenovado, type DestinatarioWrapped, type EnlaceWrapped } from '@/lib/wrapped/enlaces';

type Row = Record<string, unknown>;
const POR_ID = { ascending: true } as const;

const FALTA_050 = 'Falta aplicar la migración 050 en esta base.';
const sinTabla = (m: string) => /does not exist|Could not find|schema cache/i.test(m);
const txt = (v: unknown) => String(v ?? '');

/** Lee todas las páginas de una consulta (PostgREST corta en 1000 filas). `armar` devuelve la consulta ya filtrada y ORDENADA por `id` (orden estable entre páginas). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function leerTodo(tabla: string, armar: () => any): Promise<Row[]> {
  const PAGINA = 1000; const out: Row[] = [];
  for (let p = 0; ; p++) {
    const { data, error } = await armar().range(p * PAGINA, p * PAGINA + PAGINA - 1);
    if (error) throw new Error(`supabase ${tabla}: ${error.message}`);
    out.push(...((data ?? []) as Row[]));
    if (!data || data.length < PAGINA) break;
  }
  return out;
}

/** Filas crudas del año y del anterior, ya con la regla de los reportes aplicada. Solo lectura. */
export async function leerBaseWrapped(anio: number): Promise<BaseWrapped> {
  const sb = supabase();
  if (!sb) return { facturas: [], facturasAnterior: [], cobros: [], evaluaciones: [], clientes: {} };
  const desde = `${anio}-01-01`, hasta = `${anio + 1}-01-01`, desdeAnterior = `${anio - 1}-01-01`;
  const [fact, cob, evals, cli, meta] = await Promise.all([
    leerTodo('facturas_clientes', () => sb.from('facturas_clientes').select('id, no_factura, fecha_emision, cliente_id, subtotal, total, estado').gte('fecha_emision', desdeAnterior).lt('fecha_emision', hasta).order('id', POR_ID)),
    leerTodo('cobros_clientes', () => sb.from('cobros_clientes').select('id, factura_id, fecha_cobro, monto_cobro_gtq, monto_cobrado, fecha_anulacion, estado_cobro').gte('fecha_cobro', desde).lt('fecha_cobro', hasta).order('id', POR_ID)),
    leerTodo('facturacion_componente', () => sb.from('facturacion_componente').select('id, servicio, expediente_id, facturacion_expediente!inner(fecha_ingreso, eliminado)').eq('situacion', 'cobra')
      .gte('facturacion_expediente.fecha_ingreso', desde).lt('facturacion_expediente.fecha_ingreso', hasta).eq('facturacion_expediente.eliminado', false).order('id', POR_ID))
      .catch(e => { if (sinTabla(e instanceof Error ? e.message : String(e))) return [] as Row[]; throw e; }),   // una base sin la Agenda no tiene evaluaciones
    leerTodo('clientes', () => sb.from('clientes').select('id, nombre_comercial, nombre_empresa, razon_social, nit').order('id', POR_ID)),
    // la meta vigente de Meta › Panorama (la del mes más reciente); sin la tabla, el Wrapped sale sin la historia de la meta
    sb.from('meta_mensual').select('mes, monto_sin_iva').order('mes', { ascending: false }).limit(1).maybeSingle()
      .then(({ data, error }) => { if (error && !sinTabla(error.message)) throw new Error(`supabase meta_mensual: ${error.message}`); return data ? { monto: Number((data as Row).monto_sin_iva ?? 0), mes: txt((data as Row).mes).slice(0, 10) } : null; }),
  ]);
  const facturas: FilaFactura[] = [], facturasAnterior: FilaFactura[] = [];
  const fechaFactura = new Map<string, string>();
  for (const f of fact) {
    if (f.fecha_emision) fechaFactura.set(txt(f.id), txt(f.fecha_emision).slice(0, 10));
    if (esLineaInactiva(f.estado) || !f.fecha_emision) continue;
    const fila: FilaFactura = { noFactura: txt(f.no_factura).trim(), fecha: txt(f.fecha_emision).slice(0, 10), clienteId: f.cliente_id ? txt(f.cliente_id) : null, subtotal: Number(f.subtotal ?? 0), total: Number(f.total ?? 0) };
    (fila.fecha >= desde ? facturas : facturasAnterior).push(fila);
  }
  const cobros: FilaCobro[] = cob.filter(c => !c.fecha_anulacion && !/^anulad/i.test(txt(c.estado_cobro).trim()) && c.fecha_cobro)
    .map(c => ({ fecha: txt(c.fecha_cobro).slice(0, 10), monto: Number(c.monto_cobro_gtq ?? c.monto_cobrado ?? 0), fechaFactura: c.factura_id ? fechaFactura.get(txt(c.factura_id)) ?? null : null }));
  const evaluaciones: FilaEvaluacion[] = evals.map(e => ({ servicio: txt(e.servicio), expedienteId: txt(e.expediente_id) }));
  const clientes: BaseWrapped['clientes'] = {};
  for (const c of cli) clientes[txt(c.id)] = { nombre: txt(c.nombre_comercial).trim() || txt(c.nombre_empresa).trim() || txt(c.razon_social).trim(), nit: txt(c.nit) };
  return { facturas, facturasAnterior, cobros, evaluaciones, clientes, meta };
}

/**
 * Los números del Wrapped de un año, calculados ahora desde la base. `empresa` es el nombre que sale en pantalla
 * (por defecto, el de la configuración del deploy: cada instancia tiene su propia base).
 */
export async function getWrapped(anio: number, empresa: string = empresaConfig().nombre, hoy: string = obtenerFechaHoyGuatemala()): Promise<WrappedDatos> {
  return calcularWrapped(await leerBaseWrapped(anio), { anio, hoy, empresa });
}

/** Años con facturas válidas, del más nuevo al más viejo (para el selector). */
export async function aniosConFacturas(): Promise<number[]> {
  const sb = supabase(); if (!sb) return [];
  const borde = async (ascending: boolean) => {
    const { data, error } = await sb.from('facturas_clientes').select('fecha_emision').not('fecha_emision', 'is', null).order('fecha_emision', { ascending }).limit(1);
    if (error) throw new Error(`supabase facturas_clientes: ${error.message}`);
    return Number(txt((data?.[0] as Row | undefined)?.fecha_emision).slice(0, 4)) || null;
  };
  const [min, max] = await Promise.all([borde(true), borde(false)]);
  if (!min || !max) return [];
  const anios: number[] = [];
  for (let a = max; a >= min && anios.length < 60; a--) anios.push(a);
  const conteos = await Promise.all(anios.map(async a => {
    const { count, error } = await sb.from('facturas_clientes').select('id', { count: 'exact', head: true }).gte('fecha_emision', `${a}-01-01`).lt('fecha_emision', `${a + 1}-01-01`).not('estado', 'ilike', 'ANULAD%').not('estado', 'ilike', 'REFACTURAD%');
    return error ? 1 : Number(count ?? 0);
  }));
  return anios.filter((_, i) => conteos[i] > 0);
}

// ── Mensaje de cierre ────────────────────────────────────────────────────────────────────────────
const slug = () => empresaConfig().slug;

export async function getCierre(anio: number): Promise<CierreWrapped & { guardado: boolean }> {
  const def = cierrePorDefecto(anio);
  const sb = supabase(); if (!sb) return { ...def, guardado: false };
  const { data, error } = await sb.from('wrapped_config').select('titulo_cierre, texto_cierre').eq('anio', anio).eq('empresa', slug()).maybeSingle();
  if (error || !data) return { ...def, guardado: false };
  const r = data as Row;
  return { titulo: txt(r.titulo_cierre).trim() || def.titulo, texto: txt(r.texto_cierre).trim() || def.texto, guardado: true };
}

export type ResultadoWrapped<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fallo = (m: string): { ok: false; error: string } => ({ ok: false, error: sinTabla(m) ? FALTA_050 : m });

export async function guardarCierre(anio: number, cierre: CierreWrapped, actor: string): Promise<ResultadoWrapped> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const { error } = await sb.from('wrapped_config').upsert({ anio, empresa: slug(), titulo_cierre: cierre.titulo.trim().slice(0, 200), texto_cierre: cierre.texto.trim().slice(0, 600), actualizado_por: actor, updated_at: new Date().toISOString() }, { onConflict: 'anio,empresa' });
  return error ? fallo(error.message) : { ok: true };
}

// ── Foto del año ─────────────────────────────────────────────────────────────────────────────────
export interface FotoWrapped { datos: WrappedDatos; cerradoPor: string; cerradoEn: string }

export async function getFoto(anio: number): Promise<FotoWrapped | null> {
  const sb = supabase(); if (!sb) return null;
  const { data, error } = await sb.from('wrapped_foto').select('datos, cerrado_por, cerrado_en').eq('anio', anio).eq('empresa', slug()).maybeSingle();
  if (error || !data) return null;
  const r = data as Row;
  return esWrappedDatos(r.datos) ? { datos: r.datos, cerradoPor: txt(r.cerrado_por), cerradoEn: txt(r.cerrado_en) } : null;
}

/** «Cerrar el año»: calcula ahora y guarda la foto (si ya había una, la reemplaza). */
export async function cerrarAnio(anio: number, actor: string): Promise<ResultadoWrapped<{ foto: FotoWrapped }>> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const datos = await getWrapped(anio);
  if (datos.facturas.n === 0) return { ok: false, error: `No hay facturas de ${anio}: no hay nada que cerrar.` };
  const cerradoEn = new Date().toISOString();
  const { error } = await sb.from('wrapped_foto').upsert({ anio, empresa: slug(), datos, cerrado_por: actor, cerrado_en: cerradoEn }, { onConflict: 'anio,empresa' });
  return error ? fallo(error.message) : { ok: true, foto: { datos, cerradoPor: actor, cerradoEn } };
}

/** Lo que se ve: la foto si el año está cerrado; si no, los datos vivos con su fecha. */
export async function getWrappedParaVer(anio: number): Promise<{ datos: WrappedDatos; foto: FotoWrapped | null; cierre: CierreWrapped }> {
  const [foto, cierre] = await Promise.all([getFoto(anio), getCierre(anio)]);
  return { datos: foto ? foto.datos : await getWrapped(anio), foto, cierre: { titulo: cierre.titulo, texto: cierre.texto } };
}

// ── Enlaces ──────────────────────────────────────────────────────────────────────────────────────
/** 051: clave AES-256 propia del Wrapped, derivada de DETALLE_LINK_SECRET. null si el secreto no está configurado. */
function claveCifrado(): Buffer | null {
  const sec = secretoLink();
  return sec.length >= 16 ? createHash('sha256').update(`wrapped-link|${sec}`, 'utf8').digest() : null;
}
/** Token → «v1.iv.tag.cifrado» (base64url). null sin secreto: el enlace igual funciona, solo no se puede volver a copiar. */
export function cifrarToken(token: string): string | null {
  const k = claveCifrado(); if (!k) return null;
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(token, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}
export function descifrarToken(v: string): string | null {
  const k = claveCifrado(); const p = v.split('.');
  if (!k || p.length !== 4 || p[0] !== 'v1') return null;
  try {
    const d = createDecipheriv('aes-256-gcm', k, Buffer.from(p[1], 'base64url'));
    d.setAuthTag(Buffer.from(p[2], 'base64url'));
    return Buffer.concat([d.update(Buffer.from(p[3], 'base64url')), d.final()]).toString('utf8');
  } catch { return null; }
}

/** Inserta un enlace (hash + token cifrado). Si falta la 051, lo inserta sin el cifrado. */
async function insertarEnlace(sb: NonNullable<ReturnType<typeof supabase>>, fila: Row, token: string) {
  const conCifrado = { ...fila, token_hash: hashToken(token), token_cifrado: cifrarToken(token) };
  const r = await sb.from('wrapped_link').insert(conCifrado);
  if (r.error && /token_cifrado/.test(r.error.message)) return sb.from('wrapped_link').insert({ ...fila, token_hash: hashToken(token) });
  return r;
}

export const urlWrapped = (baseUrl: string, token: string) => `${baseUrl.replace(/\/$/, '')}/wrapped/${token}`;

const aEnlace = (r: Row, aperturas: number, ultima: string | null): EnlaceWrapped => ({
  id: txt(r.id), anio: Number(r.anio), destinatario: txt(r.destinatario), mostrarClientes: r.mostrar_clientes === true, creadoPor: txt(r.creado_por), creadoEn: txt(r.creado_en),
  venceEn: txt(r.vence_en), renovadoEn: r.renovado_en ? txt(r.renovado_en) : null, revocadoEn: r.revocado_en ? txt(r.revocado_en) : null, aperturas, ultimaApertura: ultima,
  recuperable: typeof r.token_cifrado === 'string' && r.token_cifrado.length > 0, // el cifrado NUNCA sale de acá
});

/** Enlaces de un año con cuántas veces se abrió cada uno y la última apertura. `migracion: false` si falta la 050. */
export async function listarEnlaces(anio: number): Promise<{ enlaces: EnlaceWrapped[]; migracion: boolean }> {
  const sb = supabase(); if (!sb) return { enlaces: [], migracion: false };
  const { data, error } = await sb.from('wrapped_link').select('id, anio, destinatario, mostrar_clientes, creado_por, creado_en, vence_en, renovado_en, revocado_en, token_cifrado').eq('anio', anio).eq('empresa', slug()).order('creado_en', { ascending: false }).limit(500);
  let filas = (data ?? []) as Row[];
  if (error) {
    // sin la 051 la columna token_cifrado no existe: se listan igual, ninguno recuperable
    if (!/token_cifrado/.test(error.message)) return { enlaces: [], migracion: !sinTabla(error.message) };
    const r2 = await sb.from('wrapped_link').select('id, anio, destinatario, mostrar_clientes, creado_por, creado_en, vence_en, renovado_en, revocado_en').eq('anio', anio).eq('empresa', slug()).order('creado_en', { ascending: false }).limit(500);
    if (r2.error) return { enlaces: [], migracion: !sinTabla(r2.error.message) };
    filas = (r2.data ?? []) as Row[];
  }
  const n = new Map<string, number>(), ultima = new Map<string, string>();
  if (filas.length) {
    const ids = filas.map(f => txt(f.id));
    const ap = await leerTodo('wrapped_link_apertura', () => sb.from('wrapped_link_apertura').select('id, link_id, abierto_en').in('link_id', ids).order('id', POR_ID));
    for (const a of ap) { const k = txt(a.link_id), en = txt(a.abierto_en); n.set(k, (n.get(k) ?? 0) + 1); if (!ultima.has(k) || en > (ultima.get(k) as string)) ultima.set(k, en); }
  }
  return { enlaces: filas.map(f => aEnlace(f, n.get(txt(f.id)) ?? 0, ultima.get(txt(f.id)) ?? null)), migracion: true };
}

export interface EnlaceCreado { destinatario: string; /** el enlace con el token en claro: solo existe en esta respuesta */ url: string; venceEn: string; correo: 'enviado' | 'no_enviado' | 'sin_correo' | 'error'; detalleCorreo: string }

/**
 * «Compartir»: crea UN enlace por destinatario y, si se pidió, le manda el suyo por correo a cada uno que tenga
 * dirección. En la base queda el sha256 del token (para abrirlo) y, desde la 051, el token cifrado (para «Copiar enlace»).
 */
export async function crearEnlaces(anio: number, actor: { email: string; nombre: string }, input: { destinatarios: DestinatarioWrapped[]; dias?: number; mostrarClientes: boolean; baseUrl: string; enviarCorreo?: boolean; mensaje?: string; ip?: string | null }): Promise<ResultadoWrapped<{ enlaces: EnlaceCreado[] }>> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const destinatarios = input.destinatarios.filter(d => d.etiqueta.trim()).slice(0, 30);
  if (!destinatarios.length) return { ok: false, error: 'Escribí al menos un destinatario: cada persona recibe su propio enlace.' };
  const venceEn = new Date(Date.now() + diasValidos(input.dias) * 86_400_000).toISOString();
  const emp = empresaConfig(), cfg = configCorreo();
  const hayCorreo = cfg.mock || cfg.apiKey.length > 0;
  const enlaces: EnlaceCreado[] = [];
  for (const d of destinatarios) {
    const token = generarToken();
    const { error } = await insertarEnlace(sb, { anio, empresa: emp.slug, vence_en: venceEn, mostrar_clientes: input.mostrarClientes === true, destinatario: d.etiqueta.trim().slice(0, 160), creado_por: actor.email, creador_ip_hash: hashIp(input.ip) }, token);
    if (error) return enlaces.length ? { ok: true, enlaces } : fallo(error.message);
    const url = urlWrapped(input.baseUrl, token);
    let correo: EnlaceCreado['correo'] = 'no_enviado', detalleCorreo = '';
    if (input.enviarCorreo) {
      if (!d.correo) { correo = 'sin_correo'; detalleCorreo = 'Sin dirección de correo: copiá el enlace y mandalo a mano.'; }
      else if (!hayCorreo) { correo = 'error'; detalleCorreo = 'Correo no configurado en este deploy: copiá el enlace.'; }
      else {
        const c = correoWrapped({ anio, empresa: emp.nombre, link: url, venceEn, mensaje: input.mensaje ?? '', remitente: actor.nombre || actor.email });
        const r = await enviarCorreo({ para: [d.correo], respuestaA: actor.email, asunto: c.asunto, html: c.html, texto: c.texto });
        correo = r.ok ? 'enviado' : 'error';
        detalleCorreo = r.ok ? (r.modo === 'mock' ? 'Correo armado en modo prueba.' : `Enviado a ${d.correo}.`) : `El correo no salió (${r.error}): copiá el enlace.`;
      }
    }
    enlaces.push({ destinatario: d.etiqueta.trim(), url, venceEn, correo, detalleCorreo });
  }
  return { ok: true, enlaces };
}

/** «Renovar»: extiende el vencimiento manteniendo el mismo enlace. Un enlace revocado no se renueva. */
export async function renovarEnlace(id: string, dias: number, actor: string): Promise<ResultadoWrapped<{ venceEn: string }>> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await sb.from('wrapped_link').select('vence_en, revocado_en').eq('id', id).eq('empresa', slug()).maybeSingle();
  if (error) return fallo(error.message);
  if (!data) return { ok: false, error: 'El enlace no existe.' };
  if ((data as Row).revocado_en) return { ok: false, error: 'Este enlace está revocado: generá uno nuevo.' };
  const venceEn = vencimientoRenovado(txt((data as Row).vence_en), dias);
  const { error: e2 } = await sb.from('wrapped_link').update({ vence_en: venceEn, renovado_en: new Date().toISOString(), renovado_por: actor }).eq('id', id).is('revocado_en', null);
  return e2 ? fallo(e2.message) : { ok: true, venceEn };
}

/** 051: «Copiar enlace» de uno ya generado. Solo si se guardó cifrado y no está revocado; comprueba que el token descifrado sea el del hash. */
export async function verEnlace(id: string, baseUrl: string): Promise<ResultadoWrapped<{ url: string }>> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await sb.from('wrapped_link').select('token_hash, token_cifrado, revocado_en').eq('id', id).eq('empresa', slug()).maybeSingle();
  if (error) return /token_cifrado/.test(error.message) ? { ok: false, error: 'Falta aplicar la migración 051 en esta base.' } : fallo(error.message);
  if (!data) return { ok: false, error: 'El enlace no existe.' };
  const r = data as Row;
  if (r.revocado_en) return { ok: false, error: 'Este enlace está revocado.' };
  const token = typeof r.token_cifrado === 'string' ? descifrarToken(r.token_cifrado) : null;
  if (!token || !igualSeguro(hashToken(token), txt(r.token_hash))) return { ok: false, error: 'Este enlace se generó antes de poder guardarse: no se puede volver a mostrar. Usá «Nuevo enlace».' };
  return { ok: true, url: urlWrapped(baseUrl, token) };
}

/**
 * 051: «Nuevo enlace» para la misma persona: crea uno nuevo (mismo destinatario, mismo interruptor de nombres y el
 * mismo vencimiento, o 30 días si ya venció) y revoca el anterior. Sirve para los enlaces que no se pueden recuperar.
 */
export async function reemplazarEnlace(id: string, actor: string, baseUrl: string, ip?: string | null): Promise<ResultadoWrapped<{ enlace: EnlaceCreado }>> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const { data, error } = await sb.from('wrapped_link').select('anio, empresa, destinatario, mostrar_clientes, vence_en, revocado_en').eq('id', id).eq('empresa', slug()).maybeSingle();
  if (error) return fallo(error.message);
  if (!data) return { ok: false, error: 'El enlace no existe.' };
  const o = data as Row;
  if (o.revocado_en) return { ok: false, error: 'Este enlace ya está revocado: generá uno nuevo con «Compartir».' };
  const venceEn = Date.parse(txt(o.vence_en)) > Date.now() ? txt(o.vence_en) : new Date(Date.now() + diasValidos(undefined) * 86_400_000).toISOString();
  const token = generarToken();
  const ins = await insertarEnlace(sb, { anio: Number(o.anio), empresa: txt(o.empresa), vence_en: venceEn, mostrar_clientes: o.mostrar_clientes === true, destinatario: txt(o.destinatario), creado_por: actor, creador_ip_hash: hashIp(ip) }, token);
  if (ins.error) return fallo(ins.error.message);
  const rv = await revocarEnlace(id, actor);
  if (!rv.ok) return { ok: false, error: `Se creó el enlace nuevo pero no se pudo revocar el anterior (${rv.error}): revocalo a mano.` };
  return { ok: true, enlace: { destinatario: txt(o.destinatario), url: urlWrapped(baseUrl, token), venceEn, correo: 'no_enviado', detalleCorreo: '' } };
}

export async function revocarEnlace(id: string, actor: string): Promise<ResultadoWrapped> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const { error } = await sb.from('wrapped_link').update({ revocado_en: new Date().toISOString(), revocado_por: actor }).eq('id', id).eq('empresa', slug()).is('revocado_en', null);
  return error ? fallo(error.message) : { ok: true };
}

// ── Página pública ───────────────────────────────────────────────────────────────────────────────
export type AperturaWrapped =
  | { estado: 'vigente'; datos: WrappedDatos; cierre: CierreWrapped; congelado: boolean }
  | { estado: 'vencido' | 'no_disponible' };

/** Vistas previas (WhatsApp, redes) y robots: validan el enlace pero no cuentan como apertura. */
export const esRobot = (userAgent: string | null | undefined): boolean => /bot|crawler|spider|preview|whatsapp|facebookexternalhit|slack|telegram|discord|skype|linkedin|twitter|curl|wget|python-requests|Go-http-client|safelinks|proofpoint|mimecast|barracuda|scanner/i.test(String(userAgent ?? ''));

// los datos vivos de un año cambian poco: un enlace sin foto no recalcula todo en cada apertura
const cacheVivo = new Map<string, { en: number; datos: WrappedDatos }>();
const CACHE_MS = 5 * 60_000;

/**
 * Abre un enlace por su token. Un enlace vencido, revocado o desconocido no devuelve NINGÚN dato. `registrar: false`
 * (vista previa, imagen Open Graph) valida sin contar la apertura.
 */
export async function abrirWrappedPublico(token: string, meta: { ip?: string | null; userAgent?: string | null } | null, opciones: { registrar?: boolean } = {}): Promise<AperturaWrapped> {
  if (!tokenValido(token)) return { estado: 'no_disponible' };
  const sb = supabase(); if (!sb) return { estado: 'no_disponible' };
  const ua = clasificarUserAgent(meta?.userAgent);
  const registrar = opciones.registrar !== false && !esRobot(meta?.userAgent);
  const { data, error } = await sb.rpc('wrapped_link_abrir', { p_token_hash: hashToken(token), p_ip_hash: hashIp(meta?.ip), p_dispositivo: ua.dispositivo, p_navegador: ua.navegador, p_registrar: registrar });
  if (error || !data) { if (error) console.error('wrapped_link_abrir:', error.code ?? error.message.slice(0, 80)); return { estado: 'no_disponible' }; }
  const r = data as { estado: string; anio?: number; empresa?: string; mostrar_clientes?: boolean };
  if (r.estado === 'vencido') return { estado: 'vencido' };
  if (r.estado !== 'vigente' || !Number.isInteger(r.anio) || r.empresa !== slug()) return { estado: 'no_disponible' };
  const anio = Number(r.anio);
  const [foto, cierre] = await Promise.all([getFoto(anio), getCierre(anio)]);
  let datos: WrappedDatos;
  if (foto) datos = foto.datos;
  else {
    const k = `${slug()}:${anio}`, c = cacheVivo.get(k);
    if (c && Date.now() - c.en < CACHE_MS) datos = c.datos;
    else { datos = await getWrapped(anio); cacheVivo.set(k, { en: Date.now(), datos }); }
  }
  return { estado: 'vigente', datos: paraPublico(datos, r.mostrar_clientes === true), cierre: { titulo: cierre.titulo, texto: cierre.texto }, congelado: !!foto };
}
