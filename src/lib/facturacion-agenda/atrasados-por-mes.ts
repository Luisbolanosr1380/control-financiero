/**
 * FACTURACIÓN AGENDA · «ATRASADOS POR MES» — PURO (sin IO).
 *
 * Lo listo y sin facturar, por mes calendario de la fecha de resultado (zona Guatemala; si la prueba no la tiene,
 * el ingreso), contra un MES DE CORTE que elige quien mira (por defecto, el mes anterior al actual):
 *
 *  · Prioridad 1 → clientes con pruebas de un mes ANTERIOR al corte. Orden: monto de esos meses, de mayor a menor.
 *  · Prioridad 2 → clientes que solo tienen del mes de corte (nada anterior). Orden: monto del mes de corte.
 *  · Los que solo tienen de después del corte no están atrasados: se cuentan, no se listan.
 *
 * Sale de lo mismo que las columnas «+60 días» / «30–60 días» (la llave `antiguedad` de la 046, por cliente y día):
 * misma regla de cola, una prueba en un detalle sin facturar también cuenta, las sin tarifa cuentan en cantidad y
 * no en monto. Las empresas sin mapear van aparte y sin monto (no tienen tarifario).
 */
import { round2 } from '@/lib/tarifario/canon';
import { diasEntre, etiquetaMesCorta, totalCelda, type CeldaAntiguedad, type DiaAntiguedad } from './antiguedad';

export const NOTA_ATRASADOS = 'No incluye lo que sigue en proceso en la Agenda ni lo cubierto por paquetes prepagados';

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
/** 'YYYY-MM' anterior. */
export function mesAnterior(mes: string): string {
  const a = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7));
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
}
/** Mes de corte por defecto: el anterior al de hoy (Guatemala). */
export const cortePorDefecto = (hoy: string): string => mesAnterior(hoy.slice(0, 7));
/** El corte pedido si es un mes válido y no es futuro; si no, el de por defecto. */
export function corteValido(v: string | null | undefined, hoy: string): string {
  const s = String(v ?? '').trim();
  return MES.test(s) && s <= hoy.slice(0, 7) ? s : cortePorDefecto(hoy);
}

export interface DetalleRef { id: string; correlativo: string }
export interface ClienteAtraso { clave: string; nombre: string; nit: string | null; antiguedad: readonly DiaAntiguedad[]; /** detalles sin facturar del cliente (DET-xxxx) */ detalles?: readonly DetalleRef[] }

export interface FilaAtraso {
  clave: string; nombre: string; nit: string | null;
  /** Fecha más vieja de lo listo ('YYYY-MM-DD') y sus días contra hoy. */
  masVieja: string | null; diasMasVieja: number | null;
  /** Meses anteriores al corte · el mes de corte · después del corte (con el corte por defecto, el mes en curso). */
  anteriores: CeldaAntiguedad; corte: CeldaAntiguedad; despues: CeldaAntiguedad;
  /** Pruebas sin tarifa de todo lo listo del cliente. */
  sinTarifa: number;
  detalles: DetalleRef[];
}
export interface MesTotal extends CeldaAntiguedad { /** 'YYYY-MM' ('' = sin fecha) */ mes: string; etiqueta: string; posicion: 'anterior' | 'corte' | 'despues' | 'sin_fecha' }
export interface AtrasadosPorMes {
  corte: string; mesActual: string;
  /** Un total por mes con algo listo: cada mes hasta el corte y los de después (el mes en curso). */
  meses: MesTotal[];
  prioridad1: FilaAtraso[]; prioridad2: FilaAtraso[];
  /** Clientes que solo tienen de después del corte (no se listan). */
  soloDespues: number;
  /** Suma de las dos prioridades. */
  totalAnteriores: CeldaAntiguedad; totalCorte: CeldaAntiguedad;
}

