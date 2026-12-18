/**
 * FACTURACIÓN AGENDA · ANTIGÜEDAD de lo que falta facturar (046) — PURO (sin IO).
 *
 * «Lo que lleva meses sin facturarse»: cada prueba que ya se puede cobrar y todavía no tiene factura se mide por
 * los días que pasaron desde su fecha de resultado (si no la tiene, desde el ingreso del expediente), contra hoy
 * en Guatemala. Los cortes viven ACÁ y en ningún otro lado (la RPC de grupos solo agrega por día, no conoce cortes).
 *
 *  · más de 60 días  → rojo  («+60 días»)
 *  · de 30 a 60 días → ámbar («30–60 días»)
 *  · menos de 30     → como siempre, en «Listos»
 *
 * Cuenta por prueba, con la regla de cola de siempre; una prueba reservada en un detalle vigente TAMBIÉN cuenta
 * (el detalle no está facturado). Las pruebas sin tarifa cuentan en cantidad y no en monto.
 */
import { round2 } from '@/lib/tarifario/canon';
import { conPrecioEfectivo, pruebaEnCola, type ExpedienteCola } from './mapeo';
import { diaGuatemala } from './fecha-resultado';
import { montoEfectivo, type ExpedienteLocal, type PruebaLocal } from './tipos';

/** Los dos cortes, en días. ÚNICO lugar donde se cambian. */
export const DIAS_ATRASO = { ambar: 30, rojo: 60 } as const;

export type TramoAntiguedad = 'reciente' | 'de30a60' | 'mas60';
export const ETIQUETA_TRAMO: Record<TramoAntiguedad, string> = { reciente: `menos de ${DIAS_ATRASO.ambar} días`, de30a60: `${DIAS_ATRASO.ambar}–${DIAS_ATRASO.rojo} días`, mas60: `+${DIAS_ATRASO.rojo} días` };
export const COLOR_TRAMO: Record<TramoAntiguedad, string | undefined> = { reciente: undefined, de30a60: 'var(--amber)', mas60: 'var(--wine)' };

