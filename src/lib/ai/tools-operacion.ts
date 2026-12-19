/**
 * AUROS — herramientas sobre lo construido desde noviembre (bloque 2 de «Auros al día»):
 * Por facturar · Agenda, detalles de facturación, factoraje, paquetes prepagados, cobranza (promesas y seguimiento por
 * factura) y la meta del mes.
 *
 * Regla: cada herramienta llama a la función de `src/lib/db/*` que ya usa su pantalla y solo proyecta lo que devuelve.
 * Ninguna arma una consulta propia ni escribe. Los montos dicen siempre si llevan IVA.
 */
import { tool } from 'ai';
import { z } from 'zod';
import { vistaPorFacturar } from '@/lib/db/facturacion-agenda';
import { vistaAtrasados } from '@/lib/db/atrasados-por-mes';
import { listarDetalles } from '@/lib/db/detalle-facturacion';
import { getFactorajes } from '@/lib/db/factoraje';
import { listarPaquetes } from '@/lib/db/paquetes';
import { getEventosParaCartera } from '@/lib/db/cobranza-facturas';
import { getHistorialFactura } from '@/lib/db/cobranza';
import { getEstadoMeta, getPaginaMeta, getTarjetaMeta } from '@/lib/db/meta';
import { getClientes } from '@/lib/db/clientes';
import { DIAS_ATRASO, diasEntre, kpiAtrasados, resumirAntiguedad, etiquetaMesCorta, totalCelda, type CeldaAntiguedad } from '@/lib/facturacion-agenda/antiguedad';
import { NOTA_ATRASADOS, atrasadosPorMes, corteValido, totalSinMapear, type FilaAtraso } from '@/lib/facturacion-agenda/atrasados-por-mes';
import type { GrupoCliente } from '@/lib/facturacion-agenda/resumen';
import { diasParaVencer, estadoEfectivo, ETIQUETA_ESTADO, nitsDe, nombreDeNit, totalCantidad, totalRemanente, totalUsadas, valorRemanente, porcentajeUsado } from '@/lib/paquetes/paquete';
import { calcularBase, supuestosPorDefecto } from '@/lib/meta/escenarios';
import { sumarDiasIso, textoDia, textoRango } from '@/lib/db/periodos';
import { obtenerFechaHoyGuatemala } from '@/lib/utils/fechas';

const r2 = (x: number) => Math.round(x * 100) / 100;
const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const soloDigitos = (t: string) => t.replace(/[^0-9kK]/g, '').toUpperCase();
const error = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) });
/** Estados de un detalle que todavía no tiene factura. */
const DETALLE_SIN_FACTURA = ['borrador', 'enviada', 'con_observaciones', 'aprobada'] as const;
const ETIQUETA_DETALLE: Record<string, string> = { borrador: 'Borrador (sin enviar)', enviada: 'Enviado al cliente (espera respuesta)', con_observaciones: 'Con observaciones del cliente', aprobada: 'Aprobado (falta facturar)' };

const celda = (c: CeldaAntiguedad) => ({ pruebas: totalCelda(c), sin_iva_Q: r2(c.monto), sin_tarifa: c.sinTarifa });

/** Un cliente de la lista de Por facturar, tal como lo ve la pantalla. */
function proyectarGrupo(g: GrupoCliente, hoy: string) {
  const a = g.antiguedad ? resumirAntiguedad(g.antiguedad, hoy) : null;
  return {
    cliente: g.nombre, mapeado: !!g.nit,
    listo: { pruebas: g.listos, sin_iva_Q: r2(g.totalSinIva), con_iva_Q: r2(g.totalConIva) },
    sin_tarifa_pruebas: g.sinTarifa, en_detalle_pruebas: g.enDetalle, esperan_resultado_pruebas: g.pendientes,
    ...(a ? { mas_vieja: a.masVieja, dias_mas_vieja: a.diasMasVieja, mas_de_60_dias: celda(a.mas60), de_30_a_60_dias: celda(a.de30a60), menos_de_30_dias: celda(a.reciente) } : {}),
    ...(g.enProceso ? { en_proceso: { estimado_sin_iva_Q: r2(g.enProceso.valor), pruebas: g.enProceso.pruebas, sin_estimar: g.enProceso.sinEstimar } } : {}),
  };
}

