/**
 * AUROS — herramientas de gastos y cuentas por pagar.
 *
 * Leen los gastos de Supabase por `src/lib/db/gastos` (antes iban a la tabla vieja de Airtable y contestaban cero).
 * Reciben nombres (proveedor, centro de costo) o NIT, nunca IDs internos. Solo lectura. Los montos dicen si llevan IVA.
 */
import { tool } from 'ai';
import { z } from 'zod';
import { getCxpPendientes, getGastos, resumirGastos, type CuentaPorPagar, type Gasto, type ResumenGastos } from '@/lib/db/gastos';
import { PERIODOS_NOMBRES, resolverPeriodo, textoDia, textoRango, type PeriodoNombre } from '@/lib/db/periodos';
import { obtenerFechaHoyGuatemala } from '@/lib/utils/fechas';

const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const soloNit = (t: string) => t.replace(/[^0-9kK]/g, '').toUpperCase();
const error = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) });
/** Si no hay ningún gasto registrado, un total en cero no significa «no gastamos»: significa que no se cargó nada. */
const SIN_GASTOS = 'No hay NINGÚN gasto registrado en el sistema (el módulo de Gastos no tiene documentos aprobados). Este cero no significa que no se gastó: decilo así y sugerí cargar las facturas de compra en /gastos. Ofrecé consultar lo que hay que pagar por deudas, planilla y pagos recurrentes (sin nombrar herramientas al usuario).';
const aviso = (registrados: number) => (registrados === 0 ? { aviso: SIN_GASTOS } : {});
const vivos = (todos: Gasto[]) => todos.filter(g => !/^anulado$/i.test(g.estado)).length;
const NOTA_IVA = 'total_con_iva_Q es el total de los documentos (con IVA). sin_iva_Q solo suma los gastos que traen su base; si gastos_sin_base > 0, está incompleto. Los anulados no cuentan.';

const periodoGastos = {
  periodo: z.enum(PERIODOS_NOMBRES).default('mes_actual').describe('Periodo sobre la FECHA del gasto: hoy, ayer, semana_actual, semana_pasada, ultimos_7_dias, ultimos_30_dias, mes_actual, mes_anterior, ultimos_3_meses, ultimos_6_meses, ytd, o rango (con desde y hasta).'),
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD inclusive (solo si periodo="rango")'),
  hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD inclusive (solo si periodo="rango")'),
  anio: z.number().int().min(2000).max(2100).optional().describe('Para un mes calendario específico: año YYYY (junto con mes). Tiene prioridad sobre periodo.'),
  mes: z.number().int().min(1).max(12).optional().describe('Para un mes calendario específico: mes 1-12 (junto con anio).'),
};
type PeriodoGastos = { periodo: PeriodoNombre; desde?: string; hasta?: string; anio?: number; mes?: number };

/** El rango pedido: un mes calendario (anio + mes) o uno de los periodos de Auros. Fechas de Guatemala. */
function rangoDe(p: PeriodoGastos): { desde: string; hasta: string; corte: string; texto: string; en_curso: boolean } {
  const hoy = obtenerFechaHoyGuatemala();
  if (p.anio && p.mes) {
    const mm = String(p.mes).padStart(2, '0'), desde = `${p.anio}-${mm}-01`;
    const hasta = `${p.anio}-${mm}-${String(new Date(Date.UTC(p.anio, p.mes, 0)).getUTCDate()).padStart(2, '0')}`;
    const enCurso = hoy >= desde && hoy <= hasta, corte = enCurso ? hoy : hasta;
    return { desde, hasta, corte, texto: textoRango(desde, corte), en_curso: enCurso };
  }
  const g = hoy.split('-').map(Number);
  const m = resolverPeriodo(p.periodo, new Date(g[0], g[1] - 1, g[2], 12), { desde: p.desde, hasta: p.hasta });
  return { desde: m.fecha_desde, hasta: m.fecha_hasta, corte: m.fecha_corte, texto: m.rango_texto, en_curso: m.estado_periodo === 'en_curso' };
}

const fila = (g: Gasto) => ({ fecha: g.fecha, proveedor: g.proveedor, centro_costo: g.centroCosto, descripcion: g.descripcion || null, total_con_iva_Q: g.total, estado: g.estado });
const filaCxp = (g: CuentaPorPagar) => ({ proveedor: g.proveedor, descripcion: g.descripcion || null, fecha_gasto: g.fecha, total_con_iva_Q: g.total, vence: g.vence, vencimiento_estimado: g.venceEstimado, dias_para_vencer: g.diasParaVencer });
const totales = (r: ResumenGastos) => ({ gastos: r.gastos, total_con_iva_Q: r.totalQ, sin_iva_Q: r.sinIvaQ, gastos_sin_base: r.sinBase, pagado_Q: r.pagadoQ, por_pagar_Q: r.porPagarQ });
const grupos = (xs: ResumenGastos['porProveedor'], n: number) => xs.slice(0, n).map(x => ({ nombre: x.nombre, gastos: x.gastos, total_con_iva_Q: x.totalQ }));

