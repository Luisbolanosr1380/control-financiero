/**
 * INTERMEDIARIOS EN POR FACTURAR (040) — validador.
 *
 *  A. Estático: la 040 (tablas con RLS, columnas, semilla acotada, las RPC que redefine conservan lo anterior) y la app
 *     (el sync, el webhook y «Re-resolver» no escriben facturacion_pagador / pagador_alias; acciones con permiso; el
 *     «Generado por» no llega al PDF ni al link público).
 *  B. Puro: resolución del cliente (asignación → alias → falta asignar), forma B sin cambios, prefijos y sugerencias
 *     (TALENT TRACK AI / BAC nunca se sugiere), sugerencia de quién paga por nombre, chips y resumen.
 *  C. Base EN MEMORIA (modo `local`): cadena 001 → 039, datos como los de Golden (CIBUS mapeada a su propio NIT, GRUPO
 *     APOLO sin mapear, WALMART/* mapeadas y sin mapear, TALENT TRACK AI / BAC), y recién entonces la 040: la semilla,
 *     la cola por intermediario, «sin mapear», producción por intermediario y el ciclo completo del brief con la
 *     MISMA resolución de la app (clasificarExpediente) escrita con SQL directo.
 *  D. Solo `hit` (necesita la 040 en HIT): el mismo ciclo por la capa de datos de la app (marcarIntermediario,
 *     asignarPagador, procesarExpedientes = sync / webhook, «Re-resolver», prefijo en el sync). Siembra con el prefijo
 *     INTV- y limpia al terminar.
 *  G. Solo `golden` (SOLO LECTURA): cuántos expedientes de Cibus y Grupo Apolo en cola resolverían las sugerencias por
 *     nombre y cuántos quedan para asignar a mano. Y quién paga de punta a punta: lo guardado en las tablas = lo que lee
 *     leerPagadores = lo aplicado en el espejo (ningún expediente con quién paga sigue en «falta asignar»).
 *
 * Uso: npx tsx scripts/validate-intermediarios.ts local      (A, B y C; no toca HIT ni Golden; necesita @electric-sql/pglite,
 *                                                           en node_modules o en la carpeta de PGLITE_DIR)
 *      npx tsx scripts/validate-intermediarios.ts hit [--solo-limpiar]
 *      npx tsx scripts/validate-intermediarios.ts golden     (A, B y G; no escribe nada)
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import Module, { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cargarEnvHit } from './_solo-hit';
import type { ExpedienteAgenda } from '../src/lib/facturacion-agenda/tipos';
import type { Tarifa } from '../src/lib/tarifario/lookup';
import type { ContextoPrecio } from '../src/lib/facturacion-agenda/mapeo';

const BASE = (process.argv[2] ?? 'local').toLowerCase();
if (!['local', 'hit', 'golden'].includes(BASE)) { console.error('Uso: validate-intermediarios.ts local | hit | golden'); process.exit(2); }
// hit ESCRIBE (parte D): credenciales por la guarda. golden es SOLO LECTURA (parte G).
if (BASE === 'hit') cargarEnvHit('validate-intermediarios.ts');
else if (BASE === 'golden') for (const line of fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8').split('\n')) {
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('='); process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}
// `server-only` no existe fuera de Next: en un script es un módulo vacío.
const vacio = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'intermediarios-')), 'vacio.cjs'); fs.writeFileSync(vacio, 'module.exports = {};');
const resolver = (Module as unknown as { _resolveFilename: (...a: unknown[]) => string })._resolveFilename;
(Module as unknown as { _resolveFilename: (...a: unknown[]) => string })._resolveFilename = function (this: unknown, req: unknown, ...rest: unknown[]) { return req === 'server-only' ? vacio : resolver.call(this, req, ...rest); };

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const rd = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const SQL040 = 'supabase/migrations/040_intermediarios.sql';

/** Expediente de la Agenda de prueba: estudio SOCIO EMPRESARIAL terminado, con cobro pendiente. */
const exp = (id: string, empresaId: string, empresa: string, nombre: string, extra: Partial<ExpedienteAgenda> = {}): ExpedienteAgenda => ({
  id, nombre, empresa: { id: empresaId, nombre: empresa }, tipoPrueba: 'SOCIO EMPRESARIAL', procesoSolicitado: 'SOCIO EMPRESARIAL', deptoVisita: 'GUATEMALA', statusProceso: 'TERMINADO',
  terminado: true, cancelado: false, eliminado: false, fechaIngreso: '2026-11-10', fechaEntrega: '2026-11-20', cobro: { statusCobro: 'PENDIENTE' }, actualizadoEn: '2026-11-20T15:00:00.000Z', ...extra,
});
const T = (id: string, nit: string, tipo: string, cat: string, ter: string, monto: number): Tarifa => ({ id, nit, razonSocial: 'VAL', tipoPrueba: tipo, categoria: cat, territorio: ter, monto, anio: '2026', aprobadoPor: 'x', aprobadoEn: '2026-01-01', activo: true });

