/**
 * AUROS AL DÍA — banco de preguntas (validador).
 *
 * Para cada pregunta: la herramienta que la responde y el número esperado, calculado aparte (lo sembrado y la función
 * de `src/lib/db` que usa la pantalla).
 *
 *  A. Estático: las herramientas nuevas existen, son de solo lectura y cada una sale de la función de su pantalla;
 *     getHistorialEdicionesFactura ya no pide el record ID de Airtable.
 *  B. HIT, datos sembrados (prefijo AUR-, se limpian): Por facturar · Agenda (dos clientes, una empresa sin mapear, un
 *     detalle, pruebas de 90, 45 y 10 días y una sin tarifa, un proceso sin terminar), un factoraje con una factura
 *     cedida, un paquete prepagado, una promesa de pago con su gestión y la meta del mes.
 *
 *  C. Con --modelo: 36 preguntas reales por el modelo de producción con esos datos sembrados; para cada una, la herramienta
 *     esperada y el número esperado en la respuesta (calculado aparte con la función de la pantalla).
 *
 * Uso: npx tsx --conditions=react-server scripts/validate-auros.ts hit [--modelo [--respuestas] [--pregunta=texto]] [--solo-limpiar]
 */
import fs from 'node:fs';
import { soloHit } from './_solo-hit';
import type { ExpedienteAgenda } from '../src/lib/facturacion-agenda/tipos';
import type { Tarifa } from '../src/lib/tarifario/lookup';
import type { PeriodoNombre } from '../src/lib/db/periodos';
import type { Sumador } from '../src/lib/resumen/metricas-periodo';

const base = soloHit('validate-auros.ts', process.argv[2]);   // escribe: solo HIT, pedido explícito (scripts/_solo-hit.ts)
let pass = 0, fail = 0;
const tabla: Array<[string, string, boolean, string]> = [];
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
/** Una fila del banco: pregunta → herramienta → ✓/✗ (con el número). */
const caso = (pregunta: string, herramienta: string, c: boolean, numero: string) => { tabla.push([pregunta, herramienta, c, numero]); ok(c, `«${pregunta}» → ${herramienta}: ${numero}`); };
const fin = () => {
  if (tabla.length) { console.log('\n| Pregunta | Herramienta | Número | |\n|---|---|---|---|'); for (const [p, h, c, n] of tabla) console.log(`| ${p} | ${h} | ${n} | ${c ? '✓' : '✗'} |`); }
  console.log(`\n== ${pass} 🟢 / ${fail} 🔴 ==\n`); process.exit(fail ? 1 : 0);
};
const leer = (p: string) => fs.readFileSync(p, 'utf8');
const Q = (n: number) => `Q${Number(n).toLocaleString('en-US')}`;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type R = Record<string, any>;
const ACTOR = 'validador@auros.example', PREFIJO = 'AUR-', TAG = 'AUR-BANCO';
const CL = {
  A: { nit: '99990071K', empresa: 'aur-emp-a', nombre: `${TAG} CLIENTE ALFA` },
  B: { nit: '99990072K', empresa: 'aur-emp-b', nombre: `${TAG} CLIENTE BETA` },
  C: { nit: '99990073K', empresa: 'aur-emp-c', nombre: `${TAG} CLIENTE GAMA` },
} as const;
const SIN = { empresa: 'aur-emp-sin', nombre: `${TAG} EMPRESA SIN MAPEAR` };
const NITS: string[] = Object.values(CL).map(c => c.nit), EMPRESAS: string[] = [...Object.values(CL).map(c => c.empresa), SIN.empresa];

