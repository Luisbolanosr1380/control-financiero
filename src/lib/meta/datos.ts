/**
 * META Y ESCENARIOS (038) · De las filas crudas a las medidas — PURO (sin IO).
 *
 * `prepararDatos(crudo, mes)` mide TODO lo que la pantalla necesita del histórico (nada supuesto): lo facturado del
 * mes, lo listo para facturar, el ritmo de la Agenda por día hábil y por línea, la fracción que se factura dentro del
 * mismo mes, los recurrentes fuera de la Agenda, los clientes en caída, las tarifas candidatas a subir, la capacidad…
 * El resultado es chico y serializable: viaja al navegador y ahí `escenarios.ts` arma la base, el ritmo, las palancas
 * y los escenarios en vivo, sin volver al servidor.
 *
 * Convenciones:
 *  · Montos SIN IVA. «Facturado» = subtotal de las líneas de factura vivas (sin anuladas ni refacturadas), por fecha de
 *    emisión: la misma definición que Reportes → Facturación.
 *  · Producción de la Agenda = pruebas `cobra` por su fecha de resultado (025), a su monto efectivo (037).
 *  · Ventana de «los últimos 3 meses» = los tres meses calendario anteriores al mes de la meta, cortados en hoy.
 *  · Lo que no se puede medir queda en `null` y la pantalla muestra «sin datos»: nunca un 0 inventado.
 */
import { diasEntre, diasHabiles, esHabil, habilDe, listaHabiles, mesDe, primerDia, sumarDias, sumarMeses, ultimoDia } from './calendario';

export type Linea = 'poligrafo' | 'socio' | 'otros';
export const LINEAS: readonly Linea[] = ['poligrafo', 'socio', 'otros'];
export const ETIQUETA_LINEA: Record<Linea, string> = { poligrafo: 'Polígrafo', socio: 'Socioeconómico', otros: 'Otros servicios' };
export type PorLinea<T> = Record<Linea, T>;

// ── Filas crudas (las arma el loader del servidor; el validador las siembra a mano) ────────────
export interface PruebaCruda {
  id: string;
  expedienteId: string;
  nit: string | null;
  cliente: string;
  servicio: string;
  categoria: string | null;
  linea: Linea;
  situacion: 'cobra' | 'pendiente' | 'no_cobra';
  /** Tarifa resuelta y monto efectivo > 0. */
  conPrecio: boolean;
  /** estado_tarifa = 'sin_tarifa' (el cliente está mapeado pero falta su tarifa). */
  sinTarifa: boolean;
  /** Monto efectivo sin IVA (0 si no tiene precio). */
  monto: number;
  tarifarioId: string | null;
  /** Fecha de ingreso del expediente (YYYY-MM-DD). */
  ingreso: string | null;
  /** Fecha de resultado de la prueba, ya en zona Guatemala (YYYY-MM-DD). */
  resultado: string | null;
  /** Fecha de emisión de su factura viva (null = sin facturar). */
  facturaFecha: string | null;
  /** En la cola de Por facturar hoy (misma regla que facturacion_agenda_resumen). */
  enCola: boolean;
  /** Expediente excluido (psicométrica / cliente que no factura): cuenta como entrada, no como producción. */
  excluida: boolean;
  cancelado: boolean;
}

export interface FacturaCruda {
  id: string;
  /** Agrupa al cliente: su NIT o, si no tiene, `c:<id del cliente>` ('' = factura sin cliente). */
  clave: string;
  /** Id de app del cliente (el de /clientes/[id] y /cobranza/[id]). */
  clienteId: string | null;
  cliente: string;
  fecha: string;
  subtotal: number;
  centroId: string | null;
  /** La factura salió de Por facturar (tiene pruebas de la Agenda). */
  deAgenda: boolean;
}

export interface ColaCruda { nit: string; cliente: string; listos: number; totalSinIva: number; sinTarifa: number }
export interface DetalleCrudo { id: string; correlativo: string; nit: string; cliente: string; estado: string; subtotal: number }
export interface TarifaCruda { id: string; nit: string; cliente: string; servicio: string; categoria: string | null; territorio: string | null; monto: number; estancada: boolean; mesesSinSubir: number }
export interface CentroCrudo { id: string; nombre: string }

