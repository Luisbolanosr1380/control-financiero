/**
 * FACTURACIÓN AGENDA · Mapeo expediente → tarifario y factura — PURO (sin IO).
 *
 * Reglas cerradas con el CFO (brief Fase B, §2 y §3):
 *  - Cola = terminado, no cancelado, no eliminado, sin factura y con el cobro
 *    todavía PENDIENTE / sin estado del lado de la Agenda.
 *  - PSICOMETRICAS se excluye por completo (trato aparte): ni como "sin tarifa".
 *  - El PRECIO sale del `tipoPrueba` de la fila, NUNCA de `procesoSolicitado`
 *    (fix "COMPLETO doble"): la Agenda parte un COMPLETO en DOS expedientes
 *    (uno POLIGRAFO, otro SOCIOECONOMICO, ambos con procesoSolicitado =
 *    COMPLETO). Cada fila cobra SOLO su servicio; entre las dos suman el
 *    completo. La suma solo nace de una LISTA en tipoPrueba ("POLIGRAFO,
 *    SOCIOECONOMICO" = completo entero en un registro). "COMPLETO" suelto no
 *    es un servicio → sin tarifa (dato a limpiar en la Agenda).
 *    procesoSolicitado solo decide cuando la fila no trae tipoPrueba y nombra
 *    UN servicio ("SOLO POLIGRAFO").
 *  - categoría ← categoriaPrueba (canon). null → "sin tarifa".
 *  - territorio ← deptoVisita: GUATEMALA → METROPOLITANA; cualquier otro →
 *    DEPARTAMENTAL; vacío → el motor resuelve si el precio es igual en ambos.
 *  - cliente ← empresa.id vía cliente_externo; sin mapeo → "cliente sin mapear".
 *    040: si la empresa es un INTERMEDIARIO de forma A (cada expediente lo paga una empresa distinta), el cliente
 *    sale del pagador del expediente (facturacion_pagador → pagador_alias); sin ninguno → "cliente sin mapear"
 *    con el detalle «Intermediario: falta asignar quién paga». La forma B (prefijo) no cambia la resolución.
 *  - Precio del tarifario SIN IVA; IVA 12 %. No se reimplementa el motor.
 *  - 045 · NO APLICA: la Agenda dice qué se hizo (situacion.ts no cambia); encima, una decisión comercial puede decir
 *    que una prueba cobrable NO se cobra. Dos niveles: la marca POR PRUEBA (facturacion_prueba_no_aplica, se lee
 *    antes que el tarifario) y la fila «no aplica» del TARIFARIO (por cliente y servicio; con intermediario manda su
 *    fila y, si no tiene, la del pagador). En los dos la prueba queda `no_cobra` con `estado_tarifa = 'no_aplica'`:
 *    sale de la cola, de «Falta tarifa» y de En proceso. Q0 sigue siendo «sin tarifa definida», nunca «no se cobra».
 */
import { canonCategoria, canonTipoPrueba, formaPrecio, normalizarTexto, precioConIva, round2, totalesFel, usaCategoria } from '@/lib/tarifario/canon';
import { resolverTarifa, type Tarifa } from '@/lib/tarifario/lookup';
import { nitComparable } from '@/lib/clientes/nit';
import { ESTADOS_EXCLUIDOS, STATUS_COBRO_POR_FACTURAR, montoEfectivo, type ComponentePrecio, type EstadoTarifa, type ExpedienteAgenda, type ExpedienteLocal, type FuenteFechaResultado, type PruebaLocal, type Situacion } from './tipos';
import { resultadoAnticipado, resultadoLegible, servicioPorEstado, situacionDePruebas } from './situacion';
import { fechaResultadoDe, fechasResultadoDeAgenda } from './fecha-resultado';
import { DETALLE_FALTA_PAGADOR, esFormaA, resolverPagador, type ContextoPagador } from './intermediarios';

const compacto = (s: string | null | undefined) => normalizarTexto(s).replace(/[^A-Z0-9]/g, '');

/** PSICOMETRICAS (y sus grafías) no se factura individual: se excluye por completo. */
export function esPsicometrica(exp: Pick<ExpedienteAgenda, 'tipoPrueba' | 'procesoSolicitado'>): boolean {
  return compacto(exp.tipoPrueba).includes('PSICOMETRIC') || compacto(exp.procesoSolicitado).includes('PSICOMETRIC');
}

/** deptoVisita → territorio del tarifario. '' si no viene (polígrafos no tienen visita). */
export function territorioDesdeDepto(depto: string | null | undefined): '' | 'METROPOLITANA' | 'DEPARTAMENTAL' {
  const c = compacto(depto);
  if (!c) return '';
  if (c === 'GUATEMALA' || c === 'GT' || c.startsWith('GUATEMALA') || c.startsWith('CIUDAD') || c.startsWith('METRO')) return 'METROPOLITANA';
  return 'DEPARTAMENTAL';
}

