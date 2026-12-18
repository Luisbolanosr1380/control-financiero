/**
 * FACTURACIÓN AGENDA · Resumen por cliente y filtros — PURO (sin IO).
 * La pantalla "Por facturar" agrupa por cliente (NIT mapeado) o, si la
 * empresa de la Agenda no está mapeada, por su empresa.id.
 */
import { normalizarTexto, round2 } from '@/lib/tarifario/canon';
import { conPrecio, enCola, facturable, montoFacturable, pruebasCubiertas, pruebasEnCola, pruebasFacturables, pruebasPendientes, montoFacturableConIva } from './mapeo';
import { servicioPorEstado } from './situacion';
import { mesGuatemala } from './fecha-resultado';
import { ESTADOS_EXCLUIDOS, type ExpedienteLocal, type PruebaLocal } from './tipos';
import type { ResumenEnProceso } from './en-proceso';
import type { DiaAntiguedad } from './antiguedad';

export interface GrupoCliente {
  /** `n-<nit>` (mapeado) o `e-<empresa.id>` (sin mapear). */
  clave: string;
  nit: string | null;
  empresaIdExterno: string;
  /** Razón social del cliente de financiero (o el nombre de la Agenda si no está mapeado). */
  nombre: string;
  nombreExterno: string;
  /** Expedientes vigentes (terminados, no cancelados ni eliminados, no psicométricas). */
  expedientes: number;
  /** En cola y con precio resuelto: lo que se puede facturar hoy. */
  listos: number;
  totalSinIva: number;
  totalConIva: number;
  sinTarifa: number;
  sinMapear: number;
  facturados: number;
  writebackPendiente: number;
  conMegapaca: number;
  /** 019: pruebas cobrables ya reservadas en un detalle de facturación vivo. */
  enDetalle: number;
  /** 024: pruebas que esperan resultado en la Agenda (informativo). */
  pendientes: number;
  fechaIngresoMasAntigua: string | null;
  /** «En proceso (al terminar)»: pruebas pendientes de este cliente con su valor estimado (en-proceso.ts). Ausente = nada en proceso. */
  enProceso?: ResumenEnProceso;
  /** 046: lo listo y sin facturar por día de la fecha de resultado (antiguedad.ts). Ausente = la base no lo devuelve todavía. */
  antiguedad?: DiaAntiguedad[];
}

export const claveGrupo = (e: Pick<ExpedienteLocal, 'nitResuelto' | 'empresaIdExterno'>): string => e.nitResuelto ? `n-${e.nitResuelto}` : `e-${e.empresaIdExterno}`;

export function parseClave(clave: string): { tipo: 'nit'; nit: string } | { tipo: 'ext'; empresaId: string } | null {
  if (clave.startsWith('n-') && clave.length > 2) return { tipo: 'nit', nit: clave.slice(2) };
  if (clave.startsWith('e-') && clave.length > 2) return { tipo: 'ext', empresaId: clave.slice(2) };
  return null;
}

/** Vigente para la pantalla: no eliminado, no excluido, y terminado (o con alguna prueba que se cobra por su propio estado: 024, el polígrafo de un expediente abierto). */
export const vigente = (e: ExpedienteLocal): boolean => !e.eliminado && ((!ESTADOS_EXCLUIDOS.includes(e.estadoTarifa) && ((e.terminado && !e.cancelado) || e.pruebas.some(p => servicioPorEstado(p.servicio)))) || e.pruebas.some(p => !!p.cubiertaPor));   // 034: una psicométrica cubierta por paquete se ve

