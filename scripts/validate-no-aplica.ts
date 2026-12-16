/**
 * «NO APLICA TARIFA» EN POR FACTURAR · AGENDA (045) — validador.
 *
 *  A. Estático: la 045 (columna, tabla con RLS e índice único parcial, CHECK del expediente, RPC del tarifario, ayuda
 *     idempotente; no toca la cola, los grupos, En proceso ni cobro_pendiente) y la app (acciones con permiso, pantallas).
 *  B. Puro: lookup con fila «no aplica» (matriz, por territorio, único; Q0 sigue siendo «sin tarifa»), precedencia del
 *     intermediario sobre el pagador y al revés; mapeo con marca por prueba vigente, con marca revertida y con fila del
 *     tarifario; el FEE de un socio cancelado; el expediente entero «no aplica».
 *  C. Base (datos sembrados, prefijo NAP-): el FEE de un expediente de prueba sale de `sin_tarifa`, el grupo baja su
 *     conteo «Falta tarifa» y Deshacer lo devuelve; la regla del tarifario hace lo mismo para todo el cliente; candados
 *     de la tabla (motivo corto, marca vigente repetida, re-marcar después de deshacer); bitácora del tarifario.
 *     El camino es el de la app: marca / tarifario → clasificarExpediente (puro) → facturacion_componentes_sincronizar
 *     → facturacion_agenda_resumen.
 *  D. Solo HIT: lo mismo por la capa de datos de la app (marcarNoAplicaPrueba, deshacerNoAplicaPrueba,
 *     «Aplicar a todo este cliente», marcarNoAplicaTarifa, getGrupo).
 *
 * Uso: npx tsx scripts/validate-no-aplica.ts hit [--solo-limpiar | --sin-hit]
 *        (--sin-hit corre solo A y B: no toca ninguna base)
 *      npx tsx scripts/validate-no-aplica.ts local
 *        (A, B y C contra un Postgres EN MEMORIA con la cadena 001 → 045 aplicada: no toca HIT ni Golden. Necesita
 *         @electric-sql/pglite, que no es dependencia del repo: instalarlo en otra carpeta y pasarla en PGLITE_DIR.)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cargarEnvHit } from './_solo-hit';
import type { ExpedienteAgenda } from '../src/lib/facturacion-agenda/tipos';
import type { Tarifa } from '../src/lib/tarifario/lookup';

const BASE = (process.argv[2] ?? '').toLowerCase();
if (BASE !== 'hit' && BASE !== 'local') { console.error(`⛔ validate-no-aplica.ts siembra datos: solo corre contra HIT (hit) o contra un Postgres en memoria (local), nunca contra Golden. Recibí «${BASE}». Uso: npx tsx scripts/validate-no-aplica.ts hit | local`); process.exit(2); }
const SOLO_LIMPIAR = process.argv.includes('--solo-limpiar'), SIN_HIT = process.argv.includes('--sin-hit');
if (BASE === 'hit') cargarEnvHit('validate-no-aplica.ts');   // solo HIT (scripts/_solo-hit.ts)
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const rd = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const NIT = '99990045K', NIT_INT = '99990046K', PREFIJO = 'NAP-', ACTOR = 'validador@nap.example', EMPRESA = 'nap-emp-a';
const FEE = 'FEE VISITA SOCIO CANCELADO';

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

/** Postgres en memoria (pglite) con los roles de Supabase y la cadena de migraciones 001 → 045. */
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
  const L = await import('../src/lib/tarifario/lookup');
  const M = await import('../src/lib/facturacion-agenda/mapeo');
  const T = await import('../src/lib/facturacion-agenda/tipos');

  /* ───────────── A. Estático ───────────── */
  console.log('\nA. Estático');
  const sql = rd('supabase/migrations/045_no_aplica_tarifa.sql');
  const sinComentarios = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  ok(/alter table tarifario add column if not exists no_aplica boolean not null default false;/.test(sql), '045: tarifario.no_aplica boolean not null default false');
  ok(/create table if not exists facturacion_prueba_no_aplica \(/.test(sql) && /motivo\s+text not null check \(length\(trim\(motivo\)\) >= 5\)/.test(sql) && /id_externo\s+text not null/.test(sql) && /servicio\s+text not null/.test(sql) && /creado_por\s+text not null/.test(sql) && /revertido_por\s+text/.test(sql) && /revertido_en\s+timestamptz/.test(sql),
    '045: facturacion_prueba_no_aplica con motivo obligatorio (≥ 5), quién la creó y quién / cuándo la revirtió');
  ok(/create unique index if not exists uq_prueba_no_aplica_vigente on facturacion_prueba_no_aplica \(id_externo, servicio\) where revertido_en is null;/.test(sql), '045: índice único parcial (id_externo, servicio) where revertido_en is null');
  ok(/alter table facturacion_prueba_no_aplica enable row level security;/.test(sql) && /revoke all on table facturacion_prueba_no_aplica from public, anon, authenticated;/.test(sql) && /grant all on table facturacion_prueba_no_aplica to service_role;/.test(sql), '045: RLS como las demás (solo service_role)');
  ok(/check \(estado_tarifa in \('resuelta', 'sin_tarifa', 'cliente_sin_mapear', 'excluido_psicometrica', 'excluido_no_factura', 'no_aplica'\)\);/.test(sql), "045: el CHECK de facturacion_expediente.estado_tarifa admite 'no_aplica'");
  ok(/v_no_aplica\n?\s*\)\n\s*returning id/.test(sql) && /no_aplica\s+= case when p_patch \? 'no_aplica'/.test(sql), '045: tarifario_insertar y tarifario_actualizar escriben no_aplica (escriben por lista de columnas)');
  ok(/'no_aplica', 'vuelve_a_cobrar'\)\);/.test(sql) && /new\.monto is distinct from old\.monto and new\.no_aplica is not distinct from old\.no_aplica/.test(sql), '045: la bitácora registra «no aplica» / «vuelve a cobrarse» y el paso a 0 no cuenta como cambio de precio');
  ok(!/facturacion_agenda_cobro_pendiente\s*\(|function facturacion_agenda_resumen|function facturacion_componente_en_cola|function facturacion_componentes_sincronizar|function facturacion_produccion/.test(sinComentarios), '045: no redefine la cola, los grupos, el sync, producción ni cobro_pendiente (ya filtran por situacion = cobra)');
  ok(!/\b(truncate|delete from|drop table|drop function|begin;|commit;)\b/i.test(sinComentarios) && !/update tarifario\b(?! set\n)/i.test(sinComentarios.replace(/update tarifario set\n/g, '')), '045: sin cambios de datos de negocio (sin delete / truncate / drop de tablas; ninguna fila del tarifario cambia)');
  ok(/contenido not like '%\*\*Falta tarifa vs\. No aplica:\*\*%'/.test(sql), '045: ayuda «Falta tarifa vs. No aplica», idempotente');
  const lookup = rd('src/lib/tarifario/lookup.ts'), mapeo = rd('src/lib/facturacion-agenda/mapeo.ts');
  ok(/if \(sinTarifa\) return \{ estado: 'sin_tarifa'/.test(lookup) && /está en Q0: sin tarifa definida \(no es gratis\)/.test(lookup), 'lookup: Q0 sigue devolviendo «sin tarifa definida (no es gratis)»');
  ok(/estado: 'no_aplica'; nit: string; tarifa: Tarifa; mensaje: string/.test(lookup), 'lookup: estado nuevo `no_aplica` (ni `sin_tarifa` ni `ok`)');
  ok(/const marcada = porMarca\(d\);\n\s*if \(marcada\) return marcada;\n\s*const p = precioDe\(d\.servicio\);/.test(mapeo), 'mapeo: la marca por prueba se lee antes que el tarifario');
  const acciones = rd('src/app/(app)/por-facturar/actions.ts'), accTar = rd('src/app/(app)/tarifario/actions.ts');
  ok(/export async function marcarNoAplicaAction[\s\S]{0,200}autorizar\('facturar_agenda'\)[\s\S]{0,400}autorizar\('catalogos'\)/.test(acciones) && /export async function deshacerNoAplicaAction[\s\S]{0,160}autorizar\('facturar_agenda'\)/.test(acciones), 'acciones de Por facturar: facturar_agenda; «todo el cliente» exige además catalogos');
  ok(/export async function marcarNoAplicaTarifaAction[\s\S]{0,160}autorizar\('catalogos'\)/.test(accTar), 'acción del Tarifario: el mismo permiso que edita el tarifario (catalogos)');
  const escr = rd('src/lib/db/no-aplica-acciones.ts');
  ok(/c\.factura_id\) return/.test(escr) && /DETALLE_LIBRE/.test(escr) && /reclasificar\(\{ idsExternos: \[c\.id_externo\] \}\)/.test(escr) && !/\.delete\(/.test(escr) && /revertido_por: actor, revertido_en:/.test(escr),
    'capa de datos: rechaza facturada / en detalle vigente, re-resuelve el expediente al momento y deshacer no borra');
  ok(!/facturacion_componente'\)\s*\.(insert|update|upsert)/.test(escr), 'la marca NO se guarda en facturacion_componente (el sync la borraría)');
  const grupo = rd('src/components/por-facturar/grupo-detalle.tsx'), tabla = rd('src/components/tarifario/tarifas-tabla.tsx'), form = rd('src/components/tarifario/tarifa-form.tsx');
  ok(/NoAplicaBoton/.test(grupo) && /NoAplicaPill/.test(grupo) && /no se cobra · no aplica tarifa/.test(grupo) && /data-pill-no-aplica/.test(rd('src/components/por-facturar/no-aplica.tsx')), 'Por facturar: botón «No aplica», pill gris con Deshacer y «no se cobra · no aplica tarifa»');
  ok(/No se cobra \(no aplica\)/.test(form) && /noAplica \? \(/.test(form) && /data-etiqueta-no-aplica/.test(tabla) && /No se cobra \(no aplica\)/.test(tabla), 'Tarifario: interruptor «No se cobra (no aplica)» (esconde el monto) y etiqueta «No aplica» en el listado');

  /* ───────────── B. Puro ───────────── */
  console.log('\nB. Puro');
  let n = 0;
  const tar = (nit: string, tipoPrueba: string, categoria: string, territorio: string, monto: number, extra: Partial<Tarifa> = {}): Tarifa => ({ id: `t${++n}`, nit, razonSocial: 'NAP CLIENTE', tipoPrueba, categoria, territorio, monto, anio: '2026', aprobadoPor: 'cfo', aprobadoEn: '2026-01-01T00:00:00Z', activo: true, ...extra });
  const NA = { noAplica: true };
  // lookup
  const tFee = [tar(NIT, FEE, 'UNICA', 'METROPOLITANA', 0, NA), tar(NIT, FEE, 'UNICA', 'DEPARTAMENTAL', 0, NA), tar(NIT, 'POLIGRAFO', 'PRE EMPLEO', 'METROPOLITANA', 300), tar(NIT, 'POLIGRAFO', 'PRE EMPLEO', 'DEPARTAMENTAL', 300), tar(NIT, 'SOCIOECONOMICO', 'PRE EMPLEO', 'METROPOLITANA', 0), tar(NIT, 'SOCIOECONOMICO', 'PRE EMPLEO', 'DEPARTAMENTAL', 0)];
  const r1 = L.resolverTarifa(tFee, { nit: NIT, tipoPrueba: FEE, categoria: '', territorio: 'METROPOLITANA' });
  const r1b = L.resolverTarifa(tFee, { nit: NIT, tipoPrueba: FEE, categoria: '' });
  ok(r1.estado === 'no_aplica' && r1b.estado === 'no_aplica', `lookup: fila «no aplica» del FEE → estado no_aplica, con territorio y sin territorio (${r1.estado} / ${r1b.estado})`);
  const r2q = L.resolverTarifa(tFee, { nit: NIT, tipoPrueba: 'SOCIOECONOMICO', categoria: 'PRE EMPLEO', territorio: 'METROPOLITANA' });
  ok(r2q.estado === 'sin_tarifa' && /no es gratis/.test(r2q.mensaje), 'lookup: una fila en Q0 SIN la marca sigue siendo «sin tarifa definida (no es gratis)»');
  const r3 = L.resolverTarifa(tFee, { nit: NIT, tipoPrueba: 'POLIGRAFO', categoria: 'PRE EMPLEO', territorio: 'METROPOLITANA' });
  ok(r3.estado === 'ok' && r3.monto === 300, 'lookup: los demás servicios del cliente se siguen cobrando igual');
  const tMonto = [tar(NIT, 'POLIGRAFO', 'RUTINA', 'METROPOLITANA', 450, NA), tar(NIT, 'POLIGRAFO', 'RUTINA', 'DEPARTAMENTAL', 450, NA)];
  ok(L.resolverTarifa(tMonto, { nit: NIT, tipoPrueba: 'POLIGRAFO', categoria: 'RUTINA', territorio: 'DEPARTAMENTAL' }).estado === 'no_aplica', 'lookup: con no_aplica el monto de la fila se ignora (aunque no esté en 0)');
  const tMixto = [tar(NIT, 'POLIGRAFO', 'RUTINA', 'METROPOLITANA', 0, NA), tar(NIT, 'POLIGRAFO', 'RUTINA', 'DEPARTAMENTAL', 320)];
  const mx = [L.resolverTarifa(tMixto, { nit: NIT, tipoPrueba: 'POLIGRAFO', categoria: 'RUTINA', territorio: 'METROPOLITANA' }), L.resolverTarifa(tMixto, { nit: NIT, tipoPrueba: 'POLIGRAFO', categoria: 'RUTINA', territorio: 'DEPARTAMENTAL' }), L.resolverTarifa(tMixto, { nit: NIT, tipoPrueba: 'POLIGRAFO', categoria: 'RUTINA' })];
  ok(mx[0].estado === 'no_aplica' && mx[1].estado === 'ok' && mx[2].estado === 'ambigua', `lookup: «no aplica» solo en un territorio → ese no se cobra, el otro sí, y sin territorio pide indicarlo (${mx.map(x => x.estado).join(' / ')})`);
  const tUnico = [tar(NIT, 'INFORNET', 'UNICA', 'UNICA', 0, NA), tar(NIT, 'INFORNET', 'PRE EMPLEO', 'METROPOLITANA', 90)];
  ok(L.resolverTarifa(tUnico, { nit: NIT, tipoPrueba: 'INFORNET', categoria: '' }).estado === 'no_aplica', 'lookup: en un servicio de precio único la fila «no aplica» gana sobre una fila vieja con precio');
  ok(L.resolverTarifa([tar(NIT, FEE, 'UNICA', 'METROPOLITANA', 0, { ...NA, activo: false })], { nit: NIT, tipoPrueba: FEE, categoria: '' }).estado !== 'no_aplica', 'lookup: una fila «no aplica» INACTIVA no cuenta');
  ok(L.sinTarifaDefinida(tFee[4]) && !L.sinTarifaDefinida(tFee[0]) && L.esNoAplica(tFee[0]), 'una fila «no aplica» no se cuenta como «sin tarifa (Q0)» en el tarifario');

  // mapeo
  const exp = (id: string, o: Partial<ExpedienteAgenda> = {}): ExpedienteAgenda => ({ id, nombre: 'CANDIDATO NAP', empresa: { id: EMPRESA, nombre: 'NAP CLIENTE' }, tipoPrueba: 'SOCIOECONOMICO', categoriaPrueba: 'PRE EMPLEO', deptoVisita: 'GUATEMALA', procesoSolicitado: 'SOLO SOCIOECONOMICO', statusProceso: 'SOCIO CANCELADO VISITA REALIZADA', estadoSocio: 'SOCIO CANCELADO VISITA REALIZADA', terminado: true, cancelado: false, fechaIngreso: '2026-12-01', cobro: {}, ...o });
  const ctx = (tarifas: Tarifa[], extra: Partial<Parameters<typeof M.clasificarExpediente>[1]> = {}) => ({ nitPorEmpresa: new Map([[EMPRESA, NIT]]), tarifas, ...extra });
  const tSinFee = [tar(NIT, 'POLIGRAFO', 'PRE EMPLEO', 'METROPOLITANA', 300), tar(NIT, 'POLIGRAFO', 'PRE EMPLEO', 'DEPARTAMENTAL', 300), tar(NIT, 'SOCIOECONOMICO', 'PRE EMPLEO', 'METROPOLITANA', 375), tar(NIT, 'SOCIOECONOMICO', 'PRE EMPLEO', 'DEPARTAMENTAL', 375)];
  const c0 = M.clasificarExpediente(exp('X1'), ctx(tSinFee));
  ok(c0.pruebas.length === 1 && c0.pruebas[0].servicio === FEE && c0.pruebas[0].situacion === 'cobra' && c0.pruebas[0].estadoTarifa === 'sin_tarifa', 'antes: el FEE de un socio cancelado, sin tarifa cargada, queda cobra + sin_tarifa («Falta tarifa»)');
  const marca = new Map([[M.claveNoAplica('X1', FEE), { motivo: 'no se le cobra el socio cancelado', usuario: 'cfo@nap.example' }]]);
  const c1 = M.clasificarExpediente(exp('X1'), ctx(tSinFee, { noAplicaPrueba: marca }));
  ok(c1.pruebas[0].situacion === 'no_cobra' && c1.pruebas[0].estadoTarifa === 'no_aplica' && c1.pruebas[0].motivo === 'no aplica: no se le cobra el socio cancelado (cfo@nap.example)' && c1.pruebas[0].monto === null && c1.pruebas[0].tarifarioId === null,
    `marca por prueba vigente: no_cobra + no_aplica, motivo «${c1.pruebas[0].motivo}»`);
  ok(c1.estado === 'no_aplica' && c1.monto === null, 'el expediente cuya única prueba no aplica queda `no_aplica` (no `sin_tarifa`)');
  const c1b = M.clasificarExpediente(exp('X2'), ctx(tSinFee, { noAplicaPrueba: marca }));
  ok(c1b.pruebas[0].estadoTarifa === 'sin_tarifa' && c1b.pruebas[0].situacion === 'cobra', 'la marca es de UNA prueba: otro expediente del mismo cliente sigue en «Falta tarifa»');
  const c1c = M.clasificarExpediente(exp('X1'), ctx(tSinFee, { noAplicaPrueba: new Map() }));
  ok(c1c.pruebas[0].estadoTarifa === 'sin_tarifa' && c1c.pruebas[0].situacion === 'cobra' && M.firmaPruebas(c1c.pruebas) === M.firmaPruebas(c0.pruebas) && M.firmaPruebas(c1.pruebas) !== M.firmaPruebas(c0.pruebas), 'marca revertida (ya no viaja en el contexto): la prueba vuelve a cobra + sin_tarifa, y la huella cambia en los dos sentidos');
  const tConRegla = [...tSinFee, tar(NIT, FEE, 'UNICA', 'METROPOLITANA', 0, NA), tar(NIT, FEE, 'UNICA', 'DEPARTAMENTAL', 0, NA)];
  const c2 = M.clasificarExpediente(exp('X3'), ctx(tConRegla));
  ok(c2.pruebas[0].situacion === 'no_cobra' && c2.pruebas[0].estadoTarifa === 'no_aplica' && c2.pruebas[0].motivo === 'no aplica tarifa: acuerdo con el cliente (tarifario)' && c2.pruebas[0].tarifarioId === tConRegla[4].id,
    `fila del tarifario: no_cobra + no_aplica, motivo «${c2.pruebas[0].motivo}», ligada a la fila que decidió`);
  // la marca por prueba se lee antes que el tarifario (aunque el tarifario tenga precio)
  const tFeePrecio = [...tSinFee, tar(NIT, FEE, 'UNICA', 'METROPOLITANA', 125), tar(NIT, FEE, 'UNICA', 'DEPARTAMENTAL', 125)];
  const c3 = M.clasificarExpediente(exp('X1'), ctx(tFeePrecio, { noAplicaPrueba: marca })), c3b = M.clasificarExpediente(exp('X2'), ctx(tFeePrecio, { noAplicaPrueba: marca }));
  ok(c3.pruebas[0].estadoTarifa === 'no_aplica' && c3b.pruebas[0].estadoTarifa === 'resuelta' && c3b.pruebas[0].monto === 125, 'la marca por prueba gana aunque el cliente tenga precio para el servicio; a los demás candidatos se les cobra');
  // un COMPLETO en un registro: una prueba no aplica, la otra se cobra
  const completo = exp('X4', { tipoPrueba: 'POLIGRAFO, SOCIOECONOMICO', procesoSolicitado: 'COMPLETO', statusProceso: 'TERMINADO', estadoPoligrafo: 'APROBO', estadoSocio: 'SOCIO-COMPLETO' });
  const c4 = M.clasificarExpediente(completo, ctx(tSinFee, { noAplicaPrueba: new Map([[M.claveNoAplica('X4', 'SOCIOECONOMICO'), { motivo: 'cortesía del socio', usuario: 'cfo' }]]) }));
  const p4 = Object.fromEntries(c4.pruebas.map(p => [p.servicio, p]));
  ok(p4.POLIGRAFO.situacion === 'cobra' && p4.POLIGRAFO.monto === 300 && p4.SOCIOECONOMICO.estadoTarifa === 'no_aplica' && p4.SOCIOECONOMICO.situacion === 'no_cobra', 'en un completo, marcar el socio no toca el polígrafo: uno no aplica, el otro se cobra a su tarifa');
  // intermediario (041): manda la fila del intermediario; si no tiene, la del pagador
  const tInt = new Map([[EMPRESA, { nit: NIT_INT, nombre: 'INTERMEDIARIO NAP' }]]);
  const poli = exp('X5', { tipoPrueba: 'POLIGRAFO', procesoSolicitado: 'SOLO POLIGRAFO', statusProceso: 'APROBO', estadoPoligrafo: 'APROBO', estadoSocio: null });
  const tIntNA = [...tSinFee, tar(NIT_INT, 'POLIGRAFO', 'PRE EMPLEO', 'METROPOLITANA', 0, NA), tar(NIT_INT, 'POLIGRAFO', 'PRE EMPLEO', 'DEPARTAMENTAL', 0, NA)];
  const c5 = M.clasificarExpediente(poli, ctx(tIntNA, { tarifaIntermediario: tInt }));
  ok(c5.pruebas[0].estadoTarifa === 'no_aplica' && c5.pruebas[0].tarifarioId === tIntNA[4].id && /intermediario/i.test(c5.pruebas[0].detalleTarifa), 'precedencia: la fila «no aplica» del INTERMEDIARIO gana sobre el precio del pagador (300)');
  const tPagNA = [tar(NIT, 'POLIGRAFO', 'PRE EMPLEO', 'METROPOLITANA', 0, NA), tar(NIT, 'POLIGRAFO', 'PRE EMPLEO', 'DEPARTAMENTAL', 0, NA), tar(NIT_INT, 'SOCIOECONOMICO', 'PRE EMPLEO', 'METROPOLITANA', 350)];
  const c6 = M.clasificarExpediente(poli, ctx(tPagNA, { tarifaIntermediario: tInt }));
  ok(c6.pruebas[0].estadoTarifa === 'no_aplica' && c6.pruebas[0].tarifarioId === tPagNA[0].id, 'precedencia al revés: el intermediario no tiene fila para el servicio → manda la «no aplica» del PAGADOR');
  const tIntPrecio = [...tPagNA, tar(NIT_INT, 'POLIGRAFO', 'PRE EMPLEO', 'METROPOLITANA', 280), tar(NIT_INT, 'POLIGRAFO', 'PRE EMPLEO', 'DEPARTAMENTAL', 280)];
  const c7 = M.clasificarExpediente(poli, ctx(tIntPrecio, { tarifaIntermediario: tInt }));
  ok(c7.pruebas[0].estadoTarifa === 'resuelta' && c7.pruebas[0].monto === 280, 'y si el intermediario tiene precio, se cobra su precio aunque el pagador diga «no aplica» (gana en el nivel donde está)');
  // cola
  const enCola = (c: ReturnType<typeof M.clasificarExpediente>) => M.pruebasEnCola({ terminado: true, cancelado: false, eliminado: false, estadoTarifa: c.estado, statusCobroExterno: null, estatusPagoExterno: null, arranqueExcluido: false, pruebas: c.pruebas.map((p, i) => ({ id: String(i), expedienteId: 'e', idExterno: 'x', servicio: p.servicio, estadoPrueba: p.estadoPrueba, situacion: p.situacion, motivo: p.motivo, categoria: p.categoria, territorio: p.territorio, montoCalculado: p.monto, estadoTarifa: p.estadoTarifa, detalleTarifa: p.detalleTarifa, tarifarioId: p.tarifarioId, aprobada: p.aprobada, detalleId: null, facturaId: null, noFactura: null, facturadoEn: null, facturadoPor: null, fechaResultado: p.fechaResultado, fechaResultadoFuente: p.fechaResultadoFuente })) }).length;
  ok(enCola(c0) === 1 && enCola(c1) === 0 && enCola(c2) === 0, 'la prueba «no aplica» sale de la cola (antes 1 en cola; con marca 0; con regla del tarifario 0)');
  ok(T.ETIQUETA_ESTADO_TARIFA.no_aplica === 'No aplica (no se cobra)' && !T.ESTADOS_EXCLUIDOS.includes('no_aplica'), 'tipos: estado nuevo con su etiqueta; no es un estado «excluido» del expediente');

  if (SIN_HIT) { console.log(`\n${pass} 🟢 / ${fail} 🔴 (sin base: solo A y B)`); process.exit(fail ? 1 : 0); }

  /* ───────────── C. Base ───────────── */
  console.log(`\nC. ${BASE === 'hit' ? 'HIT' : 'Postgres en memoria (001 → 045)'}${SOLO_LIMPIAR ? ' (--solo-limpiar)' : ''}`);
  const db = BASE === 'hit' ? await dbHit() : await dbLocal();
  const falta = await db.existe('facturacion_prueba_no_aplica');
  if (falta) { ok(false, `la 045 NO está aplicada en ${BASE.toUpperCase()} (facturacion_prueba_no_aplica: ${falta}): las partes C y D no se pueden correr`); console.log(`\n${pass} 🟢 / ${fail} 🔴`); process.exit(1); }

  const limpiar = async (): Promise<number> => {
    const exps = await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`);
    const eids = exps.map(e => String(e.id));
    if (eids.length) { await db.del('facturacion_componente', { expediente_id: eids }); await db.del('facturacion_expediente', { id: eids }); }
    for (const m of await db.selectLike('facturacion_prueba_no_aplica', 'id_externo', `${PREFIJO}%`)) await db.del('facturacion_prueba_no_aplica', { id: String(m.id) });
    await db.del('tarifario', { nit: [NIT, NIT_INT] });   // el historial cae en cascada
    await db.del('cliente_externo', { empresa_id_externo: EMPRESA });
    return (await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`)).length + (await db.selectLike('facturacion_prueba_no_aplica', 'id_externo', `${PREFIJO}%`)).length + (await db.select('tarifario', { nit: [NIT, NIT_INT] })).length + (await db.select('cliente_externo', { empresa_id_externo: EMPRESA })).length;
  };
  if (SOLO_LIMPIAR) { ok((await limpiar()) === 0, 'limpieza: 0 expedientes NAP, marcas, tarifas ni mapeo'); console.log(`\n${pass} 🟢 / ${fail} 🔴`); process.exit(fail ? 1 : 0); }
  await limpiar();

  try {
    // ── sembrado: un cliente con tarifa de polígrafo y socio pero SIN tarifa del FEE; 3 socios cancelados con visita (FEE) y 1 polígrafo
    await db.insert('cliente_externo', [{ fuente: 'agenda', empresa_id_externo: EMPRESA, empresa_nombre_externo: 'NAP CLIENTE', nit: NIT, activo: true, creado_por: ACTOR }]);
    const idTar = async (tipo: string, cat: string, ter: string, monto: number, noAplica = false) => String(await db.rpc('tarifario_insertar', { p_actor: ACTOR, p_motivo: noAplica ? 'No aplica (no se cobra): validador' : '', p_fila: { nit: NIT, razon_social: 'NAP CLIENTE', tipo_prueba: tipo, categoria: cat, territorio: ter, monto, anio: '2026', activo: true, ...(noAplica ? { no_aplica: true } : {}) } }));
    for (const ter of ['METROPOLITANA', 'DEPARTAMENTAL']) { await idTar('POLIGRAFO', 'PRE EMPLEO', ter, 300); await idTar('SOCIOECONOMICO', 'PRE EMPLEO', ter, 375); }
    const RAW: ExpedienteAgenda[] = [exp(`${PREFIJO}F1`, { nombre: 'FEE UNO NAP' }), exp(`${PREFIJO}F2`, { nombre: 'FEE DOS NAP' }), exp(`${PREFIJO}F3`, { nombre: 'FEE TRES NAP' }),
      exp(`${PREFIJO}P1`, { nombre: 'POLI NAP', tipoPrueba: 'POLIGRAFO', procesoSolicitado: 'SOLO POLIGRAFO', statusProceso: 'APROBO', estadoPoligrafo: 'APROBO', estadoSocio: null })];
    const tarifasDb = async (): Promise<Tarifa[]> => (await db.select('tarifario', { nit: [NIT, NIT_INT] })).map(r => ({ id: String(r.id), nit: String(r.nit), razonSocial: String(r.razon_social ?? ''), tipoPrueba: String(r.tipo_prueba), categoria: String(r.categoria), territorio: String(r.territorio), monto: Number(r.monto), anio: String(r.anio ?? ''), aprobadoPor: String(r.aprobado_por ?? ''), aprobadoEn: (r.aprobado_en as string | null) ?? null, activo: r.activo === true, noAplica: r.no_aplica === true }));
    const marcasDb = async () => new Map((await db.selectLike('facturacion_prueba_no_aplica', 'id_externo', `${PREFIJO}%`)).filter(m => !m.revertido_en).map(m => [M.claveNoAplica(String(m.id_externo), String(m.servicio)), { motivo: String(m.motivo), usuario: String(m.creado_por) }]));
    /** El camino de la app (procesarExpedientes) sin PostgREST: contexto desde la base → clasificar (puro) → upsert del expediente → sync de las pruebas. */
    const resolver = async (): Promise<void> => {
      const c = ctx(await tarifasDb(), { noAplicaPrueba: await marcasDb() });
      for (const raw of RAW) {
        const cl = M.clasificarExpediente(raw, c);
        const fila = { fuente: 'agenda', id_externo: raw.id, empresa_id_externo: EMPRESA, empresa_nombre_externo: 'NAP CLIENTE', nit_resuelto: cl.nit, persona: raw.nombre, tipo_prueba: raw.tipoPrueba, categoria_prueba: 'PRE EMPLEO', proceso_solicitado: raw.procesoSolicitado, depto_visita: raw.deptoVisita, status_proceso: raw.statusProceso, terminado: true, cancelado: false, eliminado: false, fecha_ingreso: raw.fechaIngreso, monto_calculado: cl.monto, estado_tarifa: cl.estado, detalle_tarifa: cl.detalle, estado_poligrafo: raw.estadoPoligrafo ?? null, estado_socio: raw.estadoSocio ?? null, pruebas_firma: M.firmaPruebas(cl.pruebas), raw };
        const ya = await db.select('facturacion_expediente', { id_externo: raw.id });
        if (ya.length) await db.update('facturacion_expediente', { estado_tarifa: fila.estado_tarifa, monto_calculado: fila.monto_calculado, detalle_tarifa: fila.detalle_tarifa, pruebas_firma: fila.pruebas_firma }, { id_externo: raw.id }); else await db.insert('facturacion_expediente', [fila]);
        await db.rpc('facturacion_componentes_sincronizar', { p_fuente: 'agenda', p_items: [{ id_externo: raw.id, componentes: cl.pruebas.map(p => ({ servicio: p.servicio, estado_prueba: p.estadoPrueba, situacion: p.situacion, motivo: p.motivo, categoria: p.categoria, territorio: p.territorio, monto_calculado: p.monto, estado_tarifa: p.estadoTarifa, detalle_tarifa: p.detalleTarifa, tarifario_id: p.tarifarioId, aprobada: p.aprobada, fecha_resultado: p.fechaResultado, fecha_resultado_fuente: p.fechaResultadoFuente })) }] });
      }
    };
    const pruebas = async () => { const eids = (await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`)).map(e => String(e.id)); return db.select('facturacion_componente', { expediente_id: eids }); };
    const cuenta = async () => { const ps = await pruebas(); return { sinTarifa: ps.filter(p => p.estado_tarifa === 'sin_tarifa' && p.situacion === 'cobra').length, noAplica: ps.filter(p => p.estado_tarifa === 'no_aplica' && p.situacion === 'no_cobra').length, total: ps.length }; };
    const grupo = async (): Promise<{ listos: number; sin_tarifa: number } | null> => { const r = await db.rpc<{ grupos: Array<{ nit_resuelto: string; listos: number; sin_tarifa: number }> }>('facturacion_agenda_resumen', { p_fuente: 'agenda' }); const g = (typeof r === 'string' ? JSON.parse(r) : r).grupos.find((x: { nit_resuelto: string }) => x.nit_resuelto === NIT); return g ? { listos: Number(g.listos), sin_tarifa: Number(g.sin_tarifa) } : null; };
    const fallo = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return ''; } catch (e) { return e instanceof Error ? e.message : String(e); } };
    const prueba = async (ext: string) => (await pruebas()).find(p => p.id_externo === `${PREFIJO}${ext}`)!;

    await resolver();
    const a0 = await cuenta(), g0 = await grupo();
    ok(a0.total === 4 && a0.sinTarifa === 3 && a0.noAplica === 0 && g0?.sin_tarifa === 3 && g0?.listos === 1, `sembrado: 4 pruebas; 3 FEE en «Falta tarifa» y 1 polígrafo listo (grupo: sin_tarifa ${g0?.sin_tarifa}, listos ${g0?.listos})`);

    // 1) marca por prueba: el FEE de F1 sale de sin_tarifa y el grupo baja su conteo
    const e1 = await fallo(() => db.insert('facturacion_prueba_no_aplica', [{ id_externo: `${PREFIJO}F1`, servicio: FEE, motivo: 'no', creado_por: ACTOR }]));
    ok(/check|motivo/i.test(e1), 'la base rechaza un motivo de menos de 5 letras');
    await db.insert('facturacion_prueba_no_aplica', [{ id_externo: `${PREFIJO}F1`, servicio: FEE, motivo: 'no se le cobra el socio cancelado', creado_por: ACTOR }]);
    const e2 = await fallo(() => db.insert('facturacion_prueba_no_aplica', [{ id_externo: `${PREFIJO}F1`, servicio: FEE, motivo: 'otra vez la misma', creado_por: ACTOR }]));
    ok(/uq_prueba_no_aplica_vigente|duplicate/i.test(e2), 'la base rechaza una segunda marca vigente de la misma prueba (índice único parcial)');
    await resolver();
    const a1 = await cuenta(), g1 = await grupo(), pF1 = await prueba('F1');
    ok(a1.sinTarifa === 2 && a1.noAplica === 1 && pF1.situacion === 'no_cobra' && pF1.estado_tarifa === 'no_aplica' && pF1.motivo === `no aplica: no se le cobra el socio cancelado (${ACTOR})`, `MARCAR: el FEE de un expediente sale de sin_tarifa (3 → ${a1.sinTarifa}) y queda no_cobra + no_aplica con su motivo`);
    ok(g1?.sin_tarifa === 2 && g1?.listos === 1, `el grupo baja su conteo «Falta tarifa» (3 → ${g1?.sin_tarifa}); lo listo no cambia (${g1?.listos})`);
    const eF1 = (await db.select('facturacion_expediente', { id_externo: `${PREFIJO}F1` }))[0];
    ok(eF1.estado_tarifa === 'no_aplica', "el expediente acepta estado_tarifa = 'no_aplica' (CHECK de la 045)");

    // 2) deshacer: no borra, llena revertido_*; la prueba vuelve
    const marcaF1 = (await db.selectLike('facturacion_prueba_no_aplica', 'id_externo', `${PREFIJO}F1`))[0];
    await db.update('facturacion_prueba_no_aplica', { revertido_por: ACTOR, revertido_en: new Date().toISOString() }, { id: String(marcaF1.id) });
    await resolver();
    const a2 = await cuenta(), g2 = await grupo(), pF1b = await prueba('F1');
    ok(a2.sinTarifa === 3 && a2.noAplica === 0 && g2?.sin_tarifa === 3 && pF1b.situacion === 'cobra' && pF1b.estado_tarifa === 'sin_tarifa', `DESHACER: la prueba vuelve a «Falta tarifa» (${a1.sinTarifa} → ${a2.sinTarifa}) y el grupo vuelve a ${g2?.sin_tarifa}`);
    ok((await db.selectLike('facturacion_prueba_no_aplica', 'id_externo', `${PREFIJO}F1`)).length === 1, 'deshacer no borra la marca: queda con quién y cuándo la revirtió');
    await db.insert('facturacion_prueba_no_aplica', [{ id_externo: `${PREFIJO}F1`, servicio: FEE, motivo: 'se vuelve a marcar', creado_por: ACTOR }]);
    ok((await db.selectLike('facturacion_prueba_no_aplica', 'id_externo', `${PREFIJO}F1`)).length === 2, 'después de deshacer se puede volver a marcar la misma prueba (el índice único es solo de las vigentes)');
    await db.update('facturacion_prueba_no_aplica', { revertido_por: ACTOR, revertido_en: new Date().toISOString() }, { id_externo: `${PREFIJO}F1`, motivo: 'se vuelve a marcar' });

    // 3) regla del tarifario: todo el cliente para el servicio
    const idsFee = [await idTar(FEE, 'UNICA', 'METROPOLITANA', 0, true), await idTar(FEE, 'UNICA', 'DEPARTAMENTAL', 0, true)];
    await resolver();
    const a3 = await cuenta(), g3 = await grupo(), pF2 = await prueba('F2');
    ok(a3.sinTarifa === 0 && a3.noAplica === 3 && pF2.motivo === 'no aplica tarifa: acuerdo con el cliente (tarifario)' && idsFee.includes(String(pF2.tarifario_id)), `REGLA DEL TARIFARIO: los 3 FEE del cliente salen de «Falta tarifa» (3 → ${a3.sinTarifa}) con motivo «${pF2.motivo}»`);
    ok(g3?.sin_tarifa === 0 && g3?.listos === 1, `el grupo queda sin «Falta tarifa» (${g3?.sin_tarifa}) y con su polígrafo listo (${g3?.listos})`);
    const histAlta = await db.select('tarifario_historial', { tarifario_id: idsFee[0] });
    ok(histAlta.some(h => h.accion === 'alta') && histAlta.some(h => h.accion === 'no_aplica' && h.usuario === ACTOR), 'bitácora del tarifario: el alta de una fila «no aplica» deja el renglón «no_aplica» con quién');
    // volver a cobrar: la fila queda en Q0 = sin tarifa definida
    await db.rpc('tarifario_actualizar', { p_actor: ACTOR, p_motivo: 'vuelve a cobrarse', p_ids: idsFee, p_patch: { no_aplica: false } });
    await resolver();
    const a4 = await cuenta();
    const histVuelve = await db.select('tarifario_historial', { tarifario_id: idsFee[0] });
    ok(a4.sinTarifa === 3 && a4.noAplica === 0 && histVuelve.some(h => h.accion === 'vuelve_a_cobrar'), `apagar la regla: los FEE vuelven a «Falta tarifa» (${a4.sinTarifa}); la fila queda en Q0 = sin tarifa definida, no gratis`);
    // una fila con precio que pasa a «no aplica»: monto 0, y NO se registra como cambio de precio
    const idPoli = String((await db.select('tarifario', { nit: NIT, tipo_prueba: 'POLIGRAFO', territorio: 'METROPOLITANA' }))[0].id);
    await db.rpc('tarifario_actualizar', { p_actor: ACTOR, p_motivo: 'cortesía', p_ids: [idPoli], p_patch: { no_aplica: true, monto: 0 } });
    const filaPoli = (await db.select('tarifario', { id: idPoli }))[0], histPoli = await db.select('tarifario_historial', { tarifario_id: idPoli });
    ok(filaPoli.no_aplica === true && Number(filaPoli.monto) === 0 && histPoli.some(h => h.accion === 'no_aplica' && Number(h.monto_anterior) === 300) && !histPoli.some(h => h.accion === 'cambio_precio'), 'una fila con precio que pasa a «no aplica»: el monto se guarda en 0 y la bitácora dice «no aplica» (antes Q300), no «cambio de precio»');
    await db.rpc('tarifario_actualizar', { p_actor: ACTOR, p_motivo: '', p_ids: [idPoli], p_patch: { no_aplica: false, monto: 300 } });

    /* ───────────── D. Solo HIT: la capa de datos de la app ───────────── */
    if (BASE === 'hit') {
      console.log('\nD. HIT · capa de datos de la app');
      const NA2 = await import('../src/lib/db/no-aplica-acciones');
      const FA = await import('../src/lib/db/facturacion-agenda');
      const TA = await import('../src/lib/db/tarifario');
      const err = (r: { ok: boolean; error?: string }) => (r.ok ? '' : String(r.error));
      const idF1 = String((await prueba('F1')).id), idF2 = String((await prueba('F2')).id);
      const rCorto = await NA2.marcarNoAplicaPrueba(idF1, { motivo: 'no' }, ACTOR);
      ok(!rCorto.ok && /motivo/.test(err(rCorto)), 'la app exige el motivo (≥ 5 letras)');
      const rM = await NA2.marcarNoAplicaPrueba(idF1, { motivo: 'no se le cobra el socio cancelado' }, ACTOR);
      const d1 = await cuenta(), gd1 = await grupo();
      ok(rM.ok && rM.nivel === 'prueba' && d1.sinTarifa === 2 && d1.noAplica === 1 && gd1?.sin_tarifa === 2, `marcarNoAplicaPrueba: sale de sin_tarifa al momento, sin esperar al sync (3 → ${d1.sinTarifa}; grupo ${gd1?.sin_tarifa})${err(rM as never)}`);
      const gApp = await FA.getGrupo(`n-${NIT}`);
      const pApp = gApp?.expedientes.flatMap(e => e.pruebas).find(p => p.id === idF1);
      ok(pApp?.estadoTarifa === 'no_aplica' && pApp?.situacion === 'no_cobra' && /^no aplica: /.test(pApp?.motivo ?? ''), 'getGrupo: la pantalla recibe la prueba como «No aplica» con el motivo para el tooltip');
      const rDup = await NA2.marcarNoAplicaPrueba(idF1, { motivo: 'otra vez la misma' }, ACTOR);
      ok(!rDup.ok && /ya está marcada/.test(err(rDup)), 'marcar dos veces la misma prueba se rechaza');
      const rD = await NA2.deshacerNoAplicaPrueba(idF1, ACTOR);
      const d2 = await cuenta();
      ok(rD.ok && d2.sinTarifa === 3 && d2.noAplica === 0, `deshacerNoAplicaPrueba: vuelve a «Falta tarifa» (${d1.sinTarifa} → ${d2.sinTarifa})${err(rD as never)}`);
      const rD2 = await NA2.deshacerNoAplicaPrueba(idF1, ACTOR);
      ok(!rD2.ok && /no está marcada/.test(err(rD2)), 'deshacer una prueba sin marca se rechaza');
      const rT = await NA2.marcarNoAplicaPrueba(idF2, { motivo: 'no se le cobra el socio cancelado', todoElCliente: true }, ACTOR);
      const d3 = await cuenta();
      const marcasTodo = (await db.selectLike('facturacion_prueba_no_aplica', 'id_externo', `${PREFIJO}%`)).filter(m => !m.revertido_en).length;
      const filasFee = (await db.select('tarifario', { nit: NIT, tipo_prueba: FEE })).filter(f => f.no_aplica === true).length;
      ok(rT.ok && rT.nivel === 'cliente' && d3.sinTarifa === 0 && d3.noAplica === 3 && marcasTodo === 0 && filasFee === 2, `«Aplicar a todo este cliente»: deja la regla en el tarifario (${filasFee} filas) y NO marcas sueltas (${marcasTodo}); los 3 FEE salen de «Falta tarifa»${err(rT as never)}`);
      const rDesT = await NA2.deshacerNoAplicaPrueba(idF2, ACTOR);
      ok(!rDesT.ok && /Tarifario/.test(err(rDesT)), 'un «No aplica» que viene del tarifario no se deshace por prueba: se cambia en el Tarifario');
      const filaFee = (await db.select('tarifario', { nit: NIT, tipo_prueba: FEE }))[0];
      const rEd = await TA.editarTarifa(String(filaFee.id), { monto: 100 }, ACTOR);
      ok(!rEd.ok && /No aplica/.test(err(rEd)), 'no se le carga monto a una fila en «No aplica» sin volver a cobrarla primero');
      const rOff = await TA.marcarNoAplicaTarifa(String(filaFee.id), false, ACTOR, 'vuelve a cobrarse');
      const todas = await TA.listarTarifasPorNit(NIT);
      ok(rOff.ok && todas.find(t => t.id === String(filaFee.id))?.noAplica === false && todas.some(t => t.noAplica === true), 'marcarNoAplicaTarifa apaga la regla de una fila y getTarifario trae noAplica de cada una (rowToTarifa)');
    }
  } catch (e) {
    ok(false, `el escenario se cortó: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    if (BASE === 'hit') ok((await limpiar()) === 0, 'limpieza: HIT queda sin datos NAP (expedientes, pruebas, marcas, tarifas, mapeo)');
  }

  console.log(`\n${pass} 🟢 / ${fail} 🔴`);
  process.exit(fail ? 1 : 0);
})();