/**
 * Servicios que cobra la fila, a partir de su `tipoPrueba`:
 *  - un servicio ("POLIGRAFO") → ese y nada más, aunque procesoSolicitado diga
 *    COMPLETO (la otra mitad es su propia fila);
 *  - una lista ("POLIGRAFO, SOCIOECONOMICO") → cada servicio, sin repetir;
 *    el token "COMPLETO" dentro de la lista no cuenta ("COMPLETO, SOCIOECONOMICO"
 *    = solo socio);
 *  - sin tipoPrueba utilizable → procesoSolicitado solo si nombra UN servicio
 *    ("SOLO POLIGRAFO"); "COMPLETO" suelto → [] (sin tarifa).
 */
export function serviciosDe(tipoPrueba: string | null | undefined, procesoSolicitado: string | null | undefined): string[] {
  const partes = String(tipoPrueba ?? '').split(/[,+/;]|\s+Y\s+/i).map(canonTipoPrueba).filter(t => t && t !== 'COMPLETO');
  const unicos = [...new Set(partes)];
  if (unicos.length) return unicos;
  const p = canonTipoPrueba(procesoSolicitado);
  return p && p !== 'COMPLETO' ? [p] : [];
}

/** Texto del servicio cobrado: un servicio, o la lista unida con " + " (completo en un registro). '' si no hay. */
export function tipoCobrado(procesoSolicitado: string | null | undefined, tipoPrueba: string | null | undefined): string {
  return serviciosDe(tipoPrueba, procesoSolicitado).join(' + ');
}

/** La fila es una MITAD de un completo: procesoSolicitado = COMPLETO pero cobra un solo servicio. */
export function esMitadDeCompleto(e: Pick<ExpedienteAgenda, 'tipoPrueba' | 'procesoSolicitado'>): boolean {
  return compacto(e.procesoSolicitado).includes('COMPLET') && serviciosDe(e.tipoPrueba, e.procesoSolicitado).length === 1;
}

/** Categoría del expediente: el doc del 28-oct manda `categoriaPrueba`; `categoria` es el alias viejo. */
export function categoriaDe(exp: Pick<ExpedienteAgenda, 'categoriaPrueba' | 'categoria'>): string {
  return String(exp.categoriaPrueba ?? exp.categoria ?? '').trim();
}

/** 045: motivo de una prueba que el TARIFARIO marca «no aplica» (regla por cliente y servicio). */
export const MOTIVO_NO_APLICA_TARIFARIO = 'no aplica tarifa: acuerdo con el cliente (tarifario)';
/** 045: llave de la marca «no aplica» por prueba: expediente de la Agenda + servicio de la prueba (el FEE es su propio servicio). */
export const claveNoAplica = (idExterno: string, servicio: string): string => `${String(idExterno).trim()}|${normalizarTexto(servicio)}`;
/** 045: marca vigente de una prueba (facturacion_prueba_no_aplica sin revertir). */
export interface MarcaNoAplica { motivo: string; usuario: string }

export interface ContextoPrecio extends ContextoPagador {
  /** empresa.id de la Agenda → NIT comparable del cliente de financiero (solo mapeos activos). */
  nitPorEmpresa: ReadonlyMap<string, string>;
  tarifas: readonly Tarifa[];
  /** 018: empresa.id → motivo de las empresas marcadas "no se factura" (gana sobre el mapeo; las psicométricas ganan primero). */
  noFacturaEmpresas?: ReadonlyMap<string, string>;
  /** 045: claveNoAplica(idExterno, servicio) → marca vigente «no aplica» de esa prueba. Se lee antes que el tarifario. */
  noAplicaPrueba?: ReadonlyMap<string, MarcaNoAplica>;
}

/** 024: una prueba calculada (situación + precio), tal como va a facturacion_componente. 025: + fecha de resultado candidata (la RPC decide si la fija). */
export interface PruebaCalculada {
  servicio: string; estadoPrueba: string; situacion: Situacion; motivo: string;
  categoria: string; territorio: string; monto: number | null; estadoTarifa: EstadoTarifa; detalleTarifa: string; tarifarioId: string | null; aprobada: boolean | null;
  fechaResultado: string | null; fechaResultadoFuente: FuenteFechaResultado | null;
}

export interface Clasificacion {
  estado: EstadoTarifa;
  nit: string | null;
  tipoCobrado: string;
  categoriaCanon: string;
  territorio: string;
  /** Sin IVA. null si no está resuelta. (Resolución de precio de TODOS los servicios de la fila, sin mirar estados.) */
  monto: number | null;
  componentes: ComponentePrecio[];
  detalle: string;
  /** 024: las pruebas con su situación (cobra / pendiente / no_cobra) y su precio individual. */
  pruebas: PruebaCalculada[];
  /** 040: solo en una empresa de forma A: uuid del cliente que paga ESTE expediente (null = falta asignar). undefined = manda el mapeo de la empresa. */
  pagadorClienteId?: string | null;
}