export function agruparPorCliente(expedientes: readonly ExpedienteLocal[], razonPorNit: ReadonlyMap<string, string> = new Map()): GrupoCliente[] {
  const grupos = new Map<string, GrupoCliente>();
  for (const e of expedientes) {
    if (!vigente(e)) continue;
    const clave = claveGrupo(e);
    let g = grupos.get(clave);
    if (!g) {
      g = { clave, nit: e.nitResuelto, empresaIdExterno: e.empresaIdExterno, nombre: (e.nitResuelto && razonPorNit.get(e.nitResuelto)) || e.empresaNombreExterno || e.empresaIdExterno || '—', nombreExterno: e.empresaNombreExterno, expedientes: 0, listos: 0, totalSinIva: 0, totalConIva: 0, sinTarifa: 0, sinMapear: 0, facturados: 0, writebackPendiente: 0, conMegapaca: 0, enDetalle: 0, pendientes: 0, fechaIngresoMasAntigua: null };
      grupos.set(clave, g);
    }
    g.expedientes++;
    if (e.facturaId) { g.facturados++; if (e.writebackEstado && e.writebackEstado !== 'confirmado' && e.writebackEstado !== 'omitido') g.writebackPendiente++; }
    // 024: los conteos de la cola son por PRUEBA (misma definición que facturacion_agenda_resumen en SQL).
    g.pendientes += pruebasPendientes(e).length;
    g.enDetalle += e.pruebas.filter(p => p.situacion === 'cobra' && !p.facturaId && !!p.detalleId).length;
    if (enCola(e)) {
      for (const p of pruebasEnCola(e)) {
        if (p.estadoTarifa === 'sin_tarifa') g.sinTarifa++;
        if (p.estadoTarifa === 'cliente_sin_mapear') g.sinMapear++;
      }
      const fact = pruebasFacturables(e);
      if (fact.length) { g.listos += fact.length; g.totalSinIva = round2(g.totalSinIva + montoFacturable(e)); g.totalConIva = round2(g.totalConIva + montoFacturableConIva(e)); }
      if (e.fechaIngreso && (!g.fechaIngresoMasAntigua || e.fechaIngreso < g.fechaIngresoMasAntigua)) g.fechaIngresoMasAntigua = e.fechaIngreso;
    }
    if ((e.cobroMegapaca ?? 0) > 0) g.conMegapaca++;
  }
  const out = [...grupos.values()];   // 030: totalConIva ya es la suma de precios con IVA por prueba
  // Primero lo que requiere acción (sin mapear / sin tarifa), luego por total listo, luego alfabético.
  const peso = (g: GrupoCliente) => (g.sinMapear ? 0 : g.sinTarifa ? 1 : g.listos ? 2 : 3);
  return out.sort((a, b) => peso(a) - peso(b) || b.totalSinIva - a.totalSinIva || a.nombre.localeCompare(b.nombre, 'es'));
}

export interface KpisPorFacturar { /** 024: pruebas cobrables ahora (con precio, en cola) */ listos: number; totalSinIva: number; totalConIva: number; sinTarifa: number; sinMapear: number; /** psicométricas vigentes */ excluidos: number; /** 018: expedientes de empresas marcadas "no se factura" */ excluidosNoFactura: number; facturados: number; writebackPendiente: number; clientes: number; clientesSinMapear: number; /** 024: pruebas que esperan resultado (informativo) y expedientes con cobro parcial */ pendientes: number; pendientesExpedientes: number; parciales: number }

export function kpisPorFacturar(expedientes: readonly ExpedienteLocal[]): KpisPorFacturar {
  const k: KpisPorFacturar = { listos: 0, totalSinIva: 0, totalConIva: 0, sinTarifa: 0, sinMapear: 0, excluidos: 0, excluidosNoFactura: 0, facturados: 0, writebackPendiente: 0, clientes: 0, clientesSinMapear: 0, pendientes: 0, pendientesExpedientes: 0, parciales: 0 };
  const clientes = new Set<string>(); const sinMapear = new Set<string>();
  for (const e of expedientes) {
    if (e.estadoTarifa === 'excluido_psicometrica' && e.terminado && !e.cancelado && !e.eliminado) { k.excluidos++; continue; }
    if (e.estadoTarifa === 'excluido_no_factura' && e.terminado && !e.cancelado && !e.eliminado) { k.excluidosNoFactura++; continue; }
    const pend = pruebasPendientes(e).length;
    if (pend) { k.pendientes += pend; k.pendientesExpedientes++; }
    if (e.writebackEstado === 'parcial') k.parciales++;
    if (!vigente(e)) continue;
    clientes.add(claveGrupo(e));
    if (e.facturaId) { k.facturados++; if (e.writebackEstado && !['confirmado', 'omitido'].includes(e.writebackEstado)) k.writebackPendiente++; }
    if (!enCola(e)) continue;
    for (const p of pruebasEnCola(e)) {
      if (p.estadoTarifa === 'sin_tarifa') k.sinTarifa++;
      if (p.estadoTarifa === 'cliente_sin_mapear') { k.sinMapear++; sinMapear.add(claveGrupo(e)); }
    }
    if (conPrecio(e)) { k.listos += pruebasFacturables(e).length; k.totalSinIva = round2(k.totalSinIva + montoFacturable(e)); k.totalConIva = round2(k.totalConIva + montoFacturableConIva(e)); }
  }
  k.clientes = clientes.size; k.clientesSinMapear = sinMapear.size;
  return k;
}

