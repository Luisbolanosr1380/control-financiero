/**
 * «WRAPPED» ANUAL (050) — validador.
 *
 *  A. Estático: la 050 (tablas con RLS, solo service_role, función de apertura sin IDs), la ruta pública fuera de
 *     Clerk, el permiso de Admin y que la página pública no reciba NIT ni números de factura.
 *  B. Puro (unidad): rachas (crecimiento seguido, el mayor salto, una remontada), facturas con varias filas por centro
 *     de costo, anuladas y refacturadas, año en curso, año anterior incompleto, ranking por NIT, enlaces (vence,
 *     por vencer, renovar, destinatarios) y el correo.
 *  C. `local`: la cadena de migraciones 001 → 050 en un Postgres EN MEMORIA y el ciclo del enlace en SQL
 *     (vigente, apertura única por red y dispositivo, vencido, renovado, revocado).
 *  D. `hit`: siembra facturas de 2 años (1990 y 1991: años que ninguna base usa) con clientes ficticios y comprueba las
 *     cifras por la capa de la app, el mensaje de cierre, la foto, y que el enlace vence, se renueva, se revoca y que
 *     sin token no se ve nada. Si HIT no tiene la 050, lo que la necesita queda en pausa (⏸) y lo dice.
 *  E. `golden`: SOLO LECTURA. Las cifras de 2026 al 22-dic-2026 contra las del Wrapped hecho a mano.
 *
 * Uso: npx tsx scripts/validate-wrapped.ts puro
 *      PGLITE_DIR=<carpeta con @electric-sql/pglite> npx tsx scripts/validate-wrapped.ts local
 *      npx tsx --conditions=react-server scripts/validate-wrapped.ts hit [--solo-limpiar]
 *      npx tsx --conditions=react-server scripts/validate-wrapped.ts golden
 *
 * GUARDA DE GOLDEN: el único modo que escribe es `hit`, y sus credenciales entran por la guarda común
 * (scripts/_solo-hit.ts), que se niega si apuntan a Golden. `golden` solo lee. Sin argumento no corre.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cargarEnvHit } from './_solo-hit';
import { anioAnteriorCompleto, calcularRachas, calcularWrapped, claveCliente, familiaServicio, paraPublico, type BaseWrapped, type WrappedDatos } from '../src/lib/wrapped/calculo';
import { correoWrapped, diasValidos, estadoEnlace, leerDestinatarios, porVencer, vencimientoRenovado, MENSAJE_VENCIDO } from '../src/lib/wrapped/enlaces';

const BASE = (process.argv[2] ?? '').toLowerCase();
if (!['puro', 'local', 'hit', 'golden'].includes(BASE)) { console.error(`⛔ validate-wrapped.ts: pasá el modo explícito. \`hit\` siembra y borra datos y solo corre contra HIT, nunca contra Golden; \`golden\` es de solo lectura. Recibí «${BASE}».\n   Uso: npx tsx scripts/validate-wrapped.ts puro | local | hit | golden`); process.exit(2); }
const SOLO_LIMPIAR = process.argv.includes('--solo-limpiar');
if (BASE === 'hit') cargarEnvHit('validate-wrapped.ts');
else if (BASE === 'golden') for (const line of fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8').split('\n')) {
  // solo lectura: de Golden se toman únicamente la URL y la llave de la base
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('='); if (/^SUPABASE_(URL|SERVICE_KEY)$/.test(k.trim())) process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}

let pass = 0, fail = 0, pausa = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const enPausa = (m: string) => { pausa++; console.log(`  ⏸  ${m}`); };
const rd = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
type Row = Record<string, unknown>;

/* ───────────── La siembra: una sola definición para la unidad (B) y para HIT (D) ───────────── */
const PRE = 'WRP-', ANT = 1990, ANIO = 1991, HOY = '2026-12-22';
const CL = { A: { nombre: 'WRP CLIENTE A', nit: '9999-0050-K' }, A2: { nombre: 'WRP CLIENTE A SUCURSAL', nit: '99990050K' }, B: { nombre: 'WRP CLIENTE B', nit: '99990051K' } } as const;
type ClaveCl = keyof typeof CL;
interface FSeed { nf: string; fecha: string; cl: ClaveCl; sub: number; estado: string }
const F = (nf: string, fecha: string, cl: ClaveCl, sub: number, estado = 'EMITIDA'): FSeed => ({ nf: PRE + nf, fecha, cl, sub, estado });
const FACTURAS: FSeed[] = [
  // 1990: completo, 1,000 por mes (12,000) + una anulada que no cuenta
  ...Array.from({ length: 12 }, (_, i) => F(`90-${String(i + 1).padStart(2, '0')}`, `${ANT}-${String(i + 1).padStart(2, '0')}-15`, 'B', 1000, 'COBRADO ')),
  F('90-AN', `${ANT}-06-20`, 'B', 5000, 'ANULADO'),
  // 1991: ene 1,000 · feb 1,500 (UNA factura en DOS filas: dos centros de costo) · mar 1,600 · abr 800 · may 2,000 (dos facturas
  // el mismo día) · jun 1,000 · jul 1,900 · ago a dic 1,000 = 14,800 en 13 facturas
  F('91-01', `${ANIO}-01-10`, 'A', 1000), F('91-02', `${ANIO}-02-10`, 'A', 900), F('91-02', `${ANIO}-02-10`, 'A', 600, 'COBRADO PARCIAL '),
  F('91-03', `${ANIO}-03-10`, 'A2', 1600), F('91-04', `${ANIO}-04-10`, 'B', 800),
  F('91-05a', `${ANIO}-05-10`, 'B', 1200), F('91-05b', `${ANIO}-05-10`, 'B', 800),
  F('91-06', `${ANIO}-06-10`, 'B', 1000), F('91-07', `${ANIO}-07-10`, 'B', 1900),
  ...[8, 9, 10, 11, 12].map(m => F(`91-${String(m).padStart(2, '0')}`, `${ANIO}-${String(m).padStart(2, '0')}-10`, 'B', 1000)),
  // no cuentan: anulada (con espacio al final, como se guarda), refacturada
  F('91-AN', `${ANIO}-07-11`, 'B', 9000, 'ANULADO '), F('91-RF', `${ANIO}-07-12`, 'A', 7000, 'REFACTURADO'),
];
const COBROS = [
  { ref: PRE + 'c1', fecha: `${ANIO}-01-20`, monto: 1120, anulado: false }, { ref: PRE + 'c2', fecha: `${ANIO}-03-20`, monto: 5000, anulado: false },
  { ref: PRE + 'c3', fecha: `${ANIO}-03-21`, monto: 999, anulado: true },
];
/** Expedientes y sus pruebas: [id externo, fecha de ingreso, eliminado, [[servicio, situación]…]]. Cuentan 4 pruebas de 3 expedientes. */
const EXPEDIENTES: Array<[string, string, boolean, Array<[string, string]>]> = [
  [PRE + 'e1', `${ANIO}-02-01`, false, [['POLIGRAFO', 'cobra'], ['SOCIOECONOMICO', 'cobra']]],
  [PRE + 'e2', `${ANIO}-03-01`, false, [['POLIGRAFO BASIC', 'cobra']]],
  [PRE + 'e3', `${ANIO}-04-01`, false, [['PSICOMETRICAS', 'cobra'], ['POLIGRAFO', 'pendiente']]],
  [PRE + 'e4', `${ANIO}-05-01`, true, [['POLIGRAFO', 'cobra']]],      // expediente eliminado: no cuenta
  [PRE + 'e5', `${ANT}-05-01`, false, [['POLIGRAFO', 'cobra']]],      // ingresó el año anterior: no cuenta
];
const INACTIVA = (e: string) => ['ANULADO', 'ANULADA', 'REFACTURADO', 'REFACTURADA'].includes(e.trim().toUpperCase());