/** Huella de las pruebas calculadas: si no cambia, re-resolver no reescribe el expediente. (025: la fecha REAL de la Agenda entra en la huella; la detectada no, porque la base la fija una sola vez.) */
export const firmaPruebas = (pruebas: readonly PruebaCalculada[]): string =>
  pruebas.map(p => [p.servicio, p.situacion, p.estadoPrueba, p.monto ?? '', p.estadoTarifa, p.detalleTarifa, p.tarifarioId ?? '', p.aprobada ?? '', p.fechaResultadoFuente === 'agenda' ? p.fechaResultado ?? '' : ''].join('|')).join(';');

/**
 * Clasifica un expediente de la Agenda contra el mapeo de clientes y el tarifario (motor existente).
 * `opts.detectadoEn`: `ocurrido` del aviso que trajo el cambio (025: fuente 'detectado' de la fecha de resultado).
 */
export function clasificarExpediente(exp: ExpedienteAgenda, ctx: ContextoPrecio, opts: { detectadoEn?: string | null } = {}): Clasificacion {
  const servicios = serviciosDe(exp.tipoPrueba, exp.procesoSolicitado);
  const tipo = servicios.join(' + ');
  const cat = canonCategoria(categoriaDe(exp));
  const ter = territorioDesdeDepto(exp.deptoVisita);
  // 024: situación de cada prueba (el socio cancelado con visita realizada se vuelve el FEE).
  // 025: y su fecha de resultado candidata (agenda → detectado → fecha_entrega → sin_dato; pendiente → null).
  const decisiones = situacionDePruebas(exp, servicios).map(d => {
    const f = fechaResultadoDe(exp, d.servicio, d.situacion, { unaPrueba: servicios.length === 1, detectadoEn: opts.detectadoEn });
    return { ...d, fechaResultado: f.fecha, fechaResultadoFuente: f.fuente, motivo: f.inconsistencia ? `${d.motivo} · ${f.inconsistencia}` : d.motivo };
  });
  // 045: la prueba no se cobra por decisión comercial (marca por prueba o fila «no aplica» del tarifario).
  const comoNoAplica = (d: (typeof decisiones)[number], motivo: string, detalleTarifa: string, tarifarioId: string | null): PruebaCalculada => ({ ...d, situacion: 'no_cobra', motivo, categoria: cat, territorio: ter, monto: null, estadoTarifa: 'no_aplica', detalleTarifa, tarifarioId, aprobada: null });
  const porMarca = (d: (typeof decisiones)[number]): PruebaCalculada | null => {
    const m = ctx.noAplicaPrueba?.get(claveNoAplica(exp.id, d.servicio));
    return m ? comoNoAplica(d, `no aplica: ${m.motivo} (${m.usuario})`, `No aplica: ${m.motivo} (${m.usuario}). Marcada en Por facturar; se puede deshacer.`, null) : null;
  };
  const sinPrecio = (estadoTarifa: EstadoTarifa, detalleTarifa: string, conMarcas = false): PruebaCalculada[] => decisiones.map(d => (conMarcas ? porMarca(d) : null) ?? ({ ...d, categoria: cat, territorio: ter, monto: null, estadoTarifa, detalleTarifa, tarifarioId: null, aprobada: null }));
  const empresaId = String(exp.empresa?.id ?? '').trim();
  // 040: en una empresa de forma A el cliente es el que paga ESTE expediente (asignación → alias), no el de la empresa.
  const formaA = esFormaA(empresaId, ctx);
  const pagador = formaA ? resolverPagador(exp, ctx) : null;
  const nitDeEmpresa = formaA ? (pagador?.nit ?? null) : empresaId ? (ctx.nitPorEmpresa.get(empresaId) ?? null) : null;
  const base = { tipoCobrado: tipo, categoriaCanon: cat, territorio: ter, componentes: [] as ComponentePrecio[], ...(formaA ? { pagadorClienteId: pagador?.clienteId ?? null } : {}) };
  // 034: la psicométrica sigue EXCLUIDA de la cola, pero resuelve su cliente (mismo mapeo) y conserva su componente PSICOMETRICAS
  // (cobra al terminar) para que un paquete prepagado de psicométricas la descuente; sin paquete, como hoy.
  if (esPsicometrica(exp)) { const detalle = 'PSICOMETRICAS no se factura individual: trato aparte (solo un paquete prepagado la descuenta).'; return { ...base, estado: 'excluido_psicometrica', nit: nitDeEmpresa, monto: null, detalle, pruebas: sinPrecio('excluido_psicometrica', detalle) }; }
  if (empresaId && ctx.noFacturaEmpresas?.has(empresaId)) { const detalle = `La empresa está marcada como "no se factura" por este flujo (${ctx.noFacturaEmpresas.get(empresaId) || 'interno / no aplica'}).`; return { ...base, estado: 'excluido_no_factura', nit: null, monto: null, detalle, pruebas: sinPrecio('excluido_no_factura', detalle) }; }
  const nit = nitDeEmpresa;
  if (!nit) { const detalle = formaA ? DETALLE_FALTA_PAGADOR : empresaId ? `La empresa "${exp.empresa?.nombre ?? empresaId}" no está mapeada a un cliente de financiero.` : 'El expediente no trae empresa.'; return { ...base, estado: 'cliente_sin_mapear', nit: null, monto: null, detalle, pruebas: sinPrecio('cliente_sin_mapear', detalle, true) }; }
  if (!servicios.length) {
    // "COMPLETO" suelto no es un servicio: cada mitad viene en su propia fila con POLIGRAFO o SOCIOECONOMICO.
    const detalle = compacto(exp.procesoSolicitado).includes('COMPLET')
      ? 'La fila dice COMPLETO pero no trae el servicio (tipoPrueba): cada mitad de un completo viene en su propia fila como POLIGRAFO o SOCIOECONOMICO. Dato a revisar en la Agenda; no se cobra a ciegas.'
      : 'El expediente no trae tipo de prueba ni proceso solicitado.';
    return { ...base, estado: 'sin_tarifa', nit, monto: null, detalle, pruebas: [] };
  }
  // Precio de UN servicio (forma de precio del servicio; categoría/territorio del expediente).
  const precioDe = (s: string): { ok: true; partes: Tarifa[]; avisos: string[] } | { ok: false; mensaje: string; /** 045: la fila «no aplica» que decidió */ noAplica?: Tarifa } => {
    // Solo las formas con categoría (matriz y SOCIO VIRTUAL) la exigen: SOCIO EMPRESARIAL / FEE (por territorio) e INFORNET (único) resuelven sin ella.
    if (usaCategoria(formaPrecio(s)) && !cat) return { ok: false, mensaje: `${s} se cobra por categoría y el expediente no trae categoría de prueba (PRE EMPLEO / RUTINA / ESPECIFICO).` };
    // 041: lo que llega POR un intermediario se cobra a su precio pactado; si al intermediario le falta ese servicio
    // (o está en Q0), manda el tarifario del cliente que paga. Lo que llega directo del cliente no pasa por acá.
    const tInt = empresaId ? ctx.tarifaIntermediario?.get(empresaId) : undefined;
    if (tInt && tInt.nit !== nit) {
      const ri = resolverTarifa(ctx.tarifas, { nit: tInt.nit, tipoPrueba: s, categoria: cat, territorio: ter || undefined });
      if (ri.estado === 'ok') return { ok: true, partes: ri.componentes ?? [ri.tarifa], avisos: [...ri.avisos, `Precio del intermediario ${tInt.nombre}.`] };
      // 045: la fila «no aplica» gana en el nivel donde está: si el intermediario la tiene, no se mira al pagador.
      if (ri.estado === 'no_aplica') return { ok: false, noAplica: ri.tarifa, mensaje: `${ri.mensaje} Regla del intermediario ${tInt.nombre}.` };
    }
    const r = resolverTarifa(ctx.tarifas, { nit, tipoPrueba: s, categoria: cat, territorio: ter || undefined });
    if (r.estado === 'no_aplica') return { ok: false, noAplica: r.tarifa, mensaje: r.mensaje };
    if (r.estado !== 'ok') return { ok: false, mensaje: r.mensaje };
    return { ok: true, partes: r.componentes ?? [r.tarifa], avisos: r.avisos };
  };
  // 024: cada prueba con su propio precio (el FEE con su tarifa; sin tarifa no bloquea a las demás).
  const pruebas: PruebaCalculada[] = decisiones.map(d => {
    // 045: la marca por prueba se lee antes que el tarifario; después, la fila «no aplica» del tarifario.
    const marcada = porMarca(d);
    if (marcada) return marcada;
    const p = precioDe(d.servicio);
    if (!p.ok && p.noAplica) return comoNoAplica(d, MOTIVO_NO_APLICA_TARIFARIO, p.mensaje, p.noAplica.id);
    if (!p.ok) return { ...d, categoria: cat, territorio: ter, monto: null, estadoTarifa: 'sin_tarifa', detalleTarifa: p.mensaje, tarifarioId: null, aprobada: null };
    const t = p.partes[0];
    return { ...d, categoria: canonCategoria(t.categoria), territorio: normalizarTexto(t.territorio), monto: round2(p.partes.reduce((a, x) => a + Number(x.monto), 0)), estadoTarifa: 'resuelta', detalleTarifa: [...new Set(p.avisos)].join(' '), tarifarioId: t.id, aprobada: !!t.aprobadoEn };
  });
  // Resolución de precio del expediente entero (como antes del cobro por prueba): cada servicio de la fila se cotiza y se SUMA solo si la fila trae varios.
  const partes: Tarifa[] = []; const avisos: string[] = [];
  const prefijo = (s: string) => (servicios.length > 1 ? `${s}: ` : '');
  // 045: si ninguna prueba se cobra por «no aplica», el expediente entero queda 'no_aplica' (no 'sin_tarifa').
  const DETALLE_NO_APLICA = 'No aplica tarifa: acordado que no se cobra.';
  if (pruebas.length && pruebas.every(p => p.estadoTarifa === 'no_aplica')) return { ...base, estado: 'no_aplica', nit, monto: null, detalle: DETALLE_NO_APLICA, pruebas };
  for (const s of servicios) {
    const r = precioDe(s);
    if (!r.ok && r.noAplica) continue;   // 045: ese servicio no se cobra: no suma ni deja al expediente «sin tarifa»
    if (!r.ok) return { ...base, estado: 'sin_tarifa', nit, monto: null, detalle: prefijo(s) + r.mensaje, pruebas };
    partes.push(...r.partes); avisos.push(...r.avisos);
  }
  if (!partes.length) return { ...base, estado: 'no_aplica', nit, monto: null, detalle: DETALLE_NO_APLICA, pruebas };
  const monto = round2(partes.reduce((s, t) => s + Number(t.monto), 0));
  return {
    ...base, estado: 'resuelta', nit, monto,
    componentes: partes.map(t => ({ tipoPrueba: canonTipoPrueba(t.tipoPrueba), categoria: canonCategoria(t.categoria), territorio: normalizarTexto(t.territorio), monto: Number(t.monto), tarifarioId: t.id, aprobada: !!t.aprobadoEn })),
    detalle: [...new Set(avisos)].join(' '),
    pruebas,
  };
}

