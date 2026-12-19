/**
 * AUROS AL DÍA · bloque 1 (periodos que la gente usa, compararPeriodos, resumenHoy) — validador.
 *
 *  A. Estático: los 6 periodos nuevos llegan a todas las tools con periodo; las dos tools nuevas existen, son de solo
 *     lectura y cada bloque sale de la función de su pantalla; el prompt las nombra.
 *  B. Puro: los periodos en un sábado, un lunes, un domingo y en el cambio de año; el rango en palabras; contra qué se
 *     compara cada periodo; la serie de 8 semanas; diferencia en Q y en %.
 *  C. HIT, datos sembrados (prefijo AUR-, se limpian): facturas, cobros y gastos de hoy, de ayer, de la semana pasada y
 *     de las 4 semanas anteriores. Cada tool se mide antes y después de sembrar: la diferencia tiene que ser lo sembrado.
 *     Lo que es saldo (por cobrar, por facturar, en proceso, pagos, bancos) se compara contra la función de `src/lib/db`
 *     que usa la pantalla.
 *  D. Con --modelo: 8 preguntas reales por el modelo de producción, con la herramienta esperada (humo; el banco
 *     completo de 30 preguntas va en el bloque 5 + 6).
 *
 * Uso: npx tsx --conditions=react-server scripts/validate-auros-periodos.ts hit [--sin-datos] [--modelo]
 */
import fs from 'node:fs';
import { soloHit } from './_solo-hit';

const base = soloHit('validate-auros-periodos.ts', process.argv[2]);   // escribe: solo HIT, pedido explícito (scripts/_solo-hit.ts)
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const fin = () => { console.log(`\n== ${pass} 🟢 / ${fail} 🔴 ==\n`); process.exit(fail ? 1 : 0); };
const leer = (p: string) => fs.readFileSync(p, 'utf8');
const Q = (n: number) => `Q${n.toLocaleString('en-US')}`;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type R = Record<string, any>;

