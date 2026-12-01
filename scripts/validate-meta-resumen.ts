/**
 * META · RESUMEN EJECUTIVO CON IA (039) — validador. No llama a la IA: las respuestas son simuladas.
 *
 *  A. Estático: la 039 (app_config con el permiso por datos, meta_analisis con un vigente por mes, RPC, RLS y solo
 *     service_role, ayuda), la ruta (permiso antes que nada, 403, Uso Auros), y que ENTRAR A LA PÁGINA NO LLAMA A LA IA
 *     (el SDK solo se importa en la ruta POST y en el script de terminal).
 *  B. Puro, con DATOS SEMBRADOS: el paquete de hechos cuadra con el cálculo de /meta; la factibilidad histórica
 *     (frecuente, alguna vez, nunca, sin datos); una respuesta con un número inventado es rechazada; un derivado mal
 *     sumado es rechazado; el reintento y la plantilla de respaldo; el permiso (otro admin o el contador → 403) y que
 *     no ven el botón (render de la tarjeta); «Usar como escenario».
 *  C. Base (Postgres EN MEMORIA con la cadena 001 → 039, o HIT si ya tiene la 039): regenerar deja la versión anterior
 *     como no vigente y hay un solo vigente por mes; un intento rechazado nunca es vigente; la semilla del permiso.
 *
 * Uso: npx tsx scripts/validate-meta-resumen.ts            (A y B: no toca ninguna base)
 *      npx tsx scripts/validate-meta-resumen.ts local      (A, B y C en memoria; necesita @electric-sql/pglite en PGLITE_DIR)
 *      npx tsx scripts/validate-meta-resumen.ts hit        (A, B y C contra HIT con meses del año 2099, que limpia al terminar)
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import Module, { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import React, { createElement } from 'react';
import { listaHabiles } from '../src/lib/meta/calendario';
import { type CrudoMeta, type FacturaCruda, type PruebaCruda } from '../src/lib/meta/datos';
import { nivelesCero, type Niveles } from '../src/lib/meta/escenarios';
import { armarHechos, calcularMeta, concentracionTop5, etiquetaFactibilidad, historiaDiaria, nivelesDeEstrategia, numeroHecho, valorHecho, type PaqueteHechos } from '../src/lib/meta/hechos';
import {
  AVISO_RESPALDO, PROMPT_META_V1, PROMPT_VERSION, cambioRelevante, correosAutorizados, decidirGenerar, evaluarDerivado, generarConReintento, numerosDe, textoParaEscuchar, validarResumenMeta,
  type Generador, type ResumenMeta,
} from '../src/lib/meta/resumen';

const MODO = (process.argv[2] ?? '').toLowerCase();
if (MODO && MODO !== 'local' && MODO !== 'hit') { console.error('Este validador solo escribe en un Postgres en memoria (local) o en HIT (hit). Sin argumento corre A y B.'); process.exit(2); }
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const rd = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
// `server-only` no existe fuera de Next: en un script es un módulo vacío.
const vacio = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'val-meta-resumen-')), 'vacio.cjs'); fs.writeFileSync(vacio, 'module.exports = {};');
const resolver = (Module as unknown as { _resolveFilename: (...a: unknown[]) => string })._resolveFilename;
(Module as unknown as { _resolveFilename: (...a: unknown[]) => string })._resolveFilename = function (req: unknown, ...rest: unknown[]) { return req === 'server-only' ? vacio : resolver.call(this, req, ...rest); };

// ── Datos sembrados ────────────────────────────────────────────────────────────────────────────
// Hoy = lunes 16-nov-2026, meta de noviembre (21 días hábiles). Solo socioeconómico, a Q100 la prueba, desde el 3-ago:
// 5 terminadas por día hábil, 8 uno de cada cuatro días, y UN día (14-oct) con 12. Recurrentes fuera de la Agenda:
// Q10,000 al mes (Q40,000 en marzo de 2026). Así el ritmo sostenible requerido = (meta − 10,000) ÷ 21 ÷ 100:
//   meta Q9,000  → 0 por día  → frecuente      · la meta se facturó los 13 meses        → frecuente
//   meta Q31,000 → 10 por día → alguna vez (1) · la meta se facturó 1 mes (marzo)       → alguna vez
//   meta Q52,000 → 20 por día → nunca          · nunca se facturó                       → nunca
const HOY = '2026-11-16', MES = '2026-11';
function sembrar(): CrudoMeta {
  const pruebas: PruebaCruda[] = []; const expedientes: CrudoMeta['expedientes'] = []; let n = 0;
  listaHabiles('2026-08-03', HOY).forEach((d, i) => {
    const porDia = d === '2026-10-14' ? 12 : i % 4 === 0 ? 8 : 5;
    for (let k = 0; k < porDia; k++) {
      const id = `p${++n}`;
      pruebas.push({ id, expedienteId: `e${n}`, nit: '111', cliente: 'Cliente A', servicio: 'SOCIOECONOMICO', categoria: 'PRE EMPLEO', linea: 'socio', situacion: 'cobra', conPrecio: true, sinTarifa: false, monto: 100, tarifarioId: 'T1', ingreso: d, resultado: d, facturaFecha: null, enCola: false, excluida: false, cancelado: false });
      expedientes.push({ id: `e${n}`, ingreso: d });
    }
  });
  const facturas: FacturaCruda[] = [];
  for (let i = 1; i <= 13; i++) {
    const f = new Date(Date.UTC(2026, 10 - i, 15)).toISOString().slice(0, 10), m = f.slice(0, 7);
    facturas.push({ id: `F-${m}`, clave: '555', clienteId: 'app-555', cliente: 'Cliente E', fecha: f, subtotal: m === '2026-03' ? 40_000 : 9_000, centroId: 'TT', deAgenda: false });
    if (m !== '2026-03') facturas.push({ id: `G-${m}`, clave: '666', clienteId: 'app-666', cliente: 'Cliente F', fecha: f, subtotal: 1_000, centroId: 'TT', deAgenda: false });
  }
  return {
    hoy: HOY, expedientes, pruebas, facturas,
    cola: [{ nit: '111', cliente: 'Cliente A', listos: 10, totalSinIva: 1_000, sinTarifa: 0 }],
    detalles: [], tarifas: [{ id: 'T1', nit: '111', cliente: 'Cliente A', servicio: 'SOCIOECONOMICO', categoria: 'PRE EMPLEO', territorio: 'METROPOLITANA', monto: 100, estancada: true, mesesSinSubir: 30 }],
    centros: [{ id: 'TT', nombre: 'TalentTrackAI' }],
  };
}

/** Una respuesta simulada VÁLIDA: solo usa números del paquete. */
function respuesta(p: PaqueteHechos): ResumenMeta {
  const n = (id: string) => numeroHecho(p, id) ?? 0, q = (id: string) => `Q${n(id).toLocaleString('en-US')}`;
  return {
    titular: `La meta de ${q('meta.monto')} no se alcanza solo con el ritmo actual.`,
    situacion: `La proyección es de ${q('base.proyeccion')} y la brecha de ${q('base.brecha')}. El ritmo sostenible pide ${n('ritmo.requerido.sostenible.pruebas_dia')} pruebas por día; el máximo histórico es ${n('hist.max_dia')} el ${valorHecho(p, 'hist.max_dia_fecha')} de 2026.`,
    hallazgos: [
      { texto: `El ritmo actual es de ${n('ritmo.actual.pruebas_dia')} pruebas por día.`, hechos: ['ritmo.actual.pruebas_dia', 'hist.max_dia', 'fact.ritmo.sostenible.etiqueta'] },
      { texto: `Hay ${q('base.listo')} listos para facturar: adelanta ingreso, no lo repite.`, hechos: ['base.listo'] },
    ],
    estrategias: [
      { nombre: 'Facturar lo listo', que_hacer: ['Facturar la cola esta semana.'], logra: `Si hacemos esto, logramos ${q('esc.rapido.nominal')} (${q('esc.rapido.recurrente')} recurrente).`, factibilidad: 'alta', por_que: 'Ya está producido.', riesgo: 'Es timing.', palancas: ['facturar_listo', 'tarifas', 'recuperar'], hechos: ['esc.rapido.nominal', 'esc.rapido.recurrente'] },
      { nombre: 'Subir precio', que_hacer: ['Subir las tarifas estancadas.'], logra: `Si hacemos esto, logramos ${q('pal.precio.mas_10')} recurrentes al mes.`, factibilidad: 'media', por_que: 'A volumen constante.', riesgo: 'Puede bajar el volumen.', palancas: ['precio'], hechos: ['pal.precio.mas_10'] },
      { nombre: 'Crecer en volumen', que_hacer: ['Traer más pruebas.'], logra: `Si hacemos esto, logramos ${q('esc.crecimiento.nominal')}.`, factibilidad: 'baja', por_que: `El máximo histórico es ${n('hist.max_dia')}.`, riesgo: 'Capacidad.', palancas: ['volumen', 'cliente_nuevo'], hechos: ['esc.crecimiento.nominal', 'hist.max_dia'] },
    ],
    recomendacion: { estrategia: 'Facturar lo listo', por_que: 'Es lo único seguro este mes.' },
    acciones_30_dias: ['Facturación: emitir lo listo antes del 20 de noviembre.', 'Gerencia comercial: llamar a los clientes en caída.', 'Gerencia general: revisar las tarifas estancadas en los próximos 30 días.'],
    advertencias: ['La fracción facturada en el mes no tiene datos.'],
    derivados: [],
  };
}
const clon = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