/** La misma siembra, como la leería la capa de datos (ya con la regla de los reportes). */
function baseDeSiembra(): BaseWrapped {
  const filas = FACTURAS.filter(f => !INACTIVA(f.estado)).map(f => ({ noFactura: f.nf, fecha: f.fecha, clienteId: `id-${f.cl}`, subtotal: f.sub, total: Math.round(f.sub * 112) / 100 }));
  return {
    facturas: filas.filter(f => f.fecha.startsWith(String(ANIO))), facturasAnterior: filas.filter(f => f.fecha.startsWith(String(ANT))),
    cobros: COBROS.filter(c => !c.anulado).map(c => ({ fecha: c.fecha, monto: c.monto })),
    evaluaciones: EXPEDIENTES.filter(e => !e[2] && e[1].startsWith(String(ANIO))).flatMap(e => e[3].filter(p => p[1] === 'cobra').map(p => ({ servicio: p[0], expedienteId: e[0] }))),
    clientes: Object.fromEntries((Object.keys(CL) as ClaveCl[]).map(k => [`id-${k}`, { nombre: CL[k].nombre, nit: CL[k].nit }])),
  };
}

/** Las cifras que tiene que dar la siembra, por donde se calcule. */
function comprobarCifras(d: WrappedDatos, de: string) {
  ok(d.facturado.sinIva === 14800 && d.facturado.conIva === 16576 && d.facturado.promedioMensual === 1233.33, `${de}: facturado Q14,800 sin IVA, Q16,576 con IVA, promedio mensual Q1,233.33 (sin la anulada ni la refacturada) — ${d.facturado.sinIva} / ${d.facturado.conIva} / ${d.facturado.promedioMensual}`);
  ok(d.facturas.n === 13, `${de}: 13 facturas — la de dos filas (dos centros de costo) cuenta una vez y suma sus dos filas (${d.facturas.n}; febrero ${d.meses[1]})`);
  ok(d.meses[1] === 1500 && d.facturas.diaTop?.fecha === `${ANIO}-05-10` && d.facturas.diaTop?.n === 2, `${de}: febrero suma Q1,500 y el día con más facturas es el 10 de mayo con 2 — ${JSON.stringify(d.facturas.diaTop)}`);
  ok(d.cobrado.monto === 6120 && d.cobrado.n === 2 && d.cobrado.pct === 37 && d.cobrado.mesTop === 3, `${de}: cobrado Q6,120 en 2 cobros (el anulado no cuenta), 37% de lo facturado con IVA, marzo el mes que más entró — ${JSON.stringify(d.cobrado)}`);
  ok(d.mejorMes?.mes === 5 && d.mejorMes.monto === 2000 && d.peorMes?.mes === 4 && d.peorMes.monto === 800, `${de}: mayo el mejor mes (Q2,000) y abril el peor (Q800) — ${JSON.stringify([d.mejorMes, d.peorMes])}`);
  ok(JSON.stringify(d.rachas.creciendo) === JSON.stringify([{ mes: 2, pct: 50 }, { mes: 3, pct: 7 }]), `${de}: racha de 2 meses seguidos creciendo, febrero +50% y marzo +7% — ${JSON.stringify(d.rachas.creciendo)}`);
  ok(d.rachas.salto?.mes === 5 && d.rachas.salto.pct === 150, `${de}: el mayor salto es mayo contra abril, +150% — ${JSON.stringify(d.rachas.salto)}`);
  ok(d.rachas.remontada?.mes === 7 && d.rachas.remontada.pct === 90, `${de}: la mayor remontada después de una caída es julio, +90% (mayo no se repite: ya es el mayor salto) — ${JSON.stringify(d.rachas.remontada)}`);
  ok(d.servicios.total === 4 && d.servicios.estrella?.nombre === 'Polígrafo' && d.servicios.estrella.n === 2 && d.servicios.estrella.pct === 50 && d.personas === 3, `${de}: 4 evaluaciones que cobran de 3 expedientes; servicio estrella Polígrafo con 2 (50%): no cuentan la pendiente, la del expediente eliminado ni la del año anterior — ${JSON.stringify(d.servicios)} · ${d.personas}`);
  ok(d.clientes.distintos === 3 && d.clientes.top.length === 2 && d.clientes.top[0].nombre === CL.B.nombre && d.clientes.top[0].monto === 10700 && d.clientes.top[0].pct === 72 && d.clientes.top[0].facturas === 10, `${de}: 3 clientes distintos; el número 1 lleva Q10,700 (72%) en 10 facturas — ${JSON.stringify(d.clientes.top[0])}`);
  ok(d.clientes.top[1].monto === 4100 && d.clientes.top[1].nombre === CL.A.nombre && d.clientes.top[1].facturas === 3, `${de}: las dos fichas que comparten NIT salen juntas en el ranking (Q4,100 en 3 facturas, con el nombre de la que más facturó) — ${JSON.stringify(d.clientes.top[1])}`);
  ok(d.facturaMayor === 1900, `${de}: la factura más grande es de Q1,900 (la anulada de Q9,000 no cuenta) — ${d.facturaMayor}`);
  ok(d.comparacion?.anioAnterior === ANT && d.comparacion.pct === 23 && d.comparacion.mismoPeriodo === false, `${de}: comparación con ${ANT} (completo): facturamos 23% más — ${JSON.stringify(d.comparacion)}`);
  ok(d.enCurso === false && d.corte === `${ANIO}-12-31`, `${de}: un año cerrado no dice «al <fecha>» (corte ${d.corte})`);
}

