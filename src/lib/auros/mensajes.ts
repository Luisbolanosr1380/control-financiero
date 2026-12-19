/**
 * AUROS · MENSAJES AL EQUIPO (048) — SOLO SERVIDOR.
 *
 * `enviarMensajeAuros` es el ÚNICO lugar que envía: lo llama la ruta POST /api/auros/mensajes cuando el usuario toca
 * «Enviar» en la tarjeta del borrador. La herramienta del modelo (`prepararMensaje`) no importa este módulo.
 *
 * Orden del envío: se valida todo → se guarda el registro y el aviso en la plataforma → se manda el correo → se anota
 * qué pasó con el correo. Si el correo falla, el aviso en la plataforma ya quedó entregado y se le dice al usuario.
 */
import 'server-only';
import { supabase } from '../supabase/client';
import { PERMISSIONS } from '../auth/permissions';
import type { Rol } from '../auth/roles';
import { empresaConfig } from '../config/empresa';
import { deployDe } from '../config/deploys';
import { enviarCorreo } from '../correo/resend';
import { faltaTabla, getAjustesUsuario } from '../db/usuario-ajustes';
import {
  LIMITE_MENSAJES_DIA, MAX_DESTINATARIOS, MENSAJE_MOTIVO, armarCorreo, limpiarContexto, nombreParaRemitente, validarTexto,
  type ContextoMensaje, type UsuarioInterno,
} from './mensajes-reglas';

/** Inicio del día de hoy en Guatemala (UTC−6, sin horario de verano), como instante ISO. */
export function inicioDelDiaGuatemala(ahora: Date = new Date()): string {
  const local = new Date(ahora.getTime() - 6 * 3_600_000);
  return `${local.toISOString().slice(0, 10)}T06:00:00.000Z`;
}

export async function mensajesEnviadosHoy(email: string, ahora: Date = new Date()): Promise<number> {
  const sb = supabase();
  if (!sb) return 0;
  const { count, error } = await sb.from('auros_mensaje').select('id', { count: 'exact', head: true })
    .eq('remitente_email', email.toLowerCase()).gte('created_at', inicioDelDiaGuatemala(ahora));
  if (error) throw error;
  return count ?? 0;
}

export interface SesionEnvio { email: string; nombre: string; rol: Rol | null }
export interface PedidoEnvio { para?: unknown; asunto?: unknown; cuerpo?: unknown; contexto?: unknown }
export type ResultadoEnvio =
  | { ok: true; id: string; destinatarios: string[]; correo: 'enviado' | 'mock' | 'sin_llave' | 'error'; mensaje: string; enviadosHoy: number }
  | { ok: false; estado: number; motivo: string; mensaje: string };

const rechazo = (estado: number, motivo: string, extra = ''): ResultadoEnvio => ({ ok: false, estado, motivo, mensaje: (MENSAJE_MOTIVO[motivo] ?? MENSAJE_MOTIVO.error) + extra });

/**
 * Valida y envía. `para` son IDS de usuarios internos (los que trae el borrador): cualquier otra cosa —una dirección
 * de correo, un id que no está en el directorio, alguien bloqueado o sin acceso a esta empresa— se rechaza entera.
 * `directorio` se puede inyectar (pruebas); por defecto sale de Clerk en el momento del envío.
 */