export interface CrudoMeta {
  /** Hoy en Guatemala (YYYY-MM-DD). */
  hoy: string;
  /** Todos los expedientes no eliminados con su fecha de ingreso: las ENTRADAS (también los que todavía no tienen pruebas). */
  expedientes: { id: string; ingreso: string | null }[];
  pruebas: PruebaCruda[];
  facturas: FacturaCruda[];
  cola: ColaCruda[];
  detalles: DetalleCrudo[];
  tarifas: TarifaCruda[];
  centros: CentroCrudo[];
}

// ── Medidas ────────────────────────────────────────────────────────────────────────────────────
export const DETALLE_VIVO = (estado: string): boolean => estado !== 'anulada' && estado !== 'facturada' && estado !== 'anulada_por_factura';   // 044: cerrado por anulación de su factura
export const UMBRAL_CAIDA = 0.6;
/** Meses facturados (de los últimos 12) para que un cliente cuente en el tamaño típico de «Cliente nuevo». */
export const MESES_CLIENTE_ESTABLE = 3;
/** Meses medidos a partir de los cuales la fracción facturada en el mismo mes deja de ser de confianza baja. */
export const MESES_FRACCION_CONFIABLE = 3;
/** Días hábiles de la serie diaria que viaja a la pantalla (12 semanas a la vista + 50 de historia para las comparaciones). */
export const DIAS_SERIE = 110;
export const DIAS_GRAFICA = 60;
export const VENTANA_MOVIL = 10;

export interface DiaRitmo {
  fecha: string;
  /** Expedientes nuevos (por fecha de ingreso). */
  entradas: number;
  entradasL: PorLinea<number>;
  /** Terminadas cobrables (por fecha de resultado). */
  termN: PorLinea<number>;
  termQ: PorLinea<number>;
  /** Pruebas ingresadas y todavía sin resultado al cierre del día. */
  abiertos: number;
}

export interface LineaMedida {
  /** Primer día con datos sostenidos de esa línea en la Agenda (null = sin datos). */
  entradasDesde: string | null;
  terminadasDesde: string | null;
  /** Ventana de 3 meses ∩ cobertura. */
  ventanaDesde: string | null;
  habilesVentana: number;
  terminadasDia: number | null;
  qDia: number | null;
  entradasDia: number | null;
  /** Monto efectivo promedio de las terminadas con precio en la ventana. */
  precio: number | null;
  /** Máximo mensual histórico de terminadas cobrables y su mes. */
  capacidadMes: number | null;
  capacidadMesDe: string | null;
  maxDia: number | null;
  maxDiaFecha: string | null;
  /** Mediana de días de ingreso a resultado, en la ventana. */
  rezago: number | null;
  rezagoN: number;
}

export interface MesRitmo {
  mes: string;
  habiles: number;
  /** null = todavía no había expedientes de la Agenda en ese mes. */
  entradasDia: number | null;
  terminadasDia: PorLinea<number | null>;
  /** Desde qué día cuenta la línea en ese mes, si su cobertura empieza a mitad de mes. */
  desde: PorLinea<string | null>;
  produccionQ: number;
  precio: PorLinea<number | null>;
}

export interface CentroRecurrente { id: string; nombre: string; promedio: number; cubiertoPorAgenda: boolean; meses: { mes: string; q: number; cuenta: boolean }[] }
export interface ClienteCaida { clave: string; clienteId: string | null; cliente: string; prom12: number; prom3: number; potencial: number; ultimaFactura: string | null }
export interface ClienteMenos { clave: string; nit: string | null; cliente: string; ultimas4: number; promedioPrevio: number; perdidas: number; precio: number | null; qPerdida: number | null }
export interface SinTarifaGrupo { servicio: string; categoria: string | null; nit: string | null; cliente: string; pruebas: number; precioRef: number | null; monto: number | null }
export interface TarifaCandidata { id: string; nit: string; cliente: string; servicio: string; categoria: string | null; territorio: string | null; monto: number; mediana: number | null; estancada: boolean; bajoMediana: boolean; mesesSinSubir: number; volumenMes: number; baseMes: number }
export interface ClienteListo { nit: string; cliente: string; pruebas: number; monto: number; sinTarifa: number }

export interface DatosMeta {
  hoy: string;
  mes: string;
  diasMes: number;
  /** Días hábiles del mes después de hoy (todo el mes si todavía no empieza; 0 si ya terminó). */
  diasRestantes: number;
  ventana: { desde: string; hasta: string; meses: string[] };

  facturado: { total: number; facturas: number; deAgenda: number };
  cola: { total: number; pruebas: number; sinTarifa: number; clientes: ClienteListo[] };
  detallesVivos: { total: number; lista: DetalleCrudo[] };

