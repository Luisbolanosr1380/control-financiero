/**
 * META Y ESCENARIOS (038) · Base, ritmo, palancas y escenarios — PURO (sin IO, corre en el navegador).
 *
 * Todo sale de `DatosMeta` (medido) + `Supuestos` (lo que el usuario puede editar). Reglas del brief:
 *  · Proyección = A ya facturado + B listo para facturar + C producción esperada + D recurrentes fuera de la Agenda.
 *    Brecha = meta − proyección.
 *  · «Facturar lo ya producido» es la palanca que convierte B en factura: es dinero de TIMING (adelanta un ingreso, no
 *    crea uno nuevo; «una vez»). Por eso un escenario se arma sobre el PISO = A + C + D y B entra solo por esa palanca:
 *    con la palanca al 100 %, el escenario parte de la proyección y nada se cuenta dos veces.
 *  · Las demás palancas son RECURRENTES. Cada escenario muestra timing y recurrente por separado, nominal y ponderado
 *    por la confianza de cada palanca.
 *  · Subir volumen tiene tope: la capacidad (máximo mensual histórico de terminadas por línea). Lo que pasa del tope no
 *    suma y se marca «requiere más capacidad».
 *  · Un aumento de precio se simula a volumen constante.
 *  · Sin dato → null («sin datos»), nunca 0.
 */
import { etiquetaDia, etiquetaMes } from './calendario';
import { ETIQUETA_LINEA, LINEAS, MESES_FRACCION_CONFIABLE, VENTANA_MOVIL, r2, type DatosMeta, type DiaRitmo, type Linea, type PorLinea } from './datos';

// ── Supuestos ──────────────────────────────────────────────────────────────────────────────────
export type PalancaId = 'facturar_listo' | 'tarifas' | 'recuperar' | 'precio' | 'volumen' | 'cliente_nuevo';
export const PALANCAS: readonly PalancaId[] = ['facturar_listo', 'tarifas', 'recuperar', 'precio', 'volumen', 'cliente_nuevo'];
export type Nivel3 = 'alta' | 'media' | 'baja';
export type Esfuerzo = 'bajo' | 'medio' | 'alto';
export type TipoDinero = 'timing' | 'recurrente';
export type Tamano = 'chico' | 'mediano' | 'grande';

export const NOMBRE_PALANCA: Record<PalancaId, string> = {
  facturar_listo: 'Facturar lo ya producido', tarifas: 'Cargar tarifas faltantes', recuperar: 'Recuperar clientes en caída',
  precio: 'Subir precio', volumen: 'Subir volumen', cliente_nuevo: 'Cliente nuevo',
};
export const TIPO_PALANCA: Record<PalancaId, TipoDinero> = { facturar_listo: 'timing', tarifas: 'recurrente', recuperar: 'recurrente', precio: 'recurrente', volumen: 'recurrente', cliente_nuevo: 'recurrente' };
export const CONFIANZA_DEFECTO: Record<PalancaId, Nivel3> = { facturar_listo: 'alta', tarifas: 'alta', recuperar: 'media', precio: 'media', volumen: 'baja', cliente_nuevo: 'baja' };
export const ESFUERZO_DEFECTO: Record<PalancaId, Esfuerzo> = { facturar_listo: 'bajo', tarifas: 'bajo', recuperar: 'medio', precio: 'medio', volumen: 'alto', cliente_nuevo: 'alto' };
/** Cuánto pesa cada nivel de confianza en el total ponderado. */
export const PESO_CONFIANZA: Record<Nivel3, number> = { alta: 0.9, media: 0.6, baja: 0.3 };
export const TOPE_PRECIO_DEFECTO = 0.1;

export interface Supuestos {
  /** Fracción de la producción que se factura dentro del mismo mes (null = la medida). */
  fraccion: number | null;
  /** Recurrentes fuera de la Agenda, Q por mes (null = lo medido). */
  recurrentes: number | null;
  /** Capacidad mensual por línea, en pruebas (null = el máximo histórico). */
  capacidad: PorLinea<number | null>;
  /** Facturación mensual de un cliente nuevo por tamaño (null = lo medido). */
  clienteNuevo: Record<Tamano, number | null>;
  /** Tope del aumento de precio del escenario «Precio». */
  topePrecio: number;
  confianza: Record<PalancaId, Nivel3>;
  esfuerzo: Record<PalancaId, Esfuerzo>;
}

export const supuestosPorDefecto = (): Supuestos => ({
  fraccion: null, recurrentes: null, capacidad: { poligrafo: null, socio: null, otros: null }, clienteNuevo: { chico: null, mediano: null, grande: null },
  topePrecio: TOPE_PRECIO_DEFECTO, confianza: { ...CONFIANZA_DEFECTO }, esfuerzo: { ...ESFUERZO_DEFECTO },
});

export interface Valor { valor: number | null; origen: 'medido' | 'editado' | 'sin_datos' }
const valor = (editado: number | null | undefined, medido: number | null): Valor =>
  editado !== null && editado !== undefined && Number.isFinite(editado) ? { valor: editado, origen: 'editado' } : medido === null ? { valor: null, origen: 'sin_datos' } : { valor: medido, origen: 'medido' };

