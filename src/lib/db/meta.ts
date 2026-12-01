/**
 * META Y ESCENARIOS (038) · capa de datos del servidor.
 *
 * LECTURA: `cargarCrudoMeta` lee, en solo lectura, las pruebas de la Agenda con su expediente, las facturas, los
 * detalles, el tarifario y la cola de Por facturar (la RPC facturacion_agenda_resumen: el mismo número que la pantalla
 * Por facturar), y arma las filas crudas que mide `prepararDatos` (src/lib/meta/datos.ts). No hay SQL nuevo de cálculo:
 * por eso la página funciona en una base sin la 038 (simula con ?meta=) y solo guardar la meta o el plan la necesita.
 *
 * ESCRITURA: meta_mensual (una fila por mes) y el plan del mes (meta_plan_guardar, transaccional). Las acciones del
 * servidor validan `gestionar_meta` antes de llamar acá; las tablas y la RPC son solo service_role.
 */
import 'server-only';
import { supabase } from '@/lib/supabase/client';
import { nitComparable } from '@/lib/clientes/nit';
import { obtenerFechaHoyGuatemala } from '@/lib/utils/fechas';
import { esLineaInactiva } from '@/lib/facturacion-agenda/estado-factura';
import { diaGuatemala } from '@/lib/facturacion-agenda/fecha-resultado';
import { antesDelArranque, cobroPendiente } from '@/lib/facturacion-agenda/mapeo';
import { lineaNegocio } from '@/lib/facturacion-agenda/produccion';
import { servicioPorEstado } from '@/lib/facturacion-agenda/situacion';
import { antiguedadDe, ultimoCambioPrecio } from '@/lib/tarifario/antiguedad';
import { umbralEstancada } from '@/lib/db/tarifario';
import { mesDe, primerDia, ultimoDia } from '@/lib/meta/calendario';
import { DETALLE_VIVO, prepararDatos, r2, type CrudoMeta, type DatosMeta, type PruebaCruda } from '@/lib/meta/datos';
import { validarPlan, type AccionPlan, type EscenarioId, type Niveles, type Nivel3, type PalancaId, type PlanMes, type TipoDinero } from '@/lib/meta/escenarios';

type Sb = NonNullable<ReturnType<typeof supabase>>;
type Fila = Record<string, unknown>;
const FUENTE = 'agenda';
const PAGINA = 1000;
const tablaNoExiste = (e: { code?: string; message: string }): boolean => e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || /does not exist|could not find the (table|function)|schema cache/i.test(e.message);
const txt = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const num = (v: unknown): number => (v === null || v === undefined || v === '' ? 0 : Number(v));

