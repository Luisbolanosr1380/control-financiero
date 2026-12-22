/**
 * «ATRASADOS POR MES» EN POR FACTURAR · AGENDA — validador (sin migración: usa la llave `antiguedad` de la 046).
 *
 *  A. Estático: el PR no trae migración; la vista es de solo lectura con el permiso de Por facturar ('ver'); botón de
 *     entrada, selector de mes de corte, impresión con «Corte: <fecha>», el mes elegido y la nota al pie; enlace a
 *     «Sin mapear» filtrada por la empresa.
 *  B. Puro: corte por defecto (el mes anterior), Prioridad 1 / Prioridad 2 y su orden, totales por mes, sin mapear.
 *  C. Base (datos sembrados, prefijo APM-, en cuatro meses: el actual y los tres anteriores): tres clientes y una
 *     empresa sin mapear; la asignación a Prioridad 1 y 2 CAMBIA al mover el corte.
 *  D. Solo HIT: lo mismo por la capa de datos de la app (vistaAtrasados: clientes, DET-xxxx del detalle, sin mapear).
 *
 * Uso: npx tsx scripts/validate-atrasados-por-mes.ts hit [--solo-limpiar | --sin-hit]
 *      npx tsx scripts/validate-atrasados-por-mes.ts local   (Postgres EN MEMORIA; PGLITE_DIR con @electric-sql/pglite)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cargarEnvHit } from './_solo-hit';
import type { ExpedienteAgenda } from '../src/lib/facturacion-agenda/tipos';
import type { Tarifa } from '../src/lib/tarifario/lookup';
import type { DiaAntiguedad } from '../src/lib/facturacion-agenda/antiguedad';
import type { ClienteAtraso, PruebaSinMapear } from '../src/lib/facturacion-agenda/atrasados-por-mes';

const BASE = (process.argv[2] ?? '').toLowerCase();
if (BASE !== 'hit' && BASE !== 'local') { console.error(`⛔ validate-atrasados-por-mes.ts siembra datos: solo corre contra HIT (hit) o contra un Postgres en memoria (local), nunca contra Golden. Recibí «${BASE}». Uso: npx tsx scripts/validate-atrasados-por-mes.ts hit | local`); process.exit(2); }
const SOLO_LIMPIAR = process.argv.includes('--solo-limpiar'), SIN_HIT = process.argv.includes('--sin-hit');
if (BASE === 'hit') cargarEnvHit('validate-atrasados-por-mes.ts');   // solo HIT (scripts/_solo-hit.ts)
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const rd = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const PREFIJO = 'APM-', ACTOR = 'validador@apm.example';
/** Tres clientes de prueba y una empresa SIN mapear. */
const CL = { A: { nit: '99990051K', empresa: 'apm-emp-a', nombre: 'APM CLIENTE A' }, B: { nit: '99990052K', empresa: 'apm-emp-b', nombre: 'APM CLIENTE B' }, C: { nit: '99990053K', empresa: 'apm-emp-c', nombre: 'APM CLIENTE C' } } as const;
const SIN = { empresa: 'apm-emp-sin', nombre: 'APM EMPRESA SIN MAPEAR' };
const NITS: string[] = Object.values(CL).map(c => c.nit), EMPRESAS: string[] = [...Object.values(CL).map(c => c.empresa), SIN.empresa];

type Row = Record<string, unknown>;
/** Lo mínimo que usa la parte C: igual contra PostgREST (HIT) que contra SQL directo (Postgres en memoria). */
interface Db {
  rpc<T = unknown>(fn: string, args: Row): Promise<T>;
  insert(tabla: string, filas: Row[]): Promise<Row[]>;
  select(tabla: string, donde: Record<string, unknown>): Promise<Row[]>;
  selectLike(tabla: string, col: string, patron: string): Promise<Row[]>;
  update(tabla: string, cambio: Row, donde: Record<string, unknown>): Promise<void>;
  del(tabla: string, donde: Record<string, unknown>): Promise<void>;
  existe(tabla: string): Promise<string | null>;
}


async function dbHit(): Promise<Db> {
  const { supabase } = await import('../src/lib/supabase/client');
  const sb = supabase()!;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filtrar = (q: any, donde: Record<string, unknown>) => { for (const [k, v] of Object.entries(donde)) q = Array.isArray(v) ? q.in(k, v) : q.eq(k, v); return q; };
  return {
    rpc: async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; },
    insert: async (t, filas) => { const { data, error } = await sb.from(t).insert(filas).select('*'); if (error) throw new Error(`${t}: ${error.message}`); return (data ?? []) as Row[]; },
    select: async (t, donde) => { const { data, error } = await filtrar(sb.from(t).select('*'), donde); if (error) throw new Error(`${t}: ${error.message}`); return (data ?? []) as Row[]; },
    selectLike: async (t, col, patron) => { const { data, error } = await sb.from(t).select('*').like(col, patron); if (error) throw new Error(`${t}: ${error.message}`); return (data ?? []) as Row[]; },
    update: async (t, cambio, donde) => { const { error } = await filtrar(sb.from(t).update(cambio), donde); if (error) throw new Error(`${t}: ${error.message}`); },
    del: async (t, donde) => { const { error } = await filtrar(sb.from(t).delete(), donde); if (error) throw new Error(`${t}: ${error.message}`); },
    existe: async t => { const { error } = await sb.from(t).select('*').limit(1); return error ? error.message : null; },   // GET: un HEAD sobre una tabla que no existe falla en silencio
  };
}

