/**
 * «¿Cómo vamos hoy?» — el resumen del día para Auros (server, solo lectura).
 *
 * Una sola llamada junta lo que ya muestran las pantallas, cada bloque con la función de su pantalla:
 *  · facturado y cobrado de hoy → las mismas métricas de `metricas-periodo` (reporte de facturación y cobros activos);
 *  · por cobrar (total y vencido) → facturas-pendientes (propio: sin las cedidas a factoraje), igual que el Resumen móvil;
 *  · por facturar (listo, en detalles, atrasado +30 días) y en proceso estimado → `vistaPorFacturar` (Por facturar · Agenda);
 *  · pagos programados de hoy y de la semana → los egresos de /tesoreria (`getEventosCaja`);
 *  · saldo de bancos → la caja de /tesoreria (`saldoInicial`), si hay cuentas cargadas.
 *
 * Cada bloque es independiente: si uno falla o no existe en la base, sale `disponible: false` con el motivo y el resto
 * responde igual.
 */
import { getFacturasPendientesCobro } from '@/lib/db/facturas-pendientes';
import { vistaPorFacturar } from '@/lib/db/facturacion-agenda';
import { getEventosCaja } from '@/lib/tesoreria/fuentes';
import { kpiAtrasados } from '@/lib/facturacion-agenda/antiguedad';
import { DIAS_ATRASO } from '@/lib/facturacion-agenda/antiguedad';
import { sumarDiasIso, textoDia, textoRango } from '@/lib/db/periodos';
import { obtenerFechaHoyGuatemala } from '@/lib/utils/fechas';
import { cargarMetrica } from './metricas-periodo';

const r2 = (x: number) => Math.round(x * 100) / 100;
type NoDisponible = { disponible: false; motivo: string };
const intentar = async <T extends object>(f: () => Promise<T>): Promise<(T & { disponible: true }) | NoDisponible> => {
  try { return { ...(await f()), disponible: true }; }
  catch (e) { return { disponible: false, motivo: e instanceof Error ? e.message : String(e) }; }
};

/** Estados de un detalle de facturación que todavía no tiene factura. */
export const DETALLES_SIN_FACTURA = ['borrador', 'enviada', 'con_observaciones', 'aprobada'] as const;

