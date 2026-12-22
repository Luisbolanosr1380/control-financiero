/**
 * FACTURACIÓN AGENDA (migración 016) — lectura y escritura en Supabase.
 *
 * Trae de la Agenda de Golden los expedientes de evaluación, los clasifica
 * contra el mapeo de clientes (`cliente_externo`) y el tarifario (motor de
 * `src/lib/tarifario/`), los deja en `facturacion_expediente` (cola "Por
 * facturar"), emite la factura en financiero (RPC `facturacion_agenda_emitir`:
 * factura + detalle + vínculo en UNA transacción) y escribe de vuelta a la
 * Agenda SOLO el cobro (`POST /facturas`, `POST /lote`).
 *
 * Consistencia (brief §7): si la factura quedó creada pero la Agenda falló, el
 * expediente queda con `writeback_estado` 'pendiente' / 'conflicto' / 'error'
 * (nunca "facturado en Agenda") y se puede reintentar sin duplicar la factura.
 * Un 409 no se reintenta en loop: se vuelve a leer el expediente y se decide.
 */
import { supabase, fetchAll } from '@/lib/supabase/client';
import { nuevoIdEscritura, rpc, uuidOpcional, uuidRequerido } from '@/lib/supabase/writes';
import { nitComparable, nitEsPlaceholder } from '@/lib/clientes/nit';
import { nombresDe } from '@/lib/clientes/buscar';
import { normalizarTexto, precioConIva } from '@/lib/tarifario/canon';
import { indiceAlias, nombreBase, resolverNit } from '@/lib/tarifario/lookup';
import { obtenerFechaHoyGuatemala } from '@/lib/utils/fechas';
import { configAgenda } from '@/lib/facturacion-agenda/config';
import { AgendaApiError, crearAgendaApi, idsDe, resumirCuerpo, type AgendaApi, type LogSaliente } from '@/lib/facturacion-agenda/agenda-api';
import { montoAnticipado, resumirAnticipadasSinResultado, type ResumenAnticipadasSinResultado } from '@/lib/facturacion-agenda/anticipadas';
import { antesDelArranque, armarFactura, centroPorServicio, clasificarExpediente, expedienteALocal, facturasDelExpediente, montoParaAgenda, conPrecioEfectivo, esAnticipada, pruebaAnticipable, pruebaEnCola, pruebaParaFactura, type ContextoPrecio, type PruebaCalculada, type PruebaParaFactura } from '@/lib/facturacion-agenda/mapeo';
export { facturasDelExpediente };
import { agruparPorCliente, kpisPorFacturar, parseClave, type GrupoCliente, type KpisPorFacturar } from '@/lib/facturacion-agenda/resumen';
import { diaGuatemala } from '@/lib/facturacion-agenda/fecha-resultado';
import { ETIQUETA_WRITEBACK, FUENTE_AGENDA, type ClienteExterno, type EmpresaNoFactura, type ComponentePrecio, type DetalleFacturaExpediente, type EstadoTarifa, type ExpedienteAgenda, type ExpedienteLocal, type FuenteFechaResultado, type PruebaLocal, type Situacion, type SyncEstado, type WritebackEstado } from '@/lib/facturacion-agenda/tipos';
import { servicioPorEstado } from '@/lib/facturacion-agenda/situacion';
import { parseProduccion, type ProduccionMensual } from '@/lib/facturacion-agenda/produccion';
import { facturasCobradas } from '@/lib/facturacion-agenda/estado-factura';
import type { CambioAviso } from '@/lib/facturacion-agenda/aviso';
import { AVISO_AGENDA_VACIO, contarLiberacion, type AvisoAgendaLiberacion, type LiberacionEstado } from '@/lib/facturacion-agenda/liberacion';
import { getTarifario } from './tarifario';
import { getClientes } from './clientes';
import { aplicarPaquetes, listarPaquetes } from './paquetes';
import { nitsDe, type Paquete } from '@/lib/paquetes/paquete';
import { getCentrosCostoActivos, type CentroCosto } from './centros';
import type { Customer } from '@/lib/types';
import { calzaPrefijo, indicePagadores, resolverPagador, resumirIntermediarios, sugerirPagador, textoGeneradoPor, type ResumenIntermediario } from '@/lib/facturacion-agenda/intermediarios';
import { filasIntermediarios, getIntermediarios, intermediarioPorEmpresa, leerPagadores } from './intermediarios';
import { vistaEnProceso } from './en-proceso';
import { leerNoAplica } from './no-aplica';
import type { ResumenEnProceso } from '@/lib/facturacion-agenda/en-proceso';

const FUENTE = FUENTE_AGENDA;

// ── Filas ───────────────────────────────────────────────────────────────────

interface ExpRow {
  id: string; fuente: string; id_externo: string; empresa_id_externo: string | null; empresa_nombre_externo: string | null; nit_resuelto: string | null; cliente_id: string | null;
  persona: string | null; puesto: string | null; solicitante: string | null; tipo_prueba: string | null; categoria_prueba: string | null; proceso_solicitado: string | null; depto_visita: string | null;
  tipo_cobrado: string | null; categoria_canon: string | null; territorio_resuelto: string | null; fecha_ingreso: string | null; fecha_entrega: string | null; status_proceso: string | null;
  terminado: boolean; cancelado: boolean; eliminado: boolean; en_vista_facturacion: boolean | null;
  status_cobro_externo: string | null; estatus_pago_externo: string | null; monto_externo: number | string | null; numero_factura_externo: string | null; fecha_factura_externo: string | null; cobro_megapaca: number | string | null; costo_visita: number | string | null;
  monto_calculado: number | string | null; estado_tarifa: EstadoTarifa; detalle_tarifa: string | null; componentes: ComponentePrecio[] | null;
  creado_en_externo: string | null; actualizado_en_externo: string | null;
  factura_id: string | null; factura_app_id: string | null; no_factura: string | null; facturado_en: string | null; facturado_por: string | null;
  writeback_estado: WritebackEstado | null; writeback_detalle: string | null; writeback_en: string | null; cobro_writeback_estado: string | null; cobro_writeback_detalle: string | null;
  detalle_id?: string | null;
  /** 024 */ estado_poligrafo?: string | null; estado_socio?: string | null; pruebas_firma?: string | null;
  /** 025 */ fecha_resultado_poligrafo?: string | null; fecha_resultado_socio?: string | null;
  /** 044 */ liberado_de?: string | null; liberado_en?: string | null; liberado_por?: string | null; liberacion_estado?: LiberacionEstado | null; liberacion_detalle?: string | null;
  raw: unknown; updated_at: string | null;
}

/** 024: fila de facturacion_componente. */
interface PruebaRow {
  id: string; expediente_id: string; id_externo: string; servicio: string; estado_prueba: string | null; situacion: Situacion; motivo: string | null; categoria: string | null; territorio: string | null;
  monto_calculado: number | string | null; estado_tarifa: EstadoTarifa; detalle_tarifa: string | null; tarifario_id: string | null; aprobada: boolean | null;
  detalle_id: string | null; factura_id: string | null; no_factura: string | null; facturado_en: string | null; facturado_por: string | null;
  /** 025 */ fecha_resultado?: string | null; fecha_resultado_fuente?: FuenteFechaResultado | null;
  /** 029 */ diferida_hasta?: string | null;
  /** 037 */ monto_ajustado?: number | string | null; ajuste_motivo?: string | null; ajuste_motivo_cliente?: boolean | null; ajustado_por?: string | null; ajustado_en?: string | null;
  /** 048 */ anticipada_en?: string | null; anticipada_por?: string | null; anticipada_motivo?: string | null;
}
const rowToPrueba = (r: PruebaRow): PruebaLocal => ({
  id: r.id, expedienteId: r.expediente_id, idExterno: r.id_externo, servicio: r.servicio, estadoPrueba: r.estado_prueba ?? '', situacion: r.situacion, motivo: r.motivo ?? '', categoria: r.categoria ?? '', territorio: r.territorio ?? '',
  montoCalculado: num(r.monto_calculado), estadoTarifa: r.estado_tarifa, detalleTarifa: r.detalle_tarifa ?? '', tarifarioId: r.tarifario_id, aprobada: r.aprobada,
  detalleId: r.detalle_id, facturaId: r.factura_id, noFactura: r.no_factura, facturadoEn: r.facturado_en, facturadoPor: r.facturado_por,
  fechaResultado: r.fecha_resultado ?? null, fechaResultadoFuente: r.fecha_resultado_fuente ?? null, diferidaHasta: r.diferida_hasta ?? null, cubiertaPor: null,
  // 037: precio especial (una base sin la 037 no trae las columnas → sin ajuste)
  montoAjustado: num(r.monto_ajustado), ajusteMotivo: r.ajuste_motivo ?? '', ajusteMotivoCliente: r.ajuste_motivo_cliente === true, ajustadoPor: r.ajustado_por ?? null, ajustadoEn: r.ajustado_en ?? null,
  // 048: facturación anticipada (una base sin la 048 no trae las columnas → no anticipada)
  anticipadaEn: r.anticipada_en ?? null, anticipadaPor: r.anticipada_por ?? null, anticipadaMotivo: r.anticipada_motivo ?? null,
});
const num = (v: number | string | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));
const txt = (v: string | null | undefined): string => v ?? '';
/** `actualizadoEn` exacto del raw guardado (la Agenda compara el string que ella misma mandó). */
const crudoDe = (raw: unknown): string | null => { const v = raw && typeof raw === 'object' ? (raw as { actualizadoEn?: unknown }).actualizadoEn : null; return typeof v === 'string' && v ? v : null; };
const siActualizadoEnDe = (r: { actualizadoEnExternoCrudo: string | null; actualizadoEnExterno: string | null }): string | undefined => r.actualizadoEnExternoCrudo ?? r.actualizadoEnExterno ?? undefined;

export const rowToLocal = (r: ExpRow): ExpedienteLocal => ({
  id: r.id, fuente: r.fuente, idExterno: r.id_externo, empresaIdExterno: txt(r.empresa_id_externo), empresaNombreExterno: txt(r.empresa_nombre_externo), nitResuelto: r.nit_resuelto, clienteId: r.cliente_id,
  persona: txt(r.persona), puesto: txt(r.puesto), solicitante: txt(r.solicitante), tipoPrueba: txt(r.tipo_prueba), categoriaPrueba: txt(r.categoria_prueba), procesoSolicitado: txt(r.proceso_solicitado), deptoVisita: txt(r.depto_visita),
  tipoCobrado: txt(r.tipo_cobrado), categoriaCanon: txt(r.categoria_canon), territorioResuelto: txt(r.territorio_resuelto), fechaIngreso: r.fecha_ingreso, fechaEntrega: r.fecha_entrega, statusProceso: txt(r.status_proceso),
  terminado: !!r.terminado, cancelado: !!r.cancelado, eliminado: !!r.eliminado, enVistaFacturacion: r.en_vista_facturacion,
  statusCobroExterno: r.status_cobro_externo, estatusPagoExterno: r.estatus_pago_externo, montoExterno: num(r.monto_externo), numeroFacturaExterno: r.numero_factura_externo, fechaFacturaExterno: r.fecha_factura_externo, cobroMegapaca: num(r.cobro_megapaca), costoVisita: num(r.costo_visita),
  montoCalculado: num(r.monto_calculado), estadoTarifa: r.estado_tarifa, detalleTarifa: txt(r.detalle_tarifa), componentes: Array.isArray(r.componentes) ? r.componentes : [],
  creadoEnExterno: r.creado_en_externo, actualizadoEnExterno: r.actualizado_en_externo, actualizadoEnExternoCrudo: crudoDe(r.raw) ?? r.actualizado_en_externo,
  facturaId: r.factura_id, facturaAppId: r.factura_app_id, noFactura: r.no_factura, facturadoEn: r.facturado_en, facturadoPor: r.facturado_por,
  writebackEstado: r.writeback_estado, writebackDetalle: r.writeback_detalle, writebackEn: r.writeback_en, cobroWritebackEstado: r.cobro_writeback_estado, cobroWritebackDetalle: r.cobro_writeback_detalle,
  detalleId: r.detalle_id ?? null,
  estadoPoligrafo: r.estado_poligrafo ?? null, estadoSocio: r.estado_socio ?? null, pruebas: [],
  fechaResultadoPoligrafo: r.fecha_resultado_poligrafo ?? null, fechaResultadoSocio: r.fecha_resultado_socio ?? null,
  // 044: de qué factura anulada / refacturada se liberó y cómo va el aviso a la Agenda (una base sin la 044 no trae las columnas)
  liberadoDe: r.liberado_de ?? null, liberadoEn: r.liberado_en ?? null, liberadoPor: r.liberado_por ?? null, liberacionEstado: r.liberacion_estado ?? null, liberacionDetalle: r.liberacion_detalle ?? null,
  updatedAt: r.updated_at,
});

type FilaEspejo = ReturnType<typeof expedienteALocal> & { clienteId: string | null; raw: unknown; /** 024 */ pruebasCalc: PruebaCalculada[] };
const espejoARow = (l: FilaEspejo): Record<string, unknown> => ({
  fuente: FUENTE, id_externo: l.idExterno, empresa_id_externo: l.empresaIdExterno || null, empresa_nombre_externo: l.empresaNombreExterno || null, nit_resuelto: l.nitResuelto, cliente_id: l.clienteId,
  persona: l.persona || null, puesto: l.puesto || null, solicitante: l.solicitante || null, tipo_prueba: l.tipoPrueba || null, categoria_prueba: l.categoriaPrueba || null, proceso_solicitado: l.procesoSolicitado || null, depto_visita: l.deptoVisita || null,
  tipo_cobrado: l.tipoCobrado || null, categoria_canon: l.categoriaCanon || null, territorio_resuelto: l.territorioResuelto || null, fecha_ingreso: l.fechaIngreso, fecha_entrega: l.fechaEntrega, status_proceso: l.statusProceso || null,
  terminado: l.terminado, cancelado: l.cancelado, eliminado: l.eliminado, en_vista_facturacion: l.enVistaFacturacion,
  status_cobro_externo: l.statusCobroExterno, estatus_pago_externo: l.estatusPagoExterno, monto_externo: l.montoExterno, numero_factura_externo: l.numeroFacturaExterno, fecha_factura_externo: l.fechaFacturaExterno, cobro_megapaca: l.cobroMegapaca, costo_visita: l.costoVisita,
  monto_calculado: l.montoCalculado, estado_tarifa: l.estadoTarifa, detalle_tarifa: l.detalleTarifa || null, componentes: l.componentes,
  creado_en_externo: l.creadoEnExterno, actualizado_en_externo: l.actualizadoEnExterno, raw: l.raw, updated_at: new Date().toISOString(),
  estado_poligrafo: l.estadoPoligrafo, estado_socio: l.estadoSocio, pruebas_firma: l.pruebasFirma,
  fecha_resultado_poligrafo: l.fechaResultadoPoligrafo, fecha_resultado_socio: l.fechaResultadoSocio,
});
/** 025: columnas que solo existen con la migración 025 (si la base no la tiene, el upsert se reintenta sin ellas). */
const COLUMNAS_025 = ['fecha_resultado_poligrafo', 'fecha_resultado_socio'];
const sinColumnas025 = (row: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(row).filter(([k]) => !COLUMNAS_025.includes(k)));
const falta025 = (msg: string): boolean => /fecha_resultado|cambios|id_externo.*facturacion_webhook_evento/.test(msg);

