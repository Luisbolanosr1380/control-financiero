/**
 * Tools que la AI puede invocar por function calling. Cada tool wrappea las
 * funciones existentes en @/lib/db. La regla de oro: NO recalculamos nada
 * acá — solo proyectamos / filtramos lo que ya devuelve el backend.
 *
 * Las tools que dependen de un período aceptan un parámetro `periodo`
 * (hoy | ayer | semana_actual | semana_pasada | ultimos_7_dias |
 * ultimos_30_dias | mes_actual | mes_anterior | ultimos_3_meses |
 * ultimos_6_meses | ytd | rango) e incluyen un bloque "metadata" en su respuesta con fecha_desde,
 * fecha_hasta, estado_periodo, días transcurridos, etc. — para que el
 * modelo NUNCA confunda YTD con "este mes" ni compare un mes en curso
 * contra otro cerrado sin advertirlo.
 */
import { tool } from 'ai';
import { z } from 'zod';
import { getFacturas, getHistorialEdicionesFactura, getFacturasLiviano, getFacturasReporte, computeTopClientesDelMes } from '@/lib/db/facturas';
import { etiquetaMes } from '@/lib/utils/mes-activo';
import {
  computeTopClientesRango,
  resolverClienteAmbiguo,
  resumenFacturadoCliente,
  resolverLineasNegocio,
} from '@/lib/facturacion/top-clientes';
import {
  filtrarReporte,
  totalesReporte,
  reportePorCliente,
  reportePorCentroCosto,
  reportePorMes,
} from '@/lib/facturacion/reporte';
import { getCentrosCosto } from '@/lib/db/centros';
import { generarEstadoResultados } from '@/lib/contabilidad/estado-resultados';
import { generarBalanceGeneral } from '@/lib/contabilidad/balance-general';
import { calcularDepreciacionMes } from '@/lib/contabilidad/depreciacion';
import { GENERAR_ASIENTO_DEPRECIACION } from '@/lib/contabilidad/depreciacion-config';
import {
  getNotasCredito,
  getNotasCreditoPendientesAprobacion,
  getKPIsNotasCredito,
} from '@/lib/db/notas-credito';
import { getArticulos } from '@/lib/db/ayuda';
import { getFacturasIn, getKPIsFacturasIn } from '@/lib/db/facturas-in';
import {
  getGastosDelMes,
  getCxpPendientes,
  getCxpVencidas,
  getGastosPorProveedor,
  getGastosPorCC,
} from '@/lib/db/gastos';
import { getEtiquetas, getEtiquetasPorDocumento, getUsoEtiquetas, getDetalleGastos } from '@/lib/db/etiquetas';
import { buscarProveedorPorNit } from '@/lib/gastos/services/buscar-o-crear-proveedor';
import { getClientes } from '@/lib/db/clientes';
import { getCobrosCompletos } from '@/lib/db/cobros';
import { getTopDeudores } from '@/lib/db/kpis';
import { EMPRESA_EMPLEADORA_DEFAULT } from '@/lib/empleados/empresa';
import { getFacturasPendientesCobro, AGING_LABEL, type FacturaPendiente } from '@/lib/db/facturas-pendientes';
import { getGestionesCobro, getResumenGestiones } from '@/lib/db/gestiones-cobro';
import { getAnalisisClientes } from '@/lib/db/clientes-analisis';
import { getAnaliticaIngresos, getFacturadoPorRango, type FiltroNaturaleza } from '@/lib/db/analitica';
import { getProyeccionMesActual } from '@/lib/db/proyecciones';
import { getKPIsDeudas, getDeudas, getAcreedores, clasificarPasivo } from '@/lib/db/deudas';
import { getPagosPorDeuda, getPagosPorAcreedor, getPagosRecientes } from '@/lib/db/pagos-deudas';
import { getRetencionesAgregadas } from '@/lib/db/retenciones';
import {
  getEmpleados,
  getEmpleadoPorId,
  getKPIsPlanilla,
  getPlanillaPorCentroCosto,
  getResumenSalariosPendientesConsolidado,
} from '@/lib/db/empleados';
import { getPeriodos, getPeriodoPorId, getLineasPlanilla, getPagosPendientes, getKPIsPagosPendientes, getBoletasDelEmpleado } from '@/lib/db/planillas';
import { construirFlujo } from '@/lib/flujo/construir-flujo';
import { getObligacionesRecurrentes } from '@/lib/flujo/obligaciones';
import { resolverPeriodo, enRango, PERIODOS_NOMBRES, type PeriodoNombre, type PeriodoMetadata } from '@/lib/db/periodos';
import { CONTRAS, claveVentana, diferencia, promedio, referenciaDe, semanasRecientes, textoVentana, ventanaMedida } from '@/lib/ai/comparar-periodos';
import { METRICAS, DEFINICION_METRICA, cargarMetrica } from '@/lib/resumen/metricas-periodo';
import { cargarResumenHoy } from '@/lib/resumen/hoy';
import { toolsOperacion } from '@/lib/ai/tools-operacion';
import type { Invoice, InvoiceStatus } from '@/lib/types';
import { obtenerFechaHoyGuatemala } from '@/lib/utils/fechas';
import { type VentanasCalendario } from '@/lib/ai/contexto-calendario';
import { cargarCalendario } from '@/lib/resumen/mes-en-curso';
import { getPresupuesto, getPresupuestoAprobado, getReal, listarPresupuestos, presupuestoDisponible } from '@/lib/db/presupuesto';
import { agregadosJunta, comparativo, mesDeCorte, MESES_CORTOS, mesesHasta, realVista, sumarCeldas, TODOS, TODOS_LOS_MESES } from '@/lib/presupuesto/modelo';

const ESTADOS = ['vencido', 'por_cobrar', 'cobrado', 'anulado', 'pendiente', 'emitida', 'contabilizado'] as const;

const PERIODOS = PERIODOS_NOMBRES;
const periodoDesc =
  'Período a consultar, en días de Guatemala. hoy = el día de hoy (sigue en curso). ayer = el día anterior. ' +
  'semana_actual = del lunes a hoy (la semana va de lunes a domingo). semana_pasada = lunes a domingo de la semana anterior. ' +
  'ultimos_7_dias / ultimos_30_dias = hoy y los 6 / 29 días anteriores. ' +
  'mes_actual = mes en curso (no cerrado). mes_anterior = último mes completo. ' +
  'ultimos_3_meses / ultimos_6_meses = N meses cerrados (excluye el mes en curso). ytd = año a la fecha. ' +
  'rango = pasar desde y hasta. Para "hoy" usar hoy; "esta semana" semana_actual; "la semana pasada" o "la última semana" semana_pasada; ' +
  '"este mes" mes_actual; "el mes pasado" mes_anterior; "cómo viene el año" ytd. ' +
  'La respuesta trae metadata.rango_texto con el rango exacto en palabras: decíselo al usuario.';

function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}
async function resolverClienteId(nombre: string): Promise<{ id: string | null; nombreEncontrado: string | null; candidatos: Array<{ id: string; name: string }> }> {
  const clientes = await getClientes();
  const q = normalizar(nombre);
  const exactos = clientes.filter(c => normalizar(c.name) === q || normalizar(c.short ?? '') === q);
  if (exactos.length === 1) return { id: exactos[0].id, nombreEncontrado: exactos[0].name, candidatos: [] };
  const contains = clientes.filter(c => normalizar(c.name).includes(q) || normalizar(c.short ?? '').includes(q));
  if (contains.length === 1) return { id: contains[0].id, nombreEncontrado: contains[0].name, candidatos: [] };
  return { id: null, nombreEncontrado: null, candidatos: contains.slice(0, 6).map(c => ({ id: c.id, name: c.name })) };
}

function proyectarFactura(i: Invoice) {
  return {
    noFactura: i.noFactura,
    fecha: i.fechaEmision,
    vencimiento: i.fechaVencimiento,
    total: i.total,
    saldo: i.balance,
    estado: i.status,
    diasVencido: Math.max(0, i.dueAgo),
    numLineas: i.lineas.length,
  };
}

const periodoParams = z.object({
  periodo: z.enum(PERIODOS).default('ytd').describe(periodoDesc),
  desde: z.string().optional().describe('YYYY-MM-DD inclusive (solo si periodo="rango")'),
  hasta: z.string().optional().describe('YYYY-MM-DD inclusive (solo si periodo="rango")'),
});
type PeriodoInput = z.infer<typeof periodoParams>;
function meta(input: PeriodoInput): PeriodoMetadata {
  // Zona Guatemala: en Vercel (UTC) "hoy" se adelanta un día desde las 6 PM.
  const g = obtenerFechaHoyGuatemala().split('-').map(Number);
  return resolverPeriodo(input.periodo as PeriodoNombre, new Date(g[0], g[1] - 1, g[2], 12), { desde: input.desde, hasta: input.hasta });
}

const mesEnCurso = () => obtenerFechaHoyGuatemala().slice(0, 7);
/** El rango [desde, hasta] es (parte de) el mes en curso. */
const esRangoMesEnCurso = (desde: string, hasta: string) => desde.slice(0, 7) === mesEnCurso() && hasta.slice(0, 7) === mesEnCurso();

/** Top N del mes anterior completo (para comparar un ranking del mes que recién arranca). */
async function topMesAnterior(v: VentanasCalendario, limite: number, orden: 'desc' | 'asc' = 'desc') {
  const [livianas, clientes] = await Promise.all([
    getFacturasLiviano({ desde: v.mesAnterior.desde, hasta: v.mesAnterior.hasta }),
    getClientes(),
  ]);
  const r = computeTopClientesRango(livianas, clientes, limite, undefined, orden);
  return {
    mes: v.mesAnterior.etiqueta,
    total_Q: Math.round(r.totalFacturadoRango),
    top: r.items.map(c => ({ cliente: c.nombre, monto_Q: Math.round(c.montoQ), num_facturas: c.numFacturas })),
  };
}

/** Última factura válida (sin anuladas/refacturadas) de un cliente, de toda su historia. */
async function ultimaFacturaCliente(custId: string) {
  const facturas = (await getFacturas({ custId })).filter(i => i.status !== 'anulado' && i.fechaEmision);
  const ult = facturas.reduce<Invoice | null>((m, i) => (!m || (i.fechaEmision ?? '') > (m.fechaEmision ?? '') ? i : m), null);
  return ult ? { noFactura: ult.noFactura, fecha: ult.fechaEmision, total_Q: Math.round(ult.total), estado: ult.status } : null;
}

// ===========================================================================
// TOOLS
// ===========================================================================

