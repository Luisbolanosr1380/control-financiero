/**
 * ANTIGÜEDAD EN POR FACTURAR · AGENDA (046) — validador.
 *
 *  A. Estático: la 046 (la RPC de grupos devuelve `antiguedad` por cliente y día, sin cortes en SQL, sin tocar la cola
 *     ni RPC de escritura; ayuda idempotente) y la app (cortes en un solo lugar, columnas, chip, exportar, detalle).
 *  B. Puro: el corte de días (29, 30, 60, 61), una prueba sin fecha de resultado (cuenta desde el ingreso), una sin
 *     tarifa (cuenta en cantidad, no en monto), una en un detalle, el texto de la celda, el orden y el CSV.
 *  C. Base (datos sembrados, prefijo ANT-): tres clientes de prueba con fechas de resultado de hace 10, 29, 30, 45,
 *     60, 61 y 90 días, una prueba sin tarifa, una sin fecha de resultado y pruebas reservadas en un detalle;
 *     conteos por cliente desde facturacion_agenda_resumen, el filtro «Atrasados», el orden y el CSV.
 *  D. Solo HIT: lo mismo por la capa de datos de la app (vistaPorFacturar con y sin la RPC, getGrupo).
 *
 * Uso: npx tsx scripts/validate-antiguedad.ts hit [--solo-limpiar | --sin-hit]
 *        (--sin-hit corre solo A y B: no toca ninguna base)
 *      npx tsx scripts/validate-antiguedad.ts local
 *        (A, B y C contra un Postgres EN MEMORIA con todas las migraciones: no toca HIT ni Golden. Necesita
 *         @electric-sql/pglite, que no es dependencia del repo: instalarlo en otra carpeta y pasarla en PGLITE_DIR.)
 */
import fs from 'node:fs';
import path from 'node:path';
import { cargarEnvHit } from './_solo-hit';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { ExpedienteAgenda, ExpedienteLocal, PruebaLocal } from '../src/lib/facturacion-agenda/tipos';
import type { Tarifa } from '../src/lib/tarifario/lookup';
import type { DiaAntiguedad } from '../src/lib/facturacion-agenda/antiguedad';