/** «medida con 1 mes · confianza baja» hasta juntar 3 meses medidos; después «medida con N meses». null si no hay medida. */
export function etiquetaFraccion(d: DatosMeta): { texto: string; baja: boolean } | null {
  const n = d.fraccion.mesesMedidos;
  if (d.fraccion.valor === null || n <= 0) return null;
  const baja = n < MESES_FRACCION_CONFIABLE;
  return { texto: `medida con ${n} ${n === 1 ? 'mes' : 'meses'}${baja ? ' · confianza baja' : ''}`, baja };
}

export const fraccionDe = (d: DatosMeta, s: Supuestos): Valor => valor(s.fraccion, d.fraccion.valor);
export const recurrentesDe = (d: DatosMeta, s: Supuestos): Valor => valor(s.recurrentes, d.recurrentes.total);
export const capacidadDe = (d: DatosMeta, s: Supuestos, l: Linea): Valor => valor(s.capacidad[l], d.lineas[l].capacidadMes);
export const clienteNuevoDe = (d: DatosMeta, s: Supuestos, t: Tamano): Valor => valor(s.clienteNuevo[t], d.clienteNuevo[t]);

// ── Base ───────────────────────────────────────────────────────────────────────────────────────
export interface ProduccionLinea { linea: Linea; terminadasDia: number | null; precio: number | null; qDia: number | null; esperado: number | null; desde: string | null }
export interface Base {
  meta: number;
  /** A. */
  facturado: number;
  /** B = cola + detalles vivos. */
  listo: number;
  cola: number;
  detallesVivos: number;
  /** C (null = falta la fracción o el ritmo: «sin datos»). */
  produccion: number | null;
  porLinea: ProduccionLinea[];
  fraccion: Valor;
  /** D. */
  recurrentes: Valor;
  proyeccion: number;
  /** meta − proyección (negativa = la proyección pasa la meta). */
  brecha: number;
  /** A + C + D: de dónde parte un escenario (B entra por la palanca «Facturar lo ya producido»). */
  piso: number;
  /** meta − piso. */
  faltante: number;
  avance: number;
  /** (meta − facturado) ÷ días hábiles restantes. null si ya no quedan días. */
  ritmoNecesario: number | null;
  /** Lo que no se pudo medir y hoy vale 0 en la proyección. */
  sinDatos: string[];
}

export function calcularBase(d: DatosMeta, meta: number, s: Supuestos): Base {
  const fr = fraccionDe(d, s), rec = recurrentesDe(d, s);
  const porLinea: ProduccionLinea[] = LINEAS.map(linea => {
    const m = d.lineas[linea];
    const esperado = m.qDia === null || fr.valor === null ? null : r2(m.qDia * d.diasRestantes * fr.valor);
    return { linea, terminadasDia: m.terminadasDia, precio: m.precio, qDia: m.qDia, esperado, desde: m.terminadasDesde };
  });
  const conRitmo = porLinea.filter(l => l.qDia !== null);
  const produccion = fr.valor === null || !conRitmo.length ? null : r2(conRitmo.reduce((x, l) => x + (l.esperado ?? 0), 0));
  const listo = r2(d.cola.total + d.detallesVivos.total);
  const piso = r2(d.facturado.total + (produccion ?? 0) + (rec.valor ?? 0));
  const proyeccion = r2(piso + listo);
  const sinDatos: string[] = [];
  if (fr.valor === null) sinDatos.push('la fracción que se factura dentro del mes');
  for (const l of porLinea) if (l.qDia === null) sinDatos.push(`el ritmo de ${ETIQUETA_LINEA[l.linea].toLowerCase()}`);
  if (rec.valor === null) sinDatos.push('los recurrentes fuera de la Agenda');
  return {
    meta, facturado: d.facturado.total, listo, cola: d.cola.total, detallesVivos: d.detallesVivos.total, produccion, porLinea, fraccion: fr, recurrentes: rec,
    proyeccion, brecha: r2(meta - proyeccion), piso, faltante: r2(meta - piso), avance: meta > 0 ? d.facturado.total / meta : 0,
    ritmoNecesario: d.diasRestantes > 0 ? r2(Math.max(meta - d.facturado.total, 0) / d.diasRestantes) : null, sinDatos,
  };
}