/** Busca por nombre (parcial, sin acentos) o por NIT. Uno → ese; varios → candidatos. */
function buscarPorNombre<T>(lista: readonly T[], consulta: string, nombres: (x: T) => Array<string | null | undefined>, nit: (x: T) => string | null | undefined): { uno: T } | { candidatos: T[] } {
  const q = norm(consulta), qn = soloDigitos(consulta);
  const por = (f: (n: string) => boolean) => lista.filter(x => nombres(x).some(n => !!n && f(norm(n))) || (qn.length >= 5 && soloDigitos(nit(x) ?? '') === qn));
  const exactos = por(n => n === q);
  if (exactos.length === 1) return { uno: exactos[0] };
  const parciales = por(n => n.includes(q));
  return parciales.length === 1 ? { uno: parciales[0] } : { candidatos: parciales };
}

const filaAtraso = (f: FilaAtraso) => ({
  cliente: f.nombre, mas_vieja: f.masVieja, dias_mas_vieja: f.diasMasVieja,
  anteriores_al_corte: celda(f.anteriores), mes_de_corte: celda(f.corte), despues_del_corte: celda(f.despues),
  sin_tarifa_pruebas: f.sinTarifa, detalles_sin_facturar: f.detalles.map(d => d.correlativo),
});

export const toolsOperacion = {
  /* ───────────── Por facturar · Agenda ───────────── */
  porFacturarResumen: tool({
    description:
      'POR FACTURAR · AGENDA, el tablero completo: pruebas listas para facturar (total sin y con IVA), sin tarifa, sin mapear, ' +
      'lo reservado en detalles de facturación sin factura, lo atrasado (+30 y +60 días) y los clientes con más por facturar. ' +
      'USAR para "¿cuánto tengo por facturar?" con detalle, "¿quiénes tienen más por facturar?", "¿cuántas pruebas están sin tarifa / sin mapear?", ' +
      '"¿cuánto hay en detalles?". Para un solo cliente usar porFacturarCliente; para el corte por mes, atrasadosPorMes; para lo que aún no termina, enProceso. ' +
      'Es un saldo al momento (no depende de periodo).',
    parameters: z.object({ limite: z.number().int().positive().max(40).default(10).describe('Cuántos clientes devolver, de mayor a menor monto listo.') }),
    execute: async ({ limite }) => {
      try {
        const hoy = obtenerFechaHoyGuatemala();
        const v = await vistaPorFacturar();
        const k = v.kpis;
        const conAnt = [...v.grupos, ...(v.antiguedad?.soloEnDetalle ?? [])];
        const atr = v.antiguedad ? kpiAtrasados(conAnt, hoy) : null;
        const dets = DETALLE_SIN_FACTURA.map(e => ({ estado: e, etiqueta: ETIQUETA_DETALLE[e], detalles: v.detalles[e].n, total_con_iva_Q: r2(v.detalles[e].total) }));
        return {
          ok: true, al: textoDia(hoy),
          listo: { pruebas: k.listos, sin_iva_Q: r2(k.totalSinIva), con_iva_Q: r2(k.totalConIva), clientes: v.grupos.filter(g => g.listos > 0).length, nota: 'Pruebas terminadas con tarifa, en cola y sin reservar en un detalle.' },
          sin_tarifa_pruebas: k.sinTarifa,
          sin_mapear: { pruebas: k.sinMapear, empresas: v.sinMapear.empresas, nota: 'Empresas de la Agenda que todavía no están ligadas a un cliente: no tienen monto.' },
          en_detalles: { detalles: dets.reduce((s, d) => s + d.detalles, 0), total_con_iva_Q: r2(dets.reduce((s, d) => s + d.total_con_iva_Q, 0)), por_estado: dets },
          atrasado: atr ? { disponible: true, dias_desde: DIAS_ATRASO.ambar, clientes: atr.clientes, pruebas: atr.pruebas, sin_iva_Q: r2(atr.monto), clientes_con_mas_de_60_dias: atr.mas60 } : { disponible: false, motivo: 'Esta base todavía no devuelve la antigüedad (falta la migración 046).' },
          esperan_resultado_pruebas: k.pendientes,
          clientes: [...v.grupos].sort((a, b) => b.totalSinIva - a.totalSinIva).slice(0, limite).map(g => proyectarGrupo(g, hoy)),
          total_clientes: v.grupos.length,
          ultima_sincronizacion_con_la_agenda: v.sync?.ultimaCorrida ?? null,
        };
      } catch (e) { return error(e); }
    },
  }),

  porFacturarCliente: tool({
    description:
      'POR FACTURAR de UN cliente (Por facturar · Agenda): cuánto tiene listo (sin y con IVA), sin tarifa, reservado en detalles, su antigüedad ' +
      '(+60, 30–60, menos de 30 días; la prueba más vieja), lo que tiene en proceso, sus detalles sin facturar (DET-xxxx con estado) y sus paquetes prepagados vigentes. ' +
      'USAR para "¿cuánto le tengo por facturar a X?", "¿desde cuándo no le facturo a X?", "¿X tiene algo atrasado?". Si el nombre es ambiguo devuelve candidatos.',
    parameters: z.object({ cliente: z.string().describe('Nombre del cliente (parcial, sin importar acentos) o su NIT.') }),
    execute: async ({ cliente }) => {
      try {
        const hoy = obtenerFechaHoyGuatemala();
        const v = await vistaPorFacturar();
        const todos = [...v.grupos, ...(v.antiguedad?.soloEnDetalle ?? []), ...(v.enProceso?.soloEnProceso ?? [])];
        const r = buscarPorNombre(todos, cliente, g => [g.nombre, g.nombreExterno], g => g.nit);
        if (!('uno' in r)) return { ok: false, motivo: r.candidatos.length ? 'varios_clientes_coinciden' : 'sin_nada_por_facturar_o_no_encontrado', candidatos: r.candidatos.slice(0, 8).map(g => g.nombre), nota: r.candidatos.length ? undefined : 'No hay ningún cliente con ese nombre en la lista de Por facturar: o no tiene nada listo ni en proceso, o el nombre no coincide.' };
        const g = r.uno;
        const detalles = g.nit ? await listarDetalles({ nit: g.nit, estados: [...DETALLE_SIN_FACTURA], limite: 50 }).catch(() => []) : [];
        const paquetes = g.nit ? (v.paquetesPorNit?.[g.nit] ?? []) : [];
        return {
          ok: true, al: textoDia(hoy), ...proyectarGrupo(g, hoy),
          detalles_sin_facturar: detalles.map(d => ({ correlativo: d.correlativo, estado: ETIQUETA_DETALLE[d.estado] ?? d.estado, total_con_iva_Q: r2(d.total), pruebas: d.pruebas, creado: d.createdAt.slice(0, 10), dias_desde_creado: diasEntre(d.createdAt.slice(0, 10), hoy) })),
          paquetes_prepagados: paquetes.map(p => ({ paquete: p.correlativo, nombre: p.nombre, estado: ETIQUETA_ESTADO[estadoEfectivo(p, hoy)], usadas: totalUsadas(p), de: totalCantidad(p), restan: totalRemanente(p) })),
          nota: 'listo = en cola y sin reservar en un detalle. Las pruebas cubiertas por un paquete prepagado no se facturan.',
        };
      } catch (e) { return error(e); }
    },
  }),

  atrasadosPorMes: tool({
    description:
      'ATRASADOS POR MES (la vista «Atrasados por mes» de Por facturar): lo listo sin facturar por mes de la fecha de resultado, con un mes de corte. ' +
      'Prioridad 1 = clientes con pruebas de meses ANTERIORES al corte; Prioridad 2 = clientes que solo tienen del mes de corte. Trae el total por mes y las pruebas sin mapear. ' +
      'USAR para "¿qué llevo meses sin facturar?", "¿a quién hay que facturarle primero?", "¿cuánto quedó sin facturar de octubre?". Montos SIN IVA.',
    parameters: z.object({
      corte: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('Mes de corte YYYY-MM. Omitir para el mes anterior al actual (el de la pantalla).'),
      limite: z.number().int().positive().max(40).default(15).describe('Cuántos clientes por prioridad.'),
    }),
    execute: async ({ corte, limite }) => {
      try {
        const v = await vistaAtrasados();
        if (!v.disponible) return { ok: false, error: 'Esta base no tiene Por facturar · Agenda.' };
        if (!v.conAntiguedad) return { ok: false, error: 'Esta base todavía no devuelve la antigüedad (falta la migración 046).' };
        const c = corteValido(corte, v.hoy);
        const d = atrasadosPorMes(v.clientes, c, v.hoy);
        const sm = totalSinMapear(v.sinMapear, c);
        return {
          ok: true, al: textoDia(v.hoy), mes_de_corte: c, mes_de_corte_texto: etiquetaMesCorta(c),
          por_mes: d.meses.map(m => ({ mes: m.mes || 'sin fecha', etiqueta: m.etiqueta, posicion: m.posicion, ...celda(m) })),
          prioridad_1: { que_es: `Clientes con pruebas de meses anteriores a ${etiquetaMesCorta(c)}, de mayor a menor monto de esos meses.`, clientes: d.prioridad1.length, total_anteriores: celda(d.totalAnteriores), lista: d.prioridad1.slice(0, limite).map(filaAtraso) },
          prioridad_2: { que_es: `Clientes que solo tienen pruebas de ${etiquetaMesCorta(c)}.`, clientes: d.prioridad2.length, lista: d.prioridad2.slice(0, limite).map(filaAtraso) },
          total_mes_de_corte: celda(d.totalCorte),
          clientes_solo_con_pruebas_posteriores_al_corte: d.soloDespues,
          sin_mapear: { pruebas: sm.total, pruebas_hasta_el_corte: sm.hastaCorte, empresas: sm.empresas, nota: 'Sin monto: no están ligadas a un cliente.' },
          nota: `${NOTA_ATRASADOS}. Montos sin IVA; «pruebas» cuenta todas y el monto solo las que tienen tarifa.`,
        };
      } catch (e) { return error(e); }
    },
  }),

  enProceso: tool({
    description:
      'EN PROCESO (al terminar): el trabajo que sigue en proceso en la Agenda, valorado para cuando termine. Total estimado sin IVA, cuánto tiene precio firme y cuánto es estimado por tarifa, ' +
      'pruebas sin estimar, lo que está en riesgo, y los clientes con más en proceso. USAR para "¿cuánto viene en camino?", "¿cuánto tengo en proceso?", "¿qué se va a poder facturar cuando termine?". ' +
      'Es un ESTIMADO: decilo siempre. No es por facturar todavía.',
    parameters: z.object({ limite: z.number().int().positive().max(40).default(10).describe('Cuántos clientes devolver.') }),
    execute: async ({ limite }) => {
      try {
        const hoy = obtenerFechaHoyGuatemala();
        const v = await vistaPorFacturar();
        const t = v.enProceso?.total;
        if (!t) return { ok: false, error: 'Esta base no devuelve el trabajo en proceso.' };
        const grupos = [...v.grupos, ...(v.enProceso?.soloEnProceso ?? [])].filter(g => g.enProceso && (g.enProceso.pruebas + g.enProceso.sinEstimar + g.enProceso.enRiesgo) > 0);
        return {
          ok: true, al: textoDia(hoy),
          estimado_sin_iva_Q: r2(t.valor), pruebas: t.pruebas,
          con_precio_firme: { pruebas: t.conPrecio, sin_iva_Q: r2(t.valorConPrecio) },
          estimado_por_tarifa: { pruebas: t.estimadas, sin_iva_Q: r2(t.valorEstimado) },
          sin_estimar_pruebas: t.sinEstimar,
          en_riesgo: { pruebas: t.enRiesgo, sin_iva_Q: r2(t.valorEnRiesgo), nota: 'No suma al estimado.' },
          estancadas_pruebas: t.estancadas,
          clientes: grupos.sort((a, b) => (b.enProceso?.valor ?? 0) - (a.enProceso?.valor ?? 0)).slice(0, limite).map(g => ({ cliente: g.nombre, estimado_sin_iva_Q: r2(g.enProceso!.valor), pruebas: g.enProceso!.pruebas, sin_estimar: g.enProceso!.sinEstimar, en_riesgo: g.enProceso!.enRiesgo })),
          total_clientes: grupos.length,
          nota: 'Estimado sin IVA de lo que todavía no termina. Se convierte en por facturar cuando la prueba termina en la Agenda.',
        };
      } catch (e) { return error(e); }
    },
  }),

  /* ───────────── Detalles de facturación ───────────── */
  detallesPendientes: tool({
    description:
      'DETALLES DE FACTURACIÓN SIN FACTURA: los detalles (DET-xxxx) en borrador, enviados al cliente, con observaciones o aprobados que todavía no se facturaron, con cuántos días llevan en ese estado. ' +
      'USAR para "¿qué detalles están pendientes?", "¿qué detalles ya aprobó el cliente y falta facturar?", "¿qué detalles llevan más tiempo esperando respuesta?". Totales CON IVA.',
    parameters: z.object({
      estado: z.enum(DETALLE_SIN_FACTURA).optional().describe('Solo un estado. Omitir para todos los que no tienen factura.'),
      limite: z.number().int().positive().max(60).default(25),
    }),
    execute: async ({ estado, limite }) => {
      try {
        const hoy = obtenerFechaHoyGuatemala();
        const [dets, clientes] = await Promise.all([listarDetalles({ estados: estado ? [estado] : [...DETALLE_SIN_FACTURA], limite: 1000 }), getClientes()]);
        const nombre = new Map(clientes.map(c => [soloDigitos(c.nit ?? ''), c.name]));
        const filas = dets.map(d => {
          const desde = (d.estado === 'aprobada' ? d.aprobadaEn : d.estado === 'borrador' ? d.createdAt : d.enviadaEn) ?? d.updatedAt ?? d.createdAt;
          return { correlativo: d.correlativo, cliente: nombre.get(soloDigitos(d.nit)) ?? '(cliente sin nombre)', estado: d.estado, estado_texto: ETIQUETA_DETALLE[d.estado] ?? d.estado, total_con_iva_Q: r2(d.total), sin_iva_Q: r2(d.subtotal), pruebas: d.pruebas, creado: d.createdAt.slice(0, 10), en_este_estado_desde: desde.slice(0, 10), dias_en_este_estado: diasEntre(desde.slice(0, 10), hoy) ?? 0 };
        }).sort((a, b) => b.dias_en_este_estado - a.dias_en_este_estado);
        const porEstado = DETALLE_SIN_FACTURA.map(e => { const xs = filas.filter(f => f.estado === e); return { estado: e, etiqueta: ETIQUETA_DETALLE[e], detalles: xs.length, total_con_iva_Q: r2(xs.reduce((s, f) => s + f.total_con_iva_Q, 0)) }; }).filter(x => !estado || x.estado === estado);
        return { ok: true, al: textoDia(hoy), detalles: filas.length, total_con_iva_Q: r2(filas.reduce((s, f) => s + f.total_con_iva_Q, 0)), por_estado: porEstado, lista: filas.slice(0, limite), nota: 'Ordenados del que más días lleva en su estado al más reciente. Totales con IVA.' };
      } catch (e) { return error(e); }
    },
  }),

  /* ───────────── Factoraje ───────────── */
  factorajesVigentes: tool({
    description:
      'FACTORAJE VIGENTE: qué operaciones de factoraje hay que pagar, a quién, cuándo vencen y cuánto queda, con las facturas cedidas a cada una. ' +
      'USAR para "¿qué factorajes tengo?", "¿cuánto le debo al financiador?", "¿cuándo vence el factoraje?", "¿qué facturas están cedidas?". ' +
      'Las facturas cedidas NO son por cobrar propio (las cobra el financiador).',
    parameters: z.object({ incluirLiquidados: z.boolean().default(false).describe('true para ver también los ya pagados.') }),
    execute: async ({ incluirLiquidados }) => {
      try {
        const hoy = obtenerFechaHoyGuatemala();
        const todos = await getFactorajes();
        const lista = todos.filter(f => incluirLiquidados || f.saldoPendiente > 0.01);
        const vig = todos.filter(f => f.saldoPendiente > 0.01);
        return {
          ok: true, al: textoDia(hoy),
          vigentes: vig.length, saldo_por_pagar_Q: r2(vig.reduce((s, f) => s + f.saldoPendiente, 0)),
          facturas_cedidas: vig.reduce((s, f) => s + f.numCedidas, 0), monto_cedido_Q: r2(vig.reduce((s, f) => s + f.totalCedidoActivo, 0)),
          vencidos: vig.filter(f => f.fechaVencimiento && f.fechaVencimiento < hoy).length,
          proximo_vencimiento: vig.map(f => f.fechaVencimiento).filter(x => x && x >= hoy).sort()[0] ?? null,
          factorajes: lista.sort((a, b) => (a.fechaVencimiento || '9999').localeCompare(b.fechaVencimiento || '9999')).map(f => ({
            nombre: f.nombre, financiador: f.financiador, con_recurso: f.conRecurso, estado: f.estadoDeuda,
            adelantado_Q: f.montoOriginal, saldo_por_pagar_Q: f.saldoPendiente,
            emitido: f.fechaEmision || null, vence: f.fechaVencimiento || null, dias_para_vencer: f.fechaVencimiento ? -(diasEntre(f.fechaVencimiento, hoy) ?? 0) : null,
            comision_pct: r2(f.comisionPct * 100), interes_anual_pct: r2(f.interesPct * 100), reserva_pct: r2(f.reservaPct * 100),
            facturas_cedidas: f.cesiones.filter(c => c.estado === 'Cedida').map(c => ({ noFactura: c.noFactura, cliente: c.cliente, monto_cedido_Q: r2(c.montoCedido), cedida: c.fechaCesion })),
            cesiones_cerradas: f.cesiones.filter(c => c.estado !== 'Cedida').length,
          })),
          nota: 'dias_para_vencer negativo = ya venció. El saldo sale de los pagos registrados a la deuda.',
        };
      } catch (e) { return error(e); }
    },
  }),

  /* ───────────── Paquetes prepagados ───────────── */
  paquetes: tool({
    description:
      'PAQUETES PREPAGADOS: cuántas pruebas compró el cliente por adelantado, cuántas usó, cuántas le quedan y su valor, si vence o se agota pronto, ' +
      'qué empresas (NIT) comparten el paquete y cuántas usó cada una. USAR para "¿cuánto le queda a X de su paquete?", "¿qué paquetes están por agotarse?", ' +
      '"¿quién comparte el paquete de X?". Sin cliente devuelve todos los vigentes.',
    parameters: z.object({
      cliente: z.string().optional().describe('Nombre del cliente (parcial) o NIT. Omitir para todos.'),
      incluirCerrados: z.boolean().default(false),
    }),
    execute: async ({ cliente, incluirCerrados }) => {
      try {
        const hoy = obtenerFechaHoyGuatemala();
        let lista = (await listarPaquetes()).filter(p => incluirCerrados || p.estado !== 'cerrado');
        if (cliente?.trim()) {
          const q = norm(cliente), qn = soloDigitos(cliente);
          lista = lista.filter(p => [p.cliente, p.razonSocial, p.nombre, ...p.nitsAdicionales.flatMap(a => [a.nombre, a.razonSocial])].some(n => !!n && norm(n).includes(q)) || (qn.length >= 5 && nitsDe(p).some(n => soloDigitos(n) === qn)));
          if (!lista.length) return { ok: false, motivo: 'sin_paquetes', nota: `No hay paquetes${incluirCerrados ? '' : ' vigentes'} de un cliente que coincida con «${cliente}».` };
        }
        return {
          ok: true, al: textoDia(hoy), paquetes: lista.length,
          pruebas_restantes: lista.reduce((s, p) => s + totalRemanente(p), 0), valor_restante_sin_iva_Q: r2(lista.reduce((s, p) => s + valorRemanente(p), 0)),
          lista: lista.map(p => ({
            paquete: p.correlativo, nombre: p.nombre, titular: p.razonSocial || p.cliente || '(sin cliente)', estado: ETIQUETA_ESTADO[estadoEfectivo(p, hoy)],
            compradas: totalCantidad(p), usadas: totalUsadas(p), restan: totalRemanente(p), pct_usado: porcentajeUsado(p), valor_restante_sin_iva_Q: valorRemanente(p),
            inicio: p.fechaInicio, vence: p.venceEn, dias_para_vencer: diasParaVencer(p, hoy), factura_del_anticipo: p.noFactura,
            lineas: p.lineas.map(l => ({ servicio: l.servicio, categoria: l.categoria, territorio: l.territorio, compradas: l.cantidad, usadas: l.usadas, restan: l.remanente, precio_unitario_sin_iva_Q: l.precioUnitario })),
            compartido: p.nitsAdicionales.length > 0,
            uso_por_empresa: Object.entries(p.usadasPorNit ?? {}).map(([nit, usadas]) => ({ empresa: nombreDeNit(p, nit), titular: nit === p.nit, usadas })).sort((a, b) => b.usadas - a.usadas),
            empresas_que_lo_comparten: p.nitsAdicionales.map(a => a.razonSocial || a.nombre || '(sin nombre)'),
          })),
          nota: 'Las pruebas cubiertas por un paquete ya están pagadas: no aparecen en por facturar. Valores sin IVA.',
        };
      } catch (e) { return error(e); }
    },
  }),

  /* ───────────── Cobranza ───────────── */
  promesasDePago: tool({
    description:
      'PROMESAS DE PAGO registradas en cobranza: quién prometió pagar, cuánto, qué facturas y para qué fecha, con su estado (pendiente, cumplida, incumplida). ' +
      'Por defecto, las de los próximos 7 días. USAR para "¿qué promesas de pago tengo esta semana?", "¿quién prometió pagar y no pagó?", "¿cuánto me prometieron para el viernes?". ' +
      'El rango es sobre la FECHA PROMETIDA (puede ser futura): pasar desde y hasta en YYYY-MM-DD.',
    parameters: z.object({
      desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Fecha prometida desde (inclusive). Por defecto hoy.'),
      hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Fecha prometida hasta (inclusive). Por defecto hoy + 7 días.'),
      estado: z.enum(['pendiente', 'cumplida', 'incumplida', 'todas']).default('todas'),
    }),
    execute: async ({ desde, hasta, estado }) => {
      try {
        const hoy = obtenerFechaHoyGuatemala();
        const d = desde ?? hoy, h = hasta ?? sumarDiasIso(hoy, 7);
        const [{ eventos, error: err }, clientes] = await Promise.all([getEventosParaCartera(), getClientes()]);
        if (err) return { ok: false, error: `No se pudo leer cobranza: ${err}` };
        const nombre = new Map(clientes.map(c => [c.id, c.name]));
        const promesas = eventos.filter(e => e.tipo === 'promesa' && e.fechaPromesa && e.fechaPromesa >= d && e.fechaPromesa <= h && (estado === 'todas' || e.promesaEstado === estado))
          .sort((a, b) => (a.fechaPromesa ?? '').localeCompare(b.fechaPromesa ?? ''));
        const suma = (xs: typeof promesas) => r2(xs.reduce((s, p) => s + (p.monto ?? 0), 0));
        const de = (e: string) => promesas.filter(p => p.promesaEstado === e);
        return {
          ok: true, desde: d, hasta: h, rango_texto: textoRango(d, h), promesas: promesas.length, monto_prometido_Q: suma(promesas),
          pendientes: { promesas: de('pendiente').length, monto_Q: suma(de('pendiente')), vencidas_sin_pago: de('pendiente').filter(p => (p.fechaPromesa ?? '') < hoy).length },
          cumplidas: { promesas: de('cumplida').length, monto_Q: suma(de('cumplida')) },
          incumplidas: { promesas: de('incumplida').length, monto_Q: suma(de('incumplida')) },
          lista: promesas.slice(0, 40).map(p => ({ cliente: nombre.get(p.clienteUuid) ?? '(cliente)', fecha_prometida: p.fechaPromesa, monto_Q: p.monto ?? null, estado: p.promesaEstado, facturas: p.facturas, registrada: p.fecha.slice(0, 10), registrada_por: p.creadoPor || null, con_quien: p.contactoNombre || p.contactoTexto || null, comentario: p.comentario || null })),
          nota: 'Montos con IVA (lo que el cliente prometió pagar). Una promesa pendiente con fecha pasada todavía no se marcó como incumplida.',
        };
      } catch (e) { return error(e); }
    },
  }),

  seguimientoFactura: tool({
    description:
      'SEGUIMIENTO DE COBRO DE UNA FACTURA: el historial de gestiones de cobranza de esa factura (llamadas, correos, promesas, disputas, recordatorios), con quién se habló, quién lo registró y cuándo, ' +
      'y el próximo seguimiento. USAR para "¿qué se ha hecho para cobrar la factura X?", "¿con quién hablamos de la factura X?", "¿cuándo prometieron pagarla?". Requiere el número de factura.',
    parameters: z.object({ noFactura: z.string().describe('Número de la factura, tal como aparece en el sistema.'), limite: z.number().int().positive().max(60).default(25) }),
    execute: async ({ noFactura, limite }) => {
      try {
        const h = await getHistorialFactura(noFactura);
        if (!h.cliente && !h.eventos.length) return { ok: false, motivo: 'factura_no_encontrada', nota: `No encontré la factura ${noFactura.trim()} ni gestiones que la nombren.` };
        const promesa = h.eventos.find(e => e.tipo === 'promesa' && e.promesaEstado === 'pendiente');
        const proximo = h.eventos.map(e => (e.proximoSeguimiento && !e.seguimientoHechoEn ? e.proximoSeguimiento : null)).filter((x): x is string => !!x).sort()[0] ?? null;
        return {
          ok: true, noFactura: noFactura.trim(), cliente: h.cliente || null, gestiones: h.eventos.length,
          ultima_gestion: h.eventos[0]?.fecha.slice(0, 10) ?? null,
          promesa_vigente: promesa ? { fecha_prometida: promesa.fechaPromesa, monto_Q: promesa.monto } : null,
          proximo_seguimiento: proximo,
          historial: h.eventos.slice(0, limite).map(e => ({
            fecha: e.fecha.slice(0, 10), tipo: e.tipo, canal: e.canal, resultado: e.resultado, con_quien: e.contactoNombre || e.contactoTexto || null, registrado_por: e.creadoPor || null,
            comentario: e.comentario || null, monto_Q: e.monto, fecha_prometida: e.fechaPromesa, estado_promesa: e.promesaEstado, proximo_seguimiento: e.proximoSeguimiento, motivo_disputa: e.disputaMotivo || null,
            sobre: e.facturas.length ? 'esta factura' : 'el cliente en general', automatico: e.origen === 'automatico',
          })),
          nota: 'Del más reciente al más viejo. Incluye las gestiones generales del cliente (las que no nombran ninguna factura).',
        };
      } catch (e) { return error(e); }
    },
  }),

  /* ───────────── Meta del mes ───────────── */
  metaDelMes: tool({
    description:
      'META DEL MES: la meta de facturación guardada, cuánto va facturado, el avance, cuánto falta, la proyección de cierre y la brecha, el ritmo diario que hace falta, ' +
      'y el escenario / plan elegido con sus acciones. USAR para "¿cómo voy contra la meta?", "¿cuánto falta para la meta?", "¿llegamos a la meta?", "¿qué plan elegimos este mes?". ' +
      'Todo SIN IVA (la meta se mide sin IVA).',
    parameters: z.object({ mes: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('Mes YYYY-MM. Omitir para el mes en curso.') }),
    execute: async ({ mes }) => {
      try {
        const hoy = obtenerFechaHoyGuatemala();
        const m = mes ?? hoy.slice(0, 7), esMesEnCurso = m === hoy.slice(0, 7);
        const [estado, tarjeta] = await Promise.all([getEstadoMeta(m), esMesEnCurso ? getTarjetaMeta(hoy) : Promise.resolve(null)]);
        if (!estado.migracion) return { ok: false, error: 'Esta base no tiene la meta del mes (falta la migración 038).' };
        if (!estado.meta) return { ok: false, motivo: 'sin_meta', nota: `No hay meta guardada para ${etiquetaMesCorta(m)}. Se define en la pantalla Meta.` };
        const meta = estado.meta.monto;
        let base: ReturnType<typeof calcularBase> | null = null;
        if (esMesEnCurso) { try { const p = await getPaginaMeta(m, hoy); if (p.datos) base = calcularBase(p.datos, meta, supuestosPorDefecto()); } catch { base = null; } }
        const facturado = tarjeta?.facturado ?? base?.facturado ?? null;
        const plan = estado.plan;
        return {
          ok: true, mes: m, mes_texto: etiquetaMesCorta(m), al: textoDia(hoy),
          meta_sin_iva_Q: r2(meta), notas_de_la_meta: estado.meta.notas || null,
          ...(facturado !== null ? { facturado_sin_iva_Q: r2(facturado), avance_pct: meta > 0 ? Number(((facturado / meta) * 100).toFixed(1)) : 0, faltan_sin_iva_Q: r2(Math.max(meta - facturado, 0)) } : { avance: 'El avance solo se calcula para el mes en curso.' }),
          ...(base ? {
            proyeccion: {
              cierre_proyectado_sin_iva_Q: base.proyeccion, brecha_sin_iva_Q: base.brecha, llega_a_la_meta: base.brecha <= 0,
              listo_para_facturar_sin_iva_Q: base.listo, produccion_esperada_sin_iva_Q: base.produccion, recurrentes_sin_iva_Q: base.recurrentes.valor,
              ritmo_necesario_por_dia_habil_Q: base.ritmoNecesario, sin_datos: base.sinDatos,
              nota: 'Proyección = facturado + lo listo para facturar + producción esperada + recurrentes. Brecha = meta − proyección (negativa: la proyección pasa la meta). Calculada con los supuestos medidos de la pantalla Meta; si ahí se editó un supuesto a mano, la pantalla puede mostrar otra proyección.',
            },
          } : {}),
          plan: plan ? {
            escenario: plan.escenario, nombre: plan.nombre, meta_del_plan_sin_iva_Q: r2(plan.metaSinIva), resumen: plan.resumen || null,
            acciones: plan.acciones.length, acciones_hechas: plan.acciones.filter(a => a.hecha).length, monto_objetivo_de_las_acciones_Q: r2(plan.acciones.reduce((s, a) => s + a.montoObjetivo, 0)),
            lista: plan.acciones.map(a => ({ accion: a.nombre, monto_objetivo_Q: r2(a.montoObjetivo), confianza: a.confianza, responsable: a.responsable || null, fecha_limite: a.fechaLimite, hecha: a.hecha })),
          } : null,
        };
      } catch (e) { return error(e); }
    },
  }),
};