const celda = (): CeldaAntiguedad => ({ pruebas: 0, monto: 0, sinTarifa: 0 });
const sumar = (c: CeldaAntiguedad, d: Pick<CeldaAntiguedad, 'pruebas' | 'monto' | 'sinTarifa'>) => { c.pruebas += d.pruebas; c.monto = round2(c.monto + d.monto); c.sinTarifa += d.sinTarifa; };
const posicionDe = (mes: string, corte: string): MesTotal['posicion'] => !mes ? 'sin_fecha' : mes < corte ? 'anterior' : mes === corte ? 'corte' : 'despues';

/** «4 · Q1,200»: pruebas (con y sin tarifa) · monto sin IVA de las que tienen tarifa. '' si no hay nada. */
export function textoPruebasMonto(c: CeldaAntiguedad): string {
  const n = totalCelda(c);
  return n ? `${n} · Q${Math.round(c.monto).toLocaleString('en-US')}` : '';
}

export function atrasadosPorMes(clientes: readonly ClienteAtraso[], corte: string, hoy: string): AtrasadosPorMes {
  const porMes = new Map<string, CeldaAntiguedad>();
  const filas: FilaAtraso[] = [];
  let soloDespues = 0;
  for (const c of clientes) {
    const f: FilaAtraso = { clave: c.clave, nombre: c.nombre, nit: c.nit, masVieja: null, diasMasVieja: null, anteriores: celda(), corte: celda(), despues: celda(), sinTarifa: 0, detalles: [...(c.detalles ?? [])] };
    for (const d of c.antiguedad) {
      if (d.pruebas + d.sinTarifa <= 0) continue;
      const mes = d.dia.slice(0, 7), pos = posicionDe(mes, corte);
      sumar(porMes.get(mes) ?? porMes.set(mes, celda()).get(mes)!, d);
      f.sinTarifa += d.sinTarifa;
      if (pos === 'anterior') sumar(f.anteriores, d); else if (pos === 'corte') sumar(f.corte, d); else if (pos === 'despues') sumar(f.despues, d);
      if (d.dia && (!f.masVieja || d.dia < f.masVieja)) f.masVieja = d.dia;
    }
    f.diasMasVieja = f.masVieja ? diasEntre(f.masVieja, hoy) : null;
    if (totalCelda(f.anteriores) || totalCelda(f.corte)) filas.push(f); else if (totalCelda(f.despues)) soloDespues++;
  }
  const por = (k: 'anteriores' | 'corte') => (a: FilaAtraso, b: FilaAtraso) => b[k].monto - a[k].monto || totalCelda(b[k]) - totalCelda(a[k]) || (a.masVieja ?? '9999').localeCompare(b.masVieja ?? '9999') || a.nombre.localeCompare(b.nombre, 'es');
  const prioridad1 = filas.filter(f => totalCelda(f.anteriores) > 0).sort(por('anteriores'));
  const prioridad2 = filas.filter(f => totalCelda(f.anteriores) === 0).sort(por('corte'));
  const totalAnteriores = celda(), totalCorte = celda();
  for (const f of filas) { sumar(totalAnteriores, f.anteriores); sumar(totalCorte, f.corte); }
  const meses: MesTotal[] = [...porMes.entries()].sort(([a], [b]) => (a || '9999').localeCompare(b || '9999')).map(([mes, c]) => ({ mes, etiqueta: etiquetaMesCorta(mes), posicion: posicionDe(mes, corte), ...c }));
  return { corte, mesActual: hoy.slice(0, 7), meses, prioridad1, prioridad2, soloDespues, totalAnteriores, totalCorte };
}

