/**
 * META · RESUMEN EJECUTIVO CON IA (039) · El paquete de hechos — PURO (sin IO).
 *
 * La IA no calcula nada: redacta sobre este paquete. `armarHechos` reusa el cálculo del 038 (prepararDatos, calcularBase,
 * calcularRitmo, calcularPalancas, escenariosArmados: solo los LEE) y lo aplana en una lista de hechos donde cada uno
 * tiene `id`, valor, unidad, período y fuente. Lo único que se calcula acá y no está en /meta es la FACTIBILIDAD
 * HISTÓRICA (cuántos días hábiles se alcanzó el ritmo requerido, cuántos meses se facturó la meta) y la concentración
 * en los 5 clientes principales.
 *
 * Convenciones: montos en quetzales SIN IVA, redondeados al quetzal; ritmos con un decimal; porcentajes de 0 a 100 con
 * un decimal. Lo que no se puede medir va con valor `null` («sin datos»), nunca 0.
 */
import { etiquetaDia, etiquetaMes, habilDe, listaHabiles, mesDe, sumarDias, sumarMeses } from './calendario';
import { ETIQUETA_LINEA, LINEAS, VENTANA_MOVIL, percentil, prepararDatos, type CrudoMeta, type DatosMeta, type Linea } from './datos';
import {
  NOMBRE_ESCENARIO, NOMBRE_PALANCA, PALANCAS, PESO_CONFIANZA, calcularBase, calcularRitmo, capacidadDe, clienteNuevoDe, escenariosArmados, etiquetaFraccion, supuestosPorDefecto, volumenLineas,
  type Base, type Escenario, type Niveles, type PalancaId, type Ritmo, type Supuestos,
} from './escenarios';

export const VERSION_HECHOS = 1;
/** Un ritmo o una meta es «frecuente» si se alcanzó en el 25 % o más de los días (o meses) con datos. */
export const UMBRAL_FRECUENTE = 0.25;
export type Factibilidad = 'frecuente' | 'alguna_vez' | 'nunca' | 'sin_datos';
export type EscenarioArmado = 'rapido' | 'precio' | 'crecimiento';
export const ESCENARIOS_ARMADOS: readonly EscenarioArmado[] = ['rapido', 'precio', 'crecimiento'];

export interface Hecho {
  id: string;
  /** Qué es, en palabras (con el nombre del cliente o de la línea cuando aplica). */
  etiqueta: string;
  valor: number | string | null;
  unidad: string;
  periodo: string;
  fuente: string;
}

export interface PaqueteHechos {
  version: number;
  mes: string;
  meta: number;
  /** Día de los datos (hoy en Guatemala al generar). */
  hoy: string;
  hechos: Hecho[];
  /** Los niveles de cada escenario armado: «Usar como escenario» los carga en el escenario propio. */
  niveles: Record<EscenarioArmado, Niveles>;
}

const q0 = (x: number | null | undefined): number | null => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x));
const d1 = (x: number | null | undefined): number | null => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const pc = (x: number | null | undefined): number | null => d1(x === null || x === undefined ? null : x * 100);

export const etiquetaFactibilidad = (veces: number, total: number): Factibilidad => (total <= 0 ? 'sin_datos' : veces <= 0 ? 'nunca' : veces / total >= UMBRAL_FRECUENTE ? 'frecuente' : 'alguna_vez');

// ── Factibilidad histórica ─────────────────────────────────────────────────────────────────────
export interface HistoriaDiaria { desde: string | null; hasta: string | null; dias: { fecha: string; terminadas: number }[] }

/**
 * Terminadas cobrables por día hábil COMPLETO (hasta ayer), desde que las líneas principales tienen datos sostenidos en
 * la Agenda. Sale de las pruebas crudas (toda la historia, no solo los 110 días de la gráfica) con la misma regla del
 * 038: pruebas `cobra` con fecha de resultado, de expedientes no excluidos; el trabajo de un sábado cuenta en el viernes.
 * Líneas principales = las que aportan el 10 % o más del paso actual: una línea chica que recién entra a la Agenda no
 * recorta la historia de las demás.
 */