type Consulta = { range(a: number, b: number): PromiseLike<{ data: unknown; error: { message: string } | null }> };
/** Agota la paginación de PostgREST (cap de 1000) para una consulta con filtros arbitrarios. */
async function paginar<T>(hacer: () => Consulta, contexto: string): Promise<T[]> {
  const PAGE = 1000; const out: T[] = [];
  for (let p = 0; ; p++) {
    const { data, error } = await hacer().range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) throw new Error(`${contexto}: ${error.message}`);
    const rows = (data ?? []) as T[]; out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/** Como paginar(), pero si la columna detalle_id no existe (sin 019) reintenta sin ella. */
async function paginarTolerante<T>(hacer: () => Consulta, contexto: string): Promise<T[]> {
  try { return await paginar<T>(hacer, contexto); }
  catch (e) { if (/detalle_id/.test(e instanceof Error ? e.message : String(e))) return []; throw e; }
}

/** true si la 016 está aplicada en esta base. */
export async function facturacionAgendaDisponible(): Promise<boolean> {
  const sb = supabase(); if (!sb) return false;
  const { error } = await sb.from('facturacion_expediente').select('id').limit(1);
  return !error;
}

// ── Mapeo de clientes ───────────────────────────────────────────────────────

interface MapeoRow { id: string; fuente: string; empresa_id_externo: string; empresa_nombre_externo: string | null; nit: string; cliente_id: string | null; activo: boolean; creado_por: string | null; no_factura?: boolean | null; motivo_no_factura?: string | null; updated_at?: string | null; /** 022 */ facturar_desde?: string | null; /** 040 */ intermediario_id?: string | null; pagador_por_expediente?: boolean | null }
const rowToMapeo = (r: MapeoRow): ClienteExterno => ({ id: r.id, fuente: r.fuente, empresaIdExterno: r.empresa_id_externo, empresaNombreExterno: r.empresa_nombre_externo ?? '', nit: r.nit, clienteId: r.cliente_id, activo: !!r.activo, creadoPor: r.creado_por ?? '', noFactura: !!r.no_factura, motivoNoFactura: r.motivo_no_factura ?? '' , facturarDesde: r.facturar_desde ? String(r.facturar_desde).slice(0, 10) : null, intermediarioId: r.intermediario_id ?? null, pagadorPorExpediente: r.pagador_por_expediente === true });

export async function getMapeos(): Promise<ClienteExterno[]> {
  try { return (await fetchAll<MapeoRow>('cliente_externo', { eq: { fuente: FUENTE } })).map(rowToMapeo); } catch { return []; }
}

export const nitPorEmpresa = (mapeos: readonly ClienteExterno[]): Map<string, string> => new Map(mapeos.filter(m => m.activo && m.nit && !m.noFactura && !m.pagadorPorExpediente).map(m => [m.empresaIdExterno, m.nit]));   // 040: en forma A manda quién paga cada expediente
/** 040: empresas de forma A (cada expediente lo paga una empresa distinta). No depende de `activo` ni del NIT de la fila. */
export const formaAPorEmpresa = (mapeos: readonly ClienteExterno[]): Set<string> => new Set(mapeos.filter(m => m.pagadorPorExpediente && m.intermediarioId).map(m => m.empresaIdExterno));
/** 022: empresa.id → fecha de arranque ('YYYY-MM-DD'). Vale aunque el mapeo esté inactivo o sin NIT (una empresa sin mapear también puede tener corte). */
export const arranquePorEmpresa = (mapeos: readonly ClienteExterno[]): Map<string, string> => new Map(mapeos.filter(m => m.facturarDesde).map(m => [m.empresaIdExterno, m.facturarDesde!]));
/** 022: anota `arranqueExcluido` en cada expediente según el corte de su empresa (no se guarda: se calcula al leer). */
export const anotarArranque = <T extends Pick<ExpedienteLocal, 'empresaIdExterno' | 'fechaIngreso' | 'arranqueExcluido'>>(exps: T[], arranque: ReadonlyMap<string, string>): T[] => {
  if (!arranque.size) return exps;
  for (const e of exps) { const d = arranque.get(e.empresaIdExterno); if (d && antesDelArranque(e.fechaIngreso, d)) e.arranqueExcluido = true; }
  return exps;
};
/** 018: empresas marcadas "no se factura" → motivo. */
export const noFacturaPorEmpresa = (mapeos: readonly ClienteExterno[]): Map<string, string> => new Map(mapeos.filter(m => m.activo && m.noFactura).map(m => [m.empresaIdExterno, m.motivoNoFactura]));

export interface Contexto extends ContextoPrecio { mapeos: ClienteExterno[]; clienteUuidPorEmpresa: Map<string, string>; /** 040: prefijos de la Agenda de los intermediarios activos (una empresa nueva «WALMART/XYZ» queda etiquetada en el sync) */ prefijos: { prefijo: string; intermediarioId: string }[] }
export async function cargarContexto(): Promise<Contexto> {
  // 045: las marcas «no aplica» por prueba (vacío sin la migración) viajan en el contexto: el mapeo las lee antes que el tarifario.
  const [tarifas, mapeos, noAplicaPrueba] = await Promise.all([getTarifario(), getMapeos(), leerNoAplica()]);
  // 040: quién paga cada expediente de las empresas de forma A (solo se lee si hay alguna) y los prefijos de los intermediarios.
  const formaA = formaAPorEmpresa(mapeos);
  const [pagadores, intermediarios] = await Promise.all([formaA.size ? leerPagadores() : Promise.resolve(null), mapeos.some(m => m.intermediarioId) ? getIntermediarios() : Promise.resolve([])]);
  return {
    tarifas, mapeos, nitPorEmpresa: nitPorEmpresa(mapeos), noFacturaEmpresas: noFacturaPorEmpresa(mapeos),
    clienteUuidPorEmpresa: new Map(mapeos.filter(m => m.activo && m.clienteId && !m.noFactura && !m.pagadorPorExpediente).map(m => [m.empresaIdExterno, m.clienteId!])),
    pagadorPorExpediente: formaA, pagadorDeExpediente: pagadores?.deExpediente ?? new Map(), pagadorAlias: pagadores?.alias ?? new Map(),
    prefijos: intermediarios.filter(i => i.activo && i.prefijoAgenda).map(i => ({ prefijo: i.prefijoAgenda!, intermediarioId: i.id })),
    tarifaIntermediario: tarifaPorEmpresa(mapeos, intermediarios),
    noAplicaPrueba,
  };
}

/** 041: empresa de la Agenda → tarifario de su intermediario (solo intermediarios activos con tarifa_nit). */
function tarifaPorEmpresa(mapeos: readonly ClienteExterno[], ints: readonly { id: string; nombre: string; activo: boolean; tarifaNit?: string | null }[]): Map<string, { nit: string; nombre: string }> {
  const porId = new Map(ints.filter(i => i.activo && i.tarifaNit).map(i => [i.id, { nit: i.tarifaNit!, nombre: i.nombre }]));
  const out = new Map<string, { nit: string; nombre: string }>();
  for (const m of mapeos) { const t = m.intermediarioId ? porId.get(m.intermediarioId) : undefined; if (t) out.set(m.empresaIdExterno, t); }
  return out;
}

/**
 * 040 · PREFIJO: una empresa NUEVA de la Agenda (sin fila en cliente_externo) cuyo nombre empieza con el prefijo de un
 * intermediario («WALMART/XYZ») queda ligada a él. Solo pone la etiqueta: nit vacío, sin cliente → sigue «sin mapear».
 * Nunca toca una fila existente (insert que ignora duplicados). Fail-soft: el sync no se cae por esto.
 */
async function etiquetarPorPrefijo(exps: readonly ExpedienteAgenda[], ctx: Contexto): Promise<void> {
  if (!ctx.prefijos?.length) return;
  const sb = supabase(); if (!sb) return;
  const conocidas = new Set(ctx.mapeos.map(m => m.empresaIdExterno));
  const nuevas = new Map<string, { nombre: string; intermediarioId: string }>();
  for (const e of exps) {
    const id = String(e?.empresa?.id ?? '').trim(), nombre = String(e?.empresa?.nombre ?? '').trim();
    if (!id || conocidas.has(id) || nuevas.has(id)) continue;
    const p = ctx.prefijos.find(x => calzaPrefijo(nombre, x.prefijo));
    if (p) nuevas.set(id, { nombre, intermediarioId: p.intermediarioId });
  }
  if (!nuevas.size) return;
  const filas = [...nuevas].map(([empresaId, v]) => ({ fuente: FUENTE, empresa_id_externo: empresaId, empresa_nombre_externo: v.nombre || null, nit: '', cliente_id: null, activo: false, creado_por: 'sync (prefijo)', intermediario_id: v.intermediarioId, pagador_por_expediente: false }));
  const { error } = await sb.from('cliente_externo').upsert(filas, { onConflict: 'fuente,empresa_id_externo', ignoreDuplicates: true });
  if (error) { console.error('etiquetarPorPrefijo:', error.message); return; }
  for (const f of filas) ctx.mapeos.push({ id: '', fuente: FUENTE, empresaIdExterno: f.empresa_id_externo, empresaNombreExterno: f.empresa_nombre_externo ?? '', nit: '', clienteId: null, activo: false, creadoPor: f.creado_por, noFactura: false, motivoNoFactura: '', facturarDesde: null, intermediarioId: f.intermediario_id, pagadorPorExpediente: false });
}

export type MapeoResult = { ok: true; nit: string; clienteNombre: string; reclasificados: number } | { ok: false; error: string };

/** Mapea una empresa de la Agenda a un cliente de financiero (por su id de app) y re-resuelve sus expedientes. */
export async function guardarMapeo(input: { empresaIdExterno: string; empresaNombreExterno?: string; clienteAppId: string }, actor: string): Promise<MapeoResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const empresaId = String(input.empresaIdExterno ?? '').trim();
  if (!empresaId) return { ok: false, error: 'Falta la empresa de la Agenda.' };
  const cliente = (await getClientes()).find(c => c.id === input.clienteAppId);
  if (!cliente) return { ok: false, error: 'El cliente elegido no existe.' };
  if (cliente.activo === false) return { ok: false, error: `El cliente ${cliente.name} está inactivo.` };
  const nit = nitComparable(cliente.nit);
  if (nitEsPlaceholder(nit)) return { ok: false, error: `El cliente ${cliente.name} no tiene NIT: cargáselo antes de mapearlo (el tarifario va por NIT).` };
  const clienteUuid = await uuidOpcional('clientes', input.clienteAppId);
  const { error } = await sb.from('cliente_externo').upsert({
    fuente: FUENTE, empresa_id_externo: empresaId, empresa_nombre_externo: (input.empresaNombreExterno ?? '').trim() || null,
    nit, cliente_id: clienteUuid, activo: true, creado_por: actor, no_factura: false, motivo_no_factura: null, updated_at: new Date().toISOString(),
  }, { onConflict: 'fuente,empresa_id_externo' });
  if (error) return { ok: false, error: `No se pudo guardar el mapeo: ${error.message}` };
  const reclasificados = await reclasificar({ empresaIdExterno: empresaId });
  return { ok: true, nit, clienteNombre: cliente.name, reclasificados };
}

export type NoFacturaResult = { ok: true; reclasificados: number; estado: 'marcada' | 'quitada' } | { ok: false; error: string };

export interface EmpresaRef { empresaIdExterno: string; empresaNombreExterno?: string }
export type LoteResult = { ok: true; aplicadas: number; reclasificados: number; nit?: string; clienteNombre?: string } | { ok: false; error: string };

const empresasValidas = (empresas: readonly EmpresaRef[]): EmpresaRef[] => {
  const vistos = new Set<string>(); const out: EmpresaRef[] = [];
  for (const e of empresas ?? []) { const id = String(e?.empresaIdExterno ?? '').trim(); if (id && !vistos.has(id)) { vistos.add(id); out.push({ empresaIdExterno: id, empresaNombreExterno: (e.empresaNombreExterno ?? '').trim() }); } }
  return out;
};

/** MASIVO: mapea varias empresas de la Agenda al MISMO cliente (Walmart/… → la matriz) en un solo write y re-resuelve todas de una. */
export async function guardarMapeoLote(input: { empresas: EmpresaRef[]; clienteAppId: string }, actor: string): Promise<LoteResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const empresas = empresasValidas(input.empresas);
  if (!empresas.length) return { ok: false, error: 'Elegí al menos una empresa.' };
  if (empresas.length > 500) return { ok: false, error: 'Hasta 500 empresas por lote.' };
  const cliente = (await getClientes()).find(c => c.id === input.clienteAppId);
  if (!cliente) return { ok: false, error: 'El cliente elegido no existe.' };
  if (cliente.activo === false) return { ok: false, error: `El cliente ${cliente.name} está inactivo.` };
  const nit = nitComparable(cliente.nit);
  if (nitEsPlaceholder(nit)) return { ok: false, error: `El cliente ${cliente.name} no tiene NIT: cargáselo antes de mapearlo (el tarifario va por NIT).` };
  const clienteUuid = await uuidOpcional('clientes', input.clienteAppId);
  const ahora = new Date().toISOString();
  const { error } = await sb.from('cliente_externo').upsert(empresas.map(e => ({
    fuente: FUENTE, empresa_id_externo: e.empresaIdExterno, empresa_nombre_externo: e.empresaNombreExterno || null,
    nit, cliente_id: clienteUuid, activo: true, creado_por: actor, no_factura: false, motivo_no_factura: null, updated_at: ahora,
  })), { onConflict: 'fuente,empresa_id_externo' });
  if (error) return { ok: false, error: `No se pudo guardar el mapeo: ${error.message}` };
  const reclasificados = await reclasificar({ empresasIdExterno: empresas.map(e => e.empresaIdExterno) });
  return { ok: true, aplicadas: empresas.length, reclasificados, nit, clienteNombre: cliente.name };
}

/** MASIVO: marca varias empresas como "no se factura" con UN motivo; conserva el mapeo que tuvieran. */
export async function marcarNoFacturaLote(input: { empresas: EmpresaRef[]; motivo?: string }, actor: string): Promise<LoteResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const empresas = empresasValidas(input.empresas);
  if (!empresas.length) return { ok: false, error: 'Elegí al menos una empresa.' };
  if (empresas.length > 500) return { ok: false, error: 'Hasta 500 empresas por lote.' };
  const motivo = String(input.motivo ?? '').trim().replace(/\s+/g, ' ').slice(0, 200);
  const previos = new Map((await getMapeos()).map(m => [m.empresaIdExterno, m]));
  const ahora = new Date().toISOString();
  const { error } = await sb.from('cliente_externo').upsert(empresas.map(e => { const p = previos.get(e.empresaIdExterno); return {
    fuente: FUENTE, empresa_id_externo: e.empresaIdExterno, empresa_nombre_externo: e.empresaNombreExterno || p?.empresaNombreExterno || null,
    nit: p?.nit ?? '', cliente_id: p?.clienteId ?? null, activo: true, creado_por: actor, no_factura: true, motivo_no_factura: motivo || null, updated_at: ahora,
  }; }), { onConflict: 'fuente,empresa_id_externo' });
  if (error) return { ok: false, error: /no_factura/.test(error.message) ? 'Falta aplicar la migración 018_agenda_no_factura en esta base.' : `No se pudo marcar: ${error.message}` };
  const reclasificados = await reclasificar({ empresasIdExterno: empresas.map(e => e.empresaIdExterno) });
  return { ok: true, aplicadas: empresas.length, reclasificados };
}

/**
 * 018: marca una empresa de la Agenda como "no se factura" por este flujo (interna /
 * intercompany / reclutamiento = Fase A). Todos sus expedientes, presentes y futuros, pasan
 * a 'excluido_no_factura'. Si ya estaba mapeada a un NIT, el mapeo se conserva para
 * cuando se quite la marca. Reversible con quitarNoFactura().
 */
export async function marcarNoFactura(input: { empresaIdExterno: string; empresaNombreExterno?: string; motivo?: string }, actor: string): Promise<NoFacturaResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const empresaId = String(input.empresaIdExterno ?? '').trim();
  if (!empresaId) return { ok: false, error: 'Falta la empresa de la Agenda.' };
  const motivo = String(input.motivo ?? '').trim().replace(/\s+/g, ' ').slice(0, 200);
  const previo = (await getMapeos()).find(m => m.empresaIdExterno === empresaId);
  const { error } = await sb.from('cliente_externo').upsert({
    fuente: FUENTE, empresa_id_externo: empresaId, empresa_nombre_externo: (input.empresaNombreExterno ?? '').trim() || previo?.empresaNombreExterno || null,
    nit: previo?.nit ?? '', cliente_id: previo?.clienteId ?? null, activo: true, creado_por: actor, no_factura: true, motivo_no_factura: motivo || null, updated_at: new Date().toISOString(),
  }, { onConflict: 'fuente,empresa_id_externo' });
  if (error) return { ok: false, error: /no_factura/.test(error.message) ? 'Falta aplicar la migración 018_agenda_no_factura en esta base.' : `No se pudo marcar la empresa: ${error.message}` };
  const reclasificados = await reclasificar({ empresaIdExterno: empresaId });
  return { ok: true, reclasificados, estado: 'marcada' };
}

/** 018: quita la marca "no se factura": la empresa vuelve a su mapeo (si lo tenía) o a "cliente sin mapear". */
export async function quitarNoFactura(empresaIdExterno: string, actor: string): Promise<NoFacturaResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const empresaId = String(empresaIdExterno ?? '').trim();
  const previo = (await getMapeos()).find(m => m.empresaIdExterno === empresaId);
  if (!previo || !previo.noFactura) return { ok: false, error: 'La empresa no está marcada como "no se factura".' };
  const { error } = await sb.from('cliente_externo').update({ no_factura: false, motivo_no_factura: null, activo: !!previo.nit, creado_por: actor, updated_at: new Date().toISOString() }).eq('fuente', FUENTE).eq('empresa_id_externo', empresaId);
  if (error) return { ok: false, error: `No se pudo quitar la marca: ${error.message}` };
  const reclasificados = await reclasificar({ empresaIdExterno: empresaId });
  return { ok: true, reclasificados, estado: 'quitada' };
}

// ── Espejo de expedientes ───────────────────────────────────────────────────

/**
 * Guarda (upsert por fuente + id_externo) las filas espejo y, por lote, sus PRUEBAS (024, RPC
 * facturacion_componentes_sincronizar: nunca pisa detalle_id / factura_id / facturado_*). NO toca
 * factura_id ni los estados de write-back del expediente.
 */
export async function upsertExpedientes(filas: FilaEspejo[]): Promise<number> {
  const sb = supabase(); if (!sb) throw new Error('Supabase no está configurado.');
  let n = 0;
  for (let i = 0; i < filas.length; i += 200) {
    const parte = filas.slice(i, i + 200);
    const lote = parte.map(espejoARow);
    let { error } = await sb.from('facturacion_expediente').upsert(lote, { onConflict: 'fuente,id_externo' });
    if (error && falta025(error.message)) ({ error } = await sb.from('facturacion_expediente').upsert(lote.map(sinColumnas025), { onConflict: 'fuente,id_externo' }));   // sin la 025: el espejo se guarda sin las fechas de la Agenda
    if (error) throw new Error(`facturacion_expediente upsert: ${error.message}`);
    // 025: la fecha de resultado candidata viaja con cada prueba; la RPC decide si la fija (nunca pisa una ya fijada; 'agenda' siempre gana).
    const items = parte.map(f => ({ id_externo: f.idExterno, componentes: f.pruebasCalc.map(p => ({ servicio: p.servicio, estado_prueba: p.estadoPrueba, situacion: p.situacion, motivo: p.motivo, categoria: p.categoria, territorio: p.territorio, monto_calculado: p.monto, estado_tarifa: p.estadoTarifa, detalle_tarifa: p.detalleTarifa, tarifario_id: p.tarifarioId, aprobada: p.aprobada, fecha_resultado: p.fechaResultado, fecha_resultado_fuente: p.fechaResultadoFuente })) }));
    const { error: eC } = await sb.rpc('facturacion_componentes_sincronizar', { p_fuente: FUENTE, p_items: items });
    if (eC && !rpcNoExiste(eC)) throw new Error(`facturacion_componentes_sincronizar: ${eC.message}`);   // sin la 024: el espejo queda sin pruebas (la pantalla avisa)
    n += lote.length;
  }
  // 034: en el mismo paso, los paquetes prepagados descuentan (o revierten) según la situación nueva de cada prueba. Fail-soft.
  if (filas.length) await aplicarPaquetes(null, 'sync').catch(e => console.error('paquete_aplicar_consumos:', e instanceof Error ? e.message : String(e)));
  return n;
}

/**
 * Clasifica (mapeo + tarifario + situación de cada prueba) y guarda expedientes tal como vienen de la Agenda.
 * `opts.detectadoEn` (025): `ocurrido` del aviso del webhook → fecha "detectada" de las pruebas que pasan a tener resultado.
 */
export async function procesarExpedientes(exps: readonly ExpedienteAgenda[], ctx: Contexto, opts: { detectadoEn?: string | null } = {}): Promise<number> {
  const filas: FilaEspejo[] = [];
  for (const e of exps) {
    if (!e || typeof e !== 'object' || !e.id) continue;
    const c = clasificarExpediente(e, ctx, opts);
    // 040: en una empresa de forma A el cliente del expediente es el que paga (null mientras falte asignarlo).
    filas.push({ ...expedienteALocal(e, c), clienteId: c.pagadorClienteId !== undefined ? c.pagadorClienteId : ctx.clienteUuidPorEmpresa.get(String(e.empresa?.id ?? '')) ?? null, raw: e, pruebasCalc: c.pruebas });
  }
  if (filas.length) await etiquetarPorPrefijo(exps, ctx).catch(e => console.error('etiquetarPorPrefijo:', e instanceof Error ? e.message : String(e)));
  return filas.length ? upsertExpedientes(filas) : 0;
}