  lineas: PorLinea<LineaMedida>;
  /** Producción de la Agenda del mes de la meta hasta hoy (pruebas con precio). */
  produccionMes: { q: number; n: number };
  /** Fracción de la producción de un mes que se factura en ese mismo mes; medida solo en meses en que ya se facturaba desde la Agenda. */
  fraccion: { valor: number | null; desde: string | null; /** Meses con los que se midió (menos de 3 = confianza baja). */ mesesMedidos: number; meses: { mes: string; producido: number; facturadoMismoMes: number }[] };
  recurrentes: { total: number; centros: CentroRecurrente[]; agendaDesde: string | null };

  historia: { mes: string; q: number }[];
  prom12: number | null;
  prom3: number | null;
  mismoMesAnioAnterior: { mes: string; q: number | null };

  serie: DiaRitmo[];
  mesesRitmo: MesRitmo[];
  menos: ClienteMenos[];

  sinTarifa: { pruebas: number; monto: number; sinReferencia: number; grupos: SinTarifaGrupo[] };
  enCaida: { potencial: number; clientes: ClienteCaida[] };
  tarifas: { candidatas: TarifaCandidata[]; baseMes: number; estancadas: number; bajoMediana: number };
  clienteNuevo: { activos: number; chico: number | null; mediano: number | null; grande: number | null };
  /** Facturado del mes por cliente (clave): alimenta el avance del plan. */
  facturadoPorClave: Record<string, number>;
}

// ── Utilidades ─────────────────────────────────────────────────────────────────────────────────
export const r2 = (x: number): number => Math.round((x + Number.EPSILON) * 100) / 100;
const suma = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0);
const cero = (): PorLinea<number> => ({ poligrafo: 0, socio: 0, otros: 0 });
const mapaLineas = <T>(f: (l: Linea) => T): PorLinea<T> => ({ poligrafo: f('poligrafo'), socio: f('socio'), otros: f('otros') });

