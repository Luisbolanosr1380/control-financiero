/**
 * MÓVIL — qué ve cada rol en la app del teléfono. PURO (sin IO): lo usan
 * el layout de /m, la redirección de / y el validador.
 *
 * Único punto para ajustar el mapa:
 *  · gerentes / dueños / socios (admin, lectura) → arrancan en Auros.
 *  · operadores (contador, auxiliar)            → arrancan en captura.
 * Cada sección además exige su permiso real: Auros = PERMISSIONS.aurosChat
 * (auxiliar no tiene), captura = poder registrar al menos un documento,
 * resumen = ver finanzas (PERMISSIONS.verAnaliticaAvanzada: admin, contador,
 * lectura). Dentro del resumen, el flujo exige 'flujo' (admin, contador).
 *
 * En el teléfono se consulta y se captura; en la computadora se opera.
 */
import { puede, type Accion, type Rol } from '../auth/roles';
import { PERMISSIONS } from '../auth/permissions';

export type SeccionMovil = 'auros' | 'captura' | 'resumen';
export type VistaResumen = 'hoy' | 'flujo' | 'cobrar';
export type TipoCaptura = 'gasto' | 'factura' | 'cobro';

export const HOME_POR_ROL: Record<Rol, SeccionMovil> = {
  admin: 'auros',
  lectura: 'auros',
  contador: 'captura',
  auxiliar: 'captura',
  cobranza: 'resumen',
};

export const ACCION_CAPTURA: Record<TipoCaptura, Accion> = {
  gasto: 'registrar_gasto',
  factura: 'emitir_factura',
  cobro: 'registrar_cobro',
};

export function tiposCaptura(rol: Rol | null | undefined): TipoCaptura[] {
  if (!rol) return [];
  return (Object.keys(ACCION_CAPTURA) as TipoCaptura[]).filter(t => puede(rol, ACCION_CAPTURA[t]));
}

export function seccionesMovil(rol: Rol | null | undefined): SeccionMovil[] {
  if (!rol) return [];
  const out: SeccionMovil[] = [];
  if (PERMISSIONS[rol].aurosChat) out.push('auros');
  if (tiposCaptura(rol).length > 0) out.push('captura');
  if (PERMISSIONS[rol].verAnaliticaAvanzada) out.push('resumen');
  return out;
}

/** Vistas del Resumen que ve el rol (vacío = sin Resumen). */
export function vistasResumen(rol: Rol | null | undefined): VistaResumen[] {
  if (!rol || !PERMISSIONS[rol].verAnaliticaAvanzada) return [];
  return puede(rol, 'flujo') ? ['hoy', 'flujo', 'cobrar'] : ['hoy', 'cobrar'];
}

/** Home del rol; si el rol no tiene esa sección, la primera que sí tenga. */
export function homeMovil(rol: Rol | null | undefined): SeccionMovil | null {
  const secciones = seccionesMovil(rol);
  if (!rol || secciones.length === 0) return null;
  return secciones.includes(HOME_POR_ROL[rol]) ? HOME_POR_ROL[rol] : secciones[0];
}

/** User-agent de teléfono (para mandar / → /m). Tablets quedan en escritorio. */
export function esTelefono(userAgent: string | null | undefined): boolean {
  const ua = userAgent ?? '';
  return /iPhone|iPod|Android.+Mobile|Windows Phone|Mobile Safari(?!.*iPad)/i.test(ua) && !/iPad|Tablet/i.test(ua);
}

/* ───────────── AUROS MÓVIL PARA GERENCIA (048) ───────────── */

/** Con qué arranca la app del teléfono, por usuario (Admin › Usuarios). 'menu' = el inicio de su rol, como siempre. */
export const INICIOS_MOVIL = ['auros', 'resumen', 'menu'] as const;
export type InicioMovil = (typeof INICIOS_MOVIL)[number];
export const INICIO_MOVIL_LABEL: Record<InicioMovil, string> = {
  auros: 'Directo al chat con Auros',
  resumen: 'Resumen del día',
  menu: 'El inicio de su rol',
};

/** A dónde manda /m después del login. La preferencia solo vale si el rol tiene esa sección; si no, el inicio del rol. */
export function inicioMovilDe(rol: Rol | null | undefined, preferencia: InicioMovil | null | undefined): SeccionMovil | null {
  const secciones = seccionesMovil(rol);
  if (preferencia === 'auros' && secciones.includes('auros')) return 'auros';
  if (preferencia === 'resumen' && secciones.includes('resumen')) return 'resumen';
  return homeMovil(rol);
}

/** Chat a pantalla completa (sin la barra de secciones): solo para quien eligió arrancar en Auros. */
export const chatPantallaCompleta = (rol: Rol | null | undefined, preferencia: InicioMovil | null | undefined): boolean =>
  preferencia === 'auros' && seccionesMovil(rol).includes('auros');

/** Días sin abrir la app del teléfono después de los cuales se vuelve a pedir el login. Único lugar donde se cambia. */
export const DIAS_SIN_USO_MOVIL = 14;
export const COOKIE_USO_MOVIL = 'cf_m_uso';
/** true si la última vez que se usó la app del teléfono fue hace más de DIAS_SIN_USO_MOVIL. Sin marca previa: no. */
export function sesionMovilVencida(ultimoUsoMs: number | null | undefined, ahoraMs: number, dias = DIAS_SIN_USO_MOVIL): boolean {
  if (!ultimoUsoMs || !Number.isFinite(ultimoUsoMs) || ultimoUsoMs <= 0) return false;
  return ahoraMs - ultimoUsoMs > dias * 86_400_000;
}

/** Preguntas tocables al abrir Auros. Las cuatro primeras son las del brief de gerencia; las demás comparan o miran
 *  lo que viene, para no caer en el "cero de inicio de mes". */
export const SUGERENCIAS_MOVIL = [
  '¿Cómo vamos hoy?',
  '¿Cuánto tengo por cobrar?',
  '¿Cuánto facturamos esta semana contra la pasada?',
  '¿Qué está atrasado de facturar?',
  '¿Quién facturó más este mes? (vs el mes pasado)',
  '¿Qué pagos vienen esta semana?',
] as const;