/**
 * Re-resuelve contra el mapeo y el tarifario ACTUALES los expedientes sin factura
 * (a partir del `raw` guardado). Así un "sin tarifa" se resuelve solo cuando el
 * CFO carga la tarifa, y un "cliente sin mapear" al mapear la empresa.
 */
export async function reclasificar(filtro: { empresaIdExterno?: string; empresasIdExterno?: string[]; /** 040: solo estos expedientes (al asignar quién paga) */ idsExternos?: string[]; /** solo los expedientes ya resueltos a este NIT (tras tocar su tarifario) */ nit?: string } = {}, ctxDado?: Contexto): Promise<number> {
  const sb = supabase(); if (!sb) return 0;
  const ctx = ctxDado ?? await cargarContexto();
  const rows = await paginar<{ id_externo: string; raw: ExpedienteAgenda | null; estado_tarifa: EstadoTarifa; monto_calculado: number | string | null; nit_resuelto: string | null; detalle_tarifa: string | null; pruebas_firma?: string | null }>(() => {
    // 024: todo lo vigente sin factura completa (también los no terminados: el polígrafo de un expediente abierto entra a la cola).
    let q = sb.from('facturacion_expediente').select('id_externo, raw, estado_tarifa, monto_calculado, nit_resuelto, detalle_tarifa, pruebas_firma').eq('fuente', FUENTE).is('factura_id', null).eq('eliminado', false).order('id_externo');
    if (filtro.empresaIdExterno) q = q.eq('empresa_id_externo', filtro.empresaIdExterno);
    if (filtro.empresasIdExterno) q = q.in('empresa_id_externo', filtro.empresasIdExterno);
    if (filtro.nit) q = q.eq('nit_resuelto', filtro.nit);
    if (filtro.idsExternos) q = q.in('id_externo', filtro.idsExternos);
    return q;
  }, 'reclasificar');
  const cambiados: ExpedienteAgenda[] = [];
  for (const r of rows) {
    if (!r.raw || typeof r.raw !== 'object') continue;
    const c = clasificarExpediente(r.raw, ctx);
    const l = expedienteALocal(r.raw, c);
    if (c.estado !== r.estado_tarifa || (c.monto ?? null) !== num(r.monto_calculado) || (c.nit ?? null) !== (r.nit_resuelto ?? null) || c.detalle !== (r.detalle_tarifa ?? '') || l.pruebasFirma !== (r.pruebas_firma ?? '')) cambiados.push(r.raw);
  }
  const n = cambiados.length ? await procesarExpedientes(cambiados, ctx) : 0;
  await cerrarParciales().catch(e => console.error('cerrar parciales:', e));
  return n;
}

/** 024: pruebas de una lista de expedientes (por id de app), en tandas. */
async function pruebasDe(ids: readonly string[]): Promise<Map<string, PruebaLocal[]>> {
  const sb = supabase(); const out = new Map<string, PruebaLocal[]>();
  if (!sb || !ids.length) return out;
  const todas: PruebaLocal[] = [];
  for (let i = 0; i < ids.length; i += 400) {
    const { data, error } = await sb.from('facturacion_componente').select('*').in('expediente_id', ids.slice(i, i + 400)).order('servicio');
    if (error) { if (/facturacion_componente/.test(error.message)) return out; throw new Error(`facturacion_componente: ${error.message}`); }   // sin la 024
    for (const r of (data ?? []) as PruebaRow[]) { const p = rowToPrueba(r); todas.push(p); (out.get(p.expedienteId) ?? out.set(p.expedienteId, []).get(p.expedienteId)!).push(p); }
  }
  await anotarCubiertas(todas);
  return out;
}

/** 034: marca las pruebas cubiertas por un paquete prepagado (consumo vigente) con el paquete y su precio unitario. Fail-soft sin la 034. */
async function anotarCubiertas(pruebas: PruebaLocal[]): Promise<void> {
  const sb = supabase(); if (!sb || !pruebas.length) return;
  const porId = new Map(pruebas.map(p => [p.id, p]));
  const ids = [...porId.keys()];
  type Fila = { id: string; componente_id: string; fecha: string; paquete_linea: { precio_unitario: number | string | null; paquete: { id: string; correlativo: string; no_factura: string | null } | null } | null };
  for (let i = 0; i < ids.length; i += 400) {
    const { data, error } = await sb.from('paquete_consumo').select('id, componente_id, fecha, paquete_linea:paquete_linea(precio_unitario, paquete:paquete(id, correlativo, no_factura))').in('componente_id', ids.slice(i, i + 400)).is('revertido_en', null);
    if (error) { if (!/paquete/i.test(error.message)) console.error('paquete_consumo:', error.message); return; }
    for (const r of (data ?? []) as unknown as Fila[]) {
      const p = porId.get(r.componente_id); const pq = r.paquete_linea?.paquete;
      if (p && pq) p.cubiertaPor = { consumoId: r.id, paqueteId: pq.id, correlativo: pq.correlativo, noFactura: pq.no_factura, precioUnitario: Number(r.paquete_linea?.precio_unitario ?? 0), fecha: r.fecha };
    }
  }
}
/** Adjunta las pruebas (024) a los expedientes leídos. */
async function conPruebas(exps: ExpedienteLocal[]): Promise<ExpedienteLocal[]> {
  const m = await pruebasDe(exps.map(e => e.id));
  for (const e of exps) e.pruebas = m.get(e.id) ?? [];
  return exps;
}

export interface FiltroExpedientes { nit?: string; empresaIdExterno?: string; /** expedientes con alguna PRUEBA en esa factura (024) o con no_factura = esa */ noFactura?: string; idsExternos?: string[]; /** 024: expedientes con alguna prueba reservada en ese detalle */ detalleId?: string }

/** 024: id_externo de los expedientes con pruebas en un detalle / una factura. */
async function idsExternosPorPrueba(col: 'detalle_id' | 'no_factura', valor: string): Promise<string[]> {
  const sb = supabase(); if (!sb) return [];
  const { data, error } = await sb.from('facturacion_componente').select('id_externo').eq('fuente', FUENTE).eq(col, valor).limit(5000);
  if (error) { if (/facturacion_componente/.test(error.message)) return []; throw new Error(`facturacion_componente: ${error.message}`); }
  return [...new Set(((data ?? []) as { id_externo: string }[]).map(r => r.id_externo))];
}

export async function listarExpedientesLocal(f: FiltroExpedientes = {}): Promise<ExpedienteLocal[]> {
  const sb = supabase(); if (!sb) return [];
  try {
    // 024: detalle y factura viven en las pruebas; se traducen a id_externo (se suman los expedientes con no_factura = esa, por compatibilidad).
    let ids = f.idsExternos;
    if (f.detalleId) { const porPrueba = await idsExternosPorPrueba('detalle_id', f.detalleId); ids = ids ? ids.filter(i => porPrueba.includes(i)) : porPrueba; if (!ids.length) return []; }
    let orNoFactura: string | null = null;
    if (f.noFactura) { const porPrueba = await idsExternosPorPrueba('no_factura', f.noFactura); orNoFactura = `no_factura.eq.${JSON.stringify(f.noFactura)}${porPrueba.length ? `,id_externo.in.(${porPrueba.map(i => JSON.stringify(i)).join(',')})` : ''}`; }
    const [rows, mapeos] = await Promise.all([paginar<ExpRow>(() => {
      let q = sb.from('facturacion_expediente').select('*').eq('fuente', FUENTE).order('fecha_ingreso', { ascending: false, nullsFirst: false }).order('id_externo');
      if (f.nit) q = q.eq('nit_resuelto', f.nit);
      if (f.empresaIdExterno) q = q.eq('empresa_id_externo', f.empresaIdExterno);
      if (orNoFactura) q = q.or(orNoFactura);
      if (ids) q = q.in('id_externo', ids);
      return q;
    }, 'facturacion_expediente'), getMapeos()]);
    // 022: el corte de arranque del cliente se anota al leer (misma regla que facturacion_agenda_en_arranque en SQL).
    return anotarArranque(await conPruebas(rows.map(rowToLocal)), arranquePorEmpresa(mapeos));
  } catch (e) { console.error('listarExpedientesLocal:', e); return []; }
}

// ── Sync ────────────────────────────────────────────────────────────────────

interface SyncRow { fuente: string; ultimo_actualizado_en: string | null; ultima_corrida: string | null; ultimo_resultado: string | null; expedientes_leidos: number | null; corridas: number | null }

export async function getSyncEstado(): Promise<SyncEstado | null> {
  const sb = supabase(); if (!sb) return null;
  const { data, error } = await sb.from('facturacion_sync_estado').select('*').eq('fuente', FUENTE).maybeSingle();
  if (error || !data) return null;
  const r = data as SyncRow;
  return { fuente: r.fuente, ultimoActualizadoEn: r.ultimo_actualizado_en, ultimaCorrida: r.ultima_corrida, ultimoResultado: r.ultimo_resultado ?? '', expedientesLeidos: r.expedientes_leidos, corridas: r.corridas ?? 0 };
}

async function guardarSyncEstado(patch: Partial<Omit<SyncRow, 'fuente'>>): Promise<void> {
  const sb = supabase(); if (!sb) return;
  const { error } = await sb.from('facturacion_sync_estado').upsert({ fuente: FUENTE, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'fuente' });
  if (error) console.error('facturacion_sync_estado:', error.message);
}

export async function registrarLog(l: LogSaliente & { actor?: string }): Promise<void> {
  const sb = supabase(); if (!sb) return;
  const { error } = await sb.from('facturacion_log').insert({
    fuente: FUENTE, accion: l.accion, metodo: l.metodo, ruta: l.ruta.slice(0, 500), expedientes: l.expedientes ?? null, status_http: l.statusHttp, ok: l.ok,
    detalle: l.detalle ? l.detalle.slice(0, 1000) : null, duracion_ms: l.duracionMs, actor: l.actor ?? null,
  });
  if (error) console.error('facturacion_log:', error.message);
}

/** Cliente del API para este deploy (null sin llave). Todas las llamadas quedan en facturacion_log. */
export function apiAgenda(opts: { actor?: string; fetchImpl?: typeof fetch; esperar?: (ms: number) => Promise<void>; maxIntentos?: number } = {}): AgendaApi | null {
  const cfg = configAgenda();
  if (!cfg.apiKey) return null;
  return crearAgendaApi({ baseUrl: cfg.url, apiKey: cfg.apiKey, fetchImpl: opts.fetchImpl, esperar: opts.esperar, maxIntentos: opts.maxIntentos, log: l => registrarLog({ ...l, actor: opts.actor }) });
}

export interface ResultadoSync { ok: boolean; leidos: number; paginas: number; hasta: string | null; reclasificados: number; omitido?: string; error?: string }

const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : NaN);

/**
 * Trae de la Agenda lo que cambió (cambiadosDesde = último actualizadoEn procesado;
 * primera vez: desde = FACTURACION_AGENDA_DESDE), página por página, guardando
 * cada página antes de pedir la siguiente. Nunca reconstruye desde un resultado truncado.
 */
export async function sincronizarAgenda(opts: { actor?: string; api?: AgendaApi } = {}): Promise<ResultadoSync> {
  const vacio: ResultadoSync = { ok: true, leidos: 0, paginas: 0, hasta: null, reclasificados: 0 };
  if (!(await facturacionAgendaDisponible())) return { ...vacio, ok: false, error: 'Falta la migración 016_facturacion_agenda en esta base.' };
  const api = opts.api ?? apiAgenda({ actor: opts.actor ?? 'cron' });
  if (!api) return { ...vacio, omitido: 'Este deploy no tiene FACTURACION_API_KEY_AGENDA: no se toca la Agenda.' };
  const cfg = configAgenda();
  const [ctx, estado] = await Promise.all([cargarContexto(), getSyncEstado()]);
  const incremental = !!estado?.ultimoActualizadoEn;
  let hasta: string | null = estado?.ultimoActualizadoEn ?? null;
  let leidos = 0, paginas = 0;
  const base: Record<string, string | number> = incremental
    ? { cambiadosDesde: new Date(ms(hasta) - 1000).toISOString(), incluirEliminados: 'true', porPagina: cfg.porPagina }
    : { desde: cfg.desdeInicial, incluirEliminados: 'true', porPagina: cfg.porPagina };
  try {
    for (let pagina = 1; pagina <= 1000; pagina++) {
      const r = await api.listarExpedientes({ ...base, pagina });
      paginas++;
      const exps = Array.isArray(r?.expedientes) ? r.expedientes : [];
      if (!exps.length) break;
      leidos += await procesarExpedientes(exps, ctx);
      for (const e of exps) if (e.actualizadoEn && (!hasta || ms(e.actualizadoEn) > ms(hasta))) hasta = e.actualizadoEn;
      if (incremental) await guardarSyncEstado({ ultimo_actualizado_en: hasta });   // reanudable: con cambiadosDesde vienen del más viejo al más nuevo
      if (pagina >= Number(r.paginas ?? 1)) break;
    }
    const reclasificados = await reclasificar({}, ctx);
    await guardarSyncEstado({ ultimo_actualizado_en: hasta, ultima_corrida: new Date().toISOString(), ultimo_resultado: `ok · ${leidos} expediente(s) en ${paginas} página(s)${reclasificados ? ` · ${reclasificados} re-resueltos` : ''}`, expedientes_leidos: leidos, corridas: (estado?.corridas ?? 0) + 1 });
    return { ok: true, leidos, paginas, hasta, reclasificados };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await guardarSyncEstado({ ultima_corrida: new Date().toISOString(), ultimo_resultado: `error tras ${leidos} expediente(s): ${error}`.slice(0, 500), expedientes_leidos: leidos, corridas: (estado?.corridas ?? 0) + 1 });
    return { ok: false, leidos, paginas, hasta, reclasificados: 0, error };
  }
}

// ── Pantalla ────────────────────────────────────────────────────────────────

const razonPorNitDe = (clientes: readonly Customer[]): Map<string, string> => {
  const m = new Map<string, string>();
  for (const c of clientes) { const k = nitComparable(c.nit); if (k && !nitEsPlaceholder(k) && c.activo !== false && !m.has(k)) m.set(k, c.name); }
  return m;
};

/**
 * Cliente de financiero para los buscadores del mapeo. Además del nombre y el NIT lleva
 * (020) la razón social, el nombre comercial, las marcas y los nombres con los que ya
 * aparece en la Agenda: el buscador encuentra al cliente por cualquiera de ellos.
 */
export interface ClienteSlim { id: string; name: string; nit: string; razonSocial?: string; nombreComercial?: string; aliases?: string[]; nombresAgenda?: string[] }

/** NIT comparable → nombres de la Agenda ya mapeados a ese NIT (para buscar "banco cuscatlan" y dar con CUSCATLAN TCU). Las marcadas "no se factura" no cuentan. */
const nombresAgendaPorNit = (mapeos: readonly ClienteExterno[]): Map<string, string[]> => {
  const m = new Map<string, string[]>();
  for (const x of mapeos) {
    if (!x.activo || x.noFactura || !x.nit || !x.empresaNombreExterno || x.pagadorPorExpediente) continue;
    const l = m.get(x.nit) ?? []; if (!l.includes(x.empresaNombreExterno)) l.push(x.empresaNombreExterno); m.set(x.nit, l);
  }
  return m;
};
const slimDe = (c: Customer, agenda?: Map<string, string[]>): ClienteSlim => {
  const s: ClienteSlim = { id: c.id, name: c.name, nit: c.nit };
  if (c.razonSocial && c.razonSocial !== c.name) s.razonSocial = c.razonSocial;
  if (c.nombreComercial) s.nombreComercial = c.nombreComercial;
  if (c.aliases?.length) s.aliases = c.aliases;
  const na = agenda?.get(nitComparable(c.nit)); if (na?.length) s.nombresAgenda = na;
  return s;
};

export type ReresolverResult = { ok: true; reclasificados: number } | { ok: false; error: string };

/** "Re-resolver precios": re-clasifica toda la cola local contra mapeo + tarifario actuales. No toca la Agenda. */
export async function reresolverPrecios(): Promise<ReresolverResult> {
  if (!supabase()) return { ok: false, error: 'Supabase no está configurado.' };
  try { return { ok: true, reclasificados: await reclasificar() }; }
  catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
}
const DETALLES_VACIOS = (): VistaPorFacturar['detalles'] => ({ borrador: { n: 0, total: 0 }, enviada: { n: 0, total: 0 }, con_observaciones: { n: 0, total: 0 }, aprobada: { n: 0, total: 0 }, facturada: { n: 0, total: 0 }, anulada: { n: 0, total: 0 }, anulada_por_factura: { n: 0, total: 0 } });

export interface VistaPorFacturar {
  /** Solo clientes con expedientes en cola resueltos o sin tarifa (nunca el universo). */
  grupos: GrupoCliente[];
  /** 034: paquetes prepagados vigentes por NIT (badges «Por agotarse» / «Agotado» / «Vence pronto» en la lista). */
  paquetesPorNit?: Record<string, Paquete[]>;
  kpis: KpisPorFacturar;
  sync: SyncEstado | null;
  /** Filas en el espejo (todas, solo como referencia). */
  total: number;
  sinMapear: { expedientes: number; empresas: number };
  /** 018: empresas marcadas "no se factura" con su motivo y cuántos expedientes tienen. */
  noFacturan: EmpresaNoFactura[];
  /** Clientes activos de financiero (id de app, nombre, NIT) para el selector de "Mapear todas a un cliente". */
  clientes: ClienteSlim[];
  /** 019: detalles de facturación por estado (tablero "pendientes de aprobación"). */
  detalles: Record<'borrador' | 'enviada' | 'con_observaciones' | 'aprobada' | 'facturada' | 'anulada' | /** 044 */ 'anulada_por_factura', { n: number; total: number }>;
  /** true si los agregados vinieron de la RPC de la 017 (SQL); false = fallback con consultas livianas. */
  agregadoEnSql: boolean;
  /** 040: la cola por intermediario (bloque «Intermediarios» y chip «vía …»). [] sin la 040. */
  intermediarios?: ResumenIntermediario[];
  /** «En proceso (al terminar)»: el total y los clientes que SOLO tienen trabajo en proceso (no están en `grupos` porque no tienen nada en cola). */
  enProceso?: { total: ResumenEnProceso; soloEnProceso: GrupoCliente[] };
  /** 046: presente si la base ya devuelve la antigüedad. `soloEnDetalle` = clientes con todo lo listo reservado en detalles sin facturar (no están en `grupos`). */
  antiguedad?: { soloEnDetalle: GrupoCliente[] };
}