(async () => {
  /* ───────────── A. Estático ───────────── */
  console.log('\nA. Estático');
  const tools = leer('src/lib/ai/tools.ts'), periodosSrc = leer('src/lib/db/periodos.ts'), prompt = leer('src/lib/ai/system-prompt.ts');
  const hoySrc = leer('src/lib/resumen/hoy.ts'), metSrc = leer('src/lib/resumen/metricas-periodo.ts'), cmpSrc = leer('src/lib/ai/comparar-periodos.ts');
  const NUEVOS = ['hoy', 'ayer', 'semana_actual', 'semana_pasada', 'ultimos_7_dias', 'ultimos_30_dias'];
  ok(NUEVOS.every(p => new RegExp(`\\| '${p}'`).test(periodosSrc) && new RegExp(`case '${p}'`).test(periodosSrc)), `periodos.ts resuelve los 6 nuevos: ${NUEVOS.join(', ')}`);
  ok(/const PERIODOS = PERIODOS_NOMBRES;/.test(tools) && /periodo: z\.enum\(PERIODOS\)/.test(tools), 'tools: PERIODOS sale de periodos.ts → los nuevos llegan a todas las tools que usan periodoParams');
  const conPeriodo = (tools.match(/parameters: periodoParams/g) ?? []).length;
  ok(conPeriodo >= 7, `${conPeriodo} tools reciben el periodo por periodoParams`);
  ok(/obtenerFechaHoyGuatemala\(\)\.split/.test(tools), 'el «hoy» de los periodos es el de Guatemala (obtenerFechaHoyGuatemala)');
  ok(/resumenHoy: tool\(/.test(tools) && /compararPeriodos: tool\(/.test(tools), 'tools nuevas: resumenHoy y compararPeriodos');
  ok(/metrica: z\.enum\(METRICAS\)/.test(tools) && /contra: z\.enum\(CONTRAS\)/.test(tools) && /'facturado', 'cobrado', 'gastos', 'por_facturar'/.test(metSrc) && /'periodo_anterior', 'mismo_periodo_mes_pasado', 'promedio_ultimas_4_semanas'/.test(cmpSrc),
    'compararPeriodos: metrica ∈ facturado | cobrado | gastos | por_facturar; contra ∈ periodo_anterior | mismo_periodo_mes_pasado | promedio_ultimas_4_semanas');
  ok(!/\.(insert|update|upsert|delete)\(/.test(tools + hoySrc + metSrc + cmpSrc) && !/\.rpc\(|supabase\(|fetchAll/.test(hoySrc + metSrc + cmpSrc), 'solo lectura: ninguna escritura, y los módulos nuevos no consultan la base por su cuenta');
  ok(/getFacturasReporte/.test(metSrc) && /filtrarReporte/.test(metSrc) && /getCobrosCompletos/.test(metSrc) && /getGastosRegistrados/.test(metSrc) && /produccionMensual/.test(metSrc),
    'métricas: reporte de facturación, cobros activos, gastos registrados y producción terminada (las funciones de sus pantallas)');
  ok(/getFacturasPendientesCobro/.test(hoySrc) && /vistaPorFacturar/.test(hoySrc) && /kpiAtrasados/.test(hoySrc) && /getEventosCaja/.test(hoySrc),
    'resumenHoy: por cobrar de facturas-pendientes, por facturar y atrasados de Por facturar · Agenda, pagos y bancos de /tesoreria');
  ok(/→ resumenHoy/.test(prompt) && /→ compararPeriodos/.test(prompt) && /PERIODO EXACTO E IVA/.test(prompt) && /Nunca estimes/.test(prompt), 'prompt: cuándo usar las dos tools, periodo exacto, IVA y «si no hay tool, decirlo»');

  /* ───────────── B. Puro ───────────── */
  console.log('\nB. Puro');
  const P = await import('../src/lib/db/periodos');
  const C = await import('../src/lib/ai/comparar-periodos');
  const en = (isoDia: string) => { const [y, m, d] = isoDia.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const r = (p: string, hoy: string, args?: { desde?: string; hasta?: string }) => P.resolverPeriodo(p as never, en(hoy), args);
  const rango = (m: { fecha_desde: string; fecha_hasta: string; fecha_corte: string }) => `${m.fecha_desde}→${m.fecha_hasta} (corte ${m.fecha_corte})`;
  const SAB = '2026-12-19';
  ok(rango(r('hoy', SAB)) === '2026-12-19→2026-12-19 (corte 2026-12-19)' && r('hoy', SAB).estado_periodo === 'en_curso' && r('hoy', SAB).rango_texto === 'el sábado 19 de diciembre de 2026', `sábado 19-dic · hoy: ${r('hoy', SAB).rango_texto}, en curso`);
  ok(rango(r('ayer', SAB)) === '2026-12-18→2026-12-18 (corte 2026-12-18)' && r('ayer', SAB).estado_periodo === 'cerrado', `ayer: ${r('ayer', SAB).rango_texto}, cerrado`);
  ok(rango(r('semana_actual', SAB)) === '2026-12-14→2026-12-20 (corte 2026-12-19)' && r('semana_actual', SAB).rango_texto === 'del lunes 14 al sábado 19 de diciembre de 2026' && r('semana_actual', SAB).dias_transcurridos === 6 && r('semana_actual', SAB).dias_totales === 7,
    `semana_actual: ${r('semana_actual', SAB).rango_texto} (6 de 7 días)`);
  ok(rango(r('semana_pasada', SAB)) === '2026-12-07→2026-12-13 (corte 2026-12-13)' && r('semana_pasada', SAB).rango_texto === 'del lunes 7 al domingo 13 de diciembre de 2026' && r('semana_pasada', SAB).estado_periodo === 'cerrado',
    `semana_pasada: ${r('semana_pasada', SAB).rango_texto}, cerrada`);
  ok(rango(r('ultimos_7_dias', SAB)) === '2026-12-13→2026-12-19 (corte 2026-12-19)' && r('ultimos_7_dias', SAB).dias_totales === 7, `ultimos_7_dias: ${r('ultimos_7_dias', SAB).rango_texto}`);
  ok(rango(r('ultimos_30_dias', SAB)) === '2026-11-20→2026-12-19 (corte 2026-12-19)' && r('ultimos_30_dias', SAB).dias_totales === 30 && r('ultimos_30_dias', SAB).rango_texto === 'del viernes 20 de noviembre al sábado 19 de diciembre de 2026',
    `ultimos_30_dias: ${r('ultimos_30_dias', SAB).rango_texto}`);
  ok(rango(r('semana_actual', '2026-12-14')) === '2026-12-14→2026-12-20 (corte 2026-12-14)' && r('semana_actual', '2026-12-14').rango_texto === 'el lunes 14 de diciembre de 2026' && r('semana_pasada', '2026-12-14').fecha_desde === '2026-12-07',
    'un lunes: la semana actual es solo ese lunes; la pasada, la del 7');
  ok(rango(r('semana_actual', '2026-12-20')) === '2026-12-14→2026-12-20 (corte 2026-12-20)' && r('semana_pasada', '2026-12-20').fecha_hasta === '2026-12-13', 'un domingo: la semana sigue siendo la del lunes 14 (lunes a domingo)');
  ok(r('ayer', '2027-01-01').fecha_desde === '2026-12-31' && rango(r('semana_actual', '2027-01-01')) === '2026-12-28→2027-01-03 (corte 2027-01-01)' && r('semana_actual', '2027-01-01').rango_texto === 'del lunes 28 de diciembre de 2026 al viernes 1 de enero de 2027'
    && r('ultimos_7_dias', '2027-01-01').fecha_desde === '2026-12-26', `cambio de año: ${r('semana_actual', '2027-01-01').rango_texto}`);
  ok(rango(r('mes_actual', SAB)) === '2026-12-01→2026-12-31 (corte 2026-12-19)' && rango(r('mes_anterior', SAB)) === '2026-11-01→2026-11-30 (corte 2026-11-30)' && rango(r('ultimos_3_meses', SAB)) === '2026-09-01→2026-11-30 (corte 2026-11-30)'
    && rango(r('ytd', SAB)) === '2026-01-01→2026-12-31 (corte 2026-12-19)' && rango(r('rango', SAB, { desde: '2026-10-05', hasta: '2026-10-09' })) === '2026-10-05→2026-10-09 (corte 2026-10-09)',
    'los periodos que ya existían no cambian (mes_actual, mes_anterior, ultimos_3_meses, ytd, rango) y ganan el corte y el rango en palabras');
  ok(P.PERIODOS_NOMBRES.length === 12 && NUEVOS.every(p => (P.PERIODOS_NOMBRES as readonly string[]).includes(p)), '12 periodos en total');

  const ref = (p: string, hoy: string, contra: string, args?: { desde?: string; hasta?: string }) => { const x = C.referenciaDe(p as never, C.ventanaMedida(r(p, hoy, args)), contra as never); return x.ok ? x.ventanas.map(v => `${v.desde}→${v.hasta}`).join(' | ') : `error: ${x.error}`; };
  ok(ref('hoy', SAB, 'periodo_anterior') === '2026-12-18→2026-12-18' && ref('ayer', SAB, 'periodo_anterior') === '2026-12-17→2026-12-17', 'periodo_anterior · hoy contra ayer; ayer contra anteayer');
  ok(ref('semana_actual', SAB, 'periodo_anterior') === '2026-12-07→2026-12-12', 'periodo_anterior · semana en curso (lun 14–sáb 19) contra la pasada a la misma altura (lun 7–sáb 12), no contra la semana completa');
  ok(ref('semana_pasada', SAB, 'periodo_anterior') === '2026-11-30→2026-12-06' && ref('ultimos_7_dias', SAB, 'periodo_anterior') === '2026-12-06→2026-12-12' && ref('ultimos_30_dias', SAB, 'periodo_anterior') === '2026-10-21→2026-11-19',
    'periodo_anterior · semana pasada contra la anterior; últimos 7 y 30 días contra los 7 y 30 previos');
  ok(ref('mes_actual', SAB, 'periodo_anterior') === '2026-11-01→2026-11-19' && ref('mes_anterior', SAB, 'periodo_anterior') === '2026-10-01→2026-10-31' && ref('ytd', SAB, 'periodo_anterior') === '2025-01-01→2025-12-19'
    && ref('ultimos_3_meses', SAB, 'periodo_anterior') === '2026-06-01→2026-08-31', 'periodo_anterior · mes en curso contra el anterior al mismo día; mes cerrado contra el mes previo; año a la fecha contra el año pasado a la misma fecha');
  ok(ref('mes_actual', '2026-03-31', 'periodo_anterior') === '2026-02-01→2026-02-28', '31 de marzo: el mes anterior «al mismo día» se acota al 28 de febrero');
  ok(ref('hoy', SAB, 'mismo_periodo_mes_pasado') === '2026-11-21→2026-11-21' && ref('semana_pasada', SAB, 'mismo_periodo_mes_pasado') === '2026-11-09→2026-11-15' && ref('semana_actual', SAB, 'mismo_periodo_mes_pasado') === '2026-11-16→2026-11-21',
    'mismo_periodo_mes_pasado · días y semanas: 4 semanas antes (sábado contra sábado, lunes–domingo contra lunes–domingo)');
  ok(ref('mes_actual', SAB, 'mismo_periodo_mes_pasado') === '2026-11-01→2026-11-19' && ref('mes_anterior', SAB, 'mismo_periodo_mes_pasado') === '2026-10-01→2026-10-31' && ref('ultimos_30_dias', SAB, 'mismo_periodo_mes_pasado') === '2026-10-20→2026-11-19',
    'mismo_periodo_mes_pasado · meses: un mes calendario antes (un mes completo cae en el mes completo anterior)');
  ok(ref('semana_pasada', SAB, 'promedio_ultimas_4_semanas') === '2026-11-30→2026-12-06 | 2026-11-23→2026-11-29 | 2026-11-16→2026-11-22 | 2026-11-09→2026-11-15' && ref('hoy', SAB, 'promedio_ultimas_4_semanas') === '2026-12-12→2026-12-12 | 2026-12-05→2026-12-05 | 2026-11-28→2026-11-28 | 2026-11-21→2026-11-21',
    'promedio_ultimas_4_semanas · la misma ventana 7, 14, 21 y 28 días antes (hoy sábado contra los 4 sábados anteriores)');
  ok(/^error: .*hasta 7 días/.test(ref('mes_actual', SAB, 'promedio_ultimas_4_semanas')) && /^error/.test(ref('ultimos_30_dias', SAB, 'promedio_ultimas_4_semanas')), 'promedio_ultimas_4_semanas con un periodo de más de 7 días → error claro, sin número');
  const sem = C.semanasRecientes(SAB, 8);
  ok(sem.length === 8 && sem[0].desde === '2026-10-26' && sem[0].hasta === '2026-11-01' && sem[6].desde === '2026-12-07' && sem[6].hasta === '2026-12-13' && !sem[6].en_curso && sem[7].desde === '2026-12-14' && sem[7].hasta === SAB && sem[7].en_curso,
    'serie: 8 semanas de lunes a domingo; la última va de lunes a hoy y sale en curso');
  const d1 = C.diferencia(5600, 2800), d2 = C.diferencia(0, 0), d3 = C.diferencia(100, 0), d4 = C.diferencia(750, 1000);
  ok(d1.diferencia_Q === 2800 && d1.diferencia_pct === 100 && d1.direccion === 'sube' && d2.diferencia_pct === null && d2.direccion === 'igual' && d3.diferencia_pct === null && d4.diferencia_Q === -250 && d4.diferencia_pct === -25 && d4.direccion === 'baja',
    'diferencia: Q y % (sin % cuando la referencia es 0)');
  ok(C.promedio([1120, 2240, 3360, 4480]) === 2800 && C.sumarMesesIso('2026-03-31', -1) === '2026-02-28' && C.sumarMesesIso('2026-01-15', -1) === '2025-12-15', 'promedio y corrimiento de meses');

  if (process.argv.includes('--sin-datos')) return fin();

  /* ───────────── C. Tools en HIT ───────────── */
  console.log(`\nC. Tools de Auros en ${base.toUpperCase()} (datos sembrados)`);
  const { supabase } = await import('../src/lib/supabase/client');
  const sb = supabase()!;
  const { aiTools } = await import('../src/lib/ai/tools');
  const { obtenerFechaHoyGuatemala } = await import('../src/lib/utils/fechas');
  const hoy = obtenerFechaHoyGuatemala();
  const L = P.lunesDe(hoy), dia = (n: number) => P.sumarDiasIso(hoy, n), lun = (n: number) => P.sumarDiasIso(L, n);
  const STAMP = Date.now().toString(36), TAG = `AUR-${STAMP}`;
  const creados: Array<[string, string]> = [];
  const crear = async (tabla: string, fila: R) => {
    const { data, error } = await sb.from(tabla).insert(fila).select('id').single();
    if (error) throw new Error(`${tabla}: ${error.message}`);
    creados.push([tabla, String(data.id)]); return String(data.id);
  };
  const ejecutar = async (t: unknown, args: unknown): Promise<R> => ((t as { execute: (a: unknown, o: unknown) => Promise<R> }).execute)(args, { toolCallId: 'x', messages: [] });

  // Lo sembrado, con IVA. `en(desde, hasta)` = cuánto de lo sembrado cae en un rango: la cuenta aparte.
  const FACT = [{ k: 'H', f: hoy, q: 1120 }, { k: 'A', f: dia(-1), q: 2240 }, { k: 'S1', f: lun(-6), q: 5600 }, { k: 'S2', f: lun(-13), q: 1120 }, { k: 'S3', f: lun(-20), q: 2240 }, { k: 'S4', f: lun(-27), q: 3360 }, { k: 'S5', f: lun(-34), q: 4480 }];
  const COBR = [{ f: hoy, q: 500 }, { f: dia(-1), q: 300 }];
  const GAST = [{ f: hoy, q: 112, b: 100 }, { f: lun(-7), q: 224, b: 200 }];
  const cae = (xs: { f: string; q: number }[], desde: string, hasta: string) => xs.filter(x => x.f >= desde && x.f <= hasta).reduce((s, x) => s + x.q, 0);
  const PERIODOS_C = NUEVOS;
  const COMPARAS: Array<{ metrica: string; periodo: string; contra: string }> = [
    { metrica: 'facturado', periodo: 'hoy', contra: 'periodo_anterior' }, { metrica: 'facturado', periodo: 'semana_actual', contra: 'periodo_anterior' },
    { metrica: 'facturado', periodo: 'semana_pasada', contra: 'promedio_ultimas_4_semanas' }, { metrica: 'facturado', periodo: 'semana_pasada', contra: 'mismo_periodo_mes_pasado' },
    { metrica: 'facturado', periodo: 'ultimos_7_dias', contra: 'periodo_anterior' }, { metrica: 'facturado', periodo: 'mes_actual', contra: 'periodo_anterior' },
    { metrica: 'cobrado', periodo: 'hoy', contra: 'periodo_anterior' }, { metrica: 'gastos', periodo: 'hoy', contra: 'periodo_anterior' }, { metrica: 'gastos', periodo: 'semana_pasada', contra: 'periodo_anterior' },
  ];
  const medir = async () => ({
    resumen: await ejecutar(aiTools.resumenHoy, {}),
    kpis: Object.fromEntries(await Promise.all(PERIODOS_C.map(async p => [p, await ejecutar(aiTools.getKPIs, { periodo: p })] as const))) as Record<string, R>,
    cobros: Object.fromEntries(await Promise.all(['hoy', 'ayer'].map(async p => [p, await ejecutar(aiTools.getCobrosPorPeriodo, { periodo: p, limite: 5 })] as const))) as Record<string, R>,
    comp: await Promise.all(COMPARAS.map(c => ejecutar(aiTools.compararPeriodos, c))),
  });

  try {
    const antes = await medir();
    const cli = await crear('clientes', { airtable_id: `sbwaur${STAMP}a`, razon_social: `${TAG} ALFA`, nombre_empresa: `${TAG} ALFA` });
    const facId: Record<string, string> = {};
    for (const x of FACT) facId[x.k] = await crear('facturas_clientes', { airtable_id: `sbwaur${STAMP}${x.k.toLowerCase()}`, no_factura: `${TAG}-${x.k}`, cliente_id: cli, fecha_emision: x.f, total: x.q, subtotal: Math.round((x.q / 1.12) * 100) / 100, iva: Math.round((x.q - x.q / 1.12) * 100) / 100, estado: 'EMITIDA' });
    await crear('facturas_clientes', { airtable_id: `sbwaur${STAMP}x`, no_factura: `${TAG}-X`, cliente_id: cli, fecha_emision: hoy, total: 9999, subtotal: 9999, estado: 'ANULADO' });   // anulada: no suma
    for (const [i, c] of COBR.entries()) await crear('cobros_clientes', { airtable_id: `sbwaur${STAMP}c${i}`, factura_id: facId.S1, fecha_cobro: c.f, monto_cobrado: c.q, metodo: 'Transferencia', moneda: 'GTQ', tipo_cambio: 1, estado_cobro: 'Activo', referencia: `${TAG}-C${i}` });
    for (const g of GAST) await crear('gastos', { fecha: g.f, monto: g.q, base: g.b, iva: g.q - g.b, metodo_pago: 'Contado', estado: 'Pagado', descripcion: TAG });
    await crear('gastos', { fecha: hoy, monto: 999, base: 999, metodo_pago: 'Contado', estado: 'Anulado', descripcion: TAG });   // anulado: no suma
    const desp = await medir();

    console.log('\n  C1. resumenHoy');
    const a = antes.resumen, b = desp.resumen;
    ok(b.hoy === hoy && b.fecha_texto === P.textoDia(hoy) && /sigue en curso/.test(b.aviso), `resumen de ${b.fecha_texto}, con el aviso de que el día sigue en curso`);
    ok(b.facturado_hoy.disponible && b.facturado_hoy.total_con_iva_Q - a.facturado_hoy.total_con_iva_Q === 1120 && Math.round((b.facturado_hoy.sin_iva_Q - a.facturado_hoy.sin_iva_Q) * 100) === 100000 && b.facturado_hoy.facturas - a.facturado_hoy.facturas === 1,
      `facturado hoy: +${Q(1120)} con IVA (+${Q(1000)} sin IVA), +1 factura; la anulada de ${Q(9999)} no suma`);
    ok(b.cobrado_hoy.disponible && b.cobrado_hoy.cobrado_Q - a.cobrado_hoy.cobrado_Q === 500 && b.cobrado_hoy.cobros - a.cobrado_hoy.cobros === 1, `cobrado hoy: +${Q(500)}, +1 cobro (el de ayer no entra)`);
    const { getFacturasPendientesCobro } = await import('../src/lib/db/facturas-pendientes');
    const pend = (await getFacturasPendientesCobro()).totales;
    ok(b.por_cobrar.disponible && b.por_cobrar.total_Q === Math.round(pend.saldoTotalQ * 100) / 100 && b.por_cobrar.vencido_Q === Math.round(pend.saldoVencidoQ * 100) / 100 && b.por_cobrar.facturas === pend.numFacturas && b.por_cobrar.cedido_a_factoraje_Q === Math.round(pend.saldoCedidoQ * 100) / 100,
      `por cobrar = facturas-pendientes: ${Q(b.por_cobrar.total_Q)} en ${b.por_cobrar.facturas} facturas, vencido ${Q(b.por_cobrar.vencido_Q)}; cedido a factoraje aparte (${Q(b.por_cobrar.cedido_a_factoraje_Q)})`);
    const sembradoPorCobrar = FACT.reduce((s, x) => s + x.q, 0) - COBR.reduce((s, x) => s + x.q, 0);
    ok(Math.round((b.por_cobrar.total_Q - a.por_cobrar.total_Q) * 100) === sembradoPorCobrar * 100 && b.por_cobrar.facturas - a.por_cobrar.facturas === FACT.length, `por cobrar sube lo sembrado menos lo cobrado: +${Q(sembradoPorCobrar)}, +${FACT.length} facturas`);
    const { vistaPorFacturar } = await import('../src/lib/db/facturacion-agenda');
    const { kpiAtrasados } = await import('../src/lib/facturacion-agenda/antiguedad');
    const v = await vistaPorFacturar();
    const pf = b.por_facturar;
    ok(pf.disponible && pf.listo.pruebas === v.kpis.listos && pf.listo.sin_iva_Q === Math.round(v.kpis.totalSinIva * 100) / 100 && pf.listo.con_iva_Q === Math.round(v.kpis.totalConIva * 100) / 100 && pf.sin_tarifa_pruebas === v.kpis.sinTarifa && pf.sin_mapear.pruebas === v.kpis.sinMapear,
      `por facturar · listo = Por facturar · Agenda: ${pf.listo?.pruebas} pruebas, ${Q(pf.listo?.sin_iva_Q)} sin IVA / ${Q(pf.listo?.con_iva_Q)} con IVA; ${pf.sin_tarifa_pruebas} sin tarifa, ${pf.sin_mapear?.pruebas} sin mapear`);
    const dets = (['borrador', 'enviada', 'con_observaciones', 'aprobada'] as const).reduce((s, e) => ({ n: s.n + v.detalles[e].n, q: s.q + v.detalles[e].total }), { n: 0, q: 0 });
    ok(pf.en_detalles.detalles === dets.n && pf.en_detalles.total_con_iva_Q === Math.round(dets.q * 100) / 100 && pf.en_detalles.por_estado.length === 4, `por facturar · en detalles sin factura: ${pf.en_detalles?.detalles} detalles, ${Q(pf.en_detalles?.total_con_iva_Q)} con IVA`);
    const atr = v.antiguedad ? kpiAtrasados([...v.grupos, ...v.antiguedad.soloEnDetalle], hoy) : null;
    ok(atr ? pf.atrasado.disponible && pf.atrasado.clientes === atr.clientes && pf.atrasado.pruebas === atr.pruebas && pf.atrasado.sin_iva_Q === Math.round(atr.monto * 100) / 100 && pf.atrasado.dias_desde === 30 : pf.atrasado.disponible === false,
      atr ? `por facturar · atrasado +30 días = el KPI de la lista: ${pf.atrasado?.clientes} clientes, ${pf.atrasado?.pruebas} pruebas, ${Q(pf.atrasado?.sin_iva_Q)} sin IVA` : 'sin la 046 el atrasado sale «no disponible», sin número');
    const ep = v.enProceso?.total;
    ok(ep ? b.en_proceso.disponible && b.en_proceso.estimado_sin_iva_Q === Math.round(ep.valor * 100) / 100 && b.en_proceso.pruebas === ep.pruebas && b.en_proceso.pruebas_sin_estimar === ep.sinEstimar : b.en_proceso.disponible === false,
      ep ? `en proceso estimado = «En proceso (al terminar)»: ${Q(b.en_proceso?.estimado_sin_iva_Q)} sin IVA en ${b.en_proceso?.pruebas} pruebas` : 'en proceso «no disponible»');
    const { getEventosCaja, saldoInicial } = await import('../src/lib/tesoreria/fuentes');
    const fin7 = P.sumarDiasIso(hoy, 6);
    const egresos = (await getEventosCaja(hoy, fin7)).eventos.filter(e => e.tipo === 'egreso');
    const sumQ = (xs: typeof egresos) => Math.round(xs.reduce((s, e) => s + e.monto, 0) * 100) / 100;
    const pp = b.pagos_programados;
    ok(pp.disponible && pp.hoy.total_Q === sumQ(egresos.filter(e => e.fecha === hoy)) && pp.semana.total_Q === sumQ(egresos.filter(e => e.fecha >= hoy && e.fecha <= fin7)) && pp.semana.desde === hoy && pp.semana.hasta === fin7 && pp.atrasados.total_Q === sumQ(egresos.filter(e => e.fecha < hoy)),
      `pagos programados = egresos de /tesoreria: hoy ${Q(pp.hoy?.total_Q)} (${pp.hoy?.pagos}), ${pp.semana?.rango_texto} ${Q(pp.semana?.total_Q)} (${pp.semana?.pagos}); atrasados aparte ${Q(pp.atrasados?.total_Q)}`);
    const caja = await saldoInicial(hoy);
    ok(caja.fuente === 'sin_bancos' ? b.saldo_bancos.disponible === false : b.saldo_bancos.disponible && b.saldo_bancos.total_Q === caja.total && b.saldo_bancos.cuentas === caja.bancos.length,
      caja.fuente === 'sin_bancos' ? 'saldo de bancos: no hay cuentas cargadas → «no disponible», sin número' : `saldo de bancos = caja de /tesoreria: ${Q(b.saldo_bancos?.total_Q)} en ${b.saldo_bancos?.cuentas} cuentas`);

    console.log('\n  C2. Periodos nuevos en las tools que ya existían');
    for (const p of PERIODOS_C) {
      const m = desp.kpis[p].metadata, esp = cae(FACT, m.fecha_desde, m.fecha_hasta), espC = cae(COBR, m.fecha_desde, m.fecha_hasta);
      const dF = desp.kpis[p].flujo_del_periodo.facturadoQ - antes.kpis[p].flujo_del_periodo.facturadoQ, dC = desp.kpis[p].flujo_del_periodo.cobradoQ - antes.kpis[p].flujo_del_periodo.cobradoQ;
      ok(dF === esp && dC === espC && m.periodo_solicitado === p && typeof m.rango_texto === 'string', `getKPIs(${p}) · ${m.rango_texto}: facturado +${Q(dF)} (sembrado ${Q(esp)}), cobrado +${Q(dC)} (sembrado ${Q(espC)})`);
    }
    ok(desp.cobros.hoy.sumaQ - antes.cobros.hoy.sumaQ === 500 && desp.cobros.ayer.sumaQ - antes.cobros.ayer.sumaQ === 300 && desp.cobros.ayer.metadata.fecha_desde === dia(-1), `getCobrosPorPeriodo: hoy +${Q(500)}, ayer +${Q(300)}`);

    console.log('\n  C3. compararPeriodos');
    for (const [i, c] of COMPARAS.entries()) {
      const x = desp.comp[i], y = antes.comp[i];
      if (!x.ok || !y.ok) { ok(false, `${c.metrica} · ${c.periodo} vs ${c.contra}: ${x.error ?? y.error}`); continue; }
      const xs = c.metrica === 'facturado' ? FACT : c.metrica === 'cobrado' ? COBR : GAST;
      const espP = cae(xs, x.periodo.desde, x.periodo.hasta);
      const vent: { desde: string; hasta: string }[] = x.referencia.ventanas ?? [{ desde: x.referencia.desde, hasta: x.referencia.hasta }];
      const espR = vent.reduce((s, w) => s + cae(xs, w.desde, w.hasta), 0) / vent.length;
      const dP = Math.round((x.periodo.valor_Q - y.periodo.valor_Q) * 100) / 100, dR = Math.round((x.referencia.valor_Q - y.referencia.valor_Q) * 100) / 100;
      const difOk = x.diferencia_Q === Math.round((x.periodo.valor_Q - x.referencia.valor_Q) * 100) / 100 && (x.referencia.valor_Q > 0 ? x.diferencia_pct === Number((((x.periodo.valor_Q - x.referencia.valor_Q) / x.referencia.valor_Q) * 100).toFixed(1)) : x.diferencia_pct === null);
      ok(dP === espP && dR === espR && difOk && x.serie_semanal.length === 8 && x.serie_semanal[7].en_curso === true, `${c.metrica} · ${x.periodo.rango_texto} vs ${c.contra} (${x.referencia.rango_texto}): periodo +${Q(dP)}, referencia +${Q(dR)}; diferencia ${Q(x.diferencia_Q)}${x.diferencia_pct === null ? '' : ` (${x.diferencia_pct}%)`}`);
    }
    const sp = desp.comp[2], spA = antes.comp[2];
    ok(sp.ok && sp.periodo.desde === lun(-7) && sp.periodo.hasta === lun(-1) && sp.referencia.valor_Q - spA.referencia.valor_Q === 2800 && sp.referencia.ventanas.length === 4 && sp.metrica.iva === 'con IVA',
      `«la última semana contra las anteriores»: la referencia sube ${Q(2800)} = promedio de lo sembrado en las 4 semanas previas (${Q(1120)}, ${Q(2240)}, ${Q(3360)}, ${Q(4480)}); dice que es con IVA`);
    const serieD = sp.serie_semanal.map((w: R, i: number) => Math.round((w.valor_Q - spA.serie_semanal[i].valor_Q) * 100) / 100), serieEsp = sp.serie_semanal.map((w: R) => cae(FACT, w.desde, w.hasta));
    ok(JSON.stringify(serieD) === JSON.stringify(serieEsp), `serie de 8 semanas: cada semana sube lo sembrado en ella (${serieEsp.map(Q).join(' · ')})`);
    const { produccionMensual } = await import('../src/lib/db/facturacion-agenda');
    const prod = await ejecutar(aiTools.compararPeriodos, { metrica: 'por_facturar', periodo: 'semana_pasada', contra: 'periodo_anterior' });
    const pm = await produccionMensual({ desde: lun(-7), hasta: lun(-1) });
    ok(pm ? prod.ok && prod.periodo.valor_Q === Math.round(pm.meses.reduce((s, m) => s + m.terminado_q, 0) * 100) / 100 && prod.periodo.cantidad === pm.meses.reduce((s, m) => s + m.terminado_n, 0) && prod.metrica.iva === 'sin IVA' && prod.serie_semanal.length === 8 : prod.ok === false,
      pm ? `por_facturar (producción terminada) · ${prod.periodo?.rango_texto} = reporte de producción: ${Q(prod.periodo?.valor_Q)} sin IVA en ${prod.periodo?.cantidad} pruebas` : 'sin la 025, por_facturar responde «no disponible», sin número');
    const e1 = await ejecutar(aiTools.compararPeriodos, { metrica: 'facturado', periodo: 'mes_actual', contra: 'promedio_ultimas_4_semanas' }), e2 = await ejecutar(aiTools.compararPeriodos, { metrica: 'facturado', periodo: 'rango', contra: 'periodo_anterior' });
    ok(e1.ok === false && /hasta 7 días/.test(e1.error) && e1.periodo === undefined && e2.ok === false && /desde y hasta/.test(e2.error), 'pedidos que no se pueden responder (promedio sobre un mes; rango sin fechas) → error claro y ningún número');
  } catch (e) {
    ok(false, `error: ${e instanceof Error ? e.message : e}`);
  } finally {
    for (const t of ['cobros_clientes', 'gastos', 'facturas_clientes', 'clientes']) {
      const ids = creados.filter(([x]) => x === t).map(([, id]) => id);
      if (ids.length) { const { error } = await sb.from(t).delete().in('id', ids); if (error) console.log(`  ⚠️ limpieza ${t}: ${error.message}`); }
    }
    const cuenta = async (t: string, col: string) => (await sb.from(t).select('id', { count: 'exact', head: true }).like(col, `${TAG}%`)).count ?? 0;
    const restos = await Promise.all([cuenta('facturas_clientes', 'no_factura'), cuenta('clientes', 'razon_social'), cuenta('cobros_clientes', 'referencia'), cuenta('gastos', 'descripcion')]);
    ok(restos.every(n => n === 0), `limpieza verificada: 0 filas con ${TAG} (facturas, clientes, cobros, gastos)`);
  }

  /* ───────────── D. Modelo (opcional) ───────────── */
  if (process.argv.includes('--modelo')) {
    console.log('\nD. Preguntas reales por el modelo (humo)');
    const { generateText } = await import('ai');
    const { googleConHerramientas: google, MODELO_AUROS } = await import('../src/lib/ai/modelo');
    const { buildSystemPrompt, hoyGuatemala } = await import('../src/lib/ai/system-prompt');
    const PREGUNTAS: Array<{ q: string; tools: string[]; args?: R }> = [
      { q: '¿Cómo vamos hoy?', tools: ['resumenHoy'] },
      { q: '¿Cuánto se facturó hoy?', tools: ['resumenHoy'] },
      { q: '¿Cuánto recuperamos hoy?', tools: ['resumenHoy'] },
      { q: '¿Cuánto tengo pendiente de cobro hoy?', tools: ['resumenHoy', 'getPendientesCobro'] },
      { q: '¿Cuánto tengo por facturar?', tools: ['resumenHoy'] },
      { q: '¿Cuánto facturamos la última semana y cómo se compara con las anteriores?', tools: ['compararPeriodos'], args: { metrica: 'facturado', periodo: 'semana_pasada' } },
      { q: '¿Cobramos más esta semana que la pasada?', tools: ['compararPeriodos'], args: { metrica: 'cobrado', periodo: 'semana_actual' } },
      { q: '¿Cuánto cobramos ayer?', tools: ['getCobrosPorPeriodo', 'getKPIs'], args: { periodo: 'ayer' } },
    ];
    console.log('\n  | Pregunta | Herramienta esperada | Herramienta usada | |\n  |---|---|---|---|');
    let bien = 0;
    for (const p of PREGUNTAS) {
      let usadas: Array<{ nombre: string; args: R }> = [], err = '';
      try {
        const res = await generateText({ model: google(MODELO_AUROS), system: buildSystemPrompt(hoyGuatemala(), ''), messages: [{ role: 'user', content: p.q }], tools: aiTools, maxSteps: 8, temperature: 0.3 });
        if (process.argv.includes('--respuestas')) console.log(`\n--- ${p.q}\n${res.text.trim()}\n---`);
        usadas = res.steps.flatMap(s => (s.toolCalls ?? []).map(c => ({ nombre: c.toolName, args: c.args as R })));
      } catch (e) { err = e instanceof Error ? e.message.slice(0, 80) : String(e); }
      const primera = usadas[0];
      const acierta = !!primera && p.tools.includes(primera.nombre) && Object.entries(p.args ?? {}).every(([k, val]) => primera.args?.[k] === val);
      if (acierta) bien++;
      console.log(`  | ${p.q} | ${p.tools.join(' o ')}${p.args ? ` (${Object.entries(p.args).map(([k, val]) => `${k}=${val}`).join(', ')})` : ''} | ${err ? `error: ${err}` : usadas.map(u => `${u.nombre}${Object.keys(u.args ?? {}).length ? `(${Object.entries(u.args).map(([k, val]) => `${k}=${val}`).join(', ')})` : ''}`).join(' → ') || '(ninguna)'} | ${acierta ? '✓' : '✗'} |`);
    }
    ok(bien === PREGUNTAS.length, `el modelo elige la herramienta esperada en ${bien} de ${PREGUNTAS.length} preguntas`);
  }
  fin();
})();