export function historiaDiaria(crudo: CrudoMeta, d: DatosMeta, ritmo: Ritmo): HistoriaDiaria {
  const conDatos = LINEAS.filter(l => d.lineas[l].terminadasDesde !== null);
  if (!conDatos.length) return { desde: null, hasta: null, dias: [] };
  const paso = conDatos.reduce((s, l) => s + ritmo.pasoLinea[l].n, 0);
  const principales = conDatos.filter(l => paso > 0 && ritmo.pasoLinea[l].n / paso >= 0.1);
  const desde = (principales.length ? principales : conDatos).map(l => d.lineas[l].terminadasDesde!).sort().slice(-1)[0];
  const hasta = sumarDias(crudo.hoy, -1);
  const porDia = new Map<string, number>();
  for (const p of crudo.pruebas) {
    if (p.excluida || p.situacion !== 'cobra' || !p.resultado) continue;
    const f = habilDe(p.resultado);
    porDia.set(f, (porDia.get(f) ?? 0) + 1);
  }
  const dias = desde <= hasta ? listaHabiles(desde, hasta).map(fecha => ({ fecha, terminadas: porDia.get(fecha) ?? 0 })) : [];
  return { desde, hasta: dias.length ? dias[dias.length - 1].fecha : null, dias };
}

/** % de la facturación de los 12 meses anteriores al mes de la meta que viene de los 5 clientes principales. */
export function concentracionTop5(crudo: CrudoMeta, mes: string): { pct: number | null; clientes: string[]; total: number } {
  const m12 = new Set(Array.from({ length: 12 }, (_, i) => sumarMeses(mes, -1 - i)));
  const porClave = new Map<string, { cliente: string; q: number }>();
  let total = 0;
  for (const f of crudo.facturas) {
    if (!m12.has(mesDe(f.fecha))) continue;
    total += f.subtotal;
    const k = f.clave || `sin:${f.cliente}`;
    const a = porClave.get(k) ?? porClave.set(k, { cliente: f.cliente, q: 0 }).get(k)!;
    a.q += f.subtotal;
  }
  const top = [...porClave.values()].sort((a, b) => b.q - a.q).slice(0, 5);
  return { pct: total > 0 ? top.reduce((s, c) => s + c.q, 0) / total : null, clientes: top.map(c => c.cliente), total };
}

// ── El paquete ─────────────────────────────────────────────────────────────────────────────────
export interface CalculoMeta { datos: DatosMeta; base: Base; ritmoMes: Ritmo; ritmoSostenible: Ritmo; escenarios: Escenario[] }

/** El mismo cálculo que hace la pantalla /meta con los supuestos dados (por defecto, lo medido). */
export function calcularMeta(crudo: CrudoMeta, mes: string, meta: number, sup: Supuestos = supuestosPorDefecto()): CalculoMeta {
  const datos = prepararDatos(crudo, mes), base = calcularBase(datos, meta, sup);
  return { datos, base, ritmoMes: calcularRitmo(datos, base, 'mes'), ritmoSostenible: calcularRitmo(datos, base, 'sostenible'), escenarios: escenariosArmados(datos, base, sup) };
}