/** percentile_cont de Postgres (interpolación lineal). NaN si no hay valores. */
export function percentil(valores: readonly number[], p: number): number {
  const v = [...valores].sort((a, b) => a - b);
  if (!v.length) return Number.NaN;
  const pos = (v.length - 1) * p, lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? v[lo] : v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

/** Clave del cliente de una prueba: su NIT o, sin mapear, el nombre de la empresa en la Agenda. */
export const clavePrueba = (p: Pick<PruebaCruda, 'nit' | 'cliente'>): string => p.nit ?? `e:${p.cliente}`;

/**
 * Primer día hábil desde el que una línea tiene datos SOSTENIDOS: 6 de los 10 días hábiles que arrancan ahí traen
 * algo. Unas pocas pruebas sueltas meses antes (polígrafo antes de mediados de octubre de 2026) no cuentan como cobertura.
 */
export function coberturaDesde(conteoPorDia: ReadonlyMap<string, number>, hoy: string): string | null {
  const fechas = [...conteoPorDia.keys()].filter(f => (conteoPorDia.get(f) ?? 0) > 0).sort();
  if (!fechas.length) return null;
  const dias = listaHabiles(fechas[0], hoy);
  const hay = dias.map(d => ((conteoPorDia.get(d) ?? 0) > 0 ? 1 : 0));
  for (let i = 0; i < dias.length; i++) {
    if (!hay[i]) continue;
    const tramo = hay.slice(i, i + 10);
    if (tramo.length < 10) return suma(tramo) >= Math.ceil(tramo.length * 0.6) && tramo.length >= 3 ? dias[i] : null;
    if (suma(tramo) >= 6) return dias[i];
  }
  return null;
}

export function prepararDatos(crudo: CrudoMeta, mes: string): DatosMeta {
  const { hoy } = crudo;
  const inicio = primerDia(mes), fin = ultimoDia(mes);
  const diasMes = diasHabiles(inicio, fin);
  const diasRestantes = hoy >= fin ? 0 : diasHabiles(hoy < inicio ? inicio : sumarDias(hoy, 1), fin);
  const mesesVentana = [sumarMeses(mes, -3), sumarMeses(mes, -2), sumarMeses(mes, -1)];
  const vDesde = primerDia(mesesVentana[0]);
  const vHasta = [ultimoDia(mesesVentana[2]), hoy].sort()[0];
  const enVentana = (f: string | null): f is string => !!f && f >= vDesde && f <= vHasta;

  // ── Facturas ──
  const delMes = crudo.facturas.filter(f => mesDe(f.fecha) === mes);
  const porMes = new Map<string, number>();
  for (const f of crudo.facturas) porMes.set(mesDe(f.fecha), (porMes.get(mesDe(f.fecha)) ?? 0) + f.subtotal);
  const primerMesDatos = [...porMes.keys()].sort()[0] ?? null;
  const qMes = (m: string): number => r2(porMes.get(m) ?? 0);
  const hayDatos = (m: string): boolean => !!primerMesDatos && primerMesDatos <= m;
  const historia = Array.from({ length: 13 }, (_, i) => sumarMeses(mes, i - 13)).map(m => ({ mes: m, q: qMes(m) }));
  const prom = (n: number): number | null => { const ms = Array.from({ length: n }, (_, i) => sumarMeses(mes, -1 - i)); return ms.every(hayDatos) ? r2(suma(ms.map(qMes)) / n) : null; };
  const mesAnterior = sumarMeses(mes, -12);
  const facturadoPorClave: Record<string, number> = {};
  for (const f of delMes) if (f.clave) facturadoPorClave[f.clave] = r2((facturadoPorClave[f.clave] ?? 0) + f.subtotal);

  // ── Producción de la Agenda ──
  const vivas = crudo.pruebas.filter(p => !p.excluida);
  const terminadas = vivas.filter(p => p.situacion === 'cobra' && p.resultado);
  const termPorDia = mapaLineas(() => new Map<string, number>());
  const termQPorDia = mapaLineas(() => new Map<string, number>());
  const termPorMes = mapaLineas(() => new Map<string, number>());
  for (const p of terminadas) {
    const d = habilDe(p.resultado!);
    termPorDia[p.linea].set(d, (termPorDia[p.linea].get(d) ?? 0) + 1);
    if (p.conPrecio) termQPorDia[p.linea].set(d, (termQPorDia[p.linea].get(d) ?? 0) + p.monto);
    termPorMes[p.linea].set(mesDe(p.resultado), (termPorMes[p.linea].get(mesDe(p.resultado)) ?? 0) + 1);
  }
  // Entradas: expedientes distintos por día de ingreso (todos los no eliminados, también los excluidos); por línea, según sus pruebas.
  const entPorDia = new Map<string, Set<string>>();
  const entPorDiaL = mapaLineas(() => new Map<string, Set<string>>());
  const agregar = (m: Map<string, Set<string>>, d: string, id: string) => { (m.get(d) ?? m.set(d, new Set()).get(d)!).add(id); };
  for (const e of crudo.expedientes) if (e.ingreso && e.ingreso <= hoy) agregar(entPorDia, habilDe(e.ingreso), e.id);
  for (const p of crudo.pruebas) {
    if (!p.ingreso || p.ingreso > hoy) continue;
    const d = habilDe(p.ingreso);
    agregar(entPorDia, d, p.expedienteId); agregar(entPorDiaL[p.linea], d, p.expedienteId);
  }
  const tam = (m: Map<string, Set<string>>): Map<string, number> => new Map([...m].map(([k, v]) => [k, v.size]));
  const entN = tam(entPorDia), entNL = mapaLineas(l => tam(entPorDiaL[l]));
  const sumaRango = (m: ReadonlyMap<string, number>, desde: string, hasta: string): number => { let s = 0; for (const [k, v] of m) if (k >= desde && k <= hasta) s += v; return s; };

  const primeraEntrada = [...entN.keys()].sort()[0] ?? null;

  const lineas = mapaLineas<LineaMedida>(l => {
    const terminadasDesde = coberturaDesde(termPorDia[l], hoy), entradasDesde = coberturaDesde(entNL[l], hoy);
    const desde = terminadasDesde && terminadasDesde <= vHasta ? [terminadasDesde, vDesde].sort()[1] : null;
    const habilesVentana = desde ? diasHabiles(desde, vHasta) : 0;
    const enTramo = terminadas.filter(p => p.linea === l && desde && p.resultado! >= desde && p.resultado! <= vHasta);
    const conPrecio = enTramo.filter(p => p.conPrecio);
    const eDesde = entradasDesde && entradasDesde <= vHasta ? [entradasDesde, vDesde].sort()[1] : null;
    const habilesEnt = eDesde ? diasHabiles(eDesde, vHasta) : 0;
    const mesMax = [...termPorMes[l]].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const diaMax = [...termPorDia[l]].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const rezagos = enTramo.filter(p => p.ingreso && p.resultado! >= p.ingreso).map(p => diasEntre(p.ingreso!, p.resultado!));
    return {
      entradasDesde, terminadasDesde, ventanaDesde: desde, habilesVentana,
      terminadasDia: habilesVentana > 0 ? enTramo.length / habilesVentana : null,
      qDia: habilesVentana > 0 ? suma(conPrecio.map(p => p.monto)) / habilesVentana : null,
      entradasDia: habilesEnt > 0 ? sumaRango(entNL[l], eDesde!, vHasta) / habilesEnt : null,
      precio: conPrecio.length ? r2(suma(conPrecio.map(p => p.monto)) / conPrecio.length) : null,
      capacidadMes: mesMax ? mesMax[1] : null, capacidadMesDe: mesMax ? mesMax[0] : null,
      maxDia: diaMax ? diaMax[1] : null, maxDiaFecha: diaMax ? diaMax[0] : null,
      rezago: rezagos.length ? percentil(rezagos, 0.5) : null, rezagoN: rezagos.length,
    };
  });

  // ── Fracción facturada en el mismo mes (solo meses en que ya se facturaba desde la Agenda) ──
  const agendaDesde = crudo.facturas.filter(f => f.deAgenda).map(f => mesDe(f.fecha)).sort()[0] ?? null;
  const mesesFraccion = mesesVentana.filter(m => agendaDesde && m >= agendaDesde && primerDia(m) <= hoy).map(m => {
    const prod = terminadas.filter(p => p.conPrecio && mesDe(p.resultado) === m);
    return { mes: m, producido: r2(suma(prod.map(p => p.monto))), facturadoMismoMes: r2(suma(prod.filter(p => mesDe(p.facturaFecha) === m).map(p => p.monto))) };
  }).filter(x => x.producido > 0);
  const producido = suma(mesesFraccion.map(x => x.producido));
  const fraccion = { valor: producido > 0 ? suma(mesesFraccion.map(x => x.facturadoMismoMes)) / producido : null, desde: agendaDesde, mesesMedidos: mesesFraccion.length, meses: mesesFraccion };

  // ── Recurrentes fuera de la Agenda, por centro de costo ──
  const nombreCentro = new Map(crudo.centros.map(c => [c.id, c.nombre]));
  const centrosAgenda = new Set(crudo.facturas.filter(f => f.deAgenda).map(f => f.centroId ?? ''));
  const fuera = crudo.facturas.filter(f => !f.deAgenda && mesesVentana.includes(mesDe(f.fecha)));
  const centros: CentroRecurrente[] = [...new Set(fuera.map(f => f.centroId ?? ''))].map(id => {
    const cubierto = centrosAgenda.has(id);
    // Un centro que hoy se factura desde la Agenda (polígrafo, socioeconómico) solo cuenta desde que la Agenda factura:
    // antes TODO se facturaba a mano y contarlo acá duplicaría la cola y la producción esperada.
    const meses = mesesVentana.map(m => ({ mes: m, q: r2(suma(fuera.filter(f => (f.centroId ?? '') === id && mesDe(f.fecha) === m).map(f => f.subtotal))), cuenta: !cubierto || (!!agendaDesde && m >= agendaDesde) }));
    const cuentan = meses.filter(m => m.cuenta);
    return { id, nombre: nombreCentro.get(id) ?? (id ? 'Centro sin nombre' : 'Sin centro de costo'), promedio: cuentan.length ? r2(suma(cuentan.map(m => m.q)) / cuentan.length) : 0, cubiertoPorAgenda: cubierto, meses };
  }).filter(c => c.meses.some(m => m.q > 0)).sort((a, b) => b.promedio - a.promedio || a.nombre.localeCompare(b.nombre, 'es'));

  // ── Serie diaria ──
  const diasSerie = listaHabiles(sumarDias(hoy, -Math.ceil(DIAS_SERIE * 1.6)), hoy).slice(-DIAS_SERIE);
  const abiertas = vivas.filter(p => !p.cancelado && p.ingreso && p.ingreso >= sumarDias(hoy, -240) && (p.situacion === 'pendiente' || !!p.resultado));
  const serie: DiaRitmo[] = diasSerie.map(fecha => ({
    fecha, entradas: entN.get(fecha) ?? 0, entradasL: mapaLineas(l => entNL[l].get(fecha) ?? 0),
    termN: mapaLineas(l => termPorDia[l].get(fecha) ?? 0), termQ: mapaLineas(l => r2(termQPorDia[l].get(fecha) ?? 0)),
    abiertos: abiertas.filter(p => p.ingreso! <= fecha && (p.situacion === 'pendiente' ? true : p.resultado! > fecha)).length,
  }));

  // ── Tabla mensual del ritmo (los 3 meses de la ventana) ──
  const mesesRitmo: MesRitmo[] = mesesVentana.filter(m => primerDia(m) <= hoy).map(m => {
    const d0 = primerDia(m), d1 = [ultimoDia(m), hoy].sort()[0], habiles = diasHabiles(d0, d1);
    const desde = mapaLineas<string | null>(l => { const c = lineas[l].terminadasDesde; return !c || c > d1 ? null : c > d0 ? c : d0; });
    const delMesL = (l: Linea) => terminadas.filter(p => p.linea === l && desde[l] && p.resultado! >= desde[l]! && p.resultado! <= d1);
    return {
      mes: m, habiles, entradasDia: habiles && primeraEntrada && primeraEntrada <= d1 ? sumaRango(entN, d0, d1) / habiles : null, desde: mapaLineas(l => (desde[l] && desde[l]! > d0 ? desde[l] : null)),
      terminadasDia: mapaLineas(l => (desde[l] && diasHabiles(desde[l]!, d1) > 0 ? delMesL(l).length / diasHabiles(desde[l]!, d1) : null)),
      produccionQ: r2(suma(terminadas.filter(p => p.conPrecio && mesDe(p.resultado) === m).map(p => p.monto))),
      precio: mapaLineas(l => { const c = terminadas.filter(p => p.linea === l && p.conPrecio && mesDe(p.resultado) === m); return c.length ? r2(suma(c.map(p => p.monto)) / c.length) : null; }),
    };
  });

  // ── Quién trae menos: entradas de las últimas 4 semanas contra el promedio de las 12 anteriores ──
  const c4 = sumarDias(hoy, -27), c16 = sumarDias(hoy, -111);
  const porCliente = new Map<string, { nit: string | null; cliente: string; ult: Set<string>; prev: Set<string>; montos: number[] }>();
  for (const p of crudo.pruebas) {
    const k = clavePrueba(p);
    const a = porCliente.get(k) ?? porCliente.set(k, { nit: p.nit, cliente: p.cliente, ult: new Set(), prev: new Set(), montos: [] }).get(k)!;
    if (p.ingreso && p.ingreso <= hoy) { if (p.ingreso >= c4) a.ult.add(p.expedienteId); else if (p.ingreso >= c16) a.prev.add(p.expedienteId); }
    if (p.situacion === 'cobra' && p.conPrecio && p.resultado && p.resultado >= sumarDias(hoy, -180)) a.montos.push(p.monto);
  }
  const menos: ClienteMenos[] = [...porCliente].map(([clave, a]) => {
    const promedioPrevio = a.prev.size / 3, perdidas = Math.max(promedioPrevio - a.ult.size, 0);
    const precio = a.montos.length ? r2(suma(a.montos) / a.montos.length) : null;
    return { clave, nit: a.nit, cliente: a.cliente, ultimas4: a.ult.size, promedioPrevio, perdidas, precio, qPerdida: precio === null ? null : r2(perdidas * precio) };
  }).filter(c => c.perdidas >= 1).sort((a, b) => (b.qPerdida ?? -1) - (a.qPerdida ?? -1) || b.perdidas - a.perdidas || a.cliente.localeCompare(b.cliente, 'es')).slice(0, 25);

  // ── Palanca: tarifas faltantes ──
  const refServicio = new Map<string, number[]>();
  for (const p of terminadas) if (p.conPrecio && enVentana(p.resultado)) { const k = `${p.servicio}|${p.categoria ?? ''}`; (refServicio.get(k) ?? refServicio.set(k, []).get(k)!).push(p.monto); }
  // Referencia de precio, en orden: lo cobrado por ese servicio y categoría en la ventana → su tarifario activo → el servicio en cualquier categoría.
  const refTarifario = new Map<string, number[]>();
  const empujar = (m: Map<string, number[]>, k: string, v: number) => { (m.get(k) ?? m.set(k, []).get(k)!).push(v); };
  for (const t of crudo.tarifas) if (t.monto > 0) { empujar(refTarifario, `${t.servicio}|${t.categoria ?? ''}`, t.monto); empujar(refTarifario, `${t.servicio}|*`, t.monto); }
  for (const p of terminadas) if (p.conPrecio && enVentana(p.resultado)) empujar(refServicio, `${p.servicio}|*`, p.monto);
  const gruposST = new Map<string, SinTarifaGrupo>();
  for (const p of crudo.pruebas) {
    if (!p.enCola || !p.sinTarifa) continue;
    const k = `${p.servicio}|${p.categoria ?? ''}`, kk = `${k}|${clavePrueba(p)}`;
    const ref = refServicio.get(k) ?? refTarifario.get(k) ?? refServicio.get(`${p.servicio}|*`) ?? refTarifario.get(`${p.servicio}|*`);
    const g = gruposST.get(kk) ?? gruposST.set(kk, { servicio: p.servicio, categoria: p.categoria, nit: p.nit, cliente: p.cliente, pruebas: 0, precioRef: ref ? r2(suma(ref) / ref.length) : null, monto: null }).get(kk)!;
    g.pruebas++; g.monto = g.precioRef === null ? null : r2(g.pruebas * g.precioRef);
  }
  const grupos = [...gruposST.values()].sort((a, b) => (b.monto ?? -1) - (a.monto ?? -1) || b.pruebas - a.pruebas);

  // ── Palanca: clientes en caída (promedio de 3 meses < 60 % del de 12) ──
  const m12 = Array.from({ length: 12 }, (_, i) => sumarMeses(mes, -1 - i)), m3 = new Set(m12.slice(0, 3));
  const porClave = new Map<string, { clienteId: string | null; cliente: string; q12: number; q3: number; ultima: string | null; meses: Set<string> }>();
  for (const f of crudo.facturas) {
    if (!f.clave) continue;
    const a = porClave.get(f.clave) ?? porClave.set(f.clave, { clienteId: f.clienteId, cliente: f.cliente, q12: 0, q3: 0, ultima: null, meses: new Set<string>() }).get(f.clave)!;
    if (m12.includes(mesDe(f.fecha))) { a.q12 += f.subtotal; if (f.subtotal > 0) a.meses.add(mesDe(f.fecha)); if (m3.has(mesDe(f.fecha))) a.q3 += f.subtotal; }
    if (f.fecha <= hoy && (!a.ultima || f.fecha > a.ultima)) { a.ultima = f.fecha; a.cliente = f.cliente; a.clienteId = f.clienteId; }
  }
  const mide12 = m12.every(hayDatos);
  const enCaida: ClienteCaida[] = !mide12 ? [] : [...porClave].map(([clave, a]) => ({ clave, clienteId: a.clienteId, cliente: a.cliente, prom12: r2(a.q12 / 12), prom3: r2(a.q3 / 3), potencial: r2(a.q12 / 12 - a.q3 / 3), ultimaFactura: a.ultima }))
    .filter(c => c.prom12 > 0 && c.prom3 < UMBRAL_CAIDA * c.prom12).sort((a, b) => b.potencial - a.potencial || a.cliente.localeCompare(b.cliente, 'es'));

  // ── Palanca: cliente nuevo (facturación mensual típica de un cliente ESTABLE: con factura en 3 o más de los últimos 12 meses) ──
  // Los clientes de una sola factura (proyectos, pruebas sueltas) no son el tamaño de un cliente nuevo que se queda.
  const activos = !mide12 ? [] : [...porClave.values()].filter(a => a.meses.size >= MESES_CLIENTE_ESTABLE).map(a => a.q12 / 12);
  const pc = (p: number): number | null => (activos.length >= 4 ? r2(percentil(activos, p)) : null);

  // ── Palanca: subir precio (tarifas estancadas o debajo de la mediana de su servicio, con volumen) ──
  const porClienteTarifa = new Map<string, number[]>();
  for (const t of crudo.tarifas) if (t.monto > 0) { const k = `${t.servicio}|${t.categoria ?? ''}|${t.nit}`; (porClienteTarifa.get(k) ?? porClienteTarifa.set(k, []).get(k)!).push(t.monto); }
  const promedios = new Map<string, number[]>();
  for (const [k, ms] of porClienteTarifa) { const sc = k.slice(0, k.lastIndexOf('|')); (promedios.get(sc) ?? promedios.set(sc, []).get(sc)!).push(suma(ms) / ms.length); }
  const mediana = new Map([...promedios].map(([k, v]) => [k, v.length >= 3 ? percentil(v, 0.5) : null] as const));
  const volumen = new Map<string, { n: number; linea: Linea }>();
  for (const p of terminadas) if (p.conPrecio && p.tarifarioId && lineas[p.linea].ventanaDesde && p.resultado! >= lineas[p.linea].ventanaDesde! && p.resultado! <= vHasta) { const a = volumen.get(p.tarifarioId) ?? volumen.set(p.tarifarioId, { n: 0, linea: p.linea }).get(p.tarifarioId)!; a.n++; }
  const candidatas: TarifaCandidata[] = crudo.tarifas.filter(t => t.monto > 0).map(t => {
    const v = volumen.get(t.id); const med = mediana.get(`${t.servicio}|${t.categoria ?? ''}`) ?? null;
    const volumenMes = v && lineas[v.linea].habilesVentana > 0 ? (v.n / lineas[v.linea].habilesVentana) * diasMes : 0;
    return { id: t.id, nit: t.nit, cliente: t.cliente, servicio: t.servicio, categoria: t.categoria, territorio: t.territorio, monto: t.monto, mediana: med === null ? null : r2(med), estancada: t.estancada, bajoMediana: med !== null && t.monto < med, mesesSinSubir: t.mesesSinSubir, volumenMes, baseMes: r2(volumenMes * t.monto) };
  }).filter(t => (t.estancada || t.bajoMediana) && t.volumenMes > 0).sort((a, b) => b.baseMes - a.baseMes || a.cliente.localeCompare(b.cliente, 'es'));

  const clientesCola = crudo.cola.map(c => ({ nit: c.nit, cliente: c.cliente, pruebas: c.listos, monto: r2(c.totalSinIva), sinTarifa: c.sinTarifa })).sort((a, b) => b.monto - a.monto || a.cliente.localeCompare(b.cliente, 'es'));
  const vivos = crudo.detalles.filter(d => DETALLE_VIVO(d.estado)).sort((a, b) => b.subtotal - a.subtotal);
  const prodMes = terminadas.filter(p => p.conPrecio && mesDe(p.resultado) === mes && p.resultado! <= hoy);

  return {
    hoy, mes, diasMes, diasRestantes, ventana: { desde: vDesde, hasta: vHasta, meses: mesesVentana },
    facturado: { total: r2(suma(delMes.map(f => f.subtotal))), facturas: new Set(delMes.map(f => f.id)).size, deAgenda: r2(suma(delMes.filter(f => f.deAgenda).map(f => f.subtotal))) },
    cola: { total: r2(suma(clientesCola.map(c => c.monto))), pruebas: suma(clientesCola.map(c => c.pruebas)), sinTarifa: suma(clientesCola.map(c => c.sinTarifa)), clientes: clientesCola.filter(c => c.monto > 0) },
    detallesVivos: { total: r2(suma(vivos.map(d => d.subtotal))), lista: vivos },
    lineas, produccionMes: { q: r2(suma(prodMes.map(p => p.monto))), n: prodMes.length }, fraccion,
    recurrentes: { total: r2(suma(centros.map(c => c.promedio))), centros, agendaDesde },
    historia, prom12: prom(12), prom3: prom(3), mismoMesAnioAnterior: { mes: mesAnterior, q: hayDatos(mesAnterior) ? qMes(mesAnterior) : null },
    serie, mesesRitmo, menos,
    sinTarifa: { pruebas: suma(grupos.map(g => g.pruebas)), monto: r2(suma(grupos.map(g => g.monto ?? 0))), sinReferencia: suma(grupos.filter(g => g.monto === null).map(g => g.pruebas)), grupos },
    enCaida: { potencial: r2(suma(enCaida.map(c => c.potencial))), clientes: enCaida },
    tarifas: { candidatas, baseMes: r2(suma(candidatas.map(t => t.baseMes))), estancadas: candidatas.filter(t => t.estancada).length, bajoMediana: candidatas.filter(t => t.bajoMediana).length },
    clienteNuevo: { activos: activos.length, chico: pc(0.25), mediano: pc(0.5), grande: pc(0.75) },
    facturadoPorClave,
  };
}

/** ¿El día hábil `fecha` de la línea está dentro de su cobertura de datos? */
export const conCobertura = (desde: string | null, fecha: string): boolean => !!desde && fecha >= desde && esHabil(fecha);
