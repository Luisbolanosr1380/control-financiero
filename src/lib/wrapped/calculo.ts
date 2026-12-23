/**
 * «WRAPPED» ANUAL (050) · cálculo — PURO (sin IO; lo usan el servidor, el navegador y el validador).
 *
 * Misma regla que los reportes:
 *  · Factura válida: fila de `facturas_clientes` del año que no está ANULADO ni REFACTURADO. Una factura puede venir
 *    en varias filas (una por centro de costo): los montos se SUMAN por fila y las facturas se CUENTAN por
 *    `no_factura` distinto.
 *  · Cobrado: `cobros_clientes` del año sin anular, en quetzales.
 *  · Evaluaciones: pruebas de la Agenda con `situacion = 'cobra'` cuyo expediente ingresó en el año.
 *
 * Un año en curso se corta en la fecha de hoy («al 22 de diciembre de 2026»). El mes en curso entra en los totales
 * y puede ser el mejor mes, pero no cuenta como «el más flojo» ni en las rachas: todavía no terminó.
 *
 * Nada de lo que sale de acá lleva NIT, números de factura ni montos por factura (salvo el monto de la más grande).
 */

export interface FilaFactura { noFactura: string; fecha: string; clienteId: string | null; subtotal: number; total: number }
export interface FilaCobro { fecha: string; monto: number; /** fecha de emisión de la factura cobrada, si se conoce */ fechaFactura?: string | null }
export interface FilaEvaluacion { servicio: string; expedienteId: string }

export interface BaseWrapped {
  /** filas válidas del año (ya sin anuladas ni refacturadas) */ facturas: FilaFactura[];
  /** filas válidas del año anterior */ facturasAnterior: FilaFactura[];
  cobros: FilaCobro[];
  evaluaciones: FilaEvaluacion[];
  /** cliente_id → nombre para mostrar y NIT (el ranking junta las fichas que comparten NIT) */ clientes: Record<string, { nombre: string; nit: string }>;
  /** la meta mensual vigente (sin IVA), de Meta › Panorama; null si no hay */ meta?: { monto: number; mes: string } | null;
}

export interface MesMonto { /** 1-12 */ mes: number; monto: number }
export interface MesPct { /** 1-12 */ mes: number; /** crecimiento contra el mes anterior, en % entero */ pct: number }
export interface ClienteTop { nombre: string; monto: number; facturas: number; /** % del año, entero */ pct: number }

export interface WrappedDatos {
  version: 1;
  anio: number;
  /** nombre de la empresa (de la configuración del deploy) */ empresa: string;
  /** YYYY-MM-DD: hoy si el año está en curso; 31 de diciembre si ya cerró */ corte: string;
  enCurso: boolean;
  facturado: { sinIva: number; conIva: number; promedioMensual: number; /** meses entre los que se promedia */ meses: number };
  facturas: { n: number; diaTop: { fecha: string; n: number } | null };
  cobrado: { monto: number; n: number; /** % de lo facturado con IVA */ pct: number; mesTop: number | null };
  /** 12 montos sin IVA, enero a diciembre */ meses: number[];
  mejorMes: MesMonto | null;
  peorMes: MesMonto | null;
  rachas: {
    /** la racha más larga de meses seguidos creciendo (mínimo 2) */ creciendo: MesPct[] | null;
    /** el mayor salto contra el mes anterior */ salto: MesPct | null;
    /** la mayor subida justo después de un mes de caída (distinta del mayor salto) */ remontada: MesPct | null;
  };
  servicios: { total: number; estrella: { nombre: string; n: number; pct: number } | null; /** las dos familias principales y «Otros servicios» */ familias: Array<{ nombre: string; n: number }> };
  clientes: { distintos: number; top: ClienteTop[] };
  /** monto sin IVA de la factura más grande */ facturaMayor: number;
  /** expedientes distintos evaluados */ personas: number;
  /**
   * Después del mes más flojo: promedio de los meses terminados que vinieron después, contra ese mes y contra los
   * mismos meses de antes. null si el mes más flojo no tiene al menos 2 meses terminados después. Opcional: las fotos
   * guardadas antes no lo traen.
   */
  recuperacion?: {
    mesBajo: number; montoBajo: number;
    despues: { desde: number; hasta: number; promedio: number };
    antes: { desde: number; hasta: number; promedio: number } | null;
    /** % entero contra el mes bajo y contra los meses de antes */ pctVsBajo: number; pctVsAntes: number | null;
    /** el mes en curso, si todavía no terminó: lo que lleva */ mesActual: MesMonto | null;
  } | null;
  /** Días entre la factura y su cobro, ponderado por monto (un cobro anticipado cuenta 0). null con menos de 20 cobros con factura. */
  cobranza?: { dias: number; primerSemestre: number | null; segundoSemestre: number | null; n: number } | null;
  /** Clientes (una ficha por empresa) según en cuántos meses distintos del año se les facturó */
  recurrencia?: { total: number; dosOMas: number; seisOMas: number } | null;
  /** Meta mensual contra el ritmo reciente (el promedio después del mes más flojo, o de los últimos 3 meses terminados) */
  meta?: { monto: number; ritmo: number; /** % entero que falta crecer; 0 o negativo = ya se alcanza */ falta: number; mejorMes: MesMonto | null } | null;
  /** null si el año anterior está incompleto en el sistema */
  comparacion: { anioAnterior: number; /** % entero, puede ser negativo */ pct: number; /** true: se comparó hasta la misma fecha del año anterior */ mismoPeriodo: boolean } | null;
}