/**
 * true si el cobro del lado de la Agenda sigue pendiente: status de cobro null / '' / PENDIENTE /
 * SIN_STATUS **y** estatus de pago distinto de PAGADO (021). Génesis paga por provisión: el
 * statusCobro queda PENDIENTE pero estatusPago = PAGADO → ya no cuenta como por facturar.
 * null y 'NO PAGADO' SÍ siguen en cola (igualdad exacta con PAGADO, sin tildes/mayúsculas).
 * Misma semántica que facturacion_agenda_cobro_pendiente(s_status, s_pago) en SQL.
 */
export function cobroPendiente(statusCobro: string | null | undefined, estatusPago?: string | null): boolean {
  const s = normalizarTexto(statusCobro).replace(/ /g, '_');
  const statusPendiente = (STATUS_COBRO_POR_FACTURAR as readonly string[]).includes(s) || s === 'SIN_STATUS';
  return statusPendiente && normalizarTexto(estatusPago) !== 'PAGADO';
}

export type ExpedienteCola = Pick<ExpedienteLocal, 'terminado' | 'cancelado' | 'eliminado' | 'estadoTarifa' | 'statusCobroExterno' | 'estatusPagoExterno' | 'arranqueExcluido' | 'pruebas'>;

/**
 * 024: el EXPEDIENTE deja pasar a la cola: vigente (no eliminado, no excluido), con cobro pendiente (y no pagado)
 * en la Agenda (021) y (022) no anterior al arranque del cliente. `terminado` ya no va acá: lo exige cada prueba
 * según su servicio (pruebaEnCola). Misma regla que facturacion_componente_en_cola en SQL.
 */