/** Todas las filas de una consulta: cuenta primero y trae las páginas en paralelo (orden estable por id). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function todas(sb: Sb, tabla: string, columnas: string, filtrar: (q: any) => any = q => q): Promise<Fila[]> {
  const { count, error } = await filtrar(sb.from(tabla).select(columnas, { count: 'exact', head: true }));
  if (error) throw Object.assign(new Error(`${tabla}: ${error.message}`), { code: error.code });
  const paginas = Math.max(Math.ceil((count ?? 0) / PAGINA), 1);
  const partes = await Promise.all(Array.from({ length: paginas }, async (_, p) => {
    const { data, error: e } = await filtrar(sb.from(tabla).select(columnas)).order('id', { ascending: true }).range(p * PAGINA, p * PAGINA + PAGINA - 1);
    if (e) throw Object.assign(new Error(`${tabla}: ${e.message}`), { code: e.code });
    return (data ?? []) as Fila[];
  }));
  return partes.flat();
}
/** Igual que `todas`, pero una tabla que todavía no existe en esta base cuenta como vacía. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function todasSiExiste(sb: Sb, tabla: string, columnas: string, filtrar?: (q: any) => any): Promise<Fila[]> {
  try { return await todas(sb, tabla, columnas, filtrar); } catch (e) { if (tablaNoExiste(e as { code?: string; message: string })) return []; throw e; }
}

const EXPEDIENTE = 'facturacion_expediente!inner(nit_resuelto, empresa_id_externo, empresa_nombre_externo, estado_tarifa, terminado, cancelado, eliminado, fecha_ingreso, status_cobro_externo, estatus_pago_externo)';
const COMPONENTE = `id, expediente_id, servicio, situacion, categoria, monto_calculado, monto_ajustado, estado_tarifa, tarifario_id, detalle_id, factura_id, no_factura, fecha_resultado, ${EXPEDIENTE}`;
const EXCLUIDOS = ['excluido_psicometrica', 'excluido_no_factura'];

/** Lee todo lo que mide la pantalla. `hoy` se puede fijar (validador, mediciones); por defecto, hoy en Guatemala. */
export async function cargarCrudoMeta(hoy: string = obtenerFechaHoyGuatemala()): Promise<CrudoMeta | null> {
  const sb = supabase();
  if (!sb) return null;
  const [expedientes, comps, facturas, clientes, centros, detalles, tarifas, cambios, mapeos, consumos, lineasAgenda, resumen] = await Promise.all([
    todas(sb, 'facturacion_expediente', 'id, fecha_ingreso', q => q.eq('fuente', FUENTE).eq('eliminado', false)),
    todas(sb, 'facturacion_componente', COMPONENTE, q => q.eq('fuente', FUENTE).eq('facturacion_expediente.eliminado', false)),
    todas(sb, 'facturas_clientes', 'id, no_factura, cliente_id, fecha_emision, subtotal, iva, total, centro_costo_id, estado'),
    todas(sb, 'clientes', 'id, airtable_id, nombre_empresa, nit, activo'),
    todas(sb, 'centros_costo', 'id, nombre'),
    todasSiExiste(sb, 'detalle_facturacion', 'id, nit, correlativo, estado, subtotal', q => q.eq('fuente', FUENTE)),
    todasSiExiste(sb, 'tarifario', 'id, nit, razon_social, tipo_prueba, categoria, territorio, monto, anio, updated_at', q => q.eq('activo', true)),
    todasSiExiste(sb, 'tarifario_historial', 'id, tarifario_id, created_at', q => q.eq('accion', 'cambio_precio')),
    todasSiExiste(sb, 'cliente_externo', 'id, empresa_id_externo, facturar_desde', q => q.eq('fuente', FUENTE).not('facturar_desde', 'is', null)),
    todasSiExiste(sb, 'paquete_consumo', 'id, componente_id', q => q.is('revertido_en', null)),
    todasSiExiste(sb, 'factura_detalle_expediente', 'id, no_factura'),
    sb.rpc('facturacion_agenda_resumen', { p_fuente: FUENTE }),
  ]);
  if (resumen.error) throw new Error(`facturacion_agenda_resumen: ${resumen.error.message}`);

  // Clientes: por id y por NIT (el nombre de la app manda sobre el de la Agenda).
  const clientePorId = new Map(clientes.map(c => [txt(c.id), { nombre: txt(c.nombre_empresa).trim(), nit: nitComparable(txt(c.nit)), idApp: txt(c.airtable_id) || txt(c.id) }]));
  const clientePorNit = new Map<string, { id: string; nombre: string }>();
  for (const c of clientes) { const k = nitComparable(txt(c.nit)); if (k && (c.activo !== false || !clientePorNit.has(k))) clientePorNit.set(k, { id: txt(c.id), nombre: txt(c.nombre_empresa).trim() }); }

  // Facturas vivas (sin anuladas ni refacturadas), una fila por línea / centro de costo.
  const noFacturaAgenda = new Set<string>();
  for (const c of comps) { const nf = txt(c.no_factura).trim(); if (nf) noFacturaAgenda.add(nf); }
  for (const l of lineasAgenda) { const nf = txt(l.no_factura).trim(); if (nf) noFacturaAgenda.add(nf); }
  const fechaFactura = new Map<string, string>();
  const fechaPorNumero = new Map<string, string>();
  const filasFactura: CrudoMeta['facturas'] = [];
  for (const f of facturas) {
    const fecha = txt(f.fecha_emision).slice(0, 10);
    if (!fecha || esLineaInactiva(f.estado)) continue;
    const nf = txt(f.no_factura).trim();
    fechaFactura.set(txt(f.id), fecha); if (nf && !fechaPorNumero.has(nf)) fechaPorNumero.set(nf, fecha);
    const cli = f.cliente_id ? clientePorId.get(txt(f.cliente_id)) : undefined;
    const subtotal = f.subtotal === null || f.subtotal === undefined ? num(f.total) - num(f.iva) : num(f.subtotal);
    filasFactura.push({
      id: nf || txt(f.id), clave: cli?.nit || (f.cliente_id ? `c:${txt(f.cliente_id)}` : ''), clienteId: cli?.idApp ?? null, cliente: cli?.nombre || 'Sin cliente',
      fecha, subtotal: r2(subtotal), centroId: f.centro_costo_id ? txt(f.centro_costo_id) : null, deAgenda: !!nf && noFacturaAgenda.has(nf),
    });
  }

  // Pruebas de la Agenda, con la misma regla de cola que facturacion_agenda_resumen (cobro pendiente, arranque, detalle vivo, paquete).
  const arranque = new Map(mapeos.map(m => [txt(m.empresa_id_externo), txt(m.facturar_desde).slice(0, 10)]));
  const cubiertas = new Set(consumos.map(x => txt(x.componente_id)));
  const estadoDetalle = new Map(detalles.map(d => [txt(d.id), txt(d.estado)]));
  const pruebas: PruebaCruda[] = comps.map(c => {
    const e = c.facturacion_expediente as Fila;
    const nit = nitComparable(txt(e.nit_resuelto)) || null;
    const servicio = txt(c.servicio), situacion = txt(c.situacion) as PruebaCruda['situacion'];
    const monto = c.monto_ajustado !== null && c.monto_ajustado !== undefined ? num(c.monto_ajustado) : num(c.monto_calculado);
    const excluida = EXCLUIDOS.includes(txt(e.estado_tarifa));
    const idFactura = c.factura_id ? txt(c.factura_id) : null;
    const facturaFecha = idFactura ? (fechaFactura.get(idFactura) ?? fechaPorNumero.get(txt(c.no_factura).trim()) ?? null) : null;
    const detalleLibre = !c.detalle_id || estadoDetalle.get(txt(c.detalle_id)) === 'anulada';
    const corte = arranque.get(txt(e.empresa_id_externo));
    const enCola = situacion === 'cobra' && !idFactura && !excluida && !cubiertas.has(txt(c.id)) && detalleLibre
      && cobroPendiente(e.status_cobro_externo as string | null, e.estatus_pago_externo as string | null)
      && !(corte && antesDelArranque(e.fecha_ingreso as string | null, corte))
      && (servicioPorEstado(servicio) || (!!e.terminado && !e.cancelado));
    return {
      id: txt(c.id), expedienteId: txt(c.expediente_id), nit, cliente: (nit && clientePorNit.get(nit)?.nombre) || txt(e.empresa_nombre_externo).trim() || txt(e.empresa_id_externo) || '—',
      servicio, categoria: c.categoria ? txt(c.categoria) : null, linea: lineaNegocio(servicio), situacion,
      conPrecio: txt(c.estado_tarifa) === 'resuelta' && monto > 0, sinTarifa: txt(c.estado_tarifa) === 'sin_tarifa', monto: r2(monto), tarifarioId: c.tarifario_id ? txt(c.tarifario_id) : null,
      ingreso: e.fecha_ingreso ? txt(e.fecha_ingreso).slice(0, 10) : null, resultado: c.fecha_resultado ? diaGuatemala(txt(c.fecha_resultado)) || null : null,
      facturaFecha, enCola, excluida, cancelado: !!e.cancelado,
    };
  });

  const grupos = ((resumen.data as { grupos?: Fila[] } | null)?.grupos ?? []);
  const nombreDe = (nit: string, externo: unknown): string => clientePorNit.get(nit)?.nombre || txt(externo).trim() || `NIT ${nit}`;
  const ultimo = ultimoCambioPrecio(cambios.map(h => ({ tarifarioId: txt(h.tarifario_id), accion: 'cambio_precio' as const, createdAt: txt(h.created_at) })));
  const umbral = umbralEstancada(), ahora = new Date(`${hoy}T12:00:00Z`);

  return {
    hoy, pruebas, facturas: filasFactura, expedientes: expedientes.map(e => ({ id: txt(e.id), ingreso: e.fecha_ingreso ? txt(e.fecha_ingreso).slice(0, 10) : null })),
    cola: grupos.map(g => { const nit = nitComparable(txt(g.nit_resuelto)); return { nit, cliente: nombreDe(nit, g.empresa_nombre_externo), listos: num(g.listos), totalSinIva: num(g.total_sin_iva), sinTarifa: num(g.sin_tarifa) }; }),
    detalles: detalles.map(d => { const nit = nitComparable(txt(d.nit)); return { id: txt(d.id), correlativo: txt(d.correlativo), nit, cliente: nombreDe(nit, ''), estado: txt(d.estado), subtotal: num(d.subtotal) }; }),
    tarifas: tarifas.map(t => {
      const nit = nitComparable(txt(t.nit)), monto = num(t.monto);
      const a = antiguedadDe({ monto, anio: txt(t.anio), updatedAt: t.updated_at ? txt(t.updated_at) : null }, ultimo.get(txt(t.id)), umbral, ahora);
      return { id: txt(t.id), nit, cliente: clientePorNit.get(nit)?.nombre || txt(t.razon_social).trim() || `NIT ${nit}`, servicio: txt(t.tipo_prueba), categoria: t.categoria ? txt(t.categoria) : null, territorio: t.territorio ? txt(t.territorio) : null, monto, estancada: a.estancada, mesesSinSubir: a.meses };
    }),
    centros: centros.map(c => ({ id: txt(c.id), nombre: txt(c.nombre) })),
  };
}

