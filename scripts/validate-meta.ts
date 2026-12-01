/**
 * META Y ESCENARIOS (038) — validador.
 *
 *  A. Estático: la 038 (tablas con RLS y solo service_role, un registro por mes, RPC del plan, ayuda) y la app (permisos
 *     admin + contador, la página y las acciones los exigen, simular no escribe en tarifario ni facturas, enlaces).
 *  B. Puro, con DATOS SEMBRADOS (un mes inventado de cuentas redondas): calendario de días hábiles, la base (A, B, C, D,
 *     proyección y brecha), «sin datos» en vez de 0, el ritmo (veredicto, causa, alertas), cada palanca, el tope de
 *     capacidad, timing separado de recurrente, los tres escenarios armados y el avance de un plan.
 *  C. Base (Postgres EN MEMORIA con la cadena 001 → 038, o HIT si ya tiene la 038): una meta por mes, validaciones,
 *     guardar el plan reemplaza sus acciones, y el avance real del plan guardado.
 *
 * Uso: npx tsx scripts/validate-meta.ts            (A y B: no toca ninguna base)
 *      npx tsx scripts/validate-meta.ts local      (A, B y C en memoria; necesita @electric-sql/pglite, que no es dependencia
 *                                                   del repo: instalalo en otra carpeta y pasala en PGLITE_DIR)
 *      npx tsx scripts/validate-meta.ts hit        (A, B y C contra HIT con meses del año 2099, que limpia al terminar)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { diasHabiles, esHabil, habilDe, listaHabiles, pascua, pesoHabil, sumarDias } from '../src/lib/meta/calendario';
import { prepararDatos, r2, type CrudoMeta, type FacturaCruda, type PruebaCruda, type TarifaCruda } from '../src/lib/meta/datos';
import { armarEscenario, avancePlan, calcularBase, calcularRitmo, escenariosArmados, etiquetaFraccion, nivelesCero, planDesdeEscenario, supuestosPorDefecto, validarPlan, type PlanMes } from '../src/lib/meta/escenarios';

const MODO = (process.argv[2] ?? '').toLowerCase();
if (MODO && MODO !== 'local' && MODO !== 'hit') { console.error('Este validador solo escribe en un Postgres en memoria (local) o en HIT (hit). Sin argumento corre A y B.'); process.exit(2); }
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const rd = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const cerca = (a: number | null | undefined, b: number, tol = 0.011) => a !== null && a !== undefined && Math.abs(a - b) <= tol;

// ── Datos sembrados ────────────────────────────────────────────────────────────────────────────
// Hoy = lunes 16-nov-2026, meta de noviembre de 2026. Ventana de 3 meses = ago, sep y oct (21 días hábiles cada uno).
//  · Socio (cliente A, NIT 111, tarifa T1 de Q400 estancada): 3 por día hábil en julio (pico: 69 en el mes) y 2 por día
//    desde agosto. Ingresa 7 días antes de terminar.
//  · Polígrafo (cliente B, NIT 222, tarifa T2 de Q300): en la Agenda desde el 1-oct, 3 por día hábil. Ingresa el mismo día.
//  · La Agenda factura desde octubre: se facturó en octubre TODO el socio terminado en octubre (42 × 400 = 16,800) y nada
//    del polígrafo (63 × 300 = 18,900) → fracción = 16,800 / 35,700.
//  · Entradas extra (expedientes pendientes): 4 por día hábil hasta el 2-nov y ninguna en los últimos 10 días hábiles.
const HOY = '2026-11-16', MES = '2026-11', META = 40_000;
function sembrar(): CrudoMeta {
  const pruebas: PruebaCruda[] = []; const expedientes: CrudoMeta['expedientes'] = []; let n = 0;
  const prueba = (p: Partial<PruebaCruda> & Pick<PruebaCruda, 'linea' | 'servicio'>) => {
    const id = `p${++n}`;
    pruebas.push({ id, expedienteId: `e${n}`, nit: null, cliente: '—', categoria: 'PRE EMPLEO', situacion: 'cobra', conPrecio: true, sinTarifa: false, monto: 0, tarifarioId: null, ingreso: null, resultado: null, facturaFecha: null, enCola: false, excluida: false, cancelado: false, ...p });
    expedientes.push({ id: `e${n}`, ingreso: p.ingreso ?? null });
  };
  for (const d of listaHabiles('2026-07-01', sumarDias(HOY, 7))) {
    const porDia = d < '2026-08-01' ? 3 : 2;
    // los socios que terminan después de hoy ya ingresaron: están pendientes de resultado
    for (let i = 0; i < porDia; i++) prueba({ linea: 'socio', servicio: 'SOCIOECONOMICO', nit: '111', cliente: 'Cliente A', monto: 400, tarifarioId: 'T1', ingreso: sumarDias(d, -7), ...(d <= HOY ? { resultado: d, facturaFecha: d.startsWith('2026-10') ? '2026-10-30' : null } : { situacion: 'pendiente' as const, conPrecio: false }) });
    if (d > HOY) continue;
    if (d >= '2026-10-01') for (let i = 0; i < 3; i++) prueba({ linea: 'poligrafo', servicio: 'POLIGRAFO', nit: '222', cliente: 'Cliente B', monto: 300, tarifarioId: 'T2', ingreso: d, resultado: d });
  }
  for (const d of listaHabiles('2026-08-03', '2026-11-02')) for (let i = 0; i < 4; i++) prueba({ linea: 'socio', servicio: 'SOCIOECONOMICO', nit: '777', cliente: 'Cliente G', situacion: 'pendiente', conPrecio: false, ingreso: d });
  // dos pruebas sin tarifa en cola con precio de referencia (polígrafo preempleo = Q300) y una sin ninguna referencia
  prueba({ linea: 'poligrafo', servicio: 'POLIGRAFO', nit: '222', cliente: 'Cliente B', conPrecio: false, sinTarifa: true, enCola: true });
  prueba({ linea: 'poligrafo', servicio: 'POLIGRAFO', nit: '222', cliente: 'Cliente B', conPrecio: false, sinTarifa: true, enCola: true });
  prueba({ linea: 'otros', servicio: 'MIDOT', categoria: null, nit: '888', cliente: 'Cliente H', conPrecio: false, sinTarifa: true, enCola: true });
  // un expediente excluido (psicométrica) y uno sin pruebas: cuentan como entrada, no como producción
  prueba({ linea: 'otros', servicio: 'PSICOMETRICAS', nit: null, cliente: 'Cliente X', excluida: true, conPrecio: false, ingreso: '2026-09-01', resultado: '2026-09-01', monto: 0 });
  expedientes.push({ id: 'sin-pruebas', ingreso: '2026-09-01' });

  const f = (id: string, clave: string, cliente: string, fecha: string, subtotal: number, centroId: string, deAgenda = false): FacturaCruda => ({ id, clave, clienteId: `app-${clave}`, cliente, fecha, subtotal, centroId, deAgenda });
  const facturas: FacturaCruda[] = [
    f('F-OCT-A', '111', 'Cliente A', '2026-10-30', 16_800, 'SOC', true),          // la Agenda empieza a facturar en octubre
    f('F-NOV-B', '222', 'Cliente B', '2026-11-05', 7_000, 'POL', true),           // A
    f('F-NOV-E', '555', 'Cliente E', '2026-11-09', 5_000, 'TT'),                  // A
    f('F-AGO-E', '555', 'Cliente E', '2026-08-10', 6_000, 'TT'), f('F-SEP-E', '555', 'Cliente E', '2026-09-10', 3_000, 'TT'),   // D: TT promedia 3,000
    f('F-AGO-F', '666', 'Cliente F', '2026-08-12', 50_000, 'SOC'), f('F-SEP-F', '666', 'Cliente F', '2026-09-12', 50_000, 'SOC'), f('F-OCT-F', '666', 'Cliente F', '2026-10-12', 1_200, 'SOC'),   // D: SOC solo cuenta octubre
    f('F-NOV25-D', '444', 'Cliente D', '2025-11-20', 20_000, 'TT'),               // mismo mes del año anterior; cliente en caída
    ...['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07'].map(m => f(`F-${m}-C`, '333', 'Cliente C', `${m}-15`, 1_200, 'TT')),   // cliente en caída: 8 meses y después nada
  ];
  const t = (id: string, nit: string, cliente: string, servicio: string, monto: number, estancada = false): TarifaCruda => ({ id, nit, cliente, servicio, categoria: 'PRE EMPLEO', territorio: 'METROPOLITANA', monto, estancada, mesesSinSubir: estancada ? 30 : 2 });
  return {
    hoy: HOY, expedientes, pruebas, facturas,
    cola: [{ nit: '222', cliente: 'Cliente B', listos: 10, totalSinIva: 3_000, sinTarifa: 2 }, { nit: '888', cliente: 'Cliente H', listos: 0, totalSinIva: 0, sinTarifa: 1 }],
    detalles: [{ id: 'd1', correlativo: 'DET-1', nit: '111', cliente: 'Cliente A', estado: 'aprobada', subtotal: 2_000 }, { id: 'd2', correlativo: 'DET-2', nit: '111', cliente: 'Cliente A', estado: 'anulada', subtotal: 9_999 }, { id: 'd3', correlativo: 'DET-3', nit: '111', cliente: 'Cliente A', estado: 'facturada', subtotal: 16_800 }],
    tarifas: [t('T1', '111', 'Cliente A', 'SOCIOECONOMICO', 400, true), t('T2', '222', 'Cliente B', 'POLIGRAFO', 300), t('T3', '901', 'Otro 1', 'POLIGRAFO', 350), t('T4', '902', 'Otro 2', 'POLIGRAFO', 360), t('T5', '903', 'Otro 3', 'POLIGRAFO', 370), t('T6', '904', 'Otro 4', 'POLIGRAFO', 200, true)],
    centros: [{ id: 'TT', nombre: 'TalentTrackAI' }, { id: 'SOC', nombre: 'Socioeconomicos' }, { id: 'POL', nombre: 'Poligrafia' }],
  };
}

// ── C: la base ─────────────────────────────────────────────────────────────────────────────────
type Row = Record<string, unknown>;
interface Db { sql<T = Row>(q: string, params?: unknown[]): Promise<T[]>; nombre: string; cerrar?: () => Promise<void> }

async function dbLocal(): Promise<Db> {
  let entrada: string;
  try { entrada = createRequire(path.join(process.env.PGLITE_DIR ?? process.cwd(), 'x.js')).resolve('@electric-sql/pglite'); }
  catch { console.error('Falta @electric-sql/pglite: instalalo en otra carpeta (`npm i @electric-sql/pglite`) y pasala en PGLITE_DIR.'); process.exit(2); }
  const { PGlite } = await import(pathToFileURL(entrada).href) as { PGlite: new () => { exec(sql: string): Promise<unknown>; query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> } };
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema if not exists storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);`);
  const dir = path.join(process.cwd(), 'supabase/migrations');
  for (const f of fs.readdirSync(dir).filter(x => /^\d{3}_.*\.sql$/.test(x) && !/ 2\.sql$/.test(x)).sort()) {
    try { await pg.exec(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { throw new Error(`migración ${f}: ${e instanceof Error ? e.message : String(e)}`); }
  }
  // idempotente: la 038 se puede aplicar dos veces
  await pg.exec(fs.readFileSync(path.join(dir, '038_meta_escenarios.sql'), 'utf8'));
  return { nombre: 'Postgres en memoria (001 → 038, la 038 aplicada dos veces)', sql: async (q, params) => (await pg.query<never>(q, params)).rows };
}

(async () => {
  /* ───────────── A. Estático ───────────── */
  console.log('\nA. Estático');
  const sql = rd('supabase/migrations/038_meta_escenarios.sql'), sinComentarios = sql.replace(/--.*$/gm, '');
  ok(/create table if not exists meta_mensual \(\s*mes\s+date primary key/.test(sql) && /monto_sin_iva\s+numeric\(14,2\) not null/.test(sql) && /notas\s+text/.test(sql) && /creado_por\s+text/.test(sql) && /updated_at\s+timestamptz/.test(sql)
    && /check \(extract\(day from mes\) = 1\)/.test(sql) && /check \(monto_sin_iva > 0\)/.test(sql), '038: meta_mensual (mes = día 1 y llave primaria → un registro por mes, monto_sin_iva > 0, notas, creado_por, updated_at)');
  ok(['meta_mensual', 'meta_plan', 'meta_plan_accion'].every(t => new RegExp(`alter table ${t} enable row level security`).test(sql)) && /revoke all on meta_mensual, meta_plan, meta_plan_accion from anon, authenticated/.test(sql) && /grant all on meta_mensual, meta_plan, meta_plan_accion to service_role/.test(sql)
    && !/create policy/i.test(sql), '038: RLS activado en las tres tablas, sin políticas y solo service_role');
  ok(/create table if not exists meta_plan \(/.test(sql) && /mes\s+date not null unique/.test(sql) && /create table if not exists meta_plan_accion \(/.test(sql) && /responsable\s+text not null check/.test(sql) && /fecha_limite\s+date not null/.test(sql) && /clientes\s+text\[\] not null/.test(sql)
    && /tipo\s+text not null check \(tipo in \('timing', 'recurrente'\)\)/.test(sql), '038: meta_plan (uno por mes) y meta_plan_accion (palanca, tipo timing / recurrente, responsable y fecha obligatorios, clientes)');
  ok(/create or replace function meta_plan_guardar\(p_actor text, p_mes date, p_plan jsonb, p_acciones jsonb\)/.test(sql) && /revoke all on function meta_plan_guardar\(text, date, jsonb, jsonb\) from anon, authenticated/.test(sql) && /grant execute on function meta_plan_guardar\(text, date, jsonb, jsonb\) to service_role/.test(sql), '038: RPC meta_plan_guardar, solo service_role');
  ok(!/^\s*(begin|commit)\s*;/im.test(sinComentarios) && !/drop table|drop function|truncate/i.test(sinComentarios) && (sinComentarios.match(/delete from/gi) ?? []).length === 1 && /delete from meta_plan_accion where plan_id = v_id/.test(sql)
    && !/\b(tarifario|facturas_clientes|facturacion_componente|facturacion_expediente|detalle_facturacion|paquete)\b/.test(sinComentarios.replace(/E'[\s\S]*?',\n/g, '')), '038: idempotente, sin drop / truncate / begin / commit; el único delete es el de las acciones del plan que se reemplaza; no toca tarifario, facturas, la Agenda ni paquetes');
  ok(/'meta-del-mes'/.test(sql) && /on conflict \(slug\) do update/.test(sql) && /dinero de timing/i.test(sql) && /Recurrente/.test(sql) && /guardar un plan/i.test(sql) && /Cómo leer la base/.test(sql) && /'Reportes'/.test(sql) && /meta del mes/.test(sql.split('tags_contextuales')[0].split('\n').slice(-3).join('\n') + sql.split("36, true, '")[1]),
    '038: artículo de ayuda «Meta del mes» (categoría Reportes, upsert por slug, tag «meta del mes»): cómo leer la base, timing vs recurrente y cómo guardar un plan');

  const roles = await import('../src/lib/auth/roles');
  ok((['ver_meta', 'gestionar_meta'] as const).every(a => roles.puede('admin', a) && roles.puede('contador', a) && !roles.puede('auxiliar', a) && !roles.puede('lectura', a) && !roles.puede('cobranza', a)), 'permisos ver_meta y gestionar_meta: solo admin y contador');
  ok(!roles.rutaPermitidaParaRol('cobranza', '/meta'), 'el rol cobranza no entra a /meta (el layout lo manda a /cobranza)');
  const page = rd('src/app/(app)/meta/page.tsx'), acciones = rd('src/app/(app)/meta/actions.ts'), dbMeta = rd('src/lib/db/meta.ts');
  ok(/exigirPagina\('ver_meta'\)/.test(page) && /force-dynamic/.test(page), "página /meta exige 'ver_meta'");
  ok((acciones.match(/autorizar\('gestionar_meta'\)/g) ?? []).length === 3 && (acciones.match(/export async function/g) ?? []).length === 3, "las 3 acciones del servidor (guardar meta, guardar plan, marcar acción) validan 'gestionar_meta'");
  const escrituras = [...dbMeta.matchAll(/\.from\('([a-z_]+)'\)\s*\.(insert|update|upsert|delete)\(/g)].map(m => m[1]);
  ok(escrituras.length > 0 && escrituras.every(t => t.startsWith('meta_')) && /import 'server-only'/.test(dbMeta) && [...dbMeta.matchAll(/\.rpc\('([a-z_]+)'/g)].every(m => ['facturacion_agenda_resumen', 'meta_plan_guardar'].includes(m[1])),
    `simular no cambia nada: la capa de datos solo escribe en ${[...new Set(escrituras)].join(', ')} (nunca en tarifario ni facturas) y solo llama a la RPC de lectura de Por facturar y a meta_plan_guardar`);
  const puros = ['src/lib/meta/calendario.ts', 'src/lib/meta/datos.ts', 'src/lib/meta/escenarios.ts'].map(rd);
  ok(puros.every(s => !/supabase|server-only|from 'next|fetch\(/.test(s)), 'src/lib/meta es puro: sin IO, corre igual en el servidor y en el navegador');
  ok(/href: '\/meta', label: 'Meta y escenarios'/.test(rd('src/components/shell/sidebar.tsx')) && /p\('ver_meta'\)/.test(rd('src/components/shell/sidebar.tsx')), 'menú «Meta y escenarios» solo con ver_meta');
  ok(/href="\/meta"[^>]*data-accion="simular-meta"/.test(rd('src/components/admin/mapa-precios-client.tsx')), 'Mapa de precios: botón «Simular meta» → /meta');
  ok(/data-tarjeta="meta-del-mes"/.test(rd('src/components/dashboard/dashboard-client.tsx')) && /puede\(rol, 'ver_meta'\) \? getTarjetaMeta\(\)/.test(rd('src/app/(app)/dashboard/page.tsx')), 'Dashboard: tarjeta «Meta del mes: N % · faltan Q…» solo para quien tiene ver_meta');
  const cliente = rd('src/components/meta/meta-client.tsx');
  ok(!/\b(alert|confirm|prompt)\(/.test(cliente) && /sin datos/.test(cliente) && /HelpButton tag="meta del mes"/.test(cliente) && /puede reducir volumen/.test(rd('src/lib/meta/escenarios.ts')) && /data-seccion="supuestos"/.test(cliente), 'pantalla: sin diálogos del navegador, «sin datos», ayuda contextual, advertencia «puede reducir volumen» y panel Supuestos');

  /* ───────────── B. Puro, con datos sembrados ───────────── */
  console.log('\nB. Calendario');
  ok(diasHabiles('2026-09-01', '2026-09-30') === 21 && diasHabiles('2026-10-01', '2026-10-31') === 21 && diasHabiles('2026-11-01', '2026-11-30') === 21 && diasHabiles('2026-08-01', '2026-08-31') === 21, 'sep, oct y nov de 2026 tienen 21 días hábiles (15-sep y 20-oct son feriado; 1-nov cae domingo)');
  ok(diasHabiles('2026-12-01', '2026-12-31') === 21 && pesoHabil('2026-12-24') === 0.5 && pesoHabil('2026-12-25') === 0 && pesoHabil('2026-12-31') === 0.5, 'diciembre de 2026: 21 días hábiles (25 feriado; 24 y 31 valen medio día)');
  ok(pascua(2026) === '2026-04-05' && !esHabil('2026-04-02') && !esHabil('2026-04-03') && esHabil('2026-04-01') && pascua(2027) === '2027-03-28', 'Semana Santa: jueves y viernes santo de 2026 (2 y 3 de abril) no son hábiles');
  ok(habilDe('2026-10-31') === '2026-10-30' && habilDe('2026-10-20') === '2026-10-19' && habilDe('2026-11-16') === '2026-11-16' && diasHabiles('2026-11-17', '2026-11-16') === 0, 'el trabajo de un sábado o de un feriado cuenta en el día hábil anterior; un rango vacío vale 0');

  console.log('\nB. Base (datos sembrados: hoy 16-nov-2026, meta de noviembre = Q40,000)');
  const crudo = sembrar();
  const d = prepararDatos(crudo, MES), s = supuestosPorDefecto(), b = calcularBase(d, META, s);
  ok(d.diasMes === 21 && d.diasRestantes === 10 && d.ventana.desde === '2026-08-01' && d.ventana.hasta === '2026-10-31', 'noviembre: 21 días hábiles, 10 después de hoy; ventana de 3 meses = 1-ago a 31-oct');
  ok(b.facturado === 12_000 && d.facturado.facturas === 2 && d.facturado.deAgenda === 7_000, 'A ya facturado = Q12,000 (las 2 facturas de noviembre; la de octubre y las de otros meses no)');
  ok(b.cola === 3_000 && b.detallesVivos === 2_000 && b.listo === 5_000 && d.detallesVivos.lista.length === 1, 'B listo = cola Q3,000 + detalles vivos Q2,000 (el anulado y el facturado no cuentan) = Q5,000');
  const fr = 16_800 / 35_700;
  ok(cerca(d.fraccion.valor, fr, 1e-9) && d.fraccion.desde === '2026-10' && d.fraccion.meses.length === 1 && d.fraccion.meses[0].producido === 35_700 && d.fraccion.meses[0].facturadoMismoMes === 16_800,
    'fracción facturada en el mismo mes MEDIDA: Q16,800 de Q35,700 de octubre = 47.1 % (agosto y septiembre no cuentan: la Agenda todavía no facturaba)');
  const tresMeses = { ...d, fraccion: { ...d.fraccion, mesesMedidos: 3 } }, dosMeses = { ...d, fraccion: { ...d.fraccion, mesesMedidos: 2 } };
  ok(d.fraccion.mesesMedidos === 1 && etiquetaFraccion(d)!.texto === 'medida con 1 mes · confianza baja' && etiquetaFraccion(d)!.baja && etiquetaFraccion(dosMeses)!.texto === 'medida con 2 meses · confianza baja' && etiquetaFraccion(tresMeses)!.texto === 'medida con 3 meses' && !etiquetaFraccion(tresMeses)!.baja,
    'la fracción medida con un solo mes se etiqueta «medida con 1 mes · confianza baja» hasta que haya 3 meses medidos');
  const so = d.lineas.socio, po = d.lineas.poligrafo, ot = d.lineas.otros;
  ok(cerca(so.terminadasDia, 2, 1e-9) && cerca(so.qDia, 800, 1e-9) && so.precio === 400 && so.habilesVentana === 63 && so.terminadasDesde === '2026-07-01', 'socio: 2 terminadas por día hábil × Q400 = Q800 por día, sobre los 63 días hábiles de la ventana');
  ok(cerca(po.terminadasDia, 3, 1e-9) && cerca(po.qDia, 900, 1e-9) && po.terminadasDesde === '2026-10-01' && po.ventanaDesde === '2026-10-01' && po.habilesVentana === 21, 'polígrafo: en la Agenda desde el 1-oct → su ritmo (3 por día, Q900) se mide solo sobre los 21 días con datos, no sobre 63');
  ok(ot.terminadasDia === null && ot.qDia === null && ot.precio === null && ot.terminadasDesde === null && b.porLinea.find(l => l.linea === 'otros')!.esperado === null && b.sinDatos.some(x => /otros/.test(x)), 'otros servicios: sin terminadas → «sin datos» (null), nunca 0');
  ok(cerca(b.produccion, r2(800 * 10 * fr) + r2(900 * 10 * fr)) && cerca(b.produccion, 8_000, 0.02), 'C producción esperada = (Q800 + Q900) × 10 días × 47.1 % = Q8,000');
  const tt = d.recurrentes.centros.find(c => c.id === 'TT')!, soc = d.recurrentes.centros.find(c => c.id === 'SOC')!;
  ok(tt.promedio === 3_000 && !tt.cubiertoPorAgenda && soc.promedio === 1_200 && soc.cubiertoPorAgenda && soc.meses.filter(m => m.cuenta).length === 1 && d.recurrentes.total === 4_200 && b.recurrentes.valor === 4_200,
    'D recurrentes = TalentTrackAI Q3,000 (promedio de 3 meses) + Socioeconómicos Q1,200 (solo octubre: antes la Agenda no facturaba y contar los Q50,000 de agosto y septiembre duplicaría B y C) = Q4,200');
  ok(cerca(b.proyeccion, 29_200, 0.02) && cerca(b.brecha, 10_800, 0.02) && cerca(b.piso, 24_200, 0.02) && cerca(b.faltante, 15_800, 0.02), 'Proyección = A + B + C + D = Q29,200 · Brecha = Q40,000 − Q29,200 = Q10,800 · piso (A + C + D) = Q24,200');
  ok(cerca(b.ritmoNecesario, 2_800) && cerca(b.avance, 0.3, 1e-9), 'ritmo diario necesario = (Q40,000 − Q12,000) ÷ 10 días = Q2,800; avance 30 %');
  ok(d.mismoMesAnioAnterior.mes === '2025-11' && d.mismoMesAnioAnterior.q === 20_000 && d.prom12 !== null && d.prom3 === r2((56_000 + 53_000 + 18_000) / 3), 'mismo mes del año anterior (nov-2025) = Q20,000; promedio de 3 meses medido');
  const sinHistoria = prepararDatos({ ...crudo, facturas: crudo.facturas.filter(x => x.fecha >= '2026-08-01') }, MES);
  ok(sinHistoria.mismoMesAnioAnterior.q === null && sinHistoria.prom12 === null && sinHistoria.enCaida.clientes.length === 0 && sinHistoria.clienteNuevo.mediano === null, 'sin 12 meses de facturas: año anterior, promedio de 12 meses, clientes en caída y cliente nuevo quedan «sin datos»');
  const sinAgenda = prepararDatos({ ...crudo, facturas: crudo.facturas.map(x => ({ ...x, deAgenda: false })) }, MES), bSin = calcularBase(sinAgenda, META, s);
  ok(sinAgenda.fraccion.valor === null && bSin.produccion === null && bSin.sinDatos.some(x => /fracción/.test(x)) && calcularBase(sinAgenda, META, { ...s, fraccion: 0.5 }).produccion === 8_500 && calcularBase(sinAgenda, META, { ...s, fraccion: 0.5 }).fraccion.origen === 'editado',
    'si la Agenda nunca facturó, la fracción es «sin datos» y C no suma; al escribirla en Supuestos (50 %) C = Q8,500 y queda marcada «editado»');
  const editado = calcularBase(d, META, { ...s, recurrentes: 10_000 });
  ok(editado.recurrentes.origen === 'editado' && cerca(editado.proyeccion, 35_000, 0.02), 'supuesto editable: recurrentes = Q10,000 → proyección Q35,000');

  console.log('\nB. Ritmo diario');
  const rm = calcularRitmo(d, b, 'mes'), rs = calcularRitmo(d, b, 'sostenible');
  ok(cerca(rm.pasoN, 5, 1e-9) && cerca(rm.pasoQ, 1_700, 1e-9) && cerca(rm.pasoLinea.poligrafo.n, 3, 1e-9) && cerca(rm.pasoLinea.socio.q, 800, 1e-9), 'paso actual (promedio móvil de 10 días hábiles) = 5 pruebas y Q1,700 por día');
  const reqMes = (META - 12_000 - 5_000 - 4_200) / 10 / fr;
  ok(cerca(rm.requeridoQ, reqMes, 1e-6) && cerca(rm.requeridoN, reqMes / 340, 1e-6) && rm.llega === false && rm.faltanPorDia === Math.ceil(reqMes / 340 - 5), `«Este mes» = (meta − facturado − listo − recurrentes) ÷ 10 días ÷ fracción = Q${Math.round(reqMes)} por día → ${(reqMes / 340).toFixed(1)} pruebas a Q340: no llega, faltan ${Math.ceil(reqMes / 340 - 5)} por día`);
  ok(cerca(rs.requeridoQ, (META - 4_200) / 21, 1e-6) && rs.llega === false, '«Sostenible» = (meta − recurrentes) ÷ 21 días hábiles del mes');
  ok(/^Con el paso actual \(5 pruebas por día, Q1\.7k por día\) terminás el mes en ~Q/.test(rm.veredicto) && /No llegás: te faltan \d+ pruebas por día\.$/.test(rm.veredicto), `veredicto por plantilla: «${rm.veredicto}»`);
  ok(cerca(rm.produccionEstimada, d.produccionMes.q + 1_700 * 10) && d.produccionMes.q === 11 * (800 + 900), 'producción estimada del mes = lo producido a la fecha (11 días) + paso actual × 10 días');
  ok(rm.causa === 'entradas' && cerca(rm.entradas.reciente, 5, 1e-9) && cerca(rm.entradas.previo, (40 * 6 + 22 * 3) / 40, 1e-9) && /baja de afluencia/.test(rm.causaTexto) && rm.terminadas.cambio! > 0, 'causa principal elegida con datos: baja de entradas (5 por día en las últimas 2 semanas contra 7.65 de las 8 anteriores) sin caída de terminadas');
  ok(rm.alertas.some(a => a.tipo === 'entradas') && !rm.alertas.some(a => a.tipo === 'terminadas'), 'alerta: entradas con el promedio móvil más de 10 % debajo de su promedio de 3 meses (terminadas no)');
  // cuello de botella: las terminadas bajan con entradas estables y los abiertos crecen
  const cuello = sembrar();
  cuello.pruebas = cuello.pruebas.filter(p => !(p.nit === '777' && p.ingreso! > '2026-08-03')).flatMap(p => (p.linea === 'poligrafo' && p.resultado && p.resultado >= '2026-11-03' && p.conPrecio ? [{ ...p, situacion: 'pendiente' as const, resultado: null }] : [p]));
  { const quedan = new Set(cuello.pruebas.map(p => p.expedienteId)); cuello.expedientes = cuello.expedientes.filter(e => quedan.has(e.id) || e.id === 'sin-pruebas'); }
  const dc = prepararDatos(cuello, MES), rc = calcularRitmo(dc, calcularBase(dc, META, s), 'mes');
  const g = d.menos.find(c => c.nit === '777');
  ok(rc.causa === 'cuello' && rc.abiertos!.crece && rc.alertas.some(a => a.tipo === 'saturacion') && rc.alertas.some(a => a.tipo === 'terminadas') && /cuello de botella/.test(rc.causaTexto), 'cuello de botella: terminadas que bajan con entradas estables; alerta de saturación (abiertos creciendo 2 semanas seguidas)');
  const record = sembrar(); for (let i = 0; i < 9; i++) record.pruebas.push({ ...record.pruebas.find(p => p.linea === 'poligrafo' && p.conPrecio)!, id: `r${i}`, expedienteId: `re${i}`, ingreso: '2026-11-12', resultado: '2026-11-12' });
  const dr = prepararDatos(record, MES);
  ok(dr.lineas.poligrafo.maxDia === 12 && dr.lineas.poligrafo.maxDiaFecha === '2026-11-12' && calcularRitmo(dr, calcularBase(dr, META, s), 'mes').alertas.some(a => a.tipo === 'capacidad' && /máximo histórico diario/.test(a.texto)), 'alerta de capacidad al tope: un día de los últimos 10 marcó el máximo histórico diario (12 polígrafos el 12-nov)');
  const vacio = prepararDatos({ ...crudo, pruebas: [], expedientes: [], cola: [], detalles: [], tarifas: [] }, MES), rv = calcularRitmo(vacio, calcularBase(vacio, META, s), 'mes');
  ok(rv.pasoN === null && rv.pasoQ === null && rv.llega === null && /^Sin datos/.test(rv.veredicto) && rv.alertas.length === 0 && vacio.mesesRitmo.every(m => m.entradasDia === null) && calcularBase(vacio, META, s).produccion === null,
    'una empresa sin datos de la Agenda (HIT): el ritmo dice «Sin datos», no «0 pruebas por día»; entradas por mes «sin datos»; C no suma');
  ok(so.rezago === 7 && po.rezago === 0 && ot.rezago === null, 'rezago medido (mediana de ingreso a resultado): socio 7 días, polígrafo 0, otros sin datos');
  ok(!!g && g.ultimas4 === 36 && cerca(g.promedioPrevio, 220 / 3, 1e-9) && cerca(g.perdidas, 220 / 3 - 36, 1e-9) && g.qPerdida === null && d.mesesRitmo.length === 3 && d.mesesRitmo[0].terminadasDia.poligrafo === null && cerca(d.mesesRitmo[2].terminadasDia.poligrafo, 3, 1e-9), '«Quién trae menos»: el cliente que dejó de mandar expedientes aparece (sin precio promedio → Q «sin datos»); polígrafo en agosto «sin datos», en octubre 3 por día');
  ok(cerca(d.mesesRitmo[1].entradasDia, (21 * 2 + 21 * 4 + 2) / 21, 1e-9), 'entradas de septiembre: todos los expedientes no eliminados (también el excluido y el que no tiene pruebas) ÷ 21 días hábiles');

  console.log('\nB. Palancas');
  const todo = armarEscenario('propio', d, b, s, { facturar_listo: 1, tarifas: 1, recuperar: 1, precio: 0.1, volumen: { poligrafo: 5, socio: 30, otros: 4 }, cliente_nuevo: { n: 2, tamano: 'mediano', arranque: 'este_mes' } });
  const pal = (id: string) => todo.palancas.find(p => p.id === id)!;
  ok(pal('facturar_listo').monto === 5_000 && pal('facturar_listo').tipo === 'timing' && pal('facturar_listo').confianza === 'alta' && pal('facturar_listo').ponderado === 4_500, 'Facturar lo ya producido = cola + detalles vivos = Q5,000 · TIMING («una vez») · confianza alta → ponderado Q4,500');
  ok(d.sinTarifa.pruebas === 3 && d.sinTarifa.monto === 600 && d.sinTarifa.sinReferencia === 1 && pal('tarifas').monto === 600 && pal('tarifas').tipo === 'recurrente' && pal('tarifas').avisos.some(a => /sin precio de referencia/.test(a)), 'Cargar tarifas faltantes = 2 pruebas × Q300 (precio promedio de su servicio y categoría) = Q600; la tercera no tiene referencia → sin datos, no suma');
  const c = d.enCaida.clientes;
  ok(c.length === 2 && c[0].clave === '444' && cerca(c[0].prom12, 1_666.67) && c[0].prom3 === 0 && c[1].clave === '333' && c[1].prom12 === 800 && cerca(d.enCaida.potencial, 2_466.67) && cerca(pal('recuperar').monto, 2_466.67) && c[1].ultimaFactura === '2026-07-15',
    'Recuperar clientes en caída: promedio de 3 meses < 60 % del de 12 → Cliente D (Q1,667 → Q0) y Cliente C (Q800 → Q0); potencial = la diferencia = Q2,467; A, E y F no están en caída');
  const t1 = d.tarifas.candidatas.find(t => t.id === 'T1')!, t2 = d.tarifas.candidatas.find(t => t.id === 'T2')!;
  ok(d.tarifas.candidatas.length === 2 && t1.estancada && !t1.bajoMediana && t1.mediana === null && cerca(t1.volumenMes, 42, 1e-9) && t1.baseMes === 16_800 && !t2.estancada && t2.bajoMediana && t2.mediana === 350 && cerca(t2.volumenMes, 63, 1e-9) && t2.baseMes === 18_900,
    'Subir precio: T1 estancada (42 pruebas al mes × Q400) y T2 debajo de la mediana de su servicio (Q300 < Q350; 63 × Q300); T6 estancada pero sin volumen no entra');
  ok(pal('precio').monto === 3_570 && pal('precio').potencial === 3_570 && pal('precio').avisos.some(a => /puede reducir volumen/.test(a)) && pal('precio').avisos.some(a => /no cambia tarifas/.test(a)), 'Subir precio 10 % a volumen constante = Q35,700 × 10 % = Q3,570, con la advertencia «puede reducir volumen»');
  const v = pal('volumen').volumen!, vs = v.find(x => x.linea === 'socio')!, vp = v.find(x => x.linea === 'poligrafo')!, vo = v.find(x => x.linea === 'otros')!;
  ok(so.capacidadMes === 69 && so.capacidadMesDe === '2026-07' && cerca(vs.baseMes, 42, 1e-9) && vs.holgura === 27 && vs.cuenta === 27 && vs.exceso === 3 && vs.monto === 10_800, 'Subir volumen · socio: capacidad = máximo mensual histórico (69 en julio), hoy 42 al mes → holgura 27; se piden 30, cuentan 27 (Q10,800) y 3 «requieren más capacidad»');
  ok(po.capacidadMes === 63 && vp.holgura === 0 && vp.cuenta === 0 && vp.exceso === 5 && vp.monto === 0 && vo.holgura === null && vo.cuenta === 0 && pal('volumen').monto === 10_800 && pal('volumen').avisos.filter(a => /requiere más capacidad/.test(a)).length === 3,
    'TOPE DE CAPACIDAD · polígrafo ya está en su máximo (63): las 5 extra no suman; otros sin datos de capacidad: tampoco suma');
  ok(armarEscenario('propio', d, b, { ...s, capacidad: { ...s.capacidad, poligrafo: 70 } }, { ...nivelesCero(), volumen: { poligrafo: 5, socio: 0, otros: 0 } }).palancas.find(p => p.id === 'volumen')!.monto === 1_500, 'capacidad editable en Supuestos: con 70 polígrafos al mes, las 5 extra sí suman (Q1,500)');
  ok(d.clienteNuevo.activos === 2 && d.clienteNuevo.mediano === null && pal('cliente_nuevo').monto === 0 && pal('cliente_nuevo').potencial === null && pal('cliente_nuevo').avisos.some(a => /Supuesto/.test(a)), 'Cliente nuevo: solo 2 clientes con factura en 3 o más de los últimos 12 meses (C y F) → no hay tamaño típico: «sin datos», no suma; va marcado como supuesto');
  // tamaño por defecto: p25 / mediana / p75 de la facturación mensual de los clientes con ≥ 3 meses facturados en los últimos 12
  const estables = sembrar();
  const fx = (clave: string, mes: string, q: number): FacturaCruda => ({ id: `X-${clave}-${mes}`, clave, clienteId: null, cliente: `Estable ${clave}`, fecha: `${mes}-05`, subtotal: q, centroId: 'TT', deAgenda: false });
  for (const [clave, q] of [['e1', 1_200], ['e2', 2_400], ['e3', 4_800]] as const) for (const m of ['2026-02', '2026-03', '2026-04']) estables.facturas.push(fx(clave, m, q));
  estables.facturas.push(fx('grande-una-vez', '2026-10', 900_000), fx('dos-meses', '2026-05', 60_000), fx('dos-meses', '2026-06', 60_000));
  const de = prepararDatos(estables, MES).clienteNuevo;
  // grupo: C (9,600 ÷ 12 = 800), F (101,200 ÷ 12 = 8,433.33), e1 (300), e2 (600), e3 (1,200) → ordenado 300, 600, 800, 1,200, 8,433.33
  ok(de.activos === 5 && de.chico === 600 && de.mediano === 800 && de.grande === 1_200, 'Cliente nuevo: el tamaño sale de los 5 clientes con ≥ 3 meses facturados en los últimos 12 (chico = p25 Q600, mediano = mediana Q800, grande = p75 Q1,200); el de una sola factura de Q900,000 y el de 2 meses no entran');
  const conTam = { ...s, clienteNuevo: { chico: 500, mediano: 2_100, grande: 6_000 } };
  ok(armarEscenario('propio', d, b, conTam, { ...nivelesCero(), cliente_nuevo: { n: 2, tamano: 'mediano', arranque: 'este_mes' } }).total === 2_000 && armarEscenario('propio', d, b, conTam, { ...nivelesCero(), cliente_nuevo: { n: 2, tamano: 'mediano', arranque: 'proximo_mes' } }).total === 0,
    'Cliente nuevo: 2 medianos de Q2,100 al mes desde hoy = prorrateo por 10 de 21 días hábiles = Q2,000; si arrancan el mes siguiente no suman a este mes');
  ok(todo.timing === 5_000 && cerca(todo.recurrente, 600 + 2_466.67 + 3_570 + 10_800) && cerca(todo.total, todo.timing + todo.recurrente) && cerca(todo.proyectado, b.piso + todo.total) && cerca(todo.restante, META - todo.proyectado),
    'TIMING SEPARADO DE RECURRENTE: el total del escenario muestra Q5,000 de timing y Q17,437 recurrentes por separado; proyectado = piso + palancas (lo listo no se cuenta dos veces)');
  ok(cerca(todo.ponderado, 5_000 * 0.9 + 600 * 0.9 + 2_466.67 * 0.6 + 3_570 * 0.6 + 10_800 * 0.3, 0.02) && cerca(armarEscenario('propio', d, b, { ...s, confianza: { ...s.confianza, volumen: 'alta' } }, todo.niveles).ponderado - todo.ponderado, 10_800 * 0.6, 0.02),
    'total nominal y ponderado por confianza (alta 90 %, media 60 %, baja 30 %); la confianza de cada palanca es editable');
  ok(cerca(armarEscenario('propio', d, b, s, { ...nivelesCero(), facturar_listo: 1 }).proyectado, b.proyeccion, 0.011), 'con solo «Facturar lo ya producido» al 100 %, el escenario da exactamente la proyección de la base');

  console.log('\nB. Escenarios armados y plan');
  const [rapido, precio, crecimiento] = escenariosArmados(d, b, s);
  ok(rapido.id === 'rapido' && rapido.timing === 5_000 && cerca(rapido.recurrente, 600 + 2_466.67 / 2, 0.02) && rapido.niveles.recuperar === 0.5 && rapido.restante > 0, '«Rápido»: facturar todo lo listo + cargar las tarifas + recuperar el 50 % de los clientes en caída');
  ok(precio.niveles.precio === 0.1 && cerca(precio.total - rapido.total, 3_570, 0.02) && precio.restante > 0 && escenariosArmados(d, b, { ...s, topePrecio: 0.2 })[1].niveles.precio === 0.2, '«Precio»: lo del rápido + aumento hasta cubrir la brecha, con el tope configurable (10 % → Q3,570; con tope 20 % sube a 20 %)');
  const metaBaja = calcularBase(d, 32_000, s), [rb, pb] = escenariosArmados(d, metaBaja, s);
  ok(rb.restante > 0 && pb.niveles.precio > 0 && pb.niveles.precio < 0.1 && pb.restante <= 0 && pb.restante > -180 && cerca(pb.niveles.precio * 200, Math.round(pb.niveles.precio * 200), 1e-9), `«Precio» se recalcula contra la brecha: con meta Q32,000 alcanza con +${(pb.niveles.precio * 100).toFixed(1)} % (el mínimo, en pasos de 0.5 %)`);
  ok(crecimiento.niveles.volumen.socio === 27 && crecimiento.niveles.volumen.poligrafo === 0 && cerca(crecimiento.total - rapido.total, 10_800, 0.02) && crecimiento.niveles.cliente_nuevo.n >= 1, '«Crecimiento»: lo del rápido + volumen hasta la capacidad (27 socios) + N clientes nuevos');
  ok(/^Para llegar a Q40k te faltan Q15\.8k: Q5k salen de facturar lo listo \(una vez\), Q600 de cargar 3 tarifas y Q1\.2k de recuperar a Cliente D y Cliente C\. Lo recurrente cubre Q1\.8k; el resto depende de adelantar facturación\. Aún faltan Q9k\./.test(rapido.resumen), `resumen por plantilla, sin IA: «${rapido.resumen}»`);
  const plan = planDesdeEscenario(d, b, rapido);
  ok(plan.acciones.length === 3 && plan.acciones.map(a => a.palanca).join() === 'facturar_listo,tarifas,recuperar' && plan.acciones[0].tipo === 'timing' && plan.acciones[0].clientes.join() === '222,111' && plan.acciones[2].clientes.join() === '444,333' && plan.metaSinIva === META,
    'guardar como Plan del mes: cada palanca elegida pasa a ser una acción, con la lista de clientes que mide su avance');
  ok(/responsable/.test(validarPlan(plan) ?? '') && validarPlan({ ...plan, acciones: plan.acciones.map(a => ({ ...a, responsable: 'Ana', fechaLimite: '2026-11-25' })) }) === null && /fecha/.test(validarPlan({ ...plan, acciones: plan.acciones.map(a => ({ ...a, responsable: 'Ana' })) }) ?? ''), 'cada acción exige responsable y fecha');
  const av = avancePlan({ ...plan, acciones: [...plan.acciones, { palanca: 'volumen', nombre: 'Subir volumen', tipo: 'recurrente', montoObjetivo: 1_000, confianza: 'baja', responsable: 'Ana', fechaLimite: '2026-11-25', clientes: [], detalle: '' }] }, d.facturadoPorClave);
  ok(av[0].facturado === 7_000 && cerca(av[0].pct, 1.4, 1e-9) && av[1].facturado === 7_000 && av[2].facturado === 0 && av[3].facturado === null && av[3].pct === null, 'avance real del plan: lo facturado en el mes a los clientes de la lista de cada acción (Q7,000 de Cliente B); una acción sin lista de clientes queda «sin datos»');

  /* ───────────── C. Base ───────────── */
  if (MODO) {
    let db: Db;
    if (MODO === 'local') db = await dbLocal();
    else {
      for (const line of rd('.env.hit.vercel').split('\n')) { const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue; const [k, ...r] = t.split('='); process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, ''); }
      db = await dbHit();
    }
    console.log(`\nC. Base · ${db.nombre}`);
    const MES_DB = '2099-11-01', actor = 'validador@meta.example';
    const intenta = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return ''; } catch (e) { return e instanceof Error ? e.message : String(e); } };
    const limpiar = async () => { await db.sql("delete from meta_plan where mes >= '2099-01-01'"); await db.sql("delete from meta_mensual where mes >= '2099-01-01'"); };
    const falta = await intenta(() => db.sql('select 1 from meta_mensual limit 1'));
    if (falta) ok(false, `la 038 no está aplicada en ${MODO.toUpperCase()} (${falta.slice(0, 90)}): la aplica el CFO, primero en HIT; después volver a correr «validate-meta.ts ${MODO}»`);
    else try {
      await limpiar();
      const upsert = (monto: number) => db.sql('insert into meta_mensual (mes, monto_sin_iva, notas, creado_por) values ($1, $2, $3, $4) on conflict (mes) do update set monto_sin_iva = excluded.monto_sin_iva, notas = excluded.notas, creado_por = excluded.creado_por, updated_at = now()', [MES_DB, monto, 'validador', actor]);
      await upsert(350_000); await upsert(360_000);
      const metas = await db.sql<{ monto_sin_iva: string }>('select monto_sin_iva from meta_mensual where mes = $1', [MES_DB]);
      ok(metas.length === 1 && Number(metas[0].monto_sin_iva) === 360_000, 'meta_mensual: un registro por mes (guardar dos veces el mismo mes deja una fila con el último monto)');
      ok(/meta_mensual_mes_dia_1|check/.test(await intenta(() => db.sql("insert into meta_mensual (mes, monto_sin_iva) values ('2099-10-15', 1000)"))) && /monto_positivo|check/.test(await intenta(() => db.sql("insert into meta_mensual (mes, monto_sin_iva) values ('2099-09-01', 0)"))), 'meta_mensual rechaza un mes que no es día 1 y una meta de Q0');
      const listo = { ...plan, acciones: plan.acciones.map(a => ({ ...a, responsable: 'Ana', fechaLimite: '2099-11-20' })) };
      const guardar = (p: PlanMes) => db.sql<{ id: string }>('select meta_plan_guardar($1, $2::date, $3::jsonb, $4::jsonb) as id', [actor, MES_DB.slice(0, 8) + '17', JSON.stringify({ escenario: p.escenario, nombre: p.nombre, meta_sin_iva: p.metaSinIva, resumen: p.resumen, niveles: p.niveles }),
        JSON.stringify(p.acciones.map(a => ({ palanca: a.palanca, nombre: a.nombre, tipo: a.tipo, monto_objetivo: a.montoObjetivo, confianza: a.confianza, responsable: a.responsable, fecha_limite: a.fechaLimite, clientes: a.clientes, detalle: a.detalle })))]);
      const id1 = (await guardar(listo))[0].id;
      const acc1 = await db.sql<{ palanca: string; tipo: string; clientes: string[]; responsable: string; monto_objetivo: string }>('select palanca, tipo, clientes, responsable, monto_objetivo from meta_plan_accion where plan_id = $1 order by orden', [id1]);
      const p1 = await db.sql<{ mes: string | Date; creado_por: string; niveles: { recuperar: number } }>('select mes, creado_por, niveles from meta_plan where id = $1', [id1]);
      ok(acc1.length === 3 && acc1[0].palanca === 'facturar_listo' && acc1[0].tipo === 'timing' && acc1[0].clientes.join() === '222,111' && Number(acc1[0].monto_objetivo) === 5_000 && acc1[2].clientes.join() === '444,333' && p1[0].creado_por === actor && p1[0].niveles.recuperar === 0.5 && String(p1[0].mes instanceof Date ? p1[0].mes.toISOString() : p1[0].mes).slice(0, 10) === MES_DB,
        'meta_plan_guardar: guarda el plan (mes al día 1, niveles, quién) y una acción por palanca con su tipo, responsable, objetivo y clientes');
      const id2 = (await guardar({ ...listo, nombre: 'Plan B', acciones: listo.acciones.slice(0, 1) }))[0].id;
      const planes = await db.sql<{ nombre: string }>('select nombre from meta_plan where mes = $1', [MES_DB]);
      ok(id2 === id1 && planes.length === 1 && planes[0].nombre === 'Plan B' && (await db.sql('select 1 from meta_plan_accion where plan_id = $1', [id1])).length === 1, 'un plan por mes: guardar de nuevo reemplaza el plan y sus acciones (no las acumula)');
      ok(/PLAN_SIN_ACCIONES/.test(await intenta(() => guardar({ ...listo, acciones: [] }))) && (await intenta(() => guardar({ ...listo, acciones: [{ ...listo.acciones[0], responsable: ' ' }] }))).length > 0 && (await db.sql('select 1 from meta_plan_accion where plan_id = $1', [id1])).length === 1,
        'la RPC rechaza un plan sin acciones o una acción sin responsable, y al fallar no deja el plan a medias (transaccional)');
      const guardadas = await db.sql<{ palanca: string; nombre: string; tipo: string; monto_objetivo: string; confianza: string; responsable: string; fecha_limite: string; clientes: string[]; detalle: string }>('select * from meta_plan_accion where plan_id = $1 order by orden', [id1]);
      const avDb = avancePlan({ ...listo, acciones: guardadas.map(a => ({ palanca: a.palanca as 'facturar_listo', nombre: a.nombre, tipo: a.tipo as 'timing', montoObjetivo: Number(a.monto_objetivo), confianza: a.confianza as 'alta', responsable: a.responsable, fechaLimite: String(a.fecha_limite).slice(0, 10), clientes: a.clientes, detalle: a.detalle })) }, d.facturadoPorClave);
      ok(avDb.length === 1 && avDb[0].facturado === 7_000 && cerca(avDb[0].pct, 1.4, 1e-9), 'UN PLAN GUARDADO MUESTRA SU AVANCE: leído de la base, «Facturar lo ya producido» lleva Q7,000 de Q5,000 (140 %)');
      if (MODO === 'local') {
        const rls = await db.sql<{ relname: string; relrowsecurity: boolean }>("select relname, relrowsecurity from pg_class where relname in ('meta_mensual', 'meta_plan', 'meta_plan_accion')");
        const anon = await db.sql<{ t: boolean; f: boolean }>("select has_table_privilege('anon', 'meta_mensual', 'select') or has_table_privilege('authenticated', 'meta_plan', 'select') or has_table_privilege('anon', 'meta_plan_accion', 'insert') as t, has_function_privilege('anon', 'meta_plan_guardar(text, date, jsonb, jsonb)', 'execute') or has_function_privilege('authenticated', 'meta_plan_guardar(text, date, jsonb, jsonb)', 'execute') as f");
        const srv = await db.sql<{ t: boolean }>("select has_table_privilege('service_role', 'meta_mensual', 'insert') and has_function_privilege('service_role', 'meta_plan_guardar(text, date, jsonb, jsonb)', 'execute') as t");
        ok(rls.length === 3 && rls.every(x => x.relrowsecurity) && !anon[0].t && !anon[0].f && srv[0].t, 'RLS activo en las tres tablas; anon y authenticated sin acceso a las tablas ni a la RPC; service_role sí');
        const ayuda = await db.sql<{ n: number; categoria: string }>("select count(*)::int as n, min(categoria) as categoria from ayuda where slug = 'meta-del-mes'");
        ok(ayuda[0].n === 1 && ayuda[0].categoria === 'Reportes', 'ayuda: el artículo «Meta del mes» queda una sola vez aunque la 038 se aplique dos veces');
      }
    } finally { await limpiar(); await db.cerrar?.(); }
  } else console.log('\nC. Base: omitida (correr con «local» o «hit»)');

  console.log(`\n== ${pass} 🟢 / ${fail} 🔴 ==\n`);
  process.exit(fail ? 1 : 0);
})();

/** HIT por PostgREST: SQL crudo no hay, así que las pocas consultas de la parte C se traducen a llamadas equivalentes. */
async function dbHit(): Promise<Db> {
  const { supabase } = await import('../src/lib/supabase/client');
  const sb = supabase()!;
  const fallo = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  return {
    nombre: 'HIT (meses del año 2099, se limpian al terminar)',
    sql: async <T = Row>(q: string, p: unknown[] = []): Promise<T[]> => {
      const t = q.replace(/\s+/g, ' ').trim();
      if (t === 'select 1 from meta_mensual limit 1') { const { error } = await sb.from('meta_mensual').select('mes').limit(1); fallo(error); return []; }
      if (t.startsWith('delete from meta_plan where')) { const { error } = await sb.from('meta_plan').delete().gte('mes', '2099-01-01'); fallo(error); return []; }
      if (t.startsWith('delete from meta_mensual where')) { const { error } = await sb.from('meta_mensual').delete().gte('mes', '2099-01-01'); fallo(error); return []; }
      if (t.startsWith('insert into meta_mensual (mes, monto_sin_iva, notas, creado_por)')) { const { error } = await sb.from('meta_mensual').upsert({ mes: p[0], monto_sin_iva: p[1], notas: p[2], creado_por: p[3], updated_at: new Date().toISOString() }, { onConflict: 'mes' }); fallo(error); return []; }
      if (t.startsWith("insert into meta_mensual (mes, monto_sin_iva) values ('2099-10-15'")) { const { error } = await sb.from('meta_mensual').insert({ mes: '2099-10-15', monto_sin_iva: 1000 }); fallo(error); return []; }
      if (t.startsWith("insert into meta_mensual (mes, monto_sin_iva) values ('2099-09-01'")) { const { error } = await sb.from('meta_mensual').insert({ mes: '2099-09-01', monto_sin_iva: 0 }); fallo(error); return []; }
      if (t.startsWith('select monto_sin_iva from meta_mensual')) { const { data, error } = await sb.from('meta_mensual').select('monto_sin_iva').eq('mes', p[0]); fallo(error); return (data ?? []) as T[]; }
      if (t.startsWith('select meta_plan_guardar')) { const { data, error } = await sb.rpc('meta_plan_guardar', { p_actor: p[0], p_mes: p[1], p_plan: JSON.parse(String(p[2])), p_acciones: JSON.parse(String(p[3])) }); fallo(error); return [{ id: data }] as T[]; }
      if (t.startsWith('select palanca, tipo, clientes') || t.startsWith('select * from meta_plan_accion') || t.startsWith('select 1 from meta_plan_accion')) { const { data, error } = await sb.from('meta_plan_accion').select('*').eq('plan_id', p[0]).order('orden'); fallo(error); return (data ?? []) as T[]; }
      if (t.startsWith('select mes, creado_por, niveles from meta_plan')) { const { data, error } = await sb.from('meta_plan').select('mes, creado_por, niveles').eq('id', p[0]); fallo(error); return (data ?? []) as T[]; }
      if (t.startsWith('select nombre from meta_plan')) { const { data, error } = await sb.from('meta_plan').select('nombre').eq('mes', p[0]); fallo(error); return (data ?? []) as T[]; }
      throw new Error(`consulta sin traducir para HIT: ${t.slice(0, 60)}`);
    },
  };
}