/** Busca por nombre (parcial, sin tildes) entre los nombres que existen en los gastos. Exacto gana; si no, los que lo contienen. */
function buscar(nombres: string[], consulta: string): string[] {
  const q = norm(consulta), unicos = [...new Set(nombres)];
  const exacto = unicos.filter(n => norm(n) === q);
  return exacto.length ? exacto : unicos.filter(n => norm(n).includes(q));
}

export const toolsGastos = {
  gastosDelMes: tool({
    description:
      'GASTOS de un periodo (por defecto, el mes en curso): cuántos, total con IVA y sin IVA, cuánto está pagado y cuánto por pagar, en qué centros de costo y con qué proveedores se gastó más. ' +
      'USAR para "¿cuánto gastamos este mes?", "¿cuánto gastamos esta semana / hoy / el mes pasado?", "¿en qué se nos fue la plata?", "gastos de octubre" (anio + mes). ' +
      'Para comparar contra otro periodo usar compararPeriodos(metrica=gastos).',
    parameters: z.object({ ...periodoGastos, limite: z.number().int().positive().max(60).default(15).describe('Máximo de gastos en el detalle') }),
    execute: async ({ limite, ...p }) => {
      try {
        const r = rangoDe(p as PeriodoGastos);
        const todos = await getGastos();
        const res = resumirGastos(todos.filter(g => g.fecha >= r.desde && g.fecha <= r.corte));
        return {
          ok: true, ...aviso(vivos(todos)), desde: r.desde, hasta: r.corte, rango_texto: r.texto, en_curso: r.en_curso, ...totales(res),
          por_centro_de_costo: grupos(res.porCentroCosto, 12), por_proveedor: grupos(res.porProveedor, 10),
          detalle: [...res.lista].sort((a, b) => b.total - a.total).slice(0, limite).map(fila),
          nota: NOTA_IVA,
        };
      } catch (e) { return error(e); }
    },
  }),

  gastosPorProveedor: tool({
    description:
      'GASTOS DE UN PROVEEDOR: cuánto se le ha gastado (total con IVA), cuántos documentos, cuánto se le debe todavía y el detalle. Busca por nombre (parcial) o NIT. ' +
      'Sin periodo trae todo lo registrado; con periodo (o anio + mes) solo ese rango. USAR para "¿cuánto le he gastado a X?", "¿qué gastos tengo de X?", "¿cuánto le pagamos a X este año?".',
    parameters: z.object({
      proveedor: z.string().min(2).describe('Nombre del proveedor (parcial) o su NIT, con o sin guion.'),
      periodo: periodoGastos.periodo.optional().describe('Opcional. Omitir para todo lo registrado. ' + (periodoGastos.periodo.description ?? '')),
      desde: periodoGastos.desde, hasta: periodoGastos.hasta, anio: periodoGastos.anio, mes: periodoGastos.mes,
      limite: z.number().int().positive().max(60).default(20),
    }),
    execute: async ({ proveedor, limite, ...p }) => {
      try {
        const todos = await getGastos();
        const nit = soloNit(proveedor);
        const porNit = nit.length >= 4 && /^[0-9-]+[kK]?$/.test(proveedor.trim()) ? [...new Set(todos.filter(g => soloNit(g.proveedorNit) === nit).map(g => g.proveedor))] : [];
        const hallados = porNit.length ? porNit : buscar(todos.map(g => g.proveedor), proveedor);
        if (!hallados.length) return { ok: false, motivo: 'proveedor_sin_gastos', nota: `No hay gastos registrados de un proveedor que coincida con «${proveedor.trim()}».` };
        if (hallados.length > 1) return { ok: false, motivo: 'varios_proveedores_coinciden', candidatos: hallados.slice(0, 12), nota: 'Pedile al usuario que precise cuál.' };
        const r = p.periodo || (p.anio && p.mes) ? rangoDe({ periodo: 'mes_actual', ...p } as PeriodoGastos) : null;
        const suyos = todos.filter(g => g.proveedor === hallados[0] && (!r || (g.fecha >= r.desde && g.fecha <= r.corte)));
        const res = resumirGastos(suyos);
        return {
          ok: true, proveedor: hallados[0], nit: suyos[0]?.proveedorNit || todos.find(g => g.proveedor === hallados[0])?.proveedorNit || null,
          ...(r ? { desde: r.desde, hasta: r.corte, rango_texto: r.texto } : { rango_texto: 'todo lo registrado', primer_gasto: res.lista.at(-1)?.fecha ?? null }),
          ...totales(res), ultimo_gasto: res.lista[0]?.fecha ?? null,
          detalle: res.lista.slice(0, limite).map(fila), nota: NOTA_IVA,
        };
      } catch (e) { return error(e); }
    },
  }),

  gastosPorCC: tool({
    description:
      'GASTOS POR CENTRO DE COSTO (línea de negocio o área) en un periodo (por defecto, el mes en curso). Sin centroCosto devuelve el desglose de todos; con centroCosto (nombre o código, parcial), el total de ese centro con sus proveedores y su detalle. ' +
      'USAR para "¿cuánto gastó [línea] este mes?", "gastos por centro de costo", "¿qué área gasta más?".',
    parameters: z.object({
      centroCosto: z.string().optional().describe('Nombre o código del centro de costo (parcial). Omitir para el desglose de todos.'),
      ...periodoGastos, limite: z.number().int().positive().max(60).default(15),
    }),
    execute: async ({ centroCosto, limite, ...p }) => {
      try {
        const r = rangoDe(p as PeriodoGastos);
        const todos = await getGastos(), enRango = todos.filter(g => g.fecha >= r.desde && g.fecha <= r.corte);
        const base = { ok: true as const, ...aviso(vivos(todos)), desde: r.desde, hasta: r.corte, rango_texto: r.texto, en_curso: r.en_curso };
        if (!centroCosto?.trim()) { const res = resumirGastos(enRango); return { ...base, ...totales(res), por_centro_de_costo: grupos(res.porCentroCosto, 40), nota: NOTA_IVA }; }
        const porCodigo = [...new Set(todos.filter(g => g.centroCostoCodigo && norm(g.centroCostoCodigo) === norm(centroCosto)).map(g => g.centroCosto))];
        const hallados = porCodigo.length ? porCodigo : buscar(todos.map(g => g.centroCosto), centroCosto);
        if (!hallados.length) return { ok: false, motivo: 'centro_de_costo_sin_gastos', centros_con_gastos: [...new Set(todos.map(g => g.centroCosto))].slice(0, 30), nota: `Ningún centro de costo con gastos coincide con «${centroCosto.trim()}».` };
        if (hallados.length > 1) return { ok: false, motivo: 'varios_centros_coinciden', candidatos: hallados.slice(0, 12), nota: 'Pedile al usuario que precise cuál.' };
        const res = resumirGastos(enRango.filter(g => g.centroCosto === hallados[0]));
        return { ...base, centro_de_costo: hallados[0], ...totales(res), por_proveedor: grupos(res.porProveedor, 10), detalle: [...res.lista].sort((a, b) => b.total - a.total).slice(0, limite).map(fila), nota: NOTA_IVA };
      } catch (e) { return error(e); }
    },
  }),

  cxpPendientes: tool({
    description:
      'CUENTAS POR PAGAR A PROVEEDORES: gastos registrados que todavía no se pagaron, con su vencimiento, lo más urgente primero, y cuánto de eso ya venció. Es un saldo al momento, no depende de periodo. ' +
      'USAR para "¿cuánto les debo a proveedores?", "¿qué gastos tengo por pagar?", "estado de las cuentas por pagar". NO incluye préstamos ni deudas (eso es getKPIsDeudas) ni planilla.',
    parameters: z.object({ limite: z.number().int().positive().max(80).default(25) }),
    execute: async ({ limite }) => {
      try {
        const hoy = obtenerFechaHoyGuatemala(), c = await getCxpPendientes(hoy);
        const agr = resumirGastos(c.lista);
        return {
          ok: true, ...aviso(c.registrados), al: textoDia(hoy), cuentas: c.cuentas, total_con_iva_Q: c.totalQ, vencidas: c.vencidas, vencido_con_iva_Q: c.vencidoQ, por_vencer_con_iva_Q: Math.round((c.totalQ - c.vencidoQ) * 100) / 100,
          con_vencimiento_estimado: c.sinVencimiento, por_proveedor: grupos(agr.porProveedor, 12), detalle: c.lista.slice(0, limite).map(filaCxp),
          nota: 'Montos con IVA. dias_para_vencer negativo = ya venció. vencimiento_estimado = el gasto no trae fecha de vencimiento y se asume a 30 días de su fecha.',
        };
      } catch (e) { return error(e); }
    },
  }),

  cxpVencidas: tool({
    description:
      'CUENTAS POR PAGAR VENCIDAS: los gastos por pagar cuyo vencimiento ya pasó (subconjunto de cxpPendientes), del más atrasado al menos. ' +
      'USAR para "¿qué le debo a proveedores que ya venció?", "¿qué gastos tengo vencidos?", "¿a qué proveedor le pago primero?".',
    parameters: z.object({ limite: z.number().int().positive().max(80).default(25) }),
    execute: async ({ limite }) => {
      try {
        const hoy = obtenerFechaHoyGuatemala(), c = await getCxpPendientes(hoy);
        const venc = c.lista.filter(g => g.diasParaVencer < 0);
        return {
          ok: true, ...aviso(c.registrados), al: textoDia(hoy), vencidas: c.vencidas, vencido_con_iva_Q: c.vencidoQ, de_un_total_por_pagar_con_iva_Q: c.totalQ,
          con_vencimiento_estimado: venc.filter(g => g.venceEstimado).length, por_proveedor: grupos(resumirGastos(venc).porProveedor, 12), detalle: venc.slice(0, limite).map(filaCxp),
          nota: 'Montos con IVA. dias_para_vencer negativo = días de atraso. vencimiento_estimado = el gasto no trae fecha de vencimiento y se asume a 30 días de su fecha.',
        };
      } catch (e) { return error(e); }
    },
  }),
};
