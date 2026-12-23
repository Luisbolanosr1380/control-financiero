'use server';

/**
 * «WRAPPED» ANUAL (050) · acciones de Admin › Wrapped. Todas vuelven a validar el permiso (`ver_meta`: quien ya ve
 * Meta, es decir administración y contabilidad): la página lo exige, pero las acciones no pasan por ella.
 */
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { autorizar } from '@/lib/auth/guard';
import { cerrarAnio, crearEnlaces, guardarCierre, reemplazarEnlace, renovarEnlace, revocarEnlace, verEnlace, type EnlaceCreado, type ResultadoWrapped } from '@/lib/db/wrapped';
import { DIAS_RENOVAR, leerDestinatarios } from '@/lib/wrapped/enlaces';

const anioValido = (a: unknown): a is number => Number.isInteger(a) && (a as number) >= 2000 && (a as number) <= 2100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Base pública del deploy para armar el enlace (APP_URL si está; si no, el host de la petición). */
async function baseUrlPublica(): Promise<string> {
  const fija = String(process.env.APP_URL ?? '').split(',')[0].trim().replace(/\/$/, '');
  if (/^https?:\/\//.test(fija)) return fija;
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export async function guardarCierreAction(anio: number, cierre: { titulo: string; texto: string }): Promise<ResultadoWrapped> {
  const permiso = await autorizar('ver_meta');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  if (!anioValido(anio)) return { ok: false, error: 'Año inválido.' };
  const r = await guardarCierre(anio, { titulo: String(cierre?.titulo ?? ''), texto: String(cierre?.texto ?? '') }, permiso.email);
  if (r.ok) revalidatePath('/admin/wrapped');
  return r;
}

/** «Cerrar el año»: guarda la foto de los números. Desde ahí, la vista y los enlaces muestran la foto. */
export async function cerrarAnioAction(anio: number): Promise<ResultadoWrapped> {
  const permiso = await autorizar('ver_meta');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  if (!anioValido(anio)) return { ok: false, error: 'Año inválido.' };
  const r = await cerrarAnio(anio, permiso.email);
  if (r.ok) revalidatePath('/admin/wrapped');
  return r.ok ? { ok: true } : r;
}

/**
 * «Compartir»: un enlace por persona. `destinatarios` es el texto escrito a mano (uno por línea: nombre, correo o
 * «Nombre <correo>») más los usuarios internos elegidos. Con `enviarCorreo`, cada uno con dirección recibe el suyo.
 */
export async function compartirWrappedAction(anio: number, input: { destinatarios: string; dias: number; mostrarClientes: boolean; enviarCorreo: boolean; mensaje: string }): Promise<ResultadoWrapped<{ enlaces: EnlaceCreado[] }>> {
  const permiso = await autorizar('ver_meta');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  if (!anioValido(anio)) return { ok: false, error: 'Año inválido.' };
  const h = await headers();
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || h.get('x-real-ip') || null;
  const r = await crearEnlaces(anio, { email: permiso.email, nombre: permiso.nombre }, {
    destinatarios: leerDestinatarios(String(input?.destinatarios ?? '')), dias: Number(input?.dias), mostrarClientes: input?.mostrarClientes === true,
    enviarCorreo: input?.enviarCorreo === true, mensaje: String(input?.mensaje ?? ''), baseUrl: await baseUrlPublica(), ip,
  });
  if (r.ok) revalidatePath('/admin/wrapped');
  return r;
}

export async function renovarEnlaceAction(id: string, dias: number): Promise<ResultadoWrapped<{ venceEn: string }>> {
  const permiso = await autorizar('ver_meta');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  if (!UUID.test(String(id)) || !(DIAS_RENOVAR as readonly number[]).includes(dias)) return { ok: false, error: 'Se renueva por 7, 30 o 90 días.' };
  const r = await renovarEnlace(id, dias, permiso.email);
  if (r.ok) revalidatePath('/admin/wrapped');
  return r;
}

export async function revocarEnlaceAction(id: string): Promise<ResultadoWrapped> {
  const permiso = await autorizar('ver_meta');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  if (!UUID.test(String(id))) return { ok: false, error: 'El enlace no existe.' };
  const r = await revocarEnlace(id, permiso.email);
  if (r.ok) revalidatePath('/admin/wrapped');
  return r;
}

/** 051: «Copiar enlace» de uno ya generado (solo si se guardó cifrado). */
export async function verEnlaceAction(id: string): Promise<ResultadoWrapped<{ url: string }>> {
  const permiso = await autorizar('ver_meta');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  if (!UUID.test(String(id))) return { ok: false, error: 'El enlace no existe.' };
  return verEnlace(id, await baseUrlPublica());
}

/** 051: «Nuevo enlace» para la misma persona: crea uno y revoca el anterior. */
export async function reemplazarEnlaceAction(id: string): Promise<ResultadoWrapped<{ enlace: EnlaceCreado }>> {
  const permiso = await autorizar('ver_meta');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  if (!UUID.test(String(id))) return { ok: false, error: 'El enlace no existe.' };
  const h = await headers();
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || h.get('x-real-ip') || null;
  const r = await reemplazarEnlace(id, permiso.email, await baseUrlPublica(), ip);
  if (r.ok) revalidatePath('/admin/wrapped');
  return r;
}
