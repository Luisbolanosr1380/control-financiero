/**
 * GASTOS — lectura para Auros (solo lectura).
 *
 * Los gastos nacen y viven en Supabase (flag 'gastos'): tabla `gastos`, con su proveedor y su centro de costo. Antes este
 * archivo leía la tabla vieja de Airtable, que ya no recibe gastos; por eso Auros contestaba cero.
 *
 * Reglas, las mismas de las pantallas que ya leen esta tabla:
 *  - Un gasto anulado no cuenta en ningún total.
 *  - Cuenta por pagar = gasto que no está Pagado ni Anulado y tiene monto. Si no trae fecha de vencimiento se estima a
 *    `CXP_DIAS_DEFAULT` días de la fecha del gasto y se marca como estimada. Es la regla de /tesoreria y de /flujo.
 *  - `monto` es el total del documento (con IVA); `base` es sin IVA y puede faltar.
 */
import { fetchAll } from '../supabase/client';
import { CXP_DIAS_DEFAULT } from '@/lib/tesoreria/fuentes';
import { sumarDiasIso } from '@/lib/db/periodos';

export interface Gasto {
  id: string;
  /** YYYY-MM-DD */ fecha: string;
  proveedor: string; proveedorNit: string;
  centroCosto: string; centroCostoCodigo: string;
  descripcion: string;
  /** total del documento, con IVA */ total: number;
  /** sin IVA; null si el gasto no lo trae */ base: number | null;
  iva: number;
  metodoPago: string;
  estado: string;
  /** YYYY-MM-DD o null */ fechaVencimiento: string | null;
}

const num = (v: unknown): number => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0; };
const txt = (v: unknown): string => String(v ?? '').trim();
const r2 = (x: number) => Math.round(x * 100) / 100;
const esAnulado = (estado: string) => /^anulado$/i.test(estado);
const esPagado = (estado: string) => /^pagado$/i.test(estado);
export const SIN_PROVEEDOR = '(sin proveedor)';
export const SIN_CENTRO = '(sin centro de costo)';

const SELECT = 'id, fecha, monto, base, iva, estado, metodo_pago, descripcion, fecha_vencimiento, proveedor:proveedores!gastos_proveedor_id_fkey(nombre, nit), centro:centros_costo(nombre, codigo_cc)';

/** Todos los gastos con fecha (incluye anulados: cada total decide), del más reciente al más viejo. */
export async function getGastos(): Promise<Gasto[]> {
  const filas = await fetchAll<Record<string, unknown>>('gastos', { select: SELECT });
  return filas.filter(g => g.fecha).map((g): Gasto => {
    const p = g.proveedor as { nombre?: string | null; nit?: string | null } | null, c = g.centro as { nombre?: string | null; codigo_cc?: string | null } | null;
    return {
      id: txt(g.id), fecha: txt(g.fecha).slice(0, 10),
      proveedor: txt(p?.nombre) || SIN_PROVEEDOR, proveedorNit: txt(p?.nit),
      centroCosto: txt(c?.nombre) || SIN_CENTRO, centroCostoCodigo: txt(c?.codigo_cc),
      descripcion: txt(g.descripcion), total: num(g.monto), base: g.base === null || g.base === undefined ? null : num(g.base), iva: num(g.iva),
      metodoPago: txt(g.metodo_pago), estado: txt(g.estado), fechaVencimiento: txt(g.fecha_vencimiento).slice(0, 10) || null,
    };
  }).sort((a, b) => b.fecha.localeCompare(a.fecha));
}

/* ── Totales ── */
export interface GrupoGasto { nombre: string; gastos: number; totalQ: number }
export interface ResumenGastos {
  gastos: number;
  /** con IVA */ totalQ: number;
  /** sin IVA, de los gastos que lo traen */ sinIvaQ: number;
  /** gastos sin base: su sin IVA no está en `sinIvaQ` */ sinBase: number;
  pagadoQ: number; porPagarQ: number;
  porProveedor: GrupoGasto[]; porCentroCosto: GrupoGasto[];
  lista: Gasto[];
}