export function expedienteEnCola(e: Omit<ExpedienteCola, 'pruebas'>): boolean {
  return !e.eliminado && !ESTADOS_EXCLUIDOS.includes(e.estadoTarifa) && cobroPendiente(e.statusCobroExterno, e.estatusPagoExterno) && !e.arranqueExcluido;
}

/** 024: la PRUEBA está en cola: cobra, sin factura, sin detalle vivo; POLIGRAFO/SOCIO/FEE no exigen `terminado`, los demás sí. */
export function pruebaEnCola(p: Pick<PruebaLocal, 'servicio' | 'situacion' | 'facturaId' | 'detalleId' | 'cubiertaPor'>, e: Omit<ExpedienteCola, 'pruebas'>): boolean {
  // 034: una prueba cubierta por un paquete prepagado ya está cobrada por el anticipo: fuera de la cola (igual que facturacion_componente_en_cola en SQL).
  return expedienteEnCola(e) && p.situacion === 'cobra' && !p.facturaId && !p.detalleId && !p.cubiertaPor && (servicioPorEstado(p.servicio) || (e.terminado && !e.cancelado));
}
/** 048: la prueba quedó marcada como facturada por anticipado (entró a un detalle sin resultado). */
export const esAnticipada = (p: Pick<PruebaLocal, 'anticipadaEn'>): boolean => !!p.anticipadaEn;
/** 048: la prueba es una línea válida de un detalle: tiene resultado cobrable, o sigue pendiente pero está marcada como anticipada. Igual que facturacion_componente_linea en SQL. */
export const lineaDeDetalle = (p: Pick<PruebaLocal, 'situacion' | 'anticipadaEn'>): boolean => p.situacion === 'cobra' || (p.situacion === 'pendiente' && esAnticipada(p));
/**
 * 048: la prueba se puede facturar POR ANTICIPADO: sigue pendiente, sin factura, sin detalle, no cubierta por paquete, con
 * precio (tarifa resuelta y monto efectivo > 0), y su expediente está vivo: no eliminado, no excluido, no cancelado, con
 * cobro pendiente en la Agenda y no anterior al arranque. Misma regla que detalle_facturacion_crear_pruebas (p_anticipadas).
 */
