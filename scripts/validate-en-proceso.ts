/**
 * «EN PROCESO (AL TERMINAR)» EN POR FACTURAR — validador.
 *
 *  A. Estático: la regla es de solo lectura (no escribe, no toca el motor ni la cola), la config vive en un lugar,
 *     la 042 solo agrega el párrafo de ayuda y es idempotente.
 *  B. Puro: los casos del brief con el motor REAL (clasificarExpediente + resolverTarifa): con_precio, estimado por
 *     territorio (metro 312.50 / depto 0), sin categoría, DESISTE, 120 días, una `cobra` sin categoría; y los bordes.
 *  C. Solo `local` con pglite (PGLITE_DIR): la 042 agrega el párrafo una sola vez.
 *  G. Solo `golden` / `hit` (SOLO LECTURA): el KPI como lo calcula la app y su cuadre interno.
 *
 * Uso: npx tsx scripts/validate-en-proceso.ts            (A y B; C si hay pglite)
 *      npx tsx scripts/validate-en-proceso.ts golden     (A, B y G; no escribe nada)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { ExpedienteAgenda, PruebaLocal } from '../src/lib/facturacion-agenda/tipos';
import type { Tarifa } from '../src/lib/tarifario/lookup';
import type { ContextoPrecio } from '../src/lib/facturacion-agenda/mapeo';

const BASE = (process.argv[2] ?? 'local').toLowerCase();
if (!['local', 'hit', 'golden'].includes(BASE)) { console.error('Uso: validate-en-proceso.ts [local | hit | golden]'); process.exit(2); }
if (BASE !== 'local') for (const line of fs.readFileSync(path.join(process.cwd(), BASE === 'hit' ? '.env.hit.vercel' : '.env.local'), 'utf8').split('\n')) {
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('='); process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const rd = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

const NIT = '90000001';
const T = (id: string, tipo: string, cat: string, ter: string, monto: number, nit = NIT): Tarifa => ({ id, nit, razonSocial: 'CLIENTE DE PRUEBA', tipoPrueba: tipo, categoria: cat, territorio: ter, monto, anio: '2026', aprobadoPor: 'val', aprobadoEn: '2026-01-01', activo: true });
const HOY = '2026-12-08';
/** Socioeconómico agendado, sin visita todavía (sin depto). */
const exp = (id: string, extra: Partial<ExpedienteAgenda> = {}): ExpedienteAgenda => ({
  id, nombre: 'PERSONA DE PRUEBA', empresa: { id: 'emp-1', nombre: 'CLIENTE DE PRUEBA' }, tipoPrueba: 'SOCIOECONOMICO', procesoSolicitado: 'SOCIOECONOMICO', categoriaPrueba: 'PRE EMPLEO', deptoVisita: '',
  statusProceso: 'AGENDADO', terminado: false, cancelado: false, eliminado: false, fechaIngreso: '2026-11-20', cobro: { statusCobro: 'PENDIENTE' }, actualizadoEn: '2026-11-20T15:00:00.000Z', ...extra,
});

