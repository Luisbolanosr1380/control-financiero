/**
 * «WRAPPED» ANUAL (050) · enlaces para compartir — PURO (sin IO).
 *
 * Un enlace por persona: cada uno lleva su destinatario (nombre o correo), para saber quién lo abrió y poder cortar
 * o renovar uno solo. Estados: vigente, vencido (se puede renovar: el enlace sigue siendo el mismo) y revocado
 * (definitivo). Un enlace vencido o revocado no muestra ningún dato.
 */

export interface EnlaceWrapped {
  id: string; anio: number; destinatario: string; mostrarClientes: boolean;
  creadoPor: string; creadoEn: string; venceEn: string; renovadoEn: string | null; revocadoEn: string | null;
  /** aperturas registradas y la última */ aperturas: number; ultimaApertura: string | null;
  /** 051: se guardó cifrado y se puede volver a copiar desde Admin */ recuperable: boolean;
}
export type EstadoEnlace = 'vigente' | 'vencido' | 'revocado';

export const DIAS_RENOVAR = [7, 30, 90] as const;
export const DIAS_POR_DEFECTO = 30;
export const DIAS_AVISO_VENCE = 3;
export const MAX_DIAS = 365;
const DIA_MS = 86_400_000;

/** Días de vigencia pedidos → entero entre 1 y 365 (30 si no viene nada válido). */
export function diasValidos(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_DIAS) : DIAS_POR_DEFECTO;
}

export function estadoEnlace(l: Pick<EnlaceWrapped, 'venceEn' | 'revocadoEn'>, ahora: number = Date.now()): EstadoEnlace {
  if (l.revocadoEn) return 'revocado';
  return Date.parse(l.venceEn) <= ahora ? 'vencido' : 'vigente';
}

/** Vigente y vence dentro de los próximos `dias` días (3 por defecto): sale en el aviso de Admin. */
export function porVencer(l: Pick<EnlaceWrapped, 'venceEn' | 'revocadoEn'>, ahora: number = Date.now(), dias: number = DIAS_AVISO_VENCE): boolean {
  return estadoEnlace(l, ahora) === 'vigente' && Date.parse(l.venceEn) - ahora <= dias * DIA_MS;
}

/** «Renovar»: el vencimiento pasa a hoy + `dias`; nunca acorta uno que ya vencía más tarde. */
export function vencimientoRenovado(venceEn: string, dias: number, ahora: number = Date.now()): string {
  return new Date(Math.max(Date.parse(venceEn) || 0, ahora + diasValidos(dias) * DIA_MS)).toISOString();
}

/** «vence hoy», «vence mañana», «vence en 3 días», «venció hace 2 días». */
export function textoVence(venceEn: string, ahora: number = Date.now()): string {
  const d = Math.ceil((Date.parse(venceEn) - ahora) / DIA_MS);
  if (d > 1) return `vence en ${d} días`;
  if (d === 1) return Date.parse(venceEn) - ahora <= DIA_MS / 2 ? 'vence hoy' : 'vence mañana';
  if (d === 0 && Date.parse(venceEn) > ahora) return 'vence hoy';
  const hace = Math.floor((ahora - Date.parse(venceEn)) / DIA_MS);
  return hace <= 0 ? 'venció hoy' : hace === 1 ? 'venció hace 1 día' : `venció hace ${hace} días`;
}

const CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export interface DestinatarioWrapped { /** nombre o correo, como se va a ver en la lista */ etiqueta: string; /** correo, si se le puede enviar */ correo: string | null }

/**
 * Destinatarios escritos a mano, uno por línea (o separados por coma / punto y coma): «Mónica», «monica@empresa.com»
 * o «Mónica <monica@empresa.com>». Sin repetidos; máximo 30 por tanda.
 */
export function leerDestinatarios(texto: string): DestinatarioWrapped[] {
  const out: DestinatarioWrapped[] = [], vistos = new Set<string>();
  for (const bruto of String(texto ?? '').split(/[\n,;]+/)) {
    const t = bruto.trim().slice(0, 120); if (!t) continue;
    const m = t.match(/^(.*?)<\s*([^<>\s]+)\s*>$/);
    const correo = m ? m[2].toLowerCase() : CORREO.test(t) ? t.toLowerCase() : null;
    const nombre = m ? m[1].trim() : '';
    const etiqueta = correo && CORREO.test(correo) ? (nombre ? `${nombre} <${correo}>` : correo) : t;
    const d: DestinatarioWrapped = { etiqueta, correo: correo && CORREO.test(correo) ? correo : null };
    const k = (d.correo ?? d.etiqueta).toLowerCase();
    if (vistos.has(k)) continue; vistos.add(k); out.push(d);
    if (out.length >= 30) break;
  }
  return out;
}

// ── Correo y vista previa ────────────────────────────────────────────────────────────────────────
export const tituloWrapped = (anio: number): string => `Nuestro Wrapped ${anio}`;

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const fechaGt = (iso: string) => new Date(iso).toLocaleDateString('es-GT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Guatemala' });

/** Correo con el enlace personal. Sin cifras: los números se ven al abrir. */
export function correoWrapped(p: { anio: number; empresa: string; link: string; venceEn: string; mensaje: string; remitente: string }): { asunto: string; html: string; texto: string } {
  const asunto = `${tituloWrapped(p.anio)} · ${p.empresa}`;
  const mensaje = p.mensaje.trim().slice(0, 600);
  const html = `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#0f3d33;font-family:Arial,Helvetica,sans-serif;color:#fff8ea">
<div style="max-width:520px;margin:0 auto;padding:28px 26px">
<div style="font-size:13px;font-weight:bold;opacity:.85;margin-bottom:10px">${esc(p.empresa)}</div>
<div style="font-size:34px;line-height:1.05;font-weight:bold;margin-bottom:16px">${esc(tituloWrapped(p.anio))}</div>
${mensaje ? `<p style="margin:0 0 18px;font-size:16px;white-space:pre-line">${esc(mensaje)}</p>` : '<p style="margin:0 0 18px;font-size:16px">El año contado en números. Miralo con sonido.</p>'}
<p style="margin:0 0 20px"><a href="${esc(p.link)}" style="display:inline-block;background:#e8b923;color:#1d1a10;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:999px;font-size:16px">Ver el Wrapped</a></p>
<p style="margin:0 0 6px;font-size:13px;opacity:.85">El enlace es personal y vence el ${esc(fechaGt(p.venceEn))}.</p>
<p style="margin:0;font-size:12px;opacity:.7">Si el botón no abre, copiá esta dirección: ${esc(p.link)}</p>
<p style="margin:22px 0 0;font-size:12px;opacity:.7">${esc(p.remitente)} · ${esc(p.empresa)}</p>
</div></body></html>`;
  const texto = `${tituloWrapped(p.anio)} · ${p.empresa}\n\n${mensaje ? mensaje + '\n\n' : ''}Ver el Wrapped: ${p.link}\n\nEl enlace es personal y vence el ${fechaGt(p.venceEn)}.\n\n${p.remitente} · ${p.empresa}`;
  return { asunto, html, texto };
}

export const MENSAJE_VENCIDO = 'Este enlace venció. Pedile uno nuevo a quien te lo envió.';
export const MENSAJE_NO_DISPONIBLE = 'Este enlace ya no está disponible.';