// ── Meta y plan guardados ──────────────────────────────────────────────────────────────────────
export interface MetaGuardada { mes: string; monto: number; notas: string; creadoPor: string; actualizado: string }
export interface EstadoMeta {
  /** false = falta aplicar la 038 en esta base: se puede simular, no guardar. */
  migracion: boolean;
  meta: MetaGuardada | null;
  plan: PlanMes | null;
}

export async function getEstadoMeta(mes: string): Promise<EstadoMeta> {
  const sb = supabase();
  if (!sb) return { migracion: false, meta: null, plan: null };
  const dia = primerDia(mes);
  const { data: m, error } = await sb.from('meta_mensual').select('mes, monto_sin_iva, notas, creado_por, updated_at').eq('mes', dia).maybeSingle();
  if (error) { if (tablaNoExiste(error)) return { migracion: false, meta: null, plan: null }; throw new Error(`meta_mensual: ${error.message}`); }
  const { data: p, error: e2 } = await sb.from('meta_plan').select('id, mes, escenario, nombre, meta_sin_iva, resumen, niveles, creado_por, updated_at, meta_plan_accion(id, orden, palanca, nombre, tipo, monto_objetivo, confianza, responsable, fecha_limite, clientes, detalle, hecha)').eq('mes', dia).maybeSingle();
  if (e2) { if (tablaNoExiste(e2)) return { migracion: false, meta: null, plan: null }; throw new Error(`meta_plan: ${e2.message}`); }
  const meta: MetaGuardada | null = m ? { mes, monto: num(m.monto_sin_iva), notas: txt(m.notas), creadoPor: txt(m.creado_por), actualizado: txt(m.updated_at) } : null;
  const acciones = ((p?.meta_plan_accion ?? []) as Fila[]).slice().sort((a, b) => num(a.orden) - num(b.orden)).map((a): AccionPlan => ({
    id: txt(a.id), palanca: txt(a.palanca) as PalancaId, nombre: txt(a.nombre), tipo: txt(a.tipo) as TipoDinero, montoObjetivo: num(a.monto_objetivo), confianza: txt(a.confianza) as Nivel3,
    responsable: txt(a.responsable), fechaLimite: a.fecha_limite ? txt(a.fecha_limite).slice(0, 10) : null, clientes: Array.isArray(a.clientes) ? (a.clientes as unknown[]).map(txt) : [], detalle: txt(a.detalle), hecha: !!a.hecha,
  }));
  const plan: PlanMes | null = p ? { id: txt(p.id), mes, escenario: txt(p.escenario) as EscenarioId, nombre: txt(p.nombre), metaSinIva: num(p.meta_sin_iva), resumen: txt(p.resumen), niveles: (p.niveles ?? {}) as Niveles, acciones, creadoPor: txt(p.creado_por), actualizado: txt(p.updated_at) } : null;
  return { migracion: true, meta, plan };
}