// ── Ritmo diario ───────────────────────────────────────────────────────────────────────────────
export type ModoRitmo = 'mes' | 'sostenible';
export type Causa = 'entradas' | 'cuello' | 'precio' | 'ninguna';
export interface Comparacion { reciente: number | null; previo: number | null; cambio: number | null }
export interface PuntoRitmo { fecha: string; entradas: number; terminadas: number; q: number; mmEntradas: number | null; mmTerminadas: number | null; mmQ: number | null }
export interface Alerta { tipo: 'entradas' | 'terminadas' | 'saturacion' | 'capacidad'; texto: string }
export interface Ritmo {
  modo: ModoRitmo;
  puntos: PuntoRitmo[];
  /** Paso actual = promedio móvil de 10 días hábiles. */
  pasoN: number | null;
  pasoQ: number | null;
  pasoLinea: PorLinea<{ n: number; q: number }>;
  /** Producción de la Agenda con la que cierra el mes al paso actual. */
  produccionEstimada: number | null;
  requeridoQ: number | null;
  requeridoN: number | null;
  requeridoLinea: PorLinea<number | null>;
  precioMezcla: number | null;
  llega: boolean | null;
  faltanPorDia: number | null;
  veredicto: string;
  causa: Causa;
  causaTexto: string;
  entradas: Comparacion;
  terminadas: Comparacion;
  precio: Comparacion;
  abiertos: { hoy: number; hace1: number; hace2: number; crece: boolean } | null;
  alertas: Alerta[];
}

const prom = (xs: readonly number[]): number | null => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const totalL = (x: PorLinea<number>): number => x.poligrafo + x.socio + x.otros;
const comparar = (reciente: number | null, previo: number | null): Comparacion => ({ reciente, previo, cambio: reciente === null || previo === null || previo <= 0 ? null : reciente / previo - 1 });
const k = (q: number): string => (Math.abs(q) >= 1000 ? `Q${(q / 1000).toLocaleString('en-US', { maximumFractionDigits: Math.abs(q) >= 100_000 ? 0 : 1 })}k` : `Q${Math.round(q)}`);
const n1 = (x: number): string => x.toLocaleString('en-US', { maximumFractionDigits: x >= 20 ? 0 : 1 });
const pct = (x: number): string => `${Math.round(Math.abs(x) * 100)} %`;
export const Qk = k;

/** Serie con promedio móvil de `ventana` días hábiles (null hasta juntar la ventana completa). */
export function puntosRitmo(serie: readonly DiaRitmo[], ventana = VENTANA_MOVIL): PuntoRitmo[] {
  return serie.map((dia, i) => {
    const tramo = i + 1 >= ventana ? serie.slice(i + 1 - ventana, i + 1) : null;
    return {
      fecha: dia.fecha, entradas: dia.entradas, terminadas: totalL(dia.termN), q: r2(totalL(dia.termQ)),
      mmEntradas: tramo && prom(tramo.map(x => x.entradas)), mmTerminadas: tramo && prom(tramo.map(x => totalL(x.termN))), mmQ: tramo && prom(tramo.map(x => totalL(x.termQ))),
    };
  });
}

