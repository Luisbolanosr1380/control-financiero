/**
 * META Y ESCENARIOS (038) · Calendario de días hábiles de Guatemala — PURO (sin IO).
 *
 * Día hábil = lunes a viernes que no es feriado oficial. 24 y 31 de diciembre valen medio día (asueto desde el mediodía).
 * Semana Santa (jueves y viernes) se calcula con la fecha de Pascua. Todas las fechas son 'YYYY-MM-DD' ya en zona
 * Guatemala: acá no hay zonas horarias, solo aritmética de calendario en UTC.
 *
 * Con este calendario calzan las referencias que midió el CFO el 30-nov-2026: septiembre y octubre de 2026 tienen
 * 21 días hábiles (15-sep y 20-oct caen en martes), no 22.
 */

const MS_DIA = 86_400_000;
const FERIADOS_FIJOS: Readonly<Record<string, number>> = {
  '01-01': 0, '05-01': 0, '06-30': 0, '09-15': 0, '10-20': 0, '11-01': 0, '12-24': 0.5, '12-25': 0, '12-31': 0.5,
};

const aMs = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const aIso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const sumarDias = (iso: string, n: number): string => aIso(aMs(iso) + n * MS_DIA);
export const diasEntre = (desde: string, hasta: string): number => Math.round((aMs(hasta) - aMs(desde)) / MS_DIA);

/** Domingo de Pascua (algoritmo gregoriano anónimo). */
export function pascua(anio: number): string {
  const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

const santos = new Map<number, Set<string>>();
function semanaSanta(anio: number): Set<string> {
  let s = santos.get(anio);
  if (!s) { const p = pascua(anio); s = new Set([sumarDias(p, -3), sumarDias(p, -2)]); santos.set(anio, s); }
  return s;
}

/** Cuánto vale el día como día hábil: 0 (fin de semana o feriado), 0.5 (24 y 31 de diciembre) o 1. */
export function pesoHabil(iso: string): number {
  const dia = new Date(aMs(iso)).getUTCDay();
  if (dia === 0 || dia === 6) return 0;
  const fijo = FERIADOS_FIJOS[iso.slice(5, 10)];
  if (fijo !== undefined) return fijo;
  return semanaSanta(Number(iso.slice(0, 4))).has(iso.slice(0, 10)) ? 0 : 1;
}

export const esHabil = (iso: string): boolean => pesoHabil(iso) > 0;

/** Días hábiles entre dos fechas, ambas incluidas (0 si el rango está vacío). */
export function diasHabiles(desde: string, hasta: string): number {
  let n = 0;
  for (let t = aMs(desde), fin = aMs(hasta); t <= fin; t += MS_DIA) n += pesoHabil(aIso(t));
  return n;
}

/** Los días hábiles del rango (ambos extremos incluidos), en orden. */
export function listaHabiles(desde: string, hasta: string): string[] {
  const out: string[] = [];
  for (let t = aMs(desde), fin = aMs(hasta); t <= fin; t += MS_DIA) { const d = aIso(t); if (esHabil(d)) out.push(d); }
  return out;
}

/** El día hábil al que se atribuye una fecha: ella misma si es hábil; si no, el hábil anterior (el trabajo del sábado cuenta en el viernes). */
export function habilDe(iso: string): string {
  let d = iso.slice(0, 10);
  for (let i = 0; i < 10 && !esHabil(d); i++) d = sumarDias(d, -1);
  return d;
}

// ── Meses ('YYYY-MM') ──────────────────────────────────────────────────────────────────────────
const MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const mesValido = (v: unknown): v is string => typeof v === 'string' && MES_RE.test(v);
export const primerDia = (mes: string): string => `${mes}-01`;
export function ultimoDia(mes: string): string {
  const [y, m] = mes.split('-').map(Number);
  return `${mes}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}
export function sumarMeses(mes: string, n: number): string {
  const [y, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
export const mesDe = (iso: string | null | undefined): string => (iso ?? '').slice(0, 7);

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** «dic-2026». */
export const etiquetaMes = (mes: string): string => `${MESES_CORTOS[Number(mes.slice(5, 7)) - 1]}-${mes.slice(0, 4)}`;
/** «diciembre de 2026». */
export const etiquetaMesLarga = (mes: string): string => `${MESES_LARGOS[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;
/** «13-oct» (con año si no es el de `anioRef`). */
export function etiquetaDia(iso: string, anioRef?: string): string {
  const base = `${Number(iso.slice(8, 10))}-${MESES_CORTOS[Number(iso.slice(5, 7)) - 1]}`;
  return anioRef && iso.slice(0, 4) !== anioRef.slice(0, 4) ? `${base}-${iso.slice(0, 4)}` : base;
}