export function armarHechos(crudo: CrudoMeta, mes: string, meta: number, sup: Supuestos = supuestosPorDefecto()): PaqueteHechos {
  const { datos: d, base: b, ritmoMes: rm, ritmoSostenible: rs, escenarios } = calcularMeta(crudo, mes, meta, sup);
  const hechos: Hecho[] = [];
  const mesTxt = etiquetaMes(mes), hoyTxt = `al ${etiquetaDia(d.hoy)}`;
  const ventana = `${etiquetaMes(d.ventana.meses[0])} a ${etiquetaDia(d.ventana.hasta)}`;
  const ult10 = `últimos ${VENTANA_MOVIL} días hábiles ${hoyTxt}`;
  const h = (id: string, etiqueta: string, valor: number | string | null, unidad: string, periodo: string, fuente: string) => { hechos.push({ id, etiqueta, valor, unidad, periodo, fuente }); };
  const origen = (o: 'medido' | 'editado' | 'sin_datos'): string => (o === 'editado' ? 'supuesto editado a mano' : o === 'sin_datos' ? 'sin datos' : 'medido');

  // Meta y proyección
  h('meta.monto', `Meta de facturación de ${mesTxt}, sin IVA`, q0(meta), 'Q', mesTxt, 'meta escrita por el usuario');
  h('base.facturado', 'A · Ya facturado en el mes', q0(b.facturado), 'Q', `${mesTxt} ${hoyTxt}`, `${d.facturado.facturas} facturas emitidas (subtotal, sin anuladas)`);
  h('base.listo', 'B · Listo para facturar (cola de Por facturar + detalles vivos). Es dinero de TIMING: ya se produjo, facturarlo adelanta el ingreso y pasa una sola vez', q0(b.listo), 'Q', hoyTxt, 'Por facturar');
  h('base.cola', 'Cola de Por facturar', q0(b.cola), 'Q', hoyTxt, `${d.cola.pruebas} pruebas con precio de ${d.cola.clientes.length} clientes`);
  h('base.detalles_vivos', 'Detalles vivos (borrador, enviados, con observaciones o aprobados)', q0(b.detallesVivos), 'Q', hoyTxt, `${d.detallesVivos.lista.length} detalles`);
  h('base.produccion_esperada', 'C · Producción esperada del resto del mes que se factura dentro del mes', q0(b.produccion), 'Q', `resto de ${mesTxt}`, 'terminadas por día hábil × días hábiles restantes × precio × fracción facturada en el mes');
  h('base.recurrentes', 'D · Recurrentes fuera de la Agenda (TalentTrackAI, administrativo y lo demás). Se repite todos los meses', q0(b.recurrentes.valor), 'Q/mes', ventana, `promedio por centro de costo · ${origen(b.recurrentes.origen)}`);
  h('base.proyeccion', 'Proyección = A + B + C + D (si no se hace nada distinto)', q0(b.proyeccion), 'Q', mesTxt, 'cálculo de /meta');
  h('base.brecha', 'Brecha = meta − proyección (lo que falta aun facturando todo lo listo)', q0(Math.max(b.brecha, 0)), 'Q', mesTxt, 'cálculo de /meta');
  if (b.brecha < 0) h('base.excedente', 'La proyección pasa la meta por', q0(-b.brecha), 'Q', mesTxt, 'cálculo de /meta');
  h('base.piso', 'Piso = A + C + D (la proyección sin facturar lo listo)', q0(b.piso), 'Q', mesTxt, 'cálculo de /meta');
  h('base.falta_sin_listo', 'Meta − piso (lo que falta si no se factura lo listo)', q0(Math.max(b.faltante, 0)), 'Q', mesTxt, 'cálculo de /meta');
  h('base.avance_pct', 'Avance: facturado del mes ÷ meta', pc(b.avance), '%', `${mesTxt} ${hoyTxt}`, 'cálculo de /meta');
  h('base.dias_habiles_mes', 'Días hábiles del mes', d.diasMes, 'días hábiles', mesTxt, 'lunes a viernes sin feriados');
  h('base.dias_habiles_restantes', 'Días hábiles que quedan del mes', d.diasRestantes, 'días hábiles', `${mesTxt} después del ${etiquetaDia(d.hoy)}`, 'lunes a viernes sin feriados');
  // «Facturación necesaria por día» (meta − facturado ÷ días) NO va en el paquete: se confunde con el ritmo de producción requerido.
  const ef = etiquetaFraccion(d);
  h('sup.fraccion_pct', `Fracción de la producción que se factura dentro del mismo mes${b.fraccion.origen === 'medido' && ef ? ` (${ef.texto})` : ''}`, pc(b.fraccion.valor), '%', d.fraccion.meses.map(m => etiquetaMes(m.mes)).join(', ') || 'sin meses medidos', origen(b.fraccion.origen));
  h('sup.fraccion_meses_medidos', 'Meses con los que se midió la fracción (menos de 3 = confianza baja)', d.fraccion.mesesMedidos, 'meses', 'histórico', 'cálculo de /meta');
  h('sup.fraccion_confianza', 'Confianza de la fracción facturada en el mes', b.fraccion.origen === 'editado' ? 'editada a mano' : ef ? (ef.baja ? 'baja' : 'normal') : 'sin datos', 'etiqueta', 'histórico', 'cálculo de /meta');

  // Ritmo
  h('ritmo.actual.pruebas_dia', 'Ritmo actual: pruebas terminadas cobrables por día hábil (promedio móvil)', d1(rm.pasoN), 'pruebas/día', ult10, 'Agenda');
  h('ritmo.actual.q_dia', 'Ritmo actual en quetzales por día hábil (promedio móvil)', q0(rm.pasoQ), 'Q/día', ult10, 'Agenda');
  h('ritmo.precio_promedio', 'Precio promedio por prueba terminada', q0(rm.precioMezcla), 'Q/prueba', ult10, 'Agenda');
  for (const l of LINEAS) {
    const m = d.lineas[l], hay = m.terminadasDesde !== null, n = ETIQUETA_LINEA[l];
    h(`ritmo.actual.${l}.pruebas_dia`, `Ritmo actual de ${n}: terminadas cobrables por día hábil`, hay ? d1(rm.pasoLinea[l].n) : null, 'pruebas/día', ult10, 'Agenda');
    h(`ritmo.actual.${l}.q_dia`, `Ritmo actual de ${n} en quetzales por día hábil`, hay ? q0(rm.pasoLinea[l].q) : null, 'Q/día', ult10, 'Agenda');
    h(`ritmo.promedio3m.${l}.pruebas_dia`, `Promedio de 3 meses de ${n}: terminadas cobrables por día hábil`, d1(m.terminadasDia), 'pruebas/día', ventana, 'Agenda');
    h(`ritmo.precio.${l}`, `Precio promedio por prueba de ${n}`, q0(m.precio), 'Q/prueba', ventana, 'Agenda');
    h(`cobertura.${l}`, `${n}: la Agenda tiene datos sostenidos de terminadas desde`, m.terminadasDesde ? etiquetaDia(m.terminadasDesde, '0000') : null, 'fecha', 'histórico', 'Agenda');
  }
  for (const [modo, r, nombre] of [['mes', rm, 'para llegar a la meta ESTE MES'], ['sostenible', rs, 'SOSTENIBLE (para facturar la meta todos los meses, sin depender de la cola acumulada)']] as const) {
    h(`ritmo.requerido.${modo}.pruebas_dia`, `Ritmo requerido ${nombre}: pruebas terminadas por día hábil`, d1(r.requeridoN), 'pruebas/día', modo === 'mes' ? `resto de ${mesTxt}` : 'cada mes', modo === 'mes' ? '(meta − facturado − listo − recurrentes) ÷ días hábiles restantes ÷ fracción ÷ precio promedio' : '(meta − recurrentes) ÷ días hábiles del mes ÷ precio promedio');
    h(`ritmo.requerido.${modo}.q_dia`, `Ritmo requerido ${nombre}: quetzales de producción por día hábil`, q0(r.requeridoQ), 'Q/día', modo === 'mes' ? `resto de ${mesTxt}` : 'cada mes', 'cálculo de /meta');
    h(`ritmo.faltan.${modo}.pruebas_dia`, `Pruebas por día que faltan sobre el ritmo actual (${modo === 'mes' ? 'este mes' : 'sostenible'}; 0 = el ritmo actual alcanza)`, r.faltanPorDia, 'pruebas/día', ult10, 'cálculo de /meta');
  }
  h('ritmo.produccion_cierre', 'Producción de la Agenda con la que cierra el mes al ritmo actual', q0(rm.produccionEstimada), 'Q', mesTxt, 'cálculo de /meta');
  h('ritmo.causa', 'Causa principal de la distancia entre el ritmo actual y el requerido', rm.causa === 'entradas' ? 'baja de entradas (afluencia)' : rm.causa === 'cuello' ? 'cuello de botella operativo' : rm.causa === 'precio' ? 'baja del precio promedio' : 'ninguna caída: el ritmo está estable, la distancia viene de la meta', 'texto', ult10, 'cálculo de /meta');
  h('entradas.ultimas_2_semanas', 'Entradas (expedientes nuevos) por día hábil, últimas 2 semanas', d1(rm.entradas.reciente), 'expedientes/día', ult10, 'Agenda');
  h('entradas.8_semanas_previas', 'Entradas por día hábil, las 8 semanas anteriores', d1(rm.entradas.previo), 'expedientes/día', 'los 40 días hábiles anteriores', 'Agenda');
  h('entradas.cambio_pct', 'Cambio de las entradas: últimas 2 semanas contra las 8 anteriores (negativo = bajaron)', pc(rm.entradas.cambio), '%', ult10, 'Agenda');
  for (const m of d.mesesRitmo) h(`entradas.mes.${m.mes}`, `Entradas por día hábil en ${etiquetaMes(m.mes)}`, d1(m.entradasDia), 'expedientes/día', etiquetaMes(m.mes), 'Agenda');
  for (const m of d.mesesRitmo) h(`produccion.mes.${m.mes}`, `Producción de la Agenda en ${etiquetaMes(m.mes)}`, q0(m.produccionQ), 'Q', etiquetaMes(m.mes), 'Agenda');

  // Factibilidad histórica
  const hist = historiaDiaria(crudo, d, rm);
  const valores = hist.dias.map(x => x.terminadas), total = valores.length;
  const periodoHist = total ? `${etiquetaDia(hist.desde!)} a ${etiquetaDia(hist.hasta!)} (${total} días hábiles completos)` : 'sin datos';
  const max = total ? hist.dias.reduce((a, x) => (x.terminadas > a.terminadas ? x : a), hist.dias[0]) : null;
  h('hist.dias_con_datos', 'Días hábiles completos con datos de terminadas cobrables', total || null, 'días hábiles', periodoHist, 'Agenda');
  h('hist.max_dia', 'Máximo histórico de terminadas cobrables en un día hábil', max ? max.terminadas : null, 'pruebas/día', periodoHist, 'Agenda');
  h('hist.max_dia_fecha', 'Fecha del máximo histórico diario', max ? etiquetaDia(max.fecha) : null, 'fecha', periodoHist, 'Agenda');
  h('hist.mediana_dia', 'Mediana de terminadas cobrables por día hábil', total ? d1(percentil(valores, 0.5)) : null, 'pruebas/día', periodoHist, 'Agenda');
  h('hist.p90_dia', 'Percentil 90 de terminadas cobrables por día hábil (un día muy bueno)', total ? d1(percentil(valores, 0.9)) : null, 'pruebas/día', periodoHist, 'Agenda');
  for (const [modo, r] of [['mes', rm], ['sostenible', rs]] as const) {
    const req = r.requeridoN, veces = req === null ? null : valores.filter(v => v >= req - 1e-9).length;
    const et: Factibilidad = req === null || veces === null ? 'sin_datos' : req <= 0 ? 'frecuente' : etiquetaFactibilidad(veces, total);
    h(`fact.ritmo.${modo}.dias_alcanzado`, `Días hábiles en que se alcanzó el ritmo requerido ${modo === 'mes' ? 'de este mes' : 'sostenible'}`, total ? veces : null, 'días hábiles', periodoHist, 'Agenda');
    h(`fact.ritmo.${modo}.etiqueta`, `Factibilidad histórica del ritmo requerido ${modo === 'mes' ? 'de este mes' : 'sostenible'}`, et, 'etiqueta', periodoHist, 'frecuente = 25 % o más de los días; alguna_vez; nunca');
  }
  const meses = d.historia.filter(x => x.q > 0), alcanz = meses.filter(x => x.q >= meta).length;
  const mejor = meses.length ? meses.reduce((a, x) => (x.q > a.q ? x : a), meses[0]) : null;
  const periodoMeses = meses.length ? `${etiquetaMes(meses[0].mes)} a ${etiquetaMes(meses[meses.length - 1].mes)} (${meses.length} meses con facturación)` : 'sin datos';
  h('fact.meta.meses_con_datos', 'Meses con facturación en la historia reciente', meses.length || null, 'meses', periodoMeses, 'facturas emitidas');
  h('fact.meta.meses_alcanzado', 'Meses en que se facturó la meta o más', meses.length ? alcanz : null, 'meses', periodoMeses, 'facturas emitidas');
  h('fact.meta.mejor_mes', 'Mejor mes de facturación', mejor ? etiquetaMes(mejor.mes) : null, 'mes', periodoMeses, 'facturas emitidas');
  h('fact.meta.mejor_mes_monto', 'Facturación del mejor mes', mejor ? q0(mejor.q) : null, 'Q', periodoMeses, 'facturas emitidas');
  h('fact.meta.etiqueta', 'Factibilidad histórica de la meta en quetzales', meta > 0 ? etiquetaFactibilidad(alcanz, meses.length) : 'sin_datos', 'etiqueta', periodoMeses, 'frecuente = 25 % o más de los meses; alguna_vez; nunca');

  // Palancas (al máximo de cada una) y su top 5 accionable
  const porId = new Map(escenarios[0].palancas.map(p => [p.id, p]));
  for (const id of PALANCAS) {
    const p = porId.get(id)!;
    const tipo = p.tipo === 'timing' ? 'TIMING: adelanta ingreso, no lo repite' : 'RECURRENTE: se repite cada mes';
    h(`pal.${id}.nominal`, `Palanca «${NOMBRE_PALANCA[id]}» al máximo (${tipo})`, q0(p.potencial), 'Q', mesTxt, 'cálculo de /meta');
    h(`pal.${id}.ponderado`, `Palanca «${NOMBRE_PALANCA[id]}» al máximo, ponderada por confianza ${p.confianza} (${Math.round(PESO_CONFIANZA[p.confianza] * 100)} %)`, p.potencial === null ? null : q0(p.potencial * PESO_CONFIANZA[p.confianza]), 'Q', mesTxt, 'cálculo de /meta');
    h(`pal.${id}.tipo`, `Tipo de dinero de «${NOMBRE_PALANCA[id]}»`, p.tipo, 'etiqueta', '—', 'definición de la palanca');
    h(`pal.${id}.confianza`, `Confianza y esfuerzo de «${NOMBRE_PALANCA[id]}»`, `confianza ${p.confianza}, esfuerzo ${p.esfuerzo}`, 'etiqueta', '—', 'supuesto de /meta');
  }
  d.cola.clientes.slice(0, 5).forEach((c, i) => h(`listo.${i + 1}.monto`, `Listo para facturar de ${c.cliente} (${c.pruebas} pruebas)`, q0(c.monto), 'Q', hoyTxt, 'Por facturar'));
  h('pal.tarifas.pruebas', 'Pruebas en la cola sin tarifa cargada', d.sinTarifa.pruebas, 'pruebas', hoyTxt, 'Por facturar');
  d.sinTarifa.grupos.slice(0, 5).forEach((g, i) => h(`sin_tarifa.${i + 1}.monto`, `Sin tarifa: ${g.cliente} · ${g.servicio}${g.categoria ? ` ${g.categoria}` : ''} (${g.pruebas} pruebas, al precio de referencia)`, q0(g.monto), 'Q', hoyTxt, 'Por facturar y tarifario'));
  h('pal.recuperar.clientes', 'Clientes en caída (promedio de 3 meses debajo del 60 % de su promedio de 12)', d.prom12 === null ? null : d.enCaida.clientes.length, 'clientes', 'últimos 12 meses', 'facturas emitidas');
  d.enCaida.clientes.slice(0, 5).forEach((c, i) => {
    h(`caida.${i + 1}.prom12`, `Cliente en caída ${c.cliente}: promedio mensual de 12 meses`, q0(c.prom12), 'Q/mes', 'últimos 12 meses', 'facturas emitidas');
    h(`caida.${i + 1}.prom3`, `Cliente en caída ${c.cliente}: promedio mensual de los últimos 3 meses`, q0(c.prom3), 'Q/mes', 'últimos 3 meses', 'facturas emitidas');
    h(`caida.${i + 1}.potencial`, `Cliente en caída ${c.cliente}: lo que dejó de facturar al mes`, q0(c.potencial), 'Q/mes', 'últimos 12 meses', 'facturas emitidas');
  });
  h('pal.precio.tarifas', 'Tarifas estancadas o debajo de la mediana de su servicio, con volumen', d.tarifas.candidatas.length, 'tarifas', ventana, 'tarifario y Agenda');
  h('pal.precio.base_mes', 'Lo que facturan al mes esas tarifas a precio de hoy', q0(d.tarifas.baseMes), 'Q/mes', ventana, 'tarifario y Agenda');
  h('pal.precio.mas_5', 'Impacto de subirles 5 % (a volumen constante: un aumento puede reducir volumen)', q0(d.tarifas.baseMes * 0.05), 'Q/mes', mesTxt, 'cálculo de /meta');
  h('pal.precio.mas_10', 'Impacto de subirles 10 % (a volumen constante: un aumento puede reducir volumen)', q0(d.tarifas.baseMes * 0.1), 'Q/mes', mesTxt, 'cálculo de /meta');
  h('sup.tope_precio_pct', 'Tope del aumento de precio del escenario «Precio»', pc(sup.topePrecio), '%', '—', 'supuesto de /meta');
  d.tarifas.candidatas.slice(0, 5).forEach((t, i) => {
    const quien = `${t.cliente} · ${t.servicio}${t.categoria ? ` ${t.categoria}` : ''} (${t.estancada ? `estancada, ${t.mesesSinSubir} meses sin subir` : 'debajo de la mediana'})`;
    h(`tarifa.${i + 1}.base_mes`, `Tarifa ${quien}: lo que factura al mes a precio de hoy`, q0(t.baseMes), 'Q/mes', ventana, 'tarifario y Agenda');
    h(`tarifa.${i + 1}.mas_5`, `Tarifa ${quien}: impacto de +5 %`, q0(t.baseMes * 0.05), 'Q/mes', mesTxt, 'cálculo de /meta');
    h(`tarifa.${i + 1}.mas_10`, `Tarifa ${quien}: impacto de +10 %`, q0(t.baseMes * 0.1), 'Q/mes', mesTxt, 'cálculo de /meta');
  });
  for (const v of volumenLineas(d, sup, { poligrafo: 0, socio: 0, otros: 0 })) {
    const n = ETIQUETA_LINEA[v.linea], cap = capacidadDe(d, sup, v.linea);
    h(`capacidad.${v.linea}.mes`, `Capacidad mensual de ${n} (${cap.origen === 'editado' ? 'editada a mano' : `máximo mensual histórico${v.capacidadDe ? `, ${etiquetaMes(v.capacidadDe)}` : ''}`})`, q0(cap.valor), 'pruebas/mes', 'histórico', origen(cap.origen));
    h(`capacidad.${v.linea}.holgura`, `Holgura de capacidad de ${n}: pruebas extra al mes antes del tope`, v.holgura, 'pruebas/mes', mesTxt, 'capacidad − volumen actual');
    h(`capacidad.${v.linea}.holgura_q`, `Holgura de capacidad de ${n} en quetzales`, v.holgura === null || v.precio === null ? null : q0(v.holgura * v.precio), 'Q/mes', mesTxt, 'holgura × precio promedio');
  }
  for (const t of ['chico', 'mediano', 'grande'] as const) { const v = clienteNuevoDe(d, sup, t); h(`cliente_nuevo.${t}`, `Facturación mensual típica de un cliente nuevo ${t}`, q0(v.valor), 'Q/mes', 'últimos 12 meses', `${d.clienteNuevo.activos} clientes con factura en 3 o más de los últimos 12 meses · ${origen(v.origen)}`); }

  // Escenarios armados
  const niveles = {} as Record<EscenarioArmado, Niveles>;
  for (const e of escenarios) {
    const id = e.id as EscenarioArmado, n = NOMBRE_ESCENARIO[e.id];
    niveles[id] = e.niveles;
    const que = e.palancas.filter(p => p.monto > 0).map(p => `${p.nombre} ${Math.round(p.monto).toLocaleString('en-US')}`).join(' + ') || 'ninguna palanca suma';
    h(`esc.${id}.nominal`, `Escenario «${n}»: total de sus palancas (${que})`, q0(e.total), 'Q', mesTxt, 'cálculo de /meta');
    h(`esc.${id}.ponderado`, `Escenario «${n}»: total ponderado por confianza`, q0(e.ponderado), 'Q', mesTxt, 'cálculo de /meta');
    h(`esc.${id}.timing`, `Escenario «${n}»: parte de TIMING (una vez)`, q0(e.timing), 'Q', mesTxt, 'cálculo de /meta');
    h(`esc.${id}.recurrente`, `Escenario «${n}»: parte RECURRENTE (se repite cada mes)`, q0(e.recurrente), 'Q', mesTxt, 'cálculo de /meta');
    h(`esc.${id}.cierre`, `Escenario «${n}»: facturación con la que cierra el mes (piso + palancas)`, q0(e.proyectado), 'Q', mesTxt, 'cálculo de /meta');
    h(`esc.${id}.cierre_sin_timing`, `Escenario «${n}» SIN el dinero de timing: cierre solo con lo recurrente (piso + parte recurrente). Es la foto de un mes sin cola acumulada que adelantar`, q0(b.piso + e.recurrente), 'Q', mesTxt, 'cálculo de /meta');
    h(`esc.${id}.falta_sin_timing`, `Escenario «${n}» SIN el dinero de timing: lo que faltaría para la meta`, q0(Math.max(meta - b.piso - e.recurrente, 0)), 'Q', mesTxt, 'cálculo de /meta');
    h(`esc.${id}.cierre_ponderado`, `Escenario «${n}»: cierre ponderado por confianza`, q0(e.proyectadoPonderado), 'Q', mesTxt, 'cálculo de /meta');
    h(`esc.${id}.cobertura_pct`, `Escenario «${n}»: cobertura de la meta (cierre ÷ meta)`, meta > 0 ? pc(e.proyectado / meta) : null, '%', mesTxt, 'cálculo de /meta');
    h(`esc.${id}.cobertura_ponderada_pct`, `Escenario «${n}»: cobertura de la meta ponderada por confianza`, meta > 0 ? pc(e.proyectadoPonderado / meta) : null, '%', mesTxt, 'cálculo de /meta');
    h(`esc.${id}.falta`, `Escenario «${n}»: lo que aún falta para la meta (0 = meta cubierta)`, q0(Math.max(e.restante, 0)), 'Q', mesTxt, 'cálculo de /meta');
    if (e.restante < 0) h(`esc.${id}.sobra`, `Escenario «${n}»: lo que sobra sobre la meta`, q0(-e.restante), 'Q', mesTxt, 'cálculo de /meta');
  }
  const precio = escenarios.find(e => e.id === 'precio'), crec = escenarios.find(e => e.id === 'crecimiento');
  if (precio) h('esc.precio.aumento_pct', precio.niveles.precio > 0 ? 'Escenario «Precio»: aumento de precio que usa (el mínimo que cubre lo que falta, hasta el tope)' : 'Escenario «Precio»: aumento de precio que usa. Es 0 porque el escenario «Rápido» ya cubre la meta: por eso «Precio» da lo mismo que «Rápido». El impacto de subir precio está en la palanca «Subir precio» (+5 % y +10 %)', pc(precio.niveles.precio), '%', mesTxt, 'cálculo de /meta');
  if (crec) {
    h('esc.crecimiento.clientes_nuevos', 'Escenario «Crecimiento»: clientes nuevos medianos que supone', crec.niveles.cliente_nuevo.n, 'clientes', mesTxt, 'cálculo de /meta');
    for (const l of LINEAS) if (crec.niveles.volumen[l] > 0) h(`esc.crecimiento.volumen.${l}`, `Escenario «Crecimiento»: pruebas extra de ${ETIQUETA_LINEA[l]} en el mes`, crec.niveles.volumen[l], 'pruebas/mes', mesTxt, 'hasta la capacidad');
  }

  // Contexto
  h('ctx.mismo_mes_anio_anterior', `Facturación del mismo mes del año anterior (${etiquetaMes(d.mismoMesAnioAnterior.mes)})`, q0(d.mismoMesAnioAnterior.q), 'Q', etiquetaMes(d.mismoMesAnioAnterior.mes), 'facturas emitidas');
  h('ctx.promedio_12_meses', 'Facturación mensual promedio de los últimos 12 meses', q0(d.prom12), 'Q/mes', 'últimos 12 meses', 'facturas emitidas');
  h('ctx.promedio_3_meses', 'Facturación mensual promedio de los últimos 3 meses', q0(d.prom3), 'Q/mes', 'últimos 3 meses', 'facturas emitidas');
  const conc = concentracionTop5(crudo, mes);
  h('ctx.concentracion_top5_pct', `Concentración: parte de la facturación que viene de los 5 clientes principales${conc.clientes.length ? ` (${conc.clientes.join(', ')})` : ''}`, pc(conc.pct), '%', 'últimos 12 meses', 'facturas emitidas');
  if (b.sinDatos.length) h('ctx.sin_datos', 'Lo que no se pudo medir y hoy no suma en la proyección', b.sinDatos.join('; '), 'texto', hoyTxt, 'cálculo de /meta');
  const editados = [sup.fraccion !== null && 'fracción facturada en el mes', sup.recurrentes !== null && 'recurrentes', ...LINEAS.map(l => sup.capacidad[l] !== null && `capacidad de ${ETIQUETA_LINEA[l]}`), ...(['chico', 'mediano', 'grande'] as const).map(t => sup.clienteNuevo[t] !== null && `cliente nuevo ${t}`)].filter((x): x is string => !!x);
  h('sup.editados', 'Supuestos editados a mano (el resto es lo medido)', editados.length ? editados.join(', ') : 'ninguno', 'texto', '—', 'panel Supuestos');

  return { version: VERSION_HECHOS, mes, meta, hoy: d.hoy, hechos, niveles };
}