export function filtrarGrupos(grupos: readonly GrupoCliente[], q: string, soloConAccion = false): GrupoCliente[] {
  const n = normalizarTexto(q);
  return grupos.filter(g => (!soloConAccion || g.sinMapear > 0 || g.sinTarifa > 0) && (!n || normalizarTexto(g.nombre).includes(n) || normalizarTexto(g.nombreExterno).includes(n) || (g.nit ?? '').includes(n.replace(/[^0-9A-Z]/g, ''))));
}

/** 'YYYY-MM' de una fecha 'YYYY-MM-DD' (o ''). */
export const mesDe = (fecha: string | null | undefined): string => (fecha ?? '').slice(0, 7);

export type FiltroCobro = 'por_facturar' | 'facturados' | 'todos';

export function filtrarExpedientes(exps: readonly ExpedienteLocal[], f: { mes?: string; cobro?: FiltroCobro; soloListos?: boolean; /** 025: solo candidatos con alguna prueba terminada en ese mes (YYYY-MM, Guatemala) */ mesResultado?: string }): ExpedienteLocal[] {
  return exps.filter(e => {
    if (!vigente(e)) return false;
    if (f.mes && mesDe(e.fechaIngreso) !== f.mes) return false;
    if (f.mesResultado && !pruebasTerminadasEn(e, f.mesResultado).length) return false;
    const cobro = f.cobro ?? 'por_facturar';
    // 024: "por facturar" = con alguna prueba en cola O con pruebas pendientes de resultado (se ven ⏳ para saber qué falta).
    // 034: también las que tienen una prueba cubierta por un paquete prepagado (se ven en gris «Cubierta por PAQ-…»).
    if (cobro === 'por_facturar' && !enCola(e) && !pruebasPendientes(e).length && !pruebasCubiertas(e).length) return false;
    if (cobro === 'facturados' && !(e.facturaId || e.pruebas.some(p => p.facturaId) || !enCola(e))) return false;
    if (f.soloListos && !facturable(e)) return false;
    return true;
  });
}

/** Meses (YYYY-MM) presentes, del más reciente al más viejo. */
export function mesesDisponibles(exps: readonly ExpedienteLocal[]): string[] {
  return [...new Set(exps.filter(vigente).map(e => mesDe(e.fechaIngreso)).filter(Boolean))].sort().reverse();
}

/** 025: 'YYYY-MM' (Guatemala) en que la prueba tuvo resultado, o ''. */
export const mesResultadoDe = (p: Pick<PruebaLocal, 'fechaResultado'>): string => mesGuatemala(p.fechaResultado);
/** 025: pruebas del candidato terminadas (con resultado) en ese mes. */
export const pruebasTerminadasEn = (e: Pick<ExpedienteLocal, 'pruebas'>, mes: string): PruebaLocal[] => e.pruebas.filter(p => mesResultadoDe(p) === mes);
/** 025: meses (YYYY-MM) con alguna prueba terminada, del más reciente al más viejo. Para facturar por corte mensual. */
export function mesesResultadoDisponibles(exps: readonly ExpedienteLocal[]): string[] {
  return [...new Set(exps.filter(vigente).flatMap(e => e.pruebas.map(mesResultadoDe)).filter(Boolean))].sort().reverse();
}