(async () => {
  const { clasificarExpediente } = await import('../src/lib/facturacion-agenda/mapeo');
  const E = await import('../src/lib/facturacion-agenda/en-proceso');

  const ctx = (tarifas: Tarifa[], mapeada = true): ContextoPrecio => ({ tarifas, nitPorEmpresa: new Map(mapeada ? [['emp-1', NIT]] : []) });
  /** Clasifica con el motor real y devuelve la primera prueba como la guarda la base. */
  const prueba = (e: ExpedienteAgenda, c: ContextoPrecio, extra: Partial<PruebaLocal> = {}) => {
    const p = clasificarExpediente(e, c).pruebas[0];
    return { situacion: p.situacion, estadoTarifa: p.estadoTarifa, detalleTarifa: p.detalleTarifa, montoCalculado: p.monto, montoAjustado: null as number | null, servicio: p.servicio, facturaId: null, detalleId: null, cubiertaPor: null, ...extra };
  };
  const est = (e: ExpedienteAgenda, c: ContextoPrecio, extra: Partial<PruebaLocal> = {}) => E.estimacionEnProceso(prueba(e, c, extra), { statusProceso: e.statusProceso, fechaIngreso: e.fechaIngreso }, HOY)!;

  // ── A. Estático ──────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\nA. Estático');
  const puro = rd('src/lib/facturacion-agenda/en-proceso.ts'), db = rd('src/lib/db/en-proceso.ts'), sql = rd('supabase/migrations/042_ayuda_en_proceso.sql');
  ok(!/supabase|from\(|fetch\(|server-only/.test(puro.replace(/\/\*[\s\S]*?\*\//g, '')), 'en-proceso.ts es puro: sin base de datos ni red');
  ok(!/\.(insert|update|upsert|delete|rpc)\(/.test(db), 'db/en-proceso.ts solo lee (sin insert / update / delete / rpc)');
  ok(/estadosEnRiesgo: \['DESISTE', 'NO SE PRESENTO'\]/.test(puro) && /diasEstancado: 90/.test(puro), 'config en un solo lugar: estados en riesgo y umbral de 90 días');
  ok(/estimacionEnProceso/.test(db) && /pruebaEnProceso/.test(db) && /\.range\(/.test(db), 'la lectura usa la regla pura y pagina (no depende del tope de 1,000 filas)');
  ok(/expedienteEnCola\(e\)/.test(puro), '«en proceso» reusa la regla de cola del expediente (expedienteEnCola), no la redefine');
  let diff = '';
  try { diff = execSync('git diff --name-only origin/main -- src/lib/tarifario src/lib/facturacion-agenda/mapeo.ts src/lib/facturacion-agenda/situacion.ts src/lib/facturacion-agenda/produccion.ts src/components/por-facturar/produccion-mensual.tsx', { encoding: 'utf8' }).trim(); } catch { diff = '(sin git)'; }
  ok(diff === '', `no se tocó el tarifario, su lookup, mapeo.ts, situacion.ts ni producción mensual${diff ? ` → ${diff}` : ''}`);
  const sqlSinComentarios = sql.replace(/--.*$/gm, '');
  ok(/update ayuda/.test(sqlSinComentarios) && !/create |alter |drop |delete |insert /i.test(sqlSinComentarios), 'la 042 solo actualiza la ayuda (ni tablas, ni columnas, ni funciones)');
  ok(/not like '%\*\*En proceso:\*\*%'/.test(sql) && /slug = 'detalle-de-facturacion-armar-el-corte'/.test(sql), 'la 042 es idempotente y va al artículo «Detalle de facturación: armar el corte»');
  const lista = rd('src/components/por-facturar/por-facturar-client.tsx'), grupo = rd('src/components/por-facturar/grupo-detalle.tsx');
  ok(/data-kpi="en-proceso"/.test(lista) && /En proceso \(al terminar\)/.test(lista) && />En proceso<\/th>/.test(lista), 'landing: KPI «En proceso (al terminar)» y columna «En proceso»');
  ok(/data-seccion="en-proceso"/.test(grupo) && /motivoSinTarifa\(p\)/.test(grupo), 'detalle del grupo: sección «En proceso» y badge de motivo');

  // ── B. Puro ──────────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\nB. Regla pura (con el motor real del tarifario)');
  const igual = [T('t1', 'SOCIOECONOMICO', 'PRE EMPLEO', 'METROPOLITANA', 350), T('t2', 'SOCIOECONOMICO', 'PRE EMPLEO', 'DEPARTAMENTAL', 350)];
  const metroSolo = [T('t1', 'SOCIOECONOMICO', 'PRE EMPLEO', 'METROPOLITANA', 312.5), T('t2', 'SOCIOECONOMICO', 'PRE EMPLEO', 'DEPARTAMENTAL', 0)];
  const distintos = [T('t1', 'SOCIOECONOMICO', 'PRE EMPLEO', 'METROPOLITANA', 312.5), T('t2', 'SOCIOECONOMICO', 'PRE EMPLEO', 'DEPARTAMENTAL', 446.43)];
  const deptoSolo = [T('t1', 'SOCIOECONOMICO', 'PRE EMPLEO', 'METROPOLITANA', 0), T('t2', 'SOCIOECONOMICO', 'PRE EMPLEO', 'DEPARTAMENTAL', 446.43)];
  const enCero = [T('t1', 'SOCIOECONOMICO', 'PRE EMPLEO', 'METROPOLITANA', 0), T('t2', 'SOCIOECONOMICO', 'PRE EMPLEO', 'DEPARTAMENTAL', 0)];

  let x = est(exp('a1'), ctx(igual));
  ok(x.caso === 'con_precio' && x.valor === 350 && x.suma && !x.estimado, 'pendiente con precio → con_precio 350.00 y suma');
  x = est(exp('a1'), ctx(igual), { montoAjustado: 245 });
  ok(x.caso === 'con_precio' && x.valor === 245, 'con precio especial (037) → vale el monto efectivo, 245.00');

  const pAmb = prueba(exp('a2'), ctx(metroSolo));
  ok(pAmb.situacion === 'pendiente' && pAmb.estadoTarifa === 'sin_tarifa' && /^El precio cambia según el territorio/.test(pAmb.detalleTarifa), `el motor deja la prueba ambigua por territorio: «${pAmb.detalleTarifa}»`);
  x = est(exp('a2'), ctx(metroSolo));
  ok(x.caso === 'estimado' && x.valor === 312.5 && x.territorio === 'METROPOLITANA' && x.suma, 'ambigua por territorio (metro 312.50 / depto 0) → estimado 312.50 (metro) y suma');
  ok(E.marcaEstimado(x.territorio) === 'estimado (metro)', 'lleva la marca «estimado (metro)»');
  x = est(exp('a2'), ctx(distintos));
  ok(x.caso === 'estimado' && x.valor === 312.5, 'metro 312.50 / depto 446.43 → estimado con el METROPOLITANO, 312.50');
  x = est(exp('a2'), ctx(deptoSolo));
  ok(x.caso === 'estimado' && x.valor === 446.43 && x.territorio === 'DEPARTAMENTAL', 'metro en Q0 → estimado con el otro territorio, 446.43 (depto)');
  x = est(exp('a2'), ctx(enCero));
  ok(x.caso === 'sin_estimar' && x.valor === 0 && !x.suma, 'los dos territorios en Q0 → sin_estimar');
  ok(E.motivoSinTarifa(prueba(exp('a2'), ctx(enCero)))?.clave === 'falta_tarifa', '   y su motivo es «Falta tarifa»');
  ok(E.preciosPorTerritorio('El precio cambia según el territorio (METROPOLITANA Q300.00 · METROPOLITANA Q320.00 · DEPARTAMENTAL Q400.00): indicá METROPOLITANA o DEPARTAMENTAL.') === null, 'dos precios distintos en el MISMO territorio no es una duda de territorio: no se estima');
  ok(E.preciosPorTerritorio('El NIT 1 no tiene tarifa para SOCIOECONOMICO PRE EMPLEO.') === null && E.preciosPorTerritorio('') === null, 'cualquier otro detalle no se lee como ambigüedad de territorio');

  const sinCat = exp('a3', { categoriaPrueba: '' });
  x = est(sinCat, ctx(igual));
  ok(x.caso === 'sin_estimar' && x.valor === 0 && !x.suma, 'pendiente sin categoría → sin_estimar, 0');
  ok(E.motivoSinTarifa(prueba(sinCat, ctx(igual)))?.etiqueta === 'En proceso: se cotiza al terminar', '   motivo: «En proceso: se cotiza al terminar» (es normal)');
  ok(E.motivoSinTarifa(pAmb)?.clave === 'en_proceso' && E.motivoSinTarifa(pAmb)?.problema === false, 'pendiente ambigua por territorio → «En proceso: se cotiza al terminar», no es un problema');

  // Regla del CFO (15-dic-2026, PR #90): el motor ya deja `no_cobra` la prueba sin resultado de un proceso DESISTE / NO SE PRESENTÓ,
  // así que no llega a «en proceso». `en_riesgo` queda como red de seguridad para una `pendiente` que llegue con ese estado.
  const pDes = prueba(exp('a4', { statusProceso: 'DESISTE', estadoSocio: 'SOCIO-EN PROCESO' }), ctx(igual));
  ok(pDes.situacion === 'no_cobra' && E.estimacionEnProceso(pDes, { statusProceso: 'DESISTE', fechaIngreso: '2026-11-20' }, HOY) === null, 'statusProceso DESISTE con el socio sin resultado → el motor la deja no_cobra y no entra a «en proceso»');
  const PEND = { situacion: 'pendiente' as const };
  x = est(exp('a4', { statusProceso: 'DESISTE', estadoSocio: 'SOCIO-EN PROCESO' }), ctx(igual), PEND);
  ok(x.caso === 'en_riesgo' && !x.suma && x.valor === 350, 'una `pendiente` con statusProceso DESISTE → en_riesgo: se muestra con su valor (350.00) y NO suma');
  x = est(exp('a4', { statusProceso: ' no se presentó ', estadoSocio: 'SOCIO-EN PROCESO' }), ctx(metroSolo), PEND);
  ok(x.caso === 'en_riesgo' && !x.suma && x.estimado, '« no se presentó » (minúsculas, tilde, espacios) también es en_riesgo; no suma aunque tenga estimado');

  x = est(exp('a5', { fechaIngreso: '2026-08-10' }), ctx(igual));
  ok(x.dias === 120 && x.estancado && x.caso === 'con_precio' && x.suma, '120 días → estancado y SÍ suma');
  ok(est(exp('a5', { fechaIngreso: '2026-09-09' }), ctx(igual)).estancado === false && est(exp('a5', { fechaIngreso: '2026-09-08' }), ctx(igual)).estancado === true, 'el umbral es «más de 90 días»: 90 no, 91 sí');
  ok(est(exp('a5', { fechaIngreso: null }), ctx(igual)).dias === null && !est(exp('a5', { fechaIngreso: null }), ctx(igual)).estancado, 'sin fecha de ingreso: sin días y sin señal');

  const cobraSinCat = exp('a6', { categoriaPrueba: '', statusProceso: 'SOCIO-COMPLETO', estadoSocio: 'SOCIO-COMPLETO', terminado: true });
  const pc = prueba(cobraSinCat, ctx(igual));
  ok(pc.situacion === 'cobra' && E.motivoSinTarifa(pc)?.etiqueta === 'Falta dato en la Agenda', 'una `cobra` sin categoría → «Falta dato en la Agenda», no «En proceso»');
  ok(E.estimacionEnProceso(pc, { statusProceso: 'SOCIO-COMPLETO', fechaIngreso: '2026-11-20' }, HOY) === null, '   y no entra a «en proceso» (la regla solo aplica a pendiente)');
  const cobraAmb = prueba(exp('a7', { statusProceso: 'SOCIO-COMPLETO', estadoSocio: 'SOCIO-COMPLETO', terminado: true }), ctx(distintos));
  ok(E.motivoSinTarifa(cobraAmb)?.clave === 'falta_dato' && E.motivoSinTarifa(cobraAmb)?.problema === true, 'una `cobra` con territorio ambiguo → «Falta dato en la Agenda» (hay que corregirlo)');
  ok(E.motivoSinTarifa(prueba(exp('a8'), ctx([T('t9', 'POLIGRAFO', 'PRE EMPLEO', 'METROPOLITANA', 200)])))?.etiqueta === 'Falta tarifa', 'no hay fila en el tarifario → «Falta tarifa»');
  const sinMapear = prueba(exp('a9'), ctx(igual, false));
  ok(E.motivoSinTarifa(sinMapear)?.etiqueta === 'Cliente sin mapear' && est(exp('a9'), ctx(igual, false)).caso === 'sin_estimar', 'cliente sin mapear → «Cliente sin mapear» y sin_estimar');
  const formaA: ContextoPrecio = { tarifas: igual, nitPorEmpresa: new Map(), pagadorPorExpediente: new Set(['emp-1']), pagadorDeExpediente: new Map(), pagadorAlias: new Map() };
  ok(E.motivoSinTarifa(prueba(exp('a10'), formaA))?.etiqueta === 'Intermediario: falta quién paga', 'intermediario sin pagador → «Intermediario: falta quién paga»');
  ok(E.motivoSinTarifa(prueba(exp('a1'), ctx(igual))) === null, 'con precio → sin motivo');

  // Qué cuenta como «en proceso» y cómo se suma
  const expCola = { terminado: false, cancelado: false, eliminado: false, estadoTarifa: 'resuelta' as const, statusCobroExterno: 'PENDIENTE', estatusPagoExterno: null, arranqueExcluido: false };
  const pp = { situacion: 'pendiente' as const, facturaId: null, detalleId: null, cubiertaPor: null };
  ok(E.pruebaEnProceso(pp, expCola), 'pendiente de un expediente vivo con cobro pendiente → en proceso');
  ok(!E.pruebaEnProceso(pp, { ...expCola, cancelado: true }) && !E.pruebaEnProceso(pp, { ...expCola, eliminado: true }), 'expediente cancelado o eliminado → fuera');
  ok(!E.pruebaEnProceso(pp, { ...expCola, estatusPagoExterno: 'PAGADO' }) && !E.pruebaEnProceso(pp, { ...expCola, statusCobroExterno: 'FACTURADO' }), 'ya pagado o ya cobrado en la Agenda → fuera (misma regla que la cola)');
  ok(!E.pruebaEnProceso(pp, { ...expCola, estadoTarifa: 'excluido_psicometrica' }) && !E.pruebaEnProceso(pp, { ...expCola, estadoTarifa: 'excluido_no_factura' }) && !E.pruebaEnProceso(pp, { ...expCola, arranqueExcluido: true }), 'psicométricas, empresas que no se facturan y lo anterior al arranque → fuera');
  ok(!E.pruebaEnProceso({ ...pp, situacion: 'cobra' }, expCola) && !E.pruebaEnProceso({ ...pp, situacion: 'no_cobra' }, expCola) && !E.pruebaEnProceso({ ...pp, facturaId: 'f' }, expCola), 'lo que ya cobra, no se cobra o ya tiene factura → fuera');
  const r = E.RESUMEN_EN_PROCESO_VACIO();
  for (const y of [est(exp('a1'), ctx(igual)), est(exp('a2'), ctx(metroSolo)), est(sinCat, ctx(igual)), est(exp('a4', { statusProceso: 'DESISTE', estadoSocio: 'SOCIO-EN PROCESO' }), ctx(igual), PEND), est(exp('a5', { fechaIngreso: '2026-08-10' }), ctx(igual))]) E.sumarEnProceso(r, y);
  ok(r.valor === 1012.5 && r.pruebas === 3 && r.conPrecio === 2 && r.estimadas === 1 && r.valorEstimado === 312.5, `resumen: 350 + 312.50 (estimado) + 350 (estancada) = Q1,012.50 en 3 pruebas → ${r.valor} / ${r.pruebas}`);
  ok(r.sinEstimar === 1 && r.enRiesgo === 1 && r.valorEnRiesgo === 350 && r.estancadas === 1 && E.totalEnProceso(r) === 5, 'resumen: + 1 sin estimar · 1 en riesgo (Q350, no suma) · 1 estancada · 5 en total');

  // ── C. La 042 en una base en memoria ─────────────────────────────────────────────────────────────────────────
  if (BASE === 'local') {
    let entrada = '';
    try { entrada = createRequire(path.join(process.env.PGLITE_DIR ?? process.cwd(), 'x.js')).resolve('@electric-sql/pglite'); } catch { /* sin pglite */ }
    if (!entrada) console.log('\nC. (omitido: falta @electric-sql/pglite; pasá su carpeta en PGLITE_DIR para probar la 042 en memoria)');
    else {
      console.log('\nC. La 042 en una base en memoria');
      const { PGlite } = await import(pathToFileURL(entrada).href);
      const pg = new PGlite();
      await pg.exec(`create table ayuda (slug text primary key, contenido text not null, updated_at timestamptz); insert into ayuda values ('detalle-de-facturacion-armar-el-corte', 'Texto previo.', null), ('otro', 'Otro artículo.', null);`);
      const sql042 = rd('supabase/migrations/042_ayuda_en_proceso.sql');
      await pg.exec(sql042); await pg.exec(sql042);
      const { rows } = await pg.query(`select slug, contenido from ayuda order by slug`) as { rows: { slug: string; contenido: string }[] };
      const art = rows.find(x => x.slug === 'detalle-de-facturacion-armar-el-corte')!.contenido;
      ok(art.startsWith('Texto previo.') && art.split('**En proceso:**').length === 2, 'aplicada dos veces: el párrafo queda una sola vez y conserva lo anterior');
      ok(/precio metropolitano/.test(art) && /\*Falta dato en la Agenda\* o \*Falta tarifa\* hay que corregirlo/.test(art), 'el párrafo dice lo que pidió el brief');
      ok(rows.find(x => x.slug === 'otro')!.contenido === 'Otro artículo.', 'no toca otros artículos');
    }
  }

  // ── G. Base real, solo lectura ───────────────────────────────────────────────────────────────────────────────
  if (BASE !== 'local') {
    console.log(`\nG. ${BASE.toUpperCase()} · solo lectura`);
    const { getMapeos, arranquePorEmpresa, vistaPorFacturar } = await import('../src/lib/db/facturacion-agenda');
    const { vistaEnProceso } = await import('../src/lib/db/en-proceso');
    const v = await vistaEnProceso(arranquePorEmpresa(await getMapeos()));
    const t = v.total;
    const q = (n: number) => 'Q' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    console.log(`  KPI «En proceso (al terminar)»: ${q(t.valor)} en ${t.pruebas} pruebas (con precio ${q(t.valorConPrecio)} · estimado ${q(t.valorEstimado)} en ${t.estimadas}) · + ${t.sinEstimar} sin estimar · ${t.enRiesgo} en riesgo (${q(t.valorEnRiesgo)}) · ${t.estancadas} estancadas`);
    const r2 = (n: number) => Math.round(n * 100) / 100;
    ok(r2(v.grupos.reduce((s, g) => s + g.valor, 0)) === t.valor && v.grupos.reduce((s, g) => s + E.totalEnProceso(g), 0) === E.totalEnProceso(t), 'la suma de los grupos cuadra con el total');
    ok(r2(t.valorConPrecio + t.valorEstimado) === t.valor && t.conPrecio + t.estimadas === t.pruebas, 'KPI = con precio + estimado');
    const vista = await vistaPorFacturar();
    const enLista = [...vista.grupos.filter(g => g.enProceso), ...(vista.enProceso?.soloEnProceso ?? [])];
    const conNit = v.grupos.filter(g => g.nit);
    ok(!!vista.enProceso && vista.enProceso.total.valor === t.valor, 'la vista de Por facturar lleva el mismo total');
    ok(enLista.length === conNit.length && r2(enLista.reduce((s, g) => s + (g.enProceso?.valor ?? 0), 0)) === r2(conNit.reduce((s, g) => s + g.valor, 0)), `cada cliente con trabajo en proceso aparece una vez en la lista (${enLista.length}: ${vista.grupos.filter(g => g.enProceso).length} ya estaban, ${vista.enProceso?.soloEnProceso.length ?? 0} solo en proceso)`);
    ok(v.grupos.filter(g => !g.nit).every(g => g.valor === 0), 'lo que está sin mapear no suma valor (queda en «sin estimar» o «en riesgo»)');
  }

  console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} 🟢 / ${fail} 🔴`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