export function calcularRitmo(d: DatosMeta, base: Base, modo: ModoRitmo): Ritmo {
  const serie = d.serie;
  const puntos = puntosRitmo(serie);
  const ult = serie.slice(-VENTANA_MOVIL), previos = serie.slice(-VENTANA_MOVIL * 5, -VENTANA_MOVIL), tresMeses = serie.slice(-63);
  // Sin ninguna línea con datos sostenidos de terminadas no hay paso que medir: «sin datos», no «0 por día».
  const hay = ult.length === VENTANA_MOVIL && LINEAS.some(l => d.lineas[l].terminadasDesde !== null);
  const pasoLinea = { poligrafo: { n: 0, q: 0 }, socio: { n: 0, q: 0 }, otros: { n: 0, q: 0 } } as PorLinea<{ n: number; q: number }>;
  for (const l of LINEAS) pasoLinea[l] = { n: prom(ult.map(x => x.termN[l])) ?? 0, q: prom(ult.map(x => x.termQ[l])) ?? 0 };
  const pasoN = hay ? LINEAS.reduce((s, l) => s + pasoLinea[l].n, 0) : null;
  const pasoQ = hay ? LINEAS.reduce((s, l) => s + pasoLinea[l].q, 0) : null;
  const precioMezcla = pasoN && pasoQ ? pasoQ / pasoN : (prom(LINEAS.map(l => d.lineas[l].precio).filter((x): x is number => x !== null)));
  const produccionEstimada = pasoQ === null ? null : r2(d.produccionMes.q + pasoQ * d.diasRestantes);

  const fr = base.fraccion.valor, rec = base.recurrentes.valor ?? 0;
  let requeridoQ: number | null;
  if (modo === 'mes') requeridoQ = d.diasRestantes > 0 && fr !== null && fr > 0 ? Math.max(base.meta - base.facturado - base.listo - rec, 0) / d.diasRestantes / fr : null;
  else requeridoQ = d.diasMes > 0 ? Math.max(base.meta - rec, 0) / d.diasMes : null;
  const requeridoN = requeridoQ !== null && precioMezcla ? requeridoQ / precioMezcla : null;
  const requeridoLinea = { poligrafo: null, socio: null, otros: null } as PorLinea<number | null>;
  if (requeridoQ !== null && pasoQ) for (const l of LINEAS) { const p = d.lineas[l].precio ?? precioMezcla; requeridoLinea[l] = p ? (requeridoQ * (pasoLinea[l].q / pasoQ)) / p : null; }
  const llega = requeridoQ === null || pasoQ === null ? null : pasoQ >= requeridoQ;
  const faltanPorDia = requeridoN === null || pasoN === null ? null : Math.max(Math.ceil(requeridoN - pasoN), 0);

  // Comparaciones: últimos 10 días hábiles (2 semanas) contra los 40 anteriores (8 semanas).
  const completo = previos.length === VENTANA_MOVIL * 4 && hay;
  const precioDe = (xs: readonly DiaRitmo[]): number | null => { const n = xs.reduce((s, x) => s + totalL(x.termN), 0), q = xs.reduce((s, x) => s + totalL(x.termQ), 0); return n > 0 ? q / n : null; };
  const entradas = comparar(completo ? prom(ult.map(x => x.entradas)) : null, completo ? prom(previos.map(x => x.entradas)) : null);
  const terminadas = comparar(completo ? prom(ult.map(x => totalL(x.termN))) : null, completo ? prom(previos.map(x => totalL(x.termN))) : null);
  const precio = comparar(completo ? precioDe(ult) : null, completo ? precioDe(previos) : null);
  const abiertos = serie.length > 10 ? (() => { const hoy = serie[serie.length - 1].abiertos, hace1 = serie[serie.length - 6].abiertos, hace2 = serie[serie.length - 11].abiertos; return { hoy, hace1, hace2, crece: hoy > hace1 && hace1 > hace2 }; })() : null;

  // Causa principal: la caída más grande, con un piso de 5 %. Terminadas que bajan con entradas estables = cuello de botella.
  const baja = (c: Comparacion): number => (c.cambio !== null && c.cambio < -0.05 ? -c.cambio : 0);
  const be = baja(entradas), bt = baja(terminadas), bp = baja(precio);
  let causa: Causa = 'ninguna';
  if (llega !== true) {
    if (bt > 0 && bt >= bp && be < 0.05) causa = 'cuello';
    else if (be > 0 && be >= bp) causa = 'entradas';
    else if (bp > 0) causa = 'precio';
    else if (bt > 0) causa = 'cuello';
  }
  const rezagoSocio = d.lineas.socio.rezago;
  const causaTexto = causa === 'entradas'
    ? `Causa principal: baja de afluencia. Las entradas de las últimas 2 semanas van en ${n1(entradas.reciente!)} por día hábil contra ${n1(entradas.previo!)} de las 8 anteriores (−${pct(entradas.cambio!)}).${rezagoSocio !== null && rezagoSocio >= 3 ? ` Un socioeconómico tarda ${n1(rezagoSocio)} días (mediana) de ingreso a resultado: lo que no entra hoy falta en la facturación de las próximas semanas.` : ''}`
    : causa === 'cuello'
      ? `Causa principal: cuello de botella operativo. Las terminadas bajaron a ${n1(terminadas.reciente!)} por día hábil (antes ${n1(terminadas.previo!)}, −${pct(terminadas.cambio!)}) con las entradas estables${abiertos?.crece ? `, y los expedientes abiertos vienen creciendo (${abiertos.hace2} → ${abiertos.hace1} → ${abiertos.hoy})` : ''}.`
      : causa === 'precio'
        ? `Causa principal: baja del precio promedio. Cada prueba terminada vale ${k(precio.reciente!)} contra ${k(precio.previo!)} de las 8 semanas anteriores (−${pct(precio.cambio!)}): cambió la mezcla de clientes o de servicios.`
        : llega === false ? 'El ritmo está estable contra las 8 semanas anteriores: la distancia viene de la meta, no de una caída de la operación.' : '';

  const etiquetaModo = modo === 'mes' ? 'la meta de este mes' : 'facturar la meta todos los meses';
  let veredicto: string;
  if (pasoN === null || pasoQ === null) veredicto = 'Sin datos: la Agenda todavía no trae 10 días hábiles de pruebas terminadas para medir el paso actual.';
  else {
    const paso = `Con el paso actual (${n1(pasoN)} pruebas por día, ${k(pasoQ)} por día) terminás el mes en ~${k(produccionEstimada!)} de producción de la Agenda.`;
    if (requeridoQ === null || requeridoN === null) veredicto = `${paso} Sin datos para el ritmo requerido${modo === 'mes' && d.diasRestantes <= 0 ? ': el mes ya no tiene días hábiles por delante' : modo === 'mes' ? ': falta la fracción que se factura dentro del mes (Supuestos)' : ''}.`;
    else if (requeridoQ <= 0) veredicto = `${paso} Para ${etiquetaModo} no hace falta producción nueva: lo ya facturado, lo listo y los recurrentes la cubren. Llegás.`;
    else if (llega) veredicto = `${paso} Para ${etiquetaModo} necesitás ${n1(requeridoN)} por día (${k(requeridoQ)}). Llegás: vas ${n1(pasoN - requeridoN)} pruebas por día arriba.`;
    else veredicto = `${paso} Para ${etiquetaModo} necesitás ${n1(requeridoN)} por día (${k(requeridoQ)}). No llegás: te faltan ${faltanPorDia} pruebas por día.`;
  }

  // Alertas
  const alertas: Alerta[] = [];
  const base3 = (f: (x: DiaRitmo) => number): number | null => (tresMeses.length >= 40 ? prom(tresMeses.map(f)) : null);
  const mmE = hay ? prom(ult.map(x => x.entradas)) : null, e3 = base3(x => x.entradas);
  if (mmE !== null && e3 && mmE < e3 * 0.9) alertas.push({ tipo: 'entradas', texto: `Entradas: el promedio móvil (${n1(mmE)} por día hábil) está ${pct(mmE / e3 - 1)} debajo de su promedio de 3 meses (${n1(e3)}).` });
  const mmT = hay ? prom(ult.map(x => totalL(x.termN))) : null, t3 = base3(x => totalL(x.termN));
  if (mmT !== null && t3 && mmT < t3 * 0.9) alertas.push({ tipo: 'terminadas', texto: `Terminadas: el promedio móvil (${n1(mmT)} por día hábil) está ${pct(mmT / t3 - 1)} debajo de su promedio de 3 meses (${n1(t3)}).` });
  if (abiertos?.crece) alertas.push({ tipo: 'saturacion', texto: `Saturación: los expedientes abiertos (ingresados y sin terminar) crecieron 2 semanas seguidas: ${abiertos.hace2} → ${abiertos.hace1} → ${abiertos.hoy}.` });
  for (const l of LINEAS) {
    const m = d.lineas[l];
    if (m.maxDia && m.maxDiaFecha && ult.length && m.maxDiaFecha >= ult[0].fecha && m.terminadasDesde && m.terminadasDesde < ult[0].fecha) {
      alertas.push({ tipo: 'capacidad', texto: `Capacidad al tope en ${ETIQUETA_LINEA[l].toLowerCase()}: el ${etiquetaDia(m.maxDiaFecha)} se terminaron ${m.maxDia} en un día, el máximo histórico diario.` });
    }
  }

  return { modo, puntos, pasoN, pasoQ, pasoLinea, produccionEstimada, requeridoQ, requeridoN, requeridoLinea, precioMezcla, llega, faltanPorDia, veredicto, causa, causaTexto, entradas, terminadas, precio, abiertos, alertas };
}