(async () => {
  /* ───────────── A. Estático ───────────── */
  console.log('\nA. Estático');
  const op = leer('src/lib/ai/tools-operacion.ts'), tools = leer('src/lib/ai/tools.ts');
  const NUEVAS = ['porFacturarResumen', 'porFacturarCliente', 'atrasadosPorMes', 'enProceso', 'detallesPendientes', 'factorajesVigentes', 'paquetes', 'promesasDePago', 'seguimientoFactura', 'metaDelMes'];
  ok(NUEVAS.every(n => new RegExp(`\\n  ${n}: tool\\(`).test(op)) && /\.\.\.toolsOperacion,/.test(tools), `las ${NUEVAS.length} herramientas nuevas están en Auros: ${NUEVAS.join(', ')}`);
  ok(!/\.(insert|update|upsert|delete)\(|\.rpc\(|supabase\(|fetchAll/.test(op), 'solo lectura y sin consultas propias: tools-operacion.ts no toca la base por su cuenta');
  ok(['vistaPorFacturar', 'vistaAtrasados', 'atrasadosPorMes', 'listarDetalles', 'getFactorajes', 'listarPaquetes', 'getEventosParaCartera', 'getHistorialFactura', 'getEstadoMeta', 'getTarjetaMeta', 'calcularBase'].every(f => op.includes(`${f}(`)),
    'cada una llama a la función de su pantalla (Por facturar, Atrasados por mes, detalles, factoraje, paquetes, cartera con seguimiento, historial de la factura, meta)');
  ok(/noFactura: z\.string\(\)\.describe\('Número de la factura/.test(tools) && !/Record ID de la factura en Airtable/.test(tools) && !/Requiere el record ID de Airtable/.test(tools), 'getHistorialEdicionesFactura pide el número de factura; ya no el record ID de Airtable');

  /* ───────────── B. HIT ───────────── */
  console.log(`\nB. ${base.toUpperCase()} con datos sembrados`);
  const { supabase } = await import('../src/lib/supabase/client');
  const sb = supabase()!;
  const { aiTools } = await import('../src/lib/ai/tools');
  const P = await import('../src/lib/db/periodos');
  const M = await import('../src/lib/facturacion-agenda/mapeo');
  const { obtenerFechaHoyGuatemala } = await import('../src/lib/utils/fechas');
  const hoy = obtenerFechaHoyGuatemala(), dia = (n: number) => P.sumarDiasIso(hoy, n);
  /** Igual que el SDK: los argumentos pasan por el esquema de la herramienta (con sus valores por defecto) antes de ejecutarla. */
  const ej = async (n: string, a: unknown = {}): Promise<R> => { const t = (aiTools as unknown as Record<string, { parameters: { parse: (a: unknown) => unknown }; execute: (a: unknown, o: unknown) => Promise<R> }>)[n]; return t.execute(t.parameters.parse(a), { toolCallId: 'x', messages: [] }); };
  const must = async <T,>(p: PromiseLike<{ data: T; error: { message: string } | null }>, que: string): Promise<T> => { const { data, error } = await p; if (error) throw new Error(`${que}: ${error.message}`); return data; };
  const ids = async (t: string, col: string, patron: string) => ((await must(sb.from(t).select('id').like(col, patron), t)) as { id: string }[]).map(x => x.id);

  const limpiar = async (): Promise<number> => {
    const eids = await ids('facturacion_expediente', 'id_externo', `${PREFIJO}%`);
    if (eids.length) { await sb.from('facturacion_componente').delete().in('expediente_id', eids); await sb.from('facturacion_expediente').delete().in('id', eids); }
    const pq = ((await must(sb.from('paquete').select('id').in('nit', NITS), 'paquete')) as { id: string }[]).map(x => x.id);
    if (pq.length) {
      const ls = ((await must(sb.from('paquete_linea').select('id').in('paquete_id', pq), 'paquete_linea')) as { id: string }[]).map(x => x.id);
      if (ls.length) await sb.from('paquete_consumo').delete().in('paquete_linea_id', ls);
      await sb.from('paquete_linea').delete().in('paquete_id', pq); await sb.from('paquete').delete().in('id', pq);
    }
    await sb.from('detalle_facturacion').delete().in('nit', NITS);
    await sb.from('tarifario').delete().in('nit', NITS);
    await sb.from('cliente_externo').delete().in('empresa_id_externo', EMPRESAS);
    const cli = await ids('clientes', 'razon_social', `${TAG}%`);
    if (cli.length) await sb.from('cobranza_evento').delete().in('cliente_id', cli);
    const deu = await ids('deudas', 'nombre_deuda', `${TAG}%`);
    if (deu.length) { await sb.from('factoraje_facturas').delete().in('deuda_id', deu); await sb.from('deudas').delete().in('id', deu); }
    const acr = await ids('acreedores', 'nombre_acreedor', `${TAG}%`);
    if (acr.length) await sb.from('acreedores').delete().in('id', acr);
    const cob = await ids('cobros_clientes', 'referencia', `${TAG}%`);
    if (cob.length) await sb.from('cobros_clientes').delete().in('id', cob);
    await sb.from('gastos').delete().eq('descripcion', TAG);
    const fac = await ids('facturas_clientes', 'no_factura', `${TAG}%`);
    if (fac.length) await sb.from('facturas_clientes').delete().in('id', fac);
    if (cli.length) await sb.from('clientes').delete().in('id', cli);
    await sb.from('meta_mensual').delete().eq('creado_por', ACTOR);
    const quedan = await Promise.all([ids('facturacion_expediente', 'id_externo', `${PREFIJO}%`), ids('clientes', 'razon_social', `${TAG}%`), ids('facturas_clientes', 'no_factura', `${TAG}%`), ids('deudas', 'nombre_deuda', `${TAG}%`), ids('acreedores', 'nombre_acreedor', `${TAG}%`), ids('cobros_clientes', 'referencia', `${TAG}%`), ids('gastos', 'descripcion', TAG)]);
    const otros = await Promise.all([sb.from('paquete').select('id', { count: 'exact', head: true }).in('nit', NITS), sb.from('detalle_facturacion').select('id', { count: 'exact', head: true }).in('nit', NITS), sb.from('tarifario').select('id', { count: 'exact', head: true }).in('nit', NITS), sb.from('cliente_externo').select('empresa_id_externo', { count: 'exact', head: true }).in('empresa_id_externo', EMPRESAS), sb.from('meta_mensual').select('mes', { count: 'exact', head: true }).eq('creado_por', ACTOR)]);
    return quedan.reduce((s, x) => s + x.length, 0) + otros.reduce((s, x) => s + (x.count ?? 0), 0);
  };
  if (process.argv.includes('--solo-limpiar')) { ok((await limpiar()) === 0, 'limpieza: HIT queda sin datos AUR'); return fin(); }
  await limpiar();

  try {
    const antes = { resumen: await ej('porFacturarResumen'), detalles: await ej('detallesPendientes'), factoraje: await ej('factorajesVigentes'), promesas: await ej('promesasDePago'), proceso: await ej('enProceso') };

    /* ── siembra ── */
    const cliId: Record<string, string> = {};
    for (const [k, cl] of Object.entries(CL)) {
      const c = await must(sb.from('clientes').insert({ airtable_id: `sbwaurb${k.toLowerCase()}${Date.now().toString(36)}`, razon_social: cl.nombre, nombre_empresa: cl.nombre, nit: cl.nit }).select('id').single(), 'clientes') as { id: string };
      cliId[k] = c.id;
      await must(sb.from('cliente_externo').insert({ fuente: 'agenda', empresa_id_externo: cl.empresa, empresa_nombre_externo: cl.nombre, nit: cl.nit, activo: true, creado_por: ACTOR }), 'cliente_externo');
      for (const ter of ['METROPOLITANA', 'DEPARTAMENTAL']) await must(sb.rpc('tarifario_insertar', { p_actor: ACTOR, p_motivo: '', p_fila: { nit: cl.nit, razon_social: cl.nombre, tipo_prueba: 'POLIGRAFO', categoria: 'PRE EMPLEO', territorio: ter, monto: 300, anio: '2026', activo: true } }), 'tarifario_insertar');
    }
    const tarifas: Tarifa[] = ((await must(sb.from('tarifario').select('*').in('nit', NITS), 'tarifario')) as R[]).map(t => ({ id: String(t.id), nit: String(t.nit), razonSocial: String(t.razon_social ?? ''), tipoPrueba: String(t.tipo_prueba), categoria: String(t.categoria), territorio: String(t.territorio), monto: Number(t.monto), anio: String(t.anio ?? ''), aprobadoPor: String(t.aprobado_por ?? ''), aprobadoEn: (t.aprobado_en as string | null) ?? null, activo: t.activo === true }));
    const ctx = { nitPorEmpresa: new Map(Object.values(CL).map(cl => [cl.empresa, cl.nit] as [string, string])), tarifas };
    /** [cliente ('S' = sin mapear), sufijo, días desde el resultado, socio sin tarifa, en detalle, en proceso] */
    const SEMBRADO: Array<[keyof typeof CL | 'S', string, number, boolean, boolean, boolean]> = [
      ['A', 'A90', 90, false, false, false], ['A', 'A45a', 45, false, false, false], ['A', 'A45b', 45, false, false, false], ['A', 'A45s', 45, true, false, false], ['A', 'A10', 10, false, false, false],
      ['B', 'B10', 10, false, true, false], ['S', 'S20', 20, false, false, false], ['A', 'AP', 3, false, false, true],
    ];
    let detalleB: { id: string; correlativo: string } | null = null;
    for (const [k, suf, dias, socio, enDetalle, enProc] of SEMBRADO) {
      const emp = k === 'S' ? SIN : CL[k], f = dia(-dias);
      const x = { id: `${PREFIJO}${suf}`, nombre: `CANDIDATO ${suf}`, empresa: { id: emp.empresa, nombre: emp.nombre }, categoriaPrueba: 'PRE EMPLEO', deptoVisita: 'GUATEMALA', terminado: !enProc, cancelado: false, fechaIngreso: P.sumarDiasIso(f, -2), cobro: enProc ? { statusCobro: 'PENDIENTE' } : {},
        ...(socio ? { tipoPrueba: 'SOCIOECONOMICO', procesoSolicitado: 'SOLO SOCIOECONOMICO', statusProceso: 'TERMINADO', estadoSocio: 'SOCIO-COMPLETO' }
          : enProc ? { tipoPrueba: 'POLIGRAFO', procesoSolicitado: 'SOLO POLIGRAFO', statusProceso: 'AGENDADO', estadoPoligrafo: null, estadoSocio: null }
          : { tipoPrueba: 'POLIGRAFO', procesoSolicitado: 'SOLO POLIGRAFO', statusProceso: 'APROBO', estadoPoligrafo: 'APROBO', estadoSocio: null }) } as ExpedienteAgenda;
      const cla = M.clasificarExpediente(x, ctx);
      await must(sb.from('facturacion_expediente').insert({ fuente: 'agenda', id_externo: x.id, empresa_id_externo: emp.empresa, empresa_nombre_externo: emp.nombre, nit_resuelto: cla.nit, persona: x.nombre, tipo_prueba: x.tipoPrueba, categoria_prueba: 'PRE EMPLEO', proceso_solicitado: x.procesoSolicitado, depto_visita: x.deptoVisita, status_proceso: x.statusProceso, terminado: !enProc, cancelado: false, eliminado: false, fecha_ingreso: x.fechaIngreso, monto_calculado: cla.monto, estado_tarifa: cla.estado, detalle_tarifa: cla.detalle, estado_poligrafo: x.estadoPoligrafo ?? null, estado_socio: x.estadoSocio ?? null, pruebas_firma: M.firmaPruebas(cla.pruebas), raw: x }), 'facturacion_expediente');
      await must(sb.rpc('facturacion_componentes_sincronizar', { p_fuente: 'agenda', p_items: [{ id_externo: x.id, componentes: cla.pruebas.map(p => ({ servicio: p.servicio, estado_prueba: p.estadoPrueba, situacion: p.situacion, motivo: p.motivo, categoria: p.categoria, territorio: p.territorio, monto_calculado: p.monto, estado_tarifa: p.estadoTarifa, detalle_tarifa: p.detalleTarifa, tarifario_id: p.tarifarioId, aprobada: p.aprobada, fecha_resultado: p.fechaResultado, fecha_resultado_fuente: p.fechaResultadoFuente })) }] }), 'componentes_sincronizar');
      if (!enProc) await must(sb.from('facturacion_componente').update({ fecha_resultado: `${f}T18:00:00Z`, fecha_resultado_fuente: 'agenda' }).eq('id_externo', x.id), 'fecha_resultado');
      if (enDetalle) {
        if (!detalleB) detalleB = await must(sb.from('detalle_facturacion').insert({ fuente: 'agenda', nit: CL.B.nit, estado: 'borrador', creado_por: ACTOR, subtotal: 300, iva: 36, total: 336, pruebas: 1, expedientes: 1 }).select('id, correlativo').single(), 'detalle_facturacion') as { id: string; correlativo: string };
        await must(sb.from('facturacion_componente').update({ detalle_id: detalleB.id }).eq('id_externo', x.id), 'detalle_id');
      }
    }
    // cobranza y factoraje: dos facturas del cliente ALFA
    const fac = async (k: string, fecha: string, total: number) => (await must(sb.from('facturas_clientes').insert({ airtable_id: `sbwaurb${k.toLowerCase()}${Date.now().toString(36)}`, no_factura: `${TAG}-${k}`, cliente_id: cliId.A, fecha_emision: fecha, total, subtotal: Math.round((total / 1.12) * 100) / 100, iva: Math.round((total - total / 1.12) * 100) / 100, estado: 'EMITIDA' }).select('id').single(), 'facturas_clientes') as { id: string }).id;
    const f1Id = await fac('F1', dia(-40), 5600); await fac('F2', hoy, 6000);
    // cobros y gastos de hoy, de ayer y de la semana pasada: para que el banco tenga números distintos de cero que comprobar
    const semPas = P.sumarDiasIso(P.lunesDe(hoy), -4);
    for (const [i, [f, q]] of ([[hoy, 700], [dia(-1), 500], [semPas, 400]] as Array<[string, number]>).entries()) await must(sb.from('cobros_clientes').insert({ airtable_id: `sbwaurbc${i}${Date.now().toString(36)}`, factura_id: f1Id, fecha_cobro: f, monto_cobrado: q, metodo: 'Transferencia', moneda: 'GTQ', tipo_cambio: 1, estado_cobro: 'Activo', referencia: `${TAG}-C${i}` }), 'cobros_clientes');
    for (const [f, q, b] of [[hoy, 224, 200], [semPas, 336, 300]] as Array<[string, number, number]>) await must(sb.from('gastos').insert({ fecha: f, monto: q, base: b, iva: q - b, metodo_pago: 'Contado', estado: 'Pagado', descripcion: TAG }), 'gastos');
    const ev = (tipo: string, extra: R) => ({ cliente_id: cliId.A, tipo, origen: 'manual', fecha: `${dia(-1)}T15:00:00.000Z`, creado_por: ACTOR, facturas: [`${TAG}-F1`], ...extra });
    await must(sb.from('cobranza_evento').insert([ev('gestion', { canal: 'llamada', resultado: 'promesa', comentario: 'Prometen transferencia', contacto_texto: 'Contacto de prueba', proximo_seguimiento: dia(3) }), ev('promesa', { monto: 5600, fecha_promesa: dia(3), promesa_estado: 'pendiente' })]), 'cobranza_evento');
    const A2 = await import('../src/lib/db/acreedores'), D = await import('../src/lib/db/deudas'), F = await import('../src/lib/db/factoraje');
    const ra = await A2.crearAcreedor({ nombreAcreedor: `${TAG} FINANCIERA`, tipoProducto: 'Factoraje', tipoAcreedor: 'Financiera' }); if (!ra.ok) throw new Error(ra.error);
    const vence = dia(20);
    const rd = await D.crearDeuda({ acreedorId: ra.acreedorId, nombreDeuda: `${TAG} Factoraje`, tipoDocumento: 'Factoraje', fechaEmision: hoy, moneda: 'Q', montoOriginal: 5000, fechaVencimiento: vence, conRecurso: false }); if (!rd.ok) throw new Error(rd.error);
    const { getFacturas } = await import('../src/lib/db/facturas');
    const f2App = (await getFacturas()).find(f => f.noFactura === `${TAG}-F2`)!.id;
    const ce = await F.cederFacturas({ factorajeId: rd.deudaId, items: [{ facturaId: f2App }], usuario: ACTOR }); if (!ce.ok) throw new Error(ce.error);
    const PQ = await import('../src/lib/db/paquetes');
    const pq = await PQ.crearPaquete({ nit: CL.C.nit, nombre: `${TAG} Paquete 4 polígrafos`, fechaInicio: dia(-5), lineas: [{ servicio: 'POLIGRAFO', categoria: 'PRE EMPLEO', cantidad: 4, precioUnitario: 450 }] }, ACTOR); if (!pq.ok) throw new Error(pq.error);
    const META = await import('../src/lib/db/meta');
    const mes = hoy.slice(0, 7), teniaMeta = !!(await META.getEstadoMeta(mes)).meta;
    if (!teniaMeta) await must(sb.from('meta_mensual').insert({ mes: `${mes}-01`, monto_sin_iva: 500000, notas: TAG, creado_por: ACTOR }), 'meta_mensual');
    console.log(`  · sembrado: 8 procesos de la Agenda (7 terminados, 1 en proceso), 1 detalle, 2 facturas, 3 cobros, 2 gastos, 1 promesa, 1 factoraje, 1 paquete${teniaMeta ? '' : ', la meta del mes'}`);

    /* ── Por facturar · Agenda ── */
    console.log('\n  B1. Por facturar · Agenda');
    const FA = await import('../src/lib/db/facturacion-agenda');
    const ANT = await import('../src/lib/facturacion-agenda/antiguedad');
    const v = await FA.vistaPorFacturar();
    const r = await ej('porFacturarResumen', { limite: 40 }), a = antes.resumen;
    const d = (x: number, y: number) => Math.round((x - y) * 100) / 100;
    caso('¿Cuánto tengo por facturar?', 'porFacturarResumen', r.ok && d(r.listo.pruebas, a.listo.pruebas) === 4 && d(r.listo.sin_iva_Q, a.listo.sin_iva_Q) === 1200 && d(r.listo.con_iva_Q, a.listo.con_iva_Q) === 1344 && r.listo.sin_iva_Q === Math.round(v.kpis.totalSinIva * 100) / 100 && r.listo.pruebas === v.kpis.listos,
      `+4 pruebas, +${Q(1200)} sin IVA, +${Q(1344)} con IVA (= el KPI de la pantalla: ${Q(r.listo?.sin_iva_Q)})`);
    caso('¿Cuántas pruebas están sin tarifa y sin mapear?', 'porFacturarResumen', d(r.sin_tarifa_pruebas, a.sin_tarifa_pruebas) === 1 && d(r.sin_mapear.pruebas, a.sin_mapear.pruebas) === 1 && d(r.sin_mapear.empresas, a.sin_mapear.empresas) === 1 && r.sin_tarifa_pruebas === v.kpis.sinTarifa,
      '+1 sin tarifa; +1 prueba sin mapear de +1 empresa');
    caso('¿Cuánto hay en detalles sin facturar?', 'porFacturarResumen', d(r.en_detalles.detalles, a.en_detalles.detalles) === 1 && d(r.en_detalles.total_con_iva_Q, a.en_detalles.total_con_iva_Q) === 336 && r.en_detalles.por_estado.find((x: R) => x.estado === 'borrador').detalles - a.en_detalles.por_estado.find((x: R) => x.estado === 'borrador').detalles === 1,
      `+1 detalle en borrador, +${Q(336)} con IVA`);
    const kp = ANT.kpiAtrasados([...v.grupos, ...(v.antiguedad?.soloEnDetalle ?? [])], hoy);
    caso('¿Cuánto llevo atrasado de facturar (+30 días)?', 'porFacturarResumen', r.atrasado.disponible && d(r.atrasado.clientes, a.atrasado.clientes) === 1 && d(r.atrasado.pruebas, a.atrasado.pruebas) === 4 && d(r.atrasado.sin_iva_Q, a.atrasado.sin_iva_Q) === 900 && d(r.atrasado.clientes_con_mas_de_60_dias, a.atrasado.clientes_con_mas_de_60_dias) === 1 && r.atrasado.pruebas === kp.pruebas && r.atrasado.sin_iva_Q === Math.round(kp.monto * 100) / 100,
      `+1 cliente, +4 pruebas (3 con tarifa y 1 sin tarifa), +${Q(900)} sin IVA; +1 cliente con más de 60 días`);
    const ca = await ej('porFacturarCliente', { cliente: 'banco cliente alfa' });
    caso('¿Cuánto le tengo por facturar a ALFA y desde cuándo?', 'porFacturarCliente', ca.ok && ca.listo.pruebas === 4 && ca.listo.sin_iva_Q === 1200 && ca.listo.con_iva_Q === 1344 && ca.sin_tarifa_pruebas === 1 && ca.dias_mas_vieja === 90 && ca.mas_vieja === dia(-90)
      && ca.mas_de_60_dias.pruebas === 1 && ca.mas_de_60_dias.sin_iva_Q === 300 && ca.de_30_a_60_dias.pruebas === 3 && ca.de_30_a_60_dias.sin_iva_Q === 600 && ca.de_30_a_60_dias.sin_tarifa === 1 && ca.menos_de_30_dias.pruebas === 1 && ca.menos_de_30_dias.sin_iva_Q === 300,
      `4 pruebas, ${Q(1200)} sin IVA; la más vieja hace 90 días; +60 días 1 · ${Q(300)}, 30–60 días 3 · ${Q(600)} (1 sin tarifa), menos de 30 días 1 · ${Q(300)}`);
    const cb = await ej('porFacturarCliente', { cliente: CL.B.nit });
    caso('¿BETA tiene algo en un detalle?', 'porFacturarCliente', cb.ok && cb.en_detalle_pruebas === 1 && cb.listo.pruebas === 0 && cb.detalles_sin_facturar.length === 1 && cb.detalles_sin_facturar[0].correlativo === detalleB?.correlativo && cb.detalles_sin_facturar[0].total_con_iva_Q === 336,
      `por NIT: 1 prueba reservada en ${cb.detalles_sin_facturar?.[0]?.correlativo} (${Q(336)} con IVA), nada suelto en cola`);
    const amb = await ej('porFacturarCliente', { cliente: `${TAG} cliente` }), nada = await ej('porFacturarCliente', { cliente: 'zz no existe zz' });
    ok(amb.ok === false && amb.motivo === 'varios_clientes_coinciden' && amb.candidatos.length >= 2 && nada.ok === false && nada.candidatos.length === 0 && nada.listo === undefined, 'nombre ambiguo → candidatos; nombre que no existe → «no encontrado», sin número');

    const AT = await import('../src/lib/db/atrasados-por-mes'), APM = await import('../src/lib/facturacion-agenda/atrasados-por-mes');
    const va = await AT.vistaAtrasados();
    const at = await ej('atrasadosPorMes', { limite: 40 });
    const corte = APM.cortePorDefecto(hoy), mesDe = (n: number) => dia(-n).slice(0, 7);
    const esperadoA = { ant: [90, 45, 45, 10].filter(n => mesDe(n) < corte).length, cor: [90, 45, 45, 10].filter(n => mesDe(n) === corte).length, des: [90, 45, 45, 10].filter(n => mesDe(n) > corte).length };
    const calc = APM.atrasadosPorMes(va.clientes, corte, hoy);
    const filaA = [...(at.prioridad_1?.lista ?? []), ...(at.prioridad_2?.lista ?? [])].find((x: R) => x.cliente === CL.A.nombre);
    const sinTarEn = (pos: 'ant' | 'cor' | 'des') => (pos === 'ant' ? mesDe(45) < corte : pos === 'cor' ? mesDe(45) === corte : mesDe(45) > corte) ? 1 : 0;
    caso('¿Qué llevo meses sin facturar y a quién le facturo primero?', 'atrasadosPorMes', at.ok && at.mes_de_corte === corte && at.prioridad_1.clientes === calc.prioridad1.length && at.prioridad_2.clientes === calc.prioridad2.length && !!filaA
      && filaA.anteriores_al_corte.pruebas === esperadoA.ant + sinTarEn('ant') && filaA.anteriores_al_corte.sin_iva_Q === esperadoA.ant * 300 && filaA.mes_de_corte.pruebas === esperadoA.cor + sinTarEn('cor') && filaA.mes_de_corte.sin_iva_Q === esperadoA.cor * 300 && filaA.despues_del_corte.sin_iva_Q === esperadoA.des * 300
      && (esperadoA.ant > 0) === at.prioridad_1.lista.some((x: R) => x.cliente === CL.A.nombre),
      `corte ${at.mes_de_corte_texto}: ALFA en Prioridad ${esperadoA.ant > 0 ? 1 : 2} con ${Q(esperadoA.ant * 300)} de meses anteriores, ${Q(esperadoA.cor * 300)} del mes de corte y ${Q(esperadoA.des * 300)} después; ${at.prioridad_1?.clientes} y ${at.prioridad_2?.clientes} clientes por prioridad (= la vista)`);
    const filaB = [...(at.prioridad_1?.lista ?? []), ...(at.prioridad_2?.lista ?? [])].find((x: R) => x.cliente === CL.B.nombre);
    ok((at.sin_mapear.pruebas >= 1) && (!filaB || filaB.detalles_sin_facturar.includes(detalleB?.correlativo)), `atrasadosPorMes: sin mapear aparte (${at.sin_mapear?.pruebas} pruebas, sin monto)${filaB ? ` y BETA con su ${detalleB?.correlativo}` : ''}`);
    const corteViejo = `${Number(hoy.slice(0, 4)) - 1}-01`, at2 = await ej('atrasadosPorMes', { corte: corteViejo, limite: 40 });
    ok(at2.ok && at2.mes_de_corte === corteViejo && ![...at2.prioridad_1.lista, ...at2.prioridad_2.lista].some((x: R) => x.cliente === CL.A.nombre) && at2.clientes_solo_con_pruebas_posteriores_al_corte >= 2, `con el corte en ${corteViejo} ALFA y BETA quedan como «solo posteriores al corte» (${at2.clientes_solo_con_pruebas_posteriores_al_corte})`);

    const pr = await ej('enProceso', { limite: 40 });
    const tp = v.enProceso?.total;
    const filaP = (pr.clientes ?? []).find((x: R) => x.cliente === CL.A.nombre);
    caso('¿Cuánto viene en camino (en proceso)?', 'enProceso', pr.ok && !!tp && pr.estimado_sin_iva_Q === Math.round(tp.valor * 100) / 100 && pr.pruebas === tp.pruebas && d(pr.pruebas + pr.sin_estimar_pruebas + pr.en_riesgo.pruebas, antes.proceso.pruebas + antes.proceso.sin_estimar_pruebas + antes.proceso.en_riesgo.pruebas) === 1 && !!filaP,
      `= «En proceso (al terminar)»: ${Q(pr.estimado_sin_iva_Q)} sin IVA en ${pr.pruebas} pruebas; +1 prueba en proceso de ALFA (${filaP ? Q(filaP.estimado_sin_iva_Q) : '—'} estimado)`);

    /* ── Detalles ── */
    console.log('\n  B2. Detalles, factoraje, paquetes');
    const dt = await ej('detallesPendientes', { limite: 60 });
    const filaD = (dt.lista ?? []).find((x: R) => x.correlativo === detalleB?.correlativo);
    caso('¿Qué detalles están pendientes de facturar?', 'detallesPendientes', dt.ok && d(dt.detalles, antes.detalles.detalles) === 1 && d(dt.total_con_iva_Q, antes.detalles.total_con_iva_Q) === 336 && !!filaD && filaD.estado === 'borrador' && filaD.cliente === CL.B.nombre && filaD.dias_en_este_estado === 0 && filaD.total_con_iva_Q === 336,
      `+1 detalle (${filaD?.correlativo}, borrador, hace 0 días), +${Q(336)} con IVA`);
    const dtA = await ej('detallesPendientes', { estado: 'aprobada' });
    ok(dtA.ok && !(dtA.lista ?? []).some((x: R) => x.correlativo === detalleB?.correlativo) && dtA.por_estado.length === 1, 'detallesPendientes(estado=aprobada): el borrador no aparece');

    const fa = await ej('factorajesVigentes');
    const fx = (fa.factorajes ?? []).find((x: R) => x.nombre === `${TAG} Factoraje`);
    const real = (await F.getFactorajes()).find(x => x.nombre === `${TAG} Factoraje`);
    caso('¿Qué factorajes tengo que pagar y cuándo?', 'factorajesVigentes', fa.ok && d(fa.vigentes, antes.factoraje.vigentes) === 1 && d(fa.saldo_por_pagar_Q, antes.factoraje.saldo_por_pagar_Q) === 5000 && !!fx && fx.saldo_por_pagar_Q === 5000 && fx.saldo_por_pagar_Q === real?.saldoPendiente && fx.vence === vence && fx.dias_para_vencer === 20 && String(fx.financiador).startsWith(`${TAG} FINANCIERA`),
      `+1 factoraje vigente, +${Q(5000)} por pagar; vence en 20 días (${vence})`);
    caso('¿Qué facturas están cedidas a factoraje?', 'factorajesVigentes', !!fx && fx.facturas_cedidas.length === 1 && fx.facturas_cedidas[0].noFactura === `${TAG}-F2` && fx.facturas_cedidas[0].monto_cedido_Q === real?.totalCedidoActivo && d(fa.facturas_cedidas, antes.factoraje.facturas_cedidas) === 1,
      `+1 factura cedida (${TAG}-F2, ${Q(fx?.facturas_cedidas?.[0]?.monto_cedido_Q)})`);

    const pk = await ej('paquetes', { cliente: 'cliente gama' });
    const realPk = (await PQ.listarPaquetes(CL.C.nit))[0];
    caso('¿Cuánto le queda a GAMA de su paquete?', 'paquetes', pk.ok && pk.paquetes === 1 && pk.lista[0].paquete === pq.correlativo && pk.lista[0].compradas === 4 && pk.lista[0].usadas === 0 && pk.lista[0].restan === 4 && pk.lista[0].valor_restante_sin_iva_Q === 1800 && pk.pruebas_restantes === 4 && realPk?.lineas[0].remanente === 4 && pk.lista[0].compartido === false,
      `${pk.lista?.[0]?.paquete}: usó 0 de 4, restan 4 pruebas (${Q(1800)} sin IVA)`);
    const pkN = await ej('paquetes', { cliente: 'zz no existe zz' });
    ok(pkN.ok === false && pkN.motivo === 'sin_paquetes' && pkN.lista === undefined && (await ej('paquetes')).lista.some((x: R) => x.paquete === pq.correlativo), 'paquetes: un cliente sin paquetes → «sin paquetes», sin número; sin cliente los lista todos');

    /* ── Cobranza ── */
    console.log('\n  B3. Cobranza y meta');
    const pm = await ej('promesasDePago');
    const filaPm = (pm.lista ?? []).find((x: R) => (x.facturas ?? []).includes(`${TAG}-F1`));
    caso('¿Qué promesas de pago tengo esta semana?', 'promesasDePago', pm.ok && pm.desde === hoy && pm.hasta === dia(7) && d(pm.promesas, antes.promesas.promesas) === 1 && d(pm.monto_prometido_Q, antes.promesas.monto_prometido_Q) === 5600 && d(pm.pendientes.monto_Q, antes.promesas.pendientes.monto_Q) === 5600 && !!filaPm && filaPm.fecha_prometida === dia(3) && filaPm.cliente === CL.A.nombre && filaPm.registrada_por === ACTOR,
      `${pm.rango_texto}: +1 promesa pendiente, +${Q(5600)}, para el ${dia(3)}`);
    const pmF = await ej('promesasDePago', { desde: dia(10), hasta: dia(20) }), pmC = await ej('promesasDePago', { estado: 'cumplida' });
    ok(pmF.ok && !(pmF.lista ?? []).some((x: R) => (x.facturas ?? []).includes(`${TAG}-F1`)) && !(pmC.lista ?? []).some((x: R) => (x.facturas ?? []).includes(`${TAG}-F1`)), 'promesasDePago: fuera del rango o con otro estado, la promesa no aparece');
    const sg = await ej('seguimientoFactura', { noFactura: `${TAG}-F1` });
    const CO = await import('../src/lib/db/cobranza');
    const hist = await CO.getHistorialFactura(`${TAG}-F1`);
    caso('¿Qué se ha hecho para cobrar la factura F1?', 'seguimientoFactura', sg.ok && sg.gestiones === 2 && sg.gestiones === hist.eventos.length && sg.cliente === CL.A.nombre && sg.promesa_vigente?.fecha_prometida === dia(3) && sg.promesa_vigente?.monto_Q === 5600 && sg.proximo_seguimiento === dia(3)
      && sg.historial.some((e: R) => e.tipo === 'gestion' && e.canal === 'llamada' && e.con_quien === 'Contacto de prueba' && e.registrado_por === ACTOR && e.fecha === dia(-1)),
      `2 gestiones (una llamada con quién y quién la registró, y la promesa de ${Q(5600)} para el ${dia(3)}); próximo seguimiento ${dia(3)}`);
    const sgN = await ej('seguimientoFactura', { noFactura: 'ZZ-NO-EXISTE' });
    ok(sgN.ok === false && sgN.motivo === 'factura_no_encontrada' && sgN.historial === undefined, 'seguimientoFactura de una factura que no existe → «no encontrada», sin datos');
    const he = await ej('getHistorialEdicionesFactura', { noFactura: `${TAG}-F1` }), heN = await ej('getHistorialEdicionesFactura', { noFactura: 'ZZ-NO-EXISTE' });
    caso('¿Quién editó la factura F1?', 'getHistorialEdicionesFactura', he.ok && he.noFactura === `${TAG}-F1` && he.cantidad === 0 && heN.ok === false && heN.motivo === 'factura_no_encontrada', 'la encuentra por su número (0 ediciones); una que no existe → «no encontrada»');

    const mt = await ej('metaDelMes');
    const tarjeta = await META.getTarjetaMeta(hoy), estado = await META.getEstadoMeta(mes), pag = await META.getPaginaMeta(mes, hoy);
    const ESC = await import('../src/lib/meta/escenarios');
    const baseM = pag.datos && estado.meta ? ESC.calcularBase(pag.datos, estado.meta.monto, ESC.supuestosPorDefecto()) : null;
    caso('¿Cómo voy contra la meta del mes?', 'metaDelMes', mt.ok && !!tarjeta && mt.meta_sin_iva_Q === tarjeta.meta && (teniaMeta || mt.meta_sin_iva_Q === 500000) && mt.facturado_sin_iva_Q === tarjeta.facturado && mt.faltan_sin_iva_Q === tarjeta.faltan && mt.avance_pct === Number((tarjeta.avance * 100).toFixed(1))
      && (!baseM || (mt.proyeccion.cierre_proyectado_sin_iva_Q === baseM.proyeccion && mt.proyeccion.brecha_sin_iva_Q === baseM.brecha && mt.proyeccion.llega_a_la_meta === (baseM.brecha <= 0))),
      `meta ${Q(mt.meta_sin_iva_Q)} sin IVA, facturado ${Q(mt.facturado_sin_iva_Q)} (${mt.avance_pct}%), faltan ${Q(mt.faltan_sin_iva_Q)} (= la tarjeta del Dashboard)${baseM ? `; proyección ${Q(mt.proyeccion?.cierre_proyectado_sin_iva_Q)}, brecha ${Q(mt.proyeccion?.brecha_sin_iva_Q)} (= el cálculo de la pantalla Meta)` : ''}`);
    const mtV = await ej('metaDelMes', { mes: '2099-01' });
    ok(mtV.ok === false && mtV.motivo === 'sin_meta' && mtV.meta_sin_iva_Q === undefined, 'metaDelMes de un mes sin meta → «sin meta», sin número');

    /* ───────────── C. Las preguntas, por el modelo ───────────── */
    if (process.argv.includes('--modelo')) {
      console.log('\nC. El banco por el modelo de producción (con los datos sembrados)');
      const { generateText } = await import('ai');
      const { googleConHerramientas: google, MODELO_AUROS } = await import('../src/lib/ai/modelo');
      const { buildSystemPrompt, hoyGuatemala } = await import('../src/lib/ai/system-prompt');
      const MP = await import('../src/lib/resumen/metricas-periodo');
      const FP = await import('../src/lib/db/facturas-pendientes');
      // Los números esperados, calculados aparte con la función de cada pantalla (no con la herramienta).
      const [fact, cobr, gast] = await Promise.all([MP.cargarMetrica('facturado'), MP.cargarMetrica('cobrado'), MP.cargarMetrica('gastos')]);
      const lun = P.lunesDe(hoy), per = (n: PeriodoNombre) => P.resolverPeriodo(n, hoyGuatemala());
      const rango = async (f: Sumador, desde: string, hasta: string) => { const x = await f(desde, hasta); return [x.valor_Q, Number(x.extra?.sin_iva_Q ?? NaN)].filter(n => Number.isFinite(n)); };
      const sp = per('semana_pasada');
      const E = {
        factHoy: await rango(fact, hoy, hoy), factAyer: await rango(fact, dia(-1), dia(-1)), factSemPasada: await rango(fact, sp.fecha_desde, sp.fecha_hasta), fact7: await rango(fact, dia(-6), hoy),
        cobHoy: await rango(cobr, hoy, hoy), cobAyer: await rango(cobr, dia(-1), dia(-1)), cobSemana: await rango(cobr, lun, hoy), cobSemPasada: await rango(cobr, sp.fecha_desde, sp.fecha_hasta),
        gastSemana: await rango(gast, lun, hoy),
        porCobrar: await FP.getFacturasPendientesCobro().then(x => [x.totales.saldoTotalQ]),
        porFacturar: [v.kpis.totalSinIva, Math.round(v.kpis.totalSinIva * 112) / 100],
        enProceso: [v.enProceso?.total.valor ?? 0],
        detalles: [(await ej('detallesPendientes')).total_con_iva_Q as number],
        factoraje: [(await F.getFactorajes()).filter(x => x.saldoPendiente > 0.01).reduce((t, x) => t + x.saldoPendiente, 0)],
        meta: tarjeta ? [tarjeta.meta, tarjeta.facturado, tarjeta.faltan] : [], faltan: tarjeta ? [tarjeta.faltan] : [],
        deuda: [] as number[],
      };
      interface Pregunta { q: string; tools: string[]; args?: R; num?: number[]; texto?: string }
      const A = CL.A.nombre, G = CL.C.nombre, F1 = `${TAG}-F1`;
      const PREGUNTAS: Pregunta[] = [
        { q: '¿Cómo vamos hoy?', tools: ['resumenHoy'] },
        { q: '¿Cuánto se facturó hoy?', tools: ['resumenHoy'], num: E.factHoy },
        { q: '¿Cuánto recuperamos hoy?', tools: ['resumenHoy'], num: E.cobHoy },
        { q: '¿Cuánto tengo pendiente de cobro hoy?', tools: ['resumenHoy', 'getPendientesCobro'], num: E.porCobrar },
        { q: '¿Cuánto tengo por facturar?', tools: ['resumenHoy', 'porFacturarResumen'], num: E.porFacturar },
        { q: '¿Qué pagos tengo programados para hoy?', tools: ['resumenHoy'] },
        { q: '¿Cuánto facturamos la última semana y cómo se compara con las anteriores?', tools: ['compararPeriodos'], args: { metrica: 'facturado', periodo: 'semana_pasada' }, num: E.factSemPasada },
        { q: '¿Cobramos más esta semana que la pasada?', tools: ['compararPeriodos'], args: { metrica: 'cobrado', periodo: 'semana_actual' }, num: E.cobSemana },
        { q: '¿Hoy facturamos más que ayer?', tools: ['compararPeriodos'], args: { metrica: 'facturado', periodo: 'hoy' }, num: E.factHoy },
        { q: '¿Cuánto gastamos esta semana comparado con la semana pasada?', tools: ['compararPeriodos'], args: { metrica: 'gastos', periodo: 'semana_actual' }, num: E.gastSemana },
        { q: '¿Cuánto cobramos ayer?', tools: ['getCobrosPorPeriodo', 'getKPIs'], args: { periodo: 'ayer' }, num: E.cobAyer },
        { q: '¿Cuánto cobré la semana pasada?', tools: ['getCobrosPorPeriodo', 'getKPIs'], args: { periodo: 'semana_pasada' }, num: E.cobSemPasada },
        { q: '¿Cuánto facturamos en los últimos 7 días?', tools: ['getKPIs', 'getFacturadoPorPeriodo', 'getReporteFacturacion'], args: { periodo: 'ultimos_7_dias' }, num: E.fact7 },
        { q: '¿Cuánto se facturó ayer?', tools: ['getKPIs', 'getFacturadoPorPeriodo', 'getReporteFacturacion'], args: { periodo: 'ayer' }, num: E.factAyer },
        { q: 'Dame el desglose de lo que tengo por facturar: listo, sin tarifa y sin mapear', tools: ['porFacturarResumen'], num: E.porFacturar },
        { q: '¿Cuánto llevo atrasado de facturar?', tools: ['porFacturarResumen', 'atrasadosPorMes', 'resumenHoy'] },
        { q: `¿Cuánto le tengo por facturar a ${A}?`, tools: ['porFacturarCliente'], num: [1200, 1344] },
        { q: `¿Desde cuándo tiene ${A} pruebas sin facturar?`, tools: ['porFacturarCliente'], texto: String(Number(dia(-90).slice(8))) },
        { q: '¿Qué llevo meses sin facturar y a quién le facturo primero?', tools: ['atrasadosPorMes'] },
        { q: `Atrasados por mes con corte a ${dia(-60).slice(0, 7)}`, tools: ['atrasadosPorMes'], args: { corte: dia(-60).slice(0, 7) } },
        { q: '¿Cuánto viene en camino de las pruebas en proceso?', tools: ['enProceso', 'resumenHoy'], num: E.enProceso },
        { q: '¿Qué detalles están pendientes de facturar?', tools: ['detallesPendientes'], num: E.detalles },
        { q: '¿Cuántos detalles tengo en borrador?', tools: ['detallesPendientes'] },
        { q: '¿Qué factorajes tengo vigentes y cuándo vencen?', tools: ['factorajesVigentes'], num: E.factoraje },
        { q: '¿Qué facturas están cedidas a factoraje?', tools: ['factorajesVigentes'], texto: `${TAG}-F2` },
        { q: `¿Cuánto le queda a ${G} de su paquete?`, tools: ['paquetes'], num: [1800] },
        { q: '¿Qué paquetes prepagados hay vigentes?', tools: ['paquetes'] },
        { q: '¿Qué promesas de pago tengo esta semana?', tools: ['promesasDePago'], num: [5600] },
        { q: '¿Cuánto me prometieron pagar en los próximos 7 días?', tools: ['promesasDePago'], num: [5600] },
        { q: `¿Qué se ha hecho para cobrar la factura ${F1}?`, tools: ['seguimientoFactura'], args: { noFactura: F1 } },
        { q: `¿Cuándo prometieron pagar la factura ${F1}?`, tools: ['seguimientoFactura'], args: { noFactura: F1 }, texto: String(Number(dia(3).slice(8))) },
        { q: `¿Quién editó la factura ${F1}?`, tools: ['getHistorialEdicionesFactura'], args: { noFactura: F1 } },
        { q: '¿Cómo voy contra la meta del mes?', tools: ['metaDelMes'], num: E.meta },
        { q: '¿Cuánto me falta para llegar a la meta?', tools: ['metaDelMes'], num: E.faltan },
        { q: '¿Cuánto debo en total?', tools: ['getKPIsDeudas'] },
        { q: '¿Cuántas visitas tuvo nuestra página web ayer?', tools: [] },
      ];
      const soloUna = process.argv.find(x => x.startsWith('--pregunta='))?.slice(11);
      const lista = soloUna ? PREGUNTAS.filter(p => p.q.toLowerCase().includes(soloUna.toLowerCase())) : PREGUNTAS;
      const entero = (n: number) => String(Math.trunc(Math.abs(n)));
      const filasM: string[] = []; let bienTool = 0, bienNum = 0, conNum = 0;
      for (const p of lista) {
        let usadas: Array<{ nombre: string; args: R }> = [], err = '', texto = '';
        for (let intento = 0; intento < 2; intento++) {
          try {
            const res = await generateText({ model: google(MODELO_AUROS), system: buildSystemPrompt(hoyGuatemala(), ''), messages: [{ role: 'user', content: p.q }], tools: aiTools, maxSteps: 8, temperature: 0.3 });
            texto = res.text.trim(); err = '';
            usadas = res.steps.flatMap(st => (st.toolCalls ?? []).map(c => ({ nombre: c.toolName, args: c.args as R })));
            break;
          } catch (e) { err = e instanceof Error ? e.message.slice(0, 90) : String(e); }
        }
        if (process.argv.includes('--respuestas')) console.log(`\n--- ${p.q}\n${texto}\n---`);
        // Herramienta: alguna de las esperadas, con los argumentos esperados (o ninguna, si la pregunta no tiene herramienta).
        const tOk = !err && (p.tools.length === 0 ? usadas.length === 0 : usadas.some(u => p.tools.includes(u.nombre) && Object.entries(p.args ?? {}).every(([k, val]) => u.args?.[k] === val)));
        // Número: la respuesta dice el número esperado (parte entera, sin comas). Cero no se comprueba: «0» aparece en cualquier texto.
        const plano = texto.replace(/,/g, '');
        const esperados = (p.num ?? []).filter(n => Math.abs(n) >= 1);
        const hayNum = esperados.length > 0 || !!p.texto || p.tools.length === 0;
        const nOk = p.tools.length === 0 ? !/Q\s?\d/.test(texto) : p.texto ? plano.includes(p.texto) : esperados.some(n => plano.includes(entero(n)));
        if (tOk) bienTool++; if (hayNum) { conNum++; if (tOk && nOk) bienNum++; }
        const muestra = (u: { nombre: string; args: R }) => `${u.nombre}${Object.keys(u.args ?? {}).length ? `(${Object.entries(u.args).map(([k, val]) => `${k}=${val}`).join(', ')})` : ''}`;
        filasM.push(`| ${p.q} | ${p.tools.join(' o ') || '(ninguna: lo dice)'}${p.args ? ` (${Object.entries(p.args).map(([k, val]) => `${k}=${val}`).join(', ')})` : ''} | ${err ? `error: ${err}` : usadas.map(muestra).join(' → ') || '(ninguna)'} | ${tOk ? '✓' : '✗'} | ${!hayNum ? '—' : p.tools.length === 0 ? 'sin número' : p.texto ? `«${p.texto}»` : esperados.map(Q).join(' o ')} | ${!hayNum ? '—' : tOk && nOk ? '✓' : '✗'} |`);
      }
      console.log('\n| Pregunta | Herramienta esperada | Herramienta usada | | Número esperado en la respuesta | |\n|---|---|---|---|---|---|'); for (const f of filasM) console.log(f);
      ok(bienTool === lista.length, `el modelo elige la herramienta esperada en ${bienTool} de ${lista.length} preguntas`);
      ok(bienNum === conNum, `y responde con el número esperado en ${bienNum} de ${conNum} (las que tienen un número distinto de cero para comprobar)`);
    }
  } catch (e) {
    ok(false, `error: ${e instanceof Error ? e.message : e}`);
  } finally {
    ok((await limpiar()) === 0, 'limpieza: HIT queda sin datos AUR (procesos, detalle, tarifas, mapeo, clientes, facturas, cobros, gastos, promesa, factoraje, paquete, meta)');
  }
  fin();
})();
