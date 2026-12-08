/**
 * FACTURACIÓN AGENDA · «EN PROCESO»: lo que se va a cobrar cuando termine — PURO (sin IO).
 *
 * Una prueba en `situacion = 'pendiente'` todavía no se puede facturar, pero es trabajo activo: plata que viene.
 * Acá vive la ÚNICA regla que la valora (`estimacionEnProceso`) y la que explica por qué algo está «sin tarifa»
 * (`motivoSinTarifa`). Las dos son SOLO LECTURA: no cambian `estado_tarifa`, `monto_calculado` ni la cola.
 *
 * De dónde sale el estimado: cuando el precio depende del territorio y el expediente todavía no tiene visita, el
 * motor del tarifario (lookup.ts, que no se toca) deja la prueba «sin tarifa» con el mensaje
 * «El precio cambia según el territorio (METROPOLITANA Q312.50 · DEPARTAMENTAL Q250.00): indicá…». Ese mensaje,
 * guardado en `detalle_tarifa`, ya trae los dos precios del cliente: de ahí se lee el metropolitano. No se vuelve a
 * consultar el tarifario ni se reimplementa el lookup. El validador prueba la lectura contra el mensaje REAL del motor,
 * así que si alguien cambia esa redacción, se pone rojo.
 */
import { round2 } from '@/lib/tarifario/canon';
import { expedienteEnCola, type ExpedienteCola } from './mapeo';
import { DETALLE_FALTA_PAGADOR } from './intermediarios';
import { normEstado } from './situacion';
import { montoEfectivo, type ExpedienteLocal, type PruebaLocal } from './tipos';

/** Configuración de la lectura «en proceso» (un solo lugar para cambiarla). */
export const EN_PROCESO_CONFIG = {
  /** statusProceso que ponen el trabajo en riesgo: se muestra aparte y NO suma al estimado. Se comparan normalizados (normEstado). */
  estadosEnRiesgo: ['DESISTE', 'NO SE PRESENTO'] as readonly string[],
  /** Días desde la fecha de ingreso a partir de los cuales una prueba pendiente lleva la señal «estancada» (más de N). */
  diasEstancado: 90,
} as const;

export type CasoEnProceso = 'con_precio' | 'estimado' | 'sin_estimar' | 'en_riesgo';
export type TerritorioEstimado = 'METROPOLITANA' | 'DEPARTAMENTAL';

export interface EstimacionEnProceso {
  caso: CasoEnProceso;
  /** Sin IVA. Lo que valdría la prueba al terminar (0 en `sin_estimar`). En `en_riesgo` es informativo: no suma. */
  valor: number;
  /** true si `valor` entra al KPI «En proceso (al terminar)»: con_precio y estimado. */
  suma: boolean;
  /** El valor salió de un estimado por territorio (también puede pasar dentro de `en_riesgo`). */
  estimado: boolean;
  /** Con qué territorio se estimó (solo si `estimado`). */
  territorio: TerritorioEstimado | null;
  /** La prueba no tiene valor: falta categoría, falta tarifa o el cliente está sin mapear (también puede pasar dentro de `en_riesgo`). */
  sinValor: boolean;
  /** Señal: más de `diasEstancado` días desde el ingreso. No cambia el caso ni si suma. */
  estancado: boolean;
  /** Días corridos desde la fecha de ingreso (null si no hay fecha). */
  dias: number | null;
}

/** Lo mínimo de una prueba para valorarla. */
export type PruebaEstimable = Pick<PruebaLocal, 'situacion' | 'estadoTarifa' | 'detalleTarifa' | 'montoCalculado'> & { montoAjustado?: number | null };
/** Lo mínimo del expediente: el estado general y la fecha de ingreso. */
export interface ExpedienteEstimable { statusProceso?: string | null; fechaIngreso?: string | null }

const RE_TERRITORIO = /^El precio cambia según el territorio \((.+)\): indicá/;
const RE_PAR = /^(METROPOLITANA|DEPARTAMENTAL) Q(-?\d+(?:\.\d+)?)$/;
const RE_SIN_CATEGORIA = /no trae categoría de prueba/;

/**
 * Lee los precios por territorio del mensaje de ambigüedad del motor. null si el detalle no es esa ambigüedad
 * (o si un mismo territorio trae dos precios distintos: eso es un tarifario a corregir, no una duda de territorio).
 */
export function preciosPorTerritorio(detalleTarifa: string | null | undefined): { metropolitana: number; departamental: number } | null {
  const m = RE_TERRITORIO.exec(String(detalleTarifa ?? '').trim());
  if (!m) return null;
  const vistos: Record<TerritorioEstimado, Set<number>> = { METROPOLITANA: new Set(), DEPARTAMENTAL: new Set() };
  for (const parte of m[1].split(' · ')) {
    const p = RE_PAR.exec(parte.trim());
    if (!p) return null;
    vistos[p[1] as TerritorioEstimado].add(Number(p[2]));
  }
  if (vistos.METROPOLITANA.size > 1 || vistos.DEPARTAMENTAL.size > 1) return null;
  return { metropolitana: [...vistos.METROPOLITANA][0] ?? 0, departamental: [...vistos.DEPARTAMENTAL][0] ?? 0 };
}

