/**
 * AUROS · MENSAJES AL EQUIPO — reglas. PURO (sin IO): lo usan la herramienta `prepararMensaje`, la ruta de envío,
 * la tarjeta del chat y el validador.
 *
 * Reglas del brief (19-dic-2026):
 *  · Auros solo ARMA el borrador; el envío lo hace el botón «Enviar» del usuario.
 *  · Destinatarios: solo usuarios internos activos de esta empresa, buscados por nombre (o por equipo: «cobros»).
 *    Nombre ambiguo → se pregunta cuál. Ninguna dirección externa.
 *  · Enviar exige el permiso por usuario `auros_enviar` y hay un límite diario por usuario.
 */
import type { Rol } from '../auth/roles';

/** Tope de mensajes que un usuario puede enviar por día (fecha de Guatemala). */
export const LIMITE_MENSAJES_DIA = 20;
export const MAX_DESTINATARIOS = 10;
export const MAX_ASUNTO = 200;
export const MAX_CUERPO = 4000;
export const MAX_CONTEXTO = 300;

export interface UsuarioInterno { id: string; nombre: string; email: string; rol: Rol }
export interface ContextoMensaje { texto: string; url?: string }
export interface DestinatarioBorrador { id: string; nombre: string; rol: Rol }
export interface BorradorMensaje { para: DestinatarioBorrador[]; asunto: string; cuerpo: string; contexto: ContextoMensaje | null }

export const normalizar = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9@._\s-]/g, ' ').replace(/\s+/g, ' ').trim();

/** Equipos que se pueden nombrar en vez de una persona: van a todos los usuarios activos con ese rol. */
const EQUIPOS: Array<{ rol: Rol; nombres: string[] }> = [
  { rol: 'cobranza', nombres: ['cobros', 'cobranza', 'equipo de cobros', 'equipo de cobranza', 'los de cobros', 'la gente de cobros'] },
  { rol: 'contador', nombres: ['contabilidad', 'contador', 'contadora', 'contadores', 'equipo de contabilidad', 'conta'] },
];

export type MotivoDestinatario = 'sin_destinatarios' | 'demasiados_destinatarios' | 'destinatario_externo' | 'destinatario_no_encontrado' | 'destinatario_ambiguo' | 'equipo_sin_usuarios';
export type ResultadoDestinatarios =
  | { ok: true; destinatarios: UsuarioInterno[] }
  | { ok: false; motivo: MotivoDestinatario; termino: string; opciones?: string[] };

/**
 * Convierte lo que dijo el usuario («Roberto», «Andrea», «cobros») en usuarios internos.
 * Coincide cuando cada palabra del término es el comienzo de alguna palabra del nombre. Una dirección de correo
 * solo vale si es la de un usuario interno; cualquier otra es externa y se rechaza.
 */
export function resolverDestinatarios(terminos: readonly string[], directorio: readonly UsuarioInterno[]): ResultadoDestinatarios {
  const limpios = [...new Set(terminos.map(t => String(t ?? '').trim()).filter(Boolean))];
  if (limpios.length === 0) return { ok: false, motivo: 'sin_destinatarios', termino: '' };
  const out = new Map<string, UsuarioInterno>();
  for (const termino of limpios) {
    const n = normalizar(termino);
    if (n.includes('@')) {
      const u = directorio.find(d => d.email.toLowerCase() === n);
      if (!u) return { ok: false, motivo: 'destinatario_externo', termino };
      out.set(u.id, u);
      continue;
    }
    const equipo = EQUIPOS.find(e => e.nombres.includes(n));
    if (equipo) {
      const miembros = directorio.filter(d => d.rol === equipo.rol);
      if (miembros.length === 0) return { ok: false, motivo: 'equipo_sin_usuarios', termino };
      for (const m of miembros) out.set(m.id, m);
      continue;
    }
    const palabras = n.split(' ').filter(Boolean);
    if (palabras.length === 0) return { ok: false, motivo: 'destinatario_no_encontrado', termino };
    const exactos = directorio.filter(d => normalizar(d.nombre) === n);
    const candidatos = exactos.length > 0 ? exactos : directorio.filter(d => {
      const partes = normalizar(d.nombre).split(' ');
      return palabras.every(p => partes.some(x => x.startsWith(p)));
    });
    if (candidatos.length === 0) return { ok: false, motivo: 'destinatario_no_encontrado', termino };
    if (candidatos.length > 1) return { ok: false, motivo: 'destinatario_ambiguo', termino, opciones: candidatos.map(c => c.nombre).sort((a, b) => a.localeCompare(b, 'es')) };
    out.set(candidatos[0].id, candidatos[0]);
  }
  if (out.size > MAX_DESTINATARIOS) return { ok: false, motivo: 'demasiados_destinatarios', termino: '' };
  return { ok: true, destinatarios: [...out.values()] };
}

/** El enlace del contexto solo puede ser una ruta interna de la app (nunca una URL externa ni con esquema). */
export function urlInterna(url: string | null | undefined): string | null {
  const u = String(url ?? '').trim();
  if (!u || u.length > 200) return null;
  if (!/^\/[A-Za-z0-9\-._~/?=&%]*$/.test(u) || u.startsWith('//')) return null;
  return u;
}