// ── Palancas ───────────────────────────────────────────────────────────────────────────────────
export interface Niveles {
  /** 0..1 de lo listo (cola + detalles vivos). */
  facturar_listo: number;
  /** 0..1 de las pruebas sin tarifa. */
  tarifas: number;
  /** 0..1 del potencial de los clientes en caída. */
  recuperar: number;
  /** % de aumento (0.05 = 5 %) sobre las tarifas estancadas o debajo de la mediana. */
  precio: number;
  /** Pruebas extra en el mes, por línea. */
  volumen: PorLinea<number>;
  cliente_nuevo: { n: number; tamano: Tamano; arranque: 'este_mes' | 'proximo_mes' };
}
export const nivelesCero = (): Niveles => ({ facturar_listo: 0, tarifas: 0, recuperar: 0, precio: 0, volumen: { poligrafo: 0, socio: 0, otros: 0 }, cliente_nuevo: { n: 0, tamano: 'mediano', arranque: 'este_mes' } });

export interface VolumenLinea { linea: Linea; baseMes: number | null; capacidad: Valor; capacidadDe: string | null; holgura: number | null; precio: number | null; pedido: number; cuenta: number; exceso: number; monto: number }
export interface ResultadoPalanca {
  id: PalancaId;
  nombre: string;
  tipo: TipoDinero;
  /** Lo máximo que da la palanca con el control al tope (null = sin datos). */
  potencial: number | null;
  monto: number;
  confianza: Nivel3;
  esfuerzo: Esfuerzo;
  ponderado: number;
  /** Qué significa el nivel elegido, en palabras. */
  detalle: string;
  avisos: string[];
  volumen?: VolumenLinea[];
}

const clamp = (x: number, a: number, b: number): number => Math.min(Math.max(Number.isFinite(x) ? x : a, a), b);

export function volumenLineas(d: DatosMeta, s: Supuestos, pedido: PorLinea<number>): VolumenLinea[] {
  return LINEAS.map(linea => {
    const m = d.lineas[linea], cap = capacidadDe(d, s, linea);
    const baseMes = m.terminadasDia === null ? null : m.terminadasDia * d.diasMes;
    const holgura = cap.valor === null || baseMes === null ? null : Math.max(Math.floor(cap.valor - baseMes), 0);
    const pide = Math.max(Math.round(pedido[linea] || 0), 0);
    const cuenta = holgura === null ? 0 : Math.min(pide, holgura);
    return { linea, baseMes, capacidad: cap, capacidadDe: cap.origen === 'medido' ? m.capacidadMesDe : null, holgura, precio: m.precio, pedido: pide, cuenta, exceso: pide - cuenta, monto: m.precio === null ? 0 : r2(cuenta * m.precio) };
  });
}