export interface PaginaMeta { datos: DatosMeta | null; estado: EstadoMeta }
/** Todo lo de la página: las medidas del mes y la meta / plan guardados. */
export async function getPaginaMeta(mes: string, hoy?: string): Promise<PaginaMeta> {
  const [crudo, estado] = await Promise.all([cargarCrudoMeta(hoy), getEstadoMeta(mes)]);
  return { datos: crudo ? prepararDatos(crudo, mes) : null, estado };
}

export type ResultadoMeta = { ok: true; mensaje: string } | { ok: false; error: string };
const FALTA_038 = 'Falta aplicar la migración 038_meta_escenarios en esta base: se puede simular, pero no guardar.';

export async function guardarMeta(input: { mes: string; monto: number; notas?: string }, actor: string): Promise<ResultadoMeta> {
  const sb = supabase();
  if (!sb) return { ok: false, error: 'Base de datos no configurada.' };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.mes)) return { ok: false, error: 'Mes inválido.' };
  if (!Number.isFinite(input.monto) || input.monto <= 0) return { ok: false, error: 'La meta tiene que ser mayor que cero.' };
  if (input.monto > 1_000_000_000) return { ok: false, error: 'La meta es demasiado grande.' };
  const { error } = await sb.from('meta_mensual').upsert({ mes: primerDia(input.mes), monto_sin_iva: r2(input.monto), notas: (input.notas ?? '').trim() || null, creado_por: actor, updated_at: new Date().toISOString() }, { onConflict: 'mes' });
  if (error) return { ok: false, error: tablaNoExiste(error) ? FALTA_038 : `No se pudo guardar la meta: ${error.message}` };
  return { ok: true, mensaje: 'Meta guardada.' };
}