export async function cargarResumenHoy(hoy: string = obtenerFechaHoyGuatemala()) {
  const finSemana = sumarDiasIso(hoy, 6);
  const [facturado, cobrado, porCobrar, agenda, caja] = await Promise.all([
    intentar(async () => {
      const v = await (await cargarMetrica('facturado'))(hoy, hoy);
      return { total_con_iva_Q: v.valor_Q, sin_iva_Q: v.extra?.sin_iva_Q ?? 0, facturas: v.cantidad };
    }),
    intentar(async () => {
      const v = await (await cargarMetrica('cobrado'))(hoy, hoy);
      return { cobrado_Q: v.valor_Q, cobros: v.cantidad };
    }),
    intentar(async () => {
      const t = (await getFacturasPendientesCobro()).totales;
      return {
        total_Q: r2(t.saldoTotalQ), facturas: t.numFacturas,
        vencido_Q: r2(t.saldoVencidoQ), facturas_vencidas: t.numVencidas,
        por_vencer_Q: r2(t.saldoPorVencerQ),
        cedido_a_factoraje_Q: r2(t.saldoCedidoQ), facturas_cedidas: t.numCedidas,
        nota: 'Saldos con IVA. total_Q es el por cobrar PROPIO: no incluye lo cedido a factoraje (eso lo cobra el financiador).',
      };
    }),
    intentar(async () => {
      const v = await vistaPorFacturar();
      const k = v.kpis;
      const enDetalles = DETALLES_SIN_FACTURA.map(e => ({ estado: e, detalles: v.detalles[e].n, total_con_iva_Q: r2(v.detalles[e].total) }));
      const atr = v.antiguedad ? kpiAtrasados([...v.grupos, ...v.antiguedad.soloEnDetalle], hoy) : null;
      const ep = v.enProceso?.total ?? null;
      return {
        por_facturar: {
          listo: { pruebas: k.listos, sin_iva_Q: r2(k.totalSinIva), con_iva_Q: r2(k.totalConIva), clientes: v.grupos.length, nota: 'Pruebas terminadas con tarifa, en cola y sin reservar en un detalle.' },
          sin_tarifa_pruebas: k.sinTarifa,
          sin_mapear: { pruebas: k.sinMapear, empresas: v.sinMapear.empresas },
          en_detalles: {
            detalles: enDetalles.reduce((s, d) => s + d.detalles, 0), total_con_iva_Q: r2(enDetalles.reduce((s, d) => s + d.total_con_iva_Q, 0)), por_estado: enDetalles,
            nota: 'Detalles de facturación armados que todavía no tienen factura (borrador, enviado, con observaciones o aprobado).',
          },
          atrasado: atr
            ? { disponible: true as const, dias_desde: DIAS_ATRASO.ambar, clientes: atr.clientes, pruebas: atr.pruebas, sin_iva_Q: r2(atr.monto), clientes_con_mas_de_60_dias: atr.mas60, nota: `Lo listo (en cola o reservado en un detalle sin facturar) con más de ${DIAS_ATRASO.ambar} días desde el resultado.` }
            : { disponible: false as const, motivo: 'Esta base todavía no devuelve la antigüedad (falta la migración 046).' },
        },
        en_proceso: ep
          ? { disponible: true as const, estimado_sin_iva_Q: r2(ep.valor), pruebas: ep.pruebas, con_precio_Q: r2(ep.valorConPrecio), estimado_por_tarifa_Q: r2(ep.valorEstimado), pruebas_sin_estimar: ep.sinEstimar, en_riesgo_Q: r2(ep.valorEnRiesgo), pruebas_en_riesgo: ep.enRiesgo, nota: 'Trabajo que sigue en proceso en la Agenda, valorado para cuando termine. Es un ESTIMADO sin IVA; lo «en riesgo» no suma.' }
          : { disponible: false as const, motivo: 'Esta base no devuelve el trabajo en proceso.' },
      };
    }),
    intentar(async () => {
      const { eventos, supuestos } = await getEventosCaja(hoy, finSemana);
      const egresos = eventos.filter(e => e.tipo === 'egreso');
      const bloque = (xs: typeof egresos) => ({
        total_Q: r2(xs.reduce((s, e) => s + e.monto, 0)), pagos: xs.length,
        por_tipo: Object.entries(xs.reduce<Record<string, number>>((m, e) => { m[e.fuente] = r2((m[e.fuente] ?? 0) + e.monto); return m; }, {})).map(([tipo, total_Q]) => ({ tipo, total_Q })),
      });
      const deHoy = egresos.filter(e => e.fecha === hoy), semana = egresos.filter(e => e.fecha >= hoy && e.fecha <= finSemana), atrasados = egresos.filter(e => e.fecha < hoy);
      const s = supuestos.saldoInicial;
      return {
        pagos_programados: {
          hoy: { ...bloque(deHoy), detalle: deHoy.slice(0, 15).map(e => ({ descripcion: e.descripcion, monto_Q: r2(e.monto), tipo: e.fuente, estimado: e.marcas.includes('estimado') })) },
          semana: { desde: hoy, hasta: finSemana, rango_texto: textoRango(hoy, finSemana), ...bloque(semana) },
          atrasados: { ...bloque(atrasados), nota: 'Pagos con fecha anterior a hoy que siguen sin pagarse. No están sumados en hoy ni en la semana.' },
          nota: 'Egresos de la proyección de tesorería: cuentas por pagar, deudas y factoraje, obligaciones recurrentes y planilla. Los marcados como estimados no tienen documento todavía.',
        },
        saldo_bancos: s.fuente === 'sin_bancos'
          ? { disponible: false as const, motivo: 'No hay cuentas bancarias en quetzales cargadas.' }
          : { disponible: true as const, total_Q: r2(s.total), cuentas: s.bancos.length, fuente: s.fuente === 'movimientos' ? 'saldo inicial más los movimientos bancarios cargados' : 'saldo registrado (sin movimientos cargados: puede estar desactualizado)', ultimo_movimiento: s.bancos.reduce<string | null>((m, b) => (b.ultimaFechaMovimiento && (!m || b.ultimaFechaMovimiento > m) ? b.ultimaFechaMovimiento : m), null), cuentas_en_dolares_no_sumadas: s.excluidosUSD.length },
      };
    }),
  ]);
  return {
    hoy, fecha_texto: textoDia(hoy),
    aviso: 'El día sigue en curso: facturado y cobrado de hoy pueden subir. Por cobrar, por facturar, en proceso y bancos son saldos al momento de la consulta.',
    facturado_hoy: facturado, cobrado_hoy: cobrado, por_cobrar: porCobrar,
    ...(agenda.disponible ? { por_facturar: { disponible: true as const, ...agenda.por_facturar }, en_proceso: agenda.en_proceso } : { por_facturar: agenda, en_proceso: agenda }),
    ...(caja.disponible ? { pagos_programados: { disponible: true as const, ...caja.pagos_programados }, saldo_bancos: caja.saldo_bancos } : { pagos_programados: caja, saldo_bancos: caja }),
  };
}
export type ResumenHoy = Awaited<ReturnType<typeof cargarResumenHoy>>;