function agrupar(lista: Gasto[], llave: (g: Gasto) => string): GrupoGasto[] {
  const m = new Map<string, GrupoGasto>();
  for (const g of lista) { const k = llave(g), x = m.get(k) ?? { nombre: k, gastos: 0, totalQ: 0 }; x.gastos++; x.totalQ += g.total; m.set(k, x); }
  return [...m.values()].map(x => ({ ...x, totalQ: r2(x.totalQ) })).sort((a, b) => b.totalQ - a.totalQ);
}

/** Resume una lista de gastos. Los anulados quedan fuera. */
export function resumirGastos(todos: Gasto[]): ResumenGastos {
  const lista = todos.filter(g => !esAnulado(g.estado));
  const suma = (xs: Gasto[]) => r2(xs.reduce((s, g) => s + g.total, 0));
  return {
    gastos: lista.length, totalQ: suma(lista),
    sinIvaQ: r2(lista.reduce((s, g) => s + (g.base ?? 0), 0)), sinBase: lista.filter(g => g.base === null).length,
    pagadoQ: suma(lista.filter(g => esPagado(g.estado))), porPagarQ: suma(lista.filter(g => !esPagado(g.estado))),
    porProveedor: agrupar(lista, g => g.proveedor), porCentroCosto: agrupar(lista, g => g.centroCosto),
    lista,
  };
}

/** Gastos con fecha entre `desde` y `hasta` (inclusive, YYYY-MM-DD). */
export async function getGastosEntre(desde: string, hasta: string): Promise<ResumenGastos> {
  return resumirGastos((await getGastos()).filter(g => g.fecha >= desde && g.fecha <= hasta));
}

/* ── Cuentas por pagar ── */
export interface CuentaPorPagar extends Gasto { /** YYYY-MM-DD */ vence: string; venceEstimado: boolean; /** negativo = ya venció */ diasParaVencer: number }
export interface CxpResumen { /** gastos registrados en total, sin anulados (0 = el módulo no tiene nada cargado) */ registrados: number; cuentas: number; totalQ: number; vencidas: number; vencidoQ: number; sinVencimiento: number; lista: CuentaPorPagar[] }

const diasDe = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000);

/** Gastos por pagar al día `hoy`, lo más urgente primero. Misma regla que las cuentas por pagar de /tesoreria. */
export async function getCxpPendientes(hoy: string): Promise<CxpResumen> {
  const todos = await getGastos();
  const lista = todos.filter(g => !esPagado(g.estado) && !esAnulado(g.estado) && g.total > 0).map((g): CuentaPorPagar => {
    const vence = g.fechaVencimiento ?? sumarDiasIso(g.fecha, CXP_DIAS_DEFAULT);
    return { ...g, vence, venceEstimado: !g.fechaVencimiento, diasParaVencer: diasDe(hoy, vence) };
  }).sort((a, b) => a.vence.localeCompare(b.vence) || b.total - a.total);
  const venc = lista.filter(g => g.diasParaVencer < 0);
  return {
    registrados: todos.filter(g => !esAnulado(g.estado)).length, cuentas: lista.length, totalQ: r2(lista.reduce((s, g) => s + g.total, 0)),
    vencidas: venc.length, vencidoQ: r2(venc.reduce((s, g) => s + g.total, 0)),
    sinVencimiento: lista.filter(g => g.venceEstimado).length, lista,
  };
}

/* ── Gastos por fecha, para las métricas por periodo de Auros ── */
export interface GastoRegistrado { fecha: string; /** total del documento, con IVA */ monto: number; /** sin IVA; null si el gasto no lo trae */ base: number | null; estado: string }

/** Todos los gastos con fecha, sin los anulados. */
export async function getGastosRegistrados(): Promise<GastoRegistrado[]> {
  return (await getGastos()).filter(g => !esAnulado(g.estado)).map(g => ({ fecha: g.fecha, monto: g.total, base: g.base, estado: g.estado }));
}