export async function enviarMensajeAuros(sesion: SesionEnvio | null, pedido: PedidoEnvio, opts: { directorio?: UsuarioInterno[]; ahora?: Date } = {}): Promise<ResultadoEnvio> {
  if (!sesion || !sesion.email || !sesion.rol) return rechazo(401, 'sin_sesion');
  if (!PERMISSIONS[sesion.rol].aurosChat) return rechazo(403, 'sin_permiso');
  const ajustes = await getAjustesUsuario(sesion.email);
  if (!ajustes.aurosEnviar) return rechazo(403, 'sin_permiso');

  const texto = validarTexto(pedido.asunto, pedido.cuerpo);
  if (!texto.ok) return rechazo(400, texto.motivo);
  const ids = Array.isArray(pedido.para) ? [...new Set(pedido.para.map(x => String(x ?? '').trim()).filter(Boolean))] : [];
  if (ids.length === 0) return rechazo(400, 'sin_destinatarios');
  if (ids.length > MAX_DESTINATARIOS) return rechazo(400, 'demasiados_destinatarios');
  // Carga diferida: el directorio habla con Clerk y solo hace falta cuando no viene inyectado.
  const directorio = opts.directorio ?? await (await import('./directorio')).directorioInterno();
  const destinatarios: UsuarioInterno[] = [];
  for (const id of ids) {
    const u = directorio.find(d => d.id === id);
    if (!u) return rechazo(400, 'destinatario_externo');
    destinatarios.push(u);
  }
  const contexto: ContextoMensaje | null = limpiarContexto(pedido.contexto);

  const sb = supabase();
  if (!sb) return rechazo(500, 'error');
  const ahora = opts.ahora ?? new Date();
  let enviadosHoy: number;
  try { enviadosHoy = await mensajesEnviadosHoy(sesion.email, ahora); }
  catch (e) { return rechazo(faltaTabla(e as { code?: string; message?: string }) ? 503 : 500, faltaTabla(e as { code?: string; message?: string }) ? 'sin_tabla' : 'error'); }
  if (enviadosHoy >= LIMITE_MENSAJES_DIA) return rechazo(429, 'limite_diario');

  const remitente = sesion.email.toLowerCase();
  const nombre = (sesion.nombre || remitente).trim();
  const { data: fila, error } = await sb.from('auros_mensaje')
    .insert({ remitente_email: remitente, remitente_nombre: nombre, asunto: texto.asunto, cuerpo: texto.cuerpo, contexto }).select('id').single();
  if (error || !fila) return rechazo(faltaTabla(error) ? 503 : 500, faltaTabla(error) ? 'sin_tabla' : 'error');
  const id = String(fila.id);
  const { error: eDest } = await sb.from('auros_mensaje_destinatario').insert(destinatarios.map(d => ({ mensaje_id: id, email: d.email, nombre: d.nombre })));
  if (eDest) {
    await sb.from('auros_mensaje').delete().eq('id', id);   // sin destinatarios el registro no significa nada
    return rechazo(500, 'error');
  }

  const emp = empresaConfig();
  const correo = armarCorreo({ remitenteNombre: nombre, asunto: texto.asunto, cuerpo: texto.cuerpo, contexto, urlBase: deployDe(emp.slug).url, nombreApp: emp.nombreApp });
  const r = await enviarCorreo({
    para: destinatarios.map(d => d.email), respuestaA: remitente, nombreRemitente: `${nombreParaRemitente(nombre)} (${emp.nombreApp})`,
    asunto: correo.asunto, html: correo.html, texto: correo.texto,
  });
  const estadoCorreo = r.ok ? (r.modo === 'mock' ? 'mock' : 'enviado') : (r.modo === 'sin_llave' ? 'sin_llave' : 'error');
  await sb.from('auros_mensaje').update({ correo_estado: estadoCorreo, correo_error: r.ok ? null : r.error.slice(0, 300) }).eq('id', id);

  const nombres = destinatarios.map(d => d.nombre);
  const lista = nombres.length > 1 ? `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}` : nombres[0];
  return {
    ok: true, id, destinatarios: nombres, correo: estadoCorreo, enviadosHoy: enviadosHoy + 1,
    mensaje: r.ok ? `Enviado a ${lista}: por correo y como aviso en la plataforma.` : `${lista} ya lo ${nombres.length > 1 ? 'tienen' : 'tiene'} como aviso en la plataforma, pero el correo no salió.`,
  };
}

/* ───────────── La campana: mensajes recibidos ───────────── */