const BASE = (process.argv[2] ?? '').toLowerCase();
if (BASE !== 'hit' && BASE !== 'local') { console.error(`⛔ validate-antiguedad.ts siembra datos: solo corre contra HIT (hit) o contra un Postgres en memoria (local), nunca contra Golden. Recibí «${BASE}». Uso: npx tsx scripts/validate-antiguedad.ts hit | local`); process.exit(2); }
const SOLO_LIMPIAR = process.argv.includes('--solo-limpiar'), SIN_HIT = process.argv.includes('--sin-hit');
if (BASE === 'hit') cargarEnvHit('validate-antiguedad.ts');   // solo HIT (scripts/_solo-hit.ts)
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const rd = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const PREFIJO = 'ANT-', ACTOR = 'validador@ant.example';
/** Tres clientes de prueba: A (de todo), B (solo reciente), C (todo lo listo reservado en un detalle). */
const CL = { A: { nit: '99990047K', empresa: 'ant-emp-a', nombre: 'ANT CLIENTE A' }, B: { nit: '99990048K', empresa: 'ant-emp-b', nombre: 'ANT CLIENTE B' }, C: { nit: '99990049K', empresa: 'ant-emp-c', nombre: 'ANT CLIENTE C' } } as const;
const NITS: string[] = Object.values(CL).map(c => c.nit), EMPRESAS: string[] = Object.values(CL).map(c => c.empresa);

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
  const A = await import('../src/lib/facturacion-agenda/antiguedad');
  const M = await import('../src/lib/facturacion-agenda/mapeo');
  const { obtenerFechaHoyGuatemala } = await import('../src/lib/utils/fechas');
  const HOY = obtenerFechaHoyGuatemala();
  const hace = (dias: number): string => new Date(Date.parse(`${HOY}T00:00:00Z`) - dias * 86_400_000).toISOString().slice(0, 10);

  /* ───────────── A. Estático ───────────── */
  console.log('\nA. Estático');
  const sql = rd('supabase/migrations/046_antiguedad_por_facturar.sql');
  const sinComentarios = sql.split('\n').filter(l => !l.trim().startsWith('--')).map(l => l.replace(/\s+--.*$/, '')).join('\n');
  const fn037 = (() => { const s = rd('supabase/migrations/037_precio_especial_prueba.sql'); const i = s.indexOf('create or replace function facturacion_agenda_resumen('); return s.slice(i, s.indexOf('$fn$;', i)); })();
  const fn046 = (() => { const i = sql.indexOf('create or replace function facturacion_agenda_resumen('); return sql.slice(i, sql.indexOf('$fn$;', i)); })();
  const lineas046 = new Set(fn046.split('\n').map(l => l.trim()));
  const perdidas = fn037.split('\n').map(l => l.trim()).filter(l => l && !lineas046.has(l) && !lineas046.has(l + ','));
  ok(perdidas.length === 0, `046: la RPC de grupos conserva TODAS las líneas de la 037 (solo agrega)${perdidas.length ? ' — faltan: ' + perdidas.join(' | ') : ''}`);
  ok(/'antiguedad', \(select coalesce\(jsonb_agg\(to_jsonb\(a\)/.test(fn046) && /\), antig as \(/.test(fn046), '046: la RPC devuelve la llave `antiguedad` (por cliente y día)');
  ok(/coalesce\(\(fecha_resultado at time zone 'America\/Guatemala'\)::date, fecha_ingreso\) as dia/.test(fn046), '046: la fecha es la de resultado de la prueba (Guatemala); si falta, el ingreso del expediente');
  ok(/count\(\*\) filter \(where estado_tarifa = 'sin_tarifa'\) as sin_tarifa/.test(fn046) && /coalesce\(sum\(monto\) filter \(where estado_tarifa = 'resuelta'\), 0\) as monto/.test(fn046), '046: las pruebas sin tarifa se cuentan aparte y no suman monto');
  ok(/as sin_facturar/.test(fn046) && /where sin_facturar and nit_resuelto is not null/.test(fn046) && !/antig as \([\s\S]*?where[^)]*en_cola/.test(fn046), '046: cuenta con la regla de cola sin mirar la reserva (una prueba en un detalle vigente también cuenta)');
  ok(!/\b(30|60)\b/.test(sinComentarios.replace(/update ayuda[\s\S]*?;\n/, '')), '046: los cortes (30 y 60 días) no están en SQL');
  ok(!/function facturacion_componente_en_cola|function facturacion_componentes_sincronizar|function facturacion_agenda_cobro_pendiente|function facturacion_produccion|function tarifario_/.test(sinComentarios) && (sinComentarios.match(/create or replace function/g) ?? []).length === 1, '046: no toca la cola ni ninguna RPC de escritura (redefine solo facturacion_agenda_resumen, que es de lectura: `stable`)');
  ok(!/\b(truncate|delete from|drop table|drop function|insert into|begin;|commit;)\b/i.test(sinComentarios) && (sinComentarios.match(/\bupdate \w+/g) ?? []).join() === 'update ayuda', '046: sin cambios de datos (solo el texto de la ayuda)');
  ok(/contenido not like '%\*\*Antigüedad \(\+60 días \/ 30–60 días\):\*\*%'/.test(sql) && /slug = 'detalle-de-facturacion-armar-el-corte'/.test(sql), '046: ayuda de Por facturar («+60 días» / «30–60 días»), idempotente');
  const ant = rd('src/lib/facturacion-agenda/antiguedad.ts'), lista = rd('src/components/por-facturar/por-facturar-client.tsx'), det = rd('src/components/por-facturar/grupo-detalle.tsx'), capa = rd('src/lib/db/facturacion-agenda.ts');
  ok(/export const DIAS_ATRASO = \{ ambar: 30, rojo: 60 \} as const;/.test(ant) && !/DIAS_ATRASO\s*=/.test(lista + det + capa) && !/[<>]=?\s*(30|60)\b/.test(lista.split('\n').filter(l => /antig|atras|tramo/i.test(l)).join('\n')), 'los cortes viven en un solo lugar (DIAS_ATRASO en antiguedad.ts)');
  ok(/ETIQUETA_TRAMO\.mas60/.test(lista) && /ETIQUETA_TRAMO\.de30a60/.test(lista) && /<CeldaTramo c=\{ant\?\.mas60\} tramo="mas60"/.test(lista) && /data-desde=/.test(lista) && /textoHace\(ant\.diasMasVieja\)/.test(lista), 'lista: columnas «+60 días» y «30–60 días», y «Desde» con la fecha más vieja de lo listo y sus días');
  ok(/data-chip-atrasados/.test(lista) && /Atrasados \(\+\{DIAS_ATRASO\.ambar\} días\)/.test(lista) && /esAtrasado\(g, hoyGt\)/.test(lista) && /ordenarPorAtraso\(/.test(lista), 'lista: chip «Atrasados (+30 días)» que filtra, y orden por defecto con los de «+60 días» primero');
  ok(/data-accion="exportar-atrasados"/.test(lista) && /csvAtrasados\(conAntiguedad, hoyGt\)/.test(lista) && /text\/csv/.test(lista), 'lista: botón «Exportar atrasados» (CSV)');
  ok(/antiguedadDePrueba\(p, e,/.test(det) && /data-antiguedad=/.test(det) && /var\(--wine-bg\)/.test(det) && /var\(--amber-bg\)/.test(det) && /textoHace\(ant\.dias\)/.test(det), 'detalle del cliente: cada prueba con su antigüedad y la fila en rojo o ámbar');
  ok(/falta la migración 046/.test(lista) && /antiguedad: r\.antiguedad \?/.test(capa), 'sin la 046 la pantalla no se rompe: avisa que falta y deja las columnas vacías');

  /* ───────────── B. Puro ───────────── */
  console.log('\nB. Puro');
  ok([29, 30, 60, 61].map(A.tramoDe).join() === 'reciente,de30a60,de30a60,mas60', `corte de días: 29 → menos de 30 · 30 y 60 → 30–60 · 61 → +60 (${[29, 30, 60, 61].map(A.tramoDe).join(' / ')})`);
  ok(A.tramoDe(null) === 'reciente' && A.tramoDe(0) === 'reciente' && A.diasEntre('2026-10-01', '2026-12-14') === 74 && A.textoHace(74) === 'hace 74 días' && A.diasEntre('', '2026-12-14') === null, 'días contra hoy: 2026-10-01 → «hace 74 días» al 14-dic; sin fecha no se inventa atraso');
  const E = (o: Partial<ExpedienteLocal> = {}) => ({ terminado: true, cancelado: false, eliminado: false, estadoTarifa: 'resuelta', statusCobroExterno: null, estatusPagoExterno: null, arranqueExcluido: false, fechaIngreso: hace(100), pruebas: [], ...o }) as unknown as ExpedienteLocal;
  let np = 0;
  const P = (o: Partial<PruebaLocal> = {}): PruebaLocal => ({ id: `p${++np}`, expedienteId: 'e', idExterno: 'x', servicio: 'POLIGRAFO', estadoPrueba: 'APROBO', situacion: 'cobra', motivo: '', categoria: 'PRE EMPLEO', territorio: 'METROPOLITANA', montoCalculado: 300, estadoTarifa: 'resuelta', detalleTarifa: '', tarifarioId: null, aprobada: true, detalleId: null, facturaId: null, noFactura: null, facturadoEn: null, facturadoPor: null, fechaResultado: `${hace(45)}T18:00:00Z`, fechaResultadoFuente: 'agenda', ...o });
  const e0 = E();
  const a45 = A.antiguedadDePrueba(P(), e0, HOY);
  ok(a45?.dias === 45 && a45.tramo === 'de30a60' && !a45.porIngreso, 'una prueba con resultado hace 45 días: 30–60 (ámbar)');
  const sinFecha = A.antiguedadDePrueba(P({ fechaResultado: null, fechaResultadoFuente: 'sin_dato' }), E({ fechaIngreso: hace(70) }), HOY);
  ok(sinFecha?.dias === 70 && sinFecha.tramo === 'mas60' && sinFecha.porIngreso && sinFecha.fecha === hace(70), 'una prueba SIN fecha de resultado se mide desde el ingreso del expediente (70 días → +60)');
  const borde = A.antiguedadDePrueba(P({ fechaResultado: `${hace(60)}T05:59:00Z` }), e0, HOY);
  ok(borde?.dias === 61 && borde.tramo === 'mas60', 'el día es el de Guatemala: un resultado a las 23:59 de hace 61 días cuenta 61 (no 60 por la hora UTC)');
  ok(A.antiguedadDePrueba(P({ facturaId: 'f1' }), e0, HOY) === null && A.antiguedadDePrueba(P({ situacion: 'pendiente' }), e0, HOY) === null && A.antiguedadDePrueba(P({ situacion: 'no_cobra', estadoTarifa: 'no_aplica' }), e0, HOY) === null && A.antiguedadDePrueba(P(), E({ statusCobroExterno: 'PAGADO' }), HOY) === null && A.antiguedadDePrueba(P({ estadoTarifa: 'cliente_sin_mapear', montoCalculado: null }), e0, HOY) === null,
    'no cuenta: facturada, pendiente de resultado, «no aplica», ya cobrada en la Agenda, cliente sin mapear');
  ok(A.antiguedadDePrueba(P({ detalleId: 'd1' }), e0, HOY)?.tramo === 'de30a60' && !M.pruebaEnCola(P({ detalleId: 'd1' }), e0), 'una prueba reservada en un detalle TAMBIÉN cuenta (aunque ya no esté en la cola para armar otro detalle)');
  const exps = [E({ pruebas: [P({ fechaResultado: `${hace(90)}T18:00:00Z` }), P({ fechaResultado: `${hace(90)}T18:00:00Z`, estadoTarifa: 'sin_tarifa', montoCalculado: null, servicio: 'SOCIOECONOMICO' }), P({ fechaResultado: `${hace(61)}T18:00:00Z`, montoAjustado: 250 }), P(), P({ fechaResultado: `${hace(10)}T18:00:00Z` })] })];
  const dias = A.antiguedadDeExpedientes(exps), r = A.resumirAntiguedad(dias, HOY);
  ok(r.mas60.pruebas === 2 && r.mas60.monto === 550 && r.mas60.sinTarifa === 1 && A.textoCelda(r.mas60) === '2 · Q550 (+1 sin tarifa)', `sin tarifa: cuenta en cantidad y no en monto → «${A.textoCelda(r.mas60)}» (precio especial incluido)`);
  ok(r.de30a60.pruebas === 1 && r.de30a60.monto === 300 && r.reciente.pruebas === 1 && r.masVieja === hace(90) && r.diasMasVieja === 90 && r.atrasadas === 4 && r.montoAtrasado === 850, `resumen: 30–60 = 1 · Q300; menos de 30 = 1; la más vieja hace ${r.diasMasVieja} días; atrasadas ${r.atrasadas} · Q${r.montoAtrasado}`);
  ok(A.textoCelda({ pruebas: 3, monto: 1200, sinTarifa: 1 }) === '3 · Q1,200 (+1 sin tarifa)' && A.textoCelda({ pruebas: 0, monto: 0, sinTarifa: 2 }) === '2 sin tarifa' && A.textoCelda({ pruebas: 0, monto: 0, sinTarifa: 0 }) === '', 'celda: «3 · Q1,200 (+1 sin tarifa)»; solo sin tarifa → «2 sin tarifa»; nada → vacía');
  const g = (nombre: string, d: DiaAntiguedad[]) => ({ nombre, nit: nombre, antiguedad: d });
  const d1 = (n: number, pruebas = 1, monto = 300, sinTarifa = 0): DiaAntiguedad => ({ dia: hace(n), pruebas, monto, sinTarifa });
  const orden = A.ordenarPorAtraso([g('reciente', [d1(5)]), g('viejo-75', [d1(75)]), g('ambar', [d1(45)]), g('viejo-120', [d1(120), d1(3)]), g('otro', [])], HOY).map(x => x.nombre);
  ok(orden.join() === 'viejo-120,viejo-75,reciente,ambar,otro', `orden por defecto: primero los de «+60 días», del más viejo al más nuevo; los demás como venían (${orden.join(' → ')})`);
  const k = A.kpiAtrasados([g('a', [d1(5)]), g('b', [d1(75, 2, 600, 1)]), g('c', [d1(45)])], HOY);
  ok(k.clientes === 2 && k.pruebas === 4 && k.monto === 900 && k.mas60 === 3, `KPI «Atrasados (+30 días)»: ${k.clientes} clientes · ${k.pruebas} pruebas · Q${k.monto}`);
  const csv = A.csvAtrasados([g('a', [d1(5)]), g('b, s.a.', [d1(75, 2, 600, 1), d1(3)]), g('c', [d1(45)])], HOY);
  const [cab, ...filasCsv] = csv.csv.split('\n');
  ok(csv.clientes === 2 && filasCsv.length === 2 && filasCsv[0].startsWith('"b, s.a.",') && /sí \(1\)$/.test(filasCsv[0]) && /,no$/.test(filasCsv[1]) && !csv.csv.includes('\na,') && cab.startsWith('Cliente,NIT,') && csv.meses.every(m => cab.includes(`${A.etiquetaMesCorta(m)} pruebas`)) && /Fecha más vieja,Días,Pruebas sin tarifa$/.test(cab),
    `CSV: solo los atrasados (${csv.clientes}), el más viejo primero, columnas por mes (${csv.meses.map(A.etiquetaMesCorta).join(', ')}), fecha más vieja y si hay sin tarifa`);
  ok(A.etiquetaMesCorta('2026-09') === 'sep-2026' && A.etiquetaMesCorta('2026-12') === 'dic-2026' && A.etiquetaMesCorta('') === 'sin fecha', 'meses del CSV: «sep-2026», «oct-2026», «nov-2026»…');

  if (SIN_HIT) { console.log(`\n${pass} 🟢 / ${fail} 🔴 (sin base: solo A y B)`); process.exit(fail ? 1 : 0); }

  /* ───────────── C. Base ───────────── */
  console.log(`\nC. ${BASE === 'hit' ? 'HIT' : 'Postgres en memoria (todas las migraciones)'}${SOLO_LIMPIAR ? ' (--solo-limpiar)' : ''}`);
  const db = BASE === 'hit' ? await dbHit() : await dbLocal();
  type Resumen = { antiguedad?: Array<{ nit_resuelto: string; dia: string | null; pruebas: number; monto: number | string; sin_tarifa: number; en_detalle: number }>; grupos: Array<{ nit_resuelto: string; listos: number; sin_tarifa: number; en_detalle: number }> };
  const resumen = async (): Promise<Resumen> => { const x = await db.rpc<Resumen | string>('facturacion_agenda_resumen', { p_fuente: 'agenda' }); return typeof x === 'string' ? JSON.parse(x) : x; };
  if (!(await resumen()).antiguedad) { ok(false, `la 046 NO está aplicada en ${BASE.toUpperCase()} (facturacion_agenda_resumen no devuelve «antiguedad»): las partes C y D no se pueden correr`); console.log(`\n${pass} 🟢 / ${fail} 🔴`); process.exit(1); }

  const limpiar = async (): Promise<number> => {
    const eids = (await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`)).map(e => String(e.id));
    if (eids.length) { await db.del('facturacion_componente', { expediente_id: eids }); await db.del('facturacion_expediente', { id: eids }); }
    await db.del('detalle_facturacion', { nit: NITS });
    await db.del('tarifario', { nit: NITS });   // el historial cae en cascada
    await db.del('cliente_externo', { empresa_id_externo: EMPRESAS });
    return (await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`)).length + (await db.select('detalle_facturacion', { nit: NITS })).length + (await db.select('tarifario', { nit: NITS })).length + (await db.select('cliente_externo', { empresa_id_externo: EMPRESAS })).length;
  };
  if (SOLO_LIMPIAR) { ok((await limpiar()) === 0, 'limpieza: 0 expedientes ANT, detalles, tarifas ni mapeo'); console.log(`\n${pass} 🟢 / ${fail} 🔴`); process.exit(fail ? 1 : 0); }
  await limpiar();

  try {
    // ── sembrado: cada cliente con tarifa de polígrafo (Q300) y SIN tarifa de socio
    for (const c of Object.values(CL)) {
      await db.insert('cliente_externo', [{ fuente: 'agenda', empresa_id_externo: c.empresa, empresa_nombre_externo: c.nombre, nit: c.nit, activo: true, creado_por: ACTOR }]);
      for (const ter of ['METROPOLITANA', 'DEPARTAMENTAL']) await db.rpc('tarifario_insertar', { p_actor: ACTOR, p_motivo: '', p_fila: { nit: c.nit, razon_social: c.nombre, tipo_prueba: 'POLIGRAFO', categoria: 'PRE EMPLEO', territorio: ter, monto: 300, anio: '2026', activo: true } });
    }
    /** [cliente, sufijo, días desde el resultado (null = sin fecha de resultado), días desde el ingreso, socio sin tarifa, en detalle] */
    const SEMBRADO: Array<[keyof typeof CL, string, number | null, number, boolean, boolean]> = [
      ['A', 'A10', 10, 12, false, false], ['A', 'A29', 29, 31, false, false], ['A', 'A30', 30, 32, false, false], ['A', 'A45', 45, 47, false, false], ['A', 'A60', 60, 62, false, false],
      ['A', 'A61', 61, 63, false, false], ['A', 'A90', 90, 92, false, false], ['A', 'AS90', 90, 92, true, false], ['A', 'AN70', null, 70, false, false], ['A', 'AD45', 45, 47, false, true],
      ['B', 'B05', 5, 7, false, false], ['B', 'B20', 20, 22, false, false],
      ['C', 'CD75', 75, 77, false, true],
    ];
    const raw = (cl: keyof typeof CL, suf: string, ingreso: number, socio: boolean): ExpedienteAgenda => ({ id: `${PREFIJO}${suf}`, nombre: `CANDIDATO ${suf}`, empresa: { id: CL[cl].empresa, nombre: CL[cl].nombre }, categoriaPrueba: 'PRE EMPLEO', deptoVisita: 'GUATEMALA', terminado: true, cancelado: false, fechaIngreso: hace(ingreso), cobro: {},
      ...(socio ? { tipoPrueba: 'SOCIOECONOMICO', procesoSolicitado: 'SOLO SOCIOECONOMICO', statusProceso: 'TERMINADO', estadoSocio: 'SOCIO-COMPLETO' } : { tipoPrueba: 'POLIGRAFO', procesoSolicitado: 'SOLO POLIGRAFO', statusProceso: 'APROBO', estadoPoligrafo: 'APROBO', estadoSocio: null }) } as ExpedienteAgenda);
    const tarifas: Tarifa[] = (await db.select('tarifario', { nit: NITS })).map(t => ({ id: String(t.id), nit: String(t.nit), razonSocial: String(t.razon_social ?? ''), tipoPrueba: String(t.tipo_prueba), categoria: String(t.categoria), territorio: String(t.territorio), monto: Number(t.monto), anio: String(t.anio ?? ''), aprobadoPor: String(t.aprobado_por ?? ''), aprobadoEn: (t.aprobado_en as string | null) ?? null, activo: t.activo === true }));
    const ctx = { nitPorEmpresa: new Map(Object.values(CL).map(c => [c.empresa, c.nit] as [string, string])), tarifas };
    const detalles: Record<string, string> = {};
    for (const [cl, suf, res, ing, socio, enDetalle] of SEMBRADO) {
      const x = raw(cl, suf, ing, socio), c = M.clasificarExpediente(x, ctx);
      // El camino de la app (procesarExpedientes) sin PostgREST: clasificar (puro) → expediente → sync de las pruebas.
      await db.insert('facturacion_expediente', [{ fuente: 'agenda', id_externo: x.id, empresa_id_externo: CL[cl].empresa, empresa_nombre_externo: CL[cl].nombre, nit_resuelto: c.nit, persona: x.nombre, tipo_prueba: x.tipoPrueba, categoria_prueba: 'PRE EMPLEO', proceso_solicitado: x.procesoSolicitado, depto_visita: x.deptoVisita, status_proceso: x.statusProceso, terminado: true, cancelado: false, eliminado: false, fecha_ingreso: x.fechaIngreso, monto_calculado: c.monto, estado_tarifa: c.estado, detalle_tarifa: c.detalle, estado_poligrafo: x.estadoPoligrafo ?? null, estado_socio: x.estadoSocio ?? null, pruebas_firma: M.firmaPruebas(c.pruebas), raw: x }]);
      await db.rpc('facturacion_componentes_sincronizar', { p_fuente: 'agenda', p_items: [{ id_externo: x.id, componentes: c.pruebas.map(p => ({ servicio: p.servicio, estado_prueba: p.estadoPrueba, situacion: p.situacion, motivo: p.motivo, categoria: p.categoria, territorio: p.territorio, monto_calculado: p.monto, estado_tarifa: p.estadoTarifa, detalle_tarifa: p.detalleTarifa, tarifario_id: p.tarifarioId, aprobada: p.aprobada, fecha_resultado: p.fechaResultado, fecha_resultado_fuente: p.fechaResultadoFuente })) }] });
      // la fecha de resultado del escenario (mediodía de Guatemala de ese día), o ninguna
      await db.update('facturacion_componente', res === null ? { fecha_resultado: null, fecha_resultado_fuente: 'sin_dato' } : { fecha_resultado: `${hace(res)}T18:00:00Z`, fecha_resultado_fuente: 'agenda' }, { id_externo: x.id });
      if (enDetalle) {
        detalles[cl] ??= String((await db.insert('detalle_facturacion', [{ fuente: 'agenda', nit: CL[cl].nit, estado: 'borrador', creado_por: ACTOR }]))[0].id);
        await db.update('facturacion_componente', { detalle_id: detalles[cl] }, { id_externo: x.id });
      }
    }
    const comps = async (): Promise<Row[]> => { const eids = (await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`)).map(e => String(e.id)); return db.select('facturacion_componente', { expediente_id: eids }); };
    const cs = await comps();
    ok(cs.length === 13 && cs.filter(c => c.situacion === 'cobra').length === 13 && cs.filter(c => c.estado_tarifa === 'sin_tarifa').length === 1 && cs.filter(c => c.estado_tarifa === 'resuelta' && Number(c.monto_calculado) === 300).length === 12 && cs.filter(c => c.detalle_id).length === 2 && cs.filter(c => !c.fecha_resultado).length === 1,
      `sembrado: ${cs.length} pruebas por cobrar en 3 clientes; 12 con tarifa (Q300), 1 sin tarifa, 1 sin fecha de resultado, 2 reservadas en detalles`);

    const R = await resumen();
    const diasDe = (nit: string): DiaAntiguedad[] => (R.antiguedad ?? []).filter(a => a.nit_resuelto === nit).map(a => ({ dia: (a.dia ?? '').slice(0, 10), pruebas: Number(a.pruebas), monto: Number(a.monto), sinTarifa: Number(a.sin_tarifa) }));
    const grupoDe = (nit: string) => R.grupos.find(x => x.nit_resuelto === nit);
    const G = Object.fromEntries(Object.entries(CL).map(([k2, c]) => [k2, { nombre: c.nombre, nit: c.nit, antiguedad: diasDe(c.nit) }])) as Record<keyof typeof CL, { nombre: string; nit: string; antiguedad: DiaAntiguedad[] }>;
    const rA = A.resumirAntiguedad(G.A.antiguedad, HOY), rB = A.resumirAntiguedad(G.B.antiguedad, HOY), rC = A.resumirAntiguedad(G.C.antiguedad, HOY);
    console.log(`     conteos · cliente A: +60 = ${A.textoCelda(rA.mas60) || '—'} | 30–60 = ${A.textoCelda(rA.de30a60) || '—'} | menos de 30 = ${A.textoCelda(rA.reciente) || '—'} | desde ${A.textoHace(rA.diasMasVieja)}`);
    console.log(`     conteos · cliente B: +60 = ${A.textoCelda(rB.mas60) || '—'} | 30–60 = ${A.textoCelda(rB.de30a60) || '—'} | menos de 30 = ${A.textoCelda(rB.reciente) || '—'} | desde ${A.textoHace(rB.diasMasVieja)}`);
    console.log(`     conteos · cliente C: +60 = ${A.textoCelda(rC.mas60) || '—'} | 30–60 = ${A.textoCelda(rC.de30a60) || '—'} | menos de 30 = ${A.textoCelda(rC.reciente) || '—'} | desde ${A.textoHace(rC.diasMasVieja)}`);
    ok(rA.mas60.pruebas === 3 && rA.mas60.monto === 900 && rA.mas60.sinTarifa === 1 && A.textoCelda(rA.mas60) === '3 · Q900 (+1 sin tarifa)', `cliente A · «+60 días»: las de 61 y 90 días y la que no tiene fecha de resultado (ingreso hace 70), más 1 sin tarifa → «${A.textoCelda(rA.mas60)}»`);
    ok(rA.de30a60.pruebas === 4 && rA.de30a60.monto === 1200 && rA.de30a60.sinTarifa === 0, `cliente A · «30–60 días»: las de 30, 45 y 60 días y la de 45 que está en un detalle → «${A.textoCelda(rA.de30a60)}»`);
    ok(rA.reciente.pruebas === 2 && rA.reciente.monto === 600, `cliente A · menos de 30 días (10 y 29): «${A.textoCelda(rA.reciente)}», quedan solo en «Listos»`);
    ok(rA.masVieja === hace(90) && rA.diasMasVieja === 90, `cliente A · «Desde»: ${rA.masVieja} (${A.textoHace(rA.diasMasVieja)})`);
    const gA = grupoDe(CL.A.nit);
    ok(gA?.listos === 8 && gA?.sin_tarifa === 1 && Number(gA?.en_detalle) === 1 && rA.mas60.pruebas + rA.de30a60.pruebas + rA.reciente.pruebas === gA.listos + 1, `cliente A · el grupo no cambia: listos ${gA?.listos}, sin tarifa ${gA?.sin_tarifa}, en detalle ${gA?.en_detalle}; la antigüedad suma además la prueba del detalle (9 con tarifa)`);
    ok(rB.atrasadas === 0 && rB.reciente.pruebas === 2 && grupoDe(CL.B.nit)?.listos === 2, 'cliente B · todo reciente (5 y 20 días): no está atrasado');
    ok(!grupoDe(CL.C.nit) && rC.mas60.pruebas === 1 && rC.mas60.monto === 300 && rC.diasMasVieja === 75 && (R.antiguedad ?? []).some(a => a.nit_resuelto === CL.C.nit && Number(a.en_detalle) === 1), 'cliente C · todo lo listo está en un detalle sin facturar: no sale en los grupos de la cola, pero su antigüedad sí cuenta (75 días)');
    // filtro, orden, KPI y CSV sobre lo que devolvió la base
    const tres = [G.B, G.C, G.A];
    const filtrados = tres.filter(x => A.esAtrasado(x, HOY)).map(x => x.nombre);
    ok(filtrados.length === 2 && !filtrados.includes(CL.B.nombre), `filtro «Atrasados (+30 días)»: de los 3 clientes quedan ${filtrados.length} (A y C)`);
    const ord = A.ordenarPorAtraso(tres, HOY).map(x => x.nombre);
    ok(ord.join() === [CL.A.nombre, CL.C.nombre, CL.B.nombre].join(), 'orden por defecto: A (90 días), C (75 días) y después B');
    const kp = A.kpiAtrasados(tres, HOY);
    ok(kp.clientes === 2 && kp.pruebas === 9 && kp.monto === 2400, `KPI: ${kp.clientes} clientes · ${kp.pruebas} pruebas · Q${kp.monto} sin IVA (la sin tarifa cuenta en cantidad, no en monto)`);
    const cv = A.csvAtrasados(tres, HOY);
    const [cabecera, ...lin] = cv.csv.split('\n');
    const mesesEsperados = [...new Set([90, 70, 61, 60, 45, 30, 29, 10, 75].map(n => hace(n).slice(0, 7)))].sort();
    const colsA = lin[0].split(','), nMes = cv.meses.length;
    const pruebasPorMes = cv.meses.map((_, i) => Number(colsA[2 + i * 2])), montoPorMes = cv.meses.map((_, i) => Number(colsA[3 + i * 2]));
    console.log(`     CSV · ${cabecera}`);
    console.log(`     CSV · cliente A: ${cv.meses.map((m, i) => `${A.etiquetaMesCorta(m)} ${pruebasPorMes[i]} · Q${montoPorMes[i]}`).join(' | ')}`);
    ok(cv.clientes === 2 && lin.length === 2 && cv.meses.join() === mesesEsperados.join() && lin[0].startsWith(`${CL.A.nombre},${CL.A.nit},`) && lin[1].startsWith(`${CL.C.nombre},${CL.C.nit},`), `CSV: ${cv.clientes} clientes (A y C; B no), columnas de ${nMes} meses calendario (${cv.meses.map(A.etiquetaMesCorta).join(', ')})`);
    ok(pruebasPorMes.reduce((s, n2) => s + n2, 0) === 10 && montoPorMes.reduce((s, n2) => s + n2, 0) === 2700 && colsA.slice(-3).join() === `${hace(90)},90,sí (1)` && lin[1].split(',').slice(-3).join() === `${hace(75)},75,no`, 'CSV · cliente A: 10 pruebas y Q2,700 repartidos por mes, fecha más vieja hace 90 días, «sí (1)» sin tarifa; cliente C: 75 días, «no»');
    // facturar saca la prueba de la antigüedad
    const idA90 = String((await comps()).find(c => c.id_externo === `${PREFIJO}A90`)!.id);
    await db.update('facturacion_componente', { situacion: 'no_cobra', estado_tarifa: 'no_aplica' }, { id: idA90 });
    const R2 = await resumen();
    const rA2 = A.resumirAntiguedad((R2.antiguedad ?? []).filter(a => a.nit_resuelto === CL.A.nit).map(a => ({ dia: (a.dia ?? '').slice(0, 10), pruebas: Number(a.pruebas), monto: Number(a.monto), sinTarifa: Number(a.sin_tarifa) })), HOY);
    ok(rA2.mas60.pruebas === 2 && rA2.mas60.monto === 600 && rA2.mas60.sinTarifa === 1, `una prueba que deja de cobrarse sale de la antigüedad («+60 días» de A: 3 → ${rA2.mas60.pruebas})`);
    await db.update('facturacion_componente', { situacion: 'cobra', estado_tarifa: 'resuelta' }, { id: idA90 });

    /* ───────────── D. Solo HIT: la capa de datos de la app ───────────── */
    if (BASE === 'hit') {
      console.log('\nD. HIT · capa de datos de la app');
      const FA = await import('../src/lib/db/facturacion-agenda');
      for (const [modo, sinRpc] of [['con la RPC', false], ['sin la RPC (consultas livianas)', true]] as const) {
        const v = await FA.vistaPorFacturar({ sinRpc });
        const vA = v.grupos.find(x => x.nit === CL.A.nit), vB = v.grupos.find(x => x.nit === CL.B.nit), vC = v.antiguedad?.soloEnDetalle.find(x => x.nit === CL.C.nit);
        const sA = A.resumirAntiguedad(vA?.antiguedad, HOY), sC = A.resumirAntiguedad(vC?.antiguedad, HOY);
        ok(!!vA && A.textoCelda(sA.mas60) === '3 · Q900 (+1 sin tarifa)' && A.textoCelda(sA.de30a60) === '4 · Q1,200' && sA.diasMasVieja === 90 && vA.listos === 8 && vA.sinTarifa === 1, `vistaPorFacturar ${modo}: cliente A con «+60 días» = ${A.textoCelda(sA.mas60)} y «30–60 días» = ${A.textoCelda(sA.de30a60)}; listos ${vA?.listos}`);
        ok(!!vB && !A.esAtrasado(vB, HOY) && !v.grupos.some(x => x.nit === CL.C.nit) && !!vC && sC.diasMasVieja === 75 && vC.enDetalle === 1, `vistaPorFacturar ${modo}: B no está atrasado; C (todo en un detalle) va aparte, solo para «Atrasados» y el CSV`);
        const todos = [...v.grupos, ...(v.antiguedad?.soloEnDetalle ?? [])];
        const mios = A.ordenarPorAtraso(todos, HOY).filter(x => NITS.includes(x.nit ?? '')).map(x => x.nit);
        const csvApp = A.csvAtrasados(todos, HOY).csv.split('\n').filter(l => NITS.some(n2 => l.includes(`,${n2},`)));
        ok(mios.join() === [CL.A.nit, CL.C.nit, CL.B.nit].join() && csvApp.length === 2, `vistaPorFacturar ${modo}: el orden deja A y C antes que B, y el CSV trae a A y C`);
      }
      const gr = await FA.getGrupo(`n-${CL.A.nit}`);
      const tramos = (gr?.expedientes ?? []).flatMap(e => e.pruebas.map(p => A.antiguedadDePrueba(p, e, HOY))).filter((x): x is NonNullable<typeof x> => !!x);
      const cuentaT = (t: string) => tramos.filter(x => x.tramo === t).length;
      ok(tramos.length === 10 && cuentaT('mas60') === 4 && cuentaT('de30a60') === 4 && cuentaT('reciente') === 2 && tramos.filter(x => x.porIngreso).length === 1, `getGrupo (detalle del cliente A): ${cuentaT('mas60')} filas en rojo, ${cuentaT('de30a60')} en ámbar, ${cuentaT('reciente')} sin marca; 1 medida desde el ingreso`);
    }
  } catch (e) {
    ok(false, `el escenario se cortó: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    if (BASE === 'hit') ok((await limpiar()) === 0, 'limpieza: HIT queda sin datos ANT (expedientes, pruebas, detalles, tarifas, mapeo)');
  }

  console.log(`\n${pass} 🟢 / ${fail} 🔴`);
  process.exit(fail ? 1 : 0);
})();