(async () => {
  /* ───────────── A. Estático ───────────── */
  console.log('\nA. Estático');
  const sql = rd('supabase/migrations/050_wrapped_anual.sql');
  const TABLAS = ['wrapped_config', 'wrapped_foto', 'wrapped_link', 'wrapped_link_apertura'];
  ok(TABLAS.every(t => new RegExp(`create table if not exists ${t} \\(`).test(sql) && new RegExp(`alter table ${t} enable row level security`).test(sql)), 'la 050 crea wrapped_config, wrapped_foto, wrapped_link y wrapped_link_apertura, todas con RLS');
  ok(/revoke all on table wrapped_config, wrapped_foto, wrapped_link, wrapped_link_apertura from public, anon, authenticated/.test(sql) && /revoke all on function wrapped_link_abrir\(text, text, text, text, boolean\) from public, anon, authenticated/.test(sql), 'tablas y función: sin acceso para anon ni authenticated (solo service_role)');
  ok(['token_hash', 'anio', 'vence_en', 'revocado_en', 'mostrar_clientes', 'creado_por', 'destinatario', 'renovado_en'].every(c => new RegExp(`\\n\\s+${c}\\s`).test(sql.slice(sql.indexOf('create table if not exists wrapped_link ('), sql.indexOf('comment on table wrapped_link ')))), 'wrapped_link lleva token_hash, anio, vence_en, revocado_en, mostrar_clientes, creado_por, destinatario y renovado_en');
  ok(!/\btoken\s+text/.test(sql) && /token_hash\s+text not null unique/.test(sql), 'del token se guarda solo el hash (no hay columna con el token en claro)');
  const fn = sql.slice(sql.indexOf('create or replace function wrapped_link_abrir'), sql.indexOf('$fn$;'));
  ok(!/'id'|'link_id'/.test(fn) && /'estado', 'vencido'/.test(fn) && /'estado', 'revocado'/.test(fn), 'wrapped_link_abrir no devuelve IDs internos y distingue vencido y revocado');
  ok(!/drop |alter table (?!wrapped_)|delete from|update (?!wrapped_)/i.test(sql.replace(/^--.*$/gm, '')), 'la 050 solo agrega: no toca tablas ni funciones existentes');
  const mw = rd('src/middleware.ts');
  ok(/'\/wrapped\/\(\.\*\)'/.test(mw) && !/'\/admin\/wrapped/.test(mw), 'la ruta pública /wrapped/<token> va sin login; /admin/wrapped sigue detrás de Clerk');
  const acciones = rd('src/app/(app)/admin/wrapped/actions.ts');
  ok(/exigirPagina\('ver_meta'\)/.test(rd('src/app/(app)/admin/wrapped/page.tsx')) && (acciones.match(/export async function \w+Action/g) ?? []).length === (acciones.match(/await autorizar\('ver_meta'\)/g) ?? []).length, 'Admin › Wrapped exige el permiso de Meta en la página y en cada una de sus acciones');
  const calc = rd('src/lib/wrapped/calculo.ts');
  const tipo = calc.slice(calc.indexOf('export interface WrappedDatos'), calc.indexOf('export const MESES'));
  ok(!/nit|noFactura|no_factura|clienteId|\bid\b/i.test(tipo), 'lo que viaja a la pantalla (WrappedDatos) no tiene NIT, números de factura ni IDs');
  const db = rd('src/lib/db/wrapped.ts');
  ok(/hashToken\(token\)/.test(db) && !/token: token|token_claro/.test(db) && /paraPublico\(datos, r\.mostrar_clientes === true\)/.test(db), 'la capa de datos guarda el hash del token y quita los nombres de clientes según el interruptor del enlace');
  const pagina = rd('src/app/wrapped/[token]/page.tsx');
  ok(/MENSAJE_VENCIDO/.test(pagina) && MENSAJE_VENCIDO === 'Este enlace venció. Pedile uno nuevo a quien te lo envió.' && /robots: SIN_INDEXAR/.test(pagina), 'la página pública muestra «Este enlace venció. Pedile uno nuevo a quien te lo envió.» y no se indexa');
  ok(/tituloWrapped/.test(rd('src/app/wrapped/[token]/opengraph-image.tsx')) && /registrar: false/.test(rd('src/app/wrapped/[token]/opengraph-image.tsx')), 'la imagen de la vista previa lleva el título y el número principal, y pedirla no cuenta como apertura');
  const player = rd('src/components/wrapped/wrapped-player.tsx');
  ok(/createOscillator/.test(player) && !/https?:\/\//.test(player) && !/Q\d|\b\d{1,3},\d{3}(?![,\d])/.test(player), 'el reproductor genera la música con WebAudio, no carga nada de terceros y no trae ninguna cifra escrita a mano');

  /* ───────────── B. Puro ───────────── */
  console.log('\nB. Puro (unidad)');
  comprobarCifras(calcularWrapped(baseDeSiembra(), { anio: ANIO, hoy: HOY, empresa: 'Empresa de prueba' }), 'siembra');
  // rachas
  const r1 = calcularRachas([100, 110, 121, 133, 90, 180, 60, 90]);
  ok(JSON.stringify(r1.creciendo?.map(m => m.mes)) === '[2,3,4]' && r1.salto?.mes === 6 && r1.salto.pct === 100 && r1.remontada?.mes === 8 && r1.remontada.pct === 50, `rachas: tres meses seguidos creciendo, el mayor salto (+100%) y la remontada siguiente (+50%) — ${JSON.stringify(r1)}`);
  const r2 = calcularRachas([100, 90, 80, 70]);
  ok(r2.creciendo === null && r2.salto === null && r2.remontada === null, 'rachas: un año que solo baja no inventa rachas ni saltos');
  const r3 = calcularRachas([0, 500, 600]);
  ok(r3.salto?.mes === 3 && r3.salto.pct === 20 && r3.creciendo === null, `rachas: un mes que viene de cero no tiene porcentaje — ${JSON.stringify(r3)}`);
  ok(calcularRachas([100, 150]).creciendo === null && calcularRachas([]).salto === null, 'rachas: un solo mes creciendo no es racha; sin meses no hay nada');
  // año en curso
  const base = baseDeSiembra();
  const curso = calcularWrapped(base, { anio: ANIO, hoy: `${ANIO}-08-05`, empresa: 'X' });
  ok(curso.enCurso && curso.corte === `${ANIO}-08-05` && curso.facturado.meses === 8 && curso.facturado.sinIva === 9800 && curso.facturas.n === 8, `año en curso: corta en la fecha de hoy (al 5 de agosto), promedia entre 8 meses y no cuenta lo de después — ${curso.corte} · ${curso.facturado.sinIva} · ${curso.facturas.n}`);
  ok(curso.peorMes?.mes === 4 && curso.comparacion?.mismoPeriodo === true && curso.comparacion.pct === 40, `año en curso: el mes sin terminar (agosto, Q0) no es «el más flojo» y se compara con ${ANT} a la misma fecha (Q9,800 contra Q7,000: +40%) — ${JSON.stringify([curso.peorMes, curso.comparacion])}`);
  // año anterior incompleto
  const incompleto: BaseWrapped = { ...base, facturasAnterior: base.facturasAnterior.filter(f => Number(f.fecha.slice(5, 7)) >= 9) };
  ok(calcularWrapped(incompleto, { anio: ANIO, hoy: HOY, empresa: 'X' }).comparacion === null && !anioAnteriorCompleto(incompleto.facturasAnterior) && anioAnteriorCompleto(base.facturasAnterior), 'año anterior incompleto (solo de septiembre a diciembre): no se muestra la comparación');
  ok(calcularWrapped({ ...base, facturasAnterior: [] }, { anio: ANIO, hoy: HOY, empresa: 'X' }).comparacion === null, 'sin año anterior: no se muestra la comparación');
  const vacio = calcularWrapped({ facturas: [], facturasAnterior: [], cobros: [], evaluaciones: [], clientes: {} }, { anio: ANIO, hoy: HOY, empresa: 'X' });
  ok(vacio.facturas.n === 0 && vacio.mejorMes === null && vacio.servicios.estrella === null && vacio.cobrado.pct === 0 && vacio.facturaMayor === 0, 'un año sin datos no rompe: todo en cero y sin pantallas inventadas');
  ok(claveCliente('a', '9999-0050-K') === claveCliente('b', '99990050k') && claveCliente('a', 'CF') !== claveCliente('b', 'C/F') && familiaServicio('POLIGRAFO BASIC') === 'Polígrafo' && familiaServicio('Socioeconómico empresarial') === 'Socioeconómico', 'el ranking junta fichas por NIT (CF no junta a nadie) y las variantes de un servicio caen en su familia');
  const pub = paraPublico(calcularWrapped(base, { anio: ANIO, hoy: HOY, empresa: 'X' }), false);
  ok(pub.clientes.top[0].nombre === 'Cliente 1' && !JSON.stringify(pub).includes('WRP') && paraPublico(calcularWrapped(base, { anio: ANIO, hoy: HOY, empresa: 'X' }), true).clientes.top[0].nombre === CL.B.nombre, 'enlace sin «mostrar nombres de clientes»: salen «Cliente 1», «Cliente 2»… y ningún nombre real');
  // enlaces
  const T0 = Date.parse('2026-12-22T12:00:00Z'), DIA = 86_400_000, en = (d: number) => new Date(T0 + d * DIA).toISOString();
  ok(estadoEnlace({ venceEn: en(1), revocadoEn: null }, T0) === 'vigente' && estadoEnlace({ venceEn: en(-0.01), revocadoEn: null }, T0) === 'vencido' && estadoEnlace({ venceEn: en(5), revocadoEn: en(-1) }, T0) === 'revocado', 'enlace: vigente, vencido y revocado');
  ok(porVencer({ venceEn: en(2), revocadoEn: null }, T0) && porVencer({ venceEn: en(3), revocadoEn: null }, T0) && !porVencer({ venceEn: en(3.5), revocadoEn: null }, T0) && !porVencer({ venceEn: en(-1), revocadoEn: null }, T0) && !porVencer({ venceEn: en(1), revocadoEn: en(-1) }, T0), 'aviso de Admin: solo los vigentes que vencen en los próximos 3 días');
  ok(vencimientoRenovado(en(-10), 7, T0) === en(7) && vencimientoRenovado(en(1), 30, T0) === en(30) && vencimientoRenovado(en(60), 7, T0) === en(60), 'renovar: un vencido vuelve a valer por N días desde hoy y nunca se acorta uno que vencía más tarde');
  ok(diasValidos(undefined) === 30 && diasValidos(0) === 30 && diasValidos(7) === 7 && diasValidos(9999) === 365, 'vigencia: 30 días por defecto, editable, con tope de un año');
  const ds = leerDestinatarios('Mónica\nricardo@empresa.example; Ale <ALE@empresa.example>\nmónica\n\nricardo@empresa.example');
  ok(ds.length === 3 && ds[0].correo === null && ds[1].correo === 'ricardo@empresa.example' && ds[2].etiqueta === 'Ale <ale@empresa.example>' && ds[2].correo === 'ale@empresa.example', `destinatarios: uno por persona, con nombre o correo, sin repetidos — ${JSON.stringify(ds.map(d => d.etiqueta))}`);
  const mail = correoWrapped({ anio: 2026, empresa: 'Empresa <de> prueba', link: 'https://x.example/wrapped/abc', venceEn: en(30), mensaje: 'Miren <b>esto</b>', remitente: 'Finanzas' });
  ok(mail.asunto === 'Nuestro Wrapped 2026 · Empresa <de> prueba' && mail.html.includes('https://x.example/wrapped/abc') && !mail.html.includes('<b>esto</b>') && mail.html.includes('&lt;b&gt;esto') && !/Q\d/.test(mail.html + mail.texto), 'correo: lleva el enlace personal y su vencimiento, escapa el mensaje y no trae cifras');

  /* ───────────── C. Postgres en memoria ───────────── */
  if (BASE === 'local') {
    console.log('\nC. Postgres en memoria: migraciones 001 → 050 y el ciclo del enlace');
    let entrada: string;
    try { entrada = createRequire(path.join(process.env.PGLITE_DIR ?? process.cwd(), 'x.js')).resolve('@electric-sql/pglite'); }
    catch { console.error('Falta @electric-sql/pglite: instalalo en otra carpeta y pasala en PGLITE_DIR.'); process.exit(2); }
    const { PGlite } = await import(pathToFileURL(entrada).href) as { PGlite: new () => { exec(sql: string): Promise<unknown>; query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> } };
    const pg = new PGlite();
    await pg.exec(`create role anon; create role authenticated; create role service_role; create schema if not exists storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);`);
    const dir = path.join(process.cwd(), 'supabase/migrations');
    const archivos = fs.readdirSync(dir).filter(x => /^\d{3}_.*\.sql$/.test(x) && !/ 2\.sql$/.test(x)).sort();
    let error = '';
    for (const f of archivos) { try { await pg.exec(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { error = `${f}: ${e instanceof Error ? e.message : String(e)}`; break; } }
    ok(!error && archivos[archivos.length - 1] === '050_wrapped_anual.sql', `la cadena de ${archivos.length} migraciones aplica entera y la 050 es la última${error ? ' — ' + error : ''}`);
    await pg.exec(fs.readFileSync(path.join(dir, '050_wrapped_anual.sql'), 'utf8'));
    ok(true, 'la 050 se puede aplicar dos veces (idempotente)');
    const rls = (await pg.query<{ n: number }>(`select count(*)::int n from pg_class where relname = any($1) and relrowsecurity`, [TABLAS])).rows[0].n;
    const priv = (await pg.query<{ n: number }>(`select count(*)::int n from information_schema.role_table_grants where table_name = any($1) and grantee in ('anon', 'authenticated', 'PUBLIC')`, [TABLAS])).rows[0].n;
    ok(rls === 4 && priv === 0, `las 4 tablas tienen RLS y ningún permiso para anon / authenticated (${rls} con RLS, ${priv} permisos)`);
    const abrir = async (hash: string, registrar = true, ip: string | null = 'red1', disp = 'movil') => (await pg.query<{ r: Row }>('select wrapped_link_abrir($1, $2, $3, $4, $5) as r', [hash, ip, disp, 'Safari', registrar])).rows[0].r;
    const aperturas = async () => (await pg.query<{ n: number }>('select count(*)::int n from wrapped_link_apertura')).rows[0].n;
    await pg.query(`insert into wrapped_link (token_hash, anio, empresa, vence_en, creado_por, destinatario) values ('h1', 2026, 'emp', now() + interval '30 days', 'v@x.example', 'Persona 1')`);
    ok((await abrir('nada')).estado === 'invalido', 'un hash que no existe: «invalido»');
    const a1 = await abrir('h1');
    ok(a1.estado === 'vigente' && a1.anio === 2026 && a1.mostrar_clientes === false && !('id' in a1) && await aperturas() === 1, `vigente: devuelve el año y el interruptor, sin IDs, y registra la apertura — ${JSON.stringify(Object.keys(a1))}`);
    await abrir('h1'); await abrir('h1', false, 'red2');
    ok(await aperturas() === 1, 'la recarga de la misma red y dispositivo no suma, y validar sin registrar (vista previa) tampoco');
    await abrir('h1', true, 'red2'); await abrir('h1', true, 'red1', 'escritorio');
    ok(await aperturas() === 3, 'otra red u otro dispositivo sí cuentan como apertura');
    await pg.query(`update wrapped_link set vence_en = now() - interval '1 minute' where token_hash = 'h1'`);
    const v = await abrir('h1');
    ok(v.estado === 'vencido' && Object.keys(v).length === 1 && await aperturas() === 3, 'vencido: solo dice «vencido», sin año ni datos, y no registra la apertura');
    await pg.query(`update wrapped_link set vence_en = now() + interval '7 days', renovado_en = now() where token_hash = 'h1'`);
    ok((await abrir('h1')).estado === 'vigente', 'renovado: el mismo enlace vuelve a servir');
    await pg.query(`update wrapped_link set revocado_en = now() where token_hash = 'h1'`);
    const rv = await abrir('h1');
    ok(rv.estado === 'revocado' && Object.keys(rv).length === 1, 'revocado: no devuelve nada más que su estado');
    let dup = false; try { await pg.query(`insert into wrapped_link (token_hash, anio, empresa, vence_en, creado_por) values ('h1', 2026, 'emp', now(), 'v')`); } catch { dup = true; }
    ok(dup, 'dos enlaces no pueden compartir el mismo hash');
  }

  /* ───────────── E. Golden, solo lectura ───────────── */
  if (BASE === 'golden') {
    console.log('\nE. Golden (solo lectura): 2026 al 22-dic-2026 contra el Wrapped hecho a mano');
    const { getWrapped } = await import('../src/lib/db/wrapped');
    const d = await getWrapped(2026, undefined, '2026-12-22');
    const R = Math.round;
    ok(R(d.facturado.sinIva) === 2818819, `facturado sin IVA: Q2,818,819 — Q${R(d.facturado.sinIva).toLocaleString('en-US')}`);
    ok(d.facturas.n === 806, `facturas: 806 — ${d.facturas.n}`);
    ok(d.clientes.distintos === 221, `clientes distintos: 221 — ${d.clientes.distintos}`);
    ok(R(d.cobrado.monto) === 2796148, `cobrado: Q2,796,148 — Q${R(d.cobrado.monto).toLocaleString('en-US')}`);
    ok(R(d.facturado.conIva) === 3136538 && R(d.facturado.promedioMensual) === 234902 && d.cobrado.n === 926 && d.cobrado.pct === 89, `con IVA Q3,136,538, promedio Q234,902, 926 cobros, 89% — ${R(d.facturado.conIva)} / ${R(d.facturado.promedioMensual)} / ${d.cobrado.n} / ${d.cobrado.pct}`);
    ok(d.mejorMes?.mes === 3 && R(d.mejorMes.monto) === 364068 && d.peorMes?.mes === 8 && R(d.peorMes.monto) === 122934, `marzo el mejor mes (Q364,068) y agosto el más flojo (Q122,934) — ${JSON.stringify([d.mejorMes, d.peorMes])}`);
    ok(JSON.stringify(d.rachas) === JSON.stringify({ creciendo: [{ mes: 2, pct: 45 }, { mes: 3, pct: 7 }], salto: { mes: 9, pct: 146 }, remontada: { mes: 11, pct: 97 } }), `rachas: febrero +45% y marzo +7%; septiembre +146%; noviembre +97% — ${JSON.stringify(d.rachas)}`);
    ok(d.facturas.diaTop?.fecha === '2026-09-11' && d.facturas.diaTop.n === 21 && R(d.facturaMayor) === 48468, `día más intenso: 11 de septiembre con 21 facturas; la más grande, Q48,468 — ${JSON.stringify(d.facturas.diaTop)} / ${R(d.facturaMayor)}`);
    ok(JSON.stringify(d.clientes.top.map(c => R(c.monto))) === JSON.stringify([372317, 145214, 111014, 108946, 103875, 91830, 86494, 86396, 79000, 65089]) && d.clientes.top[0].pct === 13 && d.clientes.top[0].facturas === 25, `los 10 montos del ranking de clientes coinciden; el número 1 lleva 13% en 25 facturas — ${JSON.stringify(d.clientes.top.map(c => R(c.monto)))}`);
    ok(d.servicios.estrella?.nombre === 'Polígrafo' && d.servicios.estrella.pct === 48 && Math.abs(d.servicios.estrella.n - 3615) <= 5 && d.servicios.familias[1]?.nombre === 'Socioeconómico' && Math.abs(d.servicios.familias[1].n - 2502) <= 5 && d.personas >= 7300, `servicio estrella Polígrafo, 48% (la Agenda se sigue moviendo: se aceptan ±5 sobre 3,615 / 2,502) — ${JSON.stringify(d.servicios)} · ${d.personas} personas`);
    ok(d.comparacion === null, '2025 está incompleto en el sistema (empieza en septiembre): no se muestra la comparación');
  }

  /* ───────────── D. HIT ───────────── */
  if (BASE === 'hit') {
    console.log('\nD. HIT: siembra de 2 años y capa de la app');
    process.env.CORREO_MOCK = '1';   // un validador no manda correos reales
    const { supabase } = await import('../src/lib/supabase/client');
    const sb = supabase()!;
    const w = await import('../src/lib/db/wrapped');
    const { hashToken } = await import('../src/lib/detalle-link/token');
    const lanzar = <T extends { error: { message: string } | null }>(r: T, que: string): T => { if (r.error) throw new Error(`${que}: ${r.error.message}`); return r; };
    const hay050 = !(await sb.from('wrapped_link').select('id').limit(1)).error;

    const limpiar = async () => {
      if (hay050) for (const t of ['wrapped_link', 'wrapped_foto', 'wrapped_config']) lanzar(await sb.from(t).delete().in('anio', [ANT, ANIO]), `limpiar ${t}`);
      const exp = (await sb.from('facturacion_expediente').select('id').like('id_externo', `${PRE}%`)).data ?? [];
      if (exp.length) { lanzar(await sb.from('facturacion_componente').delete().in('expediente_id', exp.map(e => e.id)), 'limpiar pruebas'); lanzar(await sb.from('facturacion_expediente').delete().like('id_externo', `${PRE}%`), 'limpiar expedientes'); }
      lanzar(await sb.from('cobros_clientes').delete().like('referencia', `${PRE}%`), 'limpiar cobros');
      lanzar(await sb.from('facturas_clientes').delete().like('no_factura', `${PRE}%`), 'limpiar facturas');
      lanzar(await sb.from('clientes').delete().like('nombre_empresa', 'WRP CLIENTE%'), 'limpiar clientes');
    };
    const quedan = async () => ((await sb.from('facturas_clientes').select('id', { count: 'exact', head: true }).like('no_factura', `${PRE}%`)).count ?? 0) + ((await sb.from('clientes').select('id', { count: 'exact', head: true }).like('nombre_empresa', 'WRP CLIENTE%')).count ?? 0);
    await limpiar();
    if (SOLO_LIMPIAR) { console.log(`  limpieza hecha: quedan ${await quedan()} filas sembradas`); process.exit(0); }
    try {
      const ajenas = (await sb.from('facturas_clientes').select('id', { count: 'exact', head: true }).gte('fecha_emision', `${ANT}-01-01`).lt('fecha_emision', `${ANIO + 1}-01-01`)).count ?? 0;
      ok(ajenas === 0, `HIT no tiene facturas propias en ${ANT} ni ${ANIO}: la siembra no se mezcla con nada (${ajenas})`);
      // siembra
      const cl = lanzar(await sb.from('clientes').insert((Object.keys(CL) as ClaveCl[]).map(k => ({ nombre_empresa: CL[k].nombre, nit: CL[k].nit }))).select('id, nombre_empresa'), 'clientes').data as Row[];
      const idCl = (k: ClaveCl) => String(cl.find(c => c.nombre_empresa === CL[k].nombre)?.id);
      lanzar(await sb.from('facturas_clientes').insert(FACTURAS.map(f => ({ no_factura: f.nf, fecha_emision: f.fecha, cliente_id: idCl(f.cl), subtotal: f.sub, iva: Math.round(f.sub * 12) / 100, total: Math.round(f.sub * 112) / 100, estado: f.estado }))), 'facturas');
      lanzar(await sb.from('cobros_clientes').insert(COBROS.map(c => ({ referencia: c.ref, fecha_cobro: c.fecha, monto_cobrado: c.monto, monto_cobro_gtq: c.monto, fecha_anulacion: c.anulado ? c.fecha : null, estado_cobro: c.anulado ? 'Anulado' : 'Activo' }))), 'cobros');
      const exps = lanzar(await sb.from('facturacion_expediente').insert(EXPEDIENTES.map(e => ({ id_externo: e[0], fuente: 'agenda', estado_tarifa: 'resuelta', fecha_ingreso: e[1], eliminado: e[2], persona: 'WRP PERSONA' }))).select('id, id_externo'), 'expedientes').data as Row[];
      lanzar(await sb.from('facturacion_componente').insert(EXPEDIENTES.flatMap(e => e[3].map((p, i) => ({ expediente_id: exps.find(x => x.id_externo === e[0])?.id, id_externo: `${e[0]}-${i}`, fuente: 'agenda', servicio: p[0], situacion: p[1] })))), 'pruebas');

      comprobarCifras(await w.getWrapped(ANIO, 'Empresa de prueba', HOY), 'HIT');
      const anios = await w.aniosConFacturas();
      ok(anios.includes(ANIO) && anios.includes(ANT) && anios[0] > anios[anios.length - 1], `el selector ofrece los años con facturas, del más nuevo al más viejo — ${anios.join(', ')}`);

      if (!hay050) enPausa('HIT no tiene la migración 050: quedan en pausa el mensaje de cierre, la foto y los enlaces (vence, se renueva, se revoca, sin token no se ve nada). Aplicar la 050 en HIT y volver a correr.');
      else {
        // mensaje de cierre
        const antes = await w.getCierre(ANIO);
        const g = await w.guardarCierre(ANIO, { titulo: 'Gracias, equipo de prueba.', texto: 'Texto de cierre de prueba.' }, 'validador@wrp.example');
        const despues = await w.getCierre(ANIO);
        ok(!antes.guardado && antes.titulo.length > 0 && g.ok && despues.guardado && despues.titulo === 'Gracias, equipo de prueba.' && (await w.getCierre(ANT)).guardado === false, 'mensaje de cierre: hay uno por defecto, se guarda por año y no se mezcla con otro año');
        // foto
        const cerrado = await w.cerrarAnio(ANIO, 'validador@wrp.example');
        lanzar(await sb.from('facturas_clientes').insert({ no_factura: `${PRE}91-TARDE`, fecha_emision: `${ANIO}-12-20`, cliente_id: idCl('B'), subtotal: 50000, iva: 6000, total: 56000, estado: 'EMITIDA' }), 'factura tardía');
        const ver = await w.getWrappedParaVer(ANIO), vivo = await w.getWrapped(ANIO, 'X', HOY);
        ok(cerrado.ok && ver.foto !== null && ver.datos.facturado.sinIva === 14800 && vivo.facturado.sinIva === 64800 && ver.cierre.titulo === 'Gracias, equipo de prueba.', `«Cerrar el año»: la vista sigue en Q14,800 aunque después entre una factura (los datos vivos ya dicen Q${vivo.facturado.sinIva.toLocaleString('en-US')})`);
        // enlaces: uno por persona
        const cr = await w.crearEnlaces(ANIO, { email: 'validador@wrp.example', nombre: 'Validador' }, { destinatarios: leerDestinatarios('Persona Uno\npersona.dos@wrp.example'), dias: 30, mostrarClientes: false, baseUrl: 'https://wrapped.example', enviarCorreo: true, mensaje: 'Miren nuestro Wrapped.' });
        const creados = cr.ok ? cr.enlaces : [];
        const tokenDe = (u: string) => u.split('/wrapped/')[1] ?? '';
        const t1 = tokenDe(creados[0]?.url ?? ''), t2 = tokenDe(creados[1]?.url ?? '');
        ok(cr.ok && creados.length === 2 && t1.length >= 40 && t1 !== t2 && creados[0].correo === 'sin_correo' && creados[1].correo === 'enviado', `«Compartir»: un enlace distinto por persona; al que tiene correo se le envía (modo prueba) y al otro queda para copiar — ${creados.map(c => `${c.destinatario}: ${c.correo}`).join(' · ')}`);
        const filas = (await sb.from('wrapped_link').select('*').eq('anio', ANIO)).data ?? [];
        ok(filas.length === 2 && filas.every(f => f.token_hash !== t1 && f.token_hash !== t2 && !JSON.stringify(f).includes(t1)) && filas.some(f => f.token_hash === hashToken(t1)) && filas.every(f => f.destinatario && f.creado_por === 'validador@wrp.example'), 'en la base queda solo el hash del token, con su destinatario y quién lo generó');
        const dias = Math.round((Date.parse(String(filas[0]?.vence_en)) - Date.now()) / 86_400_000);
        ok(dias === 30, `vence a los 30 días (${dias})`);
        // abrir
        const meta = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' };
        const a = await w.abrirWrappedPublico(t1, meta);
        const json = JSON.stringify(a);
        ok(a.estado === 'vigente' && a.datos.facturado.sinIva === 14800 && a.congelado && a.cierre.titulo === 'Gracias, equipo de prueba.', 'con el token se ve el Wrapped: los números de la foto y el mensaje de cierre');
        ok(a.estado === 'vigente' && a.datos.clientes.top[0].nombre === 'Cliente 1' && !json.includes('WRP') && !json.includes('9999') && !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(json), 'la página pública no recibe nombres de clientes (interruptor apagado), NIT, números de factura ni IDs internos');
        const conNombres = await w.crearEnlaces(ANIO, { email: 'validador@wrp.example', nombre: 'Validador' }, { destinatarios: leerDestinatarios('Persona Tres'), mostrarClientes: true, baseUrl: 'https://wrapped.example' });
        const t3 = conNombres.ok ? tokenDe(conNombres.enlaces[0].url) : '';
        const a3 = await w.abrirWrappedPublico(t3, meta);
        ok(a3.estado === 'vigente' && a3.datos.clientes.top[0].nombre === CL.B.nombre && !JSON.stringify(a3).includes('9999'), 'con «mostrar nombres de clientes» salen los nombres del ranking, y sigue sin NIT');
        // sin token no se ve nada
        const sinToken = await Promise.all(['', 'abc', t1.slice(0, -1) + (t1.endsWith('A') ? 'B' : 'A'), hashToken(t1)].map(t => w.abrirWrappedPublico(t, meta)));
        ok(sinToken.every(x => x.estado === 'no_disponible' && Object.keys(x).length === 1), 'sin token, con un token inventado o con el hash en lugar del token: no se ve nada');
        // aperturas
        await w.abrirWrappedPublico(t1, meta);                                                        // recarga: no suma
        await w.abrirWrappedPublico(t1, { ip: '203.0.113.7', userAgent: 'WhatsApp/2.23.20 A' });      // vista previa: no suma
        await w.abrirWrappedPublico(t1, { ip: '198.51.100.9', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36' });
        const lista = (await w.listarEnlaces(ANIO)).enlaces;
        const e1 = lista.find(e => e.destinatario === 'Persona Uno'), e2 = lista.find(e => e.destinatario === 'persona.dos@wrp.example');
        ok(lista.length === 3 && e1?.aperturas === 2 && !!e1.ultimaApertura && e2?.aperturas === 0 && e2.ultimaApertura === null, `la lista dice quién abrió: Persona Uno 2 aperturas (la recarga y la vista previa de WhatsApp no suman) y la otra persona, ninguna — ${e1?.aperturas} / ${e2?.aperturas}`);
        // vence
        lanzar(await sb.from('wrapped_link').update({ vence_en: new Date(Date.now() - 60_000).toISOString() }).eq('token_hash', hashToken(t1)), 'vencer');
        const vencido = await w.abrirWrappedPublico(t1, meta);
        ok(vencido.estado === 'vencido' && Object.keys(vencido).length === 1 && (await w.abrirWrappedPublico(t2, meta)).estado === 'vigente', 'un enlace vencido no muestra ningún dato (solo «vencido»), y el de la otra persona sigue funcionando');
        // renovar: mismo enlace
        const rn = await w.renovarEnlace(e1!.id, 7, 'validador@wrp.example');
        const renovado = await w.abrirWrappedPublico(t1, meta);
        const fila1 = (await sb.from('wrapped_link').select('*').eq('token_hash', hashToken(t1))).data?.[0];
        ok(rn.ok && renovado.estado === 'vigente' && !!fila1?.renovado_en && Math.round((Date.parse(String(fila1?.vence_en)) - Date.now()) / 86_400_000) === 7, '«Renovar» por 7 días: el mismo enlace vuelve a servir y queda la fecha de renovación');
        // revocar uno solo
        const rv = await w.revocarEnlace(e1!.id, 'validador@wrp.example');
        const revocado = await w.abrirWrappedPublico(t1, meta);
        ok(rv.ok && revocado.estado === 'no_disponible' && Object.keys(revocado).length === 1 && (await w.abrirWrappedPublico(t2, meta)).estado === 'vigente', '«Revocar» corta ese enlace de inmediato y no toca el de las demás personas');
        const rn2 = await w.renovarEnlace(e1!.id, 30, 'validador@wrp.example');
        ok(!rn2.ok && (await w.abrirWrappedPublico(t1, meta)).estado === 'no_disponible', 'un enlace revocado no se puede renovar');
      }
    } finally {
      await limpiar();
      const q = await quedan();
      ok(q === 0, `limpieza: no queda nada sembrado en HIT (${q})`);
    }
  }

  console.log(`\n${fail === 0 ? '✅' : '❌'} validate-wrapped ${BASE}: ${pass} 🟢 / ${fail} 🔴${pausa ? ` / ${pausa} ⏸` : ''}`);
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('💥', e instanceof Error ? e.message : e); process.exit(1); });