interface ConteoEstado { estado_tarifa: EstadoTarifa; total: number; en_cola: number; empresas_en_cola: number }
interface GrupoRpc { nit_resuelto: string; empresa_id_externo: string | null; empresa_nombre_externo: string | null; listos: number; total_sin_iva: number | string; /** 030: Σ round(monto × 1.12, 2) por prueba */ total_con_iva?: number | string | null; sin_tarifa: number; con_megapaca: number; en_detalle?: number; fecha_mas_antigua: string | null; /** 024 */ pendientes?: number; expedientes?: number }
interface FacturadoRpc { nit_resuelto: string | null; facturados: number; writeback_pendiente: number; con_megapaca: number }
interface NoFacturaRpc { empresa_id_externo: string; empresa_nombre_externo: string | null; motivo_no_factura: string | null; creado_por: string | null; updated_at: string | null; expedientes: number }
interface DetalleRpc { estado: string; n: number; total: number | string }
/** 046: antigüedad de lo listo y sin facturar, por cliente y día (Guatemala) de la fecha de resultado. */
interface AntiguedadRpc { nit_resuelto: string; empresa_id_externo: string | null; empresa_nombre_externo: string | null; dia: string | null; pruebas: number; monto: number | string; sin_tarifa: number; en_detalle?: number }
interface ResumenRpc { /** 046: ausente = la base no tiene la migración */ antiguedad?: AntiguedadRpc[]; conteos: ConteoEstado[]; grupos: GrupoRpc[]; facturados: FacturadoRpc[]; total: number; excluidos: number; /** 018 */ excluidos_no_factura?: number; no_facturan?: NoFacturaRpc[]; /** 019 */ detalles?: DetalleRpc[]; /** 024 */ pendientes?: number; pendientes_expedientes?: number; parciales?: number; por_prueba?: boolean }

/** SOLO si la base no tiene la 030 (la RPC del resumen no trae total_con_iva): aproximación vieja, el 12 % sobre la suma. Con la 030 aplicada no se usa. */
const conIvaSinLa030 = (sumaSinIva: number): number => Math.round(sumaSinIva * 112) / 100;
const rpcNoExiste = (e: { code?: string; message: string }) => e.code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(e.message);
/** Filtro PostgREST de "en cola" (misma regla que enCola() y que facturacion_agenda_cobro_pendiente(status, pago) en SQL). */
const COBRO_PENDIENTE_OR = 'status_cobro_externo.is.null,status_cobro_externo.in.("PENDIENTE","SIN_STATUS","")';
/** 021: el pago no es PAGADO (null y 'NO PAGADO' siguen en cola; ilike sin comodines = igualdad sin mayúsculas). */
const PAGO_NO_PAGADO_OR = 'estatus_pago_externo.is.null,estatus_pago_externo.not.ilike.PAGADO';
/** Lo mínimo que usamos de un builder de PostgREST (los métodos devuelven `this`); el tipo real es demasiado profundo para inferirlo acá. */
interface Filtrable { eq(col: string, v: unknown): this; is(col: string, v: null): this; or(filtros: string): this; in(col: string, vals: unknown[]): this; not(col: string, op: string, v: unknown): this; order(col: string): this }
type QCola = Filtrable & Consulta & PromiseLike<{ count: number | null; error: { message: string } | null }>;
/** 022: por cada empresa con corte, fuera lo anterior a su arranque (cada .or() se AND-ea con los demás; sin fecha de ingreso sigue en cola). */
const arranqueSql = <T extends Filtrable>(q: T, arranque: ReadonlyMap<string, string>): T => {
  for (const [empresa, desde] of arranque) q = q.or(`empresa_id_externo.neq.${empresa},fecha_ingreso.gte.${desde},fecha_ingreso.is.null`);
  return q;
};
const enColaSql = <T extends Filtrable>(q: T, arranque: ReadonlyMap<string, string> = new Map()): T => arranqueSql(q.eq('terminado', true).eq('cancelado', false).eq('eliminado', false).is('factura_id', null).or(COBRO_PENDIENTE_OR).or(PAGO_NO_PAGADO_OR), arranque);
const vigenteSql = <T extends Filtrable>(q: T): T => q.eq('terminado', true).eq('cancelado', false).eq('eliminado', false);
const ESTADOS: EstadoTarifa[] = ['resuelta', 'sin_tarifa', 'cliente_sin_mapear', 'excluido_psicometrica', 'excluido_no_factura'];

/** Fila de facturacion_componente con su expediente embebido (fallback sin RPC). */
interface CompJoin { id: string; expediente_id: string; servicio: string; situacion: Situacion; estado_tarifa: EstadoTarifa; monto_calculado: number | string | null; /** 037 */ monto_ajustado?: number | string | null; /** 025 */ fecha_resultado?: string | null; detalle_id: string | null; factura_id: string | null; facturacion_expediente: { nit_resuelto: string | null; empresa_id_externo: string | null; empresa_nombre_externo: string | null; estado_tarifa: EstadoTarifa; terminado: boolean; cancelado: boolean; eliminado: boolean; fecha_ingreso: string | null; cobro_megapaca: number | string | null; status_cobro_externo: string | null; estatus_pago_externo: string | null } }
const EXP_EMBED = 'facturacion_expediente!inner(nit_resuelto, empresa_id_externo, empresa_nombre_externo, estado_tarifa, terminado, cancelado, eliminado, fecha_ingreso, cobro_megapaca, status_cobro_externo, estatus_pago_externo)';

/**
 * Fallback sin la RPC de la 017/024: los mismos agregados con consultas livianas sobre las PRUEBAS
 * (counts por HEAD + solo las pruebas 'cobra' sin factura con su expediente embebido). Misma regla
 * de cola que facturacion_componente_en_cola.
 */
async function resumenSinRpc(sb: NonNullable<ReturnType<typeof supabase>>, arranque: ReadonlyMap<string, string> = new Map()): Promise<ResumenRpc> {
  const selExp = (cols: string, head = false): QCola => (head ? sb.from('facturacion_expediente').select('id', { count: 'exact', head: true }) : sb.from('facturacion_expediente').select(cols)).eq('fuente', FUENTE) as unknown as QCola;
  const cuentaExp = async (arma: (q: QCola) => QCola): Promise<number> => { const { count, error } = await arma(selExp('id', true)); if (error) throw new Error(error.message); return count ?? 0; };
  const cuentaComp = async (arma: (q: QCola) => QCola): Promise<number> => { const { count, error } = await arma(sb.from('facturacion_componente').select('id', { count: 'exact', head: true }).eq('fuente', FUENTE) as unknown as QCola); if (error) { if (/facturacion_componente/.test(error.message)) return 0; throw new Error(error.message); } return count ?? 0; };
  // Pruebas cobrables sin factura, con su expediente: de acá sale la cola (en memoria: arranque, cobro pendiente, detalle vivo).
  let comps: CompJoin[] = [];
  try {
    comps = await paginar<CompJoin>(() => sb.from('facturacion_componente').select(`*, ${EXP_EMBED}`).eq('fuente', FUENTE).eq('situacion', 'cobra').is('factura_id', null).eq('facturacion_expediente.eliminado', false).order('id'), 'cola (pruebas)');
  } catch (e) { if (!/facturacion_componente/.test(e instanceof Error ? e.message : String(e))) throw e; }
  const detallesVivos = new Set<string>(); const anulados = new Set<string>(); const detFacturados = new Set<string>();
  const idsDet = [...new Set(comps.map(c => c.detalle_id).filter((x): x is string => !!x))];
  if (idsDet.length) { const { data } = await sb.from('detalle_facturacion').select('id, estado').in('id', idsDet); for (const d of (data ?? []) as { id: string; estado: string }[]) (d.estado === 'anulada' ? anulados : d.estado === 'facturada' ? detFacturados : detallesVivos).add(d.id); }
  const { cobroPendiente } = await import('@/lib/facturacion-agenda/mapeo');
  const enColaDe = (c: CompJoin): boolean => { const e = c.facturacion_expediente; const d = arranque.get(e.empresa_id_externo ?? ''); return (!c.detalle_id || anulados.has(c.detalle_id)) && !['excluido_psicometrica', 'excluido_no_factura'].includes(e.estado_tarifa) && cobroPendiente(e.status_cobro_externo, e.estatus_pago_externo) && !(d && antesDelArranque(e.fecha_ingreso, d)) && (servicioPorEstado(c.servicio) || (e.terminado && !e.cancelado)); };
  const cola = comps.filter(enColaDe);
  // 046: antigüedad en memoria (misma regla que la RPC): lista y sin facturar = la regla de cola sin mirar la reserva en un detalle.
  const antig = new Map<string, AntiguedadRpc>();
  for (const c of comps) {
    const e = c.facturacion_expediente; const nit = e.nit_resuelto;
    const efectivo = Number(c.monto_ajustado ?? c.monto_calculado ?? 0);
    if (!nit || (c.detalle_id && detFacturados.has(c.detalle_id)) || !enColaDe({ ...c, detalle_id: null }) || !(c.estado_tarifa === 'sin_tarifa' || (c.estado_tarifa === 'resuelta' && efectivo > 0))) continue;
    const dia = diaGuatemala(c.fecha_resultado) || (e.fecha_ingreso ?? '').slice(0, 10);
    const k = `${nit}|${dia}`;
    const a = antig.get(k) ?? { nit_resuelto: nit, empresa_id_externo: e.empresa_id_externo, empresa_nombre_externo: e.empresa_nombre_externo, dia: dia || null, pruebas: 0, monto: 0, sin_tarifa: 0, en_detalle: 0 };
    if (c.estado_tarifa === 'resuelta') { a.pruebas++; a.monto = Math.round((Number(a.monto) + efectivo) * 100) / 100; } else a.sin_tarifa++;
    if (c.detalle_id && detallesVivos.has(c.detalle_id)) a.en_detalle = (a.en_detalle ?? 0) + 1;
    antig.set(k, a);
  }
  const conteos: ConteoEstado[] = [];
  for (const estado of ESTADOS) {
    const total = await cuentaComp(q => q.eq('estado_tarifa', estado));
    const enC = cola.filter(c => c.estado_tarifa === estado);
    conteos.push({ estado_tarifa: estado, total, en_cola: enC.length, empresas_en_cola: new Set(enC.map(c => c.facturacion_expediente.empresa_id_externo ?? '')).size });
  }
  const grupos = new Map<string, GrupoRpc>();
  const expsPorNit = new Map<string, Set<string>>(); const megaPorNit = new Map<string, Set<string>>();
  for (const c of cola) {
    const e = c.facturacion_expediente; const nit = e.nit_resuelto;
    if (!nit || !['resuelta', 'sin_tarifa'].includes(c.estado_tarifa)) continue;
    const g = grupos.get(nit) ?? { nit_resuelto: nit, empresa_id_externo: e.empresa_id_externo, empresa_nombre_externo: e.empresa_nombre_externo, listos: 0, total_sin_iva: 0, total_con_iva: 0, sin_tarifa: 0, con_megapaca: 0, en_detalle: 0, fecha_mas_antigua: null, pendientes: 0, expedientes: 0 };
    if (g.empresa_id_externo === null || (e.empresa_id_externo && e.empresa_id_externo < g.empresa_id_externo)) { g.empresa_id_externo = e.empresa_id_externo; }
    if (g.empresa_nombre_externo === null || (e.empresa_nombre_externo && e.empresa_nombre_externo < g.empresa_nombre_externo)) g.empresa_nombre_externo = e.empresa_nombre_externo;
    const efectivo = Number(c.monto_ajustado ?? c.monto_calculado ?? 0);   // 037: monto efectivo (precio especial o tarifa)
    if (c.estado_tarifa === 'resuelta' && efectivo > 0) { g.listos++; g.total_sin_iva = Math.round((Number(g.total_sin_iva) + efectivo) * 100) / 100; g.total_con_iva = Math.round((Number(g.total_con_iva ?? 0) + precioConIva(efectivo)) * 100) / 100; }
    if (c.estado_tarifa === 'sin_tarifa') g.sin_tarifa++;
    (expsPorNit.get(nit) ?? expsPorNit.set(nit, new Set()).get(nit)!).add(c.expediente_id);
    if (Number(e.cobro_megapaca ?? 0) > 0) (megaPorNit.get(nit) ?? megaPorNit.set(nit, new Set()).get(nit)!).add(c.expediente_id);
    if (e.fecha_ingreso && (!g.fecha_mas_antigua || e.fecha_ingreso < g.fecha_mas_antigua)) g.fecha_mas_antigua = e.fecha_ingreso;
    grupos.set(nit, g);
  }
  for (const [nit, g] of grupos) { g.expedientes = expsPorNit.get(nit)?.size ?? 0; g.con_megapaca = megaPorNit.get(nit)?.size ?? 0; }
  for (const c of comps) { const nit = c.facturacion_expediente.nit_resuelto; const g = nit ? grupos.get(nit) : null; if (g && c.detalle_id && detallesVivos.has(c.detalle_id)) g.en_detalle = (g.en_detalle ?? 0) + 1; }
  // Pendientes de resultado (informativo), por NIT y total.
  let pendRows: { expediente_id: string; facturacion_expediente: { nit_resuelto: string | null; eliminado: boolean } }[] = [];
  try { pendRows = await paginar(() => sb.from('facturacion_componente').select('expediente_id, facturacion_expediente!inner(nit_resuelto, eliminado)').eq('fuente', FUENTE).eq('situacion', 'pendiente').is('factura_id', null).eq('facturacion_expediente.eliminado', false).order('id'), 'pendientes'); } catch { /* sin la 024 */ }
  for (const r of pendRows) { const g = r.facturacion_expediente.nit_resuelto ? grupos.get(r.facturacion_expediente.nit_resuelto) : null; if (g) g.pendientes = (g.pendientes ?? 0) + 1; }
  const factRows = await paginar<{ nit_resuelto: string | null; writeback_estado: string | null; cobro_megapaca: number | string | null }>(() => selExp('nit_resuelto, writeback_estado, cobro_megapaca').eq('eliminado', false).not('factura_id', 'is', null).order('id_externo'), 'facturados');
  const fact = new Map<string, FacturadoRpc>();
  for (const r of factRows) {
    const k = r.nit_resuelto ?? '';
    const f = fact.get(k) ?? { nit_resuelto: r.nit_resuelto, facturados: 0, writeback_pendiente: 0, con_megapaca: 0 };
    f.facturados++; if (!r.writeback_estado || !['confirmado', 'omitido'].includes(r.writeback_estado)) f.writeback_pendiente++; if (Number(r.cobro_megapaca ?? 0) > 0) f.con_megapaca++;
    fact.set(k, f);
  }
  const [total, excluidos, excluidosNoFactura, parciales] = await Promise.all([cuentaExp(q => q), cuentaExp(q => vigenteSql(q.eq('estado_tarifa', 'excluido_psicometrica'))), cuentaExp(q => vigenteSql(q.eq('estado_tarifa', 'excluido_no_factura'))), cuentaExp(q => q.eq('writeback_estado', 'parcial'))]);
  const noFacturan: NoFacturaRpc[] = [];
  for (const m of (await getMapeos()).filter(m => m.activo && m.noFactura)) {
    noFacturan.push({ empresa_id_externo: m.empresaIdExterno, empresa_nombre_externo: m.empresaNombreExterno, motivo_no_factura: m.motivoNoFactura, creado_por: m.creadoPor, updated_at: null, expedientes: await cuentaExp(q => vigenteSql(q.eq('estado_tarifa', 'excluido_no_factura').eq('empresa_id_externo', m.empresaIdExterno))) });
  }
  noFacturan.sort((a, b) => b.expedientes - a.expedientes || (a.empresa_nombre_externo ?? '').localeCompare(b.empresa_nombre_externo ?? '', 'es'));
  const detalles: DetalleRpc[] = [];
  try {
    const { data } = await sb.from('detalle_facturacion').select('estado, total').eq('fuente', FUENTE).limit(5000);
    for (const d of (data ?? []) as { estado: string; total: number | string }[]) { const x = detalles.find(y => y.estado === d.estado) ?? (detalles.push({ estado: d.estado, n: 0, total: 0 }), detalles[detalles.length - 1]); x.n++; x.total = Math.round((Number(x.total) + Number(d.total)) * 100) / 100; }
  } catch { /* sin la 019 */ }
  return { antiguedad: [...antig.values()], conteos, grupos: [...grupos.values()], facturados: [...fact.values()], total, excluidos, excluidos_no_factura: excluidosNoFactura, no_facturan: noFacturan, detalles, pendientes: pendRows.length, pendientes_expedientes: new Set(pendRows.map(r => r.expediente_id)).size, parciales, por_prueba: true };
}

/**
 * Lista "Por facturar" SIN cargar el espejo: agregados por SQL (RPC de la 017) o, si
 * falta, consultas livianas. Solo entran a la pantalla los clientes con expedientes en
 * cola resueltos / sin tarifa; sin mapear y psicométricas se CUENTAN, no se cargan.
 */