/** Lo que aporta al mes un cliente nuevo: su facturación mensual prorrateada por los días hábiles que quedan (0 si arranca el mes siguiente). */
export function aporteClienteNuevo(d: DatosMeta, s: Supuestos, c: Niveles['cliente_nuevo']): number {
  const t = clienteNuevoDe(d, s, c.tamano).valor;
  if (t === null || c.arranque !== 'este_mes' || d.diasMes <= 0) return 0;
  return r2(Math.max(Math.round(c.n), 0) * t * (d.diasRestantes / d.diasMes));
}

export function calcularPalancas(d: DatosMeta, base: Base, s: Supuestos, nv: Niveles): ResultadoPalanca[] {
  const arma = (id: PalancaId, potencial: number | null, monto: number, detalle: string, avisos: string[] = [], extra: Partial<ResultadoPalanca> = {}): ResultadoPalanca => ({
    id, nombre: NOMBRE_PALANCA[id], tipo: TIPO_PALANCA[id], potencial: potencial === null ? null : r2(potencial), monto: r2(monto), confianza: s.confianza[id], esfuerzo: s.esfuerzo[id],
    ponderado: r2(monto * PESO_CONFIANZA[s.confianza[id]]), detalle, avisos, ...extra,
  });
  const fl = clamp(nv.facturar_listo, 0, 1), ta = clamp(nv.tarifas, 0, 1), re = clamp(nv.recuperar, 0, 1), pr = clamp(nv.precio, 0, 1);
  const vol = volumenLineas(d, s, nv.volumen);
  const potVol = vol.reduce((x, v) => x + (v.holgura !== null && v.precio !== null ? v.holgura * v.precio : 0), 0);
  const tam = clienteNuevoDe(d, s, nv.cliente_nuevo.tamano);
  const cn = aporteClienteNuevo(d, s, nv.cliente_nuevo);
  return [
    arma('facturar_listo', base.listo, base.listo * fl, `${Math.round(fl * 100)} % de lo listo: ${d.cola.pruebas} pruebas en la cola (${k(d.cola.total)}) y ${d.detallesVivos.lista.length} detalles vivos (${k(d.detallesVivos.total)}).`,
      ['Dinero de timing: adelanta un ingreso que ya se produjo, no crea uno nuevo. Pasa una vez.']),
    arma('tarifas', d.sinTarifa.pruebas ? d.sinTarifa.monto : 0, d.sinTarifa.monto * ta, `${Math.round(ta * 100)} % de las ${d.sinTarifa.pruebas} pruebas sin tarifa, al precio promedio de su servicio y categoría.`,
      d.sinTarifa.sinReferencia ? [`${d.sinTarifa.sinReferencia} prueba(s) sin precio de referencia para su servicio: sin datos, no suman.`] : []),
    arma('recuperar', d.enCaida.clientes.length ? d.enCaida.potencial : (d.prom12 === null ? null : 0), d.enCaida.potencial * re, `Recuperar el ${Math.round(re * 100)} % de lo que dejaron de facturar ${d.enCaida.clientes.length} clientes (promedio de 3 meses debajo del 60 % de su promedio de 12).`,
      d.prom12 === null ? ['Sin datos: hacen falta 12 meses de facturación para medir la caída.'] : []),
    arma('precio', d.tarifas.baseMes * s.topePrecio, d.tarifas.baseMes * pr, `+${(pr * 100).toLocaleString('en-US', { maximumFractionDigits: 1 })} % a ${d.tarifas.candidatas.length} tarifas estancadas o debajo de la mediana (${k(d.tarifas.baseMes)} al mes a precio de hoy).`,
      ['Simulado a volumen constante: un aumento puede reducir volumen.', 'Simular no cambia tarifas: el cambio se hace en el tarifario.']),
    arma('volumen', vol.some(v => v.holgura !== null) ? potVol : null, vol.reduce((x, v) => x + v.monto, 0), vol.filter(v => v.pedido > 0).map(v => `+${v.cuenta} ${ETIQUETA_LINEA[v.linea].toLowerCase()}`).join(', ') || 'Sin pruebas extra.',
      vol.filter(v => v.exceso > 0).map(v => `${ETIQUETA_LINEA[v.linea]}: ${v.exceso} prueba(s) pasan de la capacidad (${v.capacidad.valor === null ? 'sin datos' : `${Math.round(v.capacidad.valor)} al mes`}): requiere más capacidad, no suman.`), { volumen: vol }),
    arma('cliente_nuevo', tam.valor, cn, tam.valor === null ? 'Sin datos del tamaño típico de un cliente.' : `${Math.max(Math.round(nv.cliente_nuevo.n), 0)} cliente(s) ${nv.cliente_nuevo.tamano}(s) de ${k(tam.valor)} al mes, ${nv.cliente_nuevo.arranque === 'este_mes' ? `desde hoy (${d.diasRestantes} de ${d.diasMes} días hábiles)` : 'desde el mes siguiente'}.`,
      ['Supuesto: no sale de una lista de clientes, es el tamaño típico de un cliente con factura en 3 o más de los últimos 12 meses.', ...(nv.cliente_nuevo.arranque === 'proximo_mes' && nv.cliente_nuevo.n > 0 ? ['Arranca el mes siguiente: no suma a la meta de este mes.'] : [])]),
  ];
}