/** 048: lo mismo que pruebaAnticipable salvo el precio (para avisar «falta el precio» en una prueba en proceso). */
export function anticipableSalvoPrecio(p: Pick<PruebaLocal, 'situacion' | 'facturaId' | 'detalleId' | 'cubiertaPor'>, e: Omit<ExpedienteCola, 'pruebas'>): boolean {
  return p.situacion === 'pendiente' && !p.facturaId && !p.detalleId && !p.cubiertaPor && !e.cancelado && expedienteEnCola(e);
}
export function pruebaAnticipable(p: Parameters<typeof anticipableSalvoPrecio>[0] & Parameters<typeof conPrecioEfectivo>[0], e: Omit<ExpedienteCola, 'pruebas'>): boolean {
  return anticipableSalvoPrecio(p, e) && conPrecioEfectivo(p);
}
/** 034: pruebas cubiertas por un paquete prepagado (consumo vigente): se muestran aparte, fuera de los totales por facturar. */
export const pruebasCubiertas = (e: Pick<ExpedienteLocal, 'pruebas'>): PruebaLocal[] => e.pruebas.filter(p => !!p.cubiertaPor);
export const pruebasEnCola = <T extends ExpedienteCola>(e: T): T['pruebas'] => e.pruebas.filter(p => pruebaEnCola(p, e));
/** 037: la prueba tiene precio para cobrar: tarifa resuelta y monto EFECTIVO > 0 (igual que `estado_tarifa = 'resuelta' and coalesce(monto_ajustado, monto_calculado, 0) > 0` en SQL). */
export const conPrecioEfectivo = (p: Pick<PruebaLocal, 'estadoTarifa' | 'montoCalculado' | 'montoAjustado'>): boolean => p.estadoTarifa === 'resuelta' && (montoEfectivo(p) ?? 0) > 0;
/** Pruebas que se pueden facturar hoy: en cola, con precio resuelto > 0 (037: monto efectivo). */
export const pruebasFacturables = <T extends ExpedienteCola>(e: T): T['pruebas'] => pruebasEnCola(e).filter(conPrecioEfectivo);
/** Pruebas que esperan resultado (informativo). */
export const pruebasPendientes = (e: Pick<ExpedienteLocal, 'pruebas'>): PruebaLocal[] => e.pruebas.filter(p => p.situacion === 'pendiente' && !p.facturaId);

/** En cola "Por facturar": el expediente tiene al menos una prueba en cola (024). */
export function enCola(e: ExpedienteCola): boolean { return pruebasEnCola(e).length > 0; }

/** 022: ¿la fecha de ingreso es anterior al arranque del cliente? ('YYYY-MM-DD' compara bien como texto; sin fecha → no se excluye). */
export function antesDelArranque(fechaIngreso: string | null | undefined, facturarDesde: string | null | undefined): boolean {
  return !!facturarDesde && !!fechaIngreso && fechaIngreso.slice(0, 10) < facturarDesde.slice(0, 10);
}

/** Con precio y en cola: alguna prueba se puede facturar hoy (024). */
export const conPrecio = (e: ExpedienteCola): boolean => pruebasFacturables(e).length > 0;
/** Se puede meter en un detalle nuevo (las reservadas en otro detalle ya no cuentan como en cola). */
export const facturable = (e: ExpedienteCola): boolean => conPrecio(e);
/** Monto sin IVA cobrable hoy del expediente (suma de sus pruebas facturables). */
export const montoFacturable = (e: ExpedienteCola): number => round2(pruebasFacturables(e).reduce((s, p) => s + (montoEfectivo(p) ?? 0), 0));
/** 030: lo mismo con IVA, como lo verá la factura: suma de los precios con IVA de cada prueba (no conIva de la suma). */
export const montoFacturableConIva = (e: ExpedienteCola): number => round2(pruebasFacturables(e).reduce((s, p) => s + precioConIva(montoEfectivo(p) ?? 0), 0));