export async function vistaPorFacturar(opts: { sinRpc?: boolean } = {}): Promise<VistaPorFacturar> {
  const sb = supabase();
  const vacio: VistaPorFacturar = { grupos: [], kpis: kpisPorFacturar([]), sync: null, total: 0, sinMapear: { expedientes: 0, empresas: 0 }, noFacturan: [], clientes: [], detalles: DETALLES_VACIOS(), agregadoEnSql: false };
  if (!sb) return vacio;
  const [clientes, sync, mapeos, paquetesTodos, filasInt] = await Promise.all([getClientes(), getSyncEstado(), getMapeos().catch(() => [] as ClienteExterno[]), listarPaquetes().catch(() => [] as Paquete[]), filasIntermediarios().catch(() => null)]);
  const enProc = await vistaEnProceso(arranquePorEmpresa(mapeos)).catch(() => null);
  const paquetesPorNit: Record<string, Paquete[]> = {};
  for (const pq of paquetesTodos) { if (pq.estado === 'cerrado') continue; for (const k of nitsDe(pq)) (paquetesPorNit[k] ??= []).push(pq); }   // 036: el paquete compartido aparece en cada NIT que lo usa
  let r: ResumenRpc | null = null; let enSql = false;
  if (!opts.sinRpc) {
    const { data, error } = await sb.rpc('facturacion_agenda_resumen', { p_fuente: FUENTE });
    if (!error && data) { r = data as ResumenRpc; enSql = true; }
    else if (error && !rpcNoExiste(error)) console.error('facturacion_agenda_resumen:', error.message);
  }
  if (!r) r = await resumenSinRpc(sb, arranquePorEmpresa(mapeos));
  const razon = razonPorNitDe(clientes);
  const porNit = new Map<string, GrupoCliente>();
  const base = (nit: string | null, emp: string | null, nombreExt: string | null): GrupoCliente => ({
    clave: nit ? `n-${nit}` : `e-${emp ?? ''}`, nit, empresaIdExterno: emp ?? '', nombre: (nit && razon.get(nit)) || nombreExt || emp || '—', nombreExterno: nombreExt ?? '',
    expedientes: 0, listos: 0, totalSinIva: 0, totalConIva: 0, sinTarifa: 0, sinMapear: 0, facturados: 0, writebackPendiente: 0, conMegapaca: 0, enDetalle: 0, pendientes: 0, fechaIngresoMasAntigua: null,
  });
  for (const g of r.grupos) {
    const x = porNit.get(g.nit_resuelto) ?? base(g.nit_resuelto, g.empresa_id_externo, g.empresa_nombre_externo);
    // 030: total_con_iva = Σ precios con IVA por prueba (RPC de la 030 o el fallback en memoria)
    x.listos += Number(g.listos); x.totalSinIva = Math.round((x.totalSinIva + Number(g.total_sin_iva)) * 100) / 100; x.totalConIva = Math.round((x.totalConIva + (g.total_con_iva === undefined || g.total_con_iva === null ? conIvaSinLa030(Number(g.total_sin_iva)) : Number(g.total_con_iva))) * 100) / 100; x.sinTarifa += Number(g.sin_tarifa); x.conMegapaca += Number(g.con_megapaca); x.enDetalle += Number(g.en_detalle ?? 0); x.pendientes += Number(g.pendientes ?? 0);
    x.expedientes += g.expedientes !== undefined ? Number(g.expedientes) : Number(g.listos) + Number(g.sin_tarifa);
    if (g.fecha_mas_antigua && (!x.fechaIngresoMasAntigua || g.fecha_mas_antigua < x.fechaIngresoMasAntigua)) x.fechaIngresoMasAntigua = g.fecha_mas_antigua;
    porNit.set(g.nit_resuelto, x);
  }
  for (const f of r.facturados) {
    const x = porNit.get(f.nit_resuelto ?? '');   // solo suma a clientes que ya están en la lista: la lista es "por facturar"
    if (!x) continue;
    x.facturados += Number(f.facturados); x.writebackPendiente += Number(f.writeback_pendiente); x.expedientes += Number(f.facturados);
  }
  // 046: antigüedad de lo listo y sin facturar. Los clientes que tienen TODO reservado en detalles (no están en la lista) van aparte:
  // solo se muestran con el filtro «Atrasados» y en el CSV (la lista «Facturables» no cambia).
  const soloEnDetalle = new Map<string, GrupoCliente>();
  for (const a of r.antiguedad ?? []) {
    let x = porNit.get(a.nit_resuelto) ?? soloEnDetalle.get(a.nit_resuelto);
    if (!x) { x = base(a.nit_resuelto, a.empresa_id_externo, a.empresa_nombre_externo); soloEnDetalle.set(a.nit_resuelto, x); }
    if (!porNit.has(a.nit_resuelto)) x.enDetalle += Number(a.en_detalle ?? 0);
    (x.antiguedad ??= []).push({ dia: (a.dia ?? '').slice(0, 10), pruebas: Number(a.pruebas ?? 0), monto: Number(a.monto ?? 0), sinTarifa: Number(a.sin_tarifa ?? 0) });
  }
  if (r.antiguedad) for (const g of [...porNit.values(), ...soloEnDetalle.values()]) g.antiguedad = (g.antiguedad ?? []).sort((a, b) => (a.dia || '9999').localeCompare(b.dia || '9999'));   // mismo orden venga de la RPC o del fallback
  // «En proceso»: cada cliente de la lista lleva lo suyo; los que SOLO tienen trabajo en proceso van aparte (la lista «Facturables» no cambia).
  const soloEnProceso: GrupoCliente[] = [];
  for (const g of enProc?.grupos ?? []) {
    if (!g.nit) continue;   // sin mapear: cuenta en el total como «sin estimar» y se atiende en la pestaña «Sin mapear»
    const x = porNit.get(g.nit);
    if (x) { x.enProceso = g; continue; }
    soloEnProceso.push({ ...base(g.nit, g.empresaIdExterno, g.nombreExterno), fechaIngresoMasAntigua: g.fechaIngresoMasAntigua, enProceso: g });
  }
  soloEnProceso.sort((a, b) => (b.enProceso?.valor ?? 0) - (a.enProceso?.valor ?? 0) || a.nombre.localeCompare(b.nombre, 'es'));
  const grupos = [...porNit.values()];   // 030: total_con_iva viene del agregado (suma de precios con IVA por prueba)
  const peso = (g: GrupoCliente) => (g.sinTarifa ? 0 : g.listos ? 1 : 2);
  grupos.sort((a, b) => peso(a) - peso(b) || b.totalSinIva - a.totalSinIva || a.nombre.localeCompare(b.nombre, 'es'));
  const c = (e: EstadoTarifa) => r!.conteos.find(x => x.estado_tarifa === e);
  const listos = grupos.reduce((s, g) => s + g.listos, 0);
  const totalSinIva = Math.round(grupos.reduce((s, g) => s + g.totalSinIva, 0) * 100) / 100;
  const totalConIva = Math.round(grupos.reduce((s, g) => s + g.totalConIva, 0) * 100) / 100;
  const kpis: KpisPorFacturar = {
    listos, totalSinIva, totalConIva,
    sinTarifa: Number(c('sin_tarifa')?.en_cola ?? 0),
    sinMapear: Number(c('cliente_sin_mapear')?.en_cola ?? 0),
    excluidos: Number(r.excluidos ?? 0),
    excluidosNoFactura: Number(r.excluidos_no_factura ?? 0),
    facturados: r.facturados.reduce((s, f) => s + Number(f.facturados), 0),
    writebackPendiente: r.facturados.reduce((s, f) => s + Number(f.writeback_pendiente), 0),
    clientes: grupos.length,
    clientesSinMapear: Number(c('cliente_sin_mapear')?.empresas_en_cola ?? 0),
    pendientes: Number(r.pendientes ?? 0), pendientesExpedientes: Number(r.pendientes_expedientes ?? 0), parciales: Number(r.parciales ?? 0),
  };
  // 040: lo que falta en una empresa de forma A no es «cliente sin mapear»: es «falta asignar quién paga» y se atiende en «Intermediarios».
  const porAsignar = (filasInt ?? []).filter(f => f.pagadorPorExpediente && !f.nit);
  kpis.sinMapear = Math.max(0, kpis.sinMapear - porAsignar.reduce((s, f) => s + f.pruebas, 0));
  kpis.clientesSinMapear = Math.max(0, kpis.clientesSinMapear - new Set(porAsignar.map(f => f.empresaIdExterno)).size);
  const noFacturan: EmpresaNoFactura[] = (r.no_facturan ?? []).map(n => ({ empresaIdExterno: n.empresa_id_externo, empresaNombreExterno: n.empresa_nombre_externo ?? '', motivo: n.motivo_no_factura ?? '', expedientes: Number(n.expedientes ?? 0), marcadoPor: n.creado_por ?? '', marcadoEn: n.updated_at ?? null }));
  const agenda = nombresAgendaPorNit(mapeos);
  const clientesSlim: ClienteSlim[] = clientes.filter(c => c.activo !== false).map(c => slimDe(c, agenda));
  const detalles = DETALLES_VACIOS();
  for (const d of r.detalles ?? []) { const k = d.estado as keyof typeof detalles; if (detalles[k]) detalles[k] = { n: Number(d.n), total: Number(d.total) }; }
  return { grupos, kpis, sync, total: Number(r.total ?? 0), sinMapear: { expedientes: kpis.sinMapear, empresas: kpis.clientesSinMapear }, noFacturan, clientes: clientesSlim, detalles, agregadoEnSql: enSql, paquetesPorNit, intermediarios: resumirIntermediarios(filasInt ?? []), enProceso: enProc ? { total: enProc.total, soloEnProceso } : undefined, antiguedad: r.antiguedad ? { soloEnDetalle: [...soloEnDetalle.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) } : undefined };
}

/**
 * 048: pruebas facturadas por anticipado que después quedaron `no_cobra` en la Agenda (desiste, no se presentó, cancelado).
 * Aviso de Por facturar «Anticipadas sin resultado». Fail-soft: sin la 048 (o ante un error) → resumen vacío.
 */
export async function anticipadasSinResultado(): Promise<ResumenAnticipadasSinResultado> {
  const sb = supabase(); if (!sb) return resumirAnticipadasSinResultado([]);
  const { data, error } = await sb.from('facturacion_componente')
    .select('id, id_externo, servicio, estado_prueba, motivo, no_factura, monto_calculado, monto_ajustado, anticipada_en, anticipada_motivo, facturacion_expediente!inner(persona, nit_resuelto, empresa_nombre_externo)')
    .eq('fuente', FUENTE).eq('situacion', 'no_cobra').not('anticipada_en', 'is', null).not('factura_id', 'is', null).order('no_factura').limit(1000);
  if (error) { if (!/anticipada_/.test(error.message)) console.error('anticipadasSinResultado:', error.message); return resumirAnticipadasSinResultado([]); }
  type Fila = { id: string; id_externo: string; servicio: string; estado_prueba: string | null; motivo: string | null; no_factura: string | null; monto_calculado: number | string | null; monto_ajustado: number | string | null; anticipada_en: string | null; anticipada_motivo: string | null; facturacion_expediente: { persona: string | null; nit_resuelto: string | null; empresa_nombre_externo: string | null } };
  const filas = (data ?? []) as unknown as Fila[];
  if (!filas.length) return resumirAnticipadasSinResultado([]);
  const razon = razonPorNitDe(await getClientes());
  return resumirAnticipadasSinResultado(filas.map(r => ({
    componenteId: r.id, idExterno: r.id_externo, persona: r.facturacion_expediente.persona ?? '', servicio: r.servicio, estadoPrueba: r.estado_prueba ?? '', motivo: r.motivo ?? '',
    noFactura: r.no_factura ?? '', monto: montoAnticipado({ montoCalculado: num(r.monto_calculado), montoAjustado: num(r.monto_ajustado) }),
    nit: r.facturacion_expediente.nit_resuelto, cliente: (r.facturacion_expediente.nit_resuelto && razon.get(r.facturacion_expediente.nit_resuelto)) || r.facturacion_expediente.empresa_nombre_externo || '—',
    anticipadaEn: r.anticipada_en, anticipadaMotivo: r.anticipada_motivo ?? '',
  })));
}

export interface EmpresaSinMapear { empresaIdExterno: string; empresaNombreExterno: string; expedientes: number; fechaMasAntigua: string | null; fechaMasReciente: string | null; /** 040: etiqueta del intermediario (forma B: etiquetada pero todavía sin mapear) */ intermediario?: string | null }
export interface PaginaSinMapear { filas: EmpresaSinMapear[]; totalEmpresas: number; totalExpedientes: number; limite: number; desde: number; agregadoEnSql: boolean }

/** Empresas de la Agenda sin mapear (en cola), agregadas por empresa, con búsqueda y paginación. On demand. */
export async function empresasSinMapear(opts: { q?: string; limite?: number; desde?: number; sinRpc?: boolean } = {}): Promise<PaginaSinMapear> {
  const sb = supabase();
  const limite = Math.min(Math.max(Number(opts.limite ?? 25), 1), 1000), desde = Math.max(Number(opts.desde ?? 0), 0);
  const q = String(opts.q ?? '').trim().slice(0, 80).replace(/[%_\\]/g, m => `\\${m}`);
  const vacio: PaginaSinMapear = { filas: [], totalEmpresas: 0, totalExpedientes: 0, limite, desde, agregadoEnSql: false };
  if (!sb) return vacio;
  if (!opts.sinRpc) {
    const { data, error } = await sb.rpc('facturacion_agenda_sin_mapear', { p_fuente: FUENTE, p_q: q, p_limit: limite, p_offset: desde });
    if (!error && data) {
      const d = data as { total_empresas: number; total_expedientes: number; filas: { empresa_id_externo: string; empresa_nombre_externo: string | null; expedientes: number; fecha_mas_antigua: string | null; fecha_mas_reciente: string | null; intermediario?: string | null }[] };
      return { filas: (d.filas ?? []).map(f => ({ empresaIdExterno: f.empresa_id_externo, empresaNombreExterno: f.empresa_nombre_externo ?? '', expedientes: Number(f.expedientes), fechaMasAntigua: f.fecha_mas_antigua, fechaMasReciente: f.fecha_mas_reciente, intermediario: f.intermediario ?? null })), totalEmpresas: Number(d.total_empresas ?? 0), totalExpedientes: Number(d.total_expedientes ?? 0), limite, desde, agregadoEnSql: true };
    }
    if (error && !rpcNoExiste(error)) console.error('facturacion_agenda_sin_mapear:', error.message);
  }
  // Fallback sin la RPC: las pruebas 'cobra' sin mapear con su expediente, agregadas en memoria por empresa (misma regla de cola; 022: respeta el corte).
  const mapeosFb = await getMapeos();
  const arranque = arranquePorEmpresa(mapeosFb), formaA = formaAPorEmpresa(mapeosFb);
  const { cobroPendiente } = await import('@/lib/facturacion-agenda/mapeo');
  let comps: CompJoin[] = [];
  try { comps = await paginar<CompJoin>(() => sb.from('facturacion_componente').select(`id, expediente_id, servicio, situacion, estado_tarifa, monto_calculado, detalle_id, factura_id, ${EXP_EMBED}`).eq('fuente', FUENTE).eq('situacion', 'cobra').eq('estado_tarifa', 'cliente_sin_mapear').is('factura_id', null).is('detalle_id', null).eq('facturacion_expediente.eliminado', false).order('id'), 'sin mapear (pruebas)'); } catch { /* sin la 024 */ }
  const vistos = new Set<string>();
  const rows = comps.filter(c => { const e = c.facturacion_expediente; const d = arranque.get(e.empresa_id_externo ?? ''); return !formaA.has(e.empresa_id_externo ?? '') && cobroPendiente(e.status_cobro_externo, e.estatus_pago_externo) && !(d && antesDelArranque(e.fecha_ingreso, d)) && (servicioPorEstado(c.servicio) || (e.terminado && !e.cancelado)); })
    .filter(c => !vistos.has(c.expediente_id) && vistos.add(c.expediente_id)).map(c => c.facturacion_expediente);
  const viaFb = await intermediarioPorEmpresa([...new Set(rows.map(r => r.empresa_id_externo ?? ''))]).catch(() => new Map<string, string>());   // 040: la misma etiqueta que da la RPC
  const emp = new Map<string, EmpresaSinMapear>();
  for (const r of rows) {
    const k = r.empresa_id_externo ?? '';
    const e = emp.get(k) ?? { empresaIdExterno: k, empresaNombreExterno: r.empresa_nombre_externo ?? '', expedientes: 0, fechaMasAntigua: null, fechaMasReciente: null, intermediario: viaFb.get(k) ?? null };
    e.expedientes++; if (!e.empresaNombreExterno && r.empresa_nombre_externo) e.empresaNombreExterno = r.empresa_nombre_externo;
    if (r.fecha_ingreso) { if (!e.fechaMasAntigua || r.fecha_ingreso < e.fechaMasAntigua) e.fechaMasAntigua = r.fecha_ingreso; if (!e.fechaMasReciente || r.fecha_ingreso > e.fechaMasReciente) e.fechaMasReciente = r.fecha_ingreso; }
    emp.set(k, e);
  }
  const qn = normalizarTexto(opts.q ?? '');
  const filt = [...emp.values()].filter(e => !qn || normalizarTexto(e.empresaNombreExterno).includes(qn) || normalizarTexto(e.empresaIdExterno).includes(qn)).sort((a, b) => b.expedientes - a.expedientes || a.empresaNombreExterno.localeCompare(b.empresaNombreExterno, 'es'));
  return { filas: filt.slice(desde, desde + limite), totalEmpresas: filt.length, totalExpedientes: filt.reduce((s, e) => s + e.expedientes, 0), limite, desde, agregadoEnSql: false };
}

/**
 * «Atrasados por mes»: las pruebas por cobrar de empresas SIN MAPEAR que están en cola, una fila liviana por prueba
 * (empresa, servicio y día de la fecha de resultado en Guatemala; si falta, el ingreso). Misma regla que
 * facturacion_agenda_sin_mapear; paginado (PostgREST corta en 1,000 filas). Sin las empresas de forma A (040).
 */
export async function pruebasSinMapearEnCola(): Promise<{ empresaIdExterno: string; empresaNombreExterno: string; servicio: string; dia: string }[]> {
  const sb = supabase(); if (!sb) return [];
  const mapeos = await getMapeos();
  const arranque = arranquePorEmpresa(mapeos), formaA = formaAPorEmpresa(mapeos);
  const { cobroPendiente } = await import('@/lib/facturacion-agenda/mapeo');
  let comps: CompJoin[] = [];
  try { comps = await paginar<CompJoin>(() => sb.from('facturacion_componente').select(`id, expediente_id, servicio, situacion, estado_tarifa, monto_calculado, detalle_id, factura_id, fecha_resultado, ${EXP_EMBED}`).eq('fuente', FUENTE).eq('situacion', 'cobra').eq('estado_tarifa', 'cliente_sin_mapear').is('factura_id', null).is('detalle_id', null).eq('facturacion_expediente.eliminado', false).order('id'), 'sin mapear (por mes)'); } catch { /* sin la 024 */ }
  return comps.filter(c => { const e = c.facturacion_expediente; const d = arranque.get(e.empresa_id_externo ?? ''); return !formaA.has(e.empresa_id_externo ?? '') && cobroPendiente(e.status_cobro_externo, e.estatus_pago_externo) && !(d && antesDelArranque(e.fecha_ingreso, d)) && (servicioPorEstado(c.servicio) || (e.terminado && !e.cancelado)); })
    .map(c => ({ empresaIdExterno: c.facturacion_expediente.empresa_id_externo ?? '', empresaNombreExterno: c.facturacion_expediente.empresa_nombre_externo ?? '', servicio: c.servicio, dia: diaGuatemala(c.fecha_resultado) || (c.facturacion_expediente.fecha_ingreso ?? '').slice(0, 10) }));
}