/** La prueba está «sin tarifa» SOLO porque el precio depende del territorio y el expediente no lo trae. */
export const ambiguaPorTerritorio = (p: Pick<PruebaLocal, 'estadoTarifa' | 'detalleTarifa'>): boolean => p.estadoTarifa === 'sin_tarifa' && preciosPorTerritorio(p.detalleTarifa) !== null;
/** La prueba está «sin tarifa» porque el servicio se cobra por categoría y el expediente no la trae. */
export const sinCategoria = (p: Pick<PruebaLocal, 'estadoTarifa' | 'detalleTarifa'>): boolean => p.estadoTarifa === 'sin_tarifa' && RE_SIN_CATEGORIA.test(p.detalleTarifa ?? '');

/** Días corridos entre la fecha de ingreso ('YYYY-MM-DD…') y hoy. null sin fecha. */
export function diasDesdeIngreso(fechaIngreso: string | null | undefined, hoy: string | Date = new Date()): number | null {
  const f = String(fechaIngreso ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return null;
  const h = typeof hoy === 'string' ? hoy.slice(0, 10) : hoy.toISOString().slice(0, 10);
  return Math.round((Date.parse(h + 'T00:00:00Z') - Date.parse(f + 'T00:00:00Z')) / 86_400_000);
}

export const esEstadoEnRiesgo = (statusProceso: string | null | undefined): boolean => EN_PROCESO_CONFIG.estadosEnRiesgo.includes(normEstado(statusProceso));

/**
 * LA regla. Solo aplica a `situacion = 'pendiente'` (cualquier otra → null).
 *  - con_precio  la tarifa ya resolvió → el monto efectivo (precio especial 037 o tarifa; la del intermediario 041 ya viene en la tarifa).
 *  - estimado    ambigua SOLO por territorio → el precio METROPOLITANA del cliente; si es Q0, el otro; los dos en Q0 → sin_estimar.
 *  - sin_estimar falta categoría, falta la tarifa o el cliente está sin mapear → 0, se cuenta aparte.
 *  - en_riesgo   statusProceso DESISTE / NO SE PRESENTO → se muestra aparte (con el valor que tendría) y NO suma.
 *  - estancado   señal aparte: más de 90 días desde el ingreso. Sigue sumando.
 */
export function estimacionEnProceso(p: PruebaEstimable, e: ExpedienteEstimable, hoy: string | Date = new Date()): EstimacionEnProceso | null {
  if (p.situacion !== 'pendiente') return null;
  const dias = diasDesdeIngreso(e.fechaIngreso, hoy);
  const estancado = dias !== null && dias > EN_PROCESO_CONFIG.diasEstancado;
  let valor = 0, estimado = false, territorio: TerritorioEstimado | null = null;
  const efectivo = p.estadoTarifa === 'resuelta' ? (montoEfectivo(p) ?? 0) : 0;
  if (efectivo > 0) valor = efectivo;
  else if (p.estadoTarifa === 'sin_tarifa') {
    const pt = preciosPorTerritorio(p.detalleTarifa);
    if (pt) {
      if (pt.metropolitana > 0) { valor = pt.metropolitana; territorio = 'METROPOLITANA'; }
      else if (pt.departamental > 0) { valor = pt.departamental; territorio = 'DEPARTAMENTAL'; }
      estimado = valor > 0;
    }
  }
  valor = round2(valor);
  const sinValor = !(valor > 0);
  const base = { valor, estimado, territorio, sinValor, estancado, dias };
  if (esEstadoEnRiesgo(e.statusProceso)) return { ...base, caso: 'en_riesgo', suma: false };
  if (sinValor) return { ...base, caso: 'sin_estimar', suma: false };
  return { ...base, caso: estimado ? 'estimado' : 'con_precio', suma: true };
}

export const ETIQUETA_CASO: Record<CasoEnProceso, string> = { con_precio: 'Con precio', estimado: 'Estimado', sin_estimar: 'Sin estimar', en_riesgo: 'En riesgo' };
/** «estimado (metro)» / «estimado (depto)»: la marca que acompaña al valor. */
export const marcaEstimado = (t: TerritorioEstimado | null): string => (t === 'DEPARTAMENTAL' ? 'estimado (depto)' : 'estimado (metro)');

// ── Motivo legible de «sin tarifa» (todas las situaciones) ─────────────────────────────────────────────────────

export type ClaveMotivo = 'en_proceso' | 'falta_dato' | 'falta_tarifa' | 'sin_mapear' | 'falta_pagador';
export interface MotivoSinTarifa { clave: ClaveMotivo; etiqueta: string; /** true = hay que corregir algo; false = es lo esperable mientras no termine */ problema: boolean }

export const MOTIVOS_SIN_TARIFA: Record<ClaveMotivo, MotivoSinTarifa> = {
  en_proceso: { clave: 'en_proceso', etiqueta: 'En proceso: se cotiza al terminar', problema: false },
  falta_dato: { clave: 'falta_dato', etiqueta: 'Falta dato en la Agenda', problema: true },
  falta_tarifa: { clave: 'falta_tarifa', etiqueta: 'Falta tarifa', problema: true },
  sin_mapear: { clave: 'sin_mapear', etiqueta: 'Cliente sin mapear', problema: true },
  falta_pagador: { clave: 'falta_pagador', etiqueta: 'Intermediario: falta quién paga', problema: true },
};

/**
 * Por qué la prueba no tiene precio, en una etiqueta. null si tiene precio (o si está excluida: psicométrica / no se factura).
 *  - pendiente con ambigüedad de territorio o sin categoría → «En proceso: se cotiza al terminar» (es normal);
 *  - la misma falta en una prueba que YA terminó → «Falta dato en la Agenda» (hay que corregirlo);
 *  - no hay fila en el tarifario, o está en Q0 → «Falta tarifa»;
 *  - cliente sin mapear / intermediario sin pagador → como hoy.
 */
export function motivoSinTarifa(p: PruebaEstimable): MotivoSinTarifa | null {
  if (p.estadoTarifa === 'cliente_sin_mapear') return MOTIVOS_SIN_TARIFA[p.detalleTarifa === DETALLE_FALTA_PAGADOR ? 'falta_pagador' : 'sin_mapear'];
  if (p.estadoTarifa === 'resuelta') return (montoEfectivo(p) ?? 0) > 0 ? null : MOTIVOS_SIN_TARIFA.falta_tarifa;
  if (p.estadoTarifa !== 'sin_tarifa') return null;
  if (ambiguaPorTerritorio(p) || sinCategoria(p)) return MOTIVOS_SIN_TARIFA[p.situacion === 'pendiente' ? 'en_proceso' : 'falta_dato'];
  return MOTIVOS_SIN_TARIFA.falta_tarifa;
}

// ── Qué pruebas cuentan y cómo se suman ────────────────────────────────────────────────────────────────────────

/**
 * La prueba es trabajo EN PROCESO: pendiente, sin factura, sin detalle, no cubierta por paquete, y su expediente
 * pasaría a la cola al terminar (no eliminado, no excluido, cobro pendiente en la Agenda, no anterior al arranque)
 * y no está cancelado. La regla de cola no se toca: se reusa `expedienteEnCola`.
 */
export function pruebaEnProceso(p: Pick<PruebaLocal, 'situacion' | 'facturaId' | 'detalleId' | 'cubiertaPor'>, e: Omit<ExpedienteCola, 'pruebas'>): boolean {
  return p.situacion === 'pendiente' && !p.facturaId && !p.detalleId && !p.cubiertaPor && !e.cancelado && expedienteEnCola(e);
}
export const pruebasEnProceso = (e: ExpedienteLocal): PruebaLocal[] => e.pruebas.filter(p => pruebaEnProceso(p, e));

export interface ResumenEnProceso {
  /** Q sin IVA de con_precio + estimado: el KPI. */
  valor: number;
  /** Pruebas que suman (con_precio + estimado). */
  pruebas: number;
  conPrecio: number; valorConPrecio: number;
  estimadas: number; valorEstimado: number;
  sinEstimar: number;
  enRiesgo: number; valorEnRiesgo: number;
  /** De las que no están en riesgo, cuántas llevan más de 90 días. */
  estancadas: number;
}
export const RESUMEN_EN_PROCESO_VACIO = (): ResumenEnProceso => ({ valor: 0, pruebas: 0, conPrecio: 0, valorConPrecio: 0, estimadas: 0, valorEstimado: 0, sinEstimar: 0, enRiesgo: 0, valorEnRiesgo: 0, estancadas: 0 });

/** Acumula una estimación en un resumen (muta y devuelve `r`). */
export function sumarEnProceso(r: ResumenEnProceso, x: EstimacionEnProceso): ResumenEnProceso {
  if (x.caso === 'en_riesgo') { r.enRiesgo++; r.valorEnRiesgo = round2(r.valorEnRiesgo + x.valor); return r; }
  if (x.estancado) r.estancadas++;
  if (x.caso === 'sin_estimar') { r.sinEstimar++; return r; }
  if (x.caso === 'estimado') { r.estimadas++; r.valorEstimado = round2(r.valorEstimado + x.valor); }
  else { r.conPrecio++; r.valorConPrecio = round2(r.valorConPrecio + x.valor); }
  r.pruebas++; r.valor = round2(r.valor + x.valor);
  return r;
}

/** Total de pruebas en proceso del resumen (las que suman + sin estimar + en riesgo). */
export const totalEnProceso = (r: ResumenEnProceso): number => r.pruebas + r.sinEstimar + r.enRiesgo;

/** Resumen «en proceso» de una lista de expedientes ya leídos con sus pruebas (detalle del grupo). */
export function resumirEnProceso(expedientes: readonly ExpedienteLocal[], hoy: string | Date = new Date()): ResumenEnProceso {
  const r = RESUMEN_EN_PROCESO_VACIO();
  for (const e of expedientes) for (const p of pruebasEnProceso(e)) { const x = estimacionEnProceso(p, e, hoy); if (x) sumarEnProceso(r, x); }
  return r;
}