export const aiTools = {
  resumenHoy: tool({
    description:
      'RESUMEN DEL DÍA en UNA llamada: facturado hoy, cobrado hoy, por cobrar (total y vencido), por facturar de la Agenda ' +
      '(listo, en detalles sin factura, atrasado +30 días), trabajo en proceso estimado, pagos programados de hoy y de los próximos 7 días, y saldo de bancos. ' +
      'USAR para "¿cómo vamos hoy?", "¿cómo estamos?", "dame el resumen", "¿cuánto se facturó hoy?", "¿cuánto recuperamos / cobramos hoy?", ' +
      '"¿cuánto tengo pendiente de cobro hoy?", "¿cuánto tengo por facturar?", "¿qué hay que pagar hoy?", "¿cuánto hay en bancos?". ' +
      'Cada bloque dice si su monto lleva IVA o no (campos _con_iva_Q / sin_iva_Q y notas): repetilo al responder. ' +
      'Si un bloque viene con disponible=false, decí que ese dato no está disponible y el motivo; nunca lo estimes. ' +
      'Para comparar hoy o la semana contra otros periodos usar compararPeriodos.',
    parameters: z.object({}),
    execute: async () => cargarResumenHoy(),
  }),

  // Bloque 2 de «Auros al día»: Por facturar · Agenda, detalles, factoraje, paquetes, cobranza y meta (tools-operacion.ts).
  ...toolsOperacion,

  compararPeriodos: tool({
    description:
      'COMPARA una métrica entre un periodo y su referencia, y trae la serie de las últimas 8 semanas (lunes a domingo). ' +
      'metrica: facturado (facturas emitidas, con IVA) | cobrado (cobros recibidos) | gastos (gastos registrados, con IVA) | ' +
      'por_facturar (producción terminada de la Agenda en el periodo, sin IVA). ' +
      'contra: periodo_anterior (el periodo igual anterior, cortado a la misma altura si el periodo sigue en curso) | ' +
      'mismo_periodo_mes_pasado (días y semanas: 4 semanas antes, mismos días de la semana; meses: un mes antes) | ' +
      'promedio_ultimas_4_semanas (promedio de la misma ventana en las 4 semanas anteriores; solo periodos de hasta 7 días). ' +
      'Devuelve los dos valores, la diferencia en Q y en %, y serie_semanal. ' +
      'USAR para "¿cuánto facturamos la última semana y cómo se compara con las anteriores?" (periodo=semana_pasada, contra=promedio_ultimas_4_semanas), ' +
      '"¿cobramos más esta semana que la pasada?" (periodo=semana_actual, contra=periodo_anterior: periodo es SIEMPRE el más reciente; la semana pasada es la referencia y la trae la tool), ' +
      '"¿hoy fue un buen día?" (hoy, promedio_ultimas_4_semanas), ' +
      '"¿cómo va el mes contra el anterior?" (mes_actual, periodo_anterior). ' +
      'Al responder decí los dos rangos exactos (periodo.rango_texto y referencia.rango_texto) y si el monto lleva IVA (metrica.iva). ' +
      'Si periodo.en_curso es true, avisá que el periodo no terminó.',
    parameters: periodoParams.extend({
      metrica: z.enum(METRICAS).describe('Qué se compara.'),
      periodo: z.enum(PERIODOS).describe('El periodo que se quiere evaluar (el MÁS RECIENTE de los dos que se comparan). "Esta semana contra la pasada" → semana_actual; "la semana pasada contra las anteriores" → semana_pasada. ' + periodoDesc),
      contra: z.enum(CONTRAS).default('periodo_anterior').describe('Contra qué se compara.'),
    }),
    execute: async ({ metrica, periodo, desde, hasta, contra }) => {
      let m: PeriodoMetadata;
      try { m = meta({ periodo, desde, hasta }); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
      const v = ventanaMedida(m);
      const ref = referenciaDe(periodo as PeriodoNombre, v, contra);
      if (!ref.ok) return { ok: false, error: ref.error };
      const def = DEFINICION_METRICA[metrica];
      try {
        const sumar = await cargarMetrica(metrica);
        const semanas = semanasRecientes(obtenerFechaHoyGuatemala(), 8);
        const [actual, refs, serie] = await Promise.all([
          sumar(v.desde, v.hasta),
          Promise.all(ref.ventanas.map(w => sumar(w.desde, w.hasta))),
          Promise.all(semanas.map(w => sumar(w.desde, w.hasta))),
        ]);
        const referenciaQ = refs.length === 1 ? refs[0].valor_Q : promedio(refs.map(r => r.valor_Q));
        return {
          ok: true,
          metrica: { clave: metrica, nombre: def.nombre, iva: def.iva, unidad: def.unidad, que_es: def.que_es },
          periodo: {
            nombre: periodo, desde: v.desde, hasta: v.hasta, rango_texto: textoVentana(v), en_curso: m.estado_periodo === 'en_curso',
            valor_Q: actual.valor_Q, cantidad: actual.cantidad, ...(actual.extra ?? {}),
          },
          referencia: {
            contra, criterio: ref.criterio,
            ...(refs.length === 1
              ? { desde: ref.ventanas[0].desde, hasta: ref.ventanas[0].hasta, rango_texto: textoVentana(ref.ventanas[0]), valor_Q: referenciaQ, cantidad: refs[0].cantidad }
              : {
                  rango_texto: `promedio de 4 semanas: ${textoVentana({ desde: ref.ventanas[3].desde, hasta: ref.ventanas[0].hasta })}`,
                  valor_Q: referenciaQ,
                  ventanas: ref.ventanas.map((w, i) => ({ desde: w.desde, hasta: w.hasta, rango_texto: textoVentana(w), valor_Q: refs[i].valor_Q, cantidad: refs[i].cantidad })),
                }),
          },
          ...diferencia(actual.valor_Q, referenciaQ),
          serie_semanal: semanas.map((w, i) => ({ semana: claveVentana(w), desde: w.desde, hasta: w.hasta, rango_texto: textoVentana(w), en_curso: w.en_curso, valor_Q: serie[i].valor_Q, cantidad: serie[i].cantidad })),
          nota_serie: 'Semanas de lunes a domingo, de la más vieja a la actual. La última está en curso (va de lunes a hoy): no la compares como si estuviera completa.',
        };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e), metrica: { clave: metrica, nombre: def.nombre } };
      }
    },
  }),

  getMesEnCursoConReferencia: tool({
    description:
      'CONCIENCIA DE CALENDARIO: en UNA llamada, facturado y cobrado del mes en curso hasta hoy + el mes anterior completo + ' +
      'el mes anterior acumulado AL MISMO DÍA (ritmo comparable), con el día del mes y si el mes recién empieza. ' +
      'USAR siempre que pregunten por "este mes" (cómo voy, cuánto facturé/cobré, estoy ganando) y especialmente a inicio de mes ' +
      'o si otra tool devolvió ~0 para el mes en curso. Con `incluirTopClientes` trae además el top del mes anterior.',
    parameters: z.object({
      incluirTopClientes: z.boolean().default(false).describe('true para "¿quién facturó más/menos este mes?": agrega el ranking del mes anterior.'),
      orden: z.enum(['desc', 'asc']).default('desc').describe('desc = quién facturó más; asc = quién facturó menos.'),
    }),
    execute: async ({ incluirTopClientes, orden }) => {
      const { v, bloque } = await cargarCalendario();
      return incluirTopClientes ? { ...bloque, top_mes_anterior: await topMesAnterior(v, 5, orden) } : bloque;
    },
  }),

  getKPIs: tool({
    description:
      'KPIs del período: facturado y cobrado del rango, tasa de cobranza del período. ' +
      'También devuelve KPIs de STOCK (saldo por cobrar / vencido) que son SIEMPRE del momento actual (no dependen del período). ' +
      'Usar para "¿cómo viene este mes?" (periodo=mes_actual), "¿el año?" (periodo=ytd), "¿el mes pasado?" (periodo=mes_anterior). ' +
      'Si el usuario no aclara, asumí mes_actual para "este mes" y ytd para "el año".',
    parameters: periodoParams,
    execute: async (input) => {
      const m = meta(input);
      const [facturas, cobrosTodos] = await Promise.all([getFacturas(), getCobrosCompletos()]);
      // F-036: solo cobros ACTIVOS cuentan como ingreso.
      const cobros = cobrosTodos.filter(c => c.estadoCobro === 'Activo');
      const activas = facturas.filter(i => i.status !== 'anulado');
      const facturadasEnRango = activas.filter(i => enRango(i.fechaEmision, m.fecha_desde, m.fecha_hasta));
      const cobradosEnRango   = cobros.filter(c => enRango(c.fechaCobro, m.fecha_desde, m.fecha_hasta));

      const facturadoPeriodoQ = Math.round(facturadasEnRango.reduce((s, i) => s + i.total, 0));
      const cobradoPeriodoQ   = Math.round(cobradosEnRango.reduce((s, c) => s + c.monto, 0));
      const tasaCobranzaPeriodoPct = facturadoPeriodoQ > 0 ? Number(((cobradoPeriodoQ / facturadoPeriodoQ) * 100).toFixed(1)) : 0;

      // KPIs de STOCK (no dependen del período)
      const porCobrarLifetimeQ = Math.round(activas.filter(i => i.status === 'vencido' || i.status === 'por_cobrar').reduce((s, i) => s + i.balance, 0));
      const vencidoLifetimeQ   = Math.round(activas.filter(i => i.status === 'vencido').reduce((s, i) => s + i.balance, 0));

      const calendario = input.periodo === 'mes_actual' ? (await cargarCalendario()).bloque : undefined;
      return {
        metadata: m,
        ...(calendario ? { contexto_calendario: calendario } : {}),
        flujo_del_periodo: {
          facturadoQ: facturadoPeriodoQ,
          cobradoQ: cobradoPeriodoQ,
          tasaCobranzaPct: tasaCobranzaPeriodoPct,
          numFacturas: facturadasEnRango.length,
          numCobros: cobradosEnRango.length,
        },
        stock_actual: {
          porCobrarQ: porCobrarLifetimeQ,
          vencidoQ: vencidoLifetimeQ,
          numVencidas: activas.filter(i => i.status === 'vencido').length,
          numPorCobrar: activas.filter(i => i.status === 'por_cobrar').length,
        },
      };
    },
  }),

  getFacturadoPorPeriodo: tool({
    description:
      'Facturado del período desglosado por servicio (las líneas de negocio ACTIVAS de esta empresa + Otros). ' +
      'USAR cuando el usuario pregunte "cuánto facturé este mes/el mes pasado/el año" o quiera el split por servicio en un período. ' +
      'Más preciso que getKPIs cuando lo que importa es el facturado y su composición.',
    parameters: periodoParams,
    execute: async (input) => {
      const m = meta(input);
      const r = await getFacturadoPorRango(m.fecha_desde, m.fecha_hasta);
      const calendario = input.periodo === 'mes_actual' ? (await cargarCalendario()).bloque : undefined;
      return { metadata: m, ...(calendario ? { contexto_calendario: calendario } : {}), ...r };
    },
  }),

  getReporteFacturacion: tool({
    description:
      'F-REPORTE-FACTURACION: reporte de facturación EMITIDA (ventas) de un período, con desglose por cliente, ' +
      'por línea de negocio y por mes. Es el mismo motor de /reportes/facturacion. Universo = todas las facturas ' +
      'MENOS anuladas y refacturadas (se cuentan aparte en num_anuladas); cada factura cuenta por su TOTAL en su ' +
      'mes de emisión. NO es cobranza: para saldos pendientes/vencidos usar getFacturasPendientesCobro. ' +
      '\n\n`cliente` opcional (nombre, match parcial) filtra a un cliente — "¿cuánto le facturamos a X en el Q2?". ' +
      '`lineas` opcional filtra por líneas de negocio (las de esta empresa) — "¿cuánto facturó la línea X este año?". Combinables. ' +
      'USAR para informes de ventas: "cuánto facturamos en X período", rankings de clientes, mezcla de líneas, evolución mensual.',
    parameters: periodoParams.extend({
      cliente: z.string().optional()
        .describe('Nombre del cliente (match parcial). Si es ambiguo, la tool devuelve candidatos.'),
      lineas: z.array(z.string()).optional()
        .describe('Líneas de negocio de esta empresa (nombre completo o parcial, sin acentos).'),
    }),
    execute: async ({ periodo, desde, hasta, cliente, lineas }) => {
      const m = meta({ periodo, desde, hasta });

      let clienteIds: string[] = [];
      let clienteResuelto: { id: string; nombre: string } | null = null;
      if (cliente?.trim()) {
        const rc = await resolverClienteId(cliente);
        if (!rc.id) {
          return {
            ok: false,
            error: `Cliente "${cliente}" no encontrado o ambiguo.`,
            candidatos: rc.candidatos.map(c => c.name),
          };
        }
        clienteIds = [rc.id];
        clienteResuelto = { id: rc.id, nombre: rc.nombreEncontrado ?? cliente };
      }

      const centros = await getCentrosCosto();
      let centroCostoIds: string[] = [];
      let lineasNoResueltas: Array<{ input: string; candidatos: string[] }> = [];
      if (lineas && lineas.length > 0) {
        const rl = resolverLineasNegocio(lineas, centros);
        centroCostoIds = rl.centroCostoIds;
        lineasNoResueltas = rl.porInput
          .filter(p => !p.ok)
          .map(p => ({ input: p.input, candidatos: (p.candidatos ?? []).map(c => c.nombre) }));
        if (centroCostoIds.length === 0) {
          return {
            ok: false,
            error: `Ninguna línea de "${lineas.join(', ')}" se pudo resolver.`,
            lineas_disponibles: centros.filter(c => c.activo).map(c => c.nombre),
          };
        }
      }

      const [facturas, clientes] = await Promise.all([getFacturasReporte(), getClientes()]);
      const nombreCli = new Map(clientes.map(c => [c.id, c.name]));
      const nombreCC = new Map(centros.map(c => [c.id, c.nombre]));

      const { filtradas, numAnuladas } = filtrarReporte(facturas, {
        desde: m.fecha_desde, hasta: m.fecha_hasta, clienteIds, centroCostoIds,
      });
      const tot = totalesReporte(filtradas);

      return {
        ok: true,
        metadata: m,
        cliente: clienteResuelto,
        lineas_filtradas: centroCostoIds.map(id => nombreCC.get(id) ?? id),
        lineas_no_resueltas: lineasNoResueltas,
        total_facturado_Q: Math.round(tot.totalQ),
        subtotal_Q:        Math.round(tot.subtotalQ),
        iva_Q:             Math.round(tot.ivaQ),
        num_facturas:      tot.numFacturas,
        ticket_promedio_Q: Math.round(tot.ticketPromedioQ),
        num_anuladas:      numAnuladas,
        por_cliente: reportePorCliente(filtradas).slice(0, 10).map(g => ({
          cliente: nombreCli.get(g.key) ?? (g.key || 'Sin cliente'),
          monto_Q: Math.round(g.montoQ),
          num_facturas: g.numFacturas,
          pct: Number(g.pct.toFixed(1)),
        })),
        por_linea: reportePorCentroCosto(filtradas, centroCostoIds).map(g => ({
          linea: nombreCC.get(g.key) ?? (g.key || 'Sin centro'),
          monto_Q: Math.round(g.montoQ),
          num_facturas: g.numFacturas,
          pct: Number(g.pct.toFixed(1)),
        })),
        por_mes: reportePorMes(filtradas).map(g => ({
          mes: g.key || 'sin_fecha',
          monto_Q: Math.round(g.montoQ),
          num_facturas: g.numFacturas,
        })),
      };
    },
  }),

  getServiciosPerformance: tool({
    description:
      'Variación de facturación por servicio (las líneas activas de esta empresa + Otros) entre el período pedido y el período IGUAL inmediatamente anterior. ' +
      'Ej: mes_actual compara mayo (en curso) vs abril; ultimos_3_meses compara feb-abr vs nov-ene. ' +
      'Si el periodo es "en_curso" (mes_actual / ytd), incluí en tu respuesta la advertencia: el período no está cerrado.',
    parameters: periodoParams,
    execute: async (input) => {
      const m = meta(input);
      // Período igual anterior: misma cantidad de días, terminando 1 día antes que `desde`.
      const desde = new Date(m.fecha_desde + 'T00:00:00');
      const hasta = new Date(m.fecha_hasta + 'T00:00:00');
      const baseHasta = new Date(desde.getTime() - 86400000);
      const baseDesde = new Date(baseHasta.getTime() - (hasta.getTime() - desde.getTime()));
      const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

      const [reciente, base] = await Promise.all([
        getFacturadoPorRango(m.fecha_desde, m.fecha_hasta),
        getFacturadoPorRango(isoLocal(baseDesde), isoLocal(baseHasta)),
      ]);
      const baseByServ = new Map(base.porServicio.map(p => [p.servicio, p.montoQ]));
      const recByServ  = new Map(reciente.porServicio.map(p => [p.servicio, p.montoQ]));
      const SERVS = Array.from(new Set([...recByServ.keys(), ...baseByServ.keys()]));

      return {
        metadata: m,
        comparacion: 'período_actual_vs_periodo_igual_anterior',
        base: { desde: isoLocal(baseDesde), hasta: isoLocal(baseHasta), totalQ: base.facturadoTotalQ },
        reciente: { desde: m.fecha_desde, hasta: m.fecha_hasta, totalQ: reciente.facturadoTotalQ },
        variacionPorServicio: SERVS.map(servicio => {
          const r = recByServ.get(servicio) ?? 0;
          const b = baseByServ.get(servicio) ?? 0;
          const v = r - b;
          const pct = b > 0 ? Number(((v / b) * 100).toFixed(1)) : null;
          return { servicio, recienteQ: r, baseQ: b, variacionQ: v, variacionPct: pct };
        }).sort((a, b) => a.variacionQ - b.variacionQ),
      };
    },
  }),

  getProyeccionMesActual: tool({
    description:
      'Proyección del mes en curso al cierre con dos métodos: (1) extrapolación lineal por días y (2) promedio de los 3 últimos meses cerrados. ' +
      'Devuelve también los últimos 3 meses cerrados como referencia y la variación proyectada vs el mes anterior. ' +
      'USAR cuando el usuario pregunte "cómo voy este mes" (junto con getKPIs mes_actual), "estimá el cierre", "hacia dónde va el mes". ' +
      'En la respuesta marcá explícitamente "REAL" (lo facturado hasta hoy) vs "PROYECTADO" (los dos métodos) y avisá que el período no está cerrado.',
    parameters: z.object({}),
    execute: async () => getProyeccionMesActual(),
  }),

  getCobrosPorPeriodo: tool({
    description:
      'Lista cobros (pagos recibidos) en un período. Devuelve total y lista detallada. ' +
      'Útil para "¿cuánto cobré en mayo?" (mes_actual), "¿cobros de la última semana?" (rango).',
    parameters: periodoParams.extend({
      limite: z.number().int().positive().max(200).default(100).describe('Máximo de cobros a devolver'),
    }),
    execute: async ({ periodo, desde, hasta, limite }) => {
      const m = meta({ periodo, desde, hasta });
      const cobrosTodos = await getCobrosCompletos();
      // F-036: solo cobros activos.
      const cobros = cobrosTodos.filter(c => c.estadoCobro === 'Activo');
      const clientes = await getClientes();
      const nombreById = new Map(clientes.map(c => [c.id, c.name]));
      const enRangoCobros = cobros.filter(c => enRango(c.fechaCobro, m.fecha_desde, m.fecha_hasta));
      enRangoCobros.sort((a, b) => b.fechaCobro.localeCompare(a.fechaCobro));
      const calendario = periodo === 'mes_actual' ? (await cargarCalendario()).bloque : undefined;
      return {
        metadata: m,
        ...(calendario ? { contexto_calendario: calendario } : {}),
        total: enRangoCobros.length,
        sumaQ: Math.round(enRangoCobros.reduce((s, c) => s + c.monto, 0)),
        cobros: enRangoCobros.slice(0, limite).map(c => ({
          fecha: c.fechaCobro,
          cliente: nombreById.get(c.custId) ?? c.custId,
          noFactura: c.noFactura,
          montoQ: Math.round(c.monto),
          metodo: c.metodo,
          banco: c.bancoNombre,
          referencia: c.referencia,
        })),
      };
    },
  }),

  getFacturasPorCliente: tool({
    description: 'Lista las facturas de un cliente identificado por nombre (match parcial, case-insensitive). Si el match es ambiguo, devuelve la lista de candidatos. No filtra por período (devuelve la historia del cliente). Incluye `ultima_factura` (número, fecha, monto) para "¿cuándo fue la última factura de X?".',
    parameters: z.object({
      nombreCliente: z.string().describe('Nombre o fragmento del nombre del cliente'),
      limite: z.number().int().positive().max(50).default(20).describe('Máximo de facturas a devolver (default 20, más recientes)'),
    }),
    execute: async ({ nombreCliente, limite }) => {
      const r = await resolverClienteId(nombreCliente);
      if (!r.id) return { ok: false, motivo: r.candidatos.length === 0 ? 'cliente_no_encontrado' : 'multiples_candidatos', candidatos: r.candidatos };
      const facturas = await getFacturas({ custId: r.id });
      return {
        ok: true,
        cliente: { id: r.id, nombre: r.nombreEncontrado },
        ultima_factura: await ultimaFacturaCliente(r.id),
        totalFacturas: facturas.length,
        facturas: facturas.slice(0, limite).map(proyectarFactura),
      };
    },
  }),

  getFacturasPorEstado: tool({
    description: 'Lista facturas filtradas por estado (vencido, por_cobrar, cobrado, anulado, pendiente, emitida, contabilizado). Es STOCK actual — no depende de período.',
    parameters: z.object({
      estado: z.enum(ESTADOS),
      limite: z.number().int().positive().max(100).default(30),
    }),
    execute: async ({ estado, limite }) => {
      const facturas = await getFacturas({ status: estado as InvoiceStatus });
      const clientes = await getClientes();
      const nombreById = new Map(clientes.map(c => [c.id, c.name]));
      return {
        estado,
        total: facturas.length,
        sumaSaldoQ: facturas.reduce((s, f) => s + f.balance, 0),
        sumaTotalQ: facturas.reduce((s, f) => s + f.total, 0),
        facturas: facturas.slice(0, limite).map(f => ({
          ...proyectarFactura(f),
          cliente: nombreById.get(f.custId) ?? f.custId ?? '—',
        })),
      };
    },
  }),

  getAnalisisClienteDetalle: tool({
    description: 'Análisis completo de un cliente (clasificación, naturaleza, mesesSinFacturar, tendencia, contexto). Usar para "¿cómo está X cliente?".',
    parameters: z.object({ nombreCliente: z.string() }),
    execute: async ({ nombreCliente }) => {
      const r = await resolverClienteId(nombreCliente);
      if (!r.id) return { ok: false, motivo: r.candidatos.length === 0 ? 'cliente_no_encontrado' : 'multiples_candidatos', candidatos: r.candidatos };
      const todos = await getAnalisisClientes();
      const a = todos.find(c => c.custId === r.id);
      if (!a) return { ok: false, motivo: 'sin_analisis_disponible' };
      return {
        ok: true,
        cliente: a.nombre,
        clasificacion: a.clasificacion,
        naturalezaDominante: a.naturalezaDominante,
        pctRecurrente: Number((a.pctRecurrente * 100).toFixed(1)),
        mesesSinFacturar: Number(a.mesesSinFacturar.toFixed(1)),
        intervaloNormalMeses: a.intervaloNormal !== null ? Number(a.intervaloNormal.toFixed(1)) : null,
        montoPromedioMensualQ: Math.round(a.montoPromedio),
        montoReciente3mQ: Math.round(a.montoReciente),
        montoBase3mQ: Math.round(a.montoBase),
        tendencia: a.tendencia,
        ultimaFactura: a.ultimaFactura,
        contextoComercial: a.contextoComercial ?? null,
      };
    },
  }),

  // F-CXC-PEND: misma data que la vista /facturacion/pendientes.
  getPendientesCobro: tool({
    description:
      'Cartera completa pendiente de cobro (TODOS los meses juntos) con aging de cobranza: total por cobrar, ' +
      'tramos Por vencer / 1-30 / 31-60 / 61-90 / +90 días vencidos (cantidad y monto por tramo), y las facturas ' +
      'más vencidas. USAR para "¿cuánto me deben?", "¿cómo está la cartera?", "¿qué facturas están vencidas +60 días?", ' +
      '"aging de cobranza". Es STOCK del momento — no depende de período. Para el detalle de UN cliente usar getFacturasPorCliente. ' +
      'FACTORAJE: porCobrarQ es el por cobrar PROPIO — excluye las facturas cedidas a un financiador (esas las cobra él; van aparte en cedidasFactoraje y cada factura trae cedidaA).',
    parameters: z.object({
      minDiasVencidos: z.number().int().optional()
        .describe('Solo facturas con días vencidos >= este valor (ej. 61 para "+60 días"). Omitir para toda la cartera.'),
      limite: z.number().int().positive().max(100).default(30).describe('Máximo de facturas en el detalle'),
    }),
    execute: async ({ minDiasVencidos, limite }) => {
      const data = await getFacturasPendientesCobro();
      const filtradas = minDiasVencidos !== undefined
        ? data.filas.filter(f => f.diasVencidos >= minDiasVencidos)
        : data.filas;
      const proyectar = (f: FacturaPendiente) => ({
        noFactura: f.noFactura,
        cliente: f.cliente,
        fechaEmision: f.fechaEmision,
        saldoQ: Math.round(f.saldo * 100) / 100,
        fechaVencimiento: f.fechaVencimiento || null,
        diasVencidos: f.diasVencidos,
        tramo: AGING_LABEL[f.bucket],
        esParcial: f.esParcial,
        centros: f.centros,
        cedidaA: f.cedida ? `${f.cedida.financiador} (Q${f.cedida.montoCedido.toFixed(2)})` : null,
      });
      return {
        totales: {
          porCobrarQ: Math.round(data.totales.saldoTotalQ * 100) / 100,
          numFacturas: data.totales.numFacturas,
          vencidoQ: Math.round(data.totales.saldoVencidoQ * 100) / 100,
          numVencidas: data.totales.numVencidas,
          porVencerQ: Math.round(data.totales.saldoPorVencerQ * 100) / 100,
        },
        cedidasFactoraje: { saldoQ: Math.round(data.totales.saldoCedidoQ * 100) / 100, numFacturas: data.totales.numCedidas, nota: 'Facturas cedidas a factoraje: su cobro corresponde al financiador, no suman al por cobrar propio.' },
        aging: data.aging.map(t => ({ tramo: t.etiqueta, cantidad: t.cantidad, montoQ: Math.round(t.montoQ * 100) / 100 })),
        porCentroCosto: data.porCentro.map(c => ({ centro: c.centro, saldoQ: Math.round(c.saldoQ * 100) / 100, cantidad: c.cantidad })),
        ...(minDiasVencidos !== undefined
          ? { filtro: { minDiasVencidos }, facturasFiltradas: filtradas.length, saldoFiltradoQ: Math.round(filtradas.reduce((s, f) => s + f.saldo, 0) * 100) / 100 }
          : {}),
        facturas: filtradas.slice(0, limite).map(proyectar),
      };
    },
  }),

  // F-COBRANZA: bitácora de gestiones de cobro (misma data que el modal
  // de /facturacion/pendientes).
  getGestionesCobro: tool({
    description:
      'Bitácora de gestiones de cobro (llamadas/WhatsApp/emails de cobranza) con promesas de pago. ' +
      'USAR para "¿a quién no hemos llamado?", "¿qué clientes están sin gestionar?", "historial de gestiones del cliente X". ' +
      'Para promesas de pago con su monto usar promesasDePago; para el historial de UNA factura, seguimientoFactura. ' +
      'vista="promesas": promesas de pago en un rango de días. vista="sin_gestion": facturas pendientes cuyo cliente ' +
      'no tiene gestión reciente. vista="historial": últimas gestiones registradas (todas o de un cliente).',
    parameters: z.object({
      vista: z.enum(['promesas', 'sin_gestion', 'historial']),
      dias: z.number().int().positive().max(90).default(7)
        .describe('promesas: horizonte en días hacia adelante (7 = "esta semana"). sin_gestion: días sin contacto para considerar "sin gestión reciente".'),
      incluirVencidas: z.boolean().default(true).describe('promesas: incluir las que ya vencieron sin cumplirse'),
      nombreCliente: z.string().optional().describe('historial: filtrar por cliente (match parcial)'),
      limite: z.number().int().positive().max(100).default(30),
    }),
    execute: async ({ vista, dias, incluirVencidas, nombreCliente, limite }) => {
      const hoy = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);

      if (vista === 'historial') {
        let gestiones = await getGestionesCobro();
        const clientes = await getClientes();
        const nombreById = new Map(clientes.map(c => [c.id, c.name]));
        if (nombreCliente?.trim()) {
          const q = nombreCliente.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
          gestiones = gestiones.filter(g => (nombreById.get(g.custId) ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q));
        }
        return {
          totalGestiones: gestiones.length,
          gestiones: gestiones.slice(0, limite).map(g => ({
            fecha: g.fechaGestion,
            cliente: nombreById.get(g.custId) ?? g.custId,
            usuario: g.usuario,
            canal: g.canal,
            contacto: g.contactoCliente ?? null,
            comentario: g.comentario,
            fechaPagoPromesa: g.fechaPagoPromesa ?? null,
            proximoSeguimiento: g.proximoSeguimiento ?? null,
            facturas: g.facturas.map(f => f.fechaPromesa ? `${f.noFactura} (${f.fechaPromesa})` : f.noFactura),
          })),
        };
      }

      const [pend, resumen] = await Promise.all([getFacturasPendientesCobro(), getResumenGestiones()]);

      if (vista === 'sin_gestion') {
        const porCliente = new Map<string, { cliente: string; saldoQ: number; numFacturas: number; maxDiasVencidos: number; ultimaGestion: string | null }>();
        for (const f of pend.filas) {
          const g = resumen.porCliente[f.custId];
          const sinGestion = !g || g.diasDesdeUltima > dias;
          if (!sinGestion) continue;
          const agg = porCliente.get(f.custId) ?? { cliente: f.cliente, saldoQ: 0, numFacturas: 0, maxDiasVencidos: 0, ultimaGestion: g?.ultimaGestion ?? null };
          agg.saldoQ += f.saldo; agg.numFacturas++;
          agg.maxDiasVencidos = Math.max(agg.maxDiasVencidos, f.diasVencidos);
          porCliente.set(f.custId, agg);
        }
        const lista = [...porCliente.values()].sort((a, b) => b.saldoQ - a.saldoQ);
        return {
          criterio: `sin gestión en los últimos ${dias} días (o nunca)`,
          clientesSinGestion: lista.length,
          saldoTotalQ: Math.round(lista.reduce((s, c) => s + c.saldoQ, 0) * 100) / 100,
          clientes: lista.slice(0, limite).map(c => ({ ...c, saldoQ: Math.round(c.saldoQ * 100) / 100 })),
        };
      }

      // vista === 'promesas'
      const hasta = new Date(new Date(`${hoy}T00:00:00`).getTime() + dias * 86_400_000).toISOString().slice(0, 10);
      const conPromesa: Array<{ cliente: string; fechaPromesa: string; vencida: boolean; saldoPendienteQ: number; numFacturas: number; proximoSeguimiento: string | null }> = [];
      const saldoPorCliente = new Map<string, { cliente: string; saldo: number; n: number }>();
      for (const f of pend.filas) {
        const agg = saldoPorCliente.get(f.custId) ?? { cliente: f.cliente, saldo: 0, n: 0 };
        agg.saldo += f.saldo; agg.n++;
        saldoPorCliente.set(f.custId, agg);
      }
      for (const [custId, g] of Object.entries(resumen.porCliente)) {
        if (!g.fechaPagoPromesa) continue;
        const enRango = g.fechaPagoPromesa >= hoy && g.fechaPagoPromesa <= hasta;
        const vencida = g.fechaPagoPromesa < hoy;
        if (!enRango && !(incluirVencidas && vencida)) continue;
        const s = saldoPorCliente.get(custId);
        conPromesa.push({
          cliente: s?.cliente ?? custId,
          fechaPromesa: g.fechaPagoPromesa,
          vencida,
          saldoPendienteQ: Math.round((s?.saldo ?? 0) * 100) / 100,
          numFacturas: s?.n ?? 0,
          proximoSeguimiento: g.proximoSeguimiento ?? null,
        });
      }
      conPromesa.sort((a, b) => a.fechaPromesa.localeCompare(b.fechaPromesa));
      const enRango = conPromesa.filter(p => !p.vencida);
      return {
        rango: { desde: hoy, hasta },
        prometidoEnRangoQ: Math.round(enRango.reduce((s, p) => s + p.saldoPendienteQ, 0) * 100) / 100,
        clientesEnRango: enRango.length,
        promesasVencidasQ: Math.round(conPromesa.filter(p => p.vencida).reduce((s, p) => s + p.saldoPendienteQ, 0) * 100) / 100,
        promesas: conPromesa.slice(0, limite),
        nota: 'saldoPendienteQ es el saldo TOTAL pendiente del cliente (la promesa puede cubrir solo parte).',
      };
    },
  }),

  getTopDeudores: tool({
    description:
      'Top N deudores actuales agrupados por cliente: balance pendiente total, monto vencido y nº de facturas abiertas, ordenados por balance descendente. ' +
      'USAR cuando el usuario pregunte "¿quiénes son mis deudores más críticos?", "¿quiénes me deben más?", "top N que me deben". Es STOCK del momento, no depende de período.',
    parameters: z.object({
      n: z.number().int().min(1).max(20).describe('Cuántos deudores devolver (típicamente 5)'),
    }),
    execute: async ({ n }) => {
      const deudores = await getTopDeudores(n);
      return {
        total: deudores.length,
        deudores: deudores.map(d => ({
          cliente: d.name,
          balanceQ: Math.round(d.balance),
          vencidoQ: Math.round(d.vencido),
          numFacturasAbiertas: d.numFacturas,
        })),
      };
    },
  }),

  getClientesEnRiesgo: tool({
    description: 'Clientes en riesgo / declive / perdidos, ordenados por monto promedio mensual. Por default solo recurrentes (los proyecto son episódicos).',
    parameters: z.object({
      incluirEpisodicos: z.boolean().default(false).describe('Si true incluye también clientes proyecto.'),
      limite: z.number().int().positive().max(30).default(15),
    }),
    execute: async ({ incluirEpisodicos, limite }) => {
      const todos = await getAnalisisClientes();
      const filtrados = todos
        .filter(c => ['en_riesgo', 'en_declive', 'perdido'].includes(c.clasificacion))
        .filter(c => incluirEpisodicos || c.naturalezaDominante !== 'proyecto')
        .sort((a, b) => b.montoPromedio - a.montoPromedio)
        .slice(0, limite);
      return {
        total: filtrados.length,
        clientes: filtrados.map(c => ({
          nombre: c.nombre,
          clasificacion: c.clasificacion,
          naturaleza: c.naturalezaDominante,
          montoPromedioMensualQ: Math.round(c.montoPromedio),
          mesesSinFacturar: Number(c.mesesSinFacturar.toFixed(1)),
          ultimaFactura: c.ultimaFactura,
          contexto: c.contextoComercial ?? null,
        })),
      };
    },
  }),

  getAnaliticaIngresos: tool({
    description:
      'Métricas analíticas GLOBALES (12 meses): tendencia mensual, mes pico/valle, mayor caída mes a mes, movers, Pareto, apagados. ' +
      'Usar SOLO para vistas de 12 meses; para preguntas sobre un mes o período específico, usar getKPIs / getFacturadoPorPeriodo / getServiciosPerformance.',
    parameters: z.object({
      filtroNaturaleza: z.enum(['todos', 'recurrente', 'proyecto']).default('todos'),
    }),
    execute: async ({ filtroNaturaleza }) => {
      const a = await getAnaliticaIngresos(filtroNaturaleza as FiltroNaturaleza);
      return {
        serieMensualTotal: a.serieMensualTotal,
        mesPico: a.mesPico,
        mesValle: a.mesValle,
        mesQuiebre: a.mesQuiebre,
        variacionPorServicio: a.variacionPorServicio,
        topQueCrecieron: a.moversClientes.crecieron.slice(0, 8).map(m => ({
          cliente: m.nombre,
          base3mQ: Math.round(m.base),
          reciente3mQ: Math.round(m.reciente),
          variacionQ: Math.round(m.variacionQ),
          variacionPct: Number(m.variacionPct.toFixed(1)),
        })),
        topQueCayeron: a.moversClientes.cayeron.slice(0, 8).map(m => ({
          cliente: m.nombre,
          base3mQ: Math.round(m.base),
          reciente3mQ: Math.round(m.reciente),
          variacionQ: Math.round(m.variacionQ),
          variacionPct: Number(m.variacionPct.toFixed(1)),
          ultimaFactura: m.ultimaFactura,
        })),
        concentracion: {
          top5pct: Number(a.concentracion.top5pct.toFixed(1)),
          top10pct: Number(a.concentracion.top10pct.toFixed(1)),
          top20pct: Number(a.concentracion.top20pct.toFixed(1)),
          intocables80pct: a.concentracion.clientes80pct,
          totalClientes: a.concentracion.totalClientes,
          top5: a.concentracion.top5.map(c => ({ cliente: c.nombre, facturacion12mQ: Math.round(c.monto), pctDelTotal: Number(c.pctDelTotal.toFixed(1)) })),
        },
        apagadosRecientes: a.clientesApagadosPorMes
          .filter(b => b.cantidad > 0)
          .slice(-3)
          .map(b => ({ mes: b.mes, cantidad: b.cantidad, montoPerdidoQ: Math.round(b.montoPerdido) })),
      };
    },
  }),

  // ===========================================================================
  // DEUDAS Y PASIVOS (F-027)
  // ===========================================================================

  getKPIsDeudas: tool({
    description:
      'Resumen del PASIVO con 4 categorías: externa (bancos, fisco, tarjetas, proveedores no relacionados), socios (parte relacionada accionaria), ex_empleados (prioridad por riesgo laboral) y asesores_relacionados (proveedores con vínculo cercano). ' +
      'Incluye vencidas (cantidad, monto, mora promedio, peor caso), próximos vencimientos a 30 días, top acreedores con su categoría y desglose por tipo de documento. ' +
      'USAR cuando el usuario pregunte "¿cuánto debo?", "¿cómo viene el pasivo?", "¿tengo deudas vencidas?", "¿cuánto es deuda externa real?". ' +
      'REGLA AL RESPONDER: SIEMPRE distinguir las 4 categorías — la deuda "real" externa es la #1; las otras tres tienen mayor flexibilidad de negociación, pero ex_empleados tiene prioridad por riesgo laboral/reputacional.',
    parameters: z.object({}),
    execute: async () => {
      const k = await getKPIsDeudas();
      return {
        totalPasivoQ: Math.round(k.totalPasivo),
        porCategoria: {
          externa:               { montoQ: Math.round(k.porCategoria.externa.monto),               cantidad: k.porCategoria.externa.cantidad },
          socios:                { montoQ: Math.round(k.porCategoria.socios.monto),                cantidad: k.porCategoria.socios.cantidad },
          ex_empleados:          { montoQ: Math.round(k.porCategoria.ex_empleados.monto),          cantidad: k.porCategoria.ex_empleados.cantidad },
          asesores_relacionados: { montoQ: Math.round(k.porCategoria.asesores_relacionados.monto), cantidad: k.porCategoria.asesores_relacionados.cantidad },
        },
        vencidas: {
          cantidad: k.vencidas.cantidad,
          montoTotalQ: Math.round(k.vencidas.montoTotal),
          diasPromedioMora: Number(k.vencidas.diasPromedioMora.toFixed(1)),
          deudaMasAntiguaDias: k.vencidas.deudaMasAntigua,
        },
        proximosVencimientos30d: {
          cantidad: k.proximosVencimientos.cantidad,
          montoTotalQ: Math.round(k.proximosVencimientos.montoTotal),
        },
        topAcreedores: k.porAcreedor.map(a => ({
          acreedor: a.acreedor,
          saldoQ: Math.round(a.saldo),
          categoria: a.categoria,
        })),
        porTipo: k.porTipo.map(t => ({ tipo: t.tipo, saldoQ: Math.round(t.saldo), cantidad: t.cantidad })),
      };
    },
  }),

  getDeudasPorAcreedor: tool({
    description:
      'Lista las deudas de un acreedor identificado por nombre (match parcial, case+acento insensible). ' +
      'Útil para "¿cuánto le debo a Banco G&T?", "¿qué deudas tengo con Mónica?". ' +
      'Si el match es ambiguo devuelve la lista de candidatos para que preguntes.',
    parameters: z.object({
      nombreAcreedor: z.string().describe('Nombre o fragmento del nombre del acreedor'),
    }),
    execute: async ({ nombreAcreedor }) => {
      const acreedores = await getAcreedores();
      const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const q = norm(nombreAcreedor);
      const matches = acreedores.filter(a =>
        norm(a.nombre).includes(q) || norm(a.nombreLegal).includes(q)
      );
      if (matches.length === 0) {
        return { ok: false, motivo: 'acreedor_no_encontrado' };
      }
      if (matches.length > 1) {
        return {
          ok: false,
          motivo: 'multiples_candidatos',
          candidatos: matches.slice(0, 8).map(a => ({
            nombre: a.nombre || a.nombreLegal,
            tipo: a.tipoAcreedor,
            categoria: clasificarPasivo(a.tipoAcreedor, a.esParteRelacionada),
          })),
        };
      }
      const ac = matches[0];
      const deudas = await getDeudas({ acreedorId: ac.id });
      const vigentes = deudas.filter(d => d.saldoPendiente > 0);
      return {
        ok: true,
        acreedor: {
          nombre: ac.nombre || ac.nombreLegal,
          tipoAcreedor: ac.tipoAcreedor,
          categoria: clasificarPasivo(ac.tipoAcreedor, ac.esParteRelacionada),
          totalDeudaInicialQ: Math.round(ac.totalDeudaInicial),
        },
        totalSaldoQ: Math.round(vigentes.reduce((s, d) => s + d.saldoPendiente, 0)),
        cantidadDeudas: vigentes.length,
        deudas: vigentes.map(d => ({
          nombre: d.nombreDeuda,
          tipoDocumento: d.tipoDocumento,
          saldoQ: Math.round(d.saldoPendiente),
          montoOriginalQ: Math.round(d.montoOriginal),
          pctAvance: Number(d.pctAvance.toFixed(1)),
          fechaVencimiento: d.fechaVencimientoReal || d.fechaVencimiento,
          diasEnMora: d.diasEnMora,
          vencida: d.vencida || d.diasEnMora > 0,
          tasaInteresPct: d.tasaInteres > 0 ? Number((d.tasaInteres * 100).toFixed(2)) : null,
        })),
      };
    },
  }),

  getDeudasVencidas: tool({
    description:
      'Lista TODAS las deudas vencidas o en mora, ordenadas por días en mora descendente. ' +
      'USAR cuando el usuario pregunte "¿qué deudas están en mora?", "¿qué tengo vencido?", "¿qué pasivos hay que pagar ya?".',
    parameters: z.object({
      limite: z.number().int().min(1).max(50).describe('Cuántas devolver (típicamente 10-20)'),
    }),
    execute: async ({ limite }) => {
      const deudas = await getDeudas({ vencidasOnly: true });
      const ord = deudas.sort((a, b) => b.diasEnMora - a.diasEnMora).slice(0, limite);
      const totalMontoQ = Math.round(deudas.reduce((s, d) => s + d.saldoPendiente, 0));
      const promedioMora = deudas.length
        ? Number((deudas.reduce((s, d) => s + d.diasEnMora, 0) / deudas.length).toFixed(1))
        : 0;
      return {
        totalVencidas: deudas.length,
        totalMontoQ,
        diasPromedioMora: promedioMora,
        deudas: ord.map(d => ({
          acreedor: d.acreedorNombre,
          categoria: d.categoriaPasivo,
          tipoDocumento: d.tipoDocumento,
          saldoQ: Math.round(d.saldoPendiente),
          diasEnMora: d.diasEnMora,
          fechaVencimiento: d.fechaVencimientoReal || d.fechaVencimiento,
          moraAcumuladaQ: Math.round(d.moraAcumulada),
        })),
      };
    },
  }),

  // ===========================================================================
  // PAGOS A ACREEDORES (F-028)
  // ===========================================================================

  getPagosPorDeuda: tool({
    description:
      'Historial de pagos hechos contra UNA deuda específica. Devuelve cantidad, total pagado en capital, y detalle de cada pago (fecha, capital, interés, mora, comisión, método, referencia, banco, notas). ' +
      'USAR cuando el usuario pregunte "¿qué cuotas llevo del préstamo X?", "¿cuándo pagué la última cuota de Y?".',
    parameters: z.object({
      nombreDeuda: z.string().describe('Nombre o fragmento del nombre de la deuda (o nombre del acreedor para encontrarla)'),
    }),
    execute: async ({ nombreDeuda }) => {
      const deudas = await getDeudas();
      const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const q = norm(nombreDeuda);
      const matches = deudas.filter(d =>
        norm(d.nombreDeuda).includes(q) ||
        norm(d.acreedorNombre).includes(q) ||
        norm(d.claveDeuda).includes(q)
      );
      if (matches.length === 0) return { ok: false, motivo: 'deuda_no_encontrada' };
      if (matches.length > 1) {
        return {
          ok: false,
          motivo: 'multiples_candidatos',
          candidatos: matches.slice(0, 8).map(d => ({
            id: d.id,
            nombre: d.nombreDeuda,
            acreedor: d.acreedorNombre,
            saldoQ: Math.round(d.saldoPendiente),
          })),
        };
      }
      const d = matches[0];
      const pagos = await getPagosPorDeuda(d.id);
      return {
        ok: true,
        deuda: {
          nombre: d.nombreDeuda,
          acreedor: d.acreedorNombre,
          saldoPendienteQ: Math.round(d.saldoPendiente),
          montoOriginalQ: Math.round(d.montoOriginal),
          pctAvance: Number(d.pctAvance.toFixed(1)),
        },
        totalPagos: pagos.length,
        totalCapitalPagadoQ: Math.round(pagos.reduce((s, p) => s + p.capital, 0)),
        pagos: pagos.map(p => ({
          fecha: p.fecha,
          montoTotalQ: Math.round(p.montoTotal),
          capitalQ: Math.round(p.capital),
          interesQ: Math.round(p.interes),
          moraQ: Math.round(p.mora),
          comisionQ: Math.round(p.comision),
          metodo: p.metodo,
          referencia: p.referencia || null,
          banco: p.cuentaBancoName || null,
        })),
      };
    },
  }),

  getPagosPorAcreedor: tool({
    description:
      'Consolidado de todos los pagos hechos a UN acreedor a través de todas sus deudas. ' +
      'USAR cuando el usuario pregunte "¿cuánto le pagué a Mónica este año?", "¿cuándo fue mi último pago a Banco Industrial?".',
    parameters: z.object({
      nombreAcreedor: z.string(),
      desde: z.string().describe('YYYY-MM-DD para filtrar pagos desde esa fecha. Pasar "" si no se filtra por desde.'),
      hasta: z.string().describe('YYYY-MM-DD para filtrar pagos hasta esa fecha. Pasar "" si no se filtra por hasta.'),
    }),
    execute: async ({ nombreAcreedor, desde, hasta }) => {
      const acreedores = await getAcreedores();
      const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const q = norm(nombreAcreedor);
      const matches = acreedores.filter(a => norm(a.nombre).includes(q) || norm(a.nombreLegal).includes(q));
      if (matches.length === 0) return { ok: false, motivo: 'acreedor_no_encontrado' };
      if (matches.length > 1) {
        return {
          ok: false,
          motivo: 'multiples_candidatos',
          candidatos: matches.slice(0, 8).map(a => ({ nombre: a.nombre || a.nombreLegal, tipo: a.tipoAcreedor, categoria: clasificarPasivo(a.tipoAcreedor, a.esParteRelacionada) })),
        };
      }
      const ac = matches[0];
      let pagos = await getPagosPorAcreedor(ac.id);
      if (desde) pagos = pagos.filter(p => p.fecha >= desde);
      if (hasta) pagos = pagos.filter(p => p.fecha <= hasta);
      return {
        ok: true,
        acreedor: {
          nombre: ac.nombre || ac.nombreLegal,
          tipoAcreedor: ac.tipoAcreedor,
          categoria: clasificarPasivo(ac.tipoAcreedor, ac.esParteRelacionada),
        },
        rango: { desde: desde ?? null, hasta: hasta ?? null },
        totalPagos: pagos.length,
        totalCapitalQ: Math.round(pagos.reduce((s, p) => s + p.capital, 0)),
        totalDesembolsadoQ: Math.round(pagos.reduce((s, p) => s + p.montoTotal, 0)),
        pagos: pagos.slice(0, 50).map(p => ({
          fecha: p.fecha,
          montoTotalQ: Math.round(p.montoTotal),
          capitalQ: Math.round(p.capital),
          metodo: p.metodo,
          referencia: p.referencia || null,
        })),
      };
    },
  }),

  getPagosRecientes: tool({
    description:
      'Lista los últimos pagos a deudas (cualquier acreedor). Útil para "¿qué pagos hice esta semana?", "¿los últimos pagos por transferencia?", "¿pagos de mayo?". ' +
      'Permite filtros opcionales por método, banco y rango de fechas.',
    parameters: z.object({
      limite: z.number().int().min(1).max(100).describe('Cuántos devolver (típicamente 10-30)'),
      metodo: z.string().describe('Método de pago para filtrar, o "" para no filtrar. Valores: Transferencia / Cheque / Efectivo / Tarjeta / Domiciliado / Compensación.'),
      banco: z.string().describe('Nombre del singleSelect Cuenta_Banco, o "" para no filtrar.'),
      desde: z.string().describe('YYYY-MM-DD, o "" para no filtrar.'),
      hasta: z.string().describe('YYYY-MM-DD, o "" para no filtrar.'),
    }),
    execute: async ({ limite, metodo, banco, desde, hasta }) => {
      let pagos = await getPagosRecientes(200);
      if (metodo) pagos = pagos.filter(p => p.metodo === metodo);
      if (banco)  pagos = pagos.filter(p => p.cuentaBancoName === banco);
      if (desde)  pagos = pagos.filter(p => p.fecha >= desde);
      if (hasta)  pagos = pagos.filter(p => p.fecha <= hasta);
      const top = pagos.slice(0, limite);
      return {
        totalPagos: pagos.length,
        totalCapitalQ: Math.round(pagos.reduce((s, p) => s + p.capital, 0)),
        totalDesembolsadoQ: Math.round(pagos.reduce((s, p) => s + p.montoTotal, 0)),
        pagos: top.map(p => ({
          fecha: p.fecha,
          acreedor: p.acreedorNombre,
          deuda: p.deudaNombre,
          montoTotalQ: Math.round(p.montoTotal),
          capitalQ: Math.round(p.capital),
          metodo: p.metodo,
          referencia: p.referencia || null,
          banco: p.cuentaBancoName || null,
        })),
      };
    },
  }),

  // ===========================================================================
  // F-035: Retenciones (crédito fiscal IVA + ISR)
  // ===========================================================================

  getRetencionesAcumuladas: tool({
    description:
      'Retenciones IVA + ISR acumuladas en el año pedido (default: año actual). ' +
      'Devuelve totales (Q por tipo + total), conteo de constancias, y breakdown mensual con 12 meses. ' +
      'USAR cuando el usuario pregunte "cuánto llevo de retenciones este año / el año pasado", ' +
      '"cuánto IVA / ISR me retuvieron", "cuánto crédito fiscal tengo".',
    parameters: z.object({
      anio: z.number().int().optional().describe('Año (4 dígitos). Si no se pasa, usa el año actual.'),
    }),
    execute: async (input) => {
      const data = await getRetencionesAgregadas(input.anio);
      return {
        anio: data.anio,
        totalQ: Math.round(data.totalGeneral),
        totalIVAQ: Math.round(data.totalIVA),
        totalISRQ: Math.round(data.totalISR),
        numConstanciasIVA: data.numIVA,
        numConstanciasISR: data.numISR,
        porMes: data.porMes.map(m => ({
          mes: m.nombre,
          ivaQ: Math.round(m.iva),
          isrQ: Math.round(m.isr),
          totalQ: Math.round(m.iva + m.isr),
        })),
      };
    },
  }),

  getRetencionesPorCliente: tool({
    description:
      'Retenciones por cliente en el año pedido (default: año actual). Devuelve top N clientes ' +
      'ordenados por monto total retenido (IVA + ISR). ' +
      'USAR cuando pregunten "qué clientes me retienen más", "lista de clientes con retenciones", ' +
      '"cuánto me retuvo X cliente este año".',
    parameters: z.object({
      anio: z.number().int().optional().describe('Año (4 dígitos). Default: año actual.'),
      limite: z.number().int().min(1).max(50).default(10).describe('Cuántos clientes top devolver.'),
    }),
    execute: async (input) => {
      const data = await getRetencionesAgregadas(input.anio);
      const top = data.porCliente.slice(0, input.limite);
      return {
        anio: data.anio,
        numClientesConRetencion: data.porCliente.length,
        totalGeneralQ: Math.round(data.totalGeneral),
        clientes: top.map(c => ({
          cliente: c.clienteNombre,
          ivaQ: Math.round(c.iva),
          isrQ: Math.round(c.isr),
          totalQ: Math.round(c.total),
          numRetenciones: c.numRetenciones,
        })),
      };
    },
  }),

  getFacturasParciales: tool({
    description:
      'Facturas con ESTADO = "COBRADO PARCIAL" — facturas que tienen cobro registrado pero aún ' +
      'tienen saldo pendiente. Cartera activa en curso. ' +
      'USAR cuando el usuario pregunte "qué facturas están a medio cobrar", "facturas con saldo parcial", ' +
      '"qué se cobró parcialmente".',
    parameters: z.object({
      limite: z.number().int().min(1).max(100).default(20).describe('Cuántas devolver, ordenadas por mayor saldo restante.'),
    }),
    execute: async (input) => {
      const facturas = await getFacturas();
      const clientes = await getClientes();
      const nombrePorId = new Map(clientes.map(c => [c.id, c.name]));
      const parciales = facturas
        .filter(f => f.estadoBruto === 'cobrado_parcial')
        .sort((a, b) => b.balance - a.balance)
        .slice(0, input.limite);
      return {
        numFacturasParciales: facturas.filter(f => f.estadoBruto === 'cobrado_parcial').length,
        totalSaldoPendienteQ: Math.round(parciales.reduce((s, f) => s + f.balance, 0)),
        facturas: parciales.map(f => ({
          noFactura: f.noFactura,
          cliente: nombrePorId.get(f.custId) ?? f.custId,
          totalQ: Math.round(f.total),
          saldoPendienteQ: Math.round(f.balance),
          pctCobrado: f.total > 0 ? Number(((1 - f.balance / f.total) * 100).toFixed(1)) : 0,
          fechaEmision: f.fechaEmision,
          vencida: f.vencida,
          diasVencido: Math.max(0, f.dueAgo),
        })),
      };
    },
  }),

  // ===========================================================================
  // F-036: Anulaciones (solo lectura — la ejecución requiere humano + motivo)
  // ===========================================================================

  getCobrosAnulados: tool({
    description:
      'Cobros que fueron ANULADOS (Estado_Cobro=Anulado) en el período pedido. ' +
      'Útil para auditoría y para detectar patrones (clientes que ' +
      'cancelan mucho, métodos que fallan más). NO se cuentan como ingreso. ' +
      'USAR cuando el usuario pregunte "cuántos cobros anulados tengo este mes", ' +
      '"qué cobros anulé este año", "patrones de anulación".',
    parameters: periodoParams,
    execute: async (input) => {
      const m = meta(input);
      const cobros = await getCobrosCompletos();
      const anulados = cobros.filter(c =>
        c.estadoCobro === 'Anulado' && enRango(c.fechaCobro, m.fecha_desde, m.fecha_hasta),
      );
      return {
        metadata: m,
        numCobrosAnulados: anulados.length,
        montoTotalAnuladoQ: Math.round(anulados.reduce((s, c) => s + c.monto, 0)),
        cobros: anulados.slice(0, 50).map(c => ({
          noFactura: c.noFactura,
          fechaCobro: c.fechaCobro,
          monto: c.monto,
          metodo: c.metodo,
          banco: c.bancoNombre,
          fechaAnulacion: c.fechaAnulacion ?? null,
          motivo: c.motivoAnulacion ?? null,
          anuladoPor: c.anuladoPor ?? null,
        })),
      };
    },
  }),

  getPagosDeudaAnulados: tool({
    description:
      'Pagos a deudas que fueron ANULADOS (Estado_Pago=Anulado). Histórico para auditoría. ' +
      'No se cuentan en Total_Pagado de la deuda — el rollup los ignora porque su Monto_Pago=0. ' +
      'USAR para "pagos anulados este mes", "cuántos pagos he tenido que reversar".',
    parameters: z.object({
      desde: z.string().optional().describe('YYYY-MM-DD inclusive (opcional).'),
      hasta: z.string().optional().describe('YYYY-MM-DD inclusive (opcional).'),
      limite: z.number().int().min(1).max(100).default(50),
    }),
    execute: async (input) => {
      const pagos = await getPagosRecientes(500, { incluirAnulados: true });
      let anulados = pagos.filter(p => p.estadoPago === 'Anulado');
      if (input.desde)  anulados = anulados.filter(p => (p.fechaAnulacion ?? p.fecha) >= input.desde!);
      if (input.hasta)  anulados = anulados.filter(p => (p.fechaAnulacion ?? p.fecha) <= input.hasta!);
      return {
        numPagosAnulados: anulados.length,
        pagos: anulados.slice(0, input.limite).map(p => ({
          deudaNombre: p.deudaNombre,
          acreedor: p.acreedorNombre,
          fechaPago: p.fecha,
          metodo: p.metodo,
          fechaAnulacion: p.fechaAnulacion ?? null,
          motivo: p.motivoAnulacion ?? null,
          anuladoPor: p.anuladoPor ?? null,
        })),
      };
    },
  }),

  getMotivosAnulacion: tool({
    description:
      'Estadística agregada de MOTIVOS de anulación (cobros o pagos). Devuelve los motivos ' +
      'más frecuentes con count para detectar patrones recurrentes (ej. "10 anulaciones por ' +
      '\'cheque devuelto\' este año"). ' +
      'USAR cuando el usuario pregunte "por qué se anulan tantas cosas", "patrón de anulaciones", ' +
      '"qué motivos predominan".',
    parameters: z.object({
      tipo: z.enum(['cobros', 'pagos', 'ambos']).default('ambos'),
      anio: z.number().int().optional().describe('Año (4 dígitos). Si no se pasa, año actual.'),
    }),
    execute: async (input) => {
      const year = input.anio ?? new Date().getFullYear();
      const motivos = new Map<string, { count: number; tipo: 'cobro' | 'pago' }>();

      if (input.tipo === 'cobros' || input.tipo === 'ambos') {
        const cobros = await getCobrosCompletos();
        for (const c of cobros) {
          if (c.estadoCobro !== 'Anulado' || !c.motivoAnulacion) continue;
          const fa = c.fechaAnulacion ?? '';
          if (!fa.startsWith(String(year))) continue;
          const motivo = c.motivoAnulacion.trim().slice(0, 80);
          const existing = motivos.get(motivo);
          if (existing) existing.count += 1;
          else motivos.set(motivo, { count: 1, tipo: 'cobro' });
        }
      }
      if (input.tipo === 'pagos' || input.tipo === 'ambos') {
        const pagos = await getPagosRecientes(500, { incluirAnulados: true });
        for (const p of pagos) {
          if (p.estadoPago !== 'Anulado' || !p.motivoAnulacion) continue;
          const fa = p.fechaAnulacion ?? '';
          if (!fa.startsWith(String(year))) continue;
          // El motivo de pagos viene con prefijo de auditoría; nos quedamos con lo que escribió el humano.
          const limpio = (p.motivoAnulacion.split('\n').pop() ?? '').trim().slice(0, 80);
          if (!limpio) continue;
          const existing = motivos.get(limpio);
          if (existing) existing.count += 1;
          else motivos.set(limpio, { count: 1, tipo: 'pago' });
        }
      }
      const top = [...motivos.entries()]
        .map(([motivo, v]) => ({ motivo, count: v.count, tipo: v.tipo }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 20);
      return { anio: year, tipo: input.tipo, totalMotivosUnicos: motivos.size, top };
    },
  }),

  // ===========================================================================
  // F-037: Planilla y Empleados
  // ===========================================================================

  getKPIsPlanilla: tool({
    description:
      'KPIs agregados de planilla: número de empleados activos/inactivos, costo mensual total ' +
      '(con prestaciones e IGSS patronal), pasivo laboral acumulado desglosado (Bono 14, Aguinaldo, ' +
      'Vacaciones, Indemnización potencial, Salarios pendientes diferidos), proyección del próximo ' +
      'pago de Bono 14, y empleados con datos incompletos. ' +
      'USAR cuando el usuario pregunte "¿cuánto me cuesta la planilla?", "¿cuánto debo en prestaciones?", ' +
      '"¿cuál es mi pasivo laboral total?", "¿cuántos empleados activos tengo?".',
    parameters: z.object({}),
    execute: async () => await getKPIsPlanilla(),
  }),

  getEmpleadoPorNombre: tool({
    description:
      'Datos completos de un empleado por nombre (búsqueda case+acento insensible). ' +
      'Devuelve antigüedad, salario, costo total, prestaciones acumuladas (lo que se le debe HOY), ' +
      'salarios pendientes diferidos, alertas. ' +
      'USAR cuando el usuario pregunte por un empleado específico: "¿cuánto le debo a X?", ' +
      '"¿cuánto lleva X en la empresa?", "datos de X".',
    parameters: z.object({
      nombre: z.string().min(2).describe('Nombre o fragmento del nombre del empleado.'),
    }),
    execute: async (input) => {
      const empleados = await getEmpleados();
      const q = input.nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
      const matches = empleados.filter(e =>
        e.nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q),
      );
      if (matches.length === 0) return { encontrado: false, candidatos: [] };
      if (matches.length > 1) {
        return {
          encontrado: false,
          candidatos: matches.slice(0, 8).map(e => ({ id: e.id, nombre: e.nombre, departamento: e.departamento, status: e.status })),
        };
      }
      const e = matches[0];
      return {
        encontrado: true,
        empleado: {
          nombre: e.nombre,
          status: e.status,
          departamento: e.departamento,
          // F-051.7: empresa empleadora — otra empresa del grupo = intercompany.
          empresaEmpleadora: e.empresaEmpleadora,
          // FIX-HONORARIOS: si es honorarios, costo = solo honorario, sin prestaciones.
          tipoContrato: e.tipoContrato,
          esHonorarios: e.esHonorarios,
          fechaIngreso: e.fechaIngreso,
          antiguedad: e.antiguedad.textoLegible,
          salarioMensual: e.salarioMensual,
          costoTotalMensual: e.costoTotalMensual,
          prestacionesAcumuladas: e.provisionesAcumuladas,
          salariosPendientes: e.salariosPendientes,
          tieneDatosCompletos: e.tieneDatosCompletos,
          alertas: e.alertas,
        },
      };
    },
  }),

  getEmpleadosPorDepartamento: tool({
    description:
      'Lista de empleados activos por departamento, con costo individual y antigüedad. ' +
      'F-051.7: incluye empresa_empleadora — distingue empleados propios de intercompany (otra empresa del grupo). ' +
      'USAR cuando el usuario pregunte "¿quiénes están en X departamento?", "lista de operaciones / ventas / etc".',
    parameters: z.object({
      departamento: z.string().describe('Nombre exacto o parcial del departamento.'),
    }),
    execute: async (input) => {
      const empleados = await getEmpleados();
      const q = input.departamento.toLowerCase();
      const matches = empleados.filter(e => e.status === 'ACTIVO' && e.departamento.toLowerCase().includes(q));
      // F-051.7: desglose por empresa para responder "de los N de operaciones,
      // cuántos son Golden vs intercompany".
      const porEmpresa = new Map<string, number>();
      for (const e of matches) porEmpresa.set(e.empresaEmpleadora, (porEmpresa.get(e.empresaEmpleadora) ?? 0) + 1);
      return {
        departamentoBuscado: input.departamento,
        cantidad: matches.length,
        por_empresa: Object.fromEntries(porEmpresa),
        empleados: matches.map(e => ({
          nombre: e.nombre,
          antiguedad: e.antiguedad.textoLegible,
          salarioMensual: e.salarioMensual,
          costoTotalMensual: e.costoTotalMensual,
          empresaEmpleadora: e.empresaEmpleadora,
        })),
      };
    },
  }),

  getSalariosPendientes: tool({
    description:
      'Empleados con quincenas DIFERIDAS (salarios pendientes). Devuelve cada empleado con la suma ' +
      'pendiente y cantidad de quincenas no pagadas. Esto es PRIORIDAD ALTA por riesgo laboral — ' +
      'salarios no pagados a empleados activos. ' +
      'USAR para "¿a quién le debo salarios?", "¿qué quincenas están pendientes?", ' +
      '"¿cuánto debo en salarios atrasados?".',
    parameters: z.object({}),
    execute: async () => {
      const empleados = await getEmpleados({ conSalariosPendientes: true });
      const total = empleados.reduce((s, e) => s + e.salariosPendientes.total, 0);
      return {
        totalPendiente: Math.round(total),
        numEmpleadosAfectados: empleados.length,
        empleados: empleados.map(e => ({
          nombre: e.nombre,
          departamento: e.departamento,
          empresaEmpleadora: e.empresaEmpleadora,
          salariosPendientesQ: Math.round(e.salariosPendientes.total),
          numQuincenas: e.salariosPendientes.cantidad,
          deudaIds: e.salariosPendientes.deudaIds,
        })),
      };
    },
  }),

  getDatosEmpleadoCompletos: tool({
    description:
      'Detalle COMPLETO de un empleado por ID — incluye composición salarial mensual, todas las ' +
      'provisiones mensuales, provisiones acumuladas al día, salarios pendientes, datos bancarios. ' +
      'USAR cuando ya se identificó el empleado y se necesita información detallada (ej. para calcular ' +
      'liquidación o explicar el costo total).',
    parameters: z.object({
      id: z.string().describe('Record ID del empleado (rec...).'),
    }),
    execute: async (input) => {
      const e = await getEmpleadoPorId(input.id);
      if (!e) return { encontrado: false };
      return { encontrado: true, empleado: e };
    },
  }),

  // ===========================================================================
  // F-038: Planillas quincenales (períodos)
  // ===========================================================================

  getPlanillasRecientes: tool({
    description:
      'Lista los últimos N períodos de planilla (quincenas) con su monto neto total, ' +
      'cantidad de empleados, estado del período (Borrador / Aprobada / En pago / Cerrada) ' +
      'y fechas de aprobación / cierre. ' +
      'USAR para "¿cuál fue la planilla de mayo?", "últimas planillas", "cuánto sale cada quincena".',
    parameters: z.object({
      limite: z.number().int().min(1).max(48).default(6).describe('Cuántos períodos devolver, default 6 (≈3 meses).'),
    }),
    execute: async ({ limite }) => {
      const periodos = await getPeriodos({ estado: 'todos' });
      const top = periodos.slice(0, limite);
      return {
        totalPeriodosDisponibles: periodos.length,
        periodos: top.map(p => ({
          id: p.id,
          nombre: p.nombre,
          quincena: p.quincena,
          mes: p.mes,
          anio: p.anio,
          fechaInicio: p.fechaInicio,
          fechaFin: p.fechaFin,
          estado: p.estado,
          cantidadEmpleados: p.cantidadEmpleados,
          montoNetoTotalQ: Math.round(p.montoTotal),
          aprobadoPor: p.aprobadoPor ?? null,
          fechaAprobacion: p.fechaAprobacion ?? null,
          pagadoPor: p.pagadoPor ?? null,
          fechaCierre: p.fechaCierre ?? null,
        })),
      };
    },
  }),

  getPlanillaActual: tool({
    description:
      'Devuelve el período de planilla "actual" — el más reciente en estado Borrador o En pago. ' +
      'Sirve para "¿qué planilla está activa ahora mismo?", "¿qué quincena estamos pagando?". ' +
      'Si no hay ninguna en esos estados, devuelve ok:false (puede ser que la última esté Aprobada ' +
      'o Cerrada — en ese caso usar getPlanillasRecientes para ver el contexto).',
    parameters: z.object({}),
    execute: async () => {
      const periodos = await getPeriodos({ estado: 'todos' });
      const activa = periodos.find(p => p.estado === 'Borrador' || p.estado === 'En pago');
      if (!activa) {
        return {
          ok: false,
          motivo: 'sin_periodo_activo',
          mensaje: 'No hay períodos en estado Borrador o En pago. Mirá getPlanillasRecientes para ver el último.',
        };
      }
      return {
        ok: true,
        periodo: {
          id: activa.id,
          nombre: activa.nombre,
          quincena: activa.quincena,
          mes: activa.mes,
          anio: activa.anio,
          fechaInicio: activa.fechaInicio,
          fechaFin: activa.fechaFin,
          estado: activa.estado,
          cantidadEmpleados: activa.cantidadEmpleados,
          montoNetoTotalQ: Math.round(activa.montoTotal),
          aprobadoPor: activa.aprobadoPor ?? null,
          fechaAprobacion: activa.fechaAprobacion ?? null,
        },
      };
    },
  }),

  getCostoPlanillaPeriodo: tool({
    description:
      'Desglose económico completo de UNA planilla (período) por ID: ingresos brutos ' +
      '(ordinario + bonificación + extraordinario + comisiones + otros), retenciones ' +
      '(IGSS laboral + ISR + otros descuentos) y neto pagado. También cuenta cuántas líneas ' +
      'están Pagadas, Pendientes y Diferidas. ' +
      'USAR para "desglose de la planilla de [período]", "cuánto se retuvo de IGSS en X quincena", ' +
      '"cuánto se difirió de la planilla de mayo Q2".',
    parameters: z.object({
      periodoId: z.string().describe('Record ID del período (rec...).'),
    }),
    execute: async ({ periodoId }) => {
      const datos = await getPeriodoPorId(periodoId);
      if (!datos) return { ok: false, motivo: 'periodo_no_encontrado' };
      const { periodo, lineas } = datos;
      const sum = (key: keyof typeof lineas[number]) => lineas.reduce((s, l) => s + (l[key] as number), 0);
      const ordinario      = sum('ordinario');
      const bonificacion   = sum('bonificacion');
      const extraordinario = sum('extraordinario');
      const comisiones     = sum('comisiones');
      const otrosIngresos  = sum('otrosIngresos');
      const igss           = sum('igssLaboral');
      const isr            = sum('isr');
      const otrosDesc      = sum('otrosDescuentos');
      const neto           = sum('netoPagar');
      const ingresosBrutos = ordinario + bonificacion + extraordinario + comisiones + otrosIngresos;
      const totalRetenciones = igss + isr + otrosDesc;
      return {
        ok: true,
        periodo: {
          id: periodo.id,
          nombre: periodo.nombre,
          estado: periodo.estado,
          fechaInicio: periodo.fechaInicio,
          fechaFin: periodo.fechaFin,
          cantidadEmpleados: lineas.length,
        },
        ingresos: {
          ordinarioQ:      Math.round(ordinario),
          bonificacionQ:   Math.round(bonificacion),
          extraordinarioQ: Math.round(extraordinario),
          comisionesQ:     Math.round(comisiones),
          otrosIngresosQ:  Math.round(otrosIngresos),
          totalBrutosQ:    Math.round(ingresosBrutos),
        },
        retenciones: {
          igssLaboralQ:    Math.round(igss),
          isrQ:            Math.round(isr),
          otrosDescuentosQ: Math.round(otrosDesc),
          totalQ:          Math.round(totalRetenciones),
        },
        netoPagarQ: Math.round(neto),
        lineas: {
          totales:    lineas.length,
          pagadas:    lineas.filter(l => l.estadoPago === 'Pagado').length,
          pendientes: lineas.filter(l => l.estadoPago === 'Pendiente').length,
          diferidas:  lineas.filter(l => l.estadoPago === 'Diferido').length,
        },
      };
    },
  }),

  getDiferimientosPendientes: tool({
    description:
      'Lista TODAS las líneas de planilla en estado DIFERIDO cuya deuda salarial vinculada ' +
      'NO está liquidada — es decir, salarios prometidos pero todavía no pagados al empleado. ' +
      'Devuelve por empleado: nombre, período, monto neto, deudaId. ' +
      'PRIORIDAD ALTA por riesgo laboral. USAR para "¿qué diferimientos están pendientes?", ' +
      '"¿qué salarios no he pagado aún?".',
    parameters: z.object({}),
    execute: async () => {
      const periodos = await getPeriodos({ estado: 'todos' });
      const deudas = await getDeudas();
      const deudaPorId = new Map(deudas.map(d => [d.id, d]));
      // Por cada período, leemos sus líneas y filtramos Diferido + deuda no liquidada.
      const out: Array<{
        empleadoNombre: string;
        periodoNombre: string;
        periodoId: string;
        montoQ: number;
        deudaId: string | null;
        saldoDeudaQ: number | null;
        estadoDeuda: string | null;
      }> = [];
      for (const p of periodos) {
        const lineas = await getLineasPlanilla(p.id);
        for (const l of lineas) {
          if (l.estadoPago !== 'Diferido') continue;
          const deuda = l.deudaVinculadaId ? deudaPorId.get(l.deudaVinculadaId) : undefined;
          const liquidada = deuda ? /liquidada/i.test(deuda.estadoDeuda) : false;
          // Si tiene deuda y está liquidada, NO la incluyo. Si no tiene deuda vinculada
          // pero está Diferido, igual lo reporto (la línea sigue Diferido hasta confirmación humana).
          if (deuda && liquidada) continue;
          out.push({
            empleadoNombre: l.empleadoNombre || '—',
            periodoNombre: p.nombre,
            periodoId: p.id,
            montoQ: Math.round(l.netoPagar),
            deudaId: l.deudaVinculadaId ?? null,
            saldoDeudaQ: deuda ? Math.round(deuda.saldoPendiente) : null,
            estadoDeuda: deuda ? deuda.estadoDeuda : null,
          });
        }
      }
      const totalQ = out.reduce((s, r) => s + r.montoQ, 0);
      return {
        totalDiferimientos: out.length,
        montoTotalDiferidoQ: totalQ,
        diferimientos: out,
      };
    },
  }),

  // ===========================================================================
  // F-038.4: Pagos PENDIENTES vs DIFERIDOS (vista consolidada cross-período)
  // ===========================================================================

  getPagosPendientes: tool({
    description:
      'Empleados con planilla APROBADA pero pago aún no registrado (fricción de caja TEMPORAL — ' +
      'el dueño va a pagar pronto, NO es deuda formal). Lista cada empleado con departamento, ' +
      'monto neto, período, días desde aprobación y nivel de alerta ' +
      '(normal <5d · amarilla 5-9d · roja 10+d). ' +
      'NO incluye DIFERIDOS (esos son decisión formal de no pagar y ya generaron deuda formal — ' +
      'consultá esas vía getKPIsDeudas categoría empleados). ' +
      'USAR cuando el usuario pregunte "¿quiénes me faltan de pagar?", "¿qué tengo pendiente?", ' +
      '"¿hay planillas atrasadas?".',
    parameters: z.object({}),
    execute: async () => {
      const pendientes = await getPagosPendientes();
      return {
        total: pendientes.length,
        montoTotalQ: Math.round(pendientes.reduce((s, p) => s + p.netoAPagar, 0)),
        empleados: pendientes.map(p => ({
          nombre: p.empleadoNombre,
          departamento: p.departamento,
          netoAPagarQ: Math.round(p.netoAPagar),
          periodo: p.periodoNombre,
          diasPendiente: p.diasPendiente,
          alerta: p.alerta,
        })),
      };
    },
  }),

  getKPIsPagosPendientes: tool({
    description:
      'Resumen consolidado de pagos pendientes a empleados: total esperando, monto total Q, ' +
      'cantidad de alertas amarillas (5-9 días) y rojas (10+ días), promedio de días pendiente, ' +
      'y breakdown por período. ' +
      'USAR para "¿cuánto debo en quincenas no pagadas?", "¿cuántos empleados están esperando?", ' +
      '"¿tengo alertas críticas en planilla?".',
    parameters: z.object({}),
    execute: async () => await getKPIsPagosPendientes(),
  }),

  getPlanillaPorCentroCosto: tool({
    description:
      'F-042: distribución de la planilla MENSUAL agrupada por Centro de Costo (las líneas ' +
      'de negocio de esta empresa). Por cada CC devuelve cantidad ' +
      'de empleados activos, salarios base, prestaciones (IGSS+Bono14+Aguinaldo+Vac+Indem), ' +
      'costo total mensual con prestaciones, costo total anual proyectado (*12) y porcentaje ' +
      'de prestaciones sobre salarios. Ordenado por costoTotalMensual DESC. ' +
      'CRÍTICO para CFO: permite calcular margen real por línea de negocio ' +
      '(facturación CC / planilla CC). ' +
      'USAR cuando el usuario pregunte: "¿cuánto cuesta la planilla de [línea/centro de costo]?", ' +
      '"¿qué centro tiene más costo de planilla?", "¿cómo se reparte la planilla por línea?", ' +
      '"¿cuál es el costo anual de planilla de X?".',
    parameters: z.object({}),
    execute: async () => await getPlanillaPorCentroCosto(),
  }),

  getResumenSalariosPendientesConsolidado: tool({
    description:
      'F-042: resumen CONSOLIDADO de salarios pendientes diferenciando dos buckets distintos: ' +
      '(a) PENDIENTES = planilla aprobada sin pago registrado todavía (fricción TEMPORAL de caja — ' +
      'el dueño todavía piensa pagar, no es deuda formal); ' +
      '(b) DIFERIDOS = decisión formal de no pagar esa quincena, ya generaron deuda en /deudas con ' +
      'Tipo_Documento="Salario Pendiente". Cada bucket trae cantidad, monto total y lista de ' +
      'empleados (con departamento + centro de costo). También expone totalConsolidado = pendientes + diferidos. ' +
      'USAR cuando el usuario pregunte: "¿cuántos salarios pendientes tengo?", "¿qué planillas debo?", ' +
      '"¿cuál es mi exposición total con empleados?", "salarios sin pagar". ' +
      'RESPONDER SIEMPRE diferenciando los dos buckets — son cosas distintas operacionalmente.',
    parameters: z.object({}),
    execute: async () => await getResumenSalariosPendientesConsolidado(),
  }),

  getHistorialEdicionesFactura: tool({
    description:
      'F-044: log de ediciones no-contables de una factura específica (número, fecha emisión, observaciones). ' +
      'Devuelve lista de entradas con timestamp, email del editor y los cambios concretos ("campo: antes → después"). ' +
      'NO incluye anulaciones ni cobros — solo ediciones del módulo F-044. ' +
      'USAR cuando el usuario pregunte: "¿quién editó la factura X?", "¿cuándo se cambió el número?", ' +
      '"¿cuál era el número original?", "¿qué cambios tiene esta factura?". ' +
      'Se pide por NÚMERO DE FACTURA (el que ve el usuario).',
    parameters: z.object({
      noFactura: z.string().describe('Número de la factura, tal como aparece en el sistema.'),
    }),
    execute: async ({ noFactura }) => {
      const nf = noFactura.trim();
      const iguales = (a: string) => a.trim().toLowerCase() === nf.toLowerCase();
      const factura = (await getFacturas()).find(i => iguales(i.noFactura ?? ''));
      if (!factura) return { ok: false, motivo: 'factura_no_encontrada', nota: `No hay ninguna factura con el número ${nf}.` };
      const entradas = await getHistorialEdicionesFactura(factura.id);
      return {
        ok: true,
        noFactura: factura.noFactura,
        fecha: factura.fechaEmision,
        estado: factura.status,
        cantidad: entradas.length,
        entradas,
      };
    },
  }),

  getNotasCreditoFactura: tool({
    description:
      'F-045: lista las notas de crédito vinculadas a una factura específica, con estado, motivo, monto y fechas. ' +
      'NCs activas reducen el saldo cobrable de la factura. ' +
      'USAR cuando el usuario pregunte: "¿qué NCs tiene la factura X?", "¿le emití alguna NC a esta factura?", ' +
      '"¿cuál es el saldo después de NCs?". Requiere el record ID de la factura.',
    parameters: z.object({
      facturaId: z.string().describe('Record ID de la factura (rec...).'),
    }),
    execute: async (input) => {
      const todas = await getNotasCredito();
      const ncs = todas.filter(n => n.facturaId === input.facturaId);
      return {
        facturaId: input.facturaId,
        cantidad: ncs.length,
        notas: ncs.map(n => ({
          numeroNC: n.numeroNC,
          fechaEmision: n.fechaEmision,
          monto: n.monto,
          motivo: n.motivo,
          estado: n.estado,
          emitidaPor: n.emitidaPor,
          aprobadaPor: n.aprobadaPor,
        })),
      };
    },
  }),

  getKPIsNotasCredito: tool({
    description:
      'F-045: KPIs anuales de notas de crédito — total activas del año + monto, pendientes de aprobación + monto, ' +
      'anuladas del año + monto, agrupación por motivo y por cliente (top 10). ' +
      'CRÍTICO para hablar de "facturado neto" = facturado bruto - montoActivasAnio. ' +
      'USAR cuando el usuario pregunte: "¿cuántas NCs emití este año?", "¿cuánto suman las NCs?", ' +
      '"¿cuál es mi facturado neto?", "¿por qué motivo emito más NCs?", "¿qué cliente tiene más NCs?".',
    parameters: z.object({}),
    execute: async () => await getKPIsNotasCredito(),
  }),

  getNotasCreditoPendientesAprobacion: tool({
    description:
      'F-045: NCs en estado "Pendiente Aprobación" (todas las > Q5,000 que esperan aprobación de admin). ' +
      'Solo admin puede aprobarlas — el frontend ya bloquea para otros roles. ' +
      'USAR cuando admin pregunte "¿qué NCs tengo pendientes de aprobar?", "¿hay NCs esperando mi visto bueno?".',
    parameters: z.object({}),
    execute: async () => {
      const ncs = await getNotasCreditoPendientesAprobacion();
      return {
        cantidad: ncs.length,
        montoTotal: ncs.reduce((s, n) => s + n.monto, 0),
        notas: ncs.map(n => ({
          numeroNC: n.numeroNC,
          fechaEmision: n.fechaEmision,
          cliente: n.clienteNombre,
          factura: n.facturaNumero,
          monto: n.monto,
          motivo: n.motivo,
          emitidaPor: n.emitidaPor,
        })),
      };
    },
  }),

  boletasDelEmpleado: tool({
    description:
      'F-047: lista las boletas de pago de un empleado (todas las quincenas Pagadas). Devuelve por boleta: ' +
      'período, fecha de pago, neto y si ya existe el PDF generado (boletaUrl). Acepta opcionalmente un año ' +
      'para filtrar. Útil para: "¿qué boletas tiene Juan este año?", "¿le falta una boleta?", "¿cuánto pagué a X en mayo?".',
    parameters: z.object({
      empleadoId: z.string().describe('Record ID del empleado (rec...).'),
      anio: z.number().int().optional().describe('Año YYYY para filtrar (opcional).'),
    }),
    execute: async (input) => {
      const boletas = await getBoletasDelEmpleado(input.empleadoId, input.anio);
      return {
        empleadoId: input.empleadoId,
        anio: input.anio,
        cantidad: boletas.length,
        conPdf: boletas.filter(b => !!b.boletaUrl).length,
        boletas: boletas.map(b => ({
          periodo: b.periodoNombre,
          fechaPago: b.fechaPago,
          neto: b.netoPagar,
          tienePdf: !!b.boletaUrl,
        })),
      };
    },
  }),

  boletasDelPeriodo: tool({
    description:
      'F-047: estado de generación de boletas para un período de planilla. Devuelve cuántas líneas están Pagadas, ' +
      'cuántas ya tienen boleta PDF, cuántas faltan. Útil para: "¿faltan boletas por generar de la planilla actual?", ' +
      '"¿le emití la boleta a todos?".',
    parameters: z.object({
      periodoId: z.string().describe('Record ID del período de planilla (rec...).'),
    }),
    execute: async (input) => {
      const periodo = await getPeriodoPorId(input.periodoId);
      if (!periodo) return { encontrado: false };
      const pagadas = periodo.lineas.filter(l => l.estadoPago === 'Pagado');
      const conBoleta = pagadas.filter(l => !!l.boletaUrl).length;
      return {
        encontrado: true,
        periodo: periodo.periodo.nombre,
        totalLineas: periodo.lineas.length,
        pagadas: pagadas.length,
        boletasGeneradas: conBoleta,
        boletasFaltantes: pagadas.length - conBoleta,
      };
    },
  }),

  buscarAyuda: tool({
    description:
      'F-046: busca artículos del Centro de Ayuda relevantes a una pregunta del usuario sobre cómo hacer algo ' +
      'en el sistema (emitir NC, registrar cobro, anular factura, qué es un cobro parcial, etc.). ' +
      'Búsqueda full-text sobre título + descripción + contenido, case+accent insensitive. ' +
      'Devuelve los top 3 matches con título, descripción corta y slug (para construir el link /ayuda/[slug]). ' +
      'USAR ANTES de responder con conocimiento propio cuando la pregunta es "cómo se hace X" o "qué es Y" ' +
      'en términos del sistema. Si hay match relevante, mencionar el artículo con su link y dar respuesta breve.',
    parameters: z.object({
      query: z.string().min(2).describe('Pregunta o fragmento del usuario (ej: "cómo emitir NC", "qué es un cobro parcial").'),
    }),
    execute: async (input) => {
      const articulos = await getArticulos({ search: input.query, soloActivos: true });
      const top = articulos.slice(0, 3).map(a => ({
        titulo: a.titulo,
        descripcionCorta: a.descripcionCorta,
        slug: a.slug,
        categoria: a.categoria,
        url: `/ayuda/${a.slug}`,
      }));
      return {
        query: input.query,
        encontrados: top.length,
        articulos: top,
      };
    },
  }),

  facturasInPendientes: tool({
    description:
      'F-049: facturas subidas que aún están en estatus "Pendiente" (esperando revisión humana). ' +
      'Devuelve el conteo + lista breve (top 20 más recientes) con proveedor, NIT, total, fecha y quién las subió. ' +
      'NO incluye las que ya están Validadas ni Anuladas. ' +
      'USAR cuando el usuario pregunte: "¿cuántas facturas tengo pendientes de revisar?", "¿qué facturas subí ayer?", ' +
      '"¿tengo bandeja de gastos por procesar?".',
    parameters: z.object({}),
    execute: async () => {
      const pendientes = await getFacturasIn({ estatus: 'Pendiente' });
      return {
        cantidad: pendientes.length,
        montoTotal: pendientes.reduce((s, f) => s + f.total, 0),
        recientes: pendientes.slice(0, 20).map(f => ({
          proveedor: f.proveedorNombre || f.proveedorNit || '—',
          nit: f.proveedorNit,
          numero: f.numero,
          fechaEmision: f.fechaEmision,
          total: f.total,
          moneda: f.moneda,
          subidoPor: f.subidoPor,
        })),
      };
    },
  }),

  facturasInPorProveedor: tool({
    description:
      'F-049: busca facturas en bandeja por NIT del proveedor. Útil cuando el usuario menciona un proveedor específico. ' +
      'La búsqueda es exacta sobre el NIT normalizado (sin espacios). ' +
      'USAR: "¿qué facturas tengo de Delivery Hero?", "¿le subí algo a [proveedor X]?", ' +
      '"¿cuánto le facturé al NIT 12345?".',
    parameters: z.object({
      nit: z.string().min(2).describe('NIT del proveedor (con o sin guión). Ejemplo: "12345-6" o "12345".'),
    }),
    execute: async (input) => {
      const target = input.nit.replace(/\s+/g, '').toUpperCase();
      const todas = await getFacturasIn();
      const match = todas.filter(f => f.proveedorNit.replace(/\s+/g, '').toUpperCase() === target);
      return {
        nit: input.nit,
        cantidad: match.length,
        montoTotal: match.reduce((s, f) => s + f.total, 0),
        facturas: match.map(f => ({
          proveedor: f.proveedorNombre,
          numero: f.numero,
          fechaEmision: f.fechaEmision,
          total: f.total,
          estatus: f.estatus,
        })),
      };
    },
  }),

  estadisticasUploadMes: tool({
    description:
      'F-049: resumen de captura de facturas del mes (subidas, pendientes, errores frecuentes). ' +
      'Si no se pasa año/mes, usa el mes actual en hora Guatemala. ' +
      'USAR: "¿cómo viene la captura este mes?", "¿cuántas facturas subí en mayo?", ' +
      '"¿qué tan llena está la bandeja?".',
    parameters: z.object({
      anio: z.number().int().optional(),
      mes: z.number().int().min(1).max(12).optional(),
    }),
    execute: async (input) => {
      const kpis = await getKPIsFacturasIn();
      const todas = await getFacturasIn();
      const ahoraISO = new Date().toISOString();
      const anio = input.anio ?? Number(ahoraISO.slice(0, 4));
      const mes = input.mes ?? Number(ahoraISO.slice(5, 7));
      const prefijo = `${anio}-${String(mes).padStart(2, '0')}`;
      const delMes = todas.filter(f => (f.fechaSubida || '').slice(0, 7) === prefijo);

      return {
        anio, mes,
        subidasMes: delMes.length,
        montoTotalMes: delMes.reduce((s, f) => s + f.total, 0),
        pendientesGlobal: kpis.totalPendientes,
        montoPendienteGlobal: kpis.montoTotalPendientes,
        subidores: kpis.porSubidor,
      };
    },
  }),

  gastosDelMes: tool({
    description:
      'F-050: gastos creados (FACTURA_IN ya aprobada) en un mes específico. Sin args, usa mes actual GT. ' +
      'Devuelve cantidad + totalQ + lista breve. Opcionalmente filtra por centro de costo.',
    parameters: z.object({
      anio: z.number().int().optional().describe('Año YYYY. Default mes actual.'),
      mes:  z.number().int().min(1).max(12).optional().describe('Mes 1-12. Default mes actual.'),
      centroCostoId: z.string().optional().describe('Record ID de centro de costo opcional para filtrar.'),
    }),
    execute: async (input) => getGastosDelMes(input.anio, input.mes, input.centroCostoId),
  }),

  gastosPorProveedor: tool({
    description:
      'F-050: cuenta + total acumulado de gastos asociados a un proveedor (NIT exacto, normalizado). ' +
      'USAR cuando el usuario diga "cuánto le he gastado a X" o "qué gastos tengo de [proveedor]".',
    parameters: z.object({
      nit: z.string().min(2).describe('NIT del proveedor con o sin guión.'),
    }),
    execute: async (input) => {
      const prov = await buscarProveedorPorNit(input.nit);
      if (!prov.existe || !prov.recordId) {
        return { encontrado: false, motivo: 'Proveedor no registrado en PROVEEDORES.' };
      }
      const res = await getGastosPorProveedor(prov.recordId);
      return {
        encontrado: true,
        proveedor: { id: prov.recordId, nombre: prov.nombre, nit: input.nit },
        cantidad: res.cantidad,
        totalQ: res.totalQ,
        gastos: res.gastos.slice(0, 30),
      };
    },
  }),

  gastosPorCC: tool({
    description:
      'F-050: total de gasto por centro de costo en un mes (o mes actual si no se pasa). ' +
      'USAR para "cuánto gastó [línea] este mes" o reportes de margen por línea.',
    parameters: z.object({
      centroCostoId: z.string().describe('Record ID del centro de costo (rec...).'),
      anio: z.number().int().optional(),
      mes:  z.number().int().min(1).max(12).optional(),
    }),
    execute: async (input) => getGastosPorCC(input.centroCostoId, input.anio, input.mes),
  }),

  cxpPendientes: tool({
    description:
      'F-050: TODOS los gastos con estado "Por pagar" (cuentas por pagar pendientes). ' +
      'Cantidad + totalQ + lista ordenada por proximidad de vencimiento (vencidas primero). ' +
      'USAR cuando el usuario pregunte "cuánto debo pagar pronto" o "estado de CxP".',
    parameters: z.object({}),
    execute: async () => getCxpPendientes(),
  }),

  cxpVencidas: tool({
    description:
      'F-050: SUBSET de cxpPendientes con fecha_vencimiento ya pasada. URGENTE. ' +
      'USAR cuando el usuario pregunte "qué tengo vencido" o "cuánto estoy en mora".',
    parameters: z.object({}),
    execute: async () => getCxpVencidas(),
  }),

  facturasPendientesRevision: tool({
    description:
      'F-050: conteo de FACTURAS_IN con estatus "Pendiente" (bandeja sin procesar). ' +
      'USAR cuando el usuario pregunte "cuántas facturas debo revisar" o "qué hay en mi bandeja".',
    parameters: z.object({}),
    execute: async () => {
      const pendientes = await getFacturasIn({ estatus: 'Pendiente' });
      return {
        cantidad: pendientes.length,
        montoTotal: pendientes.reduce((s, f) => s + f.total, 0),
      };
    },
  }),

  // ===========================================================================
  // F-051 — Centro de Pagos & Cash-Flow Planner (READ-ONLY)
  // ===========================================================================

  flujoProyectado: tool({
    description:
      'F-051: resumen del flujo de caja proyectado en N días (default 60). Devuelve egresos/ingresos del horizonte, punto crítico (día con saldo mínimo y si será negativo) y conteo de eventos por fuente. ' +
      'USAR cuando el usuario pregunte "¿me alcanza para X?", "¿cómo viene el mes?" en términos de caja, "¿voy a quedar sin plata?", "¿cuánto necesito en los próximos N días?".',
    parameters: z.object({
      dias: z.number().int().positive().max(180).default(60).describe('Horizonte en días desde hoy. 30/60/90 son los valores estándar.'),
      saldoInicial: z.number().default(0).describe('Saldo de caja inicial en GTQ. 0 si no se conoce.'),
    }),
    execute: async ({ dias, saldoInicial }) => {
      const proy = await construirFlujo({ horizonteDias: dias, saldoInicial });
      const porFuente = new Map<string, { eventos: number; montoQ: number }>();
      for (const d of proy.dias) {
        for (const ev of d.eventos) {
          const key = ev.fuente;
          const bucket = porFuente.get(key) ?? { eventos: 0, montoQ: 0 };
          bucket.eventos += 1;
          bucket.montoQ += ev.monto;
          porFuente.set(key, bucket);
        }
      }
      return {
        horizonte_dias: dias,
        fecha_desde: proy.fechaDesde,
        fecha_hasta: proy.fechaHasta,
        saldo_inicial_Q: saldoInicial,
        egresos_totales_Q: Math.round(proy.totalEgresos),
        ingresos_totales_Q: Math.round(proy.totalIngresos),
        neto_proyectado_Q: Math.round(proy.totalIngresos - proy.totalEgresos),
        punto_critico: proy.puntoCritico ? {
          fecha: proy.puntoCritico.fecha,
          saldo_proyectado_Q: Math.round(proy.puntoCritico.saldoProyectado),
          sera_negativo: proy.puntoCritico.seraNegativo,
        } : null,
        dias_con_eventos: proy.dias.length,
        por_fuente: Object.fromEntries(
          [...porFuente.entries()].map(([k, v]) => [k, { eventos: v.eventos, monto_Q: Math.round(v.montoQ) }]),
        ),
      };
    },
  }),

  pagosDeLaSemana: tool({
    description:
      'F-051: eventos del cash-flow planner en los próximos 7 días, ordenados por fecha y prioridad. Incluye egresos (CxP, deudas, obligaciones recurrentes, planilla) e ingresos esperados (cobros). ' +
      'USAR cuando el usuario pregunte "qué tengo que pagar esta semana", "qué se viene en los próximos días", "cobros próximos".',
    parameters: z.object({}),
    execute: async () => {
      const proy = await construirFlujo({ horizonteDias: 7, saldoInicial: 0 });
      const eventos: Array<Record<string, unknown>> = [];
      for (const d of proy.dias) {
        for (const ev of d.eventos) {
          eventos.push({
            fecha: ev.fecha,
            tipo: ev.tipo,
            fuente: ev.fuente,
            descripcion: ev.descripcion,
            monto_Q: Math.round(ev.monto),
            prioridad: ev.prioridad,
            es_estimado: ev.esEstimado,
            fecha_ajustada: ev.fechaAjustada ?? false,
          });
        }
      }
      const egresos = eventos.filter(e => e.tipo === 'egreso');
      const ingresos = eventos.filter(e => e.tipo === 'ingreso');
      return {
        horizonte_dias: 7,
        fecha_desde: proy.fechaDesde,
        fecha_hasta: proy.fechaHasta,
        total_eventos: eventos.length,
        egresos_Q: Math.round(egresos.reduce((s, e) => s + (e.monto_Q as number), 0)),
        ingresos_Q: Math.round(ingresos.reduce((s, e) => s + (e.monto_Q as number), 0)),
        eventos,
      };
    },
  }),

  obligacionesRecurrentes: tool({
    description:
      'F-051: lista las OBLIGACIONES_RECURRENTES activas con su monto mensual equivalente. ' +
      'F-051.6: incluye desglose por empresa (por_cuenta_de): la empresa propia vs. intercompany (otras del grupo). ' +
      'Los pagos intercompany SALEN de la caja de Golden pero contablemente no son gasto propio. ' +
      'USAR cuando el usuario pregunte "cuáles son mis gastos fijos", "cuánto pago mensualmente recurrente", "qué tengo configurado como recurrente", "cuánto sale a [otra empresa del grupo]".',
    parameters: z.object({}),
    execute: async () => {
      const todas = await getObligacionesRecurrentes(false);
      const activas = todas.filter(o => o.activo);
      const factorMensual = (f: string): number => {
        if (f === 'Quincenal')  return 2;
        if (f === 'Mensual')    return 1;
        if (f === 'Bimestral')  return 0.5;
        if (f === 'Trimestral') return 1 / 3;
        if (f === 'Anual')      return 1 / 12;
        return 1;
      };
      const totalMensual = activas.reduce((s, o) => s + o.montoEstimado * factorMensual(o.frecuencia), 0);

      // F-051.6: desglose por empresa.
      const porEmpresa = new Map<string, { cantidad: number; mensual_Q: number }>();
      for (const o of activas) {
        const k = o.porCuentaDe;
        const b = porEmpresa.get(k) ?? { cantidad: 0, mensual_Q: 0 };
        b.cantidad += 1;
        b.mensual_Q += o.montoEstimado * factorMensual(o.frecuencia);
        porEmpresa.set(k, b);
      }
      const desgloseEmpresa = [...porEmpresa.entries()]
        .map(([empresa, v]) => ({
          empresa,
          cantidad: v.cantidad,
          mensual_Q: Math.round(v.mensual_Q),
          es_intercompany: empresa !== EMPRESA_EMPLEADORA_DEFAULT && empresa !== 'Otra',
        }))
        .sort((a, b) => b.mensual_Q - a.mensual_Q);

      return {
        cantidad_total: todas.length,
        cantidad_activas: activas.length,
        total_mensual_Q: Math.round(totalMensual),
        por_empresa: desgloseEmpresa,
        obligaciones: activas.map(o => ({
          nombre: o.nombre,
          tipo: o.tipo,
          monto_Q: o.montoEstimado,
          dia_pago: o.diaPago,
          frecuencia: o.frecuencia,
          prioridad: o.prioridad,
          por_cuenta_de: o.porCuentaDe,
          mensual_equivalente_Q: Math.round(o.montoEstimado * factorMensual(o.frecuencia)),
        })),
      };
    },
  }),

  topClientesDelMes: tool({
    description:
      'F-BF-002b: ranking de clientes por facturación de un mes específico (YYYY-MM). ' +
      'Excluye facturas ANULADO y REFACTURADO. Devuelve top N con monto Q, ' +
      '% del total del mes y cantidad de facturas. ' +
      'Usar SOLO si el usuario menciona un mes exacto. Para rangos de varios meses, trimestres, ' +
      'YTD o cualquier período no-mensual, usar topClientes(desde, hasta) en su lugar.',
    parameters: z.object({
      mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe('Mes en formato YYYY-MM (ej: "2026-05").'),
      topN: z.number().int().positive().max(20).default(5),
    }),
    execute: async ({ mes, topN }) => {
      const [livianas, clientes] = await Promise.all([
        getFacturasLiviano({ mes }),
        getClientes(),
      ]);
      const r = computeTopClientesDelMes(livianas, clientes, topN);
      let calendario: Record<string, unknown> | undefined;
      if (mes === mesEnCurso()) {
        const c = await cargarCalendario();
        calendario = { ...c.bloque, top_mes_anterior: await topMesAnterior(c.v, topN) };
      }
      return {
        mes,
        ...(calendario ? { contexto_calendario: calendario } : {}),
        mes_legible: etiquetaMes(mes),
        total_mes_Q: Math.round(r.totalMesQ),
        cantidad_facturas: r.cantidadFacturas,
        top: r.items.map(c => ({
          cliente: c.nombre,
          monto_Q: Math.round(c.montoQ),
          num_facturas: c.numFacturas,
          pct_del_mes: Number(c.porcentaje.toFixed(1)),
        })),
      };
    },
  }),

  topClientes: tool({
    description:
      'F-BF-002c/d: ranking de clientes por facturación en un RANGO arbitrario [desde, hasta] ' +
      '(ambos YYYY-MM-DD, inclusive). Excluye facturas ANULADO y REFACTURADO del cálculo, ' +
      'pero reporta `num_anuladas` aparte. ' +
      '\n\nF-BF-002d — filtro por LÍNEA DE NEGOCIO (centro de costo): si el usuario menciona una ' +
      'o más líneas (las activas de esta empresa), pasar `lineas`. ' +
      'Match parcial sin acentos contra los nombres de los CCs de la base. ' +
      'Si se pasan VARIAS líneas, se devuelve un ranking ' +
      'POR CADA línea (no mezclado), cada uno con su total y top. Una factura multi-servicio ' +
      'aporta SOLO la porción correspondiente a cada CC (no su TOTAL completo). ' +
      'Si alguna línea no matchea, se devuelve `lineas_no_resueltas` con candidatos. ' +
      '\n\nUSAR para "top 5 del último trimestre", "mejores clientes en [línea]", ' +
      '"top 3 en [línea A] y [línea B] de mayo". Para un solo mes exacto SIN línea, ' +
      'usar topClientesDelMes. Para "¿quién facturó MENOS?" pasar orden="asc". ' +
      'Si el rango es el mes en curso, la respuesta trae contexto_calendario con el top del mes anterior.',
    parameters: z.object({
      desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Fecha inicial inclusive YYYY-MM-DD.'),
      hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Fecha final inclusive YYYY-MM-DD.'),
      limite: z.number().int().positive().max(10).default(5).describe('Cantidad de clientes top a devolver (1-10).'),
      lineas: z.array(z.string().min(2)).optional()
        .describe('F-BF-002d: nombres de líneas de negocio a filtrar (centros de costo). Si se omite, agrega todas las líneas.'),
      orden: z.enum(['desc', 'asc']).default('desc')
        .describe('desc = quién facturó MÁS (default). asc = quién facturó MENOS: ordena de menor a mayor entre los clientes que SÍ facturaron en el rango (los que facturaron 0 no aparecen — aclaralo).'),
    }),
    execute: async ({ desde, hasta, limite, lineas, orden }) => {
      if (desde > hasta) return { ok: false, error: 'desde > hasta', rango: { desde, hasta } };
      let calendario: Record<string, unknown> | undefined;
      if (esRangoMesEnCurso(desde, hasta)) {
        const c = await cargarCalendario();
        calendario = { ...c.bloque, top_mes_anterior: await topMesAnterior(c.v, limite, orden) };
      }

      const [livianas, clientes, centros] = await Promise.all([
        getFacturasLiviano({ desde, hasta }),
        getClientes(),
        getCentrosCosto(),
      ]);

      // F-BF-002d: sin `lineas` el comportamiento es el de antes (un solo ranking).
      if (!lineas || lineas.length === 0) {
        const r = computeTopClientesRango(livianas, clientes, limite, undefined, orden);
        return {
          rango: { desde, hasta },
          orden,
          ...(calendario ? { contexto_calendario: calendario } : {}),
          total_facturado_rango_Q: Math.round(r.totalFacturadoRango),
          num_facturas_validas:    r.numFacturasValidas,
          num_anuladas:            r.numAnuladas,
          top: r.items.map(c => ({
            cliente:       c.nombre,
            monto_Q:       Math.round(c.montoQ),
            num_facturas:  c.numFacturas,
            pct_del_rango: Number(c.porcentaje.toFixed(1)),
          })),
        };
      }

      // Resolver nombres → IDs.
      const res = resolverLineasNegocio(lineas, centros);
      const noResueltas = res.porInput.filter(p => !p.ok);

      // Si NINGUNA matcheó, no podemos calcular nada útil: devolver las disponibles.
      if (res.centroCostoIds.length === 0) {
        return {
          ok: false,
          motivo: 'lineas_no_resueltas',
          rango: { desde, hasta },
          lineas_no_resueltas: noResueltas.map(p => ({ input: p.input, candidatos: p.candidatos })),
          lineas_disponibles:  res.disponibles,
        };
      }

      // Un ranking por línea matched. Cada uno con su total/top propios.
      const matched = res.porInput.filter(p => p.ok);
      const rankings = matched.map(line => {
        const r = computeTopClientesRango(livianas, clientes, limite, [line.centroCostoId], orden);
        return {
          linea:                   line.centroCostoNombre,
          centroCostoId:           line.centroCostoId,
          total_facturado_linea_Q: Math.round(r.totalFacturadoRango),
          num_facturas_validas:    r.numFacturasValidas,
          num_anuladas:            r.numAnuladas,
          top: r.items.map(c => ({
            cliente:       c.nombre,
            monto_Q:       Math.round(c.montoQ),
            num_facturas:  c.numFacturas,
            pct_de_linea:  Number(c.porcentaje.toFixed(1)),
          })),
        };
      });

      return {
        rango: { desde, hasta },
        orden,
        ...(calendario ? { contexto_calendario: calendario } : {}),
        lineas: matched.map(p => p.centroCostoNombre),
        rankings,
        lineas_no_resueltas: noResueltas.length > 0
          ? noResueltas.map(p => ({ input: p.input, candidatos: p.candidatos }))
          : undefined,
      };
    },
  }),

  facturadoCliente: tool({
    description:
      'F-BF-002c/d: cuánto se facturó a un cliente específico en un rango [desde, hasta]. ' +
      'Match parcial case-insensitive sobre el nombre (quita acentos). ' +
      'Si el match es ambiguo, devuelve la lista de candidatos para que el usuario desambigüe. ' +
      'Excluye anuladas/refacturadas del total pero reporta cuántas hubo. ' +
      '\n\nF-BF-002d — `lineas` opcional: filtrar a una o varias líneas de negocio ' +
      '(centros de costo). Si se pasa, suma SOLO la porción correspondiente a esos CCs. ' +
      'USAR para "¿cuánto le facturamos a X en abril?", "facturación de X YTD", ' +
      '"¿qué le emitimos a X en [línea] este año?". Devuelve también `ultima_factura` (número, fecha y monto de la ' +
      'última factura válida del cliente en TODA su historia) — usarla para "¿cuándo fue la última factura de X?".',
    parameters: z.object({
      nombreCliente: z.string().min(2).describe('Nombre o fragmento del cliente.'),
      desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      lineas: z.array(z.string().min(2)).optional()
        .describe('F-BF-002d: nombres de líneas de negocio a filtrar (centros de costo).'),
    }),
    execute: async ({ nombreCliente, desde, hasta, lineas }) => {
      if (desde > hasta) return { ok: false, error: 'desde > hasta', rango: { desde, hasta } };

      const clientes = await getClientes();
      const m = resolverClienteAmbiguo(nombreCliente, clientes);
      if (!m.id) {
        return {
          ok: false,
          motivo: m.candidatos.length === 0 ? 'cliente_no_encontrado' : 'multiples_candidatos',
          candidatos: m.candidatos,
        };
      }

      const [livianas, centros] = await Promise.all([
        getFacturasLiviano({ desde, hasta }),
        lineas && lineas.length > 0 ? getCentrosCosto() : Promise.resolve([]),
      ]);

      let centroCostoIds: string[] | undefined;
      let lineas_resueltas: string[] | undefined;
      let lineas_no_resueltas: Array<{ input: string; candidatos: Array<{ id: string; nombre: string }> }> | undefined;
      if (lineas && lineas.length > 0) {
        const res = resolverLineasNegocio(lineas, centros);
        if (res.centroCostoIds.length === 0) {
          return {
            ok: false,
            motivo: 'lineas_no_resueltas',
            rango: { desde, hasta },
            lineas_no_resueltas: res.porInput.filter(p => !p.ok).map(p => ({ input: p.input, candidatos: p.candidatos })),
            lineas_disponibles:  res.disponibles,
          };
        }
        centroCostoIds = res.centroCostoIds;
        lineas_resueltas = res.porInput.filter(p => p.ok).map(p => (p as { centroCostoNombre: string }).centroCostoNombre);
        const noRes = res.porInput.filter(p => !p.ok);
        lineas_no_resueltas = noRes.length > 0
          ? noRes.map(p => ({ input: p.input, candidatos: p.candidatos }))
          : undefined;
      }

      const r = resumenFacturadoCliente(m.id, livianas, centroCostoIds);
      return {
        ok: true,
        cliente: { id: m.id, nombre: m.nombreEncontrado },
        ultima_factura: await ultimaFacturaCliente(m.id),
        rango: { desde, hasta },
        lineas: lineas_resueltas,
        monto_Q:       Math.round(r.montoQ),
        num_facturas:  r.numFacturas,
        num_anuladas:  r.numAnuladas,
        lineas_no_resueltas,
      };
    },
  }),

  getPresupuestoVsReal: tool({
    description:
      'PRESUPUESTO: compara el presupuesto APROBADO del año contra el real del Estado de Resultados (mismas líneas del ER × centro × mes). ' +
      'Devuelve presupuestado, real, variación y % de ejecución por línea y subtotales (Utilidad Bruta, EBITDA, Operativa, Neta), ' +
      'las líneas en SOBREGIRO (costo/gasto con real por encima del presupuesto) y el cumplimiento de la utilidad comprometida. ' +
      'USAR para "¿cómo voy vs presupuesto (este mes / en el año)?", "¿en qué me pasé del presupuesto?", "¿voy a cumplir la utilidad del año?". ' +
      'Si no hay presupuesto aprobado para el año, la tool lo dice: NUNCA inventes una base. ' +
      'En ingresos/utilidades quedar debajo es malo; en costos/gastos pasarse es malo.',
    parameters: z.object({
      periodo: z.enum(['mes_actual', 'ytd', 'rango']).default('ytd').describe('mes_actual = el mes en curso; ytd = enero al mes en curso; rango = mesDesde..mesHasta.'),
      anio: z.number().int().min(2024).max(2100).optional().describe('Año del presupuesto (default: el año en curso).'),
      mesDesde: z.number().int().min(1).max(12).optional(),
      mesHasta: z.number().int().min(1).max(12).optional(),
      linea: z.string().optional().describe('Fragmento del nombre de una línea del ER (ej. "administracion", "reclutamiento").'),
      centro: z.string().optional().describe('Fragmento del nombre de un centro de costo. Sin centro = consolidado.'),
    }),
    execute: async ({ periodo, anio, mesDesde, mesHasta, linea, centro }) => {
      const hoy = obtenerFechaHoyGuatemala();
      const a = anio ?? Number(hoy.slice(0, 4));
      if (!(await presupuestoDisponible())) return { ok: false, motivo: 'modulo_no_instalado', mensaje: 'El módulo de presupuesto todavía no está instalado en esta base.' };
      const cab = await getPresupuestoAprobado(a);
      if (!cab) {
        const borradores = (await listarPresupuestos()).filter(p => p.anio === a && p.estado === 'Borrador').length;
        return { ok: false, motivo: 'sin_presupuesto_aprobado', mensaje: `Todavía no hay presupuesto aprobado para ${a}.${borradores ? ` Hay ${borradores} borrador(es) sin aprobar.` : ''}`, anio: a };
      }
      const p = await getPresupuesto(cab.id);
      if (!p) return { ok: false, motivo: 'no_encontrado' };
      const real = await getReal(a, p.est);
      const corte = mesDeCorte(a, hoy);
      const meses = periodo === 'mes_actual' ? (corte ? [corte] : [])
        : periodo === 'rango' ? mesesHasta(mesHasta ?? corte).filter(m => m >= (mesDesde ?? 1))
        : mesesHasta(corte);
      const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const c = centro ? p.est.centros.find(x => norm(x.nombre).includes(norm(centro))) : undefined;
      if (centro && !c) return { ok: false, motivo: 'centro_no_encontrado', centros: p.est.centros.map(x => x.nombre) };
      const filtro = { centroId: c?.id ?? TODOS, meses };
      const filas = comparativo(p.est.lineas, p.celdas, real, filtro);
      const lineaSel = linea ? filas.filter(f => norm(f.nombre).includes(norm(linea))) : null;
      if (linea && lineaSel!.length === 0) return { ok: false, motivo: 'linea_no_encontrada', lineas: p.est.lineas.map(l => l.nombre) };
      const ap = agregadosJunta(p.est.lineas, sumarCeldas(p.celdas, filtro));
      const ar = agregadosJunta(p.est.lineas, realVista(p.est.lineas, real, filtro));
      const anual = agregadosJunta(p.est.lineas, sumarCeldas(p.celdas, { centroId: filtro.centroId, meses: TODOS_LOS_MESES }));
      const r0 = (n: number) => Math.round(n);
      return {
        ok: true,
        presupuesto: { nombre: cab.nombre, anio: a, aprobado_por: cab.aprobadoPor, aprobado_en: cab.aprobadoEn },
        alcance: { centro: c?.nombre ?? 'consolidado', meses: meses.map(m => MESES_CORTOS[m - 1]) },
        contexto_calendario: {
          hoy,
          mes_de_corte: corte,
          meses_transcurridos_del_anio: corte,
          anio_empezo: corte > 0,
          nota: corte === 0 ? `${a} todavía no empieza: no hay real; solo el presupuesto.`
            : corte <= 2 ? `El año apenas arranca (mes ${corte} de 12): un % de ejecución bajo es normal; compará contra lo presupuestado a la fecha, no contra el anual.`
            : `Mes ${corte} de 12 (${MESES_CORTOS[corte - 1]} en curso, no cerrado).`,
        },
        totales_periodo: {
          presupuesto: { ingresos: r0(ap.ingresos), costos: r0(ap.costos), gastos: r0(ap.gastos), utilidad_neta: r0(ap.utilidad) },
          real: { ingresos: r0(ar.ingresos), costos: r0(ar.costos), gastos: r0(ar.gastos), utilidad_neta: r0(ar.utilidad) },
        },
        utilidad: {
          comprometida_en_el_anio: r0(anual.utilidad),
          presupuestada_al_periodo: r0(ap.utilidad),
          real_al_periodo: r0(ar.utilidad),
          cumplimiento_pct: Math.abs(ap.utilidad) > 0.5 ? Number(((ar.utilidad / ap.utilidad) * 100).toFixed(1)) : null,
        },
        sobregiros: filas.filter(f => f.sobregiro).map(f => ({ linea: f.nombre, presupuesto: r0(f.presupuesto), real: r0(f.real), exceso: r0(f.variacion) })),
        lineas: (lineaSel ?? filas).map(f => ({
          linea: f.nombre, tipo: f.clase, presupuesto: r0(f.presupuesto), real: r0(f.real), variacion: r0(f.variacion),
          ejecucion_pct: f.ejecucionPct, a_favor: f.favorable, sobregiro: f.sobregiro,
        })),
        fuente_real: real.numPartidas === 0 ? `El Estado de Resultados de ${a} no tiene partidas contabilizadas: el real está en cero (decilo así, no como "0% ejecutado" a secas).` : 'Estado de Resultados (libro diario).',
      };
    },
  }),

  getEstadoResultados: tool({
    description:
      'F-058: Estado de Resultados de un mes específico, calculado desde PARTIDAS reales del libro diario. ' +
      'Devuelve las líneas principales con su monto del mes, mes anterior y YTD, los subtotales clave ' +
      '(Ingresos Netos, Utilidad Bruta, EBITDA, Utilidad Operativa, Utilidad Neta), los márgenes ' +
      '(bruto %, operativo %, neto %) y el control de balance de comprobación (Σdebe = Σhaber). ' +
      '\n\nModo "fiscal" (default) incluye todas las partidas (lo que ve SAT). ' +
      'Modo "operativo" excluye partidas cuyo gasto tiene TIPO_OPERATIVO="No Operativo" — ' +
      'mejor lente para el desempeño del giro real. La diferencia entre ambos = Σ gastos No Operativo del mes. ' +
      '\n\n`centroCostoId` opcional filtra a una línea de negocio específica (cualquiera de las activas de esta empresa). ' +
      'USAR para "¿cómo cerró el ER de mayo?", "margen operativo de [línea]", ' +
      '"compará la utilidad neta de abril vs marzo", "¿cuál es mi EBITDA YTD?".',
    parameters: z.object({
      periodo: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .describe('Mes en formato YYYY-MM (ej: "2026-05").'),
      modo: z.enum(['fiscal', 'operativo']).default('fiscal')
        .describe('"operativo" excluye gastos No Operativo; "fiscal" incluye todo.'),
      centroCostoId: z.string().optional()
        .describe('record-id del CENTRO_COSTO para filtrar (línea de negocio). Si no viene, todas las líneas.'),
    }),
    execute: async ({ periodo, modo, centroCostoId }) => {
      const er = await generarEstadoResultados({ periodo, modo, centroCostoId });
      return {
        periodo: er.periodo,
        periodo_anterior: er.periodoAnterior,
        modo: er.modo,
        centro_costo_id: er.centroCostoId ?? null,
        margenes: {
          margen_bruto_pct:     er.margenes.brutoPct,
          margen_operativo_pct: er.margenes.operativoPct,
          margen_neto_pct:      er.margenes.netoPct,
        },
        control: {
          total_debe_Q:  Math.round(er.control.totalDebe),
          total_haber_Q: Math.round(er.control.totalHaber),
          cuadra:        er.control.cuadra,
          diferencia_Q:  Math.round(er.control.diferencia),
        },
        conteos: er.conteos,
        advertencias: er.advertencias,
        // Solo enviamos las líneas con monto > 0 en alguna columna para
        // ahorrar tokens; las líneas en cero no aportan al análisis.
        lineas: er.lineas
          .filter(l => l.mes !== 0 || l.mesAnterior !== 0 || l.ytd !== 0)
          .map(l => ({
            linea:           l.nombre,
            tipo:            l.tipo,
            orden:           l.orden,
            mes_Q:           Math.round(l.mes),
            mes_anterior_Q:  Math.round(l.mesAnterior),
            ytd_Q:           Math.round(l.ytd),
            variacion_Q:     Math.round(l.variacion),
            variacion_pct:   l.variacionPct,
          })),
      };
    },
  }),

  getBalanceGeneral: tool({
    description:
      'F-059: Balance General al CIERRE de un mes específico, construido desde PARTIDAS reales del libro diario. ' +
      'A diferencia del ER (que mide flujo), el Balance es una FOTO: saldo acumulado desde el inicio del libro ' +
      'hasta el corte. Devuelve totales (Activo, Pasivo, Capital, Pasivo+Capital), si la ecuación contable cuadra ' +
      '(Activo = Pasivo + Capital con tolerancia 0.01), si el balance de comprobación cuadra (Σdebe = Σhaber) y ' +
      'ratios básicos (liquidez corriente = Activo Corriente / Pasivo Corriente; endeudamiento = Pasivo / Activo). ' +
      '\n\nEl "Resultado del Ejercicio" del balance es la Utilidad Neta YTD del ER del mismo corte — es la pieza ' +
      'que conecta los dos estados; el motor la importa solo, no hay que pedir el ER aparte. ' +
      '\n\n`centroCostoId` opcional filtra a una línea de negocio. ' +
      'USAR para "¿cómo está el balance al cierre de mayo?", "¿cuál es mi liquidez?", "¿endeudamiento al corte?", ' +
      '"¿el activo cuadra con pasivo + capital?".',
    parameters: z.object({
      periodoCorte: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .describe('Mes de corte en formato YYYY-MM (ej: "2026-05"). El balance acumula HASTA fin de ese mes inclusive.'),
      centroCostoId: z.string().optional()
        .describe('record-id de CENTRO_COSTO para filtrar a una línea de negocio.'),
    }),
    execute: async ({ periodoCorte, centroCostoId }) => {
      const bg = await generarBalanceGeneral({ periodoCorte, centroCostoId });

      // Ratios — recalculamos a partir de los totales devueltos por el motor
      // (más simple que duplicar lookups por nombre acá).
      const liquidez = (() => {
        const ac = lineaPorNombre(bg.lineas, 'activo corriente');
        const pc = lineaPorNombre(bg.lineas, 'pasivo corriente');
        return (pc != null && Math.abs(pc) > 0.01 && ac != null)
          ? Math.round((ac / pc) * 100) / 100
          : null;
      })();
      const endeudamiento = bg.subtotales.totalActivo && Math.abs(bg.subtotales.totalActivo) > 0.01
        ? Math.round((bg.subtotales.totalPasivo / bg.subtotales.totalActivo) * 10000) / 100
        : null;

      return {
        periodo_corte: bg.periodoCorte,
        periodo_anterior: bg.periodoAnterior,
        centro_costo_id: bg.centroCostoId ?? null,
        subtotales: {
          total_activo_Q:           Math.round(bg.subtotales.totalActivo),
          total_pasivo_Q:           Math.round(bg.subtotales.totalPasivo),
          total_capital_Q:          Math.round(bg.subtotales.totalCapital),
          total_pasivo_capital_Q:   Math.round(bg.subtotales.totalPasivoCapital),
          resultado_ejercicio_ytd_Q: Math.round(bg.subtotales.resultadoEjercicio),
        },
        ecuacion: {
          cuadra:       bg.ecuacion.cuadra,
          diferencia_Q: Math.round(bg.ecuacion.diferencia),
        },
        comprobacion: {
          total_debe_Q:  Math.round(bg.comprobacion.totalDebe),
          total_haber_Q: Math.round(bg.comprobacion.totalHaber),
          cuadra:        bg.comprobacion.cuadra,
          diferencia_Q:  Math.round(bg.comprobacion.diferencia),
        },
        ratios: {
          liquidez_corriente: liquidez,
          endeudamiento_pct:  endeudamiento,
        },
        conteos: bg.conteos,
        advertencias: bg.advertencias,
        // Solo líneas con monto > 0 en alguna columna para ahorrar tokens.
        lineas: bg.lineas
          .filter(l => l.monto !== 0 || l.montoAnterior !== 0)
          .map(l => ({
            linea:           l.nombre,
            tipo:            l.tipo,
            orden:           l.orden,
            corte_Q:         Math.round(l.monto),
            cierre_anterior_Q: Math.round(l.montoAnterior),
            variacion_Q:     Math.round(l.variacion),
            variacion_pct:   l.variacionPct,
          })),
      };
    },
  }),

  getDepreciacionMes: tool({
    description:
      'F-057: depreciación mensual lineal calculada desde ACTIVOS_FIJOS. ' +
      'Devuelve la cuota total contable del mes, la cuota fiscal (si tasas están cargadas), ' +
      'el número de activos depreciándose, los totalmente depreciados, y advertencias relevantes ' +
      '(tasa fiscal pendiente del contador, idempotencia si el mes ya fue depreciado, etc.). ' +
      '\n\nEsta cuota alimenta la línea "Depreciación y Amortización" del ER del período (orden 260) ' +
      'y la cuenta de depreciación acumulada del Balance (contra-activo). ' +
      '\n\nIMPORTANTE: la GENERACIÓN del asiento está detrás de un flag — el motor calcula y ' +
      'reporta, pero NADIE escribe a libros hasta que el contador valide las tasas Ley ISR y la ' +
      'estructura del asiento. ' +
      'USAR para "¿cuánto deprecio este mes?", "¿qué activos llegan a tope?", "¿cuál es la ' +
      'depreciación fiscal vs contable?".',
    parameters: z.object({
      periodo: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .describe('Mes en formato YYYY-MM (ej: "2026-05").'),
    }),
    execute: async ({ periodo }) => {
      const dep = await calcularDepreciacionMes({ periodo });
      return {
        periodo: dep.periodo,
        fecha_asiento: dep.fechaAsiento,
        generacion_habilitada: GENERAR_ASIENTO_DEPRECIACION,
        ya_generado_en_periodo: dep.yaGeneradoEnPeriodo,
        cuota_contable_total_Q: Math.round(dep.cuotaTotalQ),
        cuota_fiscal_total_Q:   Math.round(dep.cuotaFiscalTotalQ),
        activos_depreciando:        dep.activosDepreciando,
        activos_totalmente_depreciados: dep.activosTotalmenteDepreciados,
        asiento_balanceado: dep.balanceado,
        advertencias: dep.advertencias,
        // Activos que aportan cuota > 0 (lo relevante para análisis).
        activos: dep.activos
          .filter(a => a.cuotaMes > 0 || a.llegaAlTope)
          .map(a => ({
            nombre:                a.nombre,
            categoria:             a.categoria,
            cuota_mes_Q:           Math.round(a.cuotaMes),
            cuota_fiscal_mes_Q:    a.cuotaFiscalMes == null ? null : Math.round(a.cuotaFiscalMes),
            deprec_acum_antes_Q:   Math.round(a.depreciacionAcumuladaAntes),
            deprec_acum_despues_Q: Math.round(a.depreciacionAcumuladaDespues),
            valor_libros_Q:        Math.round(a.valorEnLibrosDespues),
            llega_al_tope:         a.llegaAlTope,
          })),
      };
    },
  }),

  getPorEtiqueta: tool({
    description:
      'F-ETIQUETAS: etiquetas de documentos (metadata libre, SIN efecto contable) que marcan ' +
      'facturas emitidas Y gastos — ej. "iglesia", "donación", "proyecto X". ' +
      'Sin parámetro: lista el catálogo de etiquetas con cuántas facturas y gastos usa cada una. ' +
      'Con etiqueta: devuelve las facturas y los gastos marcados con ella, con totales por lado. ' +
      'USAR para "¿cuánto llevamos de la iglesia?", "mostrame lo etiquetado como donación", ' +
      '"¿qué etiquetas existen?". NO confundir con centros de costo ni líneas de negocio ' +
      '(esos sí son dimensiones contables).',
    parameters: z.object({
      etiqueta: z.string().optional()
        .describe('Nombre de la etiqueta (match exacto o parcial, sin distinguir mayúsculas/acentos). Omitir para listar el catálogo.'),
    }),
    execute: async ({ etiqueta }) => {
      const catalogo = await getEtiquetas();
      if (catalogo.length === 0) {
        return { mensaje: 'No hay etiquetas creadas todavía. Se crean escribiéndolas al emitir una factura, en el detalle de una factura o al aprobar un gasto.' };
      }
      if (!etiqueta) {
        const uso = await getUsoEtiquetas();
        return {
          etiquetas: catalogo.map(e => ({
            nombre: e.nombre,
            facturas: uso[e.id]?.facturas ?? 0,
            gastos: uso[e.id]?.gastos ?? 0,
          })),
        };
      }
      const q = normalizar(etiqueta);
      const match = catalogo.find(e => normalizar(e.nombre) === q)
        ?? catalogo.find(e => normalizar(e.nombre).includes(q));
      if (!match) {
        return {
          mensaje: `No existe ninguna etiqueta que matchee "${etiqueta}".`,
          etiquetas_disponibles: catalogo.map(e => e.nombre),
        };
      }
      const [mapaFacturas, mapaGastos, facturas, clientes] = await Promise.all([
        getEtiquetasPorDocumento('factura'),
        getEtiquetasPorDocumento('gasto'),
        getFacturas(),
        getClientes(),
      ]);
      const tiene = (mapa: Record<string, Array<{ id: string }>>, docId: string) =>
        (mapa[docId] ?? []).some(e => e.id === match.id);
      const nombreCliente = new Map(clientes.map(c => [c.id, c.name]));
      const facturasMarcadas = facturas.filter(i => tiene(mapaFacturas, i.id));
      const gastosMarcados = await getDetalleGastos(
        Object.keys(mapaGastos).filter(gid => tiene(mapaGastos, gid)));
      return {
        etiqueta: match.nombre,
        facturas: {
          cantidad: facturasMarcadas.length,
          total_Q: Math.round(facturasMarcadas.reduce((s, i) => s + i.total, 0)),
          saldo_pendiente_Q: Math.round(facturasMarcadas.reduce((s, i) => s + i.balance, 0)),
          lista: facturasMarcadas.map(i => ({ ...proyectarFactura(i), cliente: nombreCliente.get(i.custId) ?? i.custId })),
        },
        gastos: {
          cantidad: gastosMarcados.length,
          total_Q: Math.round(gastosMarcados.reduce((s, g) => s + g.totalQ, 0)),
          lista: gastosMarcados.map(g => ({
            fecha: g.fecha, total: g.totalQ, estado: g.estado,
            metodoPago: g.metodoPago, proveedor: g.proveedor, descripcion: g.descripcion,
          })),
        },
        nota: 'Las etiquetas son metadata libre: estos totales NO salen de libros contables ni sustituyen al ER / centros de costo.',
      };
    },
  }),
} as const;

function lineaPorNombre(lineas: ReadonlyArray<{ nombre: string; monto: number }>, needle: string): number | null {
  const q = needle.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const l = lineas.find(x => x.nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q));
  return l ? l.monto : null;
}

export type AiToolName = keyof typeof aiTools;
