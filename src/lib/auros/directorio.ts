/**
 * AUROS · MENSAJES — directorio de usuarios internos. SOLO SERVIDOR.
 * Aparte del módulo que envía: la herramienta del modelo lo usa para armar el borrador y no importa nada que envíe.
 */
import 'server-only';
import { listarUsuarios } from '../auth/usuarios-clerk';
import { empresaConfig } from '../config/empresa';
import type { UsuarioInterno } from './mensajes-reglas';

/** Usuarios internos ACTIVOS de esta empresa: con usuario en Clerk (no invitación), sin bloquear y con rol aquí. */
export async function directorioInterno(): Promise<UsuarioInterno[]> {
  const slug = empresaConfig().slug;
  const out: UsuarioInterno[] = [];
  for (const u of await listarUsuarios()) {
    if (u.tipo !== 'usuario' || u.bloqueado || !u.email) continue;
    const rol = u.accesos.find(a => a.empresa_slug === slug)?.rol;
    if (!rol) continue;
    out.push({ id: u.id, nombre: u.nombre || u.email.split('@')[0], email: u.email.toLowerCase(), rol });
  }
  return out;
}