// ── Escenarios ─────────────────────────────────────────────────────────────────────────────────
export type EscenarioId = 'rapido' | 'precio' | 'crecimiento' | 'propio';
export const NOMBRE_ESCENARIO: Record<EscenarioId, string> = { rapido: 'Rápido', precio: 'Precio', crecimiento: 'Crecimiento', propio: 'Escenario propio' };
export interface Escenario {
  id: EscenarioId;
  nombre: string;
  niveles: Niveles;
  palancas: ResultadoPalanca[];
  timing: number;
  recurrente: number;
  total: number;
  ponderado: number;
  /** Piso + palancas. */
  proyectado: number;
  proyectadoPonderado: number;
  /** meta − proyectado (≤ 0 = meta cubierta). */
  restante: number;
  restantePonderado: number;
  resumen: string;
}

export function armarEscenario(id: EscenarioId, d: DatosMeta, base: Base, s: Supuestos, niveles: Niveles): Escenario {
  const palancas = calcularPalancas(d, base, s, niveles);
  const de = (t: TipoDinero) => r2(palancas.filter(p => p.tipo === t).reduce((x, p) => x + p.monto, 0));
  const timing = de('timing'), recurrente = de('recurrente'), total = r2(timing + recurrente), ponderado = r2(palancas.reduce((x, p) => x + p.ponderado, 0));
  const proyectado = r2(base.piso + total), proyectadoPonderado = r2(base.piso + ponderado);
  const e: Escenario = { id, nombre: NOMBRE_ESCENARIO[id], niveles, palancas, timing, recurrente, total, ponderado, proyectado, proyectadoPonderado, restante: r2(base.meta - proyectado), restantePonderado: r2(base.meta - proyectadoPonderado), resumen: '' };
  e.resumen = resumenEscenario(d, base, e);
  return e;
}

const lista = (xs: readonly string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);

/** Resumen en texto, por plantilla (sin IA). */
export function resumenEscenario(d: DatosMeta, base: Base, e: Escenario): string {
  if (base.faltante <= 0) return `Para llegar a ${k(base.meta)} no falta nada: lo ya facturado, la producción esperada y los recurrentes suman ${k(base.piso)}.`;
  const frases = e.palancas.filter(p => p.monto > 0).map(p => {
    const q = k(p.monto);
    if (p.id === 'facturar_listo') return `${q} salen de facturar lo listo (una vez)`;
    if (p.id === 'tarifas') return `${q} de cargar ${d.sinTarifa.pruebas} tarifas`;
    if (p.id === 'recuperar') { const top = d.enCaida.clientes.slice(0, 3).map(c => c.cliente); return `${q} de recuperar a ${d.enCaida.clientes.length > 3 ? `${top.join(', ')} y ${d.enCaida.clientes.length - 3} más` : lista(top)}`; }
    if (p.id === 'precio') return `${q} de subir ${(e.niveles.precio * 100).toLocaleString('en-US', { maximumFractionDigits: 1 })} % el precio a ${d.tarifas.candidatas.length} tarifas`;
    if (p.id === 'volumen') return `${q} de subir volumen (${p.detalle})`;
    return `${q} de ${Math.round(e.niveles.cliente_nuevo.n)} cliente(s) nuevo(s)`;
  });
  const cabeza = `Para llegar a ${k(base.meta)} te faltan ${k(base.faltante)}`;
  if (!frases.length) return `${cabeza} y este escenario todavía no mueve ninguna palanca.`;
  const cierre = e.restante <= 0
    ? `Con eso la meta queda cubierta${e.restante < 0 ? ` (sobran ${k(-e.restante)})` : ''}.`
    : `Aún faltan ${k(e.restante)}.`;
  const mezcla = e.timing > 0
    ? `Lo recurrente cubre ${k(e.recurrente)}; ${e.recurrente >= base.faltante ? 'la meta no depende de adelantar facturación' : 'el resto depende de adelantar facturación'}.`
    : `Todo es recurrente (${k(e.recurrente)}).`;
  return `${cabeza}: ${lista(frases)}. ${mezcla} ${cierre} Ponderado por confianza: ${k(e.ponderado)} de ${k(e.total)}.`;
}