export const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'] as const;
export const nombreMes = (mes: number, mayuscula = false): string => { const m = MESES[mes - 1] ?? ''; return mayuscula ? m.charAt(0).toUpperCase() + m.slice(1) : m; };
/** «22 de diciembre de 2026» a partir de YYYY-MM-DD (sin zonas horarias: es una fecha de calendario). */
export function fechaLarga(iso: string, conAnio = true): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} de ${nombreMes(m)}${conAnio ? ` de ${a}` : ''}`;
}
export const Q = (n: number): string => `Q${Math.round(n).toLocaleString('en-US')}`;
export const entero = (n: number): string => Math.round(n).toLocaleString('en-US');

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const mesDe = (fecha: string) => Number(fecha.slice(5, 7));
const ultimoDia = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();

/** Familia de un servicio de la Agenda: POLIGRAFO y POLIGRAFO BASIC son «Polígrafo»; SOCIOECONOMICO *, «Socioeconómico». */
export function familiaServicio(servicio: string): string {
  const s = String(servicio ?? '').trim().toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (!s) return 'Otros';
  if (s.startsWith('POLIGRAFO')) return 'Polígrafo';
  if (s.startsWith('SOCIOECONOMICO')) return 'Socioeconómico';
  return s.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
}

/** Llave del ranking de clientes: el NIT (solo dígitos y K) si lo tiene; si no, o si es CF, la ficha misma. */
export function claveCliente(clienteId: string, nit: string | null | undefined): string {
  const n = String(nit ?? '').toUpperCase().replace(/[^0-9K]/g, '');
  return n && n !== 'CF' && n.length >= 4 ? `nit:${n}` : `id:${clienteId}`;
}

/** Montos sin IVA por mes (12 posiciones). */
export function seriePorMes(facturas: readonly FilaFactura[]): number[] {
  const m = new Array<number>(12).fill(0);
  for (const f of facturas) { const i = mesDe(f.fecha) - 1; if (i >= 0 && i < 12) m[i] += num(f.subtotal); }
  return m.map(r2);
}

/**
 * Rachas sobre los meses TERMINADOS (`montos[0]` = enero). El crecimiento de un mes es contra el mes anterior; un mes
 * que viene de cero no tiene porcentaje y no cuenta.
 */
export function calcularRachas(montos: readonly number[]): WrappedDatos['rachas'] {
  const pct: Array<number | null> = montos.map((v, i) => i === 0 || !(montos[i - 1] > 0) ? null : (v - montos[i - 1]) / montos[i - 1] * 100);
  const mp = (i: number): MesPct => ({ mes: i + 1, pct: Math.round(pct[i] as number) });
  // la racha más larga de meses seguidos creciendo (si empatan, la primera)
  let mejor: number[] = [], actual: number[] = [];
  for (let i = 0; i < montos.length; i++) {
    if (pct[i] !== null && (pct[i] as number) > 0) { actual.push(i); if (actual.length > mejor.length) mejor = [...actual]; }
    else actual = [];
  }
  const subidas = pct.map((p, i) => ({ p, i })).filter(x => x.p !== null && (x.p as number) > 0) as Array<{ p: number; i: number }>;
  const salto = subidas.length ? subidas.reduce((a, b) => (b.p > a.p ? b : a)) : null;
  // remontada: sube justo después de un mes que cayó. Si esa subida es también el mayor salto, se toma la siguiente.
  const trasCaida = subidas.filter(x => x.i >= 2 && pct[x.i - 1] !== null && (pct[x.i - 1] as number) < 0 && x.i !== salto?.i);
  const remontada = trasCaida.length ? trasCaida.reduce((a, b) => (b.p > a.p ? b : a)) : null;
  return { creciendo: mejor.length >= 2 ? mejor.map(mp) : null, salto: salto ? mp(salto.i) : null, remontada: remontada ? mp(remontada.i) : null };
}

/** true si el año anterior tiene facturas en todos los meses hasta `hastaMes` (si no, está incompleto en el sistema). */
export function anioAnteriorCompleto(facturasAnterior: readonly FilaFactura[], hastaMes = 12): boolean {
  const con = new Set(facturasAnterior.map(f => mesDe(f.fecha)));
  for (let m = 1; m <= hastaMes; m++) if (!con.has(m)) return false;
  return true;
}

/**
 * Empresas del grupo (Golden Talent, HIT, Polygraphy): lo facturado entre ellas no es venta del año y no entra al
 * Wrapped. Se reconoce por el nombre de la ficha del cliente.
 */
export function esEmpresaDelGrupo(nombre: string | null | undefined): boolean {
  const n = String(nombre ?? '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  return /^(HIT|HIGH IMPACT TALENT|GOLDEN TALENT|POLYGRAPHY)( |$)/.test(n);
}

export function calcularRecuperacion(meses: readonly number[], terminados: readonly MesMonto[], peorMes: MesMonto | null, mesCorte: number, mesCorteTerminado: boolean): WrappedDatos['recuperacion'] {
  if (!peorMes || peorMes.monto <= 0) return null;
  const despues = terminados.filter(m => m.mes > peorMes.mes);
  if (despues.length < 2) return null;
  const prom = (xs: readonly MesMonto[]) => r2(xs.reduce((s, m) => s + m.monto, 0) / xs.length);
  const pDespues = prom(despues);
  const antesMeses = terminados.filter(m => m.mes < peorMes.mes).slice(-despues.length);
  const antes = antesMeses.length === despues.length ? { desde: antesMeses[0].mes, hasta: antesMeses[antesMeses.length - 1].mes, promedio: prom(antesMeses) } : null;
  return {
    mesBajo: peorMes.mes, montoBajo: peorMes.monto,
    despues: { desde: despues[0].mes, hasta: despues[despues.length - 1].mes, promedio: pDespues },
    antes,
    pctVsBajo: Math.round((pDespues - peorMes.monto) / peorMes.monto * 100),
    pctVsAntes: antes && antes.promedio > 0 ? Math.round((pDespues - antes.promedio) / antes.promedio * 100) : null,
    mesActual: !mesCorteTerminado && mesCorte > peorMes.mes ? { mes: mesCorte, monto: r2(meses[mesCorte - 1] ?? 0) } : null,
  };
}

export function calcularCobranza(cobros: readonly FilaCobro[]): WrappedDatos['cobranza'] {
  const con = cobros.filter(c => c.fechaFactura && num(c.monto) > 0);
  if (con.length < 20) return null;
  const dias = (c: FilaCobro) => Math.max(0, Math.round((Date.parse(c.fecha.slice(0, 10)) - Date.parse(String(c.fechaFactura).slice(0, 10))) / 86_400_000));
  const pond = (xs: readonly FilaCobro[]) => { const m = xs.reduce((s, c) => s + num(c.monto), 0); return xs.length >= 10 && m > 0 ? Math.round(xs.reduce((s, c) => s + dias(c) * num(c.monto), 0) / m) : null; };
  return { dias: pond(con) ?? 0, primerSemestre: pond(con.filter(c => mesDe(c.fecha) <= 6)), segundoSemestre: pond(con.filter(c => mesDe(c.fecha) > 6)), n: con.length };
}

export function calcularWrapped(base: BaseWrapped, p: { anio: number; /** YYYY-MM-DD de hoy en Guatemala */ hoy: string; empresa: string }): WrappedDatos {
  const { anio } = p;
  const anioHoy = Number(p.hoy.slice(0, 4));
  const enCurso = anio === anioHoy;
  const corte = enCurso ? p.hoy.slice(0, 10) : `${anio}-12-31`;
  const mesCorte = mesDe(corte);
  const mesCorteTerminado = !enCurso || Number(corte.slice(8, 10)) === ultimoDia(anio, mesCorte);

  const delGrupo = (f: FilaFactura) => !!f.clienteId && esEmpresaDelGrupo(base.clientes[f.clienteId]?.nombre);
  const facturas = base.facturas.filter(f => f.fecha.slice(0, 4) === String(anio) && f.fecha.slice(0, 10) <= corte && !delGrupo(f));
  const sinIva = r2(facturas.reduce((s, f) => s + num(f.subtotal), 0));
  const conIva = r2(facturas.reduce((s, f) => s + num(f.total), 0));

  // por número de factura: una factura en varias filas (centros de costo) cuenta una vez y suma sus filas
  const porFactura = new Map<string, { subtotal: number; fecha: string }>();
  for (const f of facturas) {
    const k = String(f.noFactura ?? '').trim();
    const x = porFactura.get(k) ?? { subtotal: 0, fecha: f.fecha.slice(0, 10) };
    x.subtotal += num(f.subtotal); porFactura.set(k, x);
  }
  const porDia = new Map<string, number>();
  for (const x of porFactura.values()) porDia.set(x.fecha, (porDia.get(x.fecha) ?? 0) + 1);
  const diaTop = [...porDia.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];

  const meses = seriePorMes(facturas);
  const conDatos = meses.map((monto, i) => ({ mes: i + 1, monto })).filter(m => m.mes <= mesCorte);
  const terminados = conDatos.filter(m => m.mes < mesCorte || mesCorteTerminado);
  const mejorMes = conDatos.length && sinIva > 0 ? conDatos.reduce((a, b) => (b.monto > a.monto ? b : a)) : null;
  const peorMes = terminados.length > 1 ? terminados.reduce((a, b) => (b.monto < a.monto ? b : a)) : null;

  const cobros = base.cobros.filter(c => c.fecha.slice(0, 4) === String(anio) && c.fecha.slice(0, 10) <= corte);
  const cobrado = r2(cobros.reduce((s, c) => s + num(c.monto), 0));
  const cobrosMes = new Array<number>(12).fill(0);
  for (const c of cobros) cobrosMes[mesDe(c.fecha) - 1] += num(c.monto);
  const maxCobro = Math.max(...cobrosMes);

  // clientes: «distintos» cuenta fichas de cliente (cliente_id); el ranking junta las fichas que comparten NIT (regla de
  // los reportes: un cliente con dos fichas es un solo cliente). Las filas sin cliente suman al total y no entran al ranking.
  const fichas = new Set<string>();
  const porCliente = new Map<string, { monto: number; facturas: Set<string>; porFicha: Map<string, number> }>();
  for (const f of facturas) {
    if (!f.clienteId) continue;
    fichas.add(f.clienteId);
    const k = claveCliente(f.clienteId, base.clientes[f.clienteId]?.nit);
    const x = porCliente.get(k) ?? { monto: 0, facturas: new Set<string>(), porFicha: new Map<string, number>() };
    x.monto += num(f.subtotal); x.facturas.add(String(f.noFactura ?? '').trim()); x.porFicha.set(f.clienteId, (x.porFicha.get(f.clienteId) ?? 0) + num(f.subtotal));
    porCliente.set(k, x);
  }
  const top: ClienteTop[] = [...porCliente.entries()].sort((a, b) => b[1].monto - a[1].monto || a[0].localeCompare(b[0])).slice(0, 10)
    .map(([, x]) => {
      const principal = [...x.porFicha.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];   // el nombre es el de la ficha que más facturó
      return { nombre: (base.clientes[principal]?.nombre ?? '').trim() || 'Cliente sin nombre', monto: r2(x.monto), facturas: x.facturas.size, pct: sinIva > 0 ? Math.round(x.monto / sinIva * 100) : 0 };
    });

  // servicios por familia
  const porFamilia = new Map<string, number>();
  for (const e of base.evaluaciones) { const k = familiaServicio(e.servicio); porFamilia.set(k, (porFamilia.get(k) ?? 0) + 1); }
  const familiasOrden = [...porFamilia.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const totalEval = base.evaluaciones.length;
  const dos = familiasOrden.slice(0, 2).map(([nombre, n]) => ({ nombre, n }));
  const resto = totalEval - dos.reduce((s, f) => s + f.n, 0);
  const familias = resto > 0 ? [...dos, { nombre: 'Otros servicios', n: resto }] : dos;

  // comparación con el año anterior: solo si está completo en el sistema; un año en curso se compara a la misma fecha
  const corteAnterior = `${anio - 1}${corte.slice(4)}`;
  const anteriores = base.facturasAnterior.filter(f => f.fecha.slice(0, 4) === String(anio - 1) && !delGrupo(f));
  const anterioresPeriodo = enCurso ? anteriores.filter(f => f.fecha.slice(0, 10) <= corteAnterior) : anteriores;
  const sinIvaAnterior = anterioresPeriodo.reduce((s, f) => s + num(f.subtotal), 0);
  const comparacion = sinIva > 0 && sinIvaAnterior > 0 && anioAnteriorCompleto(anteriores, enCurso ? mesCorte : 12)
    ? { anioAnterior: anio - 1, pct: Math.round((sinIva - sinIvaAnterior) / sinIvaAnterior * 100), mismoPeriodo: enCurso && corte.slice(5) !== '12-31' }
    : null;

  const mesesPromedio = enCurso ? mesCorte : 12;
  const recuperacion = calcularRecuperacion(meses, terminados, peorMes, mesCorte, mesCorteTerminado);
  return {
    version: 1, anio, empresa: p.empresa, corte, enCurso,
    facturado: { sinIva, conIva, promedioMensual: r2(sinIva / mesesPromedio), meses: mesesPromedio },
    facturas: { n: porFactura.size, diaTop: diaTop ? { fecha: diaTop[0], n: diaTop[1] } : null },
    cobrado: { monto: cobrado, n: cobros.length, pct: conIva > 0 ? Math.round(cobrado / conIva * 100) : 0, mesTop: maxCobro > 0 ? cobrosMes.indexOf(maxCobro) + 1 : null },
    meses, mejorMes, peorMes,
    rachas: calcularRachas(terminados.map(m => m.monto)),
    servicios: { total: totalEval, estrella: familiasOrden.length ? { nombre: familiasOrden[0][0], n: familiasOrden[0][1], pct: Math.round(familiasOrden[0][1] / totalEval * 100) } : null, familias },
    clientes: { distintos: fichas.size, top },
    facturaMayor: r2(Math.max(0, ...[...porFactura.values()].map(x => x.subtotal))),
    personas: new Set(base.evaluaciones.map(e => e.expedienteId)).size,
    recuperacion,
    cobranza: calcularCobranza(cobros),
    recurrencia: (() => {
      const mesesPor = new Map<string, Set<number>>();
      for (const f of facturas) { if (!f.clienteId) continue; const k = claveCliente(f.clienteId, base.clientes[f.clienteId]?.nit); const x = mesesPor.get(k) ?? new Set<number>(); x.add(mesDe(f.fecha)); mesesPor.set(k, x); }
      const n = [...mesesPor.values()].map(x => x.size);
      return n.length ? { total: n.length, dosOMas: n.filter(x => x >= 2).length, seisOMas: n.filter(x => x >= 6).length } : null;
    })(),
    meta: (() => {
      const m = base.meta; if (!m || !(m.monto > 0)) return null;
      const ult = terminados.slice(-3);
      const ritmo = recuperacion ? recuperacion.despues.promedio : ult.length ? r2(ult.reduce((s, x) => s + x.monto, 0) / ult.length) : 0;
      if (!(ritmo > 0)) return null;
      return { monto: r2(m.monto), ritmo, falta: Math.round((m.monto - ritmo) / ritmo * 100), mejorMes };
    })(),
    comparacion,
  };
}

/** Lo que sale por un enlace público: sin nombres de clientes si el enlace se generó con el interruptor apagado. */
export function paraPublico(d: WrappedDatos, mostrarClientes: boolean): WrappedDatos {
  if (mostrarClientes) return d;
  return { ...d, clientes: { ...d.clientes, top: d.clientes.top.map((c, i) => ({ ...c, nombre: `Cliente ${i + 1}` })) } };
}

export interface CierreWrapped { titulo: string; texto: string }
export function cierrePorDefecto(anio: number): CierreWrapped {
  return { titulo: 'Gracias por un año excelente.', texto: `Este es nuestro Wrapped ${anio}. Estamos contentos de empezar un nuevo año, y estamos listos.` };
}

/** true si `v` tiene la forma de una foto guardada (para no romper la vista con un jsonb viejo o ajeno). */
export function esWrappedDatos(v: unknown): v is WrappedDatos {
  const d = v as WrappedDatos | null;
  return !!d && typeof d === 'object' && d.version === 1 && Number.isInteger(d.anio) && Array.isArray(d.meses) && d.meses.length === 12 && !!d.facturado && !!d.clientes && Array.isArray(d.clientes.top);
}