export function limpiarContexto(c: unknown): ContextoMensaje | null {
  if (!c || typeof c !== 'object') return null;
  const texto = String((c as { texto?: unknown }).texto ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CONTEXTO);
  if (!texto) return null;
  const url = urlInterna((c as { url?: unknown }).url as string | undefined);
  return url ? { texto, url } : { texto };
}

export type ErrorTexto = { ok: false; motivo: 'asunto_vacio' | 'cuerpo_vacio' | 'asunto_largo' | 'cuerpo_largo' };
export function validarTexto(asunto: unknown, cuerpo: unknown): { ok: true; asunto: string; cuerpo: string } | ErrorTexto {
  const a = String(asunto ?? '').replace(/\s+/g, ' ').trim();
  const c = String(cuerpo ?? '').replace(/\r\n/g, '\n').trim();
  if (!a) return { ok: false, motivo: 'asunto_vacio' };
  if (!c) return { ok: false, motivo: 'cuerpo_vacio' };
  if (a.length > MAX_ASUNTO) return { ok: false, motivo: 'asunto_largo' };
  if (c.length > MAX_CUERPO) return { ok: false, motivo: 'cuerpo_largo' };
  return { ok: true, asunto: a, cuerpo: c };
}

export const MENSAJE_MOTIVO: Record<string, string> = {
  sin_sesion: 'Tu sesión expiró. Volvé a iniciar sesión.',
  sin_permiso: 'Tu usuario no tiene permiso para enviar mensajes desde Auros. Pedíselo a un admin (Admin › Usuarios).',
  sin_destinatarios: 'El mensaje no tiene destinatarios.',
  demasiados_destinatarios: `Un mensaje puede ir a ${MAX_DESTINATARIOS} personas como máximo.`,
  destinatario_externo: 'Solo se puede escribir a usuarios internos de la plataforma.',
  destinatario_no_encontrado: 'No encontré a esa persona entre los usuarios activos de la plataforma.',
  destinatario_ambiguo: 'Hay más de una persona con ese nombre.',
  equipo_sin_usuarios: 'Ese equipo no tiene usuarios activos en la plataforma.',
  asunto_vacio: 'Falta el asunto.',
  cuerpo_vacio: 'Falta el texto del mensaje.',
  asunto_largo: `El asunto no puede pasar de ${MAX_ASUNTO} caracteres.`,
  cuerpo_largo: `El texto no puede pasar de ${MAX_CUERPO} caracteres.`,
  limite_diario: `Llegaste al límite de ${LIMITE_MENSAJES_DIA} mensajes por día. Mañana podés enviar más.`,
  sin_tabla: 'Los mensajes todavía no están habilitados en esta base (falta aplicar la migración 048).',
  error: 'No se pudo enviar el mensaje.',
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Nombre para el «De:» del correo: sin comillas, signos ni saltos de línea. */
export const nombreParaRemitente = (nombre: string): string => nombre.replace(/[\r\n"<>,;:\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

/** El correo que recibe el destinatario. `urlBase` es la dirección pública de la plataforma de esta empresa. */
export function armarCorreo(a: { remitenteNombre: string; asunto: string; cuerpo: string; contexto: ContextoMensaje | null; urlBase: string; nombreApp: string }): { asunto: string; html: string; texto: string } {
  const base = a.urlBase.replace(/\/+$/, '');
  const enlace = a.contexto?.url && base ? `${base}${a.contexto.url}` : null;
  const bandeja = base ? `${base}/mensajes` : null;
  const texto = [
    `${a.remitenteNombre} te escribe desde ${a.nombreApp}:`, '', a.cuerpo,
    ...(a.contexto ? ['', `Sobre: ${a.contexto.texto}${enlace ? `\n${enlace}` : ''}`] : []),
    '', `Respondé este correo y tu respuesta le llega a ${a.remitenteNombre}.`,
    ...(bandeja ? [`También lo tenés en la plataforma: ${bandeja}`] : []),
  ].join('\n');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#222;max-width:560px">
<p style="color:#666;font-size:13px;margin:0 0 12px">${esc(a.remitenteNombre)} te escribe desde ${esc(a.nombreApp)}:</p>
<p style="white-space:pre-wrap;margin:0 0 16px">${esc(a.cuerpo)}</p>
${a.contexto ? `<p style="border-left:3px solid #c9b98a;padding:6px 12px;margin:0 0 16px;background:#faf6ea;font-size:14px">${esc(a.contexto.texto)}${enlace ? `<br><a href="${esc(enlace)}">Abrir en la plataforma</a>` : ''}</p>` : ''}
<p style="color:#666;font-size:13px;margin:0">Respondé este correo y tu respuesta le llega a ${esc(a.remitenteNombre)}.${bandeja ? ` También lo tenés en <a href="${esc(bandeja)}">la plataforma</a>.` : ''}</p>
</div>`;
  return { asunto: a.asunto, html, texto };
}