// ── C: la base ─────────────────────────────────────────────────────────────────────────────────
type FilaA = { id: string; valido: boolean; vigente: boolean; creado_por: string; resultado: { titular?: string } | null; mes: string };
interface Db {
  nombre: string;
  falta(): Promise<string>;
  limpiar(): Promise<void>;
  guardar(actor: string, mes: string, analisis: Record<string, unknown>): Promise<string>;
  filas(mes: string): Promise<FilaA[]>;
  /** Intenta marcar vigente una fila a mano (saltándose la RPC): tiene que fallar. */
  forzarVigente(id: string): Promise<string>;
  config(): Promise<unknown>;
  local?: { sql<T>(q: string, p?: unknown[]): Promise<T[]>; reaplicar039(): Promise<void> };
}
const intenta = async (f: () => Promise<unknown>): Promise<string> => { try { await f(); return ''; } catch (e) { return e instanceof Error ? e.message : String(e); } };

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
  const sql = async <T,>(q: string, p?: unknown[]) => (await pg.query<T>(q, p)).rows;
  const reaplicar039 = async () => { await pg.exec(fs.readFileSync(path.join(dir, '039_meta_resumen_ia.sql'), 'utf8')); };
  await reaplicar039();   // idempotente: la 039 se puede aplicar dos veces
  return {
    nombre: 'Postgres en memoria (001 → 039, la 039 aplicada dos veces)',
    falta: () => intenta(() => sql('select 1 from meta_analisis limit 1')),
    limpiar: async () => { await sql("delete from meta_analisis where mes >= '2099-01-01'"); },
    guardar: async (actor, mes, a) => (await sql<{ id: string }>('select meta_analisis_guardar($1, $2::date, $3::jsonb) as id', [actor, mes, JSON.stringify(a)]))[0].id,
    filas: mes => sql<FilaA>("select id, valido, vigente, creado_por, resultado, to_char(mes, 'YYYY-MM-DD') as mes from meta_analisis where mes = $1::date order by created_at, id", [mes]),
    forzarVigente: id => intenta(() => sql('update meta_analisis set vigente = true where id = $1', [id])),
    config: async () => (await sql<{ valor: unknown }>("select valor from app_config where clave = 'generar_analisis_meta'"))[0]?.valor,
    local: { sql, reaplicar039 },
  };
}

async function dbHit(): Promise<Db> {
  const { supabase } = await import('../src/lib/supabase/client');
  const sb = supabase()!;
  const fallo = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  return {
    nombre: 'HIT (meses del año 2099, se limpian al terminar)',
    falta: () => intenta(async () => { const { error } = await sb.from('meta_analisis').select('id').limit(1); fallo(error); }),
    limpiar: async () => { const { error } = await sb.from('meta_analisis').delete().gte('mes', '2099-01-01'); fallo(error); },
    guardar: async (actor, mes, a) => { const { data, error } = await sb.rpc('meta_analisis_guardar', { p_actor: actor, p_mes: mes, p_analisis: a }); fallo(error); return String(data); },
    filas: async mes => { const { data, error } = await sb.from('meta_analisis').select('id, valido, vigente, creado_por, resultado, mes').eq('mes', mes).order('created_at').order('id'); fallo(error); return (data ?? []) as FilaA[]; },
    forzarVigente: id => intenta(async () => { const { error } = await sb.from('meta_analisis').update({ vigente: true }).eq('id', id); fallo(error); }),
    config: async () => { const { data, error } = await sb.from('app_config').select('valor').eq('clave', 'generar_analisis_meta').maybeSingle(); fallo(error); return data?.valor; },
  };
}

