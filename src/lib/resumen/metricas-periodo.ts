/**
 * Métricas por periodo para Auros (server, solo lectura). Una métrica = cuánto sumó entre dos fechas.
 * Cada una sale de la función de `src/lib/db` que ya usa su pantalla; acá no hay consultas propias:
 *
 *  · facturado     → el universo del reporte de facturación (getFacturasReporte + filtrarReporte): sin anuladas ni
 *                    refacturadas, por fecha de emisión. Valor = total CON IVA; además el subtotal sin IVA.
 *  · cobrado       → cobros activos (getCobrosCompletos) por fecha de cobro. Es lo recibido: incluye IVA.
 *  · gastos        → gastos registrados (getGastosRegistrados) por fecha del gasto, sin anulados. Total CON IVA.
 *  · por_facturar  → producción terminada (produccionMensual, la del reporte «Producción por mes»): pruebas que se
 *                    cobran, por día de resultado en Guatemala. Valor SIN IVA; además cuánto de eso sigue sin facturar.
 */
import { getFacturasReporte } from '@/lib/db/facturas';
import { getCobrosCompletos } from '@/lib/db/cobros';
import { getGastosRegistrados } from '@/lib/db/gastos';
import { produccionMensual } from '@/lib/db/facturacion-agenda';
import { filtrarReporte, totalesReporte } from '@/lib/facturacion/reporte';

export const METRICAS = ['facturado', 'cobrado', 'gastos', 'por_facturar'] as const;
export type Metrica = typeof METRICAS[number];

export interface ValorMetrica {
  /** El número de la métrica (ver `DEFINICION_METRICA[m].iva`). */
  valor_Q: number;
  /** Cuántos documentos / pruebas lo componen. */
  cantidad: number;
  /** Datos de apoyo propios de la métrica (subtotal sin IVA, sin facturar todavía, sin tarifa…). */
  extra?: Record<string, number>;
}

export const DEFINICION_METRICA: Record<Metrica, { nombre: string; iva: 'con IVA' | 'sin IVA'; unidad: string; que_es: string }> = {
  facturado:    { nombre: 'Facturado', iva: 'con IVA', unidad: 'facturas', que_es: 'Facturas emitidas en el periodo por su total (con IVA), sin anuladas ni refacturadas. El mismo universo que el reporte de facturación.' },
  cobrado:      { nombre: 'Cobrado', iva: 'con IVA', unidad: 'cobros', que_es: 'Cobros activos recibidos en el periodo (lo que entró, IVA incluido). Los cobros anulados no cuentan.' },
  gastos:       { nombre: 'Gastos', iva: 'con IVA', unidad: 'gastos', que_es: 'Gastos registrados con fecha en el periodo por su total (con IVA), sin anulados. No incluye planilla ni pagos de deuda.' },
  por_facturar: { nombre: 'Producción terminada (por facturar)', iva: 'sin IVA', unidad: 'pruebas', que_es: 'Pruebas que se cobran y terminaron en el periodo (día de resultado), valoradas con su tarifa, sin IVA. Es lo que el periodo generó para facturar; `sin_facturar_Q` es lo que de eso sigue sin factura.' },
};

const r2 = (x: number) => Math.round(x * 100) / 100;
export type Sumador = (desde: string, hasta: string) => Promise<ValorMetrica>;

/**
 * Carga la base de la métrica UNA vez y devuelve cómo sumarla entre dos fechas (inclusive, 'YYYY-MM-DD').
 * Las tres primeras suman en memoria; la producción terminada consulta su reporte por rango (se guarda por rango).
 */
export async function cargarMetrica(metrica: Metrica): Promise<Sumador> {
  if (metrica === 'facturado') {
    const facturas = await getFacturasReporte();
    return async (desde, hasta) => {
      const t = totalesReporte(filtrarReporte(facturas, { desde, hasta }).filtradas);
      return { valor_Q: r2(t.totalQ), cantidad: t.numFacturas, extra: { sin_iva_Q: r2(t.subtotalQ), iva_Q: r2(t.ivaQ) } };
    };
  }
  if (metrica === 'cobrado') {
    const cobros = (await getCobrosCompletos()).filter(c => c.estadoCobro === 'Activo');
    return async (desde, hasta) => {
      const en = cobros.filter(c => { const f = (c.fechaCobro ?? '').slice(0, 10); return !!f && f >= desde && f <= hasta; });
      return { valor_Q: r2(en.reduce((s, c) => s + c.monto, 0)), cantidad: en.length };
    };
  }
  if (metrica === 'gastos') {
    const gastos = await getGastosRegistrados();
    return async (desde, hasta) => {
      const en = gastos.filter(g => g.fecha >= desde && g.fecha <= hasta);
      return { valor_Q: r2(en.reduce((s, g) => s + g.monto, 0)), cantidad: en.length, extra: { sin_iva_Q: r2(en.reduce((s, g) => s + (g.base ?? 0), 0)) } };
    };
  }
  const hechos = new Map<string, Promise<ValorMetrica>>();
  return (desde, hasta) => {
    const k = `${desde}|${hasta}`;
    let p = hechos.get(k);
    if (!p) {
      p = produccionMensual({ desde, hasta }).then(pm => {
        if (!pm) throw new Error('El reporte de producción no está disponible en esta base (falta la migración 025).');
        const meses = pm.meses;
        const s = (f: (m: typeof meses[number]) => number) => meses.reduce((a, m) => a + f(m), 0);
        return { valor_Q: r2(s(m => m.terminado_q)), cantidad: s(m => m.terminado_n), extra: { sin_facturar_Q: r2(s(m => m.backlog_q)), sin_facturar_pruebas: s(m => m.backlog_n), sin_tarifa_pruebas: s(m => m.sin_tarifa_n), ya_facturado_Q: r2(s(m => m.facturado_q)) } };
      });
      hechos.set(k, p);
    }
    return p;
  };
}
