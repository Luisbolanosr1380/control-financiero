/**
 * AJUSTES POR USUARIO (048) — con qué pantalla arranca la app del teléfono y si puede enviar mensajes desde Auros.
 *
 * Los usuarios viven en Clerk; acá solo se guarda lo que es de ESTA empresa, con el correo como llave.
 * Sin fila (o sin la migración 048 aplicada) valen los valores por defecto: arranca como siempre y no envía.
 */
import 'server-only';
import { supabase } from '../supabase/client';
import { INICIOS_MOVIL, type InicioMovil } from '../movil/secciones';

export interface AjustesUsuario { inicioMovil: InicioMovil; aurosEnviar: boolean }
export const AJUSTES_DEFAULT: AjustesUsuario = { inicioMovil: 'menu', aurosEnviar: false };

/** La tabla todavía no existe en esta base (migración sin aplicar). */
export const faltaTabla = (e: { code?: string; message?: string } | null | undefined): boolean =>
  !!e && (e.code === 'PGRST205' || e.code === '42P01' || /could not find the table|does not exist/i.test(e.message ?? ''));

const llave = (email: string) => email.trim().toLowerCase();
const aAjustes = (f: { inicio_movil?: unknown; auros_enviar?: unknown } | null | undefined): AjustesUsuario => ({
  inicioMovil: (INICIOS_MOVIL as readonly string[]).includes(String(f?.inicio_movil)) ? (f!.inicio_movil as InicioMovil) : 'menu',
  aurosEnviar: f?.auros_enviar === true,
});

/** Nunca lanza: ante cualquier falla devuelve los valores por defecto (que no dan ningún permiso). */
export async function getAjustesUsuario(email: string | null | undefined): Promise<AjustesUsuario> {
  const sb = supabase();
  const e = llave(email ?? '');
  if (!sb || !e) return AJUSTES_DEFAULT;
  try {
    const { data, error } = await sb.from('usuario_ajustes').select('inicio_movil, auros_enviar').eq('email', e).maybeSingle();
    if (error) { if (!faltaTabla(error)) console.warn('usuario_ajustes:', error.message); return AJUSTES_DEFAULT; }
    return aAjustes(data);
  } catch { return AJUSTES_DEFAULT; }
}

export async function getAjustesDeTodos(): Promise<{ disponible: boolean; porEmail: Record<string, AjustesUsuario> }> {
  const sb = supabase();
  if (!sb) return { disponible: false, porEmail: {} };
  const { data, error } = await sb.from('usuario_ajustes').select('email, inicio_movil, auros_enviar').order('email').limit(1000);
  if (error) {
    if (faltaTabla(error)) return { disponible: false, porEmail: {} };
    throw new Error(`usuario_ajustes: ${error.message}`);
  }
  return { disponible: true, porEmail: Object.fromEntries((data ?? []).map(f => [String(f.email), aAjustes(f)])) };
}

export async function guardarAjustesUsuario(email: string, ajustes: AjustesUsuario, actor: string): Promise<void> {
  const sb = supabase();
  if (!sb) throw new Error('Supabase no está configurado.');
  if (!(INICIOS_MOVIL as readonly string[]).includes(ajustes.inicioMovil)) throw new Error('Inicio del teléfono inválido.');
  const { error } = await sb.from('usuario_ajustes').upsert({
    email: llave(email), inicio_movil: ajustes.inicioMovil, auros_enviar: ajustes.aurosEnviar === true,
    actualizado_por: llave(actor), updated_at: new Date().toISOString(),
  }, { onConflict: 'email' });
  if (error) throw new Error(faltaTabla(error) ? 'Falta aplicar la migración 048 en esta base.' : `usuario_ajustes: ${error.message}`);
}
