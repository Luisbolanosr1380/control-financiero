/**
 * FASE 2.5 — Adjuntos en Supabase Storage.
 *
 * Bucket público `adjuntos` (creado por scripts/06_migrar_adjuntos_storage.py).
 * Paths: <tipo>/<record-id-app>/<filename>. Las URLs públicas son estables
 * (no expiran como las de Airtable).
 */

import { supabase } from './client';

export const BUCKET_ADJUNTOS = 'adjuntos';

function sanitizarNombre(nombre: string): string {
  return (nombre || 'archivo')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .slice(0, 120);
}

export async function subirAdjuntoStorage(args: {
  carpeta: 'facturas' | 'facturas-in' | 'boletas' | 'constancias' | 'firmas';
  recordAppId: string;
  filename: string;
  contentType: string;
  data: ArrayBuffer | Uint8Array | Buffer;
}): Promise<{ url: string; nombre: string; path: string }> {
  const sb = supabase();
  if (!sb) throw new Error('Supabase no está configurado.');
  const nombre = sanitizarNombre(args.filename);
  const path = `${args.carpeta}/${args.recordAppId}/${Date.now()}-${nombre}`;
  const { error } = await sb.storage.from(BUCKET_ADJUNTOS).upload(path, args.data, {
    contentType: args.contentType || 'application/octet-stream',
    upsert: true,
  });
  if (error) throw new Error(`storage upload: ${error.message}`);
  const { data } = sb.storage.from(BUCKET_ADJUNTOS).getPublicUrl(path);
  return { url: data.publicUrl, nombre, path };
}

/**
 * Subida DIRECTA desde el navegador (sin pasar el archivo por una función del servidor):
 * crea una URL firmada de un solo uso para `path` dentro del bucket de adjuntos.
 * El navegador hace PUT del archivo a `signedUrl`; después se confirma con `urlPublicaAdjunto`.
 * Motivo: un PDF dentro del FormData de una Server Action dejaba la función esperando
 * el cuerpo hasta el corte de 300 s (8-dic-2026).
 */
export async function prepararSubidaFirmada(args: {
  carpeta: 'facturas' | 'facturas-in' | 'boletas' | 'constancias' | 'firmas';
  recordAppId: string;
  filename: string;
}): Promise<{ signedUrl: string; path: string; nombre: string }> {
  const sb = supabase();
  if (!sb) throw new Error('Supabase no está configurado.');
  const nombre = sanitizarNombre(args.filename);
  const path = `${args.carpeta}/${args.recordAppId}/${Date.now()}-${nombre}`;
  const { data, error } = await sb.storage.from(BUCKET_ADJUNTOS).createSignedUploadUrl(path, { upsert: true });
  if (error || !data) throw new Error(`storage firmar subida: ${error?.message ?? 'sin datos'}`);
  return { signedUrl: data.signedUrl, path, nombre };
}

/** URL pública de un archivo ya subido al bucket de adjuntos (null si no existe). */
export async function urlPublicaAdjuntoSiExiste(path: string): Promise<string | null> {
  const sb = supabase();
  if (!sb) throw new Error('Supabase no está configurado.');
  const carpeta = path.slice(0, path.lastIndexOf('/'));
  const archivo = path.slice(path.lastIndexOf('/') + 1);
  const { data: lista, error } = await sb.storage.from(BUCKET_ADJUNTOS).list(carpeta, { search: archivo, limit: 5 });
  if (error) throw new Error(`storage list: ${error.message}`);
  if (!lista?.some(o => o.name === archivo)) return null;
  return sb.storage.from(BUCKET_ADJUNTOS).getPublicUrl(path).data.publicUrl;
}