(async () => {
  const { clasificarExpediente, expedienteALocal } = await import('../src/lib/facturacion-agenda/mapeo');
  const { claveGrupo } = await import('../src/lib/facturacion-agenda/resumen');
  const I = await import('../src/lib/facturacion-agenda/intermediarios');
  const { normalizarTexto } = await import('../src/lib/tarifario/canon');

  /* ───────────── A. Estático ───────────── */
  console.log('\nA. Estático');
  const sql = rd(SQL040), sinComentarios = sql.replace(/--.*$/gm, '');
  const fnSql = (nombre: string) => { const i = sql.indexOf(`create or replace function ${nombre}(`); return i < 0 ? '' : sql.slice(i, sql.indexOf('$fn$;', i)); };
  ok(/create table if not exists intermediarios \(/.test(sql) && /airtable_id\s+text not null unique default fase2_nuevo_id\(\) check \(airtable_id ~ '\^sbw\[0-9a-f\]\{14\}\$'\)/.test(sql) && /nombre\s+text not null/.test(sql) && /prefijo_agenda\s+text check/.test(sql)
    && /create unique index if not exists intermediarios_prefijo_activo on intermediarios \(prefijo_agenda\) where activo and prefijo_agenda is not null/.test(sql),
    '040: intermediarios (id, airtable_id obligatorio con formato sbw + 14 hex, nombre, prefijo_agenda normalizado y único entre activos, activo, creado_por, created_at)');
  ok(/alter table cliente_externo add column if not exists intermediario_id uuid references intermediarios\(id\)/.test(sql) && /alter table cliente_externo add column if not exists pagador_por_expediente boolean not null default false/.test(sql) && /check \(not pagador_por_expediente or intermediario_id is not null\)/.test(sql),
    '040: cliente_externo gana intermediario_id y pagador_por_expediente (default false; forma A exige intermediario)');
  ok(/create table if not exists facturacion_pagador \(/.test(sql) && /primary key \(fuente, id_externo\)/.test(sql) && /cliente_id\s+uuid not null references clientes\(id\)/.test(sql) && /asignado_por\s+text/.test(sql) && /asignado_en\s+timestamptz not null default now\(\)/.test(sql)
    && /create table if not exists pagador_alias \(/.test(sql) && /primary key \(empresa_id_externo, nombre_normalizado\)/.test(sql),
    '040: facturacion_pagador (PK fuente + id_externo, cliente, quién y cuándo) y pagador_alias (PK empresa + nombre normalizado) en tablas aparte');
  ok(['intermediarios', 'facturacion_pagador', 'pagador_alias'].every(t => new RegExp(`alter table ${t} enable row level security`).test(sql) && new RegExp(`revoke all on ${t} from anon, authenticated`).test(sql) && new RegExp(`grant all on ${t} to service_role`).test(sql)),
    '040: las tres tablas con RLS y solo service_role');
  ok(!/^\s*(begin|commit)\s*;/im.test(sinComentarios) && !/drop table|drop function|truncate|delete from/i.test(sinComentarios), '040: idempotente, sin drop de tablas / funciones, delete, truncate ni begin / commit');
  const semilla = sinComentarios.slice(sinComentarios.indexOf("insert into intermediarios (nombre, prefijo_agenda, creado_por)"), sinComentarios.indexOf('update ayuda'));
  ok(/\('Cibus', null::text\), \('Grupo Apolo', null::text\), \('Walmart', 'WALMART'\)/.test(semilla) && (semilla.slice(0, semilla.indexOf('as v(nombre, prefijo)')).match(/\('[^']+', (null::text|'[^']+')\)/g) ?? []).length === 3 && /i\.nombre in \('Cibus', 'Grupo Apolo'\)/.test(semilla),
    'semilla: Cibus y Grupo Apolo (forma A) y Walmart (prefijo WALMART). Nada más');
  ok(!/set\s+nit\s*=|set[^;]*cliente_id\s*=/i.test(semilla) && /on conflict \(fuente, empresa_id_externo\) do nothing/.test(semilla), 'semilla: a una fila existente solo le pone la etiqueta; nunca cambia su NIT ni su cliente (los mapeos WALMART/* siguen ligados a su cliente)');
  const redefinidas = [...sql.matchAll(/create or replace function (\w+)\(/g)].map(m => m[1]).sort();
  ok(JSON.stringify(redefinidas) === JSON.stringify(['facturacion_agenda_sin_mapear', 'facturacion_empresas_agenda', 'facturacion_intermediarios_resumen', 'facturacion_produccion_mensual', 'intermediario_normalizar', 'intermediario_prefijo']),
    `no toca el tarifario, la regla FEL (030), los paquetes (034/036), el precio especial (037), la emisión ni el sync: solo define ${redefinidas.join(', ')}`);
  const prod = fnSql('facturacion_produccion_mensual'), prod037 = (() => { const s = rd('supabase/migrations/037_precio_especial_prueba.sql'); const i = s.indexOf('create or replace function facturacion_produccion_mensual('); return s.slice(i, s.indexOf('$fn$;', i)); })();
  const sin040 = prod.replace(/,\n\s*coalesce\(im\.nombre, ''\) as intermediario\s+-- 040/, '').replace(/\n\s*left join cliente_externo cx[^\n]*\n\s*left join intermediarios im[^\n]*/, '').replace('select mes, linea, nit_resuelto, empresa, intermediario,', 'select mes, linea, nit_resuelto, empresa,').replace(', (mes, intermediario))', ')')
    .replace(/\n\s*'por_intermediario',[^\n]*/, '').replace(/ - 'intermediario'/g, '').replace(' and a.intermediario is null)', ')');
  ok(sin040 === prod037, 'facturacion_produccion_mensual: igual a la de la 037 (monto efectivo, paquetes, cobrado) más el corte por_intermediario');
  const sm = fnSql('facturacion_agenda_sin_mapear'), sm034 = (() => { const s = rd('supabase/migrations/034_paquetes_prepagados.sql'); const i = s.indexOf('create or replace function facturacion_agenda_sin_mapear('); return s.slice(i, s.indexOf('$fn$;', i)); })();
  const smSin040 = sm.replace(', i.nombre as intermediario', '').replace(/\n\s*left join cliente_externo m on[^\n]*\n\s*left join intermediarios i on[^\n]*/, '').replace(/\n\s*and not coalesce\(m\.pagador_por_expediente, false\)[^\n]*/, '').replace(/,\n\s*min\(intermediario\)\s+as intermediario/, '');
  ok(smSin040 === sm034, 'facturacion_agenda_sin_mapear: igual a la de la 034 más «fuera la forma A» y la etiqueta del intermediario');
  ok(/facturacion_componente_en_cola\(c, e\)/.test(fnSql('facturacion_intermediarios_resumen')) && /coalesce\(c\.monto_ajustado, c\.monto_calculado, 0\)/.test(fnSql('facturacion_intermediarios_resumen')), 'la cola por intermediario usa la misma regla de cola (facturacion_componente_en_cola) y el monto efectivo (037)');
  ok(/update ayuda/.test(sql) && /contenido not like '%\*\*Intermediarios:\*\*%'/.test(sql) && /traen el negocio pero no pagan/.test(sql), 'ayuda: párrafo «Intermediarios» con append idempotente');

  const dbAg = rd('src/lib/db/facturacion-agenda.ts'), acc = rd('src/lib/db/intermediarios-acciones.ts'), actions = rd('src/app/(app)/por-facturar/actions.ts');
  ok(!/from\('(facturacion_pagador|pagador_alias)'\)/.test(dbAg) && !/facturacion_pagador|pagador_alias/.test((rd('src/app/api/webhook/agenda-facturacion/route.ts') + rd('src/app/api/cron/traer-facturacion-agenda/route.ts')).replace(/\/\/.*$/gm, '')) && !/(facturacion_pagador|pagador_alias)/.test(rd('supabase/migrations/025_fecha_resultado_prueba.sql')),
    'el sync, el webhook y «Re-resolver» (facturacion-agenda.ts, las rutas del webhook y del cron, y la RPC de componentes) no escriben facturacion_pagador ni pagador_alias');
  ok((acc.match(/from\('facturacion_pagador'\)\.(upsert|delete)/g) ?? []).length >= 2 && /from\('pagador_alias'\)\.upsert/.test(acc) && /asignado_por: actor, asignado_en: ahora/.test(acc), 'solo las acciones de «Quién paga» escriben esas tablas, con quién y cuándo');
  const accionesInt = ['marcarIntermediarioAction', 'confirmarPrefijoAction', 'quitarIntermediarioAction', 'asignarPagadorAction', 'aplicarSugerenciasPagadorAction', 'quitarPagadorAction'];
  ok(accionesInt.every(a => { const i = actions.indexOf(`export async function ${a}(`); return i > 0 && /autorizar\('facturar_agenda'\)/.test(actions.slice(i, i + 400)); }), `permisos: las ${accionesInt.length} acciones que escriben piden 'facturar_agenda' (admin y contador, igual que el mapeo)`);
  const { puede } = await import('../src/lib/auth/roles');
  ok(puede('admin', 'facturar_agenda') && puede('contador', 'facturar_agenda') && !puede('lectura' as never, 'facturar_agenda'), "roles: 'facturar_agenda' = admin y contador");
  const publicos = ['src/components/por-facturar/detalle-imprimible.tsx', ...fs.readdirSync(path.join(process.cwd(), 'src/app/aprobar-detalle'), { recursive: true } as never).map(f => `src/app/aprobar-detalle/${f}`).filter(f => /\.tsx?$/.test(f)), ...fs.readdirSync(path.join(process.cwd(), 'src/app/imprimir'), { recursive: true } as never).map(f => `src/app/imprimir/${f}`).filter(f => /\.tsx?$/.test(f))];
  ok(publicos.length > 2 && publicos.every(f => !/generadoPor|Generado por|intermediari/i.test(rd(f))) && !/create or replace function detalle_link_contenido/.test(sql), `«Generado por: …» es interno: no aparece en el PDF del detalle ni en el link público (${publicos.length} archivos revisados; la RPC del link no se toca)`);
  ok(/data-observaciones-internas=\{procesos\.generadoPor\}/.test(rd('src/components/por-facturar/procesos-agenda-section.tsx')) && /data-observaciones-internas=\{datos\.generadoPor\}/.test(rd('src/components/por-facturar/detalle-view.tsx')), 'la factura y el detalle (pantallas internas) muestran «Observaciones internas: Generado por: …»');
  const landing = rd('src/components/por-facturar/por-facturar-client.tsx'), lista = rd('src/components/por-facturar/sin-mapear-lista.tsx'), grupo = rd('src/components/por-facturar/grupo-detalle.tsx'), qp = rd('src/components/por-facturar/quien-paga.tsx');
  ok(/data-bloque="intermediarios"/.test(landing) && /por asignar quién paga/.test(landing) && /data-chip-via/.test(landing) && /setVia\(/.test(landing), 'landing: bloque «Intermediarios», clic filtra los grupos, chip «vía …» y «Cibus · Intermediario · N por asignar quién paga»');
  ok(/data-accion="es-intermediario"/.test(lista) && /¿Cada expediente lo paga una empresa distinta\?/.test(lista) && /Parece que estos tienen intermediario/.test(lista) && /data-accion="confirmar-prefijo"/.test(lista), '«Sin mapear»: acción «Es intermediario» (nombre + la pregunta) y sugerencia de prefijos con «Confirmar» por prefijo');
  ok(/data-col="quien-paga"/.test(grupo) && /QuienPagaDialogo/.test(grupo) && /ModalClienteForm/.test(qp) && /nombreInicial=\{nombre\}/.test(qp) && /data-accion="aplicar-sugerencias"/.test(qp) && /data-accion="aceptar-sugerencia"/.test(qp) && !/window\.(confirm|alert|prompt)\(/.test(qp + lista + landing),
    'detalle de la empresa de forma A: columna «Quién paga» con buscador, «Crear cliente» (nombre prellenado), sugerencia y «Aplicar sugerencias»; sin diálogos del navegador');
  ok(/data-tabla="por-intermediario"/.test(rd('src/components/por-facturar/produccion-mensual.tsx')), 'producción mensual: tabla opcional «por intermediario»');

  /* ───────────── B. Puro ───────────── */
  console.log('\nB. Puro');
  const NIT_RINNAI = '50000011', NIT_KAVE = '50000022', NIT_CIBUS = '50000099', NIT_GTL = '50000033';
  const tarifas = [T('t1', NIT_RINNAI, 'SOCIOECONOMICO EMPRESARIAL', 'UNICA', 'METROPOLITANA', 600), T('t2', NIT_RINNAI, 'SOCIOECONOMICO EMPRESARIAL', 'UNICA', 'DEPARTAMENTAL', 700), T('t3', NIT_CIBUS, 'SOCIOECONOMICO EMPRESARIAL', 'UNICA', 'METROPOLITANA', 500), T('t4', NIT_GTL, 'SOCIOECONOMICO EMPRESARIAL', 'UNICA', 'METROPOLITANA', 550)];
  const ctx0: ContextoPrecio = { tarifas, nitPorEmpresa: new Map([['emp-wgtl', NIT_GTL]]), pagadorPorExpediente: new Set(['emp-apolo']), pagadorDeExpediente: new Map(), pagadorAlias: new Map() };
  const ap1 = exp('AP-1', 'emp-apolo', 'GRUPO APOLO', 'RINNAI GUATEMALA');
  const c0 = clasificarExpediente(ap1, ctx0);
  ok(c0.estado === 'cliente_sin_mapear' && c0.detalle === 'Intermediario: falta asignar quién paga' && c0.nit === null && c0.pagadorClienteId === null && c0.pruebas.every(p => p.estadoTarifa === 'cliente_sin_mapear' && p.detalleTarifa === I.DETALLE_FALTA_PAGADOR),
    "un expediente de Grupo Apolo sin pagador → cliente_sin_mapear con detalle_tarifa = 'Intermediario: falta asignar quién paga'");
  const ctx1: ContextoPrecio = { ...ctx0, pagadorDeExpediente: new Map([['AP-1', { nit: NIT_RINNAI, clienteId: 'uuid-rinnai' }]]), pagadorAlias: new Map([[I.claveAlias('emp-apolo', 'RINNAI GUATEMALA'), { nit: NIT_RINNAI, clienteId: 'uuid-rinnai' }]]) };
  const c1 = clasificarExpediente(ap1, ctx1), l1 = expedienteALocal(ap1, c1);
  ok(c1.estado === 'resuelta' && c1.nit === NIT_RINNAI && c1.monto === 600 && c1.pagadorClienteId === 'uuid-rinnai' && claveGrupo({ nitResuelto: l1.nitResuelto, empresaIdExterno: l1.empresaIdExterno }) === `n-${NIT_RINNAI}`,
    `le asigno «RINNAI GUATEMALA» → pasa al grupo n-${NIT_RINNAI} con su tarifa (Q600 sin IVA); claveGrupo no cambió`);
  const cAlias = clasificarExpediente(exp('AP-9', 'emp-apolo', 'GRUPO APOLO', '  Rinnai   Guatemalá '), ctx1);
  ok(cAlias.estado === 'resuelta' && cAlias.nit === NIT_RINNAI && I.resolverPagador({ id: 'AP-9', nombre: 'rinnai guatemala', empresa: { id: 'emp-apolo' } }, ctx1)?.por === 'alias', 'un expediente nuevo del mismo proveedor entra resuelto por el alias (sin tildes, mayúsculas ni espacios de más)');
  const ctx2: ContextoPrecio = { ...ctx1, pagadorDeExpediente: new Map([['AP-9', { nit: NIT_KAVE, clienteId: 'uuid-kave' }]]) };
  ok(I.resolverPagador({ id: 'AP-9', nombre: 'RINNAI GUATEMALA', empresa: { id: 'emp-apolo' } }, ctx2)?.nit === NIT_KAVE && I.resolverPagador({ id: 'AP-9', nombre: 'RINNAI GUATEMALA', empresa: { id: 'emp-apolo' } }, ctx2)?.por === 'asignado', 'orden: 1) facturacion_pagador del expediente; 2) pagador_alias');
  ok(clasificarExpediente(exp('OT-1', 'emp-otra', 'OTRA EMPRESA', 'RINNAI GUATEMALA'), ctx1).estado === 'cliente_sin_mapear' && !/Intermediario/.test(clasificarExpediente(exp('OT-1', 'emp-otra', 'OTRA EMPRESA', 'RINNAI GUATEMALA'), ctx1).detalle), 'el alias es por empresa: el mismo nombre en otra empresa de la Agenda no resuelve (ni cambia su mensaje de «sin mapear»)');
  const cB = clasificarExpediente(exp('WG-1', 'emp-wgtl', 'WALMART/GTL', 'JUAN PEREZ'), ctx1);
  ok(cB.estado === 'resuelta' && cB.nit === NIT_GTL && cB.pagadorClienteId === undefined, 'forma B (WALMART/GTL): la resolución no cambia; manda el mapeo de la empresa');
  const ctxCibus: ContextoPrecio = { ...ctx0, nitPorEmpresa: new Map([['emp-cibus', NIT_CIBUS]]), pagadorPorExpediente: new Set(['emp-cibus']) };
  ok(clasificarExpediente(exp('CI-1', 'emp-cibus', 'CIBUS', 'KAVE HOME'), ctxCibus).estado === 'cliente_sin_mapear', 'una empresa de forma A que tenía NIT propio (Cibus) deja de facturar todo a ese NIT: manda quién paga cada expediente');
  ok(clasificarExpediente(exp('AP-P', 'emp-apolo', 'GRUPO APOLO', 'RINNAI GUATEMALA', { tipoPrueba: 'PSICOMETRICAS' }), ctx1).estado === 'excluido_psicometrica', 'las psicométricas siguen excluidas (ganan primero), también en un intermediario');

  ok(I.prefijoDe('WALMART/GTL') === 'WALMART' && I.prefijoDe('grupo asys/ GURO') === 'GRUPO ASYS' && I.prefijoDe('TALENT TRACK AI / BAC') === 'TALENT TRACK AI' && I.prefijoDe('CIBUS') === '' && I.prefijoDe('/X') === '', 'prefijoDe: lo que va antes de la primera «/», normalizado');
  ok(I.calzaPrefijo('WALMART/XYZ', 'WALMART') && I.calzaPrefijo('Walmart / Xyz', 'WALMART') && !I.calzaPrefijo('WALMARTS/XYZ', 'WALMART') && !I.calzaPrefijo('WALMART', 'WALMART') && !I.calzaPrefijo('NOVEX /TALENT TRACK AI', 'NOVEX'), 'calzaPrefijo: «WALMART/XYZ» calza con WALMART; «WALMARTS/…», «WALMART» solo y «… /TALENT TRACK AI» no');
  const emp = (id: string, nombre: string, n = 1, int: string | null = null) => ({ empresaIdExterno: id, empresaNombreExterno: nombre, expedientes: n, intermediarioId: int });
  const empresasGolden = [emp('w1', 'WALMART/GTL', 5), emp('w2', 'WALMART/GUATEX', 3), emp('w3', 'WALMART/TRANSPORTES JC', 2), emp('a1', 'GRUPO ASYS/CUENTAME S.A.', 9), emp('a2', 'GRUPO ASYS/ GURO', 2), emp('c1', 'CODACA / ABESA'), emp('c2', 'CODACA/HINO'), emp('i1', 'ILP/TRANSPORTES LUCERO'), emp('i2', 'ILP/TRANSPORTES PTC'),
    emp('t1', 'TALENT TRACK AI / BAC', 8), emp('t2', 'TALENT TRACK AI /PHARMALAT', 4), emp('t3', 'TALENT TRACKAI /GRUPO BLOQUE'), emp('t4', 'TALENTTRACKAI/ROCCETI'), emp('k1', 'KOREI /TALENT TRANCK AI', 23), emp('n1', 'NEONET / TALENTTRACKAI|', 33), emp('n2', 'NEONET / OTRA'), emp('g1', 'GOLDEN TALENT / EL SALVADOR'), emp('g2', 'GOLDEN TALENT / INQUILINOS'),
    emp('s1', 'SAUL E. MENDEZ/TALENT TRACK AI', 16), emp('b1', 'BANCO CUSCATLAN/TCU', 148), emp('x1', 'CIBUS', 71), emp('x2', 'GRUPO APOLO', 22)];
  const sug = I.sugerirPrefijos(empresasGolden);
  ok(JSON.stringify(sug.map(s => `${s.prefijo} (${s.empresas.length})`)) === JSON.stringify(['WALMART (3)', 'GRUPO ASYS (2)', 'CODACA (2)', 'ILP (2)']), `sugerencias: ${sug.map(s => `${s.prefijo} (${s.empresas.length})`).join(', ')}`);
  ok(!sug.some(s => /TALENT|GOLDEN|KOREI|NEONET|SAUL|CUSCATLAN/.test(s.prefijo)), '«TALENT TRACK AI / BAC» no se sugiere; tampoco GOLDEN TALENT*, ni KOREI / NEONET / SAUL E. MENDEZ (TalentTrack después de la «/»), ni un prefijo de una sola empresa');
  ok(!I.sugerirPrefijos(empresasGolden, [{ prefijoAgenda: 'WALMART', activo: true }]).some(s => s.prefijo === 'WALMART') && !I.sugerirPrefijos(empresasGolden.map(e => (e.empresaIdExterno.startsWith('c') ? { ...e, intermediarioId: 'x' } : e))).some(s => s.prefijo === 'CODACA'), 'un prefijo que ya es de un intermediario, o empresas ya etiquetadas, no se vuelven a sugerir');
  ok(I.nombreDesdePrefijo('GRUPO ASYS') === 'Grupo Asys' && I.nombreDesdePrefijo('ILP') === 'ILP' && I.nombreDesdePrefijo('WALMART') === 'Walmart', 'nombre propuesto: «Grupo Asys», «ILP», «Walmart»');
  const clientesVal = [{ id: 'c-rinnai', name: 'Rinnai Guatemala', nit: '5000001-1', razonSocial: 'RINNAI GUATEMALA, SOCIEDAD ANONIMA' }, { id: 'c-kave', name: 'KAVE HOME', nit: NIT_KAVE }, { id: 'c-dup1', name: 'DE MOTORS', nit: '50000044' }, { id: 'c-dup2', name: 'De Motors, S.A.', nit: '50000055' }, { id: 'c-sin', name: 'ARTISAN', nit: 'CF' }];
  const ind = I.indicePagadores(clientesVal);
  ok(I.sugerirPagador('RINNAI GUATEMALA', ind)?.id === 'c-rinnai' && I.sugerirPagador('Rinnai Guatemala, S.A.', ind)?.id === 'c-rinnai' && I.sugerirPagador('kave home', ind)?.id === 'c-kave', 'sugerencia de quién paga: el nombre del expediente coincide con la razón social o el nombre de la empresa (sin tildes, puntuación ni «S.A.»)');
  ok(I.sugerirPagador('DE MOTORS S.A.', ind) === null && I.sugerirPagador('ARTISAN', ind) === null && I.sugerirPagador('NO EXISTE', ind) === null && I.sugerirPagador('', ind) === null, 'no sugiere si el nombre es de dos clientes distintos, si el cliente no tiene NIT o si no coincide');
  const filasVal = [
    { intermediarioId: 'i-ap', airtableId: 'sbw1', nombre: 'Grupo Apolo', pagadorPorExpediente: true, nit: null, empresaIdExterno: 'emp-apolo', empresaNombreExterno: 'GRUPO APOLO', expedientes: 2, pruebas: 2, totalSinIva: 0 },
    { intermediarioId: 'i-ap', airtableId: 'sbw1', nombre: 'Grupo Apolo', pagadorPorExpediente: true, nit: NIT_RINNAI, empresaIdExterno: null, empresaNombreExterno: 'GRUPO APOLO', expedientes: 1, pruebas: 1, totalSinIva: 600 },
    { intermediarioId: 'i-ci', airtableId: 'sbw2', nombre: 'Cibus', pagadorPorExpediente: true, nit: NIT_RINNAI, empresaIdExterno: null, empresaNombreExterno: 'CIBUS', expedientes: 1, pruebas: 1, totalSinIva: 600 },
  ];
  const res = I.resumirIntermediarios(filasVal), via = I.viaPorNit(res);
  ok(res[0].nombre === 'Grupo Apolo' && res[0].expedientes === 3 && res[0].conPagador === 1 && res[0].faltan === 2 && res[0].totalSinIva === 600 && res[0].pendientes[0].empresaIdExterno === 'emp-apolo', 'resumen por intermediario: expedientes en cola, con quién paga, faltan y total sin IVA');
  ok(I.textoVia(via[NIT_RINNAI].sort()) === 'vía Cibus +1' && I.textoVia(['Cibus']) === 'vía Cibus' && I.textoVia([]) === '' && I.textoGeneradoPor(['Cibus', 'Cibus']) === 'Generado por: Cibus' && I.textoGeneradoPor([]) === '', 'chip «vía Cibus» / «vía Cibus +1» y observación interna «Generado por: Cibus»');
  const { parseProduccion } = await import('../src/lib/facturacion-agenda/produccion');
  ok(parseProduccion({ por_intermediario: [{ mes: '2026-11', intermediario: 'Cibus', terminado_n: 2, terminado_q: '1200.00' }] }).por_intermediario[0].terminado_q === 1200 && parseProduccion({}).por_intermediario.length === 0, 'producción: por_intermediario se lee; una base sin la 040 da []');

  /* ───────────── C. Base en memoria ───────────── */
  if (BASE === 'local') {
    console.log('\nC. Base en memoria: cadena 001 → 039, datos como los de Golden, y recién entonces la 040');
    let entrada: string;
    try { entrada = createRequire(path.join(process.env.PGLITE_DIR ?? process.cwd(), 'x.js')).resolve('@electric-sql/pglite'); }
    catch { console.error('Falta @electric-sql/pglite: `npm i --no-save @electric-sql/pglite` (o instalalo en otra carpeta y pasala en PGLITE_DIR).'); process.exit(2); }
    const { PGlite } = await import(pathToFileURL(entrada).href) as { PGlite: new () => { exec(sql: string): Promise<unknown>; query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> } };
    const pg = new PGlite();
    const q = async <R = Record<string, unknown>>(s: string, p: unknown[] = []) => (await pg.query<R>(s, p)).rows;
    await pg.exec(`create role anon; create role authenticated; create role service_role; create schema if not exists storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);`);
    const dir = path.join(process.cwd(), 'supabase/migrations');
    const archivos = fs.readdirSync(dir).filter(x => /^\d{3}_.*\.sql$/.test(x) && !/ 2\.sql$/.test(x)).sort();
    for (const f of archivos.filter(f => f < '040')) { try { await pg.exec(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { throw new Error(`migración ${f}: ${e instanceof Error ? e.message : String(e)}`); } }

    // Datos como los de Golden ANTES de la 040.
    const cli = async (app: string, nombre: string, razon: string, nit: string) => (await q<{ id: string }>(`insert into clientes (airtable_id, nombre_empresa, razon_social, nit, activo) values ($1, $2, $3, $4, true) returning id`, [app, nombre, razon, nit]))[0].id;
    const uRinnai = await cli('sbwrinnai00000001', 'RINNAI GUATEMALA', 'RINNAI GUATEMALA, SOCIEDAD ANONIMA', '5000001-1');
    const uKave = await cli('sbwkave0000000001', 'KAVE HOME', 'KAVE HOME GUATEMALA, S.A.', NIT_KAVE);
    const uCibus = await cli('sbwcibus000000001', 'CIBUS', 'CIBUS SOCIEDAD ANONIMA ', NIT_CIBUS);
    const uGtl = await cli('sbwgtl00000000001', 'GTL', 'GTL, S.A.', NIT_GTL);
    for (const t of tarifas) await q(`insert into tarifario (nit, razon_social, tipo_prueba, categoria, territorio, monto, anio, aprobado_por, aprobado_en) values ($1, 'VAL', $2, $3, $4, $5, '2026', 'x', now())`, [t.nit, t.tipoPrueba, t.categoria, t.territorio, t.monto]);
    await q(`insert into cliente_externo (fuente, empresa_id_externo, empresa_nombre_externo, nit, cliente_id, activo, creado_por) values ('agenda', 'emp-cibus', 'CIBUS', $1, $2, true, 'cfo'), ('agenda', 'emp-wgtl', 'WALMART/GTL', $3, $4, true, 'cfo')`, [NIT_CIBUS, uCibus, NIT_GTL, uGtl]);

    /** Contexto de precio leído de la base, como cargarContexto() de la app (misma función pura de resolución). */
    const ctxLocal = async (): Promise<ContextoPrecio & { clienteUuidPorEmpresa: Map<string, string> }> => {
      const con040 = (await q<{ n: number }>(`select count(*)::int as n from information_schema.columns where table_name = 'cliente_externo' and column_name = 'pagador_por_expediente'`))[0].n > 0;
      const m = await q<{ empresa_id_externo: string; nit: string; cliente_id: string | null; activo: boolean; no_factura: boolean; pagador: boolean; intermediario_id: string | null }>(`select empresa_id_externo, nit, cliente_id, activo, no_factura, ${con040 ? 'pagador_por_expediente' : 'false'} as pagador, ${con040 ? 'intermediario_id' : 'null::uuid'} as intermediario_id from cliente_externo where fuente = 'agenda'`);
      const nitDe = new Map((await q<{ id: string; nit: string }>(`select id, nit from clientes where activo`)).map(c => [c.id, c.nit.replace(/[^0-9A-Za-z]/g, '').toUpperCase()]));
      const de = new Map<string, { nit: string; clienteId: string }>(), al = new Map<string, { nit: string; clienteId: string }>();
      if (con040) {
        for (const r of await q<{ id_externo: string; cliente_id: string }>(`select id_externo, cliente_id from facturacion_pagador`)) if (nitDe.has(r.cliente_id)) de.set(r.id_externo, { nit: nitDe.get(r.cliente_id)!, clienteId: r.cliente_id });
        for (const r of await q<{ empresa_id_externo: string; nombre_normalizado: string; cliente_id: string }>(`select * from pagador_alias`)) if (nitDe.has(r.cliente_id)) al.set(`${r.empresa_id_externo}|${r.nombre_normalizado}`, { nit: nitDe.get(r.cliente_id)!, clienteId: r.cliente_id });
      }
      const tar = (await q<{ id: string; nit: string; tipo_prueba: string; categoria: string; territorio: string; monto: string }>(`select id, nit, tipo_prueba, categoria, territorio, monto from tarifario where activo`)).map(t => T(t.id, t.nit, t.tipo_prueba, t.categoria, t.territorio, Number(t.monto)));
      return {
        tarifas: tar, nitPorEmpresa: new Map(m.filter(x => x.activo && x.nit && !x.no_factura && !x.pagador).map(x => [x.empresa_id_externo, x.nit])),
        clienteUuidPorEmpresa: new Map(m.filter(x => x.activo && x.cliente_id && !x.no_factura && !x.pagador).map(x => [x.empresa_id_externo, x.cliente_id!])),
        pagadorPorExpediente: new Set(m.filter(x => x.pagador && x.intermediario_id).map(x => x.empresa_id_externo)), pagadorDeExpediente: de, pagadorAlias: al,
      };
    };
    /** Lo que hace procesarExpedientes() de la app (sync, webhook y «Re-resolver»): clasificar, guardar el espejo y sus pruebas. Nunca toca facturacion_pagador / pagador_alias. */
    const sync = async (exps: ExpedienteAgenda[]) => {
      const ctx = await ctxLocal();
      for (const e of exps) {
        const c = clasificarExpediente(e, ctx), l = expedienteALocal(e, c);
        const clienteId = c.pagadorClienteId !== undefined ? c.pagadorClienteId : ctx.clienteUuidPorEmpresa.get(String(e.empresa?.id ?? '')) ?? null;
        await q(`insert into facturacion_expediente (fuente, id_externo, empresa_id_externo, empresa_nombre_externo, nit_resuelto, cliente_id, persona, tipo_prueba, proceso_solicitado, depto_visita, tipo_cobrado, categoria_canon, territorio_resuelto, fecha_ingreso, fecha_entrega, status_proceso, terminado, cancelado, eliminado, status_cobro_externo, monto_calculado, estado_tarifa, detalle_tarifa, componentes, raw, pruebas_firma)
                 values ('agenda', $1, $2, $3, $4, $5::uuid, $6, $7, $8, $9, $10, $11, $12, $13::date, $14::date, $15, $16, $17, $18, $19, $20::numeric, $21, $22, $23::jsonb, $24::jsonb, $25)
                 on conflict (fuente, id_externo) do update set nit_resuelto = excluded.nit_resuelto, cliente_id = excluded.cliente_id, monto_calculado = excluded.monto_calculado, estado_tarifa = excluded.estado_tarifa, detalle_tarifa = excluded.detalle_tarifa, componentes = excluded.componentes, raw = excluded.raw, pruebas_firma = excluded.pruebas_firma, updated_at = now()`,
          [l.idExterno, l.empresaIdExterno, l.empresaNombreExterno, l.nitResuelto, clienteId, l.persona, l.tipoPrueba, l.procesoSolicitado, l.deptoVisita, l.tipoCobrado, l.categoriaCanon, l.territorioResuelto, l.fechaIngreso, l.fechaEntrega, l.statusProceso, l.terminado, l.cancelado, l.eliminado, l.statusCobroExterno, l.montoCalculado, l.estadoTarifa, l.detalleTarifa, JSON.stringify(l.componentes), JSON.stringify(e), l.pruebasFirma]);
        await q(`select facturacion_componentes_sincronizar('agenda', $1::jsonb)`, [JSON.stringify([{ id_externo: l.idExterno, componentes: c.pruebas.map(p => ({ servicio: p.servicio, estado_prueba: p.estadoPrueba, situacion: p.situacion, motivo: p.motivo, categoria: p.categoria, territorio: p.territorio, monto_calculado: p.monto, estado_tarifa: p.estadoTarifa, detalle_tarifa: p.detalleTarifa, tarifario_id: p.tarifarioId, aprobada: p.aprobada, fecha_resultado: p.fechaResultado, fecha_resultado_fuente: p.fechaResultadoFuente })) }])]);
      }
    };
    const expDe = async (id: string) => (await q<{ nit_resuelto: string | null; cliente_id: string | null; estado_tarifa: string; detalle_tarifa: string | null; monto_calculado: string | null }>(`select nit_resuelto, cliente_id, estado_tarifa, detalle_tarifa, monto_calculado from facturacion_expediente where id_externo = $1`, [id]))[0];
    const todos = async () => (await q<{ raw: ExpedienteAgenda }>(`select raw from facturacion_expediente order by id_externo`)).map(r => r.raw);

    const E = [
      exp('AP-1', 'emp-apolo', 'GRUPO APOLO', 'RINNAI GUATEMALA'), exp('AP-2', 'emp-apolo', 'GRUPO APOLO', 'KAVE HOME'), exp('AP-3', 'emp-apolo', 'GRUPO APOLO', 'Vidrios Modelo, Sociedad Anónima,'),
      exp('CI-1', 'emp-cibus', 'CIBUS', 'RINNAI GUATEMALA, S.A.'), exp('CI-2', 'emp-cibus', 'CIBUS', 'CUEROS MODELO, S.A.'),
      exp('WG-1', 'emp-wgtl', 'WALMART/GTL', 'JUAN PEREZ'), exp('WX-1', 'emp-wguatex', 'WALMART/GUATEX', 'ANA LOPEZ'), exp('WX-2', 'emp-wjc', 'Walmart / Transportes JC', 'LUIS DIAZ'),
      exp('TT-1', 'emp-ttbac', 'TALENT TRACK AI / BAC', 'MARIA RUIZ'), exp('TT-2', 'emp-ttpha', 'TALENT TRACK AI /PHARMALAT', 'JOSE RUIZ'), exp('CO-1', 'emp-cod1', 'CODACA/HINO', 'PEDRO GIL'), exp('CO-2', 'emp-cod2', 'CODACA / ABESA', 'RAUL GIL'),
    ];
    await sync(E);
    ok((await expDe('CI-1')).nit_resuelto === NIT_CIBUS && (await expDe('AP-1')).estado_tarifa === 'cliente_sin_mapear' && /no está mapeada/.test((await expDe('AP-1')).detalle_tarifa ?? ''), 'antes de la 040 (como hoy en Golden): todo Cibus se factura a Cibus y Grupo Apolo es «sin mapear a un cliente»');

    const sql040 = fs.readFileSync(path.join(dir, '040_intermediarios.sql'), 'utf8');
    await pg.exec(sql040);
    const ints = await q<{ id: string; nombre: string; prefijo_agenda: string | null; airtable_id: string }>(`select id, nombre, prefijo_agenda, airtable_id from intermediarios order by nombre`);
    ok(JSON.stringify(ints.map(i => [i.nombre, i.prefijo_agenda])) === JSON.stringify([['Cibus', null], ['Grupo Apolo', null], ['Walmart', 'WALMART']]) && ints.every(i => /^sbw[0-9a-f]{14}$/.test(i.airtable_id)), 'semilla: Cibus, Grupo Apolo y Walmart (prefijo WALMART), cada uno con su airtable_id sbw + 14 hex');
    const ce = async () => q<{ empresa_id_externo: string; nit: string; cliente_id: string | null; activo: boolean; pagador_por_expediente: boolean; intermediario: string | null }>(`select m.empresa_id_externo, m.nit, m.cliente_id, m.activo, m.pagador_por_expediente, i.nombre as intermediario from cliente_externo m left join intermediarios i on i.id = m.intermediario_id order by 1`);
    const ce1 = await ce(), fila = (l: typeof ce1, id: string) => l.find(x => x.empresa_id_externo === id);
    ok(fila(ce1, 'emp-cibus')?.pagador_por_expediente === true && fila(ce1, 'emp-cibus')?.intermediario === 'Cibus' && fila(ce1, 'emp-cibus')?.nit === NIT_CIBUS && fila(ce1, 'emp-cibus')?.cliente_id === uCibus
      && fila(ce1, 'emp-apolo')?.pagador_por_expediente === true && fila(ce1, 'emp-apolo')?.intermediario === 'Grupo Apolo' && fila(ce1, 'emp-apolo')?.nit === '',
      'semilla: CIBUS y GRUPO APOLO quedan en pagador_por_expediente = true (la fila de Cibus conserva su NIT y su cliente; ya no mandan)');
    ok(fila(ce1, 'emp-wgtl')?.intermediario === 'Walmart' && fila(ce1, 'emp-wgtl')?.nit === NIT_GTL && fila(ce1, 'emp-wgtl')?.cliente_id === uGtl && fila(ce1, 'emp-wgtl')?.pagador_por_expediente === false
      && fila(ce1, 'emp-wguatex')?.intermediario === 'Walmart' && fila(ce1, 'emp-wguatex')?.nit === '' && fila(ce1, 'emp-wjc')?.intermediario === 'Walmart',
      'semilla: Walmart ligado a todas las WALMART/* (también «Walmart / Transportes JC»); la mapeada sigue ligada a su cliente, las demás quedan etiquetadas y sin mapear');
    ok(ce1.length === 5 && !ce1.some(x => /emp-tt|emp-cod/.test(x.empresa_id_externo)), 'semilla: nada más (ni TALENT TRACK AI / BAC ni CODACA quedan marcadas)');
    await pg.exec(sql040);
    ok(JSON.stringify(await ce()) === JSON.stringify(ce1) && (await q(`select 1 from intermediarios`)).length === 3, 'la 040 corre dos veces sin cambiar nada (idempotente)');

    // «Re-resolver» con el mapeo nuevo.
    await sync(await todos());
    const a1 = await expDe('AP-1'), k1 = await expDe('CI-1');
    ok(a1.estado_tarifa === 'cliente_sin_mapear' && a1.detalle_tarifa === 'Intermediario: falta asignar quién paga' && a1.nit_resuelto === null, "Grupo Apolo sin pagador → cliente_sin_mapear · 'Intermediario: falta asignar quién paga'");
    ok(k1.estado_tarifa === 'cliente_sin_mapear' && k1.nit_resuelto === null && k1.cliente_id === null && k1.detalle_tarifa === 'Intermediario: falta asignar quién paga', 'los expedientes de Cibus dejan de facturarse a Cibus: esperan a que se asigne quién paga');
    ok((await expDe('WG-1')).nit_resuelto === NIT_GTL && (await expDe('WG-1')).estado_tarifa === 'resuelta', 'forma B: WALMART/GTL sigue resuelto a su cliente, igual que antes');
    const sinMapear = async () => (await q<{ r: { filas: { empresa_id_externo: string; intermediario: string | null; expedientes: number }[]; total_empresas: number } }>(`select facturacion_agenda_sin_mapear() as r`))[0].r;
    const sm1 = await sinMapear();
    ok(!sm1.filas.some(f => ['emp-apolo', 'emp-cibus'].includes(f.empresa_id_externo)) && sm1.filas.find(f => f.empresa_id_externo === 'emp-wguatex')?.intermediario === 'Walmart' && sm1.filas.find(f => f.empresa_id_externo === 'emp-ttbac')?.intermediario === null && sm1.total_empresas === 6,
      '«Sin mapear»: Cibus y Grupo Apolo ya no salen (se atienden en «Intermediarios»); WALMART/GUATEX sale con la etiqueta «vía Walmart»; el resto, igual');
    const filasInt = async () => (await q<{ r: { intermediario_id: string; airtable_id: string; nombre: string; pagador_por_expediente: boolean; nit_resuelto: string | null; empresa_id_externo: string | null; empresa_nombre_externo: string | null; expedientes: number; pruebas: number; total_sin_iva: number }[] }>(`select facturacion_intermediarios_resumen() as r`))[0].r
      .map(r => ({ intermediarioId: r.intermediario_id, airtableId: r.airtable_id, nombre: r.nombre, pagadorPorExpediente: r.pagador_por_expediente, nit: r.nit_resuelto, empresaIdExterno: r.empresa_id_externo, empresaNombreExterno: r.empresa_nombre_externo ?? '', expedientes: Number(r.expedientes), pruebas: Number(r.pruebas), totalSinIva: Number(r.total_sin_iva) }));
    const r1 = I.resumirIntermediarios(await filasInt()), de = (l: typeof r1, n: string) => l.find(x => x.nombre === n)!;
    ok(de(r1, 'Grupo Apolo').expedientes === 3 && de(r1, 'Grupo Apolo').faltan === 3 && de(r1, 'Grupo Apolo').conPagador === 0 && de(r1, 'Cibus').faltan === 2 && de(r1, 'Walmart').expedientes === 3 && de(r1, 'Walmart').conPagador === 1 && de(r1, 'Walmart').faltan === 2 && de(r1, 'Walmart').totalSinIva === 550,
      'bloque «Intermediarios»: Grupo Apolo 3 en cola · 0 con quién paga · 3 faltan; Cibus 2 faltan; Walmart 3 en cola · 1 con quién paga · 2 sin mapear · Q550');

    // Asignar quién paga AP-1 → Rinnai (lo que escribe asignarPagador: facturacion_pagador + pagador_alias) y re-resolver SOLO ese expediente.
    await q(`insert into facturacion_pagador (fuente, id_externo, cliente_id, asignado_por) values ('agenda', 'AP-1', $1, 'contador@val.example')`, [uRinnai]);
    await q(`insert into pagador_alias (empresa_id_externo, nombre_normalizado, cliente_id, creado_por) values ('emp-apolo', $1, $2, 'contador@val.example')`, [normalizarTexto('RINNAI GUATEMALA'), uRinnai]);
    await sync([E[0]]);
    const a2 = await expDe('AP-1');
    ok(a2.estado_tarifa === 'resuelta' && a2.nit_resuelto === NIT_RINNAI && a2.cliente_id === uRinnai && Number(a2.monto_calculado) === 600, `le asigno «RINNAI GUATEMALA» → nit_resuelto ${NIT_RINNAI}, cliente Rinnai y su tarifa (Q600)`);
    const grupos = (await q<{ r: { grupos: { nit_resuelto: string; listos: number; total_sin_iva: number }[] } }>(`select facturacion_agenda_resumen() as r`))[0].r.grupos;
    const r2 = I.resumirIntermediarios(await filasInt());
    ok(grupos.find(g => g.nit_resuelto === NIT_RINNAI)?.listos === 1 && Number(grupos.find(g => g.nit_resuelto === NIT_RINNAI)?.total_sin_iva) === 600 && I.textoVia(I.viaPorNit(r2)[NIT_RINNAI] ?? []) === 'vía Grupo Apolo' && de(r2, 'Grupo Apolo').conPagador === 1 && de(r2, 'Grupo Apolo').faltan === 2,
      `pasa al grupo del NIT de Rinnai en la cola (1 listo, Q600) con el chip «vía Grupo Apolo»; el bloque queda en 1 con quién paga · 2 faltan`);
    ok((await expDe('AP-2')).estado_tarifa === 'cliente_sin_mapear' && (await expDe('CI-1')).estado_tarifa === 'cliente_sin_mapear', 'solo se movió ese expediente: los demás de Grupo Apolo y el «RINNAI GUATEMALA, S.A.» de Cibus (otra empresa, otro nombre) siguen esperando');
    await sync([exp('AP-4', 'emp-apolo', 'GRUPO APOLO', 'Rinnai  Guatemala', { fechaIngreso: '2026-12-02', fechaEntrega: '2026-12-05' })]);
    ok((await expDe('AP-4')).nit_resuelto === NIT_RINNAI && (await expDe('AP-4')).estado_tarifa === 'resuelta' && (await q(`select 1 from facturacion_pagador`)).length === 1, 'un expediente NUEVO del mismo proveedor entra resuelto por el alias (sin asignación propia)');
    // Sync + «Re-resolver» de todo.
    const antesP = JSON.stringify(await q(`select * from facturacion_pagador order by id_externo`)), antesA = JSON.stringify(await q(`select * from pagador_alias order by 1, 2`));
    await sync(E); await sync(await todos());
    ok(JSON.stringify(await q(`select * from facturacion_pagador order by id_externo`)) === antesP && JSON.stringify(await q(`select * from pagador_alias order by 1, 2`)) === antesA && (await expDe('AP-1')).nit_resuelto === NIT_RINNAI && (await expDe('AP-4')).nit_resuelto === NIT_RINNAI,
      'el sync (los mismos expedientes otra vez) y «Re-resolver» no borran la asignación ni el alias: AP-1 y AP-4 siguen en Rinnai');
    // Empresa nueva WALMART/XYZ: la regla del sync (calzaPrefijo contra los prefijos activos) deja solo la etiqueta.
    const prefijos = (await q<{ id: string; prefijo_agenda: string }>(`select id, prefijo_agenda from intermediarios where activo and prefijo_agenda is not null`));
    const nueva = exp('WN-1', 'emp-wxyz', 'WALMART/XYZ', 'CARLOS MEJIA');
    const calza = prefijos.find(p => I.calzaPrefijo(nueva.empresa!.nombre, p.prefijo_agenda));
    if (calza) await q(`insert into cliente_externo (fuente, empresa_id_externo, empresa_nombre_externo, nit, cliente_id, activo, creado_por, intermediario_id, pagador_por_expediente) values ('agenda', 'emp-wxyz', 'WALMART/XYZ', '', null, false, 'sync (prefijo)', $1, false) on conflict (fuente, empresa_id_externo) do nothing`, [calza.id]);
    await sync([nueva]);
    const wn = await expDe('WN-1'), ceN = fila(await ce(), 'emp-wxyz');
    ok(!!calza && ceN?.intermediario === 'Walmart' && ceN.nit === '' && ceN.cliente_id === null && wn.estado_tarifa === 'cliente_sin_mapear' && wn.nit_resuelto === null && /no está mapeada/.test(wn.detalle_tarifa ?? '') && (await sinMapear()).filas.find(f => f.empresa_id_externo === 'emp-wxyz')?.intermediario === 'Walmart',
      'una empresa nueva «WALMART/XYZ» queda con la etiqueta Walmart pero SIN mapear a un cliente (sale en «Sin mapear» como «vía Walmart»)');
    const empresasRpc = (await q<{ r: { empresa_id_externo: string; empresa_nombre_externo: string; expedientes: number; intermediario_id: string | null }[] }>(`select facturacion_empresas_agenda() as r`))[0].r.map(e => ({ empresaIdExterno: e.empresa_id_externo, empresaNombreExterno: e.empresa_nombre_externo, expedientes: Number(e.expedientes), intermediarioId: e.intermediario_id }));
    const sugL = I.sugerirPrefijos(empresasRpc, prefijos.map(p => ({ prefijoAgenda: p.prefijo_agenda, activo: true })));
    ok(JSON.stringify(sugL.map(s => s.prefijo)) === JSON.stringify(['CODACA']) && sugL[0].empresas.length === 2, 'sugerencia de prefijos sobre la base: CODACA (2). «TALENT TRACK AI / BAC» no se sugiere; WALMART ya es un intermediario');
    const prodR = parseProduccion((await q<{ r: unknown }>(`select facturacion_produccion_mensual('2026-01-01', '2026-12-31') as r`))[0].r);
    const nov = prodR.meses.find(m => m.mes === '2026-11')!, intNov = prodR.por_intermediario.filter(m => m.mes === '2026-11');
    ok(prodR.meses.length === 2 && nov.terminado_n === 13 && nov.terminado_q === 1150 && prodR.por_cliente.filter(c => c.mes === '2026-11').reduce((s, c) => s + c.terminado_n, 0) === 13 && prodR.por_servicio.filter(c => c.mes === '2026-11').reduce((s, c) => s + c.terminado_n, 0) === 13,
      'producción mensual: los totales del mes, por línea y por cliente no cambian con el corte nuevo (13 pruebas y Q1,150 en nov-2026 en los tres)');
    ok(JSON.stringify(intNov.map(x => [x.intermediario, x.terminado_n]).sort()) === JSON.stringify([['Cibus', 2], ['Grupo Apolo', 3], ['Walmart', 4]]) && intNov.find(x => x.intermediario === 'Grupo Apolo')!.terminado_q === 600 && intNov.reduce((s, x) => s + x.terminado_n, 0) < nov.terminado_n,
      'producción «por intermediario» de nov-2026: Cibus 2, Grupo Apolo 3 (Q600 con quién paga) y Walmart 4 (Q550); las 4 pruebas sin intermediario no entran');
    ok((await q<{ c: string }>(`select contenido as c from ayuda where slug = 'detalle-de-facturacion-armar-el-corte'`)).every(r => (r.c.match(/\*\*Intermediarios:\*\*/g) ?? []).length === 1), 'ayuda: el párrafo «Intermediarios» quedó una sola vez tras correr la 040 dos veces');
    await q(`update intermediarios set activo = true where false`);
    let dup = '';
    try { await q(`insert into intermediarios (nombre, prefijo_agenda) values ('Walmart Dos', 'WALMART')`); } catch (e) { dup = e instanceof Error ? e.message : String(e); }
    let malo = '';
    try { await q(`insert into intermediarios (airtable_id, nombre) values ('rec123', 'Malo')`); } catch (e) { malo = e instanceof Error ? e.message : String(e); }
    ok(/intermediarios_prefijo_activo/.test(dup) && /check/i.test(malo), 'el prefijo es único entre activos y el airtable_id tiene que ser sbw + 14 hex');
  }

  /* ───────────── G. Golden, solo lectura ───────────── */
  if (BASE === 'golden') {
    console.log('\nG. Golden (SOLO LECTURA): qué resolverían las sugerencias por nombre');
    const { listarExpedientesLocal } = await import('../src/lib/db/facturacion-agenda');
    const { getClientes } = await import('../src/lib/db/clientes');
    const { enCola } = await import('../src/lib/facturacion-agenda/mapeo');
    const { fetchAll } = await import('../src/lib/supabase/client');
    const empresas = (await fetchAll<{ empresa_id_externo: string; empresa_nombre_externo: string }>('facturacion_expediente', { select: 'empresa_id_externo, empresa_nombre_externo', eq: { fuente: 'agenda' } }));
    const clientes = (await getClientes()).filter(c => c.activo !== false);
    const indice = I.indicePagadores(clientes);
    for (const nombre of ['CIBUS', 'GRUPO APOLO']) {
      const ids = [...new Set(empresas.filter(e => normalizarTexto(e.empresa_nombre_externo) === nombre).map(e => e.empresa_id_externo))];
      for (const id of ids) {
        const exps = await listarExpedientesLocal({ empresaIdExterno: id });
        const cola = exps.filter(enCola);
        const con = cola.map(e => ({ e, s: I.sugerirPagador(e.persona, indice) }));
        const si = con.filter(x => x.s), no = con.filter(x => !x.s);
        console.log(`\n  ${nombre} (${id}) · ${exps.length} expedientes en el espejo · ${cola.length} en cola`);
        console.log(`    con sugerencia por nombre: ${si.length}`); for (const x of si) console.log(`      ✓ ${x.e.persona}  →  ${x.s!.name} (NIT ${x.s!.nit})`);
        console.log(`    para asignar a mano:       ${no.length}`); for (const x of no) console.log(`      · ${x.e.persona} [${x.e.tipoCobrado || x.e.tipoPrueba}]`);
        ok(cola.length === si.length + no.length, `${nombre}: ${cola.length} en cola = ${si.length} con sugerencia + ${no.length} a mano`);
      }
      if (!ids.length) ok(false, `${nombre}: la empresa no está en el espejo`);
    }
    // Quién paga, de punta a punta: lo guardado (tablas) → lo leído (leerPagadores) → lo aplicado (el espejo). Solo lectura.
    {
      const { supabase } = await import('../src/lib/supabase/client');
      const { leerPagadores } = await import('../src/lib/db/intermediarios');
      const { nitComparable, nitEsPlaceholder } = await import('../src/lib/clientes/nit');
      const sb = supabase()!;
      const [{ data: fpG, error: e1 }, { data: paG, error: e2 }, { data: cliG }] = await Promise.all([
        sb.from('facturacion_pagador').select('id_externo, cliente_id').eq('fuente', 'agenda').order('id_externo').range(0, 999),
        sb.from('pagador_alias').select('empresa_id_externo, nombre_normalizado, cliente_id').order('empresa_id_externo').order('nombre_normalizado').range(0, 999),
        sb.from('clientes').select('id, nit, activo').range(0, 9999),
      ]);
      const validos = new Set(((cliG ?? []) as { id: string; nit: string | null; activo: boolean | null }[]).filter(c => { const k = nitComparable(c.nit); return !!k && !nitEsPlaceholder(k) && c.activo !== false; }).map(c => c.id));
      const fpV = ((fpG ?? []) as { id_externo: string; cliente_id: string }[]).filter(r => validos.has(r.cliente_id)), paV = ((paG ?? []) as { cliente_id: string }[]).filter(r => validos.has(r.cliente_id));
      const lp = await leerPagadores();
      console.log(`\n  Quién paga en Golden: ${(fpG ?? []).length} asignaciones y ${(paG ?? []).length} alias guardados (${fpV.length} y ${paV.length} con un cliente activo con NIT)`);
      ok(!e1 && !e2 && (fpG ?? []).length < 1000 && (paG ?? []).length < 1000 && lp.deExpediente.size === fpV.length && lp.alias.size === paV.length && fpV.every(r => lp.deExpediente.has(r.id_externo)),
        `leerPagadores devuelve TODO lo guardado: ${lp.deExpediente.size} asignaciones y ${lp.alias.size} alias`);
      // Lo aplicado: ningún expediente de un intermediario de forma A que YA tiene quién paga sigue en «falta asignar».
      const { data: ceA } = await sb.from('cliente_externo').select('empresa_id_externo').eq('fuente', 'agenda').eq('pagador_por_expediente', true).not('intermediario_id', 'is', null);
      const empA = ((ceA ?? []) as { empresa_id_externo: string }[]).map(r => r.empresa_id_externo);
      let enA = 0, conPagador = 0; const colgados: string[] = [], otroNit: string[] = [];
      for (const id of empA) for (const e of await listarExpedientesLocal({ empresaIdExterno: id })) {
        if (e.eliminado) continue; enA++;
        const pg = I.resolverPagador({ id: e.idExterno, nombre: e.persona, empresa: { id } }, { pagadorDeExpediente: lp.deExpediente, pagadorAlias: lp.alias });
        if (!pg) continue; conPagador++;
        if (e.detalleTarifa === I.DETALLE_FALTA_PAGADOR) colgados.push(e.idExterno);
        else if (e.nitResuelto && e.nitResuelto !== pg.nit) otroNit.push(e.idExterno);
      }
      console.log(`  ${empA.length} empresas de forma A · ${enA} expedientes · ${conPagador} con quién paga (asignado o por alias)`);
      ok(colgados.length === 0, `aplicado: ningún expediente con quién paga sigue en «falta asignar quién paga»${colgados.length ? ` — ${colgados.length} colgados (id de la Agenda): ${colgados.slice(0, 20).join(', ')}` : ''}`);
      ok(otroNit.length === 0, `aplicado: todo expediente con quién paga quedó resuelto al NIT de ese cliente${otroNit.length ? ` — ${otroNit.length} con otro NIT: ${otroNit.slice(0, 20).join(', ')}` : ''}`);
    }
    const emp2 = new Map<string, { empresaIdExterno: string; empresaNombreExterno: string; expedientes: number; intermediarioId: string | null }>();
    for (const e of empresas) { const x = emp2.get(e.empresa_id_externo) ?? { empresaIdExterno: e.empresa_id_externo, empresaNombreExterno: e.empresa_nombre_externo ?? '', expedientes: 0, intermediarioId: null }; x.expedientes++; emp2.set(e.empresa_id_externo, x); }
    const sugG = I.sugerirPrefijos([...emp2.values()].filter(e => e.empresaIdExterno));
    console.log(`\n  Prefijos que se sugerirían hoy (antes de la semilla; WALMART deja de sugerirse al quedar como intermediario):\n    ${sugG.map(s => `${s.prefijo} (${s.empresas.length})`).join(', ')}`);
    ok(sugG.some(s => s.prefijo === 'WALMART' && s.empresas.length === 32) && !sugG.some(s => I.prefijoExcluido(s.prefijo)) && ![...emp2.values()].filter(e => I.esTalentTrack(I.restoDe(e.empresaNombreExterno))).some(e => sugG.some(s => s.empresas.includes(e))),
      'Golden: WALMART (32) se sugiere; ningún TALENT TRACK* / GOLDEN TALENT* ni empresa con TalentTrack después de la «/»');
  }

  /* ───────────── D. HIT: por la capa de datos de la app ───────────── */
  if (BASE === 'hit') {
    console.log('\nD. HIT: el ciclo por la capa de datos de la app (siembra INTV-, limpia al terminar)');
    const { supabase } = await import('../src/lib/supabase/client');
    const sb = supabase()!;
    const { intermediariosDisponible, getIntermediarios, resumenIntermediarios } = await import('../src/lib/db/intermediarios');
    const A = await import('../src/lib/db/intermediarios-acciones');
    const F = await import('../src/lib/db/facturacion-agenda');
    const EMP_A = 'intv-emp-a', EMP_N = 'intv-emp-nueva', ACTOR = 'validador@intv.example', NIT_V = '99990401K', APP_V = 'sbwintv0000000001';
    const limpiar = async () => {
      const ids = ((await sb.from('facturacion_expediente').select('id').like('id_externo', 'INTV-%')).data ?? []).map(r => (r as { id: string }).id);
      if (ids.length) await sb.from('facturacion_componente').delete().in('expediente_id', ids);
      await sb.from('facturacion_pagador').delete().like('id_externo', 'INTV-%');
      await sb.from('pagador_alias').delete().in('empresa_id_externo', [EMP_A, EMP_N]);
      await sb.from('facturacion_expediente').delete().like('id_externo', 'INTV-%');
      await sb.from('cliente_externo').delete().in('empresa_id_externo', [EMP_A, EMP_N]);
      await sb.from('intermediarios').delete().like('nombre', 'INTV %');
      await sb.from('tarifario').delete().eq('nit', NIT_V);
      await sb.from('clientes').delete().eq('airtable_id', APP_V);
    };
    await limpiar();
    if (process.argv.includes('--solo-limpiar')) { console.log('  datos INTV- borrados'); process.exit(0); }
    const disp = await intermediariosDisponible();
    ok(disp, 'la 040 está aplicada en HIT');
    if (disp) try {
      const { error: eC } = await sb.from('clientes').insert({ airtable_id: APP_V, nombre_empresa: 'INTV RINNAI GUATEMALA', razon_social: 'INTV RINNAI GUATEMALA, SOCIEDAD ANONIMA', nit: NIT_V, activo: true });
      if (eC) throw new Error(`clientes: ${eC.message}`);
      const { error: eT } = await sb.from('tarifario').insert({ nit: NIT_V, razon_social: 'INTV', tipo_prueba: 'SOCIOECONOMICO EMPRESARIAL', categoria: 'UNICA', territorio: 'METROPOLITANA', monto: 600, anio: '2026', aprobado_por: 'val', aprobado_en: new Date().toISOString() });
      if (eT) throw new Error(`tarifario: ${eT.message}`);
      const e1 = exp('INTV-1', EMP_A, 'INTV INTERMEDIARIO A', 'INTV RINNAI GUATEMALA'), e2 = exp('INTV-2', EMP_A, 'INTV INTERMEDIARIO A', 'INTV OTRO PROVEEDOR');
      await F.procesarExpedientes([e1, e2], await F.cargarContexto());
      const leer = async (id: string) => (await F.listarExpedientesLocal({ idsExternos: [id] }))[0];
      ok((await leer('INTV-1')).estadoTarifa === 'cliente_sin_mapear' && /no está mapeada/.test((await leer('INTV-1')).detalleTarifa), 'sync de una empresa nueva: «sin mapear a un cliente», como siempre');
      const m = await A.marcarIntermediario({ empresas: [{ empresaIdExterno: EMP_A, empresaNombreExterno: 'INTV INTERMEDIARIO A' }], nombre: 'INTV Intermediario', pagadorPorExpediente: true }, ACTOR);
      const int = (await getIntermediarios()).find(i => i.nombre === 'INTV Intermediario');
      ok(m.ok && !!int && /^sbw[0-9a-f]{14}$/.test(int.airtableId) && (await leer('INTV-1')).detalleTarifa === I.DETALLE_FALTA_PAGADOR, '«Es intermediario» (Sí, cada expediente lo paga una empresa distinta): el intermediario nace con su airtable_id y los expedientes pasan a «falta asignar quién paga»');
      ok(!(await F.empresasSinMapear({ q: 'INTV', limite: 50 })).filas.some(f => f.empresaIdExterno === EMP_A) && (await resumenIntermediarios()).find(r => r.nombre === 'INTV Intermediario')?.faltan === 2, 'la empresa sale de «Sin mapear» y entra al bloque «Intermediarios» con 2 por asignar');
      const g0 = await F.getGrupo(`e-${EMP_A}`);
      ok(g0?.intermediario?.porAsignar === 2 && g0.sugerenciasPagador?.['INTV-1'] === APP_V && !g0.sugerenciasPagador?.['INTV-2'], 'detalle de la empresa: 2 por asignar; INTV-1 trae la sugerencia por nombre; INTV-2 no');
      const s = await A.aplicarSugerenciasPagador(EMP_A, ACTOR);
      const x1 = await leer('INTV-1');
      ok(s.ok && s.asignados === 1 && x1.estadoTarifa === 'resuelta' && x1.nitResuelto === NIT_V && x1.montoCalculado === 600 && !!x1.clienteId && (await leer('INTV-2')).estadoTarifa === 'cliente_sin_mapear', '«Aplicar sugerencias»: INTV-1 pasa al NIT del que paga con su tarifa; INTV-2 queda para asignar a mano');
      const { leerPagadores } = await import('../src/lib/db/intermediarios');
      const lp = await leerPagadores();
      ok(lp.deExpediente.get('INTV-1')?.nit === NIT_V && lp.alias.get(I.claveAlias(EMP_A, 'INTV RINNAI GUATEMALA'))?.nit === NIT_V && !lp.deExpediente.has('INTV-2'), 'leerPagadores (la lectura que usan el sync, «Re-resolver» y la pantalla) devuelve la asignación recién guardada y su alias');
      const { data: fp } = await sb.from('facturacion_pagador').select('*').eq('id_externo', 'INTV-1').maybeSingle();
      ok((fp as { asignado_por?: string; asignado_en?: string } | null)?.asignado_por === ACTOR && !!(fp as { asignado_en?: string } | null)?.asignado_en, 'la asignación queda con quién y cuándo');
      const gN = await F.getGrupo(`n-${NIT_V}`);
      ok(gN?.via?.[EMP_A] === 'INTV Intermediario' && (await resumenIntermediarios()).find(r => r.nombre === 'INTV Intermediario')?.nits.includes(NIT_V) === true, 'el grupo del cliente que paga lleva «vía INTV Intermediario»');
      await F.procesarExpedientes([exp('INTV-3', EMP_A, 'INTV INTERMEDIARIO A', 'intv rinnai guatemala')], await F.cargarContexto());
      ok((await leer('INTV-3')).nitResuelto === NIT_V, 'un expediente nuevo del mismo proveedor entra resuelto por el alias');
      await F.procesarExpedientes([e1, e2], await F.cargarContexto()); const rr = await F.reresolverPrecios();
      ok(rr.ok && (await leer('INTV-1')).nitResuelto === NIT_V && ((await sb.from('facturacion_pagador').select('id_externo').like('id_externo', 'INTV-%')).data ?? []).length === 1, 'el sync / webhook (procesarExpedientes) y «Re-resolver» no borran la asignación');
      const cp = await A.confirmarPrefijo({ prefijo: 'INTVPREF', nombre: 'INTV Prefijo' }, ACTOR);
      await F.procesarExpedientes([exp('INTV-9', EMP_N, 'INTVPREF/XYZ', 'ALGUIEN')], await F.cargarContexto());
      const { data: ceN } = await sb.from('cliente_externo').select('nit, cliente_id, intermediario_id, pagador_por_expediente').eq('empresa_id_externo', EMP_N).maybeSingle();
      const cN = ceN as { nit: string; cliente_id: string | null; intermediario_id: string | null; pagador_por_expediente: boolean } | null;
      ok(cp.ok && !!cN?.intermediario_id && cN.nit === '' && cN.cliente_id === null && !cN.pagador_por_expediente && (await leer('INTV-9')).estadoTarifa === 'cliente_sin_mapear' && (await F.empresasSinMapear({ q: 'INTVPREF', limite: 50 })).filas.find(f => f.empresaIdExterno === EMP_N)?.intermediario === 'INTV Prefijo',
        'una empresa nueva «INTVPREF/XYZ» queda etiquetada en el sync pero sin mapear a un cliente');
      const qp = await A.quitarPagador('INTV-1');
      ok(qp.ok && (await leer('INTV-1')).estadoTarifa === 'cliente_sin_mapear' && (await leer('INTV-3')).estadoTarifa === 'cliente_sin_mapear', 'quitar la asignación (y su alias) devuelve los expedientes a «falta asignar quién paga»');
      const lp2 = await leerPagadores();
      ok(!lp2.deExpediente.has('INTV-1') && !lp2.alias.has(I.claveAlias(EMP_A, 'INTV RINNAI GUATEMALA')), 'leerPagadores ya no devuelve la asignación quitada ni su alias');
    } catch (e) { ok(false, `error: ${e instanceof Error ? e.message : String(e)}`); }
    finally { await limpiar(); }
    const quedan = ((await sb.from('facturacion_expediente').select('id').like('id_externo', 'INTV-%')).data ?? []).length + ((await sb.from('intermediarios').select('id').like('nombre', 'INTV %')).data ?? []).length;
    ok(quedan === 0, 'HIT quedó sin datos de prueba (INTV-)');
  }

  console.log(`\n${pass} 🟢 / ${fail} 🔴`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