export const valorHecho = (p: PaqueteHechos, id: string): number | string | null | undefined => p.hechos.find(x => x.id === id)?.valor;
export const numeroHecho = (p: PaqueteHechos, id: string): number | null => { const v = valorHecho(p, id); return typeof v === 'number' ? v : null; };

/** Niveles para «Usar como escenario»: cada palanca elegida toma su nivel del escenario armado que la usa. */
export function nivelesDeEstrategia(p: PaqueteHechos, palancas: readonly PalancaId[], cero: Niveles): Niveles {
  const nv: Niveles = JSON.parse(JSON.stringify(cero)) as Niveles;
  const { rapido, precio, crecimiento } = p.niveles;
  const tope = (numeroHecho(p, 'sup.tope_precio_pct') ?? 10) / 100;
  for (const id of palancas) {
    if (id === 'facturar_listo') nv.facturar_listo = rapido.facturar_listo;
    else if (id === 'tarifas') nv.tarifas = rapido.tarifas;
    else if (id === 'recuperar') nv.recuperar = rapido.recuperar;
    else if (id === 'precio') nv.precio = precio.precio > 0 ? precio.precio : tope;
    else if (id === 'volumen') nv.volumen = { ...crecimiento.volumen };
    else if (id === 'cliente_nuevo') nv.cliente_nuevo = { ...crecimiento.cliente_nuevo };
  }
  return nv;
}

export type { Linea };
