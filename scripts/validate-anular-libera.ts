/**
 * ANULAR O REFACTURAR UNA FACTURA LIBERA SU DETALLE (044) — validador.
 *
 *  A. Estático: la 044 (estado nuevo, columnas, RPC solo service_role, sin tocar la regla de cola / FEL / tarifario /
 *     intermediarios / precio especial) y la app (anularFacturaYLiberar, acciones con permiso, pantallas, link público).
 *  B. Puro: textos del modal / toast / bitácora y el correo de aviso (detalle ya enviado marcado; nunca al cliente).
 *  C. Base (datos sembrados, prefijo ALP-): la RPC facturacion_agenda_liberar_factura — 2 expedientes / 3 pruebas vuelven
 *     a la cola y el detalle queda «anulado por factura»; idempotente; monto_ajustado conservado; tras el sync siguen en
 *     cola; el detalle cerrado no se re-amarra (se arma uno NUEVO); link público 'reemplazado'; refacturar con cobro
 *     activo libera y no toca el cobro; consumo de paquete revertido; expediente con otra factura viva queda 'parcial'.
 *  D. Solo HIT: lo mismo por la capa de la app (anularFacturaYLiberar) con un doble del API de la Agenda y correo simulado:
 *     confirmado SOLO tras volver a leer (PENDIENTE sin número) / número sin borrar → error / 409 → conflicto / sin llave → omitido; correo + evento; el correo que falla no revierte; la anulación
 *     con cobro activo sigue bloqueada.
 *
 * Uso: npx tsx scripts/validate-anular-libera.ts local
 *        (A, B y C contra un Postgres EN MEMORIA con la cadena 001 → 044: no toca HIT ni Golden. Necesita
 *         @electric-sql/pglite: `npm i --no-save @electric-sql/pglite`, o instalarlo en otra carpeta y pasarla en PGLITE_DIR.)
 *      npx tsx --conditions=react-server scripts/validate-anular-libera.ts hit [--solo-limpiar | --sin-hit]
 *        (--conditions=react-server: la parte D importa la capa de datos, que es 'server-only')
 *
 * GUARDA DE GOLDEN: este validador ESCRIBE. Solo corre con `hit` o `local` EXPLÍCITO (sin argumento no corre), solo carga
 * .env.hit.vercel y se niega si la base apuntada es la de .env.local (Golden).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const BASE = (process.argv[2] ?? '').toLowerCase();
if (BASE !== 'hit' && BASE !== 'local') { console.error('Este validador siembra y borra datos: pasá `hit` o `local` explícito. Nunca corre contra Golden.'); process.exit(2); }
const SOLO_LIMPIAR = process.argv.includes('--solo-limpiar'), SIN_HIT = process.argv.includes('--sin-hit');
const leerEnv = (archivo: string): Record<string, string> => {
  const out: Record<string, string> = {};
  let texto = ''; try { texto = fs.readFileSync(path.join(process.cwd(), archivo), 'utf8'); } catch { return out; }
  for (const line of texto.split('\n')) { const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue; const [k, ...r] = t.split('='); out[k.trim()] = r.join('=').trim().replace(/^"|"$/g, ''); }
  return out;
};
if (BASE === 'hit') {
  const hit = leerEnv('.env.hit.vercel'), golden = leerEnv('.env.local');
  const url = (e: Record<string, string>) => String(e.NEXT_PUBLIC_SUPABASE_URL ?? e.SUPABASE_URL ?? '').trim().replace(/\/$/, '');
  if (!url(hit)) { console.error('No se encontró la URL de Supabase en .env.hit.vercel.'); process.exit(2); }
  if (url(golden) && url(hit) === url(golden)) { console.error('GUARDA DE GOLDEN: .env.hit.vercel apunta a la misma base que .env.local. No se corre.'); process.exit(2); }
  for (const k of Object.keys(process.env)) if (/SUPABASE/.test(k)) delete process.env[k];   // nada heredado del shell
  Object.assign(process.env, hit);
}
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const rd = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const r2 = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;
const NIT = '99990044K', PREFIJO = 'ALP-', ACTOR = 'validador@alp.example', EMPRESA = 'alp-emp-a', APP_CLIENTE = 'alpE2ECLIENTE01', AVISAR_A = 'facturacion@alp.example';
const MOTIVO = 'Error en datos — NIT equivocado';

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

/** Postgres en memoria (pglite) con los roles de Supabase y la cadena de migraciones 001 → 044. */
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
  const sql = rd('supabase/migrations/044_anular_libera_procesos.sql');
  const sinComentarios = sql.replace(/--.*$/gm, '');
  const fnSql = (nombre: string) => { const i = sql.indexOf(`create or replace function ${nombre}(`); return i < 0 ? '' : sql.slice(i, sql.indexOf('$fn$;', i)); };
  const lib = fnSql('facturacion_agenda_liberar_factura');
  ok(/'anulada', 'anulada_por_factura'\)\)/.test(sql) && /add column if not exists anulada_por_factura text/.test(sql), '044: detalle_facturacion gana el estado anulada_por_factura y la columna anulada_por_factura (la factura que lo cerró)');
  ok(['liberado_de', 'liberado_en', 'liberado_por', 'liberacion_estado', 'liberacion_detalle', 'liberacion_en'].every(c => new RegExp(`alter table facturacion_expediente add column if not exists ${c} `).test(sql))
    && /liberacion_estado in \('pendiente', 'confirmado', 'conflicto', 'error', 'omitido', 'no_requiere'\)/.test(sql), '044: facturacion_expediente guarda de qué factura se liberó y el estado del aviso a la Agenda (pendiente / confirmado / conflicto / error / omitido / no_requiere)');
  ok(/alter table factura_detalle_expediente add column if not exists liberado_en timestamptz/.test(sql) && /add column if not exists componente_id_liberado uuid/.test(sql) && !/delete from/i.test(sinComentarios), '044: los renglones de la factura quedan como histórico (liberado_en, componente_id_liberado); no se borra nada');
  ok(/'factura_anulada', 'factura_refacturada'\)\)/.test(sql) && /'avisos_anulacion_factura', '\{"correos": \[\]\}'::jsonb/.test(sql) && /on conflict \(clave\) do nothing/.test(sql), '044: eventos factura_anulada / factura_refacturada y la lista app_config.avisos_anulacion_factura (vacía = admins; no pisa una ya configurada)');
  ok(/revoke all on function facturacion_agenda_liberar_factura\(text, text, text, text\) from anon, authenticated/.test(sql) && /grant execute on function facturacion_agenda_liberar_factura\(text, text, text, text\) to service_role/.test(sql), '044: la RPC solo la ejecuta service_role');
  ok(/FACTURA_VIVA/.test(lib) && /FACTURA_NO_EXISTE/.test(lib) && lib.indexOf('from detalle_facturacion d') < lib.indexOf('from facturacion_componente c where c.fuente = p_fuente and c.no_factura = v_nf order by c.id for update') && lib.indexOf('for update of d') > 0,
    'RPC: exige factura ANULADO / REFACTURADO y bloquea detalle → pruebas → expedientes (mismo orden que emitir / quitar línea / ajustar)');
  const updComp = lib.slice(lib.indexOf('update facturacion_componente'), lib.indexOf('-- e) expedientes'));
  ok(/factura_id = null, no_factura = null, facturado_en = null, facturado_por = null, detalle_id = null/.test(updComp) && !/monto_ajustado\s*=/.test(lib) && !/ajuste_motivo\s*=/.test(lib), 'RPC: la prueba queda sin factura ni detalle y monto_ajustado (037) NO se toca');
  ok(/set revertido_en = v_ahora/.test(lib) && /estado = 'anulada_por_factura'/.test(lib) && /'Cerrado por ' \|\| v_verbo \|\| ' de la factura ' \|\| v_nf/.test(lib) && !/delete\s+from/i.test(lib), 'RPC: revierte el consumo de paquete y cierra el detalle («Cerrado por anulación de la factura N») sin borrar');
  ok(!/create or replace function (facturacion_componente_en_cola|facturacion_agenda_cobro_pendiente|fel_\w+|facturacion_componentes_sincronizar|facturacion_agenda_emitir|facturacion_componente_ajustar|paquete_\w+|precios_mapa|facturacion_produccion_mensual)\(/.test(sql)
    && !/^\s*(begin|commit)\s*;/im.test(sql) && !/drop table|drop function|truncate/i.test(sinComentarios), '044: no toca la regla de cola, FEL (030), el sync, la emisión, el precio especial (037), los paquetes ni la producción; sin drop / truncate / begin / commit');
  ok(/v_row\.estado = 'anulada_por_factura' then return jsonb_build_object\('estado', 'reemplazado'\)/.test(fnSql('detalle_link_abrir')), '044: el link público de un detalle cerrado responde «reemplazado» antes de armar contenido (no muestra montos viejos)');
  ok(/\*\*Anular o refacturar:\*\* Anular o refacturar una factura libera su detalle: los procesos vuelven a Por facturar, se arma un detalle nuevo y se avisa por correo\./.test(sql) && /not like '%\*\*Anular o refacturar:\*\*%'/.test(sql), 'ayuda: el texto del brief, agregado una sola vez');
  const fact = rd('src/lib/db/facturas.ts'), acc = rd('src/app/(app)/facturacion/[id]/actions.ts'), libTs = rd('src/lib/db/liberar-factura.ts'), fa = rd('src/lib/db/facturacion-agenda.ts');
  ok(/export async function anularFacturaYLiberar/.test(libTs) && /const r = await anularFactura\(noFactura, motivo, motivoTipo\);\s*if \(!r\.ok \|\| writeSource\('facturacion'\) !== 'supabase'\) return r;/.test(libTs) && /liberacionError: /.test(libTs) && /await anularFacturaYLiberar\(noFactura, motivo, motivoTipo, \{ actor: permiso\.email/.test(acc) && !/import\(?\s*['"][^'"]*(liberar-factura|server-only|correo\/resend)['"]/.test(fact) && !/from ['"][^'"]*(liberar-factura|correo\/resend)['"]/.test(fact),
    'anular (acción): primero anularFactura con sus reglas de siempre; con la factura ya anulada libera; si la liberación falla la anulación queda hecha y se reporta. facturas.ts (que también importa el cliente) no arrastra módulos de servidor');
  ok(/facturacion_agenda_liberar_factura/.test(libTs) && libTs.indexOf("sb.rpc('facturacion_agenda_liberar_factura'") < libTs.indexOf('avisarLiberacionAgenda(nf') && libTs.indexOf('avisarLiberacionAgenda(nf') < libTs.indexOf('enviarCorreo(') && libTs.indexOf('enviarCorreo(') < libTs.indexOf('registrarEventoAutomatico('),
    'liberarFactura: RPC → aviso a la Agenda → correo → evento, en ese orden (el aviso y el correo no bloquean)');
  ok(/statusCobro: 'PENDIENTE', numeroFactura: null, fechaFactura: null/.test(fa) && /siActualizadoEn: si/.test(fa) && /e\.status === 409/.test(fa.slice(fa.indexOf('export async function avisarLiberacionAgenda'))) && /'omitido'/.test(fa.slice(fa.indexOf('export async function avisarLiberacionAgenda'))),
    'aviso a la Agenda: POST /lote con statusCobro PENDIENTE sin número y siActualizadoEn; 409 → conflicto; sin llave / write-back apagado → omitido');
  const aviso = fa.slice(fa.indexOf('export async function avisarLiberacionAgenda'));
  ok(aviso.indexOf('await api.lote(items)') > 0 && aviso.indexOf('await api.leerExpediente(row.id_externo)') > aviso.indexOf('await api.lote(items)') && /la Agenda no borró el número de factura/.test(aviso) && !/'confirmado', `PENDIENTE en Agenda \(\$\{r\.status\}\)`/.test(aviso)
    && aviso.indexOf("'confirmado', `PENDIENTE y sin número en la Agenda") > aviso.indexOf('const numero = String(cobro?.numeroFactura'),
    'aviso a la Agenda: el 200 de /lote no confirma; se vuelve a leer cada expediente y solo queda «confirmado» si dice PENDIENTE sin número; si el número sigue → error «la Agenda no borró el número de factura»');
  const accLib = acc.slice(acc.indexOf('export async function liberarProcesosFacturaAction'));
  ok(/liberarProcesosFacturaAction/.test(acc) && /reintentarAvisoLiberacionAction/.test(acc) && (accLib.match(/autorizar\('anular'\)/g) ?? []).length >= 2, 'acciones «Liberar procesos» y «Reintentar aviso» con el permiso anular');
  ok(/data-previa-liberacion/.test(rd('src/components/facturas/anular-factura-button.tsx')) && /data-detalle-cerrado/.test(rd('src/components/por-facturar/detalle-view.tsx')) && /data-reemplazado/.test(rd('src/components/por-facturar/detalle-imprimible.tsx')) && /reemplazado/.test(rd('src/lib/detalle-link/publico.ts')),
    'pantallas: previa en el modal de anular, detalle cerrado con su aviso, imprimible «no vigente» y link público «reemplazado»');
  ok(!/clientes?\.(correo|email)|correo_cobro|email_cobros/.test(libTs), 'el aviso nunca le escribe al cliente (liberar-factura no lee correos del cliente)');

  /* ───────────── B. Puro ───────────── */
  console.log('\nB. Puro');
  const L = await import('../src/lib/facturacion-agenda/liberacion');
  ok(L.lineaPreviaLiberacion(2, 3, 1) === 'Se liberarán 2 procesos (3 pruebas) de 1 detalle(s). Volverán a Por facturar.' && L.lineaPreviaLiberacion(1, 1, 1) === 'Se liberará 1 proceso (1 prueba) de 1 detalle(s). Volverá a Por facturar.', `modal: «${L.lineaPreviaLiberacion(2, 3, 1)}»`);
  const det = { id: 'd1', correlativo: 'DET-0084', estadoAnterior: 'facturada', cerrado: true, enviadoAlCliente: true, aprobadoPor: 'Cliente', aprobadaEn: '2026-12-01T00:00:00Z', total: 1174.4, pruebas: 3 };
  const cont = L.contarLiberacion(['confirmado', 'confirmado', 'conflicto', 'omitido', 'no_requiere', null]);
  ok(cont.confirmados === 2 && cont.conflictos === 1 && cont.omitidos === 1 && cont.noRequiere === 1 && L.sinConfirmarAgenda(cont) === 2, 'conteo del aviso: confirmados / conflicto / omitido / no_requiere; «sin confirmar» = pendientes + conflictos + errores + omitidos');
  const rl = { noFactura: 'F-1', estadoFactura: 'ANULADO' as const, clienteUuid: null, nits: [NIT], pruebas: 3, expedientes: 2, monto: 1048.58, detalles: [det], consumosRevertidos: 0, liberadoEn: null, agenda: { ...L.AVISO_AGENDA_VACIO, omitidos: 2 }, correo: { estado: 'no_enviado' as const, detalle: 'sin llave', destinatarios: [AVISAR_A] }, eventoId: null };
  const res = L.resumenLiberacion(rl);
  ok(/Se liberaron 2 procesos \(3 pruebas\) y se cerró DET-0084/.test(res.texto) && /2 omitidos\. Actualizá el cobro en la Agenda\./.test(res.texto) && /aviso no enviado \(sin llave\)/.test(res.texto) && res.atencion, `toast: «${res.texto}»`);
  const resOk = L.resumenLiberacion({ ...rl, agenda: { ...L.AVISO_AGENDA_VACIO, confirmados: 2 }, correo: { estado: 'enviado', detalle: '', destinatarios: [AVISAR_A] } });
  ok(!resOk.atencion && /2 confirmados/.test(resOk.texto) && /aviso enviado a 1 correo/.test(resOk.texto), 'toast sin pendientes: confirmados y correo enviado, sin alerta');
  const datos = { noFactura: 'F-1', estadoFactura: 'ANULADO' as const, cliente: 'ALP <b>CLIENTE</b>', nit: NIT, actor: ACTOR, motivo: MOTIVO, pruebas: 3, expedientes: 2, monto: 1048.58, detalles: [det], consumosRevertidos: 0, agenda: { ...L.AVISO_AGENDA_VACIO, confirmados: 1, conflictos: 1 }, linkPorFacturar: `https://app.example/por-facturar/n-${NIT}`, linkFactura: 'https://app.example/facturacion/x', emisor: 'Golden' };
  const c1 = L.correoAnulacion(datos), c2 = L.correoAnulacion({ ...datos, detalles: [{ ...det, enviadoAlCliente: false }] });
  ok(c1.asunto.includes('F-1') && c1.html.includes(L.AVISO_DETALLE_ENVIADO) && c1.texto.includes(L.AVISO_DETALLE_ENVIADO) && !c2.html.includes(L.AVISO_DETALLE_ENVIADO) && c1.html.includes(`/por-facturar/n-${NIT}`) && c1.html.includes('DET-0084') && c1.html.includes(MOTIVO.replace('—', '—')) && c1.html.includes(ACTOR)
    && !c1.html.includes('<b>CLIENTE</b>') && !/<img|<script|<link/i.test(c1.html), 'correo: factura, quién y motivo, detalle cerrado, enlace a Por facturar del cliente; marca «ya se le había enviado al cliente» solo si aplica; HTML escapado y sin recursos externos');
  ok(L.correosDeConfig({ correos: [' A@x.com ', 'a@x.com', 'malo', 3] }).join() === 'a@x.com' && L.correosDeConfig(null).length === 0 && L.correosDeConfig({ correos: 'x' }).length === 0, 'lista de avisos: normaliza, quita repetidos e inválidos; cualquier otra forma = vacía (→ admins)');
  const parsed = L.parseLiberacionRpc({ no_factura: 'F-1', estado_factura: 'REFACTURADO', pruebas: '3', expedientes: 2, monto: '10.005', detalles: [{ id: 'x', correlativo: 'DET-1', cerrado: true, enviado_al_cliente: true }], avisar: ['a', 'b'], no_requiere: 1 });
  ok(parsed.estadoFactura === 'REFACTURADO' && parsed.pruebas === 3 && parsed.avisar.length === 2 && parsed.detalles[0].cerrado && parsed.detalles[0].enviadoAlCliente && L.huboLiberacion(parsed) && !L.huboLiberacion(L.parseLiberacionRpc({})), 'respuesta de la RPC → resultado; una factura sin procesos de la Agenda no «liberó» nada');

  if (SIN_HIT) { console.log(`\n${pass} 🟢 / ${fail} 🔴 (sin base: solo A y B)`); process.exit(fail ? 1 : 0); }

  /* ───────────── C. Base ───────────── */
  console.log(`\nC. ${BASE === 'hit' ? 'HIT' : 'Postgres en memoria (001 → 044)'}${SOLO_LIMPIAR ? ' (--solo-limpiar)' : ''}`);
  const db = BASE === 'hit' ? await dbHit() : await dbLocal();
  const falta044 = await db.rpc('facturacion_agenda_liberar_factura', { p_actor: ACTOR, p_no_factura: `${PREFIJO}NO-EXISTE`, p_motivo: null }).then(() => 'no rechazó', e => /FACTURA_NO_EXISTE/.test(String(e?.message ?? e)) ? null : String(e?.message ?? e));
  if (falta044) { ok(false, `la 044 NO está aplicada en ${BASE.toUpperCase()} (${falta044.slice(0, 140)}): las partes C y D no se pueden correr`); console.log(`\n${pass} 🟢 / ${fail} 🔴`); process.exit(1); }
  ok(true, 'la 044 está aplicada: una factura que no existe → FACTURA_NO_EXISTE');

  const NFS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `${PREFIJO}F-${n}`);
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
    const pqs = (await db.select('paquete', { nit: NIT })).map(p => String(p.id));
    if (pqs.length) { await db.del('paquete_linea', { paquete_id: pqs }); await db.del('paquete', { id: pqs }); }
    const dets = (await db.select('detalle_facturacion', { nit: NIT })).map(d => String(d.id));
    if (dets.length) await db.del('detalle_facturacion', { id: dets });   // links / envíos / aperturas caen en cascada
    await db.del('facturas_clientes', { no_factura: NFS });
    const clis = (await db.select('clientes', { airtable_id: APP_CLIENTE })).map(c => String(c.id));
    if (clis.length) { await db.del('cobranza_evento', { cliente_id: clis }); await db.del('clientes', { id: clis }); }
    return (await db.selectLike('facturacion_expediente', 'id_externo', `${PREFIJO}%`)).length + (await db.select('detalle_facturacion', { nit: NIT })).length + (await db.select('paquete', { nit: NIT })).length
      + (await db.select('facturas_clientes', { no_factura: NFS })).length + (await db.select('clientes', { airtable_id: APP_CLIENTE })).length;
  };
  if (SOLO_LIMPIAR) { ok((await limpiar()) === 0, 'limpieza: 0 expedientes ALP, detalles, paquetes, facturas ni cliente'); console.log(`\n${pass} 🟢 / ${fail} 🔴`); process.exit(fail ? 1 : 0); }
  await limpiar();

  try {
    const cliente = (await db.insert('clientes', [{ airtable_id: APP_CLIENTE, nombre_empresa: 'ALP CLIENTE', razon_social: 'ALP CLIENTE, S.A.', nit: NIT, activo: true }]))[0];
    const CLI = String(cliente.id);
    const PRECIO: Record<string, number> = { SOCIOECONOMICO: 375, POLIGRAFO: 401.79 };
    type Seed = { ext: string; servicios: string[] };
    const filaExp = (s: Seed) => ({ fuente: 'agenda', id_externo: `${PREFIJO}${s.ext}`, empresa_id_externo: EMPRESA, empresa_nombre_externo: 'ALP CLIENTE', nit_resuelto: NIT, cliente_id: CLI, persona: `PERSONA ${s.ext}`, puesto: 'Puesto', solicitante: 'RRHH', tipo_prueba: s.servicios[0], categoria_prueba: 'PRE EMPLEO', proceso_solicitado: s.servicios.join(' + '), fecha_ingreso: '2026-10-01', fecha_entrega: '2026-10-15', status_proceso: 'TERMINADO', terminado: true, cancelado: false, eliminado: false, status_cobro_externo: 'PENDIENTE', estatus_pago_externo: null, estado_tarifa: 'resuelta', tipo_cobrado: s.servicios[0], monto_calculado: PRECIO[s.servicios[0]], categoria_canon: 'PRE EMPLEO', territorio_resuelto: 'METROPOLITANA',
      actualizado_en_externo: '2026-12-01T10:00:00Z', raw: { id: `${PREFIJO}${s.ext}`, actualizadoEn: '2026-12-01T10:00:00.000Z', cobro: { statusCobro: 'PENDIENTE', estatusPago: null, numeroFactura: null, fechaFactura: null } } });
    const itemSync = (s: Seed) => ({ id_externo: `${PREFIJO}${s.ext}`, componentes: s.servicios.map(servicio => ({ servicio, estado_prueba: 'TERMINADO', situacion: 'cobra', motivo: 'E2E', categoria: 'PRE EMPLEO', territorio: 'METROPOLITANA', monto_calculado: PRECIO[servicio], estado_tarifa: 'resuelta', detalle_tarifa: 'tarifa de prueba', tarifario_id: null, aprobada: true, fecha_resultado: '2026-10-05T15:00:00Z', fecha_resultado_fuente: 'agenda' })) });
    const sync = (seeds: Seed[]) => db.rpc<number>('facturacion_componentes_sincronizar', { p_fuente: 'agenda', p_items: seeds.map(itemSync) });
    const sembrar = async (seeds: Seed[]) => { await db.insert('facturacion_expediente', seeds.map(filaExp)); await sync(seeds); };
    const exp = async (ext: string) => (await db.select('facturacion_expediente', { fuente: 'agenda', id_externo: `${PREFIJO}${ext}` }))[0];
    const compsDe = async (ext: string) => db.select('facturacion_componente', { expediente_id: String((await exp(ext)).id) });
    const comp = async (ext: string, servicio: string) => (await compsDe(ext)).find(x => x.servicio === servicio)!;
    const cid = async (ext: string, servicio: string) => String((await comp(ext, servicio)).id);
    const rechaza = async (fn: () => Promise<unknown>, codigo: RegExp): Promise<string> => { try { await fn(); return 'NO RECHAZÓ'; } catch (e) { const m = e instanceof Error ? e.message : String(e); return codigo.test(m) ? 'ok' : m; } };
    type Lib = { no_factura: string; estado_factura: string; cliente_id: string | null; pruebas: number; expedientes: number; monto: number | string; detalles: Array<{ id: string; correlativo: string; estado_anterior: string; cerrado: boolean; enviado_al_cliente: boolean }>; detalles_cerrados: number; consumos_revertidos: number; avisar: string[]; no_requiere: number; nits: string[] };
    const liberar = (nf: string, motivo: string | null = null) => db.rpc<Lib>('facturacion_agenda_liberar_factura', { p_actor: ACTOR, p_no_factura: nf, p_motivo: motivo });
    /** Emite la factura por la RPC real (026/034) con las pruebas dadas. */
    const emitir = async (nf: string, ids: string[]) => {
      const cs = await db.select('facturacion_componente', { id: ids });
      const sub = r2(cs.reduce((s, c) => s + Number(c.monto_ajustado ?? c.monto_calculado ?? 0), 0)), total = r2(sub * 1.12);
      return db.rpc<Row>('facturacion_agenda_emitir', { p_actor: ACTOR, p_factura: { no_factura: nf, cliente_id: CLI, fecha_emision: '2026-12-08', writeback_estado: 'pendiente' },
        p_lineas: [{ airtable_id: `alp${nf.replace(/\W/g, '')}${Date.now()}`, centro_costo_id: null, total, iva: r2(total - sub), subtotal: sub }],
        p_detalle: cs.map(c => ({ componente_id: c.id, tipo_prueba: c.servicio, categoria: 'PRE EMPLEO', territorio: 'METROPOLITANA', monto: Number(c.monto_ajustado ?? c.monto_calculado) })) });
    };
    /** La Agenda confirmó el write-back: el espejo dice FACTURADO con el número (y opcionalmente PAGADO empujado por financiero). */
    const confirmarEnAgenda = async (ext: string, nf: string, pagado = false) => db.update('facturacion_expediente', { writeback_estado: 'confirmado', writeback_en: '2026-12-08T12:00:00Z', status_cobro_externo: 'FACTURADO', numero_factura_externo: nf, fecha_factura_externo: '2026-12-08',
      ...(pagado ? { estatus_pago_externo: 'PAGADO', cobro_writeback_estado: 'confirmado' } : {}),
      raw: { id: `${PREFIJO}${ext}`, actualizadoEn: '2026-12-08T12:00:00.000Z', cobro: { statusCobro: 'FACTURADO', estatusPago: pagado ? 'PAGADO' : null, numeroFactura: nf, fechaFactura: '2026-12-08' } } }, { fuente: 'agenda', id_externo: `${PREFIJO}${ext}` });
    const estadoFactura = (nf: string, estado: string) => db.update('facturas_clientes', { estado }, { no_factura: nf });
    /** Detalle enviado por link → aprobado → facturado con `nf`, como lo deja la app. */
    const detalleFacturado = async (nf: string, ids: string[], conLink: boolean) => {
      const d = await db.rpc<Row>('detalle_facturacion_crear_pruebas', { p_actor: ACTOR, p_componente_ids: ids, p_notas: null });
      const token = createHash('sha256').update(randomBytes(32)).digest('hex');
      if (conLink) await db.rpc('detalle_link_emitir', { p_actor: ACTOR, p_detalle_id: d.id, p_token_hash: token, p_documento_hash: 'huella-de-prueba', p_destinatarios: ['cliente@alp.example'], p_dias: 30, p_creador_ip_hash: null });
      await db.update('detalle_facturacion', { estado: 'aprobada', aprobada_en: '2026-12-07T00:00:00Z', aprobado_por: 'Cliente ALP', aprobado_canal: 'correo' }, { id: String(d.id) });
      const f = await emitir(nf, ids);
      await db.update('detalle_facturacion', { estado: 'facturada', no_factura: nf, factura_app_id: f.factura_app_id, facturado_en: '2026-12-08T12:00:00Z' }, { id: String(d.id) });
      return { id: String(d.id), correlativo: String(d.correlativo), token };
    };

    // ── 1) factura F-1: 2 expedientes / 3 pruebas, con detalle enviado por link y una prueba con precio especial
    const [F1, F2, F3, F4] = NFS;
    await sembrar([{ ext: 'A1', servicios: ['SOCIOECONOMICO', 'POLIGRAFO'] }, { ext: 'A2', servicios: ['POLIGRAFO'] }, { ext: 'B1', servicios: ['POLIGRAFO'] }, { ext: 'C1', servicios: ['SOCIOECONOMICO', 'POLIGRAFO'] }]);
    await db.rpc('facturacion_componente_ajustar', { p_actor: ACTOR, p_componente_id: await cid('A1', 'SOCIOECONOMICO'), p_monto_sin_iva: 245, p_motivo: 'Proceso incompleto: faltó papelería' });
    const idsF1 = [await cid('A1', 'SOCIOECONOMICO'), await cid('A1', 'POLIGRAFO'), await cid('A2', 'POLIGRAFO')];
    const D1 = await detalleFacturado(F1, idsF1, true);
    await confirmarEnAgenda('A1', F1); await confirmarEnAgenda('A2', F1, true);
    let a1 = await exp('A1');
    ok(String(a1.no_factura) === F1 && !!a1.factura_id && (await compsDe('A1')).every(c => String(c.no_factura) === F1 && String(c.detalle_id) === D1.id) && (await db.select('factura_detalle_expediente', { no_factura: F1 })).length === 3,
      `sembrado: factura ${F1} con 2 expedientes / 3 pruebas, detalle ${D1.correlativo} facturado y la Agenda en FACTURADO`);

    // ── 2) una factura viva no se libera
    const rViva = await rechaza(() => liberar(F1), /FACTURA_VIVA/);
    ok(rViva === 'ok' && (await compsDe('A1')).every(c => String(c.no_factura) === F1), `una factura EMITIDA no se libera (FACTURA_VIVA)${rViva === 'ok' ? '' : ' · ' + rViva}`);

    // ── 3) anular → liberar
    await estadoFactura(F1, 'ANULADO');
    const l1 = await liberar(F1, MOTIVO);
    ok(l1.estado_factura === 'ANULADO' && Number(l1.pruebas) === 3 && Number(l1.expedientes) === 2 && r2(l1.monto) === r2(245 + 401.79 * 2) && l1.detalles.length === 1 && l1.detalles[0].cerrado && l1.detalles[0].estado_anterior === 'facturada' && Number(l1.detalles_cerrados) === 1
      && [...l1.avisar].sort().join() === [`${PREFIJO}A1`, `${PREFIJO}A2`].join() && Number(l1.no_requiere) === 0 && l1.nits.join() === NIT && String(l1.cliente_id) === CLI,
      `anular ${F1}: la RPC libera 3 pruebas de 2 expedientes (Q${r2(l1.monto)} sin IVA), cierra 1 detalle y pide avisar a la Agenda por los 2`);
    const cs1 = [...await compsDe('A1'), ...await compsDe('A2')];
    ok(cs1.length === 3 && cs1.every(c => c.factura_id === null && c.no_factura === null && c.facturado_en === null && c.facturado_por === null && c.detalle_id === null), 'las 3 pruebas quedan sin factura_id / no_factura / facturado_en / facturado_por / detalle_id');
    const s1 = await comp('A1', 'SOCIOECONOMICO');
    ok(r2(s1.monto_ajustado) === 245 && s1.ajuste_motivo === 'Proceso incompleto: faltó papelería' && r2(s1.monto_calculado) === 375, 'precio especial (037): monto_ajustado 245.00 y su motivo se CONSERVAN');
    a1 = await exp('A1'); let a2 = await exp('A2');
    const rawA2 = (typeof a2.raw === 'string' ? JSON.parse(a2.raw) : a2.raw) as { cobro?: Record<string, unknown> };
    ok([a1, a2].every(e => e.factura_id === null && e.no_factura === null && e.facturado_en === null && e.writeback_estado === null && e.status_cobro_externo === 'PENDIENTE' && e.numero_factura_externo === null && e.fecha_factura_externo === null && e.liberado_de === F1 && e.liberado_por === ACTOR && !!e.liberado_en && e.liberacion_estado === 'pendiente')
      && a2.estatus_pago_externo === 'NO PAGADO' && a2.cobro_writeback_estado === null && a1.estatus_pago_externo === null && rawA2.cobro?.statusCobro === 'PENDIENTE' && rawA2.cobro?.numeroFactura === null && rawA2.cobro?.estatusPago === 'NO PAGADO',
      'los 2 expedientes: sin factura, cobro PENDIENTE sin número ni fecha (también en el espejo crudo), el PAGADO que empujó financiero vuelve a NO PAGADO, aviso a la Agenda «pendiente»');
    const hist = await db.select('factura_detalle_expediente', { no_factura: F1 });
    ok(hist.length === 3 && hist.every(h => !!h.liberado_en && h.liberado_por === ACTOR && h.componente_id === null && idsF1.includes(String(h.componente_id_liberado))), 'los 3 renglones de la factura quedan como histórico (liberado_en; la prueba pasa a componente_id_liberado); no se borran');
    let d1 = (await db.select('detalle_facturacion', { id: D1.id }))[0];
    const links = await db.select('detalle_facturacion_link', { detalle_id: D1.id });
    ok(d1.estado === 'anulada_por_factura' && d1.anulada_por_factura === F1 && d1.no_factura === F1 && d1.aprobado_por === 'Cliente ALP' && String(d1.motivo_anulacion) === `Cerrado por anulación de la factura ${F1} · ${MOTIVO}` && d1.anulada_por === ACTOR
      && l1.detalles[0].enviado_al_cliente === true && links.length === 1 && !!links[0].revocado_en,
      `el detalle ${D1.correlativo} NO se borra: queda «anulada_por_factura» (${d1.motivo_anulacion}), conserva quién lo aprobó y su factura; sale marcado «ya enviado al cliente» y su link queda revocado`);
    const ap = await db.rpc<{ estado: string; contenido?: unknown }>('detalle_link_abrir', { p_token_hash: D1.token, p_ip_hash: 'ip', p_dispositivo: 'movil', p_navegador: 'x' });
    ok(ap.estado === 'reemplazado' && ap.contenido === undefined, 'link público del detalle cerrado: «reemplazado», sin contenido ni montos');

    // ── 4) idempotente
    const l1b = await liberar(F1, MOTIVO);
    ok(Number(l1b.pruebas) === 0 && Number(l1b.expedientes) === 0 && Number(l1b.detalles_cerrados) === 0 && l1b.avisar.length === 0 && (await exp('A1')).liberacion_estado === 'pendiente', 'liberar dos veces: la segunda no encuentra nada (0 pruebas, 0 expedientes) y no pisa el estado del aviso');

    // ── 5) tras el sync siguen en cola, y el detalle cerrado NO se re-amarra: se arma uno nuevo
    await sync([{ ext: 'A1', servicios: ['SOCIOECONOMICO', 'POLIGRAFO'] }, { ext: 'A2', servicios: ['POLIGRAFO'] }]);
    const trasSync = [...await compsDe('A1'), ...await compsDe('A2')];
    let d2: Row | null = null; let eD2 = '';
    try { d2 = await db.rpc<Row>('detalle_facturacion_crear_pruebas', { p_actor: ACTOR, p_componente_ids: idsF1, p_notas: null }); } catch (e) { eD2 = e instanceof Error ? e.message : String(e); }
    d1 = (await db.select('detalle_facturacion', { id: D1.id }))[0];
    ok(trasSync.length === 3 && trasSync.every(c => c.factura_id === null && c.detalle_id === null) && !!d2 && String(d2.id) !== D1.id && d2.estado === 'borrador' && r2(d2.total) === 1174.4 && Number(d2.pruebas) === 3 && d1.estado === 'anulada_por_factura'
      && (await compsDe('A1')).every(c => String(c.detalle_id) === String(d2!.id)),
      `tras el sync las 3 pruebas siguen EN COLA (la regla de cola las acepta en un detalle nuevo ${d2?.correlativo ?? ''} por Q${r2(d2?.total)} con el precio especial); ${D1.correlativo} sigue cerrado y no se re-amarra${eD2 ? ' · ' + eD2 : ''}`);

    // ── 6) refacturar con cobro activo libera; el cobro no cambia; el consumo de paquete se revierte
    const idB = await cid('B1', 'POLIGRAFO');
    const f2 = await emitir(F2, [idB]);
    await db.update('facturacion_expediente', { writeback_estado: 'omitido' }, { fuente: 'agenda', id_externo: `${PREFIJO}B1` });   // este deploy no le escribió a la Agenda: ella sigue en PENDIENTE
    const pq = (await db.insert('paquete', [{ nit: NIT, nombre: 'ALP paquete', fecha_inicio: '2026-10-01', estado: 'activo', creado_por: ACTOR, retroactivo_confirmado: true }]))[0];
    const plin = (await db.insert('paquete_linea', [{ paquete_id: pq.id, servicio: 'POLIGRAFO', categoria: 'PRE EMPLEO', cantidad: 5, precio_unitario: 350 }]))[0];
    await db.insert('paquete_consumo', [{ paquete_linea_id: plin.id, componente_id: idB, fecha: '2026-10-06T00:00:00Z', creado_por: ACTOR }]);
    await db.insert('cobros_clientes', [{ factura_id: f2.factura_id, monto_cobrado: 450, monto_cobro_gtq: 450, fecha_cobro: '2026-12-10', estado_cobro: 'Activo', metodo: 'Transferencia', estado: 'Pendiente' }]);
    await estadoFactura(F2, 'REFACTURADO');
    const l2 = await liberar(F2, 'Refacturación — el cliente pide dividir la factura');
    const b1 = await exp('B1'), cb = await comp('B1', 'POLIGRAFO');
    const consumo = (await db.select('paquete_consumo', { componente_id: idB }))[0], cobro = (await db.select('cobros_clientes', { factura_id: String(f2.factura_id) }))[0];
    ok(l2.estado_factura === 'REFACTURADO' && Number(l2.pruebas) === 1 && Number(l2.expedientes) === 1 && l2.detalles.length === 0 && cb.factura_id === null && cb.no_factura === null && b1.factura_id === null && b1.liberado_de === F2,
      `refacturar ${F2} con un cobro activo: libera igual (1 prueba / 1 expediente)`);
    ok(cobro.estado_cobro === 'Activo' && r2(cobro.monto_cobrado) === 450, 'el cobro de la factura refacturada no cambia (sigue Activo por Q450.00)');
    ok(Number(l2.consumos_revertidos) === 1 && !!consumo.revertido_en && /refacturación de la factura/.test(String(consumo.motivo_reversion)), `el consumo de paquete de esa prueba queda revertido («${consumo.motivo_reversion}»): la unidad vuelve al paquete`);
    ok(l2.avisar.length === 0 && Number(l2.no_requiere) === 1 && b1.liberacion_estado === 'no_requiere' && b1.status_cobro_externo === 'PENDIENTE', 'si la Agenda ya lo tenía pendiente (nunca se le escribió), no hay aviso que mandar: «no_requiere»');

    // ── 7) expediente con dos facturas: anular una deja la otra viva («parcial»)
    const idCs = await cid('C1', 'SOCIOECONOMICO'), idCp = await cid('C1', 'POLIGRAFO');
    await emitir(F3, [idCs]); await emitir(F4, [idCp]);
    await estadoFactura(F3, 'ANULADA');
    const l3 = await liberar(F3);
    const c1e = await exp('C1'), cS = await comp('C1', 'SOCIOECONOMICO'), cP = await comp('C1', 'POLIGRAFO');
    ok(Number(l3.pruebas) === 1 && cS.factura_id === null && String(cP.no_factura) === F4 && !!cP.factura_id && c1e.factura_id === null && String(c1e.no_factura) === F4 && c1e.writeback_estado === 'parcial' && /sigue facturada una prueba/.test(String(c1e.writeback_detalle)),
      `expediente con dos facturas: anular ${F3} libera solo su prueba; la de ${F4} sigue facturada y el expediente queda «parcial»`);

    /* ───────────── D. Capa de la app (solo HIT) ───────────── */
    if (BASE === 'hit') {
      console.log('\nD. HIT · capa de la app (anularFacturaYLiberar) con un doble del API de la Agenda y correo simulado');
      process.env.EMPRESA_SLUG ||= 'golden'; process.env.CORREO_MOCK = '1';
      const { anularFacturaYLiberar: anularFactura } = await import('../src/lib/db/liberar-factura');
      const { crearAgendaApi } = await import('../src/lib/facturacion-agenda/agenda-api');
      const { ultimosMock } = await import('../src/lib/correo/resend');
      const recibidos: Array<{ url: string; method: string; body: { items?: Array<Record<string, unknown>> } | null }> = [];
      /** `leer`: lo que la Agenda devuelve al volver a leer cada expediente DESPUÉS del aviso (por defecto 404). */
      type Leer = (id: string) => { status: number; body: unknown };
      const comoQuedo = (statusCobro: string, numeroFactura: string | null): Leer => id => ({ status: 200, body: { expediente: { id, actualizadoEn: '2026-12-14T09:00:00.000Z', cobro: { statusCobro, estatusPago: null, numeroFactura, fechaFactura: numeroFactura ? '2026-12-08' : null } } } });
      const doble = (status: number, cuerpo: unknown, leer: Leer = () => ({ status: 404, body: { error: 'no_encontrado' } })) => crearAgendaApi({ baseUrl: 'http://doble-agenda', apiKey: 'llave-de-prueba', esperar: async () => {}, maxIntentos: 1,
        fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => { const method = String(init?.method ?? 'GET'); recibidos.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : null });
          if (method === 'GET') { const l = leer(decodeURIComponent(String(url).split('/').pop() ?? '')); return new Response(JSON.stringify(l.body), { status: l.status }); }
          return new Response(JSON.stringify(cuerpo), { status }); }) as typeof fetch });
      const [F5, F6, F7, F8, F9] = NFS.slice(4);
      await sembrar([{ ext: 'D1', servicios: ['SOCIOECONOMICO', 'POLIGRAFO'] }, { ext: 'D2', servicios: ['POLIGRAFO'] }, { ext: 'E1', servicios: ['POLIGRAFO'] }, { ext: 'G1', servicios: ['POLIGRAFO'] }, { ext: 'H1', servicios: ['POLIGRAFO'] }, { ext: 'J1', servicios: ['POLIGRAFO'] }, { ext: 'J2', servicios: ['POLIGRAFO'] }]);
      const idsF5 = [await cid('D1', 'SOCIOECONOMICO'), await cid('D1', 'POLIGRAFO'), await cid('D2', 'POLIGRAFO')];
      const D5 = await detalleFacturado(F5, idsF5, true);
      await confirmarEnAgenda('D1', F5); await confirmarEnAgenda('D2', F5);
      const opts = (api: ReturnType<typeof crearAgendaApi> | null) => ({ actor: ACTOR, liberar: { api, destinatarios: [AVISAR_A], baseUrl: 'https://app.alp.example' } });

      // D1) anular: Agenda confirma, correo y evento
      ultimosMock.length = 0;
      const r5 = await anularFactura(F5, 'NIT equivocado', 'Error en datos', opts(doble(200, { actualizados: 2, expedientes: [] }, comoQuedo('PENDIENTE', null))));
      const lote = recibidos.find(x => x.method === 'POST' && x.url.endsWith('/lote'))?.body?.items ?? [];
      ok(r5.ok && !!r5.liberacion && r5.liberacion.pruebas === 3 && r5.liberacion.expedientes === 2 && r5.liberacion.agenda.confirmados === 2 && L.sinConfirmarAgenda(r5.liberacion.agenda) === 0 && r5.liberacion.detalles[0]?.cerrado === true,
        `anularFacturaYLiberar(${F5}): anula, libera 2 procesos / 3 pruebas, cierra ${D5.correlativo} y la Agenda confirma los 2${r5.ok ? '' : ' · ' + (r5.error ?? '')}${r5.liberacionError ? ' · ' + r5.liberacionError : ''}`);
      ok(lote.length === 2 && lote.every(i => i.statusCobro === 'PENDIENTE' && i.numeroFactura === null && i.fechaFactura === null && i.siActualizadoEn === '2026-12-08T12:00:00.000Z'), 'a la Agenda sale UN POST /lote: cada expediente con statusCobro PENDIENTE, sin número ni fecha y con siActualizadoEn');
      const mail = ultimosMock[ultimosMock.length - 1];
      ok(r5.liberacion?.correo.estado === 'enviado' && !!mail && mail.para.join() === AVISAR_A && !(mail.cc ?? []).length && mail.asunto.includes(F5) && mail.html.includes(L.AVISO_DETALLE_ENVIADO) && mail.html.includes(`https://app.alp.example/por-facturar/n-${NIT}`) && mail.html.includes(D5.correlativo) && mail.html.includes('ALP CLIENTE') && !JSON.stringify(mail).includes('cliente@alp.example'),
        'correo: solo a la lista de facturación (nunca al cliente), con factura, cliente, detalle cerrado, «ya se le había enviado al cliente: avisale que se reemplaza» y el enlace a Por facturar');
      const evs = await db.select('cobranza_evento', { cliente_id: CLI });
      const ev5 = evs.find(e => e.tipo === 'factura_anulada' && (e.facturas as string[] ?? []).includes(F5));
      ok(!!ev5 && ev5.origen === 'automatico' && /volvieron a Por facturar/.test(String(ev5.comentario)) && String(ev5.comentario).includes(D5.correlativo) && !!r5.liberacion?.eventoId, `bitácora de cobranza: evento factura_anulada («${String(ev5?.comentario ?? '').slice(0, 110)}…»)`);
      const relecturas = recibidos.filter(x => x.method === 'GET' && /\/expedientes\//.test(x.url)).length;
      ok((await exp('D1')).liberacion_estado === 'confirmado' && /verificado al volver a leer/.test(String((await exp('D1')).liberacion_detalle)) && relecturas === 2 && (await exp('D2')).status_cobro_externo === 'PENDIENTE' && (await exp('D2')).numero_factura_externo === null && (await compsDe('D1')).every(c => c.factura_id === null && c.detalle_id === null),
        'un 200 de /lote no basta: se vuelve a leer cada expediente (2 GET) y queda «confirmado» porque la Agenda dice PENDIENTE sin número; las pruebas en cola');

      // D1b) /lote responde 200 pero la Agenda NO borró el número (o no quedó en PENDIENTE) → error, nunca «confirmado»
      const idJ1 = await cid('J1', 'POLIGRAFO'), idJ2 = await cid('J2', 'POLIGRAFO'); await emitir(F9, [idJ1, idJ2]); await confirmarEnAgenda('J1', F9); await confirmarEnAgenda('J2', F9);
      const r9 = await anularFactura(F9, 'duplicada', 'Error en datos', opts(doble(200, { actualizados: 2, expedientes: [] }, id => id.endsWith('J1') ? comoQuedo('PENDIENTE', F9)(id) : comoQuedo('FACTURADO', null)(id))));
      const j1 = await exp('J1'), j2 = await exp('J2');
      ok(r9.ok && r9.liberacion?.agenda.confirmados === 0 && r9.liberacion.agenda.errores === 2 && L.sinConfirmarAgenda(r9.liberacion.agenda) === 2 && j1.liberacion_estado === 'error' && /la Agenda no borró el número de factura/.test(String(j1.liberacion_detalle)) && String(j1.numero_factura_externo) === F9
        && j2.liberacion_estado === 'error' && /no dejó el cobro en PENDIENTE/.test(String(j2.liberacion_detalle)) && /no borró el número de factura/.test(r9.liberacion.agenda.detalle) && L.resumenLiberacion(r9.liberacion).atencion && (await comp('J1', 'POLIGRAFO')).factura_id === null,
        `/lote responde 200 pero al volver a leer el número sigue ahí (o el cobro no quedó PENDIENTE): quedan en «error» («${String(j1.liberacion_detalle).slice(0, 60)}…»), 0 confirmados, y la pantalla avisa 2 sin confirmar`);

      // D2) 409 → conflicto, sin romper
      const idE = await cid('E1', 'POLIGRAFO'); await emitir(F6, [idE]); await confirmarEnAgenda('E1', F6);
      const r6 = await anularFactura(F6, 'duplicada', 'Error en datos', opts(doble(409, { error: 'Conflicto: el expediente cambió', expediente: { id: `${PREFIJO}E1` } })));
      ok(r6.ok && r6.liberacion?.agenda.conflictos === 1 && L.sinConfirmarAgenda(r6.liberacion.agenda) === 1 && (await exp('E1')).liberacion_estado === 'conflicto' && (await comp('E1', 'POLIGRAFO')).factura_id === null && L.resumenLiberacion(r6.liberacion).atencion,
        'un 409 de la Agenda: la anulación y la liberación quedan hechas, el expediente queda «conflicto» y la pantalla avisa 1 sin confirmar');

      // D3) sin llave → omitido
      const idG = await cid('G1', 'POLIGRAFO'); await emitir(F7, [idG]); await confirmarEnAgenda('G1', F7);
      const antes = recibidos.length;
      const r7 = await anularFactura(F7, 'cliente canceló', 'Cancelación del cliente', opts(null));
      ok(r7.ok && r7.liberacion?.agenda.omitidos === 1 && recibidos.length === antes && (await exp('G1')).liberacion_estado === 'omitido' && (await comp('G1', 'POLIGRAFO')).factura_id === null && /Actualizá el cobro en la Agenda/.test(L.resumenLiberacion(r7.liberacion).texto),
        'sin llave / write-back apagado: se libera local, no sale nada a la Agenda, queda «omitido» y la pantalla dice «Actualizá el cobro en la Agenda»');

      // D4) cobro activo: anular sigue bloqueado; refacturar libera; el correo que falla no revierte
      const idH = await cid('H1', 'POLIGRAFO'); const f8 = await emitir(F8, [idH]);
      await db.insert('cobros_clientes', [{ factura_id: f8.factura_id, monto_cobrado: 450, monto_cobro_gtq: 450, fecha_cobro: '2026-12-10', estado_cobro: 'Activo', metodo: 'Transferencia', estado: 'Pendiente' }]);
      const r8a = await anularFactura(F8, 'x', 'Error en datos', opts(null));
      ok(!r8a.ok && !!r8a.bloqueadoPorCobros && String((await comp('H1', 'POLIGRAFO')).no_factura) === F8, 'anular con un cobro activo sigue BLOQUEADO y no libera nada');
      delete process.env.CORREO_MOCK; process.env.RESEND_API_KEY = '';
      const r8 = await anularFactura(F8, 'se factura en enero', 'Refacturación', opts(null));
      process.env.CORREO_MOCK = '1';
      const ev8 = (await db.select('cobranza_evento', { cliente_id: CLI })).find(e => e.tipo === 'factura_refacturada' && (e.facturas as string[] ?? []).includes(F8));
      ok(r8.ok && r8.liberacion?.estadoFactura === 'REFACTURADO' && r8.liberacion.correo.estado === 'no_enviado' && (await comp('H1', 'POLIGRAFO')).factura_id === null && (await exp('H1')).liberado_de === F8 && !!ev8 && /aviso no enviado/.test(L.resumenLiberacion(r8.liberacion).texto),
        'refacturar con cobro activo libera; el correo que falla NO revierte nada: la pantalla dice «aviso no enviado» y el evento factura_refacturada queda');
    }
  } catch (e) {
    ok(false, `error inesperado: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  } finally {
    if (BASE === 'hit') { let n = -1; try { n = await limpiar(); } catch (e) { console.error(e); } ok(n === 0, 'limpieza: HIT queda sin datos ALP (expedientes, pruebas, detalles, links, paquete, facturas, cobros, eventos, cliente)'); }
  }
  console.log(`\n${pass} 🟢 / ${fail} 🔴`);
  process.exit(fail ? 1 : 0);
})();