/** Postgres en memoria (pglite) con los roles de Supabase y la cadena completa de migraciones (001 → la última). */
async function dbLocal(): Promise<Db> {
  let entrada: string;
  try { entrada = createRequire(path.join(process.env.PGLITE_DIR ?? process.cwd(), 'x.js')).resolve('@electric-sql/pglite'); }
  catch { console.error('Falta @electric-sql/pglite: `npm i --no-save @electric-sql/pglite` (o instalalo en otra carpeta y pasala en PGLITE_DIR).'); process.exit(2); }
  const { PGlite } = await import(pathToFileURL(entrada).href) as { PGlite: new () => { exec(sql: string): Promise<unknown>; query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> } };
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema if not exists storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);`);
  const dir = path.join(process.cwd(), 'supabase/migrations');
  for (const f of fs.readdirSync(dir).filter(x => /^\d{3}_.*\.sql$/.test(x) && !/ 2\.sql$/.test(x)).sort()) {
    try { await pg.exec(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { throw new Error(`migración ${f}: ${e instanceof Error ? e.message : String(e)}`); }
  }
  // sin PostgREST: los valores viajan como texto (JSON para objetos, literal de arreglo para listas simples) y Postgres los convierte al tipo del argumento / columna
  const lit = (v: unknown): unknown => v === null || v === undefined ? null : Array.isArray(v) ? (v.some(x => x && typeof x === 'object') ? JSON.stringify(v) : `{${v.map(x => `"${String(x).replace(/(["\\])/g, '\\$1')}"`).join(',')}}`) : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? v : String(v);
  const tipos = new Map<string, Map<string, string>>();
  const tiposDe = async (t: string) => { if (!tipos.has(t)) { const { rows } = await pg.query<{ column_name: string; udt: string }>(`select column_name, format_type(a.atttypid, a.atttypmod) as udt from information_schema.columns c join pg_attribute a on a.attrelid = ('public.' || c.table_name)::regclass and a.attname = c.column_name where c.table_schema = 'public' and c.table_name = $1`, [t]); tipos.set(t, new Map(rows.map(r => [r.column_name, r.udt]))); } return tipos.get(t)!; };
  const donde = async (t: string, d: Record<string, unknown>, desde = 1) => { const ty = await tiposDe(t); const ks = Object.keys(d); return { sql: ks.map((k, i) => Array.isArray(d[k]) ? `${k} = any($${i + desde}::${ty.get(k)}[])` : `${k} = $${i + desde}::${ty.get(k)}`).join(' and ') || 'true', vals: ks.map(k => lit(d[k])) }; };
  return {
    rpc: async (fn, args) => {
      const { rows: firmas } = await pg.query<{ nombres: string[]; tipos: string[] }>(`select p.proargnames as nombres, (select array_agg(format_type(t, null) order by o) from unnest(p.proargtypes) with ordinality as x(t, o)) as tipos from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [fn]);
      const ks = Object.keys(args);
      const firma = firmas.find(f => ks.every(k => (f.nombres ?? []).includes(k)) && (f.nombres ?? []).length >= ks.length && (firmas.length === 1 || (f.nombres ?? []).length === Math.min(...firmas.filter(g => ks.every(k => (g.nombres ?? []).includes(k))).map(g => (g.nombres ?? []).length))));
      if (!firma) throw new Error(`Could not find the function ${fn}(${ks.join(', ')})`);
      const { rows } = await pg.query<{ r: unknown }>(`select ${fn}(${ks.map((k, i) => `${k} => $${i + 1}::${firma.tipos[firma.nombres.indexOf(k)]}`).join(', ')}) as r`, ks.map(k => lit(args[k])));
      return rows[0]?.r as never;
    },
    insert: async (t, filas) => {
      const ty = await tiposDe(t); const out: Row[] = [];
      for (const f of filas) { const ks = Object.keys(f); const { rows } = await pg.query<Row>(`insert into ${t} (${ks.join(', ')}) values (${ks.map((k, i) => `$${i + 1}::${ty.get(k)}`).join(', ')}) returning *`, ks.map(k => lit(f[k]))); out.push(rows[0]); }
      return out;
    },
    select: async (t, d) => { const w = await donde(t, d); return (await pg.query<Row>(`select * from ${t} where ${w.sql}`, w.vals)).rows; },
    selectLike: async (t, col, patron) => (await pg.query<Row>(`select * from ${t} where ${col} like $1`, [patron])).rows,
    update: async (t, cambio, d) => { const ty = await tiposDe(t); const ks = Object.keys(cambio); const w = await donde(t, d, ks.length + 1); await pg.query(`update ${t} set ${ks.map((k, i) => `${k} = $${i + 1}::${ty.get(k)}`).join(', ')} where ${w.sql}`, [...ks.map(k => lit(cambio[k])), ...w.vals]); },
    del: async (t, d) => { const w = await donde(t, d); await pg.query(`delete from ${t} where ${w.sql}`, w.vals); },
    existe: async t => { try { await pg.query(`select 1 from ${t} limit 1`); return null; } catch (e) { return e instanceof Error ? e.message : String(e); } },
  };
}

