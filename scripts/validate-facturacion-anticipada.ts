/**
 * FACTURACIÓN ANTICIPADA EN EL DETALLE (048) — validador.
 *
 *  A. Estático: la 048 (columnas, firma nueva de la RPC, solo service_role, regla única de «línea de detalle») y la app
 *     (casilla, confirmación con motivo, marca y nota en vista / PDF / link público, aviso «Anticipadas sin resultado»).
 *  B. Puro: textos del brief, regla «anticipable», línea de detalle, aviso.
 *  C. Base (datos sembrados, prefijo ANT-, cliente ficticio): 2 pruebas terminadas + pendientes de un cliente.
 *     Sin anticipar el detalle rechaza las pendientes; anticipando entran las 4 y el total suma las 4; quitar una línea
 *     anticipada limpia su marca; el link público las marca; emitir pone factura a las 4; una pendiente que termina
 *     (sync) no vuelve a la cola ni a «En proceso»; una que pasa a no_cobra sale en «Anticipadas sin resultado» con su
 *     factura; anular el detalle o liberar la factura limpia las marcas.
 *  En HIT, además: lo mismo por la capa de la app (crearDetalle → documento → aprobar → facturarDetalle).
 *
 * Uso: npx tsx scripts/validate-facturacion-anticipada.ts local
 *        (Postgres EN MEMORIA con la cadena 001 → 048: no toca HIT ni Golden. Necesita @electric-sql/pglite:
 *         `npm i --no-save @electric-sql/pglite`, o instalarlo en otra carpeta y pasarla en PGLITE_DIR.)
 *      npx tsx --conditions=react-server scripts/validate-facturacion-anticipada.ts hit [--solo-limpiar]
 *        (--conditions=react-server: en HIT además se lee el aviso por la capa de datos, que es 'server-only')
 *
 * GUARDA DE GOLDEN: este validador ESCRIBE. Solo corre con `hit` o `local` EXPLÍCITO (sin argumento no corre); con `hit`
 * las credenciales entran por la guarda común (scripts/_solo-hit.ts), que se niega si apuntan a Golden.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cargarEnvHit } from './_solo-hit';

const BASE = (process.argv[2] ?? '').toLowerCase();
if (BASE !== 'hit' && BASE !== 'local') { console.error('Este validador siembra y borra datos: pasá `hit` o `local` explícito. Nunca corre contra Golden.'); process.exit(2); }
const SOLO_LIMPIAR = process.argv.includes('--solo-limpiar');
if (BASE === 'hit') cargarEnvHit('validate-facturacion-anticipada.ts');   // solo HIT (scripts/_solo-hit.ts): credenciales de .env.hit.vercel y se niega si apuntan a Golden
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const rd = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const r2 = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;
const NIT = '99990048K', PREFIJO = 'ANT-', ACTOR = 'validador@ant.example', EMPRESA = 'ant-emp-a', APP_CLIENTE = 'antE2ECLIENTE01';
const MOTIVO = 'A solicitud del cliente, cierre de año', PRECIO = 424.11;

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
    existe: async t => { const { error } = await sb.from(t).select('*', { count: 'exact', head: true }); return error ? error.message : null; },
  };
}

/** Postgres en memoria (pglite) con los roles de Supabase y la cadena de migraciones 001 → 048. */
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
  /* ───────────── A. Estático ───────────── */
  console.log('\nA. Estático');
  const sql = rd('supabase/migrations/048_facturacion_anticipada.sql');
  const sinComentarios = sql.replace(/--.*$/gm, '');
  ok(['anticipada_en timestamptz', 'anticipada_por text', 'anticipada_motivo text'].every(c => new RegExp(`add column if not exists ${c}`).test(sql)), '048: facturacion_componente gana anticipada_en / anticipada_por / anticipada_motivo (las tres en null = no anticipada)');
  ok(/drop function if exists detalle_facturacion_crear_pruebas\(text, uuid\[\], text\);/.test(sql) && /create or replace function detalle_facturacion_crear_pruebas\(p_actor text, p_componente_ids uuid\[\], p_notas text default null, p_anticipadas uuid\[\] default '\{\}', p_motivo_anticipo text default null\)/.test(sql),
    '048: detalle_facturacion_crear_pruebas reemplaza a la anterior con p_anticipadas (y el motivo) opcionales');
  ok(/revoke all on function detalle_facturacion_crear_pruebas\(text, uuid\[\], text, uuid\[\], text\) from public, anon, authenticated/.test(sql) && /grant execute on function detalle_facturacion_crear_pruebas\(text, uuid\[\], text, uuid\[\], text\) to service_role/.test(sql), '048: la RPC nueva solo la ejecuta service_role');
  ok(/create or replace function facturacion_componente_linea\(/.test(sql) && (sql.match(/facturacion_componente_linea\(c\)/g) ?? []).length >= 4, '048: una sola regla de «línea de detalle» (cobra, o pendiente con anticipada_en) usada por totales, link público y emisión');
  ok(!/create or replace function (facturacion_componente_en_cola|facturacion_agenda_cobro_pendiente|fel_\w+|paquete_\w+|precios_mapa|facturacion_produccion_mensual)\(/.test(sql) && !/drop table|truncate/i.test(sinComentarios) && (sinComentarios.match(/drop function/gi) ?? []).length === 1,
    '048: no toca la regla de cola, FEL, paquetes ni producción; un solo drop (la firma vieja de la RPC), sin drop table / truncate');
  ok(/'facturar-por-anticipado'/.test(sql), '048: artículo de ayuda «Facturar por anticipado»');
  const gd = rd('src/components/por-facturar/grupo-detalle.tsx'), dv = rd('src/components/por-facturar/detalle-view.tsx'), di = rd('src/components/por-facturar/detalle-imprimible.tsx'), ap = rd('src/components/aprobar-detalle/aprobar-detalle-client.tsx'), pc = rd('src/components/por-facturar/por-facturar-client.tsx');
  ok(/Facturar por anticipado/.test(gd) && /data-anticipar/.test(gd) && /data-anticipar-sin-precio/.test(gd) && /textoConfirmarAnticipo/.test(gd) && /MOTIVO_ANTICIPO_SUGERIDO/.test(gd) && /facturar_agenda/.test(gd), 'pantalla: casilla «Facturar por anticipado» (con permiso), sin precio no se puede, confirmación con motivo sugerido');
  ok([dv, di, ap].every(s => /MARCA_ANTICIPADO|Anticipado/.test(s)) && [dv, di].every(s => /NOTA_ANTICIPADAS/.test(s)) && /notaAnticipadas/.test(ap), 'documento: marca «Anticipado» y nota al pie en la vista, el PDF y el link público');
  ok(/data-aviso-anticipadas/.test(pc) && /anticipadasSinResultado/.test(rd('src/app/(app)/por-facturar/page.tsx')), 'Por facturar: aviso «Anticipadas sin resultado»');

  /* ───────────── B. Puro ───────────── */
  console.log('\nB. Puro');
  const D = await import('../src/lib/facturacion-agenda/detalle');
  const M = await import('../src/lib/facturacion-agenda/mapeo');
  const A = await import('../src/lib/facturacion-agenda/anticipadas');
  const S = await import('../src/lib/facturacion-agenda/situacion');
  ok(D.textoConfirmarAnticipo(2) === '2 pruebas todavía no terminan. Se facturan hoy y no se vuelven a facturar cuando terminen.' && D.textoConfirmarAnticipo(1) === '1 prueba todavía no termina. Se factura hoy y no se vuelve a facturar cuando termine.', 'confirmación: el texto del brief (y su singular)');
  ok(D.NOTA_ANTICIPADAS === 'Procesos en curso facturados por anticipado a solicitud del cliente. Se completarán en las fechas programadas y no se volverán a facturar.' && D.MOTIVO_ANTICIPO_SUGERIDO === 'A solicitud del cliente, cierre de año' && D.MARCA_ANTICIPADO === 'Anticipado', 'nota al pie, motivo sugerido y marca: los textos del brief');
  const expVivo = { terminado: false, cancelado: false, eliminado: false, estadoTarifa: 'resuelta', statusCobroExterno: 'PENDIENTE', estatusPagoExterno: null, arranqueExcluido: false } as never;
  const pp = (x: Record<string, unknown>) => ({ servicio: 'POLIGRAFO', situacion: 'pendiente', facturaId: null, detalleId: null, cubiertaPor: null, estadoTarifa: 'resuelta', montoCalculado: PRECIO, montoAjustado: null, anticipadaEn: null, ...x }) as never;
  ok(M.pruebaAnticipable(pp({}), expVivo) && !M.pruebaAnticipable(pp({ estadoTarifa: 'sin_tarifa', montoCalculado: null }), expVivo) && !M.pruebaAnticipable(pp({ facturaId: 'f' }), expVivo) && !M.pruebaAnticipable(pp({ detalleId: 'd' }), expVivo)
    && !M.pruebaAnticipable(pp({ cubiertaPor: 'paq' }), expVivo) && !M.pruebaAnticipable(pp({ situacion: 'cobra' }), expVivo) && !M.pruebaAnticipable(pp({}), { ...(expVivo as object), cancelado: true } as never)
    && !M.pruebaAnticipable(pp({}), { ...(expVivo as object), eliminado: true } as never) && !M.pruebaAnticipable(pp({}), { ...(expVivo as object), statusCobroExterno: 'FACTURADO' } as never),
    'anticipable: pendiente con precio, sin factura / detalle / paquete, expediente vivo y con cobro pendiente; cualquier otra cosa no');
  ok(M.lineaDeDetalle(pp({ situacion: 'cobra' })) && !M.lineaDeDetalle(pp({})) && M.lineaDeDetalle(pp({ anticipadaEn: '2026-12-21T00:00:00Z' })) && !M.lineaDeDetalle(pp({ situacion: 'no_cobra', anticipadaEn: '2026-12-21T00:00:00Z' })), 'línea de detalle: cobra, o pendiente marcada por anticipado');
  ok(!M.pruebaEnCola(pp({ situacion: 'cobra', facturaId: 'f', anticipadaEn: 'x' }), expVivo) && M.pruebasPendientes({ pruebas: [pp({ facturaId: 'f', anticipadaEn: 'x' }), pp({})] } as never).length === 1,
    'una anticipada ya facturada no está en cola al terminar ni cuenta como «en proceso»');
  ok(S.estadoEnCursoLegible('EN PROCESO') === 'En proceso' && S.estadoEnCursoLegible('AGENDADO') === 'Agendado' && S.resultadoAnticipado('POLIGRAFO', 'EN PROCESO') === 'Polígrafo — en proceso (anticipado)', 'estado real de la Agenda legible («En proceso», «Agendado») y texto del renglón de la factura');
  const res = A.resumirAnticipadasSinResultado([{ componenteId: '1', idExterno: 'x', persona: 'P', servicio: 'POLIGRAFO', estadoPrueba: 'CANCELADO', motivo: '', noFactura: 'F-1', monto: PRECIO, nit: NIT, cliente: 'ANT', anticipadaEn: 'x', anticipadaMotivo: MOTIVO }, { componenteId: '2', idExterno: 'y', persona: 'Q', servicio: 'POLIGRAFO', estadoPrueba: 'DESISTE', motivo: '', noFactura: 'F-1', monto: PRECIO, nit: NIT, cliente: 'ANT', anticipadaEn: 'x', anticipadaMotivo: MOTIVO }]);
  ok(res.n === 2 && res.monto === 848.22 && res.facturas.join() === 'F-1' && A.textoAvisoAnticipadas(res, n => `Q${n.toFixed(2)}`) === 'Anticipadas sin resultado: 2 · Q848.22'
    && A.anticipadaSinResultado({ anticipadaEn: 'x', facturaId: 'f', situacion: 'no_cobra' } as never) && !A.anticipadaSinResultado({ anticipadaEn: 'x', facturaId: null, situacion: 'no_cobra' } as never) && !A.anticipadaSinResultado({ anticipadaEn: null, facturaId: 'f', situacion: 'no_cobra' } as never),
    'aviso: «Anticipadas sin resultado: N · Q…» con sus facturas; solo anticipada + facturada + no_cobra');

  /* ───────────── C. Base ───────────── */
  console.log(`\nC. ${BASE === 'hit' ? 'HIT' : 'Postgres en memoria (001 → 048)'}${SOLO_LIMPIAR ? ' (--solo-limpiar)' : ''}`);
  const db = BASE === 'hit' ? await dbHit() : await dbLocal();
  const falta048 = await db.rpc('detalle_facturacion_crear_pruebas', { p_actor: ACTOR, p_componente_ids: [], p_notas: null, p_anticipadas: [], p_motivo_anticipo: null }).then(() => 'no rechazó', e => /DETALLE_SIN_EXPEDIENTES/.test(String(e?.message ?? e)) ? null : String(e?.message ?? e));
  if (falta048) { ok(false, `la 048 NO está aplicada en ${BASE.toUpperCase()} (${falta048.slice(0, 140)}): la parte C no se puede correr`); console.log(`\n${pass} 🟢 / ${fail} 🔴`); process.exit(1); }
  ok(true, 'la 048 está aplicada: la RPC acepta p_anticipadas / p_motivo_anticipo');

  const NFS = [1, 2].map(n => `${PREFIJO}F-${n}`);
  const limpiar = async (): Promise<number> => {
    const exps = await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`);
    const eids = exps.map(e => String(e.id));
    const fids = (await db.select('facturas_clientes', { no_factura: NFS })).map(f => String(f.id));
    await db.del('factura_detalle_expediente', { no_factura: NFS });
    if (fids.length) await db.del('cobros_clientes', { factura_id: fids });
    if (eids.length) {
      const cids = (await db.select('facturacion_componente', { expediente_id: eids })).map(x => String(x.id));
      if (cids.length) { await db.del('paquete_consumo', { componente_id: cids }); await db.del('facturacion_componente_ajuste', { componente_id: cids }); }
      await db.del('facturacion_componente', { expediente_id: eids });
      await db.del('facturacion_expediente', { id: eids });
    }
    const dets = (await db.select('detalle_facturacion', { nit: NIT })).map(d => String(d.id));
    if (dets.length) await db.del('detalle_facturacion', { id: dets });   // links / envíos / aperturas caen en cascada
    await db.del('facturas_clientes', { no_factura: NFS });
    const clis = (await db.select('clientes', { airtable_id: APP_CLIENTE })).map(c => String(c.id));
    if (clis.length) { await db.del('cobranza_evento', { cliente_id: clis }); await db.del('clientes', { id: clis }); }
    return (await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`)).length + (await db.select('detalle_facturacion', { nit: NIT })).length
      + (await db.select('facturas_clientes', { no_factura: NFS })).length + (await db.select('clientes', { airtable_id: APP_CLIENTE })).length;
  };
  if (SOLO_LIMPIAR) { ok((await limpiar()) === 0, 'limpieza: 0 expedientes ANT, detalles, facturas ni cliente'); console.log(`\n${pass} 🟢 / ${fail} 🔴`); process.exit(fail ? 1 : 0); }
  await limpiar();

  try {
    const cliente = (await db.insert('clientes', [{ airtable_id: APP_CLIENTE, nombre_empresa: 'ANT CLIENTE', razon_social: 'ANT CLIENTE, S.A.', nit: NIT, activo: true }]))[0];
    const CLI = String(cliente.id);
    /** estado: lo que dice la Agenda de la prueba. `precio: false` = sin tarifa. */
    type Seed = { ext: string; estado: 'TERMINADO' | 'EN PROCESO' | 'AGENDADO' | 'CANCELADO'; precio?: boolean };
    const situacionDe = (s: Seed) => s.estado === 'TERMINADO' ? 'cobra' : s.estado === 'CANCELADO' ? 'no_cobra' : 'pendiente';
    const filaExp = (s: Seed) => ({ fuente: 'agenda', id_externo: `${PREFIJO}${s.ext}`, empresa_id_externo: EMPRESA, empresa_nombre_externo: 'ANT CLIENTE', nit_resuelto: NIT, cliente_id: CLI, persona: `PERSONA ${s.ext}`, puesto: 'Puesto', solicitante: 'RRHH', tipo_prueba: 'POLIGRAFO', categoria_prueba: 'PRE EMPLEO', proceso_solicitado: 'POLIGRAFO', fecha_ingreso: '2026-12-10', fecha_entrega: s.estado === 'TERMINADO' ? '2026-12-15' : null,
      status_proceso: s.estado, terminado: s.estado === 'TERMINADO', cancelado: false, eliminado: false, status_cobro_externo: 'PENDIENTE', estatus_pago_externo: null, estado_tarifa: s.precio === false ? 'sin_tarifa' : 'resuelta', tipo_cobrado: 'POLIGRAFO', monto_calculado: s.precio === false ? null : PRECIO, categoria_canon: 'PRE EMPLEO', territorio_resuelto: 'METROPOLITANA',
      actualizado_en_externo: '2026-12-20T10:00:00Z', raw: { id: `${PREFIJO}${s.ext}`, actualizadoEn: '2026-12-20T10:00:00.000Z', cobro: { statusCobro: 'PENDIENTE', estatusPago: null, numeroFactura: null, fechaFactura: null } } });
    const itemSync = (s: Seed) => ({ id_externo: `${PREFIJO}${s.ext}`, componentes: [{ servicio: 'POLIGRAFO', estado_prueba: s.estado, situacion: situacionDe(s), motivo: s.estado === 'CANCELADO' ? 'cancelado por el cliente' : 'E2E', categoria: 'PRE EMPLEO', territorio: 'METROPOLITANA', monto_calculado: s.precio === false ? null : PRECIO, estado_tarifa: s.precio === false ? 'sin_tarifa' : 'resuelta', detalle_tarifa: 'tarifa de prueba', tarifario_id: null, aprobada: true,
      fecha_resultado: s.estado === 'TERMINADO' ? '2026-12-22T15:00:00Z' : null, fecha_resultado_fuente: s.estado === 'TERMINADO' ? 'agenda' : null }] });
    const sync = (seeds: Seed[]) => db.rpc<number>('facturacion_componentes_sincronizar', { p_fuente: 'agenda', p_items: seeds.map(itemSync) });
    const exp = async (ext: string) => (await db.select('facturacion_expediente', { fuente: 'agenda', id_externo: `${PREFIJO}${ext}` }))[0];
    const comp = async (ext: string) => (await db.select('facturacion_componente', { expediente_id: String((await exp(ext)).id) }))[0];
    const cid = async (ext: string) => String((await comp(ext)).id);
    const rechaza = async (fn: () => Promise<unknown>, codigo: RegExp): Promise<string> => { try { await fn(); return 'NO RECHAZÓ'; } catch (e) { const m = e instanceof Error ? e.message : String(e); return codigo.test(m) ? 'ok' : m; } };
    const crear = (ids: string[], anticipadas: string[] = [], motivo: string | null = null) => db.rpc<Row>('detalle_facturacion_crear_pruebas', { p_actor: ACTOR, p_componente_ids: ids, p_notas: null, p_anticipadas: anticipadas, p_motivo_anticipo: motivo });
    const sinMarca = (c: Row) => c.anticipada_en === null && c.anticipada_por === null && c.anticipada_motivo === null;
    const conMarca = (c: Row) => !!c.anticipada_en && c.anticipada_por === ACTOR && c.anticipada_motivo === MOTIVO;
    const detallesVivos = async () => (await db.select('detalle_facturacion', { nit: NIT })).filter(d => d.estado !== 'anulada').length;

    // ── 1) sembrado: 2 terminadas + 2 pendientes con precio (+ 1 pendiente sin precio, + 1 pendiente para quitar)
    const seeds: Seed[] = [{ ext: 'T1', estado: 'TERMINADO' }, { ext: 'T2', estado: 'TERMINADO' }, { ext: 'P1', estado: 'EN PROCESO' }, { ext: 'P2', estado: 'AGENDADO' }, { ext: 'P3', estado: 'EN PROCESO', precio: false }, { ext: 'P4', estado: 'EN PROCESO' }];
    await db.insert('facturacion_expediente', seeds.map(filaExp)); await sync(seeds);
    const [T1, T2, P1, P2, P3, P4] = await Promise.all(['T1', 'T2', 'P1', 'P2', 'P3', 'P4'].map(cid));
    const cuatro = [T1, T2, P1, P2];
    ok((await comp('T1')).situacion === 'cobra' && (await comp('P1')).situacion === 'pendiente' && (await comp('P2')).estado_prueba === 'AGENDADO' && sinMarca(await comp('P1')), 'sembrado: 2 pruebas terminadas (cobra) y pendientes de un mismo cliente, sin marca');

    // ── 2) sin anticipar: las pendientes no entran
    const rSin = await rechaza(() => crear(cuatro), /EXPEDIENTE_NO_FACTURABLE/);
    ok(rSin === 'ok' && (await detallesVivos()) === 0 && sinMarca(await comp('P1')), `detalle SIN anticipar: rechaza las pendientes (EXPEDIENTE_NO_FACTURABLE) y no crea nada${rSin === 'ok' ? '' : ' · ' + rSin}`);
    const rMot = await rechaza(() => crear(cuatro, [P1, P2], '  '), /ANTICIPO_SIN_MOTIVO/);
    const rFuera = await rechaza(() => crear([T1, T2], [P1], MOTIVO), /ANTICIPADA_FUERA/);
    const rPrecio = await rechaza(() => crear([T1, P3], [P3], MOTIVO), /EXPEDIENTE_NO_FACTURABLE/);
    const rUna = await rechaza(() => crear(cuatro, [P1], MOTIVO), /EXPEDIENTE_NO_FACTURABLE/);
    ok(rMot === 'ok' && rFuera === 'ok' && rPrecio === 'ok' && rUna === 'ok' && (await detallesVivos()) === 0 && sinMarca(await comp('P1')) && sinMarca(await comp('P3')),
      `anticipar sin motivo → ANTICIPO_SIN_MOTIVO; marcada que no va en el detalle → ANTICIPADA_FUERA; sin precio → rechazada; una pendiente sin marcar junto a otra marcada → rechazada${[rMot, rFuera, rPrecio, rUna].every(x => x === 'ok') ? '' : ' · ' + [rMot, rFuera, rPrecio, rUna].join(' | ')}`);

    // ── 3) anticipando: entran (acá 5: las 4 + una que después se quita)
    const d = await crear([...cuatro, P4], [P1, P2, P4, T1], MOTIVO);   // T1 ya terminó: va «marcada» pero NO se anticipa
    const DID = String(d.id);
    ok(d.estado === 'borrador' && Number(d.pruebas) === 5 && r2(d.total) === 2375 && [await comp('P1'), await comp('P2'), await comp('P4')].every(conMarca) && sinMarca(await comp('T1')) && sinMarca(await comp('T2')) && String((await comp('P1')).detalle_id) === DID,
      `detalle ${d.correlativo} CON anticipar: entran 5 pruebas (Q${r2(d.total)} con IVA); las 3 pendientes quedan marcadas (cuándo, quién, motivo) en la misma transacción; una terminada marcada por error no se marca`);
    const rOtro = await rechaza(() => crear([P1], [P1], MOTIVO), /EXPEDIENTE_RESERVADO/);
    ok(rOtro === 'ok', `una anticipada no entra a otro detalle vivo (EXPEDIENTE_RESERVADO)${rOtro === 'ok' ? '' : ' · ' + rOtro}`);

    // ── 4) quitar una línea anticipada limpia su marca
    await db.rpc('detalle_facturacion_quitar_linea', { p_actor: ACTOR, p_detalle_id: DID, p_componente_id: P4, p_motivo: 'no va en este corte', p_diferir_hasta: null });
    let det = (await db.select('detalle_facturacion', { id: DID }))[0];
    const p4 = await comp('P4');
    ok(sinMarca(p4) && p4.detalle_id === null && p4.situacion === 'pendiente' && Number(det.pruebas) === 4 && r2(det.total) === 1900 && Math.abs(r2(det.subtotal) - 1696.44) <= 0.01 && conMarca(await comp('P1')),
      `quitar una línea anticipada limpia su marca y la prueba vuelve a «en proceso»; el detalle queda con 4 pruebas: Q${r2(det.subtotal)} sin IVA / Q${r2(det.total)} con IVA (suma las 4)`);

    // ── 5) link público: las anticipadas van marcadas con su estado real
    const token = createHash('sha256').update(randomBytes(32)).digest('hex');
    await db.rpc('detalle_link_emitir', { p_actor: ACTOR, p_detalle_id: DID, p_token_hash: token, p_documento_hash: 'huella-de-prueba', p_destinatarios: ['cliente@ant.example'], p_dias: 30, p_creador_ip_hash: null });
    const abierto = await db.rpc<{ estado: string; contenido?: { total: number | string; lineas: Array<{ anticipada: boolean; situacion: string; estado_prueba: string }> } }>('detalle_link_abrir', { p_token_hash: token, p_ip_hash: 'ip', p_dispositivo: 'movil', p_navegador: 'x' });
    const ls = abierto.contenido?.lineas ?? [];
    ok(ls.length === 4 && ls.filter(l => l.anticipada && l.situacion === 'pendiente').length === 2 && ls.filter(l => !l.anticipada && l.situacion === 'cobra').length === 2 && ls.some(l => l.anticipada && l.estado_prueba === 'AGENDADO') && r2(abierto.contenido?.total) === 1900,
      'link público: 4 líneas, 2 marcadas «anticipada» con su estado real de la Agenda (EN PROCESO / AGENDADO); el total incluye las 4');
    await db.update('detalle_facturacion', { estado: 'aprobada', aprobada_en: '2026-12-21T00:00:00Z', aprobado_por: 'Cliente ANT', aprobado_canal: 'correo' }, { id: DID });

    // ── 6) emitir: las 4 quedan con factura
    const [F1, F2] = NFS;
    const emitir = async (nf: string, ids: string[]) => {
      const cs = await db.select('facturacion_componente', { id: ids });
      const sub = r2(cs.reduce((s, c) => s + Number(c.monto_ajustado ?? c.monto_calculado ?? 0), 0)), total = r2(sub * 1.12);
      return db.rpc<Row>('facturacion_agenda_emitir', { p_actor: ACTOR, p_factura: { no_factura: nf, cliente_id: CLI, fecha_emision: '2026-12-21', writeback_estado: 'pendiente' },
        p_lineas: [{ airtable_id: `ant${nf.replace(/\W/g, '')}${Date.now()}`, centro_costo_id: null, total, iva: r2(total - sub), subtotal: sub }],
        p_detalle: cs.map(c => ({ componente_id: c.id, tipo_prueba: c.servicio, categoria: 'PRE EMPLEO', territorio: 'METROPOLITANA', monto: Number(c.monto_ajustado ?? c.monto_calculado) })) });
    };
    const rP4 = await rechaza(() => emitir(F2, [P4]), /./);
    ok(rP4 !== 'NO RECHAZÓ' && (await comp('P4')).factura_id === null, 'emitir una pendiente SIN marca de anticipada sigue rechazado');
    const f = await emitir(F1, cuatro);
    await db.update('detalle_facturacion', { estado: 'facturada', no_factura: F1, factura_app_id: f.factura_app_id, facturado_en: '2026-12-21T12:00:00Z' }, { id: DID });
    const tras = await db.select('facturacion_componente', { id: cuatro });
    const eP1 = await exp('P1'), eT1 = await exp('T1');
    ok(tras.length === 4 && tras.every(c => !!c.factura_id && c.no_factura === F1 && !!c.facturado_en && c.facturado_por === ACTOR) && (await db.select('factura_detalle_expediente', { no_factura: F1 })).length === 4
      && eP1.no_factura === F1 && !!eP1.factura_id && eT1.no_factura === F1 && eP1.writeback_estado === eT1.writeback_estado,
      `emitir ${F1}: las 4 pruebas (2 terminadas + 2 anticipadas) quedan con factura_id / no_factura / facturado_*; 4 renglones; los expedientes anticipados quedan facturados y con el mismo aviso a la Agenda que los terminados (${eP1.writeback_estado})`);

    // ── 7) En proceso: una anticipada facturada ya no cuenta
    const enProceso = async () => (await db.selectLike('facturacion_componente', 'id_externo', `${PREFIJO}%`)).filter(c => c.situacion === 'pendiente' && c.factura_id === null).map(c => String(c.id)).sort();
    ok((await enProceso()).join() === [P3, P4].sort().join(), 'En proceso (pendiente y sin factura): quedan solo las 2 no facturadas; las 2 anticipadas ya facturadas no cuentan');

    // ── 8) la pendiente termina (sync): se actualiza y NO vuelve a la cola
    await sync([{ ext: 'P1', estado: 'TERMINADO' }, { ext: 'P2', estado: 'AGENDADO' }]);
    const p1 = await comp('P1');
    const rCola = await rechaza(() => crear([P1]), /EXPEDIENTE_RESERVADO|EXPEDIENTE_NO_FACTURABLE/);
    ok(p1.situacion === 'cobra' && p1.estado_prueba === 'TERMINADO' && !!p1.fecha_resultado && p1.no_factura === F1 && !!p1.factura_id && String(p1.detalle_id) === DID && conMarca(p1) && r2(p1.monto_calculado) === PRECIO && rCola === 'ok',
      `la anticipada termina (sync): situación «cobra» y fecha de resultado al día, conserva factura ${F1}, detalle y marca; NO vuelve a Por facturar${rCola === 'ok' ? '' : ' · ' + rCola}`);
    const eP1b = await exp('P1');
    ok(eP1b.no_factura === F1 && !!eP1b.factura_id, 'su expediente sigue facturado tras el sync');

    // ── 9) la otra pasa a no_cobra: sale en «Anticipadas sin resultado»
    await sync([{ ext: 'P2', estado: 'CANCELADO' }]);
    const p2 = await comp('P2');
    const sinRes = (await db.selectLike('facturacion_componente', 'id_externo', `${PREFIJO}%`)).filter(c => c.situacion === 'no_cobra' && !!c.anticipada_en && !!c.factura_id);
    ok(p2.situacion === 'no_cobra' && p2.no_factura === F1 && !!p2.factura_id && conMarca(p2) && sinRes.length === 1 && String(sinRes[0].id) === P2 && sinRes[0].no_factura === F1,
      `la anticipada pasa a no_cobra (sync): conserva la factura y aparece en «Anticipadas sin resultado: 1 · Q${PRECIO}» con la factura ${F1} (solo aviso; no se genera ningún documento)`);
    ok((await db.select('facturas_clientes', { no_factura: NFS })).length === 1 && (await detallesVivos()) === 1, 'no se creó ninguna factura ni detalle extra');
    if (BASE === 'hit') {
      try {
        const { anticipadasSinResultado } = await import('../src/lib/db/facturacion-agenda');
        const r = await anticipadasSinResultado();
        const mias = r.filas.filter(x => x.noFactura === F1);
        ok(mias.length === 1 && mias[0].componenteId === P2 && mias[0].monto === PRECIO && mias[0].nit === NIT && r.facturas.includes(F1), `capa de datos (HIT): anticipadasSinResultado() trae la prueba con su factura y monto (total en HIT: ${r.n})`);
      } catch (e) { ok(false, `capa de datos (HIT): ${e instanceof Error ? e.message.slice(0, 160) : e} — corré con --conditions=react-server`); }
    }

    // ── 10) anular / refacturar la factura libera y limpia las marcas
    await db.update('facturas_clientes', { estado: 'ANULADO' }, { no_factura: F1 });
    const lib = await db.rpc<{ pruebas: number }>('facturacion_agenda_liberar_factura', { p_actor: ACTOR, p_no_factura: F1, p_motivo: 'validador' });
    const libres = await db.select('facturacion_componente', { id: cuatro });
    ok(Number(lib.pruebas) === 4 && libres.every(c => c.factura_id === null && c.detalle_id === null && sinMarca(c)), 'anular la factura libera las 4 pruebas y limpia la marca de anticipada');

    // ── 11) anular un detalle con anticipadas limpia las marcas
    const d2 = await crear([P4], [P4], MOTIVO);
    const antes = conMarca(await comp('P4'));
    await db.rpc('detalle_facturacion_anular', { p_actor: ACTOR, p_id: String(d2.id), p_motivo: 'validador' });
    const p4b = await comp('P4');
    ok(antes && sinMarca(p4b) && p4b.detalle_id === null, 'anular un detalle con anticipadas limpia sus marcas (la prueba vuelve a «en proceso»)');
    det = (await db.select('detalle_facturacion', { id: DID }))[0];
    ok(det.estado === 'anulada_por_factura', 'el detalle facturado quedó cerrado por la anulación (044 sin cambios)');

    // ── 12) solo HIT: lo mismo por la capa de la app (crearDetalle → documento → enviada → aprobada → facturarDetalle)
    if (BASE === 'hit') {
      try {
        const DET = await import('../src/lib/db/detalle-facturacion');
        await sync([{ ext: 'P1', estado: 'EN PROCESO' }]);   // liberada: vuelve a estar en proceso
        const sinAnt = await DET.crearDetalle({ componenteIds: [T1, T2, P1, P4] }, ACTOR);
        ok(!sinAnt.ok, `app: crearDetalle SIN anticipar rechaza las pendientes (${sinAnt.ok ? 'NO RECHAZÓ' : sinAnt.error.slice(0, 90)})`);
        const c = await DET.crearDetalle({ componenteIds: [T1, T2, P1, P4], anticipadas: [P1, P4], motivoAnticipo: MOTIVO }, ACTOR);
        if (!c.ok) throw new Error(`crearDetalle: ${c.error}`);
        const g = await DET.getDetalle(c.detalle.id);
        const antL = g?.documento.incluidas.filter(l => l.anticipada) ?? [];
        ok(!!g && g.documento.incluidas.length === 4 && g.documento.anticipadas === 2 && antL.length === 2 && antL.every(l => l.enCurso && l.estadoEnCurso === 'En proceso') && g.documento.total === 1900 && g.documento.faltantes.length === 0,
          `app: documento del detalle ${c.detalle.correlativo}: 4 líneas incluidas, 2 «Anticipado» con su estado real («En proceso»), total Q${g?.documento.total} (suma las 4)`);
        const en = await DET.marcarEnviada(c.detalle.id, ACTOR), apr = en.ok ? await DET.marcarAprobada(c.detalle.id, { aprobadoPor: 'Cliente ANT', canal: 'correo' }, ACTOR) : en;
        if (!apr.ok) throw new Error(`enviar / aprobar: ${apr.error}`);
        const cc = g!.centros.find(x => /poligraf/i.test(x.nombre))?.id ?? g!.centros[0].id;
        const fe = await DET.facturarDetalle(c.detalle.id, { noFactura: F2, fechaEmision: new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10) /* hoy en Guatemala */, centroPorTipo: { POLIGRAFO: cc } }, ACTOR);
        if (!fe.ok) throw new Error(`facturarDetalle: ${fe.error}`);
        const cs = await db.select('facturacion_componente', { id: [T1, T2, P1, P4] });
        const reng = await db.select('factura_detalle_expediente', { no_factura: F2 });
        const rAnt = reng.filter(x => [P1, P4].includes(String(x.componente_id))).map(x => String(x.resultado));
        ok(fe.detalle.estado === 'facturada' && fe.total === 1900 && cs.length === 4 && cs.every(x => x.no_factura === F2 && !!x.factura_id) && reng.length === 4 && rAnt.length === 2 && rAnt.every(x => /en proceso \(anticipado\)/.test(x)),
          `app: facturarDetalle emite ${F2} por Q${fe.total} con las 4 pruebas; los 2 renglones anticipados dicen «${rAnt[0] ?? ''}» (aviso a la Agenda: ${fe.writeback.estado})`);
        const eP = await exp('P1');
        ok(eP.no_factura === F2 && !!eP.factura_id && eP.writeback_estado === (await exp('T1')).writeback_estado, 'app: el expediente anticipado queda facturado, con el mismo estado de aviso a la Agenda que el terminado');
      } catch (e) { ok(false, `capa de la app (HIT): ${e instanceof Error ? e.message.slice(0, 220) : e}`); }
    }
  } catch (e) {
    ok(false, `error inesperado: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    const quedan = await limpiar();
    ok(quedan === 0, `limpieza: no queda nada sembrado (${quedan})`);
  }
  console.log(`\n${pass} 🟢 / ${fail} 🔴`);
  process.exit(fail ? 1 : 0);
})();