export interface GrupoDetalle {
  clave: string; nit: string | null; empresaIdExterno: string; nombre: string; nombreExterno: string;
  grupo: GrupoCliente | null; expedientes: ExpedienteLocal[]; cliente: ClienteSlim | null; sugerencias: ClienteSlim[]; clientes: ClienteSlim[]; centros: CentroCosto[];
  /** 018: la empresa está marcada "no se factura" (motivo y quién). */
  noFactura: { motivo: string; marcadoPor: string } | null;
  /** 022: corte de arranque del cliente (la fecha más temprana si sus empresas tienen varias) y cuántos expedientes de la lista quedan fuera por eso. */
  arranque: { facturarDesde: string; fuera: number } | null;
  /** 034: paquetes prepagados del cliente (sin los cerrados): banner con remanente y etiqueta «Cubierta por». */
  paquetes: Paquete[];
  /** 040: la empresa (clave `e-…`) es un intermediario de forma A: cada expediente lo paga una empresa distinta. */
  intermediario?: { nombre: string; porAsignar: number } | null;
  /** 040 (forma A): id del expediente → cliente que paga y de dónde salió (asignado a mano o recordado por alias). */
  pagadores?: Record<string, { clienteAppId: string; nombre: string; nit: string; por: 'asignado' | 'alias' }>;
  /** 040 (forma A): id del expediente → id de app del cliente SUGERIDO (su nombre coincide con la razón social o el nombre de un cliente). */
  sugerenciasPagador?: Record<string, string>;
  /** 040: empresa.id de la Agenda → nombre del intermediario que trajo el negocio (chip «vía …»). */
  via?: Record<string, string>;
}

export async function getGrupo(clave: string): Promise<GrupoDetalle | null> {
  const p = parseClave(clave); if (!p) return null;
  const exps = await listarExpedientesLocal(p.tipo === 'nit' ? { nit: p.nit } : { empresaIdExterno: p.empresaId });
  if (!exps.length) return null;
  const [clientes, centros, mapeos, paquetes] = await Promise.all([getClientes(), getCentrosCostoActivos(), getMapeos(), p.tipo === 'nit' ? listarPaquetes(p.nit).then(l => l.filter(x => x.estado !== 'cerrado')) : Promise.resolve([] as Paquete[])]);
  const marca = mapeos.find(m => m.activo && m.noFactura && m.empresaIdExterno === exps[0].empresaIdExterno);
  // 040: etiqueta del intermediario por empresa y, si la empresa es de forma A, quién paga cada expediente + sugerencias por nombre.
  const viaMap = await intermediarioPorEmpresa(exps.map(e => e.empresaIdExterno)).catch(() => new Map<string, string>());
  const mapeoA = p.tipo === 'ext' ? mapeos.find(m => m.empresaIdExterno === p.empresaId && m.pagadorPorExpediente && m.intermediarioId) : undefined;
  let intermediario: GrupoDetalle['intermediario'] = null; const pagadores: NonNullable<GrupoDetalle['pagadores']> = {}; const sugerenciasPagador: Record<string, string> = {};
  if (mapeoA) {
    const pag = await leerPagadores();
    const ctxPag = { pagadorDeExpediente: pag.deExpediente, pagadorAlias: pag.alias };
    const porNit = new Map<string, Customer>();
    for (const c of clientes) { const k = nitComparable(c.nit); if (k && !nitEsPlaceholder(k) && c.activo !== false && !porNit.has(k)) porNit.set(k, c); }
    const indice = indicePagadores(clientes.filter(c => c.activo !== false));
    let porAsignar = 0;
    for (const e of exps) {
      const r = resolverPagador({ id: e.idExterno, nombre: e.persona, empresa: { id: e.empresaIdExterno } }, ctxPag);
      const c = r ? porNit.get(r.nit) : undefined;
      if (r && c) { pagadores[e.idExterno] = { clienteAppId: c.id, nombre: c.name, nit: r.nit, por: r.por }; continue; }
      if (e.eliminado || e.facturaId || e.estadoTarifa.startsWith('excluido')) continue;
      porAsignar++;
      const s = sugerirPagador(e.persona, indice);
      if (s) sugerenciasPagador[e.idExterno] = s.id;
    }
    intermediario = { nombre: viaMap.get(mapeoA.empresaIdExterno) ?? exps[0].empresaNombreExterno, porAsignar };
  }
  const agenda = nombresAgendaPorNit(mapeos);
  const slim = (c: Customer): ClienteSlim => slimDe(c, agenda);
  const activos = clientes.filter(c => c.activo !== false);
  const razon = razonPorNitDe(clientes);
  const grupo = agruparPorCliente(exps, razon)[0] ?? null;
  const nombreExterno = exps.find(e => e.empresaNombreExterno)?.empresaNombreExterno ?? '';
  let cliente: ClienteSlim | null = null; let sugerencias: ClienteSlim[] = [];
  if (p.tipo === 'nit') {
    const c = activos.find(x => nitComparable(x.nit) === p.nit) ?? clientes.find(x => nitComparable(x.nit) === p.nit);
    cliente = c ? slim(c) : null;
  } else if (nombreExterno) {
    // Sugerencias para mapear: el alias del tarifario/catálogo (motor existente) + "contiene" sin tildes sobre TODOS los
    // nombres del cliente (nombre, razón social, nombre comercial, marcas —020— y nombres de la Agenda ya mapeados).
    // Así la Agenda "CALZADO CHICOTE" sugiere "Distribuidora Suprema" si esa marca está en sus aliases. Exacto primero.
    const tarifas = await getTarifario().catch(() => []);
    const slims = activos.map(slim);
    const nitSug = resolverNit({ empresa: nombreExterno }, indiceAlias(tarifas, slims.flatMap(s => nombresDe(s).map(nombre => ({ nombre, nit: s.nit })))));
    const base = nombreBase(nombreExterno);
    const puntuadas: Array<{ s: ClienteSlim; p: number }> = [];
    for (const s of slims) {
      const nombres = nombresDe(s).map(nombreBase).filter(Boolean);
      const porNit = !!nitSug && nitComparable(s.nit) === nitSug;
      const exacto = !!base && nombres.some(nb => nb === base);
      const contiene = !!base && nombres.some(nb => nb.includes(base) || (nb.length >= 4 && base.includes(nb)));
      const p = exacto ? 3 : porNit ? 2 : contiene ? 1 : 0;
      if (p) puntuadas.push({ s, p });
    }
    sugerencias = puntuadas.sort((a, b) => b.p - a.p || a.s.name.localeCompare(b.s.name, 'es')).slice(0, 8).map(x => x.s);
  }
  return {
    clave, nit: p.tipo === 'nit' ? p.nit : null, empresaIdExterno: exps[0].empresaIdExterno, nombre: grupo?.nombre ?? cliente?.name ?? nombreExterno, nombreExterno,
    grupo, expedientes: exps, cliente, sugerencias, clientes: activos.map(slim), centros,
    noFactura: marca ? { motivo: marca.motivoNoFactura, marcadoPor: marca.creadoPor } : null,
    intermediario, pagadores, sugerenciasPagador, via: Object.fromEntries(viaMap),
    paquetes,
    arranque: (() => {
      const empresas = new Set(exps.map(e => e.empresaIdExterno));
      const fechas = mapeos.filter(m => empresas.has(m.empresaIdExterno) && m.facturarDesde).map(m => m.facturarDesde!).sort();
      return fechas.length ? { facturarDesde: fechas[0], fuera: exps.filter(e => e.arranqueExcluido).length } : null;
    })(),
  };
}

// ── Emitir la factura ───────────────────────────────────────────────────────

export interface EmitirInput {
  /** Compatibilidad: expedientes elegidos → TODAS sus pruebas facturables del detalle. */
  idsExternos?: string[];
  /** 024: las pruebas (facturacion_componente.id) que cubre la factura: exactamente las del detalle. */
  componenteIds?: string[];
  noFactura: string; fechaEmision: string;
  /** tipo de prueba canónico → centro de costo (id de app) elegido en el diálogo */
  centroPorTipo?: Record<string, string>;
  /** 019: detalle APROBADO por el cliente del que salen exactamente estas pruebas (obligatorio). */
  detalleId?: string;
}
export interface WritebackResultado { estado: WritebackEstado; detalle: string }
export type EmitirResult =
  | { ok: true; noFactura: string; facturaAppId: string; expedientes: number; /** 024: pruebas facturadas y expedientes que quedaron completos */ pruebas: number; completos: number; lineas: number; subtotal: number; iva: number; total: number; writeback: WritebackResultado }
  | { ok: false; error: string };

/** 024: pruebas reservadas en un detalle (facturacion_componente.detalle_id). */
export async function pruebasDeDetalle(detalleId: string): Promise<PruebaLocal[]> {
  const sb = supabase(); if (!sb || !detalleId) return [];
  const { data, error } = await sb.from('facturacion_componente').select('*').eq('detalle_id', detalleId).order('id_externo').order('servicio');
  if (error) { if (/facturacion_componente/.test(error.message)) return []; throw new Error(`facturacion_componente: ${error.message}`); }
  return ((data ?? []) as PruebaRow[]).map(rowToPrueba);
}

export async function emitirFacturaAgenda(input: EmitirInput, actor: string, opts: { api?: AgendaApi } = {}): Promise<EmitirResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const nf = String(input.noFactura ?? '').trim();
  if (!nf) return { ok: false, error: 'El número de factura (SAT/FEL) es requerido.' };
  if (nf.length > 60) return { ok: false, error: 'El número de factura no puede pasar de 60 caracteres.' };
  const fecha = String(input.fechaEmision ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha))) return { ok: false, error: 'La fecha de la factura debe ser AAAA-MM-DD.' };
  if (fecha > obtenerFechaHoyGuatemala()) return { ok: false, error: 'La fecha de la factura no puede ser futura.' };
  // 019: todo lo de la Agenda se factura desde un DETALLE aprobado por el cliente, y con exactamente sus pruebas (024).
  if (!input.detalleId) return { ok: false, error: 'Los expedientes de la Agenda se facturan desde un detalle de facturación aprobado por el cliente.' };
  const { data: det, error: errDet } = await sb.from('detalle_facturacion').select('id, estado, correlativo').eq('id', input.detalleId).maybeSingle();
  const detalle = det as { id: string; estado: string; correlativo: string } | null;
  if (errDet || !detalle) return { ok: false, error: 'El detalle de facturación no existe.' };
  if (detalle.estado !== 'aprobada') return { ok: false, error: `El detalle ${detalle.correlativo} está en "${detalle.estado}": solo se factura un detalle aprobado por el cliente.` };
  const enDetalle = await pruebasDeDetalle(detalle.id);
  if (!enDetalle.length) return { ok: false, error: `El detalle ${detalle.correlativo} no tiene pruebas reservadas.` };
  const setDet = new Set(enDetalle.map(p => p.id));
  const pedidas = input.componenteIds ? [...new Set(input.componenteIds.map(String))] : input.idsExternos ? enDetalle.filter(p => input.idsExternos!.includes(p.idExterno)).map(p => p.id) : [...setDet];
  if (!pedidas.length) return { ok: false, error: 'Elegí al menos una prueba.' };
  if (pedidas.length > 200) return { ok: false, error: 'Una factura cubre hasta 200 pruebas (límite de la Agenda).' };
  if (pedidas.length !== enDetalle.length || !pedidas.every(id => setDet.has(id))) return { ok: false, error: `La factura debe cubrir exactamente las ${enDetalle.length} pruebas del detalle ${detalle.correlativo}.` };
  const exps = await listarExpedientesLocal({ idsExternos: [...new Set(enDetalle.map(p => p.idExterno))] });
  const porId = new Map(exps.map(e => [e.idExterno, e]));
  const pruebas: PruebaParaFactura[] = [];
  for (const p0 of enDetalle) {
    const e = porId.get(p0.idExterno);
    const p = e?.pruebas.find(x => x.id === p0.id);
    if (!e || !p) return { ok: false, error: 'Alguna prueba ya no está en el espejo: recargá la pantalla.' };
    // 037: monto efectivo. 048: una prueba pendiente pasa solo si quedó marcada como anticipada al armar el detalle.
    const cobrable = (conPrecioEfectivo(p) && pruebaEnCola({ ...p, detalleId: null }, e)) || (esAnticipada(p) && pruebaAnticipable({ ...p, detalleId: null }, e));
    if (!cobrable) return { ok: false, error: `${e.persona || e.idExterno} · ${p.servicio}: ${p.facturaId ? `ya está en la factura ${p.noFactura}` : p.situacion !== 'cobra' ? `${p.situacion === 'pendiente' ? (esAnticipada(p) ? 'se marcó por anticipado pero su expediente ya no se puede facturar' : 'sin resultado todavía') : 'no se cobra'} (${p.motivo})` : p.estadoTarifa !== 'resuelta' ? 'sin tarifa' : 'el cobro ya no está pendiente en la Agenda'}. Solo se facturan pruebas con resultado, precio y en cola.` };
    pruebas.push(pruebaParaFactura(p, e.persona));
  }
  const nits = new Set(exps.map(e => e.nitResuelto));
  if (nits.size !== 1 || !exps[0].nitResuelto) return { ok: false, error: 'Una factura es de UN cliente: las pruebas elegidas pertenecen a clientes distintos.' };
  const nit = exps[0].nitResuelto;

  // Cliente de financiero: el del mapeo (uuid) o el activo con ese NIT.
  // 040: en una empresa de forma A el cliente es el que paga el expediente (ya guardado en su cliente_id), nunca el de la empresa.
  const mapeo = (await getMapeos()).find(m => m.activo && !m.pagadorPorExpediente && m.empresaIdExterno === exps[0].empresaIdExterno);
  let clienteUuid = mapeo?.clienteId ?? (exps.every(e => e.clienteId && e.clienteId === exps[0].clienteId) ? exps[0].clienteId : null);
  if (!clienteUuid) {
    const c = (await getClientes()).find(x => x.activo !== false && nitComparable(x.nit) === nit);
    if (!c) return { ok: false, error: `El NIT ${nit} no tiene un cliente activo en financiero.` };
    clienteUuid = await uuidRequerido('clientes', c.id, 'emitirFacturaAgenda (cliente)');
  }

  const centros = await getCentrosCostoActivos();
  const centroDe = (tipo: string) => input.centroPorTipo?.[tipo] || centroPorServicio(tipo, centros);
  const f = armarFactura(pruebas, centroDe);
  if (f.sinCentro.length) return { ok: false, error: `Elegí el centro de costo para: ${f.sinCentro.join(', ')}.` };
  const ccUuid = new Map<string, string>();
  for (const id of new Set(f.detalle.map(d => d.centroCostoId))) {
    if (!centros.some(c => c.id === id)) return { ok: false, error: 'El centro de costo elegido no está activo.' };
    ccUuid.set(id, await uuidRequerido('centros_costo', id, 'emitirFacturaAgenda (CC)'));
  }
  const cfg = configAgenda();
  const wbInicial: WritebackEstado = cfg.writeback && cfg.apiKey ? 'pendiente' : 'omitido';
  let r: { factura_id: string; factura_app_id: string; no_factura: string; lineas: number; expedientes: number; pruebas?: number; completos?: number };
  try {
    r = await rpc('facturacion_agenda_emitir', {
      p_actor: actor,
      p_factura: { no_factura: nf, cliente_id: clienteUuid, fecha_emision: fecha, writeback_estado: wbInicial },
      p_lineas: f.lineas.map(l => ({ airtable_id: nuevoIdEscritura(), centro_costo_id: ccUuid.get(l.centroCostoId), subtotal: l.subtotal, iva: l.iva, total: l.total })),
      p_detalle: f.detalle.map(d => ({ componente_id: d.componenteId, id_externo: d.idExterno, tipo_prueba: d.tipoPrueba, categoria: d.categoria, territorio: d.territorio, monto: d.monto, centro_costo_id: ccUuid.get(d.centroCostoId), resultado: d.resultado })),
    }, ['facturas_clientes']);
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (/FACTURA_DUPLICADA/.test(m)) return { ok: false, error: `La factura ${nf} ya existe. No se creó para evitar un duplicado.` };
    if (/EXPEDIENTE_NO_FACTURABLE|EXPEDIENTE_DESCONOCIDO/.test(m)) return { ok: false, error: 'Alguna prueba cambió mientras facturabas (ya tiene factura o dejó de tener resultado). Recargá y volvé a elegir.' };
    return { ok: false, error: m };
  }
  const completos = Number(r.completos ?? 0);
  // Write-back: solo los expedientes que quedaron COMPLETOS (todas sus pruebas cobrables facturadas, ninguna pendiente).
  const writeback: WritebackResultado = wbInicial === 'omitido'
    ? { estado: 'omitido', detalle: cfg.apiKey ? 'FACTURAR_WRITEBACK está apagado: la factura quedó en financiero y NO se escribió a la Agenda.' : 'Este deploy no tiene llave de la Agenda: la factura quedó solo en financiero.' }
    : completos === 0
      ? { estado: 'parcial', detalle: `Cobro parcial: ${r.expedientes} expediente(s) tienen otra prueba pendiente o por cobrar; a la Agenda se escribe cuando queden completos.` }
      : await escribirFacturaEnAgenda(nf, actor, { api: opts.api });
  return { ok: true, noFactura: r.no_factura, facturaAppId: r.factura_app_id, expedientes: r.expedientes, pruebas: Number(r.pruebas ?? pruebas.length), completos, lineas: r.lineas, subtotal: f.subtotal, iva: f.iva, total: f.total, writeback };
}

// ── Write-back a la Agenda ──────────────────────────────────────────────────