/** Un expediente de la Agenda → la fila que se guarda (sin id ni timestamps). */
export function expedienteALocal(exp: ExpedienteAgenda, c: Clasificacion): Omit<ExpedienteLocal, 'id' | 'facturaId' | 'facturaAppId' | 'noFactura' | 'facturadoEn' | 'facturadoPor' | 'writebackEstado' | 'writebackDetalle' | 'writebackEn' | 'cobroWritebackEstado' | 'cobroWritebackDetalle' | 'detalleId' | 'updatedAt' | 'pruebas'> & { pruebas: PruebaLocal[]; pruebasFirma: string } {
  const cobro = exp.cobro ?? {};
  const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const txt = (v: unknown): string => String(v ?? '').trim();
  return {
    fuente: 'agenda',
    idExterno: exp.id,
    empresaIdExterno: txt(exp.empresa?.id),
    empresaNombreExterno: txt(exp.empresa?.nombre),
    nitResuelto: c.nit,
    clienteId: null,
    persona: txt(exp.nombre),
    puesto: txt(exp.puesto),
    solicitante: txt(exp.solicitante),
    tipoPrueba: txt(exp.tipoPrueba),
    categoriaPrueba: categoriaDe(exp),
    procesoSolicitado: txt(exp.procesoSolicitado),
    deptoVisita: txt(exp.deptoVisita),
    tipoCobrado: c.tipoCobrado,
    categoriaCanon: c.categoriaCanon,
    territorioResuelto: c.territorio,
    fechaIngreso: exp.fechaIngreso || null,
    fechaEntrega: exp.fechaEntrega || null,
    statusProceso: txt(exp.statusProceso),
    terminado: !!exp.terminado,
    cancelado: !!exp.cancelado,
    eliminado: !!exp.eliminado,
    enVistaFacturacion: typeof exp.enVistaFacturacion === 'boolean' ? exp.enVistaFacturacion : null,
    statusCobroExterno: cobro.statusCobro ?? null,
    estatusPagoExterno: cobro.estatusPago ?? null,
    montoExterno: num(cobro.monto),
    numeroFacturaExterno: cobro.numeroFactura ?? null,
    fechaFacturaExterno: cobro.fechaFactura ?? null,
    cobroMegapaca: num(cobro.cobroMegapaca),
    costoVisita: num(cobro.costoVisita),
    montoCalculado: c.monto,
    estadoTarifa: c.estado,
    detalleTarifa: c.detalle,
    componentes: c.componentes,
    estadoPoligrafo: txt(exp.estadoPoligrafo) || null,
    estadoSocio: txt(exp.estadoSocio) || null,
    fechaResultadoPoligrafo: fechasResultadoDeAgenda(exp).poligrafo,
    fechaResultadoSocio: fechasResultadoDeAgenda(exp).socio,
    pruebas: [],
    pruebasFirma: firmaPruebas(c.pruebas),
    creadoEnExterno: exp.creadoEn || null,
    actualizadoEnExterno: exp.actualizadoEn || null,
    actualizadoEnExternoCrudo: exp.actualizadoEn || null,
  };
}

// ── Factura: líneas por centro de costo + detalle por servicio ──────────────

export interface CentroCostoRef { id: string; nombre: string; activo?: boolean }

/**
 * Centro de costo sugerido para un servicio, por nombre del centro (de la base
 * de ESTE deploy): POLIGRAF* → "Poligrafia" (no Xela); SOCIO* → "Socioeconomicos";
 * INFORNET / VISITA / FORENSE → Socioeconomicos. null si no hay uno claro: el
 * usuario lo elige en el diálogo.
 */
export function centroPorServicio(tipoPrueba: string, centros: readonly CentroCostoRef[]): string | null {
  const activos = centros.filter(c => c.activo !== false);
  const buscar = (pred: (n: string) => boolean) => activos.find(c => pred(compacto(c.nombre)))?.id ?? null;
  const t = compacto(tipoPrueba);
  if (t.includes('POLIGRAF')) return buscar(n => n.includes('POLIGRAF') && !n.includes('XELA')) ?? buscar(n => n.includes('POLIGRAF'));
  if (t.includes('SOCIO') || t.includes('INFORNET') || t.includes('VISITA') || t.includes('FORENSE')) return buscar(n => n.includes('SOCIO'));
  return null;
}

export interface LineaFactura { centroCostoId: string; subtotal: number; iva: number; total: number }
export interface DetalleFactura { idExterno: string; componenteId: string; tipoPrueba: string; categoria: string; territorio: string; monto: number; centroCostoId: string; persona: string; /** 024: "Polígrafo — aprobó" */ resultado: string }
/** 024: una prueba elegida para facturar, con los datos del expediente que necesita la factura. */
export interface PruebaParaFactura extends Pick<PruebaLocal, 'id' | 'idExterno' | 'servicio' | 'estadoPrueba' | 'categoria' | 'territorio'> { /** 037: monto EFECTIVO sin IVA (precio especial o tarifa) */ monto: number; persona: string; /** 048: facturada por anticipado y todavía en curso: el renglón dice su estado real y «(anticipado)» */ enCurso?: boolean }

/** Una prueba cualquiera (p. ej. reservada en un detalle) con la persona, lista para armar la factura. */
export const pruebaParaFactura = (p: PruebaLocal, persona: string): PruebaParaFactura => ({ id: p.id, idExterno: p.idExterno, servicio: p.servicio, estadoPrueba: p.estadoPrueba, categoria: p.categoria, territorio: p.territorio, monto: round2(montoEfectivo(p) ?? 0), persona, enCurso: p.situacion === 'pendiente' });

/** Pruebas facturables de una lista de expedientes, con la persona (lo que entra al detalle / a la factura). */
export function pruebasParaFactura(expedientes: readonly ExpedienteLocal[], filtro?: (p: PruebaLocal) => boolean): PruebaParaFactura[] {
  const out: PruebaParaFactura[] = [];
  for (const e of expedientes) for (const p of pruebasFacturables(e)) if (!filtro || filtro(p)) out.push({ id: p.id, idExterno: p.idExterno, servicio: p.servicio, estadoPrueba: p.estadoPrueba, categoria: p.categoria, territorio: p.territorio, monto: round2(montoEfectivo(p) ?? 0), persona: e.persona });
  return out;
}