export interface MensajeRecibido { id: string; de: string; asunto: string; cuerpo: string; contexto: ContextoMensaje | null; fecha: string; leido: boolean }

/** Cuántos mensajes sin leer tiene el usuario. Nunca lanza (0 si la tabla no existe o falla). */
export async function mensajesSinLeer(email: string | null | undefined): Promise<number> {
  const sb = supabase();
  const e = (email ?? '').trim().toLowerCase();
  if (!sb || !e) return 0;
  try {
    const { count, error } = await sb.from('auros_mensaje_destinatario').select('mensaje_id', { count: 'exact', head: true }).eq('email', e).is('leido_en', null);
    return error ? 0 : (count ?? 0);
  } catch { return 0; }
}

export async function mensajesRecibidos(email: string, limite = 50): Promise<MensajeRecibido[]> {
  const sb = supabase();
  const e = email.trim().toLowerCase();
  if (!sb || !e) return [];
  // Desde el mensaje (para ordenar por su fecha), quedándose solo con la fila de destinatario de este usuario.
  const { data, error } = await sb.from('auros_mensaje')
    .select('id, remitente_nombre, asunto, cuerpo, contexto, created_at, dest:auros_mensaje_destinatario!inner(email, leido_en)')
    .eq('dest.email', e).order('created_at', { ascending: false }).limit(limite);
  if (error) { if (faltaTabla(error)) return []; throw new Error(`auros_mensaje: ${error.message}`); }
  type Fila = { id: string; remitente_nombre: string; asunto: string; cuerpo: string; contexto: unknown; created_at: string; dest: Array<{ email: string; leido_en: string | null }> };
  return ((data ?? []) as unknown as Fila[]).map(m => ({
    id: m.id, de: m.remitente_nombre, asunto: m.asunto, cuerpo: m.cuerpo, contexto: limpiarContexto(m.contexto), fecha: m.created_at,
    leido: (m.dest ?? []).every(d => !!d.leido_en),
  }));
}

export async function marcarMensajesLeidos(email: string): Promise<void> {
  const sb = supabase();
  const e = email.trim().toLowerCase();
  if (!sb || !e) return;
  await sb.from('auros_mensaje_destinatario').update({ leido_en: new Date().toISOString() }).eq('email', e).is('leido_en', null);
}

/* ───────────── Admin: registro de envíos ───────────── */

export interface MensajeRegistro { id: string; fecha: string; de: string; deEmail: string; para: string[]; asunto: string; cuerpo: string; contexto: ContextoMensaje | null; correo: string; leidos: number }

export async function registroDeMensajes(limite = 100): Promise<{ disponible: boolean; mensajes: MensajeRegistro[] }> {
  const sb = supabase();
  if (!sb) return { disponible: false, mensajes: [] };
  const { data, error } = await sb.from('auros_mensaje')
    .select('id, created_at, remitente_nombre, remitente_email, asunto, cuerpo, contexto, correo_estado, destinatarios:auros_mensaje_destinatario(nombre, leido_en)')
    .order('created_at', { ascending: false }).limit(limite);
  if (error) { if (faltaTabla(error)) return { disponible: false, mensajes: [] }; throw new Error(`auros_mensaje: ${error.message}`); }
  type Fila = { id: string; created_at: string; remitente_nombre: string; remitente_email: string; asunto: string; cuerpo: string; contexto: unknown; correo_estado: string; destinatarios: Array<{ nombre: string; leido_en: string | null }> | null };
  return {
    disponible: true,
    mensajes: ((data ?? []) as unknown as Fila[]).map(f => ({
      id: f.id, fecha: f.created_at, de: f.remitente_nombre, deEmail: f.remitente_email, para: (f.destinatarios ?? []).map(d => d.nombre),
      asunto: f.asunto, cuerpo: f.cuerpo, contexto: limpiarContexto(f.contexto), correo: f.correo_estado, leidos: (f.destinatarios ?? []).filter(d => d.leido_en).length,
    })),
  };
}