(async () => {
  /* ───────────── A. Estático ───────────── */
  console.log('\nA. Estático');
  const sql = rd('supabase/migrations/039_meta_resumen_ia.sql'), sinComentarios = sql.replace(/--.*$/gm, ''), sinAyuda = sinComentarios.replace(/E'[\s\S]*?',\n/g, '');
  ok(/create table if not exists meta_analisis \(/.test(sql) && ['mes', 'meta_sin_iva', 'hechos', 'hechos_hash', 'resultado', 'valido', 'errores', 'vigente', 'modelo', 'prompt_version', 'tokens_in', 'tokens_out', 'costo_usd', 'creado_por', 'created_at'].every(c => new RegExp(`\\n\\s+${c}\\s+`).test(sql)),
    '039: meta_analisis con mes, meta_sin_iva, hechos, hechos_hash, resultado, valido, errores, vigente, modelo, prompt_version, tokens_in, tokens_out, costo_usd, creado_por y created_at');
  ok(/create unique index if not exists meta_analisis_un_vigente_por_mes on meta_analisis \(mes\) where vigente/.test(sql) && /check \(not vigente or \(valido and resultado is not null\)\)/.test(sql), '039: un análisis vigente por mes (índice único parcial) y solo uno válido puede ser vigente');
  ok(['app_config', 'meta_analisis'].every(t => new RegExp(`alter table ${t} enable row level security`).test(sql) && new RegExp(`revoke all on ${t} from anon, authenticated`).test(sql) && new RegExp(`grant all on ${t} to service_role`).test(sql)) && !/create policy/i.test(sql), '039: RLS activado en app_config y meta_analisis, sin políticas y solo service_role');
  ok(/create or replace function meta_analisis_guardar\(p_actor text, p_mes date, p_analisis jsonb\)/.test(sql) && /revoke all on function meta_analisis_guardar\(text, date, jsonb\) from anon, authenticated/.test(sql) && /grant execute on function meta_analisis_guardar\(text, date, jsonb\) to service_role/.test(sql)
    && /update meta_analisis set vigente = false where mes = v_mes and vigente/.test(sql), '039: RPC meta_analisis_guardar (deja el anterior como no vigente en la misma transacción), solo service_role');
  ok(/'generar_analisis_meta', '\{"correos": \["luis@goldentalent\.org"\]\}'::jsonb/.test(sql) && /on conflict \(clave\) do nothing/.test(sql) && (sql.match(/@[a-z]+\.[a-z]+/g) ?? []).length === 1, '039: el permiso generar_analisis_meta es un DATO (app_config) que arranca solo con el correo de Luis y no pisa una lista ya editada');
  ok(!/^\s*(begin|commit)\s*;/im.test(sinComentarios) && !/drop table|drop function|truncate|delete from/i.test(sinComentarios) && !/\b(tarifario|facturas_clientes|facturacion_componente|facturacion_expediente|detalle_facturacion|paquete|meta_mensual|meta_plan)\b/.test(sinAyuda),
    '039: idempotente, sin drop / truncate / delete / begin / commit; no toca tarifario, facturas, la Agenda, paquetes ni las tablas de la 038');
  ok(/where slug = 'meta-del-mes' and contenido not like '%## 6 · Resumen ejecutivo con IA%'/.test(sql) && /contenido = contenido \|\| E'/.test(sql) && /No inventa números/.test(sql) && /resumen automático/.test(sql) && /Usar como escenario/.test(sql) && /Escuchar/.test(sql) && /Qué lee/.test(sql),
    '039: ayuda «Meta del mes» con la sección «Resumen ejecutivo con IA» por append idempotente (qué lee, no inventa números, resumen automático, usar como escenario, Escuchar)');

  const ruta = rd('src/app/api/ai/meta-resumen/route.ts'), ia = rd('src/lib/ai/meta-resumen.ts'), dbA = rd('src/lib/db/meta-analisis.ts'), analisisViejo = rd('src/app/api/ai/analisis/route.ts');
  ok(/export async function POST/.test(ruta) && ruta.indexOf('decidirGenerar(') > 0 && ruta.indexOf('decidirGenerar(') < ruta.indexOf('req.json()') && ruta.indexOf('if (!permiso.ok) return') < ruta.indexOf('armarHechosMeta(') && /status: permiso\.status/.test(ruta) && /autorizadosAnalisisMeta\(\)/.test(ruta),
    'ruta POST /api/ai/meta-resumen: decide el permiso (lista de correos de app_config) antes de leer el cuerpo, la base o la IA');
  ok(/generateObject\(/.test(ia) && /esquemaResumenMeta/.test(ia) && /google\(MODELO_META\)/.test(ia) && /'gemini-2\.5-flash'/.test(ia) && /'gemini-2\.5-flash'/.test(analisisViejo) && /GOOGLE_GENERATIVE_AI_API_KEY/.test(ruta) && /GOOGLE_GENERATIVE_AI_API_KEY/.test(analisisViejo) && !/process\.env\.(?!GOOGLE_GENERATIVE_AI_API_KEY)[A-Z_]*KEY/.test(ruta + ia),
    'IA: el mismo proveedor, modelo y variable de entorno que /api/ai/analisis, con generateObject y esquema zod; sin llaves nuevas');
  ok(/registrarUsoAuros\(\{/.test(ruta) && /tipo: 'analisis_manual'/.test(ruta) && /calcularCostoUSD/.test(ruta), 'la ruta registra el uso en «Uso Auros» con registrarUsoAuros, igual que el análisis existente');
  ok(/estado\.vigente && cuerpo\?\.reemplazar !== true/.test(ruta) && /status: 409/.test(ruta), 'con un análisis vigente la ruta exige «reemplazar» explícito: nunca se regenera solo');
  ok(/PROMPT_META_V1 = `/.test(rd('src/lib/meta/resumen.ts')) && PROMPT_VERSION === 'PROMPT_META_V1' && /SOLO puedes usar los números del PAQUETE DE HECHOS/.test(PROMPT_META_V1) && /factibilidad histórica/.test(PROMPT_META_V1) && /adelanta ingreso, no lo repite/.test(PROMPT_META_V1)
    && /baja de entradas/.test(PROMPT_META_V1) && /TOMAS POSTURA/.test(PROMPT_META_V1) && /SIN IVA/.test(PROMPT_META_V1) && /español de Guatemala/.test(PROMPT_META_V1) && /derivados/.test(PROMPT_META_V1),
    'prompt del sistema en una constante versionada (PROMPT_META_V1): solo números del paquete, factibilidad histórica, timing, baja de entradas primero, toma postura');
  // Entrar a la página no llama a la IA: el SDK solo se alcanza desde la ruta POST y el script de terminal.
  const usaIa = (s: string) => /from 'ai'|@ai-sdk|lib\/ai\/meta-resumen|generateObject|generateText/.test(s);
  const lectura = ['src/app/(app)/meta/page.tsx', 'src/app/(app)/meta/actions.ts', 'src/lib/db/meta.ts', 'src/lib/db/meta-analisis.ts', 'src/components/meta/meta-client.tsx', 'src/components/meta/resumen-ejecutivo.tsx', 'src/components/meta/resumen-imprimible.tsx', 'src/app/imprimir/meta-resumen/[mes]/page.tsx', 'src/lib/meta/hechos.ts', 'src/lib/meta/resumen.ts'];
  const quienImporta = (function buscar(dir: string): string[] { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? buscar(path.join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) && /lib\/ai\/meta-resumen/.test(fs.readFileSync(path.join(dir, e.name), 'utf8')) ? [path.relative(process.cwd(), path.join(dir, e.name))] : [])); })(path.join(process.cwd(), 'src'));
  ok(lectura.every(f => !usaIa(rd(f))) && quienImporta.length === 1 && quienImporta[0] === 'src/app/api/ai/meta-resumen/route.ts', 'ENTRAR A LA PÁGINA NO LLAMA A LA IA: ni la página, ni su capa de datos, ni la tarjeta, ni la impresión importan el SDK; solo la ruta POST importa el generador');
  const tarjeta = rd('src/components/meta/resumen-ejecutivo.tsx');
  const llamadas = [...tarjeta.matchAll(/generar\((true|false)\)/g)].length, fetchs = (tarjeta.match(/fetch\('\/api\/ai\/meta-resumen'/g) ?? []).length;
  ok(fetchs === 1 && llamadas === 2 && /onClick=\{\(\) => generar\(false\)\}/.test(tarjeta) && /onClick=\{\(\) => generar\(true\)\} data-accion="confirmar-regenerar"/.test(tarjeta) && !/useEffect\([^)]*generar\(/.test(tarjeta.replace(/\s+/g, ' ')),
    'tarjeta: la IA solo se llama con un clic (Generar, o Regenerar después de confirmar); ningún efecto la dispara al cargar');
  ok(/Se va a reemplazar el análisis del mes con los datos de hoy/.test(tarjeta) && /Todavía no hay análisis de este mes/.test(tarjeta) && /Generar análisis del mes/.test(tarjeta) && /Versiones anteriores de este mes/.test(tarjeta) && /Ver los hechos usados/.test(tarjeta) && /revisá antes de decidir/.test(tarjeta)
    && /Usar como escenario/.test(tarjeta) && !/\b(alert|confirm|prompt)\(/.test(tarjeta), 'tarjeta: textos del brief (confirmación de regenerar, sin análisis, versiones anteriores, hechos usados, pie) y sin diálogos del navegador');
  ok(/speechSynthesis/.test(tarjeta) && /startsWith\('es'\)/.test(tarjeta) && /r && hayVoz &&/.test(tarjeta) && /s\.pause\(\)/.test(tarjeta) && /s\.resume\(\)/.test(tarjeta) && !/fetch\([^)]*(tts|speech|audio)/i.test(tarjeta), '«Escuchar»: speechSynthesis del navegador con voz es-*, con pausa; sin voz en español el botón no aparece; sin servicio externo');
  const imprimir = rd('src/app/imprimir/meta-resumen/[mes]/page.tsx');
  ok(/exigirPagina\('ver_meta'\)/.test(imprimir) && /logoUrl/.test(imprimir) && /data-logo/.test(rd('src/components/meta/resumen-imprimible.tsx')) && /href=\{`\/imprimir\/meta-resumen\/\$\{mes\}/.test(tarjeta), '«Imprimir / PDF»: página /imprimir/meta-resumen/[mes] con el logo, con sesión (ver_meta)');
  const escrituras = [...dbA.matchAll(/\.from\('[a-z_]+'\)\s*\.(insert|update|upsert|delete)\(/g)].length + [...dbA.matchAll(/\.(insert|upsert|delete)\(/g)].length, rpcs = [...dbA.matchAll(/\.rpc\('([a-z_]+)'/g)].map(m => m[1]);
  ok(escrituras === 0 && rpcs.join() === 'meta_analisis_guardar' && /import 'server-only'/.test(dbA), 'capa de datos: solo escribe por la RPC meta_analisis_guardar (ni tarifario, ni Agenda, ni facturas)');
  ok(['src/lib/meta/hechos.ts', 'src/lib/meta/resumen.ts'].map(rd).every(s => !/supabase|server-only|from 'next|fetch\(|from 'zod'|from 'ai'/.test(s)), 'src/lib/meta sigue puro: hechos.ts y resumen.ts sin IO ni SDK (el esquema zod va aparte, solo servidor)');
  const g038 = (f: string) => { try { return require('node:child_process').execSync(`git diff --stat origin/main -- ${f}`, { cwd: process.cwd(), encoding: 'utf8' }).trim(); } catch { return 'sin git'; } };
  ok(['src/lib/meta/datos.ts', 'src/lib/meta/escenarios.ts', 'src/lib/meta/calendario.ts', 'src/lib/db/meta.ts', 'supabase/migrations/038_meta_escenarios.sql'].every(f => g038(f) === ''), 'el cálculo del 038 no se tocó (datos.ts, escenarios.ts, calendario.ts, db/meta.ts y la 038 idénticos a main): la IA solo lo lee');

  /* ───────────── B. Puro, con datos sembrados ───────────── */
  console.log('\nB. El paquete de hechos cuadra con /meta (datos sembrados: hoy 16-nov-2026, meta de noviembre)');
  const crudo = sembrar();
  const META = 31_000;
  const p = armarHechos(crudo, MES, META), c = calcularMeta(crudo, MES, META);
  const n = (id: string, pk = p) => numeroHecho(pk, id);
  ok(p.hechos.every(h => !!h.id && !!h.etiqueta && !!h.unidad && !!h.periodo && !!h.fuente && 'valor' in h) && new Set(p.hechos.map(h => h.id)).size === p.hechos.length && p.mes === MES && p.meta === META && p.hoy === HOY, `cada uno de los ${p.hechos.length} hechos tiene id (único), valor, unidad, período y fuente`);
  ok(n('meta.monto') === META && n('base.facturado') === Math.round(c.base.facturado) && n('base.listo') === Math.round(c.base.listo) && n('base.recurrentes') === Math.round(c.base.recurrentes.valor!) && n('base.proyeccion') === Math.round(c.base.proyeccion)
    && n('base.brecha') === Math.round(c.base.brecha) && n('base.piso') === Math.round(c.base.piso) && n('base.dias_habiles_mes') === c.datos.diasMes && n('base.dias_habiles_restantes') === c.datos.diasRestantes,
    `base: A ${n('base.facturado')}, B ${n('base.listo')} (timing), D ${n('base.recurrentes')}, proyección ${n('base.proyeccion')} y brecha ${n('base.brecha')} = los de calcularBase`);
  ok(valorHecho(p, 'base.produccion_esperada') === null && valorHecho(p, 'sup.fraccion_pct') === null && valorHecho(p, 'ritmo.requerido.mes.pruebas_dia') === null && valorHecho(p, 'fact.ritmo.mes.etiqueta') === 'sin_datos' && valorHecho(p, 'ritmo.actual.poligrafo.pruebas_dia') === null && valorHecho(p, 'cobertura.poligrafo') === null,
    'lo que no se puede medir va «sin datos» (null), nunca 0: sin fracción medida no hay C ni ritmo requerido de este mes; polígrafo sin cobertura');
  ok(n('ritmo.actual.pruebas_dia') === Math.round(c.ritmoMes.pasoN! * 10) / 10 && n('ritmo.actual.q_dia') === Math.round(c.ritmoMes.pasoQ!) && n('ritmo.requerido.sostenible.pruebas_dia') === 10 && n('ritmo.requerido.sostenible.q_dia') === 1000 && n('ritmo.faltan.sostenible.pruebas_dia') === c.ritmoSostenible.faltanPorDia
    && n('entradas.ultimas_2_semanas') === Math.round(c.ritmoMes.entradas.reciente! * 10) / 10 && n('entradas.8_semanas_previas') === Math.round(c.ritmoMes.entradas.previo! * 10) / 10 && c.datos.mesesRitmo.every(m => n(`entradas.mes.${m.mes}`) === Math.round(m.entradasDia! * 10) / 10),
    `ritmo: actual ${n('ritmo.actual.pruebas_dia')} por día (Q${n('ritmo.actual.q_dia')}), sostenible requerido 10 por día (Q1,000), entradas de 2 semanas contra 8 y por mes = los de calcularRitmo`);
  ok(c.escenarios.every(e => n(`esc.${e.id}.nominal`) === Math.round(e.total) && n(`esc.${e.id}.ponderado`) === Math.round(e.ponderado) && n(`esc.${e.id}.recurrente`) === Math.round(e.recurrente) && n(`esc.${e.id}.timing`) === Math.round(e.timing) && n(`esc.${e.id}.cierre`) === Math.round(e.proyectado)
    && n(`esc.${e.id}.cobertura_pct`) === Math.round((e.proyectado / META) * 1000) / 10 && n(`esc.${e.id}.timing`)! + n(`esc.${e.id}.recurrente`)! === n(`esc.${e.id}.nominal`)) && JSON.stringify(p.niveles.crecimiento) === JSON.stringify(c.escenarios[2].niveles),
    'los tres escenarios (nominal, ponderado, timing y recurrente por separado, cierre y cobertura de la meta) = los de escenariosArmados');
  ok(c.escenarios[0].palancas.every(x => n(`pal.${x.id}.nominal`) === (x.potencial === null ? null : Math.round(x.potencial)) && valorHecho(p, `pal.${x.id}.tipo`) === x.tipo) && valorHecho(p, 'pal.facturar_listo.tipo') === 'timing' && n('pal.precio.mas_5') === Math.round(c.datos.tarifas.baseMes * 0.05) && n('pal.precio.mas_10') === Math.round(c.datos.tarifas.baseMes * 0.1)
    && n('tarifa.1.mas_10') === Math.round(c.datos.tarifas.candidatas[0].baseMes * 0.1) && n('listo.1.monto') === 1000 && n('capacidad.socio.holgura') !== null,
    'palancas: nominal, ponderado y tipo de cada una; impacto de +5 % y +10 % de las tarifas; top de lo listo; holgura de capacidad');
  const conc = concentracionTop5(crudo, MES);
  ok(n('ctx.mismo_mes_anio_anterior') === 10_000 && n('ctx.promedio_12_meses') === Math.round(c.datos.prom12!) && n('ctx.concentracion_top5_pct') === 100 && conc.clientes.join() === 'Cliente E,Cliente F' && valorHecho(p, 'cobertura.socio') === '3-ago-2026' && valorHecho(p, 'sup.editados') === 'ninguno',
    'contexto: mismo mes del año anterior, concentración en los 5 clientes principales, cobertura de datos («socio desde 3-ago-2026») y supuestos editados');

  console.log('\nB. Factibilidad histórica (calculada por la app, no por la IA)');
  const hist = historiaDiaria(crudo, c.datos, c.ritmoMes), serie = new Map(c.datos.serie.map(x => [x.fecha, x.termN.poligrafo + x.termN.socio + x.termN.otros]));
  ok(hist.desde === '2026-08-03' && hist.hasta === '2026-11-13' && hist.dias.length === listaHabiles('2026-08-03', '2026-11-13').length && !hist.dias.some(x => x.fecha === HOY) && hist.dias.every(x => serie.get(x.fecha) === x.terminadas),
    `historia diaria: ${hist.dias.length} días hábiles COMPLETOS (3-ago a 13-nov; hoy no cuenta) y cada día igual a la serie de la gráfica de /meta`);
  ok(n('hist.dias_con_datos') === hist.dias.length && n('hist.max_dia') === 12 && valorHecho(p, 'hist.max_dia_fecha') === '14-oct' && n('hist.mediana_dia') === 5 && n('hist.p90_dia') === 8, 'máximo diario 12 el 14-oct, mediana 5, p90 8');
  const alguna = armarHechos(crudo, MES, 31_000), frecuente = armarHechos(crudo, MES, 9_000), nunca = armarHechos(crudo, MES, 52_000);
  ok(n('ritmo.requerido.sostenible.pruebas_dia', alguna) === 10 && n('fact.ritmo.sostenible.dias_alcanzado', alguna) === 1 && valorHecho(alguna, 'fact.ritmo.sostenible.etiqueta') === 'alguna_vez', 'ALGUNA VEZ: con meta Q31,000 el ritmo pide 10 por día; se alcanzó 1 día (el de 12)');
  ok(n('ritmo.requerido.sostenible.pruebas_dia', nunca) === 20 && n('fact.ritmo.sostenible.dias_alcanzado', nunca) === 0 && valorHecho(nunca, 'fact.ritmo.sostenible.etiqueta') === 'nunca', 'NUNCA: con meta Q52,000 el ritmo pide 20 por día; ningún día llegó (máximo 12)');
  ok(n('ritmo.requerido.sostenible.pruebas_dia', frecuente) === 0 && valorHecho(frecuente, 'fact.ritmo.sostenible.etiqueta') === 'frecuente' && n('fact.ritmo.sostenible.dias_alcanzado', frecuente) === hist.dias.length, 'FRECUENTE: con meta Q9,000 los recurrentes ya la cubren; todos los días alcanzan');
  ok(n('fact.meta.meses_con_datos', alguna) === 13 && n('fact.meta.meses_alcanzado', alguna) === 1 && valorHecho(alguna, 'fact.meta.mejor_mes') === 'mar-2026' && n('fact.meta.mejor_mes_monto', alguna) === 40_000 && valorHecho(alguna, 'fact.meta.etiqueta') === 'alguna_vez'
    && valorHecho(nunca, 'fact.meta.etiqueta') === 'nunca' && n('fact.meta.meses_alcanzado', nunca) === 0 && valorHecho(frecuente, 'fact.meta.etiqueta') === 'frecuente' && n('fact.meta.meses_alcanzado', frecuente) === 13,
    'meta en Q: Q31,000 se facturó 1 de 13 meses (mejor mes mar-2026, Q40,000) → alguna vez; Q52,000 → nunca; Q9,000 → frecuente');
  ok(etiquetaFactibilidad(25, 100) === 'frecuente' && etiquetaFactibilidad(24, 100) === 'alguna_vez' && etiquetaFactibilidad(1, 100) === 'alguna_vez' && etiquetaFactibilidad(0, 100) === 'nunca' && etiquetaFactibilidad(0, 0) === 'sin_datos', 'etiqueta: frecuente desde el 25 % de los días o meses; alguna vez; nunca; sin datos');

  console.log('\nB. Validación de la respuesta de la IA (respuestas simuladas)');
  const buena = respuesta(p);
  const v0 = validarResumenMeta(buena, p);
  ok(v0.ok, `una respuesta que solo usa números del paquete pasa${v0.ok ? '' : ': ' + v0.errores.join(' | ')}`);
  const mut = (f: (r: ResumenMeta) => void) => { const r = clon(buena); f(r); return validarResumenMeta(r, p); };
  const inventado = mut(r => { r.situacion += ' Con eso llegaríamos a Q123,456 en el trimestre.'; });
  ok(!inventado.ok && inventado.errores.some(e => /123,456/.test(e) && /situacion/.test(e)), 'UN NÚMERO INVENTADO ES RECHAZADO: «Q123,456» no está en el paquete');
  ok(!mut(r => { r.estrategias[1].logra = 'Si hacemos esto, logramos 57 procesos por día.'; }).ok && !mut(r => { r.titular = 'Vamos al 87 % de la meta.'; }).ok, 'también un ritmo («57 procesos por día») o un porcentaje («87 %») que no están en el paquete');
  const redondeo = mut(r => { r.titular = `Faltan Q${Math.round(n('base.brecha')! / 1000)}k para la meta de Q31k; el máximo fue ${n('hist.max_dia')} el 14-oct-2026, el 14 de octubre de 2026 y en oct-2026.`; });
  ok(redondeo.ok, `acepta el redondeo («Q${Math.round(n('base.brecha')! / 1000)}k» contra ${n('base.brecha')}) y no confunde fechas ni años con cifras${redondeo.ok ? '' : ': ' + redondeo.errores.join(' | ')}`);
  ok(!mut(r => { r.titular = `Faltan Q${Math.round(n('base.brecha')! / 1000) + 2}k.`; }).ok && numerosDe('Q58k').some(x => x.valor === 58_000 && x.tolerancia === 500) && numerosDe('el 20-nov de 2026, en 30 días').length === 0 && numerosDe('en 30 días hábiles').length === 1, 'el redondeo tiene tope: Q2k de diferencia ya no pasa; «30 días» es un plazo, «30 días hábiles» es una cifra');
  ok(!mut(r => { r.hallazgos[1].texto += ' Eso es el 59.6 % de la meta.'; }).ok && mut(r => { r.hallazgos[1].texto += ' Son clientes debajo del 60 % de su promedio.'; }).ok, 'un porcentaje calculado por la IA («59.6 %») no pasa por parecerse a una constante de las definiciones («60 %»): las constantes solo valen exactas');
  ok(!mut(r => { r.hallazgos[0].hechos.push('base.inventado'); }).ok && !mut(r => { r.estrategias[2].hechos = ['esc.no_existe']; }).ok, 'un hecho citado que no existe es rechazado');
  const total = n('base.brecha')! + n('fact.meta.mejor_mes_monto')!;   // una suma que no coincide con ningún hecho
  const derOk = mut(r => { r.derivados = [{ expresion: 'base.brecha + fact.meta.mejor_mes_monto', valor: total }]; r.estrategias[1].logra = `Si hacemos esto, logramos Q${total.toLocaleString('en-US')}.`; });
  const sinDer = mut(r => { r.estrategias[1].logra = `Si hacemos esto, logramos Q${total.toLocaleString('en-US')}.`; });
  if (!derOk.ok || sinDer.ok) console.log('     ', JSON.stringify({ derOk, sinDer, total }));
  ok(derOk.ok && !sinDer.ok, `una suma entre hechos se acepta SOLO si está en «derivados» (Q${total.toLocaleString('en-US')})`);
  const derMal = mut(r => { r.derivados = [{ expresion: 'base.brecha + fact.meta.mejor_mes_monto', valor: total + 500 }]; });
  ok(!derMal.ok && derMal.errores.some(e => /derivados\[1\]/.test(e) && new RegExp(String(total)).test(e)), 'UN DERIVADO MAL SUMADO ES RECHAZADO (se recalcula y no da lo mismo)');
  ok(!mut(r => { r.derivados = [{ expresion: 'esc.rapido.nominal * 2', valor: n('esc.rapido.nominal')! * 2 }]; }).ok && !mut(r => { r.derivados = [{ expresion: 'estrategia2.total - meta.monto', valor: 5 }]; }).ok && evaluarDerivado('base.brecha − esc.rapido.recurrente', p).valor === n('base.brecha')! - n('esc.rapido.recurrente')! && evaluarDerivado('meta.monto - (base.piso + esc.rapido.recurrente)', p).valor === n('meta.monto')! - n('base.piso')! - n('esc.rapido.recurrente')! && evaluarDerivado('meta.monto - (base.piso', p).valor === null && evaluarDerivado('base.piso base.listo', p).valor === null
    && n('esc.rapido.cierre_sin_timing') === n('base.piso')! + n('esc.rapido.recurrente')!,
    'un derivado solo admite ids del paquete unidos por + o −, con paréntesis (ni multiplicaciones ni ids inventados); cada escenario trae además su cierre sin el dinero de timing');
  ok(!mut(r => { r.estrategias.pop(); }).ok && !mut(r => { r.hallazgos = r.hallazgos.slice(0, 1); }).ok && !mut(r => { r.acciones_30_dias = ['una']; }).ok && !mut(r => { r.recomendacion.estrategia = 'Otra cosa'; }).ok && !mut(r => { r.estrategias[0].palancas = []; }).ok && !validarResumenMeta(null, p).ok && !validarResumenMeta({ titular: 'x' }, p).ok,
    'forma: exactamente 3 estrategias, 2 a 4 hallazgos, 3 a 5 acciones, la recomendación es una de las 3 y cada estrategia dice sus palancas');
  ok(!mut(r => { for (const h of r.hallazgos) h.hechos = ['base.listo']; for (const e of r.estrategias) e.hechos = ['esc.rapido.nominal']; }).ok, 'si nada cita la factibilidad histórica (hist.* o fact.*), se rechaza');

  console.log('\nB. Reintento y plantilla de respaldo (generador simulado)');
  const mala = clon(buena); mala.situacion += ' Llegaríamos a Q999,999.';
  const prompts: string[] = [];
  const gen = (respuestas: (ResumenMeta | Error)[]): Generador => async ({ prompt, system }) => { prompts.push(prompt); if (system !== PROMPT_META_V1) throw new Error('prompt del sistema distinto'); const r = respuestas[Math.min(prompts.length - 1, respuestas.length - 1)]; if (r instanceof Error) throw r; return { objeto: r, tokensIn: 1000, tokensOut: 200 }; };
  const r1 = await generarConReintento(p, gen([buena]));
  ok(r1.resumen !== null && r1.intentos.length === 1 && prompts.length === 1 && prompts[0].includes('"id":"base.brecha"'), 'si la primera respuesta pasa: una sola llamada, con el paquete de hechos en el mensaje');
  prompts.length = 0;
  const r2 = await generarConReintento(p, gen([mala, buena]));
  ok(r2.resumen !== null && r2.intentos.length === 2 && !r2.intentos[0].valido && r2.intentos[1].valido && prompts.length === 2 && /RECHAZADA/.test(prompts[1]) && /999,999/.test(prompts[1]) && prompts[1].includes('no está en el paquete de hechos'), 'si falla: UN reintento, con la lista de errores en el mensaje, y se queda con la respuesta corregida');
  prompts.length = 0;
  const r3 = await generarConReintento(p, gen([mala, mala, buena]));
  ok(r3.resumen === null && r3.intentos.length === 2 && prompts.length === 2 && r3.intentos.every(i => !i.valido && i.errores.length > 0), 'si vuelve a fallar: no hay tercer intento y NO hay texto que mostrar (resumen = null) → la pantalla usa la plantilla del 038');
  prompts.length = 0;
  const r4 = await generarConReintento(p, gen([new Error('la IA devolvió otra forma'), buena]));
  ok(r4.resumen !== null && r4.intentos.length === 2 && /otra forma/.test(r4.intentos[0].errores[0]), 'si la IA no devuelve la forma pedida, cuenta como un intento fallido y se reintenta');
  ok(/if \(!resumen\) return Response\.json\(\{ ok: false, error: 'NO_VALIDO', respaldo: true/.test(ruta) && /AVISO_RESPALDO/.test(ruta) && AVISO_RESPALDO === 'No se pudo generar el análisis con IA; este es el resumen automático' && /mostrarRespaldo/.test(tarjeta) && /respaldo \?\?/.test(tarjeta)
    && /if \(g\.ok\) \{ if \(intento\.valido\) id = g\.id; \}/.test(ruta), 'la ruta responde «respaldo» sin texto de la IA y la tarjeta muestra el resumen por plantilla con el aviso «No se pudo generar el análisis con IA; este es el resumen automático»');

  console.log('\nB. Permiso generar_analisis_meta (por datos) y lo que ve cada quien');
  const lista = correosAutorizados({ correos: ['Luis@GoldenTalent.org '] });
  const dec = (email: string, puedeVerMeta = true, sesion = true) => decidirGenerar({ sesion, puedeVerMeta, email, autorizados: lista });
  const d403 = (x: ReturnType<typeof dec>) => !x.ok && x.status === 403;
  ok(lista.join() === 'luis@goldentalent.org' && dec('luis@goldentalent.org').ok && dec('LUIS@goldentalent.org').ok, 'el correo de la lista (Luis) puede generar y regenerar');
  ok(d403(dec('rcontreras@goldentalent.org')) && d403(dec('alejandra.dieguez@goldentalent.org')) && d403(dec('contador@goldentalent.org')), 'OTRO ADMIN (Ricardo Contreras, Alejandra Diéguez) O EL CONTADOR RECIBEN 403: ser admin no alcanza');
  const sinSesion = dec('luis@goldentalent.org', true, false);
  ok(!sinSesion.ok && sinSesion.status === 401 && d403(dec('luis@goldentalent.org', false)) && d403(decidirGenerar({ sesion: true, puedeVerMeta: true, email: 'luis@goldentalent.org', autorizados: [] })) && correosAutorizados(null).length === 0 && correosAutorizados({ correos: 'luis@goldentalent.org' }).length === 0,
    'sin sesión → 401; sin ver_meta → 403; lista vacía o mal formada (o sin la 039) → nadie puede generar');
  // Render de la tarjeta: quién ve qué (sin navegador; el router de Next va simulado).
  (globalThis as unknown as { React: typeof React }).React = React;   // tsx compila el JSX de los componentes al modo clásico
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { AppRouterContext } = await import('next/dist/shared/lib/app-router-context.shared-runtime');
  const { ResumenEjecutivo } = await import('../src/components/meta/resumen-ejecutivo');
  const { ResumenImprimible } = await import('../src/components/meta/resumen-imprimible');
  type Est = import('../src/lib/db/meta-analisis').EstadoAnalisis; type An = import('../src/lib/db/meta-analisis').AnalisisMeta;
  const analisis = (id: string, vigente: boolean, titular = buena.titular): An => ({ id, mes: MES, metaSinIva: META, hechos: p, resultado: { ...buena, titular }, vigente, modelo: 'gemini-2.5-flash', promptVersion: PROMPT_VERSION, tokensIn: 1000, tokensOut: 200, costoUsd: 0.0008, creadoPor: 'luis@goldentalent.org', creado: '2026-12-01T04:50:00Z' });
  const pinta = (estado: Est, puedeGenerar: boolean, actual: { facturado: number; brecha: number } | null = null) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: { refresh() {}, push() {} } as never },
    createElement(ResumenEjecutivo, { mes: MES, meta: META, estado, puedeGenerar, actual, respaldo: 'Resumen automático de prueba.', nivelesCero: nivelesCero(), onUsar: () => {} })));
  const sin: Est = { migracion: true, vigente: null, anteriores: [], ultimoFallido: null }, con: Est = { migracion: true, vigente: analisis('a2', true), anteriores: [analisis('a1', false, 'Titular de la versión anterior')], ultimoFallido: null };
  const sinLuis = pinta(sin, true), sinOtro = pinta(sin, false), conLuis = pinta(con, true), conOtro = pinta(con, false);
  ok(/data-accion="generar-analisis"/.test(sinLuis) && /Generar análisis del mes/.test(sinLuis) && !/data-accion="generar-analisis"/.test(sinOtro) && /Todavía no hay análisis de este mes/.test(sinOtro) && !/Todavía no hay análisis/.test(sinLuis), 'mes sin análisis: Luis ve «Generar análisis del mes»; los demás ven «Todavía no hay análisis de este mes» y NO ven el botón');
  ok(/data-accion="regenerar-analisis"/.test(conLuis) && !/data-accion="regenerar-analisis"/.test(conOtro) && !/data-accion="generar-analisis"/.test(conOtro) && [conLuis, conOtro].every(h => h.includes('data-titular') && (h.match(/data-estrategia="/g) ?? []).length === 3 && /data-recomendacion/.test(h) && /data-accion="usar-como-escenario"/.test(h) && /Ver los hechos usados/.test(h) && /Generado con IA el 30-nov 22:50 con datos al 16-nov · revisá antes de decidir/.test(h) && /Versiones anteriores de este mes \(1\)/.test(h) && /Titular de la versión anterior/.test(h) && /data-recomendada="si"/.test(h)),
    'mes con análisis: admin y contador lo LEEN completo (titular, 3 estrategias, recomendación, pie «Generado con IA el 30-nov 22:50…», versiones anteriores); SOLO Luis ve «Regenerar»');
  const respaldoHtml = pinta({ ...sin, ultimoFallido: { creado: '2026-12-01T04:50:00Z', errores: 2 } }, false);
  ok(respaldoHtml.includes(AVISO_RESPALDO) && /Resumen automático de prueba\./.test(respaldoHtml) && !/data-titular/.test(respaldoHtml) && /data-falta-039/.test(pinta({ ...sin, migracion: false }, true)) && !/data-accion="generar-analisis"/.test(pinta({ ...sin, migracion: false }, true)),
    'si el último intento no pasó la validación se ve el resumen automático con su aviso (nunca el texto rechazado); sin la 039 la tarjeta lo dice y no ofrece generar');
  const viejo = pinta(con, false, { facturado: 80_000, brecha: n('base.brecha')! }), fresco = pinta(con, false, { facturado: n('base.facturado')!, brecha: n('base.brecha')! });
  ok(/data-aviso-datos/.test(viejo) && /Generado con datos del 16-nov; desde entonces el facturado subió de Q0(\.00)? a Q80,000/.test(viejo) && !/data-aviso-datos/.test(fresco) && cambioRelevante(100, 111) && !cambioRelevante(100, 109) && cambioRelevante(100, 89) && !cambioRelevante(null, 5),
    'si el facturado del mes o la brecha se movieron 10 % o más aparece el aviso «Generado con datos del…; desde entonces…» (solo aviso: no regenera)');
  const impreso = renderToStaticMarkup(createElement(ResumenImprimible, { analisis: analisis('a2', true), emisor: { nombre: 'Golden Talent S.A.', logoUrl: '/brand/logo-golden-talent.png' }, volverA: '/meta' }));
  ok(/data-logo/.test(impreso) && impreso.includes(buena.titular) && (impreso.match(/data-estrategia="/g) ?? []).length === 3 && /RECOMENDADA/.test(impreso) && /Revisá antes de decidir/.test(impreso) && /imprimir-documento/.test(impreso), 'versión imprimible: logo, titular, las 3 estrategias con la recomendada marcada y el pie');

  console.log('\nB. «Usar como escenario» y «Escuchar»');
  const cero = nivelesCero();
  const nvPrecio = nivelesDeEstrategia(p, ['precio'], cero), nvRapido = nivelesDeEstrategia(p, ['facturar_listo', 'tarifas', 'recuperar'], cero), nvCrec = nivelesDeEstrategia(p, ['volumen', 'cliente_nuevo'], cero);
  ok(nvPrecio.precio > 0 && nvPrecio.precio <= 0.1 && nvPrecio.facturar_listo === 0 && nvRapido.facturar_listo === 1 && nvRapido.tarifas === 1 && nvRapido.recuperar === 0.5 && nvRapido.precio === 0 && JSON.stringify(nvCrec.volumen) === JSON.stringify(p.niveles.crecimiento.volumen) && nvCrec.cliente_nuevo.n === p.niveles.crecimiento.cliente_nuevo.n
    && JSON.stringify(cero) === JSON.stringify(nivelesCero() as Niveles), '«Usar como escenario» carga en el escenario propio las palancas de la estrategia, al nivel del escenario armado que las usa (y nada más)');
  const voz = textoParaEscuchar(buena);
  ok(voz.length === 6 && voz[0] === buena.titular.replace(/Q(\d[\d,]*)/g, '$1 quetzales') && /^Estrategia 1: Facturar lo listo/.test(voz[2]) && /^Recomendación: Facturar lo listo/.test(voz[5]) && !voz.some(t => /acciones|advertencia/i.test(t)) && !voz.join(' ').includes('Q'), '«Escuchar» lee el titular, la situación, las 3 estrategias y la recomendación, con los montos dichos en quetzales');

  /* ───────────── C. Base ───────────── */
  if (MODO === 'local' || MODO === 'hit') {
    let db: Db;
    if (MODO === 'local') db = await dbLocal();
    else {
      for (const line of rd('.env.hit.vercel').split('\n')) { const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue; const [k, ...r] = t.split('='); process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, ''); }
      db = await dbHit();
    }
    console.log(`\nC. Base · ${db.nombre}`);
    const MES_DB = '2099-11-01', luis = 'luis@goldentalent.org';
    const falta = await db.falta();
    if (falta) ok(false, `la 039 no está aplicada en ${MODO.toUpperCase()} (${falta.slice(0, 90)}): la aplica el CFO, primero en HIT; después volver a correr «validate-meta-resumen.ts ${MODO}»`);
    else try {
      await db.limpiar();
      let llamadasIa = 0;
      const contar: Generador = async () => { llamadasIa++; return { objeto: buena, tokensIn: 1000, tokensOut: 200 }; };
      const fila = (r: ResumenMeta | null, valido: boolean, errores: string[] = []) => ({ meta_sin_iva: META, hechos: p, hechos_hash: 'hash-de-prueba', resultado: r, valido, errores, modelo: 'gemini-2.5-flash', prompt_version: PROMPT_VERSION, tokens_in: 1000, tokens_out: 200, costo_usd: 0.0008 });
      const g1 = await generarConReintento(p, contar);
      const id1 = await db.guardar(luis, '2099-11-17', fila(g1.resumen, true));
      let filas = await db.filas(MES_DB);
      ok(filas.length === 1 && filas[0].id === id1 && filas[0].vigente && filas[0].valido && filas[0].creado_por === luis && String(filas[0].mes).slice(0, 10) === MES_DB && llamadasIa === 1, 'generar: el análisis válido queda guardado y vigente (mes al día 1, quién lo generó)');
      // Entrar a la página = leer lo guardado: cero llamadas a la IA.
      for (let i = 0; i < 5; i++) await db.filas(MES_DB);
      ok(llamadasIa === 1 && (await db.filas(MES_DB)).length === 1, 'ENTRAR A LA PÁGINA NO LLAMA A LA IA: leer el análisis guardado cinco veces deja el contador de llamadas donde estaba y no crea filas');
      const id2 = await db.guardar(luis, MES_DB, fila({ ...buena, titular: 'Segunda lectura' }, true));
      filas = await db.filas(MES_DB);
      ok(filas.length === 2 && filas.filter(f => f.vigente).length === 1 && filas.find(f => f.id === id2)!.vigente && !filas.find(f => f.id === id1)!.vigente && filas.find(f => f.id === id1)!.valido && filas.find(f => f.id === id1)!.resultado?.titular === buena.titular,
        'REGENERAR DEJA LA VERSIÓN ANTERIOR COMO NO VIGENTE (no la borra) y hay UN SOLO VIGENTE POR MES');
      const id3 = await db.guardar(luis, MES_DB, fila(mala, false, ['situacion: el número «Q999,999» no está en el paquete']));
      filas = await db.filas(MES_DB);
      ok(filas.length === 3 && !filas.find(f => f.id === id3)!.vigente && !filas.find(f => f.id === id3)!.valido && filas.find(f => f.id === id2)!.vigente && filas.filter(f => f.vigente).length === 1, 'un intento que no pasó la validación se guarda para auditoría, NUNCA es vigente y no desplaza al vigente');
      ok((await db.forzarVigente(id1)).length > 0 && (await db.forzarVigente(id3)).length > 0 && (await db.filas(MES_DB)).filter(f => f.vigente).length === 1, 'la base misma lo impide: marcar a mano un segundo vigente (índice único) o un inválido como vigente (check) falla');
      const otroMes = await db.guardar(luis, '2099-12-01', fila(buena, true));
      ok((await db.filas('2099-12-01')).some(f => f.id === otroMes && f.vigente) && (await db.filas(MES_DB)).filter(f => f.vigente).length === 1, 'cada mes tiene su propio vigente');
      ok(/ANALISIS_SIN_HECHOS/.test(await intenta(() => db.guardar(luis, MES_DB, { ...fila(buena, true), hechos: null }))) && /ANALISIS_VALIDO_SIN_RESULTADO/.test(await intenta(() => db.guardar(luis, MES_DB, fila(null, true)))) && (await db.filas(MES_DB)).find(f => f.id === id2)!.vigente,
        'la RPC rechaza un análisis sin hechos o uno «válido» sin resultado, y al fallar no le quita el vigente al mes (transaccional)');
      ok(correosAutorizados(await db.config()).join() === luis, `app_config.generar_analisis_meta: arranca solo con ${luis}`);
      if (db.local) {
        const rls = await db.local.sql<{ relname: string; relrowsecurity: boolean }>("select relname, relrowsecurity from pg_class where relname in ('app_config', 'meta_analisis')");
        const anon = await db.local.sql<{ t: boolean }>("select has_table_privilege('anon', 'meta_analisis', 'select') or has_table_privilege('authenticated', 'meta_analisis', 'insert') or has_table_privilege('anon', 'app_config', 'select') or has_table_privilege('authenticated', 'app_config', 'update') or has_function_privilege('anon', 'meta_analisis_guardar(text, date, jsonb)', 'execute') or has_function_privilege('authenticated', 'meta_analisis_guardar(text, date, jsonb)', 'execute') as t");
        const srv = await db.local.sql<{ t: boolean }>("select has_table_privilege('service_role', 'meta_analisis', 'select') and has_table_privilege('service_role', 'app_config', 'select') and has_function_privilege('service_role', 'meta_analisis_guardar(text, date, jsonb)', 'execute') as t");
        ok(rls.length === 2 && rls.every(x => x.relrowsecurity) && !anon[0].t && srv[0].t, 'RLS activo en app_config y meta_analisis; anon y authenticated sin acceso a las tablas ni a la RPC; service_role sí');
        await db.local.sql("update app_config set valor = '{\"correos\": [\"luis@goldentalent.org\", \"otro@goldentalent.org\"]}'::jsonb where clave = 'generar_analisis_meta'");
        await db.local.reaplicar039();
        ok(correosAutorizados(await db.config()).length === 2, 'volver a aplicar la 039 NO pisa una lista de correos ya editada');
        const ayuda = await db.local.sql<{ n: number; veces: number; tags: string }>("select count(*)::int as n, (length(max(contenido)) - length(replace(max(contenido), '## 6 · Resumen ejecutivo con IA', ''))) / length('## 6 · Resumen ejecutivo con IA') as veces, max(tags_contextuales) as tags from ayuda where slug = 'meta-del-mes'");
        ok(ayuda[0].n === 1 && Number(ayuda[0].veces) === 1 && /resumen ejecutivo/.test(ayuda[0].tags) && (ayuda[0].tags.match(/resumen ejecutivo/g) ?? []).length === 1, 'ayuda: la sección «Resumen ejecutivo con IA» queda UNA sola vez aunque la 039 se aplique tres veces');
      }
    } finally { await db.limpiar(); }
  } else console.log('\nC. Base: omitida (correr con «local» o «hit»)');

  console.log(`\n== ${pass} 🟢 / ${fail} 🔴 ==\n`);
  process.exit(fail ? 1 : 0);
})();