/**
 * Arma la factura de un grupo de PRUEBAS de UN cliente (024): un renglón de detalle por
 * prueba (persona + servicio + resultado legible) y una línea por centro de costo con
 * subtotal (sin IVA) + IVA 12 % + total. `centroDe(servicio)` decide el centro de cada
 * servicio; si devuelve null, se reporta en `sinCentro`.
 */
export function armarFactura(pruebas: readonly PruebaParaFactura[], centroDe: (tipoPrueba: string) => string | null): { lineas: LineaFactura[]; detalle: DetalleFactura[]; subtotal: number; iva: number; total: number; sinCentro: string[] } {
  const detalle: DetalleFactura[] = []; const sinCentro = new Set<string>();
  for (const p of pruebas) {
    const cc = centroDe(p.servicio);
    if (!cc) sinCentro.add(p.servicio);
    detalle.push({ idExterno: p.idExterno, componenteId: p.id, tipoPrueba: p.servicio, categoria: p.categoria, territorio: p.territorio, monto: round2(Number(p.monto ?? 0)), centroCostoId: cc ?? '', persona: p.persona, resultado: p.enCurso ? resultadoAnticipado(p.servicio, p.estadoPrueba) : resultadoLegible(p.servicio, p.estadoPrueba) });
  }
  // 030 (regla FEL): por centro de costo, el total es la suma de los precios con IVA de sus pruebas, la base es
  // total / 1.12 y el IVA va por resta; el total de la factura es la suma de las líneas.
  const porCentro = new Map<string, number[]>();
  for (const d of detalle) (porCentro.get(d.centroCostoId) ?? porCentro.set(d.centroCostoId, []).get(d.centroCostoId)!).push(d.monto);
  const lineas: LineaFactura[] = [...porCentro].map(([centroCostoId, montos]) => { const { base, iva, total } = totalesFel(montos); return { centroCostoId, subtotal: base, iva, total }; });
  const subtotal = round2(lineas.reduce((s, l) => s + l.subtotal, 0));
  const iva = round2(lineas.reduce((s, l) => s + l.iva, 0));
  const total = round2(lineas.reduce((s, l) => s + l.total, 0));
  return { lineas, detalle, subtotal, iva, total, sinCentro: [...sinCentro] };
}

/**
 * 024: los números de factura de un expediente (todas sus pruebas facturadas, en orden) unidos con " / ", y el monto sin IVA facturado.
 * 034: una prueba cubierta por un paquete aporta el número del anticipo («F-123 (PAQ-0001)», o «PAQ-0001» sin factura) y su precio unitario:
 * «F-140 / F-123 (PAQ-0001)». Mismo token que paquete_token en SQL.
 */
export function facturasDelExpediente(e: Pick<ExpedienteLocal, 'pruebas' | 'noFactura' | 'montoCalculado'>): { numero: string; montoSinIva: number } {
  const fact = e.pruebas.filter(p => p.facturaId && p.noFactura).sort((a, b) => (a.facturadoEn ?? '').localeCompare(b.facturadoEn ?? '') || a.servicio.localeCompare(b.servicio));
  const cub = e.pruebas.filter(p => !!p.cubiertaPor).sort((a, b) => (a.cubiertaPor!.fecha ?? '').localeCompare(b.cubiertaPor!.fecha ?? '') || a.servicio.localeCompare(b.servicio));
  const numeros = [...new Set([...fact.map(p => p.noFactura!), ...cub.map(p => (p.cubiertaPor!.noFactura && p.cubiertaPor!.noFactura.trim() ? `${p.cubiertaPor!.noFactura.trim()} (${p.cubiertaPor!.correlativo})` : p.cubiertaPor!.correlativo))])];
  if (!numeros.length) return { numero: e.noFactura ?? '', montoSinIva: e.montoCalculado ?? 0 };
  return { numero: numeros.join(' / '), montoSinIva: Math.round((fact.reduce((s, p) => s + (montoEfectivo(p) ?? 0), 0) + cub.reduce((s, p) => s + (p.cubiertaPor!.precioUnitario ?? 0), 0)) * 100) / 100 };
}

/** Monto que se escribe de vuelta a la Agenda por expediente: con IVA (como lo registra Golden hoy) o sin IVA. */
export function montoParaAgenda(montoSinIva: number, modo: 'con_iva' | 'sin_iva'): number {
  return modo === 'sin_iva' ? round2(montoSinIva) : precioConIva(montoSinIva);   // 030: el precio redondo de la prueba (450, no 401.79 + 12 %)
}

/** NIT comparable del mapeo (mismo criterio que el tarifario). */
export const nitMapeo = (nit: string | null | undefined): string => nitComparable(nit);