(async () => {
  const P = await import('../src/lib/facturacion-agenda/atrasados-por-mes');
  const AN = await import('../src/lib/facturacion-agenda/antiguedad');
  const M = await import('../src/lib/facturacion-agenda/mapeo');
  const { diaGuatemala } = await import('../src/lib/facturacion-agenda/fecha-resultado');
  const { obtenerFechaHoyGuatemala } = await import('../src/lib/utils/fechas');
  const HOY = obtenerFechaHoyGuatemala();
  /** M[0] = mes actual, M[1] = el anterior (corte por defecto), M[2], M[3]. */
  const MES: string[] = [HOY.slice(0, 7)]; for (let i = 1; i <= 3; i++) MES.push(P.mesAnterior(MES[i - 1]));
  const et = AN.etiquetaMesCorta;
  /** Un día dentro del mes i: el 1 en el mes actual (nunca futuro), el 5 en los anteriores. */
  const diaDe = (i: number): string => `${MES[i]}-${i === 0 ? '01' : '05'}`;
  const menos2 = (dia: string): string => new Date(Date.parse(`${dia}T00:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10);

  /* ───────────── A. Estático ───────────── */
  console.log('\nA. Estático');
  const migs = fs.readdirSync(path.join(process.cwd(), 'supabase/migrations')).filter(f => /^\d{3}_.*\.sql$/.test(f) && !/ 2\.sql$/.test(f)).sort();
  ok(!migs.some(f => /atrasad/i.test(f)), `sin migración propia: ninguna migración nueva para los atrasados por mes (última: ${migs[migs.length - 1]})`);
  const pag = rd('src/app/(app)/por-facturar/atrasados/page.tsx'), imp = rd('src/app/imprimir/atrasados/page.tsx'), tablas = rd('src/components/por-facturar/atrasados-tablas.tsx'), capa = rd('src/lib/db/atrasados-por-mes.ts'), puro = rd('src/lib/facturacion-agenda/atrasados-por-mes.ts'), lista = rd('src/components/por-facturar/por-facturar-client.tsx'), pagPf = rd('src/app/(app)/por-facturar/page.tsx'), sinMap = rd('src/components/por-facturar/sin-mapear-lista.tsx');
  ok(/await exigirPagina\('ver'\)/.test(pag) && /await exigirPagina\('ver'\)/.test(imp), "permiso: el mismo que ve Por facturar ('ver'), en la pantalla y en la versión para imprimir");
  ok(![pag, imp, tablas, capa, puro].some(x => /'use server'|\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\(/.test(x)), 'solo lectura: la vista no escribe ni llama RPC propias (lee la vista de Por facturar, los detalles y las pruebas sin mapear)');
  ok(/data-accion="atrasados-por-mes"/.test(lista) && /href="\/por-facturar\/atrasados"/.test(lista), 'Por facturar: botón «Atrasados por mes»');
  ok(/<AtrasadosCorte corte=\{corte\}/.test(pag) && /corteValido\(sp\.corte, v\.hoy\)/.test(pag) && /export const cortePorDefecto = \(hoy: string\): string => mesAnterior\(hoy\.slice\(0, 7\)\);/.test(puro), 'selector de mes de corte (`?corte=YYYY-MM`); por defecto, el mes anterior al actual');
  ok(/<th>Cliente<\/th><th>Más vieja<\/th><th className="num">Anteriores<\/th>/.test(tablas) && /<th className="num">Sin tarifa<\/th><th>En detalle<\/th>/.test(tablas) && /href=\{`\/por-facturar\/\$\{encodeURIComponent\(f\.clave\)\}`\}/.test(tablas) && /d\.correlativo/.test(tablas), 'columnas: cliente (enlace a su detalle), más vieja, anteriores, mes de corte, mes en curso, sin tarifa y en detalle (DET-xxxx)');
  ok(/<th>Empresa de la Agenda<\/th><th>Más vieja<\/th><th>Pruebas por mes<\/th><th className="num">Pruebas<\/th><th>Servicio<\/th>/.test(tablas) && /href=\{enlaceSinMapear\(e\)\}/.test(tablas) && /\/por-facturar\?pestana=sin_mapear&q=/.test(puro), 'sin mapear: bloque aparte, sin monto, con enlace a la lista «Sin mapear» filtrada por la empresa');
  ok(/sp\.pestana === 'sin_mapear'/.test(pagPf) && /qSinMapear=/.test(pagPf) && /<SinMapearLista qInicial=\{qSinMapear\}/.test(lista) && /useState\(qInicial\)/.test(sinMap), 'Por facturar abre en «Sin mapear» con la búsqueda puesta cuando llega `?pestana=sin_mapear&q=…`');
  ok(/data-accion="imprimir-atrasados"/.test(pag) && /href=\{`\/imprimir\/atrasados\?corte=\$\{corte\}`\}/.test(pag) && /Corte: <strong>\{v\.hoy\}<\/strong> · Mes de corte: <strong>\{etiquetaMesCorta\(corte\)\}<\/strong>/.test(imp) && /<AtrasadosTablas datos=\{datos\} sinMapear=\{v\.sinMapear\} imprimir \/>/.test(imp) && /<ImprimirBoton \/>/.test(imp), 'imprimir: versión limpia con «Corte: <fecha>», el mes elegido, los totales y las mismas tres tablas');
  ok(P.NOTA_ATRASADOS === 'No incluye lo que sigue en proceso en la Agenda ni lo cubierto por paquetes prepagados' && /\{NOTA_ATRASADOS\}/.test(tablas), `nota al pie: «${P.NOTA_ATRASADOS}»`);

  /* ───────────── B. Puro ───────────── */
  console.log('\nB. Puro');
  ok(P.cortePorDefecto('2026-12-18') === '2026-11' && P.cortePorDefecto('2027-01-03') === '2026-12' && P.corteValido('2026-10', '2026-12-18') === '2026-10' && P.corteValido('2027-05', '2026-12-18') === '2026-11' && P.corteValido('x', '2026-12-18') === '2026-11' && P.corteValido('2026-12', '2026-12-18') === '2026-12',
    'corte por defecto: el 18-dic-2026 es noviembre; en enero es diciembre del año anterior; un mes futuro o inválido cae al de por defecto');
  const d = (dia: string, pruebas = 1, monto = 300, sinTarifa = 0): DiaAntiguedad => ({ dia, pruebas, monto, sinTarifa });
  const c = (nombre: string, antiguedad: DiaAntiguedad[], detalles: { id: string; correlativo: string }[] = []): ClienteAtraso => ({ clave: `n-${nombre}`, nombre, nit: nombre, antiguedad, detalles });
  const base = [c('uno', [d('2026-09-10'), d('2026-10-20', 2, 600, 1), d('2026-11-03'), d('2026-12-02')]), c('dos', [d('2026-11-15', 2, 600)]), c('tres', [d('2026-10-05', 1, 1500)], [{ id: 'x', correlativo: 'DET-0007' }]), c('cuatro', [d('2026-12-10')])];
  const nov = P.atrasadosPorMes(base, '2026-11', '2026-12-18');
  ok(nov.prioridad1.map(f => f.nombre).join() === 'tres,uno' && nov.prioridad2.map(f => f.nombre).join() === 'dos' && nov.soloDespues === 1, `corte nov-2026: Prioridad 1 = con pruebas de octubre o antes, de mayor a menor monto (${nov.prioridad1.map(f => f.nombre).join(', ')}); Prioridad 2 = solo de noviembre (${nov.prioridad2.map(f => f.nombre).join(', ')}); 1 cliente solo de diciembre no se lista`);
  const uno = nov.prioridad1.find(f => f.nombre === 'uno')!;
  ok(P.textoPruebasMonto(uno.anteriores) === '4 · Q900' && P.textoPruebasMonto(uno.corte) === '1 · Q300' && P.textoPruebasMonto(uno.despues) === '1 · Q300' && uno.sinTarifa === 1 && uno.masVieja === '2026-09-10' && uno.diasMasVieja === 99, `fila: anteriores «${P.textoPruebasMonto(uno.anteriores)}», corte «${P.textoPruebasMonto(uno.corte)}», en curso «${P.textoPruebasMonto(uno.despues)}», 1 sin tarifa (cuenta en cantidad, no en monto), más vieja hace ${uno.diasMasVieja} días`);
  ok(nov.prioridad1[0].detalles.map(x => x.correlativo).join() === 'DET-0007' && uno.detalles.length === 0, 'columna «en detalle»: el DET-xxxx del cliente que tiene pruebas reservadas');
  ok(nov.meses.map(m => `${m.mes}:${AN.totalCelda(m)}:${m.monto}:${m.posicion}`).join(' ') === '2026-09:1:300:anterior 2026-10:4:2100:anterior 2026-11:3:900:corte 2026-12:2:600:despues', `totales por mes: ${nov.meses.map(m => `${m.etiqueta} ${P.textoPruebasMonto(m)}`).join(' | ')}`);
  const oct = P.atrasadosPorMes(base, '2026-10', '2026-12-18'), dic = P.atrasadosPorMes(base, '2026-12', '2026-12-18');
  ok(oct.prioridad1.map(f => f.nombre).join() === 'uno' && oct.prioridad2.map(f => f.nombre).join() === 'tres' && oct.soloDespues === 2 && dic.prioridad1.map(f => f.nombre).join() === 'tres,uno,dos' && dic.prioridad2.map(f => f.nombre).join() === 'cuatro',
    `al mover el corte cambia la asignación: oct → P1 ${oct.prioridad1.map(f => f.nombre).join(', ')} · P2 ${oct.prioridad2.map(f => f.nombre).join(', ')}; dic → P1 ${dic.prioridad1.map(f => f.nombre).join(', ')} · P2 ${dic.prioridad2.map(f => f.nombre).join(', ')}`);
  ok(P.tituloDespues('2026-11', '2026-12') === 'dic-2026' && P.tituloDespues('2026-10', '2026-12') === 'después de oct-2026', 'tercera columna: el mes en curso con el corte por defecto; «después de <corte>» si el corte es más viejo');
  const sm = P.agruparSinMapear([{ empresaIdExterno: 'e2', empresaNombreExterno: 'DOS', servicio: 'POLIGRAFO', dia: '2026-11-02' }, { empresaIdExterno: 'e1', empresaNombreExterno: 'UNO', servicio: 'SOCIOECONOMICO', dia: '2026-09-30' }, { empresaIdExterno: 'e1', empresaNombreExterno: 'UNO', servicio: 'POLIGRAFO', dia: '2026-12-01' }, { empresaIdExterno: 'e1', empresaNombreExterno: 'UNO', servicio: 'POLIGRAFO', dia: '2026-12-03' }]);
  const tsm = P.totalSinMapear(sm, '2026-11');
  ok(sm.map(e => e.empresaIdExterno).join() === 'e1,e2' && sm[0].pruebas === 3 && sm[0].masVieja === '2026-09-30' && P.textoPorMes(sm[0].porMes) === 'sep-2026 1 · dic-2026 2' && sm[0].servicios.join() === 'POLIGRAFO,SOCIOECONOMICO' && tsm.total === 4 && tsm.hastaCorte === 2 && tsm.empresas === 2 && !('monto' in sm[0]),
    `sin mapear: por empresa, la más vieja primero, pruebas por mes («${P.textoPorMes(sm[0].porMes)}»), servicios y sin monto; ${tsm.total} pruebas sin mapear (${tsm.hastaCorte} hasta el corte)`);
  ok(P.enlaceSinMapear(sm[0]) === '/por-facturar?pestana=sin_mapear&q=e1' && P.mesesDeCorte(base, sm, '2026-12-18').join() === '2026-12,2026-11,2026-10,2026-09', 'enlace a «Sin mapear» filtrada por la empresa; el selector ofrece del mes más viejo con algo al mes actual');

  if (SIN_HIT) { console.log(`\n${pass} 🟢 / ${fail} 🔴 (sin base: solo A y B)`); process.exit(fail ? 1 : 0); }

  /* ───────────── C. Base ───────────── */
  console.log(`\nC. ${BASE === 'hit' ? 'HIT' : 'Postgres en memoria (todas las migraciones)'}${SOLO_LIMPIAR ? ' (--solo-limpiar)' : ''}`);
  const db = BASE === 'hit' ? await dbHit() : await dbLocal();
  type Resumen = { antiguedad?: Array<{ nit_resuelto: string; dia: string | null; pruebas: number; monto: number | string; sin_tarifa: number; en_detalle: number }> };
  const resumen = async (): Promise<Resumen> => { const x = await db.rpc<Resumen | string>('facturacion_agenda_resumen', { p_fuente: 'agenda' }); return typeof x === 'string' ? JSON.parse(x) : x; };
  if (!(await resumen()).antiguedad) { ok(false, `la 046 NO está aplicada en ${BASE.toUpperCase()}: las partes C y D no se pueden correr`); console.log(`\n${pass} 🟢 / ${fail} 🔴`); process.exit(1); }

  const limpiar = async (): Promise<number> => {
    const eids = (await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`)).map(e => String(e.id));
    if (eids.length) { await db.del('facturacion_componente', { expediente_id: eids }); await db.del('facturacion_expediente', { id: eids }); }
    await db.del('detalle_facturacion', { nit: NITS });
    await db.del('tarifario', { nit: NITS });
    await db.del('cliente_externo', { empresa_id_externo: EMPRESAS });
    return (await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`)).length + (await db.select('detalle_facturacion', { nit: NITS })).length + (await db.select('tarifario', { nit: NITS })).length + (await db.select('cliente_externo', { empresa_id_externo: EMPRESAS })).length;
  };
  if (SOLO_LIMPIAR) { ok((await limpiar()) === 0, 'limpieza: 0 expedientes APM, detalles, tarifas ni mapeo'); console.log(`\n${pass} 🟢 / ${fail} 🔴`); process.exit(fail ? 1 : 0); }
  await limpiar();

  try {
    for (const cl of Object.values(CL)) {
      await db.insert('cliente_externo', [{ fuente: 'agenda', empresa_id_externo: cl.empresa, empresa_nombre_externo: cl.nombre, nit: cl.nit, activo: true, creado_por: ACTOR }]);
      for (const ter of ['METROPOLITANA', 'DEPARTAMENTAL']) await db.rpc('tarifario_insertar', { p_actor: ACTOR, p_motivo: '', p_fila: { nit: cl.nit, razon_social: cl.nombre, tipo_prueba: 'POLIGRAFO', categoria: 'PRE EMPLEO', territorio: ter, monto: 300, anio: '2026', activo: true } });
    }
    /** [cliente ('S' = empresa sin mapear), sufijo, mes (0 = actual … 3), socio sin tarifa, en detalle] */
    const SEMBRADO: Array<[keyof typeof CL | 'S', string, number, boolean, boolean]> = [
      ['A', 'A3', 3, false, false], ['A', 'A2a', 2, false, false], ['A', 'A2b', 2, false, false], ['A', 'A2s', 2, true, false], ['A', 'A1', 1, false, false], ['A', 'A0', 0, false, false],
      ['B', 'B1a', 1, false, false], ['B', 'B1b', 1, false, false], ['B', 'B0', 0, false, false],
      ['C', 'C2', 2, false, true],
      ['S', 'S3', 3, false, false], ['S', 'S1', 1, false, false],
    ];
    const empresaDe = (k: keyof typeof CL | 'S') => k === 'S' ? SIN : CL[k];
    const tarifas: Tarifa[] = (await db.select('tarifario', { nit: NITS })).map(t => ({ id: String(t.id), nit: String(t.nit), razonSocial: String(t.razon_social ?? ''), tipoPrueba: String(t.tipo_prueba), categoria: String(t.categoria), territorio: String(t.territorio), monto: Number(t.monto), anio: String(t.anio ?? ''), aprobadoPor: String(t.aprobado_por ?? ''), aprobadoEn: (t.aprobado_en as string | null) ?? null, activo: t.activo === true }));
    const ctx = { nitPorEmpresa: new Map(Object.values(CL).map(cl => [cl.empresa, cl.nit] as [string, string])), tarifas };
    const detalles: Record<string, { id: string; correlativo: string }> = {};
    for (const [k, suf, mes, socio, enDetalle] of SEMBRADO) {
      const emp = empresaDe(k), dia = diaDe(mes);
      const x = { id: `${PREFIJO}${suf}`, nombre: `CANDIDATO ${suf}`, empresa: { id: emp.empresa, nombre: emp.nombre }, categoriaPrueba: 'PRE EMPLEO', deptoVisita: 'GUATEMALA', terminado: true, cancelado: false, fechaIngreso: menos2(dia), cobro: {},
        ...(socio ? { tipoPrueba: 'SOCIOECONOMICO', procesoSolicitado: 'SOLO SOCIOECONOMICO', statusProceso: 'TERMINADO', estadoSocio: 'SOCIO-COMPLETO' } : { tipoPrueba: 'POLIGRAFO', procesoSolicitado: 'SOLO POLIGRAFO', statusProceso: 'APROBO', estadoPoligrafo: 'APROBO', estadoSocio: null }) } as ExpedienteAgenda;
      const cla = M.clasificarExpediente(x, ctx);
      await db.insert('facturacion_expediente', [{ fuente: 'agenda', id_externo: x.id, empresa_id_externo: emp.empresa, empresa_nombre_externo: emp.nombre, nit_resuelto: cla.nit, persona: x.nombre, tipo_prueba: x.tipoPrueba, categoria_prueba: 'PRE EMPLEO', proceso_solicitado: x.procesoSolicitado, depto_visita: x.deptoVisita, status_proceso: x.statusProceso, terminado: true, cancelado: false, eliminado: false, fecha_ingreso: x.fechaIngreso, monto_calculado: cla.monto, estado_tarifa: cla.estado, detalle_tarifa: cla.detalle, estado_poligrafo: x.estadoPoligrafo ?? null, estado_socio: x.estadoSocio ?? null, pruebas_firma: M.firmaPruebas(cla.pruebas), raw: x }]);
      await db.rpc('facturacion_componentes_sincronizar', { p_fuente: 'agenda', p_items: [{ id_externo: x.id, componentes: cla.pruebas.map(p => ({ servicio: p.servicio, estado_prueba: p.estadoPrueba, situacion: p.situacion, motivo: p.motivo, categoria: p.categoria, territorio: p.territorio, monto_calculado: p.monto, estado_tarifa: p.estadoTarifa, detalle_tarifa: p.detalleTarifa, tarifario_id: p.tarifarioId, aprobada: p.aprobada, fecha_resultado: p.fechaResultado, fecha_resultado_fuente: p.fechaResultadoFuente })) }] });
      await db.update('facturacion_componente', { fecha_resultado: `${dia}T18:00:00Z`, fecha_resultado_fuente: 'agenda' }, { id_externo: x.id });
      if (enDetalle && k !== 'S') {
        if (!detalles[k]) { const det = (await db.insert('detalle_facturacion', [{ fuente: 'agenda', nit: CL[k].nit, estado: 'borrador', creado_por: ACTOR }]))[0]; detalles[k] = { id: String(det.id), correlativo: String(det.correlativo) }; }
        await db.update('facturacion_componente', { detalle_id: detalles[k].id }, { id_externo: x.id });
      }
    }
    const comps = async (): Promise<Row[]> => { const eids = (await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`)).map(e => String(e.id)); return db.select('facturacion_componente', { expediente_id: eids }); };
    const cs = await comps();
    ok(cs.length === 12 && cs.every(x => x.situacion === 'cobra') && cs.filter(x => x.estado_tarifa === 'resuelta').length === 9 && cs.filter(x => x.estado_tarifa === 'sin_tarifa').length === 1 && cs.filter(x => x.estado_tarifa === 'cliente_sin_mapear').length === 2 && cs.filter(x => x.detalle_id).length === 1,
      `sembrado en ${MES.slice().reverse().map(et).join(', ')}: ${cs.length} pruebas por cobrar; 9 con tarifa (Q300), 1 sin tarifa, 1 en un detalle y 2 de una empresa sin mapear`);

    const R = await resumen();
    const clientes: ClienteAtraso[] = Object.values(CL).map(cl => ({ clave: `n-${cl.nit}`, nombre: cl.nombre, nit: cl.nit, antiguedad: (R.antiguedad ?? []).filter(a => a.nit_resuelto === cl.nit).map(a => ({ dia: (a.dia ?? '').slice(0, 10), pruebas: Number(a.pruebas), monto: Number(a.monto), sinTarifa: Number(a.sin_tarifa) })), detalles: detalles[cl === CL.A ? 'A' : cl === CL.B ? 'B' : 'C'] ? [detalles[cl === CL.A ? 'A' : cl === CL.B ? 'B' : 'C']] : [] }));
    const letra = (nit: string | null) => (Object.entries(CL).find(([, v]) => v.nit === nit)?.[0] ?? '?');
    const en = (i: number) => { const r = P.atrasadosPorMes(clientes, MES[i], HOY); return { r, p1: r.prioridad1.map(f => letra(f.nit)).join(','), p2: r.prioridad2.map(f => letra(f.nit)).join(','), fila: (k: string) => [...r.prioridad1, ...r.prioridad2].find(f => letra(f.nit) === k) }; };
    const txt = (f: ReturnType<ReturnType<typeof en>['fila']>) => f ? `anteriores ${P.textoPruebasMonto(f.anteriores) || '—'} | corte ${P.textoPruebasMonto(f.corte) || '—'} | después ${P.textoPruebasMonto(f.despues) || '—'} | sin tarifa ${f.sinTarifa}` : '—';
    const c1 = en(1), c2 = en(2), c0 = en(0), c3 = en(3);
    for (const [i, x] of [[3, c3], [2, c2], [1, c1], [0, c0]] as const) console.log(`     corte ${et(MES[i])}${i === 1 ? ' (por defecto)' : ''}: Prioridad 1 = [${x.p1 || '—'}] · Prioridad 2 = [${x.p2 || '—'}] · solo de después: ${x.r.soloDespues}`);
    console.log(`     corte ${et(MES[1])} · cliente A: ${txt(c1.fila('A'))}`);
    console.log(`     corte ${et(MES[1])} · cliente B: ${txt(c1.fila('B'))}`);
    console.log(`     corte ${et(MES[1])} · cliente C: ${txt(c1.fila('C'))}`);
    console.log(`     totales por mes: ${c1.r.meses.map(m => `${m.etiqueta} ${P.textoPruebasMonto(m)}`).join(' | ')}`);
    ok(P.cortePorDefecto(HOY) === MES[1] && c1.p1 === 'A,C' && c1.p2 === 'B' && c1.r.soloDespues === 0, `corte por defecto (${et(MES[1])}): Prioridad 1 = A y C (tienen de meses anteriores), Prioridad 2 = B (solo del mes de corte)`);
    const a1 = c1.fila('A')!, b1 = c1.fila('B')!, cc1 = c1.fila('C')!;
    ok(P.textoPruebasMonto(a1.anteriores) === '4 · Q900' && P.textoPruebasMonto(a1.corte) === '1 · Q300' && P.textoPruebasMonto(a1.despues) === '1 · Q300' && a1.sinTarifa === 1 && a1.masVieja === diaDe(3), `cliente A: anteriores «${P.textoPruebasMonto(a1.anteriores)}» (1 sin tarifa: cuenta en cantidad, no en monto), corte «${P.textoPruebasMonto(a1.corte)}», en curso «${P.textoPruebasMonto(a1.despues)}», más vieja ${a1.masVieja}`);
    ok(P.textoPruebasMonto(b1.corte) === '2 · Q600' && AN.totalCelda(b1.anteriores) === 0 && P.textoPruebasMonto(b1.despues) === '1 · Q300', `cliente B: nada anterior, corte «${P.textoPruebasMonto(b1.corte)}», en curso «${P.textoPruebasMonto(b1.despues)}»`);
    ok(P.textoPruebasMonto(cc1.anteriores) === '1 · Q300' && cc1.detalles.length === 1 && /^DET-/.test(cc1.detalles[0].correlativo), `cliente C: su única prueba está en un detalle sin facturar y cuenta igual («${P.textoPruebasMonto(cc1.anteriores)}», en detalle ${cc1.detalles[0]?.correlativo ? 'DET-xxxx' : '—'})`);
    ok(c1.p1.split(',')[0] === 'A' && a1.anteriores.monto > cc1.anteriores.monto, 'orden de Prioridad 1: por monto de los meses anteriores, de mayor a menor (A Q900 antes que C Q300)');
    ok(c2.p1 === 'A' && c2.p2 === 'C' && c2.r.soloDespues === 1, `MOVER EL CORTE a ${et(MES[2])}: C baja a Prioridad 2 (solo tiene de ese mes), A sigue en Prioridad 1 y B deja de listarse (solo tiene de después)`);
    ok(c0.p1 === 'A,B,C' && c0.p2 === '' && P.textoPruebasMonto(c0.fila('A')!.anteriores) === '5 · Q1,200' && P.textoPruebasMonto(c0.fila('B')!.anteriores) === '2 · Q600', `MOVER EL CORTE a ${et(MES[0])} (mes en curso): B sube a Prioridad 1; quedan A, B y C por monto`);
    ok(c3.p1 === '' && c3.p2 === 'A' && c3.r.soloDespues === 2, `MOVER EL CORTE a ${et(MES[3])}: no hay nada anterior; A queda en Prioridad 2 y B y C fuera`);
    const tot = Object.fromEntries(c1.r.meses.map(m => [m.mes, m]));
    ok(c1.r.meses.length === 4 && [3, 2, 1, 0].map(i => `${AN.totalCelda(tot[MES[i]])}:${tot[MES[i]].monto}`).join(' ') === '1:300 4:900 3:900 2:600' && tot[MES[1]].posicion === 'corte' && tot[MES[0]].posicion === 'despues', 'totales por mes de los 3 clientes: 1 · Q300 | 4 · Q900 | 3 · Q900 | 2 · Q600 (cada mes hasta el corte y el mes en curso)');
    // sin mapear, desde la base
    const expsSin = await db.select('facturacion_expediente', { empresa_id_externo: SIN.empresa });
    const sueltas: PruebaSinMapear[] = cs.filter(x => x.estado_tarifa === 'cliente_sin_mapear').map(x => { const e = expsSin.find(y => String(y.id) === String(x.expediente_id))!; return { empresaIdExterno: String(e.empresa_id_externo), empresaNombreExterno: String(e.empresa_nombre_externo), servicio: String(x.servicio), dia: diaGuatemala(String(x.fecha_resultado)) || String(e.fecha_ingreso).slice(0, 10) }; });
    const smB = P.agruparSinMapear(sueltas), tB = P.totalSinMapear(smB, MES[1]), tB2 = P.totalSinMapear(smB, MES[2]);
    console.log(`     sin mapear: ${tB.total} pruebas · 1 empresa · ${P.textoPorMes(smB[0]?.porMes ?? {})} · ${smB[0]?.servicios.join(', ')}`);
    ok(smB.length === 1 && smB[0].pruebas === 2 && smB[0].masVieja === diaDe(3) && P.textoPorMes(smB[0].porMes) === `${et(MES[3])} 1 · ${et(MES[1])} 1` && smB[0].servicios.join() === 'POLIGRAFO' && tB.total === 2 && tB.hastaCorte === 2 && tB2.hastaCorte === 1 && !(R.antiguedad ?? []).some(a => !a.nit_resuelto),
      `sin mapear: 1 empresa, 2 pruebas (${P.textoPorMes(smB[0]?.porMes ?? {})}), sin monto y fuera de las prioridades; hasta el corte ${tB.hastaCorte} (con corte ${et(MES[2])}: ${tB2.hastaCorte})`);

    /* ───────────── D. Solo HIT: la capa de datos de la app ───────────── */
    if (BASE === 'hit') {
      console.log('\nD. HIT · capa de datos de la app');
      const { vistaAtrasados } = await import('../src/lib/db/atrasados-por-mes');
      const v = await vistaAtrasados();
      const mios = v.clientes.filter(x => NITS.includes(x.nit ?? ''));
      const dA = (i: number) => { const r = P.atrasadosPorMes(mios, MES[i], v.hoy); return `${r.prioridad1.map(f => letra(f.nit)).join(',')}|${r.prioridad2.map(f => letra(f.nit)).join(',')}`; };
      ok(v.disponible && v.conAntiguedad && v.hoy === HOY && mios.length === 3, 'vistaAtrasados: disponible, con antigüedad (046) y los 3 clientes de prueba (C incluido, aunque todo lo suyo está en un detalle)');
      ok(dA(1) === 'A,C|B' && dA(2) === 'A|C' && dA(0) === 'A,B,C|' && dA(3) === '|A', `vistaAtrasados: la asignación cambia al mover el corte (${[3, 2, 1, 0].map(i => `${et(MES[i])}: ${dA(i)}`).join(' · ')})`);
      const vC = mios.find(x => x.nit === CL.C.nit), vA = mios.find(x => x.nit === CL.A.nit);
      ok(vC?.detalles?.length === 1 && vC.detalles[0].correlativo === detalles.C.correlativo && vC.detalles[0].id === detalles.C.id && (vA?.detalles?.length ?? 0) === 0 && vC.clave === `n-${CL.C.nit}`, 'vistaAtrasados: el cliente C trae el DET-xxxx de su detalle sin facturar; A no trae ninguno; la clave enlaza al detalle del cliente');
      const vS = v.sinMapear.find(e => e.empresaIdExterno === SIN.empresa);
      ok(!!vS && vS.pruebas === 2 && vS.masVieja === diaDe(3) && P.textoPorMes(vS.porMes) === `${et(MES[3])} 1 · ${et(MES[1])} 1` && vS.servicios.join() === 'POLIGRAFO' && P.enlaceSinMapear(vS) === `/por-facturar?pestana=sin_mapear&q=${SIN.empresa}` && !v.clientes.some(x => x.clave.startsWith('e-')), 'vistaAtrasados: la empresa sin mapear va en su bloque (2 pruebas por mes, servicio, sin monto) con el enlace a «Sin mapear» filtrada');
      const FA = await import('../src/lib/db/facturacion-agenda');
      const pagSm = await FA.empresasSinMapear({ q: SIN.empresa, limite: 25 });
      ok(pagSm.filas.length === 1 && pagSm.filas[0].empresaIdExterno === SIN.empresa, 'el enlace funciona: la lista «Sin mapear» filtrada por ese texto devuelve solo esa empresa');
      ok(P.mesesDeCorte(v.clientes, v.sinMapear, v.hoy)[0] === MES[0] && P.mesesDeCorte(v.clientes, v.sinMapear, v.hoy).includes(MES[3]), 'selector: del mes actual hacia atrás, incluye los meses sembrados');
    }
  } catch (e) {
    ok(false, `el escenario se cortó: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    if (BASE === 'hit') ok((await limpiar()) === 0, 'limpieza: HIT queda sin datos APM (expedientes, pruebas, detalles, tarifas, mapeo)');
  }

  console.log(`\n${pass} 🟢 / ${fail} 🔴`);
  process.exit(fail ? 1 : 0);
})();