/** Los tres escenarios ya armados, recalculados contra lo que falta. */
export function escenariosArmados(d: DatosMeta, base: Base, s: Supuestos): Escenario[] {
  const rapidoNv: Niveles = { ...nivelesCero(), facturar_listo: 1, tarifas: 1, recuperar: 0.5 };
  const rapido = armarEscenario('rapido', d, base, s, rapidoNv);
  const falta = Math.max(rapido.restante, 0);

  // Precio: el aumento mínimo (en pasos de 0.5 %) que cubre lo que falta, hasta el tope.
  const tope = clamp(s.topePrecio, 0, 1);
  const necesario = d.tarifas.baseMes > 0 ? Math.ceil((falta / d.tarifas.baseMes) * 200) / 200 : 0;
  const precio = armarEscenario('precio', d, base, s, { ...rapidoNv, precio: falta > 0 ? Math.min(necesario, tope) : 0 });

  // Crecimiento: volumen hasta la capacidad y los clientes nuevos (medianos, hasta 5) que hagan falta.
  const hol = volumenLineas(d, s, { poligrafo: 0, socio: 0, otros: 0 });
  const volumen = { poligrafo: 0, socio: 0, otros: 0 } as PorLinea<number>;
  for (const v of hol) volumen[v.linea] = v.holgura ?? 0;
  const conVolumen = armarEscenario('crecimiento', d, base, s, { ...rapidoNv, volumen });
  const uno = aporteClienteNuevo(d, s, { n: 1, tamano: 'mediano', arranque: 'este_mes' });
  const n = uno > 0 ? clamp(Math.ceil(Math.max(conVolumen.restante, 0) / uno), 1, 5) : 1;
  const crecimiento = armarEscenario('crecimiento', d, base, s, { ...rapidoNv, volumen, cliente_nuevo: { n, tamano: 'mediano', arranque: 'este_mes' } });
  return [rapido, precio, crecimiento];
}

// ── Plan del mes ───────────────────────────────────────────────────────────────────────────────
export interface AccionPlan {
  id?: string;
  palanca: PalancaId;
  nombre: string;
  tipo: TipoDinero;
  montoObjetivo: number;
  confianza: Nivel3;
  responsable: string;
  fechaLimite: string | null;
  /** Claves de cliente (NIT o `c:<id>`) cuya facturación del mes mide el avance. Vacío = no se puede medir. */
  clientes: string[];
  detalle: string;
  hecha?: boolean;
}
export interface PlanMes { id?: string; mes: string; escenario: EscenarioId; nombre: string; metaSinIva: number; resumen: string; niveles: Niveles; acciones: AccionPlan[]; creadoPor?: string; actualizado?: string }

/** Los clientes de la lista accionable de cada palanca (los que mide el avance). */
export function clientesDePalanca(d: DatosMeta, id: PalancaId): string[] {
  const unicos = (xs: (string | null)[]): string[] => [...new Set(xs.filter((x): x is string => !!x))];
  if (id === 'facturar_listo') return unicos([...d.cola.clientes.map(c => c.nit), ...d.detallesVivos.lista.map(x => x.nit)]);
  if (id === 'tarifas') return unicos(d.sinTarifa.grupos.map(g => g.nit));
  if (id === 'recuperar') return unicos(d.enCaida.clientes.map(c => c.clave));
  if (id === 'precio') return unicos(d.tarifas.candidatas.map(t => t.nit));
  return [];
}

/** Cada palanca elegida (monto > 0) pasa a ser una acción con responsable y fecha. */
export function planDesdeEscenario(d: DatosMeta, base: Base, e: Escenario, nombre?: string): PlanMes {
  return {
    mes: d.mes, escenario: e.id, nombre: (nombre ?? '').trim() || `${e.nombre} · ${etiquetaMes(d.mes)}`, metaSinIva: base.meta, resumen: e.resumen, niveles: e.niveles,
    acciones: e.palancas.filter(p => p.monto > 0).map(p => ({ palanca: p.id, nombre: p.nombre, tipo: p.tipo, montoObjetivo: p.monto, confianza: p.confianza, responsable: '', fechaLimite: null, clientes: clientesDePalanca(d, p.id), detalle: p.detalle })),
  };
}

export interface AvanceAccion { accion: AccionPlan; facturado: number | null; pct: number | null }
/** Avance real de cada acción: lo facturado en el mes a los clientes de su lista (null = sin lista, no se puede medir). */
export function avancePlan(plan: PlanMes, facturadoPorClave: Readonly<Record<string, number>>): AvanceAccion[] {
  return plan.acciones.map(accion => {
    if (!accion.clientes.length) return { accion, facturado: null, pct: null };
    const facturado = r2(accion.clientes.reduce((x, c) => x + (facturadoPorClave[c] ?? 0), 0));
    return { accion, facturado, pct: accion.montoObjetivo > 0 ? facturado / accion.montoObjetivo : null };
  });
}

export function validarPlan(p: PlanMes): string | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.mes)) return 'Mes inválido.';
  if (!(p.metaSinIva > 0)) return 'El plan necesita una meta mayor que cero.';
  if (!p.acciones.length) return 'El escenario no mueve ninguna palanca: no hay acciones que guardar.';
  for (const a of p.acciones) {
    if (!PALANCAS.includes(a.palanca)) return `Palanca desconocida: ${a.palanca}.`;
    if (!a.responsable.trim()) return `Falta el responsable de «${a.nombre}».`;
    if (!a.fechaLimite || !/^\d{4}-\d{2}-\d{2}$/.test(a.fechaLimite)) return `Falta la fecha de «${a.nombre}».`;
  }
  return null;
}
