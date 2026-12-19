/**
 * AUROS — comparación de periodos. PURO (sin IO).
 *
 * Dado un periodo ya resuelto, arma contra qué se compara. Tres criterios:
 *
 *  · periodo_anterior: el periodo igual inmediatamente anterior, cortado a la MISMA altura si el periodo sigue en
 *    curso (lunes a hoy contra lunes al mismo día de la semana pasada; del 1 a hoy contra del 1 al mismo día del mes
 *    anterior; el año a la fecha contra el año pasado a la misma fecha). Nunca un periodo a medias contra uno completo.
 *  · mismo_periodo_mes_pasado: los periodos de días o semanas se corren 4 semanas (28 días) para caer en los mismos
 *    días de la semana (un sábado contra un martes no dice nada); los de meses, un mes calendario.
 *  · promedio_ultimas_4_semanas: el promedio de la misma ventana en las 4 semanas anteriores (corrida 7, 14, 21 y 28
 *    días). Solo para periodos de hasta 7 días.
 *
 * La serie semanal son las últimas 8 semanas de lunes a domingo; la última es la que está en curso.
 */
import type { PeriodoMetadata, PeriodoNombre } from '@/lib/db/periodos';
import { lunesDe, sumarDiasIso, textoRango } from '@/lib/db/periodos';
import { rangoAnterior } from '@/lib/facturacion/reporte';

export const CONTRAS = ['periodo_anterior', 'mismo_periodo_mes_pasado', 'promedio_ultimas_4_semanas'] as const;
export type Contra = typeof CONTRAS[number];

export interface Ventana { desde: string; hasta: string }
export interface VentanaSemana extends Ventana { en_curso: boolean }

const pad2 = (n: number) => String(n).padStart(2, '0');
const ultimoDia = (y: number, m1: number) => new Date(y, m1, 0).getDate();
const diasDe = (v: Ventana): number => Math.round((Date.UTC(+v.hasta.slice(0, 4), +v.hasta.slice(5, 7) - 1, +v.hasta.slice(8)) - Date.UTC(+v.desde.slice(0, 4), +v.desde.slice(5, 7) - 1, +v.desde.slice(8))) / 86_400_000) + 1;

/** 'YYYY-MM-DD' ± n meses; el día se acota al último del mes de destino (31-mar → 28-feb). `finDeMes`: cae en el último día del mes de destino. */
export function sumarMesesIso(isoDia: string, n: number, finDeMes = false): string {
  const [y, m, d] = isoDia.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  return `${ny}-${pad2(nm)}-${pad2(finDeMes ? ultimoDia(ny, nm) : Math.min(d, ultimoDia(ny, nm)))}`;
}
const esFinDeMes = (isoDia: string) => Number(isoDia.slice(8)) === ultimoDia(Number(isoDia.slice(0, 4)), Number(isoDia.slice(5, 7)));
const correrDias = (v: Ventana, n: number): Ventana => ({ desde: sumarDiasIso(v.desde, n), hasta: sumarDiasIso(v.hasta, n) });
const correrMeses = (v: Ventana, n: number): Ventana => ({ desde: sumarMesesIso(v.desde, n), hasta: sumarMesesIso(v.hasta, n, v.desde.slice(8) === '01' && esFinDeMes(v.hasta)) });

/** Periodos que se miden en días o semanas (no en meses). */
const DE_DIAS: readonly PeriodoNombre[] = ['hoy', 'ayer', 'semana_actual', 'semana_pasada', 'ultimos_7_dias'];

/** Lo que de verdad se puede medir del periodo: desde su inicio hasta su corte (hoy, si sigue en curso). */
export const ventanaMedida = (m: Pick<PeriodoMetadata, 'fecha_desde' | 'fecha_corte'>): Ventana => ({ desde: m.fecha_desde, hasta: m.fecha_corte });

export type Referencia =
  | { ok: true; ventanas: Ventana[]; criterio: string }
  | { ok: false; error: string };

/** Contra qué se compara `v` (la ventana medida del periodo). Con promedio devuelve 4 ventanas; con los otros, una. */
export function referenciaDe(periodo: PeriodoNombre, v: Ventana, contra: Contra): Referencia {
  if (contra === 'promedio_ultimas_4_semanas') {
    if (diasDe(v) > 7) return { ok: false, error: 'promedio_ultimas_4_semanas solo aplica a periodos de hasta 7 días (hoy, ayer, semana_actual, semana_pasada, ultimos_7_dias o un rango corto). Para periodos más largos usar periodo_anterior.' };
    return { ok: true, ventanas: [1, 2, 3, 4].map(k => correrDias(v, -7 * k)), criterio: 'promedio de la misma ventana (mismos días de la semana) en las 4 semanas anteriores' };
  }
  if (contra === 'mismo_periodo_mes_pasado') {
    return DE_DIAS.includes(periodo) || (periodo === 'rango' && diasDe(v) <= 7)
      ? { ok: true, ventanas: [correrDias(v, -28)], criterio: 'la misma ventana 4 semanas antes (mismos días de la semana)' }
      : { ok: true, ventanas: [correrMeses(v, -1)], criterio: 'las mismas fechas un mes calendario antes' };
  }
  // periodo_anterior
  if (periodo === 'semana_actual') return { ok: true, ventanas: [correrDias(v, -7)], criterio: 'la semana pasada a la misma altura (del lunes al mismo día de la semana)' };
  if (periodo === 'mes_actual') return { ok: true, ventanas: [correrMeses(v, -1)], criterio: 'el mes anterior a la misma altura (del 1 al mismo día)' };
  if (periodo === 'ytd') return { ok: true, ventanas: [correrMeses(v, -12)], criterio: 'el año pasado a la misma fecha' };
  return { ok: true, ventanas: [rangoAnterior(v.desde, v.hasta)], criterio: 'el periodo igual inmediatamente anterior' };
}

/** Las últimas `n` semanas de lunes a domingo, de la más vieja a la actual (la actual va de lunes a hoy y sale `en_curso`). */
export function semanasRecientes(hoy: string, n = 8): VentanaSemana[] {
  const lunes = lunesDe(hoy);
  return Array.from({ length: n }, (_, i) => {
    const desde = sumarDiasIso(lunes, -7 * (n - 1 - i));
    const actual = i === n - 1;
    return { desde, hasta: actual ? hoy : sumarDiasIso(desde, 6), en_curso: actual };
  });
}

export interface Diferencia { diferencia_Q: number; diferencia_pct: number | null; direccion: 'sube' | 'baja' | 'igual' }
const r2 = (x: number) => Math.round(x * 100) / 100;

/** valor − referencia, en Q y en % (null si la referencia es 0: no hay porcentaje que dar). */
export function diferencia(valor: number, referencia: number): Diferencia {
  const d = r2(valor - referencia);
  return { diferencia_Q: d, diferencia_pct: referencia > 0 ? Number(((d / referencia) * 100).toFixed(1)) : null, direccion: d > 0 ? 'sube' : d < 0 ? 'baja' : 'igual' };
}

export const promedio = (xs: readonly number[]): number => (xs.length ? r2(xs.reduce((s, x) => s + x, 0) / xs.length) : 0);
export const textoVentana = (v: Ventana): string => textoRango(v.desde, v.hasta);
export const claveVentana = (v: Ventana): string => `${v.desde}|${v.hasta}`;