export async function guardarPlan(plan: PlanMes, actor: string): Promise<ResultadoMeta> {
  const sb = supabase();
  if (!sb) return { ok: false, error: 'Base de datos no configurada.' };
  const invalido = validarPlan(plan);
  if (invalido) return { ok: false, error: invalido };
  const { error } = await sb.rpc('meta_plan_guardar', {
    p_actor: actor, p_mes: primerDia(plan.mes),
    p_plan: { escenario: plan.escenario, nombre: plan.nombre, meta_sin_iva: r2(plan.metaSinIva), resumen: plan.resumen, niveles: plan.niveles },
    p_acciones: plan.acciones.map(a => ({ palanca: a.palanca, nombre: a.nombre, tipo: a.tipo, monto_objetivo: r2(a.montoObjetivo), confianza: a.confianza, responsable: a.responsable.trim(), fecha_limite: a.fechaLimite, clientes: a.clientes, detalle: a.detalle })),
  });
  if (error) return { ok: false, error: tablaNoExiste(error) ? FALTA_038 : `No se pudo guardar el plan: ${error.message}` };
  return { ok: true, mensaje: 'Plan del mes guardado.' };
}

export async function marcarAccion(id: string, hecha: boolean): Promise<ResultadoMeta> {
  const sb = supabase();
  if (!sb) return { ok: false, error: 'Base de datos no configurada.' };
  const { error } = await sb.from('meta_plan_accion').update({ hecha, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return { ok: false, error: tablaNoExiste(error) ? FALTA_038 : `No se pudo actualizar la acción: ${error.message}` };
  return { ok: true, mensaje: hecha ? 'Acción marcada como hecha.' : 'Acción reabierta.' };
}

// ── Tarjeta del Dashboard ──────────────────────────────────────────────────────────────────────
export interface TarjetaMeta { mes: string; meta: number; facturado: number; avance: number; faltan: number }
/** «Meta del mes: 62 % · faltan Q133k». null si no hay meta guardada para el mes (o falta la 038). Dos lecturas livianas. */
export async function getTarjetaMeta(hoy: string = obtenerFechaHoyGuatemala()): Promise<TarjetaMeta | null> {
  const sb = supabase();
  if (!sb) return null;
  const mes = mesDe(hoy);
  try {
    const { data: m, error } = await sb.from('meta_mensual').select('monto_sin_iva').eq('mes', primerDia(mes)).maybeSingle();
    if (error || !m) return null;
    const filas = await todas(sb, 'facturas_clientes', 'id, subtotal, iva, total, estado, fecha_emision', q => q.gte('fecha_emision', primerDia(mes)).lte('fecha_emision', ultimoDia(mes)));
    const facturado = r2(filas.filter(f => !esLineaInactiva(f.estado)).reduce((s, f) => s + (f.subtotal === null || f.subtotal === undefined ? num(f.total) - num(f.iva) : num(f.subtotal)), 0));
    const meta = num(m.monto_sin_iva);
    return { mes, meta, facturado, avance: meta > 0 ? facturado / meta : 0, faltan: r2(Math.max(meta - facturado, 0)) };
  } catch { return null; }
}

export { DETALLE_VIVO };