async function marcarWriteback(idsExternos: string[], estado: WritebackEstado, detalle: string, devueltos: readonly ExpedienteAgenda[] = [], extra: Record<string, unknown> = {}): Promise<void> {
  const sb = supabase(); if (!sb || !idsExternos.length) return;
  const ahora = new Date().toISOString();
  const porId = new Map(devueltos.filter(d => d?.id).map(d => [d.id, d]));
  const base = { writeback_estado: estado, writeback_detalle: detalle.slice(0, 500), writeback_en: ahora, updated_at: ahora, ...extra };
  const sinEspejo = idsExternos.filter(id => !porId.has(id));
  if (sinEspejo.length) { const { error } = await sb.from('facturacion_expediente').update(base).eq('fuente', FUENTE).in('id_externo', sinEspejo); if (error) console.error('marcarWriteback:', error.message); }
  for (const id of idsExternos.filter(id => porId.has(id))) {
    const d = porId.get(id)!; const cobro = d.cobro ?? {};
    const { error } = await sb.from('facturacion_expediente').update({
      ...base, status_cobro_externo: cobro.statusCobro ?? null, estatus_pago_externo: cobro.estatusPago ?? null, monto_externo: cobro.monto ?? null,
      numero_factura_externo: cobro.numeroFactura ?? null, fecha_factura_externo: cobro.fechaFactura ?? null, cobro_megapaca: cobro.cobroMegapaca ?? null,
      actualizado_en_externo: d.actualizadoEn ?? null, raw: d,
    }).eq('fuente', FUENTE).eq('id_externo', id);
    if (error) console.error('marcarWriteback:', error.message);
  }
}

/** Vuelve a leer expedientes de la Agenda y refresca el espejo (sin tocar factura ni write-back). */
async function releer(ids: readonly string[], api: AgendaApi, ctx?: Contexto): Promise<Map<string, ExpedienteAgenda | 'no_existe'>> {
  const c = ctx ?? await cargarContexto();
  const out = new Map<string, ExpedienteAgenda | 'no_existe'>();
  for (const id of ids) {
    try { const e = await api.leerExpediente(id); if (e?.id) { await procesarExpedientes([e], c); out.set(id, e); } }
    catch (err) { if (err instanceof AgendaApiError && err.status === 404) out.set(id, 'no_existe'); else throw err; }
  }
  return out;
}

/**
 * POST /facturas con los expedientes de la factura que todavía no están confirmados
 * en la Agenda (todo o nada del lado de ellos). Maneja 409 (no reintenta: re-lee y
 * deja 'conflicto'), 404 (saca el expediente de la cola), 500 (registra hasta dónde
 * llegó), 503/429 agotados y red (quedan 'pendiente' para reintentar).
 */
export async function escribirFacturaEnAgenda(noFactura: string, actor: string, opts: { api?: AgendaApi; soloIds?: string[] } = {}): Promise<WritebackResultado> {
  const api = opts.api ?? apiAgenda({ actor });
  const rows = (await listarExpedientesLocal({ noFactura })).filter(r => !r.eliminado && r.writebackEstado && ['pendiente', 'conflicto', 'error'].includes(r.writebackEstado) && (!opts.soloIds || opts.soloIds.includes(r.idExterno)));
  if (!rows.length) return { estado: 'confirmado', detalle: 'No hay expedientes pendientes de enviar a la Agenda.' };
  if (!api) { await marcarWriteback(rows.map(r => r.idExterno), 'omitido', 'Sin llave de la Agenda en este deploy.'); return { estado: 'omitido', detalle: ETIQUETA_WRITEBACK.omitido }; }
  // 024: el cobro de la Agenda es por EXPEDIENTE. Cada uno va con TODAS sus facturas ("F-123 / F-140") y la suma de lo
  // facturado; se agrupan por número combinado porque POST /facturas lleva un solo numeroFactura.
  const grupos = new Map<string, ExpedienteLocal[]>();
  for (const r of rows) { const n = facturasDelExpediente(r).numero || noFactura; (grupos.get(n) ?? grupos.set(n, []).get(n)!).push(r); }
  const resultados: WritebackResultado[] = [];
  for (const [numero, filas] of grupos) resultados.push(await postearFactura(numero, noFactura, filas, actor, api));
  return resultados.find(r => r.estado !== 'confirmado') ?? resultados[0];
}

/** POST /facturas de un grupo de expedientes que comparten el número combinado. */
async function postearFactura(numeroFactura: string, noFacturaFecha: string, rows: ExpedienteLocal[], actor: string, api: AgendaApi): Promise<WritebackResultado> {
  const ids = rows.map(r => r.idExterno);
  const sb = supabase()!;
  const { data: fac } = await sb.from('facturas_clientes').select('fecha_emision').eq('no_factura', noFacturaFecha).limit(1).maybeSingle();
  const fechaFactura = String((fac as { fecha_emision?: string } | null)?.fecha_emision ?? obtenerFechaHoyGuatemala());
  const cfg = configAgenda();
  const noFactura = numeroFactura.slice(0, 100);   // largo a confirmar con la Agenda (hoy el número simple va hasta 60)
  const body = { numeroFactura: noFactura, fechaFactura, statusCobro: 'FACTURADO', expedientes: rows.map(r => ({ id: r.idExterno, monto: montoParaAgenda(facturasDelExpediente(r).montoSinIva, cfg.montoModo), ...(siActualizadoEnDe(r) ? { siActualizadoEn: siActualizadoEnDe(r) } : {}) })) };
  void actor;
  try {
    const r = await api.crearFactura(body);
    const devueltos = Array.isArray(r.body?.expedientes) ? r.body.expedientes : [];
    await marcarWriteback(ids, 'confirmado', `Confirmado en Agenda (${r.status}) · ${ids.length} expediente(s) FACTURADO`, devueltos,
      devueltos.length ? {} : { status_cobro_externo: 'FACTURADO', numero_factura_externo: noFactura, fecha_factura_externo: fechaFactura });
    return { estado: 'confirmado', detalle: `${ids.length} expediente(s) marcados FACTURADO en la Agenda con la factura ${noFactura}.` };
  } catch (e) {
    if (!(e instanceof AgendaApiError)) throw e;
    const det = resumirCuerpo(e.body);
    if (e.status === 409) {
      await marcarWriteback(ids, 'conflicto', `409 · ${det}`);
      await releer(ids, api).catch(() => null);
      return { estado: 'conflicto', detalle: 'La Agenda rechazó la factura porque algún expediente cambió desde que se leyó (409). Se volvieron a leer: revisá el estado actual y reintentá el envío. No se reintenta solo.' };
    }
    if (e.status === 404) {
      const texto = JSON.stringify(e.body ?? '');
      const faltan = ids.filter(id => texto.includes(id));
      if (faltan.length) await marcarWriteback(faltan, 'error', `404 · el expediente ya no existe en la Agenda`, [], { eliminado: true });
      const resto = ids.filter(id => !faltan.includes(id));
      if (resto.length) await marcarWriteback(resto, 'pendiente', `404 en otro expediente de la misma factura · ${det}`);
      return { estado: 'error', detalle: `La Agenda ya no tiene ${faltan.length ? faltan.length + ' expediente(s)' : 'alguno de los expedientes'} (404): se sacaron de la cola. Los demás quedan pendientes de reintentar.` };
    }
    if (e.status === 500) {
      const hechos = idsDe((e.body as { actualizados?: unknown } | null)?.actualizados).filter(id => ids.includes(id));
      if (hechos.length) await marcarWriteback(hechos, 'confirmado', `Confirmado (la Agenda lo registró antes de fallar) · ${det}`, [], { status_cobro_externo: 'FACTURADO', numero_factura_externo: noFactura, fecha_factura_externo: fechaFactura });
      const resto = ids.filter(id => !hechos.includes(id));
      if (resto.length) await marcarWriteback(resto, 'pendiente', `500 · ${det}`);
      return { estado: resto.length ? 'pendiente' : 'confirmado', detalle: `La Agenda falló a medias (500): ${hechos.length} confirmado(s), ${resto.length} pendiente(s). Reintentá el envío: no se re-facturan los ya hechos.` };
    }
    const estado: WritebackEstado = e.status === 400 || e.status === 401 ? 'error' : 'pendiente';
    await marcarWriteback(ids, estado, `${e.status || 'red'} · ${det}`);
    return { estado, detalle: estado === 'error' ? `La Agenda rechazó el pedido (${e.status}): ${det}` : `La Agenda no respondió (${e.status || 'red'}). La factura quedó en financiero; reintentá el envío más tarde.` };
  }
}

/**
 * 024: cierra los expedientes 'parcial' que ya quedaron completos (p. ej. el socio pasó a no_cobra después de facturar
 * el polígrafo): la RPC les pone la última factura y writeback 'pendiente'; acá se escribe a la Agenda con todos sus
 * números (o quedan 'omitido' sin llave / flag apagado). Nunca lanza; lo llama reclasificar (sync y re-resolver).
 */
export async function cerrarParciales(opts: { api?: AgendaApi; actor?: string } = {}): Promise<number> {
  const sb = supabase(); if (!sb) return 0;
  const { data, error } = await sb.rpc('facturacion_agenda_cerrar_parciales', { p_fuente: FUENTE });
  if (error) { if (!rpcNoExiste(error)) console.error('cerrar_parciales:', error.message); return 0; }
  const cerrados = (Array.isArray(data) ? data : []) as { id_externo: string; no_factura: string | null }[];
  if (!cerrados.length) return 0;
  const cfg = configAgenda();
  const api = opts.api ?? (cfg.writeback && cfg.apiKey ? apiAgenda({ actor: opts.actor ?? 'cron' }) : null);
  if (!api) { await marcarWriteback(cerrados.map(c => c.id_externo), 'omitido', cfg.apiKey ? 'Expediente completo; FACTURAR_WRITEBACK apagado: no se escribe a la Agenda.' : 'Expediente completo; este deploy no tiene llave de la Agenda.'); return cerrados.length; }
  for (const nf of new Set(cerrados.map(c => c.no_factura).filter((x): x is string => !!x))) {
    await escribirFacturaEnAgenda(nf, opts.actor ?? 'cron', { api, soloIds: cerrados.filter(c => c.no_factura === nf).map(c => c.id_externo) }).catch(e => console.error('write-back parciales:', e));
  }
  return cerrados.length;
}

/**
 * Reintento del write-back de una factura: re-lee cada expediente pendiente, da por
 * confirmado lo que la Agenda ya tenga facturado con este número, marca conflicto si
 * lo tiene con OTRO número, saca lo que ya no existe y vuelve a postear el resto.
 */
export async function reintentarWriteback(noFactura: string, actor: string, opts: { api?: AgendaApi } = {}): Promise<WritebackResultado & { confirmadosPrevios: number; conflictos: number; enviados: number }> {
  const api = opts.api ?? apiAgenda({ actor });
  const base = { confirmadosPrevios: 0, conflictos: 0, enviados: 0 };
  if (!api) return { ...base, estado: 'omitido', detalle: 'Este deploy no tiene llave de la Agenda.' };
  const rows = (await listarExpedientesLocal({ noFactura })).filter(r => !r.eliminado && r.writebackEstado && ['pendiente', 'conflicto', 'error', 'omitido'].includes(r.writebackEstado));
  if (!rows.length) return { ...base, estado: 'confirmado', detalle: 'Todos los expedientes de esta factura ya están confirmados en la Agenda.' };
  const ctx = await cargarContexto();
  const leidos = await releer(rows.map(r => r.idExterno), api, ctx);
  const aEnviar: string[] = [];
  for (const r of rows) {
    const e = leidos.get(r.idExterno);
    if (e === 'no_existe') { await marcarWriteback([r.idExterno], 'error', '404 · el expediente ya no existe en la Agenda', [], { eliminado: true }); continue; }
    if (!e) { aEnviar.push(r.idExterno); continue; }
    const numAgenda = String(e.cobro?.numeroFactura ?? '').trim();
    if (numAgenda && numAgenda.toUpperCase() === noFactura.toUpperCase()) { base.confirmadosPrevios++; await marcarWriteback([r.idExterno], 'confirmado', 'La Agenda ya tenía este expediente facturado con este número.', [e]); continue; }
    if (numAgenda) { base.conflictos++; await marcarWriteback([r.idExterno], 'conflicto', `La Agenda tiene este expediente facturado con OTRO número: ${numAgenda}. Resolvé a mano.`, [e]); continue; }
    aEnviar.push(r.idExterno);
  }
  if (!aEnviar.length) return { ...base, estado: base.conflictos ? 'conflicto' : 'confirmado', detalle: base.conflictos ? `${base.conflictos} expediente(s) facturado(s) en la Agenda con otro número: hay que resolverlo a mano.` : 'Todo confirmado.' };
  // Los que vamos a enviar quedan 'pendiente' con el actualizadoEn fresco que acabamos de leer.
  await marcarWriteback(aEnviar, 'pendiente', 'Reintento: expediente re-leído, listo para enviar.');
  const r = await escribirFacturaEnAgenda(noFactura, actor, { api, soloIds: aEnviar });
  return { ...base, enviados: r.estado === 'confirmado' ? aEnviar.length : 0, ...r };
}

/**
 * Cobro de vuelta (brief §8): cuando financiero cobra por completo una factura con
 * expedientes de la Agenda, empuja PAGADO con POST /lote (siActualizadoEn). Lo que
 * cambia la propia API no se avisa de vuelta → no hay loop. Nunca lanza.
 */
export async function notificarCobroAgenda(noFactura: string, actor: string, opts: { api?: AgendaApi } = {}): Promise<{ enviados: number; estado: 'omitido' | 'nada' | 'confirmado' | 'conflicto' | 'error'; detalle: string }> {
  try {
    const cfg = configAgenda();
    if (!cfg.writeback) return { enviados: 0, estado: 'omitido', detalle: 'FACTURAR_WRITEBACK apagado.' };
    const api = opts.api ?? apiAgenda({ actor });
    if (!api) return { enviados: 0, estado: 'omitido', detalle: 'Sin llave.' };
    let rows = (await listarExpedientesLocal({ noFactura })).filter(r => !r.eliminado && r.writebackEstado === 'confirmado' && r.cobroWritebackEstado !== 'confirmado');
    if (!rows.length) return { enviados: 0, estado: 'nada', detalle: 'La factura no tiene expedientes de la Agenda pendientes de marcar PAGADO.' };
    const sb = supabase()!; const ahora = new Date().toISOString();
    // 024: un expediente cobrado en DOS facturas solo se marca PAGADO cuando TODAS están cobradas (si no, el socio saldría de la cola por la 021).
    const otras = [...new Set(rows.flatMap(r => r.pruebas.filter(p => p.noFactura && p.noFactura !== noFactura).map(p => p.noFactura!)))];
    if (otras.length) {
      const { data: facs } = await sb.from('facturas_clientes').select('no_factura, estado').in('no_factura', otras);
      const cobradas = facturasCobradas((facs ?? []) as { no_factura: string; estado: string | null }[]);  // 026: trim + upper, líneas anuladas no descalifican
      rows = rows.filter(r => r.pruebas.every(p => !p.noFactura || p.noFactura === noFactura || cobradas.has(p.noFactura)));
      if (!rows.length) return { enviados: 0, estado: 'nada', detalle: 'Los expedientes de esta factura tienen otra factura todavía por cobrar: se marcan PAGADO en la Agenda cuando se cobren todas.' };
    }
    const ids = rows.map(r => r.idExterno);
    try {
      const r = await api.lote(rows.map(x => ({ id: x.idExterno, statusCobro: 'PAGADO', estatusPago: 'PAGADO', ...(siActualizadoEnDe(x) ? { siActualizadoEn: siActualizadoEnDe(x) } : {}) })));
      const devueltos = Array.isArray(r.body?.expedientes) ? r.body.expedientes : [];
      const porId = new Map(devueltos.map(d => [d.id, d]));
      for (const id of ids) {
        const d = porId.get(id); const cobro = d?.cobro ?? { statusCobro: 'PAGADO', estatusPago: 'PAGADO' };
        await sb.from('facturacion_expediente').update({ cobro_writeback_estado: 'confirmado', cobro_writeback_detalle: `PAGADO en Agenda (${r.status})`, cobro_writeback_en: ahora, status_cobro_externo: cobro.statusCobro ?? 'PAGADO', estatus_pago_externo: cobro.estatusPago ?? 'PAGADO', ...(d ? { actualizado_en_externo: d.actualizadoEn ?? null, raw: d } : {}), updated_at: ahora }).eq('fuente', FUENTE).eq('id_externo', id);
      }
      return { enviados: ids.length, estado: 'confirmado', detalle: `${ids.length} expediente(s) marcados PAGADO en la Agenda.` };
    } catch (e) {
      const esApi = e instanceof AgendaApiError;
      const estado = esApi && e.status === 409 ? 'conflicto' : 'error';
      const det = esApi ? `${e.status || 'red'} · ${resumirCuerpo(e.body)}` : (e instanceof Error ? e.message : String(e));
      await sb.from('facturacion_expediente').update({ cobro_writeback_estado: estado, cobro_writeback_detalle: det.slice(0, 500), cobro_writeback_en: ahora, updated_at: ahora }).eq('fuente', FUENTE).in('id_externo', ids);
      if (estado === 'conflicto' && esApi) await releer(ids, e.status === 409 ? (opts.api ?? apiAgenda({ actor }))! : api).catch(() => null);
      return { enviados: 0, estado, detalle: estado === 'conflicto' ? 'La Agenda cambió el expediente antes del cobro (409): se volvió a leer; el PAGADO queda pendiente de revisar.' : `No se pudo marcar PAGADO en la Agenda: ${det}` };
    }
  } catch (e) {
    return { enviados: 0, estado: 'error', detalle: e instanceof Error ? e.message : String(e) };
  }
}

// ── 044 · Liberación: avisarle a la Agenda que el cobro volvió a PENDIENTE ───

interface LibRow { id_externo: string; raw: unknown; actualizado_en_externo: string | null; status_cobro_externo: string | null; estatus_pago_externo: string | null; numero_factura_externo: string | null; liberacion_estado: LiberacionEstado | null; factura_id: string | null }
const COLS_LIB = 'id_externo, raw, actualizado_en_externo, status_cobro_externo, estatus_pago_externo, numero_factura_externo, liberacion_estado, factura_id';
const mayus = (v: string | null | undefined): string => String(v ?? '').trim().toUpperCase();
const cobroPendienteEspejo = (r: Pick<LibRow, 'status_cobro_externo' | 'estatus_pago_externo'>): boolean => ['', 'PENDIENTE', 'SIN_STATUS'].includes(mayus(r.status_cobro_externo)) && mayus(r.estatus_pago_externo) !== 'PAGADO';