/** Días calendario entre dos fechas 'YYYY-MM-DD' (hoy − desde). null si alguna no es una fecha. */
export function diasEntre(desde: string | null | undefined, hoy: string): number | null {
  const a = Date.parse(`${(desde ?? '').slice(0, 10)}T00:00:00Z`), b = Date.parse(`${hoy.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : null;
}

/** 29 → reciente · 30 y 60 → 30–60 · 61 → +60. Sin fecha (null) → reciente: nunca se inventa un atraso. */
export function tramoDe(dias: number | null): TramoAntiguedad {
  if (dias === null) return 'reciente';
  return dias > DIAS_ATRASO.rojo ? 'mas60' : dias >= DIAS_ATRASO.ambar ? 'de30a60' : 'reciente';
}

export const textoHace = (dias: number | null): string => dias === null ? '' : dias <= 0 ? 'hoy' : dias === 1 ? 'hace 1 día' : `hace ${dias} días`;

/** Fecha con la que se mide la prueba ('YYYY-MM-DD' en Guatemala): la de resultado; si falta, el ingreso del expediente. '' si no hay ninguna. */
export function fechaAntiguedad(p: Pick<PruebaLocal, 'fechaResultado'>, e: Pick<ExpedienteLocal, 'fechaIngreso'>): string {
  return diaGuatemala(p.fechaResultado) || (e.fechaIngreso ?? '').slice(0, 10);
}

/** Lo que se le pide a una prueba: lo de la regla de cola, lo del precio efectivo (037) y su fecha de resultado. */
type PruebaAnt = Parameters<typeof pruebaEnCola>[0] & Parameters<typeof conPrecioEfectivo>[0] & Pick<PruebaLocal, 'fechaResultado'>;

/** La prueba está lista y sin facturar: en cola o reservada en un detalle (misma regla de cola, sin mirar el detalle), con precio o en «Falta tarifa». */
export function cuentaAntiguedad(p: PruebaAnt, e: Omit<ExpedienteCola, 'pruebas'>): boolean {
  return pruebaEnCola({ ...p, detalleId: null }, e) && (conPrecioEfectivo(p) || p.estadoTarifa === 'sin_tarifa');
}

/** Antigüedad de UNA prueba para pintarla en el detalle del cliente. null si no cuenta (facturada, pendiente, no se cobra…). */
export function antiguedadDePrueba(p: PruebaAnt, e: Omit<ExpedienteCola, 'pruebas'> & Pick<ExpedienteLocal, 'fechaIngreso'>, hoy: string): { fecha: string; dias: number | null; tramo: TramoAntiguedad; porIngreso: boolean } | null {
  if (!cuentaAntiguedad(p, e)) return null;
  const fecha = fechaAntiguedad(p, e), dias = diasEntre(fecha, hoy);
  return { fecha, dias, tramo: tramoDe(dias), porIngreso: !diaGuatemala(p.fechaResultado) && !!fecha };
}

/** Lo que agrega la base (o la app, sin la RPC) por cliente y día: pruebas CON tarifa, su monto sin IVA y pruebas sin tarifa. `dia` '' = sin fecha. */
export interface DiaAntiguedad { dia: string; pruebas: number; monto: number; sinTarifa: number }
export interface CeldaAntiguedad { /** pruebas con tarifa */ pruebas: number; /** sin IVA, solo de las que tienen tarifa */ monto: number; sinTarifa: number }
const celda = (): CeldaAntiguedad => ({ pruebas: 0, monto: 0, sinTarifa: 0 });
const sumar = (c: CeldaAntiguedad, d: Pick<DiaAntiguedad, 'pruebas' | 'monto' | 'sinTarifa'>) => { c.pruebas += d.pruebas; c.monto = round2(c.monto + d.monto); c.sinTarifa += d.sinTarifa; };
export const totalCelda = (c: CeldaAntiguedad): number => c.pruebas + c.sinTarifa;

/** Agrega por día las pruebas listas y sin facturar de unos expedientes (camino sin la RPC y detalle del cliente). */
export function antiguedadDeExpedientes(exps: readonly ExpedienteLocal[]): DiaAntiguedad[] {
  const porDia = new Map<string, DiaAntiguedad>();
  for (const e of exps) for (const p of e.pruebas) {
    if (!cuentaAntiguedad(p, e)) continue;
    const dia = fechaAntiguedad(p, e);
    const d = porDia.get(dia) ?? { dia, pruebas: 0, monto: 0, sinTarifa: 0 };
    if (conPrecioEfectivo(p)) { d.pruebas++; d.monto = round2(d.monto + (montoEfectivo(p) ?? 0)); } else d.sinTarifa++;
    porDia.set(dia, d);
  }
  return [...porDia.values()].sort((a, b) => a.dia.localeCompare(b.dia));
}

export interface ResumenAntiguedad {
  mas60: CeldaAntiguedad; de30a60: CeldaAntiguedad; reciente: CeldaAntiguedad;
  /** Fecha más vieja de lo listo ('YYYY-MM-DD') y sus días. null = nada listo o sin fechas. */
  masVieja: string | null; diasMasVieja: number | null;
  /** Lo atrasado (30 días o más): pruebas (con y sin tarifa) y monto sin IVA. */
  atrasadas: number; montoAtrasado: number;
  /** Por mes calendario de la fecha ('YYYY-MM'; '' = sin fecha). */
  porMes: Record<string, CeldaAntiguedad>;
}

export function resumirAntiguedad(dias: readonly DiaAntiguedad[] | undefined, hoy: string): ResumenAntiguedad {
  const r: ResumenAntiguedad = { mas60: celda(), de30a60: celda(), reciente: celda(), masVieja: null, diasMasVieja: null, atrasadas: 0, montoAtrasado: 0, porMes: {} };
  for (const d of dias ?? []) {
    if (d.pruebas + d.sinTarifa <= 0) continue;
    const n = d.dia ? diasEntre(d.dia, hoy) : null;
    sumar(r[tramoDe(n)], d);
    sumar(r.porMes[d.dia.slice(0, 7)] ??= celda(), d);
    if (d.dia && n !== null && (!r.masVieja || d.dia < r.masVieja)) { r.masVieja = d.dia; r.diasMasVieja = n; }
  }
  r.atrasadas = totalCelda(r.mas60) + totalCelda(r.de30a60);
  r.montoAtrasado = round2(r.mas60.monto + r.de30a60.monto);
  return r;
}

const q0 = (n: number): string => `Q${Math.round(n).toLocaleString('en-US')}`;
/** «3 · Q1,200 (+1 sin tarifa)»: pruebas con tarifa · su monto sin IVA (+ las que no tienen tarifa, que no suman monto). '' si no hay nada. */
export function textoCelda(c: CeldaAntiguedad): string {
  if (!totalCelda(c)) return '';
  const sin = c.sinTarifa ? `${c.sinTarifa} sin tarifa` : '';
  return c.pruebas ? `${c.pruebas} · ${q0(c.monto)}${sin ? ` (+${sin})` : ''}` : sin;
}

interface GrupoAnt { nombre: string; nit: string | null; antiguedad?: readonly DiaAntiguedad[] }

export const esAtrasado = (g: GrupoAnt, hoy: string): boolean => resumirAntiguedad(g.antiguedad, hoy).atrasadas > 0;

/** Orden por defecto: primero los clientes con algo de «+60 días», del más viejo al más nuevo; los demás conservan el orden que traían. */
export function ordenarPorAtraso<T extends GrupoAnt>(grupos: readonly T[], hoy: string): T[] {
  const con = grupos.map((g, i) => ({ g, i, r: resumirAntiguedad(g.antiguedad, hoy) }));
  const viejo = (x: (typeof con)[number]) => totalCelda(x.r.mas60) > 0;
  return con.sort((a, b) => (viejo(a) ? 0 : 1) - (viejo(b) ? 0 : 1) || (viejo(a) && viejo(b) ? (a.r.masVieja ?? '').localeCompare(b.r.masVieja ?? '') : 0) || a.i - b.i).map(x => x.g);
}

/** KPI «Atrasados (+30 días)»: clientes con algo de 30 días o más, sus pruebas y el monto sin IVA. */
export function kpiAtrasados(grupos: readonly GrupoAnt[], hoy: string): { clientes: number; pruebas: number; monto: number; mas60: number } {
  const k = { clientes: 0, pruebas: 0, monto: 0, mas60: 0 };
  for (const g of grupos) { const r = resumirAntiguedad(g.antiguedad, hoy); if (!r.atrasadas) continue; k.clientes++; k.pruebas += r.atrasadas; k.monto = round2(k.monto + r.montoAtrasado); k.mas60 += totalCelda(r.mas60); }
  return k;
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** '2026-09' → 'sep-2026' ('' → 'sin fecha'). */
export const etiquetaMesCorta = (mes: string): string => /^\d{4}-\d{2}$/.test(mes) ? `${MESES[Number(mes.slice(5)) - 1]}-${mes.slice(0, 4)}` : 'sin fecha';

const csvCampo = (v: string | number): string => { const s = String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/**
 * CSV «Exportar atrasados» (gestión de cobro): una fila por cliente con algo de 30 días o más. Por cada mes calendario
 * de la fecha de resultado, del más viejo al más nuevo, dos columnas: pruebas (con y sin tarifa) y monto sin IVA
 * (solo lo que tiene tarifa). Los meses son los de todo lo que esos clientes tienen sin facturar.
 */
export function csvAtrasados(grupos: readonly GrupoAnt[], hoy: string): { csv: string; clientes: number; meses: string[] } {
  const filas = ordenarPorAtraso(grupos, hoy).map(g => ({ g, r: resumirAntiguedad(g.antiguedad, hoy) })).filter(x => x.r.atrasadas > 0)
    .sort((a, b) => (a.r.masVieja ?? '9999').localeCompare(b.r.masVieja ?? '9999') || a.g.nombre.localeCompare(b.g.nombre, 'es'));
  const meses = [...new Set(filas.flatMap(x => Object.keys(x.r.porMes)))].sort((a, b) => (a || '9999').localeCompare(b || '9999'));
  const L: string[] = [];
  L.push(['Cliente', 'NIT', ...meses.flatMap(m => [`${etiquetaMesCorta(m)} pruebas`, `${etiquetaMesCorta(m)} monto sin IVA`]), `Pruebas +${DIAS_ATRASO.rojo} días`, `Monto +${DIAS_ATRASO.rojo} días`, `Pruebas ${DIAS_ATRASO.ambar}-${DIAS_ATRASO.rojo} días`, `Monto ${DIAS_ATRASO.ambar}-${DIAS_ATRASO.rojo} días`, 'Fecha más vieja', 'Días', 'Pruebas sin tarifa'].map(csvCampo).join(','));
  for (const { g, r } of filas) {
    const sinTarifa = Object.values(r.porMes).reduce((s, c) => s + c.sinTarifa, 0);
    L.push([g.nombre, g.nit ?? '', ...meses.flatMap(m => { const c = r.porMes[m]; return c ? [totalCelda(c), c.monto.toFixed(2)] : [0, '0.00']; }), totalCelda(r.mas60), r.mas60.monto.toFixed(2), totalCelda(r.de30a60), r.de30a60.monto.toFixed(2), r.masVieja ?? '', r.diasMasVieja ?? '', sinTarifa ? `sí (${sinTarifa})` : 'no'].map(csvCampo).join(','));
  }
  return { csv: L.join('\n'), clientes: filas.length, meses };
}