/** Meses que se pueden elegir de corte: del más viejo con algo listo (o sin mapear) hasta el mes actual, del más nuevo al más viejo. */
export function mesesDeCorte(clientes: readonly ClienteAtraso[], sinMapear: readonly EmpresaSinMapearAtraso[], hoy: string): string[] {
  const actual = hoy.slice(0, 7);
  let min = cortePorDefecto(hoy);
  for (const m of [...clientes.flatMap(c => c.antiguedad.map(d => d.dia.slice(0, 7))), ...sinMapear.flatMap(e => Object.keys(e.porMes))]) if (MES.test(m) && m < min) min = m;
  const out: string[] = [];
  for (let m = actual; m >= min && out.length < 60; m = mesAnterior(m)) out.push(m);
  return out;
}

/** Título de la tercera columna: el mes en curso cuando el corte es el mes anterior; si no, «después de <corte>». */
export const tituloDespues = (corte: string, mesActual: string): string => mesAnterior(mesActual) === corte ? etiquetaMesCorta(mesActual) : `después de ${etiquetaMesCorta(corte)}`;

// ── Sin mapear (sin monto: no hay tarifario) ─────────────────────────────────────────────────

export interface PruebaSinMapear { empresaIdExterno: string; empresaNombreExterno: string; servicio: string; /** 'YYYY-MM-DD' ('' = sin fecha) */ dia: string }
export interface EmpresaSinMapearAtraso { empresaIdExterno: string; nombre: string; pruebas: number; masVieja: string | null; /** 'YYYY-MM' → pruebas */ porMes: Record<string, number>; servicios: string[] }

/** Agrega por empresa de la Agenda: la más vieja primero. */
export function agruparSinMapear(pruebas: readonly PruebaSinMapear[]): EmpresaSinMapearAtraso[] {
  const m = new Map<string, EmpresaSinMapearAtraso & { s: Map<string, number> }>();
  for (const p of pruebas) {
    const e = m.get(p.empresaIdExterno) ?? { empresaIdExterno: p.empresaIdExterno, nombre: p.empresaNombreExterno, pruebas: 0, masVieja: null, porMes: {}, servicios: [], s: new Map<string, number>() };
    e.pruebas++; if (!e.nombre && p.empresaNombreExterno) e.nombre = p.empresaNombreExterno;
    const mes = p.dia.slice(0, 7);
    e.porMes[mes] = (e.porMes[mes] ?? 0) + 1;
    if (p.dia && (!e.masVieja || p.dia < e.masVieja)) e.masVieja = p.dia;
    e.s.set(p.servicio, (e.s.get(p.servicio) ?? 0) + 1);
    m.set(p.empresaIdExterno, e);
  }
  return [...m.values()].map(({ s, ...e }) => ({ ...e, servicios: [...s.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k) }))
    .sort((a, b) => (a.masVieja ?? '9999').localeCompare(b.masVieja ?? '9999') || b.pruebas - a.pruebas || a.nombre.localeCompare(b.nombre, 'es'));
}

/** «sep-2026 2 · oct-2026 3»: pruebas por mes, del más viejo al más nuevo. */
export const textoPorMes = (porMes: Record<string, number>): string => Object.keys(porMes).sort((a, b) => (a || '9999').localeCompare(b || '9999')).map(m => `${etiquetaMesCorta(m)} ${porMes[m]}`).join(' · ');

/** Pruebas sin mapear hasta el corte (inclusive) y en total. */
export function totalSinMapear(empresas: readonly EmpresaSinMapearAtraso[], corte: string): { total: number; hastaCorte: number; empresas: number } {
  let total = 0, hastaCorte = 0;
  for (const e of empresas) for (const [mes, n] of Object.entries(e.porMes)) { total += n; if (mes && mes <= corte) hastaCorte += n; }
  return { total, hastaCorte, empresas: empresas.length };
}

/** Enlace a la lista «Sin mapear» de Por facturar filtrada por esa empresa (por su id de la Agenda: el nombre puede coincidir con otras). */
export const enlaceSinMapear = (e: Pick<EmpresaSinMapearAtraso, 'empresaIdExterno' | 'nombre'>): string => `/por-facturar?pestana=sin_mapear&q=${encodeURIComponent(e.empresaIdExterno || e.nombre)}`;