/**
 * 044: la factura se anuló o se refacturó y sus expedientes ya se liberaron en financiero (RPC
 * facturacion_agenda_liberar_factura). Acá se le avisa a la Agenda: cada expediente vuelve a `statusCobro: 'PENDIENTE'`
 * sin `numeroFactura`, con POST /lote y `siActualizadoEn` (idempotente, igual que el write-back).
 *  - 409 → 'conflicto' y se vuelve a leer (como postearFactura). No se reintenta solo.
 *  - Sin llave o con FACTURAR_WRITEBACK apagado → 'omitido': la liberación local queda hecha y la pantalla avisa
 *    «actualizá el cobro en la Agenda».
 *  - Si la Agenda sigue diciendo FACTURADO, el próximo sync vuelve a sacar el expediente de la cola: por eso el resultado
 *    cuenta cuántos quedaron sin confirmar.
 * `releerAntes` (reintento): lee primero cada expediente; lo que la Agenda ya tenga pendiente se da por confirmado.
 * Nunca lanza.
 */
export async function avisarLiberacionAgenda(noFactura: string, actor: string, opts: { api?: AgendaApi | null; releerAntes?: boolean } = {}): Promise<AvisoAgendaLiberacion> {
  const sb = supabase(); if (!sb) return { ...AVISO_AGENDA_VACIO, detalle: 'Supabase no está configurado.' };
  const leer = () => paginar<LibRow>(() => sb.from('facturacion_expediente').select(COLS_LIB).eq('fuente', FUENTE).eq('liberado_de', noFactura).order('id_externo'), 'liberación');
  const marcar = async (ids: string[], estado: LiberacionEstado, detalle: string, extra: Record<string, unknown> = {}) => {
    if (!ids.length) return; const ahora = new Date().toISOString();
    const { error } = await sb.from('facturacion_expediente').update({ liberacion_estado: estado, liberacion_detalle: detalle.slice(0, 500), liberacion_en: ahora, updated_at: ahora, ...extra }).eq('fuente', FUENTE).eq('liberado_de', noFactura).in('id_externo', ids);
    if (error) console.error('avisarLiberacionAgenda:', error.message);
  };
  const fin = async (detalle: string): Promise<AvisoAgendaLiberacion> => ({ ...contarLiberacion((await leer()).map(r => r.liberacion_estado)), detalle });
  const porAvisar = (rows: LibRow[]) => rows.filter(r => r.liberacion_estado && ['pendiente', 'conflicto', 'error', 'omitido'].includes(r.liberacion_estado));
  try {
    let rows = porAvisar(await leer());
    if (!rows.length) return fin('No hay expedientes por avisarle a la Agenda.');
    // Ya se volvió a facturar: la factura nueva es la que le escribe a la Agenda; este aviso ya no aplica.
    const refacturados = rows.filter(r => r.factura_id);
    await marcar(refacturados.map(r => r.id_externo), 'no_requiere', 'Ya se volvió a facturar: la factura nueva es la que se escribe en la Agenda.');
    rows = rows.filter(r => !r.factura_id);
    if (!rows.length) return fin('Los expedientes ya se volvieron a facturar.');
    const cfg = configAgenda();
    const api = opts.api === undefined ? (cfg.writeback && cfg.apiKey ? apiAgenda({ actor }) : null) : opts.api;
    if (!api) {
      await marcar(rows.map(r => r.id_externo), 'omitido', cfg.apiKey ? 'FACTURAR_WRITEBACK está apagado: no se le avisó a la Agenda. Actualizá el cobro en la Agenda.' : 'Este deploy no tiene llave de la Agenda: no se le avisó. Actualizá el cobro en la Agenda.');
      return fin('No se le avisó a la Agenda (sin llave o write-back apagado): actualizá el cobro en la Agenda.');
    }
    if (opts.releerAntes) {
      const leidos = await releer(rows.map(r => r.id_externo), api);
      await marcar(rows.filter(r => leidos.get(r.id_externo) === 'no_existe').map(r => r.id_externo), 'error', '404 · el expediente ya no existe en la Agenda', { eliminado: true });
      rows = porAvisar(await leer()).filter(r => !r.factura_id && leidos.get(r.id_externo) !== 'no_existe');
      // confirmado solo si la Agenda dice PENDIENTE y ya no trae número (un PENDIENTE con el número puesto se vuelve a enviar)
      const yaLimpio = (r: LibRow) => cobroPendienteEspejo(r) && !String(r.numero_factura_externo ?? '').trim();
      await marcar(rows.filter(yaLimpio).map(r => r.id_externo), 'confirmado', 'PENDIENTE y sin número en la Agenda (verificado al volver a leer).');
      rows = rows.filter(r => !yaLimpio(r));
      // facturado en la Agenda con OTRO número (alguien lo cambió allá): no se pisa
      const otro = rows.filter(r => { const n = String(r.numero_factura_externo ?? '').trim(); return n !== '' && !n.toUpperCase().includes(noFactura.toUpperCase()); });
      for (const r of otro) await marcar([r.id_externo], 'conflicto', `La Agenda lo tiene con otro número de factura: ${String(r.numero_factura_externo).trim()}. Resolvé a mano.`);
      rows = rows.filter(r => !otro.includes(r));
      if (!rows.length) return fin('Se volvieron a leer los expedientes: no quedó nada por enviar.');
    }
    const ids = rows.map(r => r.id_externo);
    // El PAGADO que empujó financiero al cobrar la factura también se devuelve (la RPC dejó 'NO PAGADO' en el espejo).
    const pagoNuestro = (r: LibRow) => mayus(r.estatus_pago_externo) === 'NO PAGADO' || (mayus(r.status_cobro_externo) === 'PAGADO' && mayus(r.estatus_pago_externo) === 'PAGADO');
    const items = rows.map(r => { const si = crudoDe(r.raw) ?? r.actualizado_en_externo ?? undefined; return { id: r.id_externo, statusCobro: 'PENDIENTE', numeroFactura: null, fechaFactura: null, ...(pagoNuestro(r) ? { estatusPago: 'NO PAGADO' } : {}), ...(si ? { siActualizadoEn: si } : {}) }; });
    try {
      const r = await api.lote(items);
      // Un 200 de /lote NO confirma nada (no está probado que la Agenda borre el número con `numeroFactura: null`):
      // se vuelve a LEER cada expediente y solo queda «confirmado» si la Agenda dice PENDIENTE y ya no trae número.
      let confirmados = 0, sinBorrar = 0, sinVerificar = 0;
      for (const row of rows) {
        let d: ExpedienteAgenda | null = null;
        try { d = await api.leerExpediente(row.id_externo); }
        catch (err) {
          if (err instanceof AgendaApiError && err.status === 404) { await marcar([row.id_externo], 'error', '404 · el expediente ya no existe en la Agenda', { eliminado: true }); sinVerificar++; continue; }
          await marcar([row.id_externo], 'pendiente', `La Agenda aceptó el aviso (${r.status}) pero no se pudo volver a leer el expediente para verificarlo: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}. Reintentá el aviso.`);
          sinVerificar++; continue;
        }
        if (!d?.id) { await marcar([row.id_externo], 'pendiente', `La Agenda aceptó el aviso (${r.status}) pero la relectura vino vacía: sin verificar. Reintentá el aviso.`); sinVerificar++; continue; }
        const cobro = d.cobro ?? null;
        const espejo = { status_cobro_externo: cobro?.statusCobro ?? null, estatus_pago_externo: cobro?.estatusPago ?? null, numero_factura_externo: cobro?.numeroFactura ?? null, fecha_factura_externo: cobro?.fechaFactura ?? null, actualizado_en_externo: d.actualizadoEn ?? null, raw: d };
        const numero = String(cobro?.numeroFactura ?? '').trim();
        if (numero) { await marcar([row.id_externo], 'error', `la Agenda no borró el número de factura (sigue «${numero}» después del aviso). Quitalo a mano en la Agenda.`, espejo); sinBorrar++; }
        else if (!cobroPendienteEspejo(espejo)) { await marcar([row.id_externo], 'error', `la Agenda no dejó el cobro en PENDIENTE (dice «${mayus(espejo.status_cobro_externo) || 'sin status'}${espejo.estatus_pago_externo ? ' / ' + espejo.estatus_pago_externo : ''}» después del aviso). Corregilo a mano en la Agenda.`, espejo); sinBorrar++; }
        else { await marcar([row.id_externo], 'confirmado', `PENDIENTE y sin número en la Agenda (verificado al volver a leer)`, espejo); confirmados++; }
      }
      return fin(sinBorrar ? `La Agenda respondió ${r.status} pero ${sinBorrar} expediente(s) NO quedaron en PENDIENTE sin número: la Agenda no borró el número de factura. Corregilos a mano en la Agenda.`
        : sinVerificar ? `${confirmados} expediente(s) verificados en PENDIENTE; ${sinVerificar} sin verificar: reintentá el aviso.`
        : `${confirmados} expediente(s) volvieron a PENDIENTE en la Agenda (verificado al volver a leer).`);
    } catch (e) {
      if (!(e instanceof AgendaApiError)) { await marcar(ids, 'error', e instanceof Error ? e.message : String(e)); return fin('No se pudo avisar a la Agenda.'); }
      const det = resumirCuerpo(e.body);
      if (e.status === 409) {
        await marcar(ids, 'conflicto', `409 · ${det}`);
        await releer(ids, api).catch(() => null);
        return fin('La Agenda rechazó el aviso porque algún expediente cambió desde que se leyó (409). Se volvieron a leer: reintentá el aviso. No se reintenta solo.');
      }
      if (e.status === 404) {
        const texto = JSON.stringify(e.body ?? '');
        const faltan = ids.filter(id => texto.includes(id));
        await marcar(faltan, 'error', '404 · el expediente ya no existe en la Agenda', { eliminado: true });
        await marcar(ids.filter(id => !faltan.includes(id)), 'pendiente', `404 en otro expediente del mismo aviso · ${det}`);
        return fin('La Agenda ya no tiene alguno de los expedientes (404). Los demás quedan pendientes: reintentá el aviso.');
      }
      const rechazo = e.status === 400 || e.status === 401;
      await marcar(ids, rechazo ? 'error' : 'pendiente', `${e.status || 'red'} · ${det}`);
      return fin(rechazo ? `La Agenda rechazó el aviso (${e.status}): ${det}` : `La Agenda no respondió (${e.status || 'red'}): los procesos ya se liberaron en financiero; reintentá el aviso más tarde.`);
    }
  } catch (e) {
    return { ...AVISO_AGENDA_VACIO, detalle: e instanceof Error ? e.message : String(e) };
  }
}

// ── Detalle de factura ──────────────────────────────────────────────────────

/** 040: «Generado por: Cibus» para un grupo de expedientes (los intermediarios de sus empresas). Dato interno: nunca va al PDF ni al link. */
export async function generadoPorDe(exps: readonly Pick<ExpedienteLocal, 'empresaIdExterno'>[]): Promise<string> {
  const via = await intermediarioPorEmpresa(exps.map(e => e.empresaIdExterno)).catch(() => new Map<string, string>());
  return textoGeneradoPor([...new Set(exps.map(e => via.get(e.empresaIdExterno)).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'es')));
}

interface DetRow { id: string; no_factura: string; id_externo: string; tipo_prueba: string | null; categoria: string | null; territorio: string | null; monto: number | string; centro_costo_id: string | null; persona: string | null; componente_id?: string | null; resultado?: string | null; /** 044 */ liberado_en?: string | null; liberado_por?: string | null; componente_id_liberado?: string | null }

export interface ProcesosDeFactura { detalle: DetalleFacturaExpediente[]; expedientes: ExpedienteLocal[]; subtotal: number; writeback: { confirmados: number; pendientes: number; conflictos: number; errores: number; omitidos: number; /** 024: expedientes con otra prueba por cobrar */ parciales: number }; /** 019: el detalle de facturación (pre-liquidación) del que salió, para "Imprimir detalle". */ detalleFacturacion: { id: string; correlativo: string; aprobadoPor: string; aprobadaEn: string | null; /** 044 */ estado?: string } | null; /** 040: observación INTERNA «Generado por: Cibus» (intermediarios de los expedientes). No sale al cliente. '' si no hay. */ generadoPor?: string
  /** 044: la factura se anuló / refacturó y sus procesos se liberaron (volvieron a Por facturar): cuándo, quién y cómo quedó el aviso a la Agenda. null = no se ha liberado. */
  liberacion?: { en: string; por: string; agenda: AvisoAgendaLiberacion } | null;
  /** 044: lo que todavía está ligado a esta factura (lo que se liberaría al anularla o refacturarla). */
  ligado?: { procesos: number; pruebas: number; detalles: number };
}

/** Qué procesos de la Agenda cubre una factura de financiero (vacío si no viene de la Agenda o falta la 016). */
export async function procesosDeFactura(noFactura: string): Promise<ProcesosDeFactura | null> {
  const nf = (noFactura ?? '').trim(); if (!nf) return null;
  try {
    // Primero el detalle: si la 016 no está en esta base (o la factura no viene de la Agenda) se corta acá, sin ruido en el log.
    const rows = await fetchAll<DetRow>('factura_detalle_expediente', { eq: { no_factura: nf }, order: { column: 'created_at', ascending: true } });
    if (!rows.length) return null;
    const exps = await listarExpedientesLocal({ idsExternos: [...new Set(rows.map(r => r.id_externo))] });
    const centros = await fetchAll<{ id: string; nombre: string | null }>('centros_costo', { select: 'id, nombre' });
    const nombreCC = new Map(centros.map(c => [c.id, (c.nombre ?? '').trim()]));
    const detalle = rows.map(r => ({ id: r.id, noFactura: r.no_factura, idExterno: r.id_externo, tipoPrueba: r.tipo_prueba ?? '', categoria: r.categoria ?? '', territorio: r.territorio ?? '', monto: Number(r.monto), centroCostoId: r.centro_costo_id, centroNombre: (r.centro_costo_id && nombreCC.get(r.centro_costo_id)) || '', persona: r.persona ?? '', componenteId: r.componente_id ?? r.componente_id_liberado ?? null, resultado: r.resultado ?? '' }));
    const wb = { confirmados: 0, pendientes: 0, conflictos: 0, errores: 0, omitidos: 0, parciales: 0 };
    for (const e of exps) { if (e.writebackEstado === 'confirmado') wb.confirmados++; else if (e.writebackEstado === 'conflicto') wb.conflictos++; else if (e.writebackEstado === 'error') wb.errores++; else if (e.writebackEstado === 'omitido') wb.omitidos++; else if (e.writebackEstado === 'parcial') wb.parciales++; else wb.pendientes++; }
    let detalleFacturacion: ProcesosDeFactura['detalleFacturacion'] = null;
    try { const { data } = await supabase()!.from('detalle_facturacion').select('id, correlativo, aprobado_por, aprobada_en, estado').eq('no_factura', nf).order('created_at', { ascending: false }).limit(1).maybeSingle(); const d = data as { id: string; correlativo: string; aprobado_por: string | null; aprobada_en: string | null; estado: string } | null; if (d) detalleFacturacion = { id: d.id, correlativo: d.correlativo, aprobadoPor: d.aprobado_por ?? '', aprobadaEn: d.aprobada_en, estado: d.estado }; } catch { /* sin la 019 */ }
    // 044: liberada (renglones históricos) y lo que sigue ligado
    const liberado = rows.find(r => r.liberado_en);
    const deEsta = exps.filter(e => e.liberadoDe === nf);
    const liberacion = liberado ? { en: String(liberado.liberado_en), por: liberado.liberado_por ?? '', agenda: { ...contarLiberacion(deEsta.map(e => e.liberacionEstado)), detalle: deEsta.find(e => e.liberacionEstado && e.liberacionEstado !== 'confirmado' && e.liberacionEstado !== 'no_requiere')?.liberacionDetalle ?? '' } } : null;
    const ligadas = exps.flatMap(e => e.pruebas.filter(p => p.noFactura === nf));
    const ligado = { procesos: new Set(ligadas.map(p => p.expedienteId)).size, pruebas: ligadas.length, detalles: new Set(ligadas.map(p => p.detalleId).filter(Boolean)).size || (ligadas.length && detalleFacturacion ? 1 : 0) };
    const generadoPor = await generadoPorDe(exps);
    return { detalle, expedientes: exps, subtotal: Math.round(detalle.reduce((s, d) => s + d.monto, 0) * 100) / 100, writeback: wb, detalleFacturacion, generadoPor, liberacion, ligado };
  } catch { return null; }
}

// ── Webhook ─────────────────────────────────────────────────────────────────

/**
 * Registra el id del aviso; false si ya se había recibido (ignorar el repetido).
 * 025: guarda también qué expediente (`id_externo`) y qué cambió (`cambios` normalizado), si vienen.
 */
export async function registrarEventoWebhook(id: string, tipo: string, ocurrido: string | null, extra: { idExterno?: string | null; cambios?: CambioAviso[] | null } = {}): Promise<boolean> {
  const sb = supabase(); if (!sb) return false;
  const base = { id, fuente: FUENTE, tipo: tipo || null, ocurrido: ocurrido && !Number.isNaN(Date.parse(ocurrido)) ? ocurrido : null };
  let { error } = await sb.from('facturacion_webhook_evento').insert({ ...base, id_externo: extra.idExterno ?? null, cambios: extra.cambios ?? null });
  if (error && error.code !== '23505' && /id_externo|cambios/.test(error.message)) ({ error } = await sb.from('facturacion_webhook_evento').insert(base));   // sin la 025
  if (!error) return true;
  if (error.code === '23505') return false;
  throw new Error(`facturacion_webhook_evento: ${error.message}`);
}

// ── 025 · Producción por mes de terminación ─────────────────────────────────

/**
 * Reporte por mes de `fecha_resultado` (RPC facturacion_produccion_mensual): terminado / facturado /
 * cobrado / backlog / fuera de la cola / no se cobra, con cortes por línea y por cliente, y la
 * completitud del dato (sin fecha, por fuente). `desde` / `hasta` = 'YYYY-MM-DD'. null si falta la 025.
 */
export async function produccionMensual(rango: { desde: string; hasta: string }): Promise<ProduccionMensual | null> {
  const sb = supabase(); if (!sb) return null;
  const { data, error } = await sb.rpc('facturacion_produccion_mensual', { p_desde: rango.desde, p_hasta: rango.hasta, p_fuente: FUENTE });
  if (error) { if (rpcNoExiste(error)) return null; throw new Error(`facturacion_produccion_mensual: ${error.message}`); }
  return parseProduccion(data);
}

export const etiquetaEstadoCobro = (s: string | null | undefined): string => (s ? normalizarTexto(s) : 'Sin estado');
