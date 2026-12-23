/**
 * GUARDA «SOLO HIT» — ningún script que escribe en la base puede correr contra Golden.
 *
 * Regla: un validador que escribe nunca corre contra Golden; los de Golden son de solo lectura. El 8-dic-2026 dos
 * validadores escribieron en Golden porque `local` y el argumento vacío caían en `.env.local`.
 *
 *  A. Estático: CADA archivo de scripts/ está clasificado en una de cuatro listas (un script nuevo sin clasificar es
 *     un rojo). Los que escriben usan scripts/_solo-hit.ts y no nombran `.env.local`; los de solo lectura no traen
 *     ninguna escritura directa a una tabla.
 *  B. De verdad: corre cada script que escribe con la base vacía, sin argumento, `golden`, `local` y `GOLDEN`, y exige
 *     que termine con código 2 sin llegar a la base. Corre en una carpeta aislada con credenciales FALSAS (los dos
 *     archivos .env apuntan a 127.0.0.1): aunque una guarda fallara, este validador no puede tocar ninguna base.
 *  C. La guarda misma: `hit` pisa lo que traiga el ambiente (un `source .env.local` previo), quita las llaves que solo
 *     existen en Golden, y se niega si `.env.hit.vercel` apunta a la misma base que `.env.local`.
 *
 * No lee ni escribe ninguna base. Uso: npx tsx scripts/validate-guarda-solo-hit.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const REPO = process.cwd();
const rd = (f: string) => fs.readFileSync(path.join(REPO, 'scripts', f), 'utf8');

/* ───────────── Clasificación de scripts/ ───────────── */

/** Escriben siempre: la base se pide con `hit` (validadores) o `--env hit` (E2E). */
const VALIDADORES = ['auros', 'auros-periodos', 'cobranza-recordatorios', 'cobranza', 'conciliacion', 'detalle-digital', 'detalle-filtros', 'detalle-firmado', 'etiquetas', 'factoraje',
  'facturacion-agenda', 'facturacion-seguimiento', 'facturas-buscar', 'identificar-retencion', 'iva-fel', 'mapa-precios', 'movil', 'nc-fel', 'nit-duplicado',
  'no-factura', 'paquete-varios-nit', 'paquetes', 'presupuesto', 'reporte-facturacion', 'roadmap', 'tarifario', 'tesoreria', 'writes'].map(n => `validate-${n}.ts`);
const E2E = ['cambiar-nit', 'cobranza', 'cobranza-recordatorios', 'detalle-digital', 'detalle-filtros', 'detalle-firmado', 'facturacion-seguimiento',
  'formas-precio', 'intermediarios', 'nc-fel', 'paquetes', 'precio-especial', 'pulido-clientes', 'sin-mapear', 'tarifario'].map(n => `e2e-${n}.ts`);

/** Escriben solo en un modo. `niega`: invocaciones que tienen que terminar con código 2. `guarda`: lo que tiene que decir el código. */
const MIXTOS: Record<string, { niega: string[][]; guarda: RegExp; nota: string }> = {
  'validate-precio-especial.ts': { niega: [[], [''], ['golden'], ['GOLDEN']], guarda: /if \(BASE === 'hit'\) cargarEnvHit\(/, nota: 'hit escribe en HIT; local es un Postgres en memoria' },
  'validate-facturacion-anticipada.ts': { niega: [[], [''], ['golden'], ['GOLDEN']], guarda: /if \(BASE === 'hit'\) cargarEnvHit\('validate-facturacion-anticipada\.ts'\)/, nota: 'hit escribe en HIT; local es un Postgres en memoria' },
  'validate-anular-libera.ts': { niega: [[], [''], ['golden'], ['GOLDEN']], guarda: /if \(BASE === 'hit'\) cargarEnvHit\('validate-anular-libera\.ts'\)/, nota: 'hit escribe en HIT; local es un Postgres en memoria' },
  'validate-atrasados-por-mes.ts': { niega: [[], [''], ['golden'], ['GOLDEN']], guarda: /if \(BASE === 'hit'\) cargarEnvHit\('validate-atrasados-por-mes\.ts'\)/, nota: 'hit escribe en HIT; local es un Postgres en memoria' },
  'validate-antiguedad.ts': { niega: [[], [''], ['golden'], ['GOLDEN']], guarda: /if \(BASE === 'hit'\) cargarEnvHit\('validate-antiguedad\.ts'\)/, nota: 'hit escribe en HIT; local es un Postgres en memoria' },
  'validate-no-aplica.ts': { niega: [[], [''], ['golden'], ['GOLDEN']], guarda: /if \(BASE === 'hit'\) cargarEnvHit\(/, nota: 'hit escribe en HIT; local es un Postgres en memoria' },
  'validate-meta.ts': { niega: [['golden'], ['GOLDEN'], ['prod']], guarda: /cargarEnvHit\('validate-meta\.ts'\)/, nota: 'sin argumento es puro; local es un Postgres en memoria; hit escribe en HIT' },
  'validate-meta-resumen.ts': { niega: [['golden'], ['GOLDEN'], ['prod']], guarda: /cargarEnvHit\('validate-meta-resumen\.ts'\)/, nota: 'sin argumento es puro; local es un Postgres en memoria; hit escribe en HIT' },
  'validate-wrapped.ts': { niega: [[], [''], ['prod'], ['GOLDEN ']], guarda: /if \(BASE === 'hit'\) cargarEnvHit\('validate-wrapped\.ts'\);\nelse if \(BASE === 'golden'\)/, nota: 'puro no toca ninguna base; local es un Postgres en memoria; hit escribe en HIT; golden es solo lectura' },
  'validate-intermediarios.ts': { niega: [['prod'], ['hti']], guarda: /if \(BASE === 'hit'\) cargarEnvHit\('validate-intermediarios\.ts'\);\nelse if \(BASE === 'golden'\)/, nota: 'local es un Postgres en memoria; hit escribe en HIT (parte D); golden es solo lectura (parte G)' },
  'e2e-meta.ts': { niega: [['--guardar'], ['--guardar', '--env', 'golden'], ['--env', 'golden', '--guardar']], guarda: /const ENV = GUARDAR \? soloHit\(/, nota: 'solo lectura; con --guardar escribe en HIT' },
  'e2e-meta-resumen.ts': { niega: [['--guardar'], ['--guardar', '--env', 'golden'], ['--env', 'golden', '--guardar']], guarda: /const ENV = GUARDAR \? soloHit\(/, nota: 'solo lectura; con --guardar escribe en HIT' },
  'e2e-movil.ts': { niega: [[], ['--env', 'golden'], ['--modo', 'captura', '--env', 'golden'], ['--modo', 'chat', '--env', 'golden'], ['--modo', 'escritorio', '--env', 'golden'], ['--modo', 'chat']], guarda: /const ENV = ESCRIBE \? soloHit\(/, nota: 'captura / chat / escritorio escriben en HIT; resumen es solo lectura' },
};

/** No escriben en la base (pueden leer Golden). */
const SOLO_LECTURA = new Set([
  'audit-facturas.ts', 'audit-planilla.ts', 'diff-datasource.ts', 'dryrun-cobro-por-prueba.ts', 'dryrun-fecha-resultado.ts',
  'e2e-detalle-overflow.ts', 'e2e-en-proceso.ts', 'e2e-facturas-buscar.ts', 'e2e-identificar-retencion.ts', 'e2e-mapa-precios.ts', 'e2e-produccion-mensual.ts', 'e2e-tarifario-lista.ts',
  'medir-anular-libera.ts', 'medir-en-proceso.ts', 'medir-facturacion-seguimiento.ts', 'medir-identificar-retencion.ts', 'medir-meta.ts', 'medir-paquete-varios-nit.ts', 'medir-precio-especial.ts', 'medir-recordatorios.ts',
  'smoke-render.ts', 'validate-auros-modelo.ts', 'validate-en-proceso.ts', 'validate-frontera-cliente.ts', 'validate-honorarios.ts', 'validate-lecturas-paginadas.ts', 'validate-permisos.ts',
  '_solo-hit.ts', 'validate-guarda-solo-hit.ts',
]);

/** Herramientas operativas: no son validadores. Existen para cambiar una base a propósito y las corre quien administra. */
const OPERATIVOS = new Set([
  'bootstrap-empresa.ts', 'migrar-todas.ts', 'migrar-accesos.ts', 'resend-dominio.ts',
  'limpiar-no-factura.ts', 'normalizar-tarifas-formas.ts',   // ensayo por defecto; escriben solo con --aplicar
  'generar-meta-resumen.ts',                                 // ensayo por defecto; escribe solo con --guardar
]);

const ESCRITURA_DIRECTA = /\.from\([^)]*\)\s*\.(insert|upsert|update|delete)\(/;

(async () => {
  console.log('\nA. Clasificación de scripts/');
  const todos = fs.readdirSync(path.join(REPO, 'scripts')).filter(f => f.endsWith('.ts')).sort();
  const listas = [VALIDADORES, E2E, Object.keys(MIXTOS), [...SOLO_LECTURA], [...OPERATIVOS]];
  const veces = (f: string) => listas.filter(l => l.includes(f)).length;
  const sinClasificar = todos.filter(f => veces(f) === 0), repetidos = todos.filter(f => veces(f) > 1), fantasmas = listas.flat().filter(f => !todos.includes(f));
  ok(sinClasificar.length === 0, `cada script está clasificado (${todos.length} archivos)${sinClasificar.length ? ' — SIN CLASIFICAR: ' + sinClasificar.join(', ') + ' → si escribe en la base, usar soloHit() de scripts/_solo-hit.ts y agregarlo aquí' : ''}`);
  ok(repetidos.length === 0 && fantasmas.length === 0, `ninguno está en dos listas ni hay nombres que ya no existen${repetidos.length || fantasmas.length ? ' — ' + [...repetidos, ...fantasmas].join(', ') : ''}`);

  const malos = (fs_: string[], prueba: (s: string, f: string) => boolean) => fs_.filter(f => todos.includes(f) && !prueba(rd(f), f));
  const esc = (f: string) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mV = malos(VALIDADORES, (s, f) => new RegExp(`^const (base|BASE) = soloHit\\('${esc(f)}', process\\.argv\\[2\\]\\);|^soloHit\\('${esc(f)}', process\\.argv\\[2\\]\\);`, 'm').test(s));
  ok(mV.length === 0, `los ${VALIDADORES.length} validadores que escriben piden la base con soloHit(…, process.argv[2])${mV.length ? ' — FALTA: ' + mV.join(', ') : ''}`);
  const mE = malos(E2E, (s, f) => new RegExp(`soloHit\\('${esc(f)}', arg\\('--env', ''\\), '--env hit'\\);`).test(s));
  ok(mE.length === 0, `los ${E2E.length} E2E que escriben piden la base con soloHit(…, arg('--env', ''))${mE.length ? ' — FALTA: ' + mE.join(', ') : ''}`);
  const conGolden = [...VALIDADORES, ...E2E].filter(f => todos.includes(f) && /\.env\.local|ENV_GOLDEN/.test(rd(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')));
  ok(conGolden.length === 0, `ninguno de esos ${VALIDADORES.length + E2E.length} nombra .env.local en su código${conGolden.length ? ' — ' + conGolden.join(', ') : ''}`);
  const cargaPropia = [...VALIDADORES, ...E2E, ...Object.keys(MIXTOS)].filter(f => todos.includes(f) && rd(f).split('\n').some(l => /readFileSync\([^\n]*\.env\.hit\.vercel/.test(l) && !/^if \(!GUARDAR\) for /.test(l)));
  ok(cargaPropia.length === 0, `ninguno carga .env.hit.vercel por su cuenta en el modo que escribe: ahí las credenciales entran solo por la guarda${cargaPropia.length ? ' — ' + cargaPropia.join(', ') : ''}`);
  const mM = Object.entries(MIXTOS).filter(([f, m]) => todos.includes(f) && !m.guarda.test(rd(f))).map(([f]) => f);
  ok(mM.length === 0, `los ${Object.keys(MIXTOS).length} de varios modos pasan por la guarda en el modo que escribe${mM.length ? ' — FALTA: ' + mM.join(', ') : ''}`);
  for (const [f, m] of Object.entries(MIXTOS)) console.log(`     · ${f}: ${m.nota}`);
  const lectEscribe = [...SOLO_LECTURA].filter(f => todos.includes(f) && f !== 'validate-guarda-solo-hit.ts' && ESCRITURA_DIRECTA.test(rd(f)));
  ok(lectEscribe.length === 0, `los ${SOLO_LECTURA.size} de solo lectura no traen ninguna escritura directa a una tabla${lectEscribe.length ? ' — ' + lectEscribe.join(', ') : ''}`);
  console.log(`     · ${OPERATIVOS.size} herramientas operativas quedan fuera de la guarda (no son validadores): ${[...OPERATIVOS].join(', ')}`);

  /* ───────────── B. De verdad, en una carpeta aislada ───────────── */
  console.log('\nB. Cada script que escribe, sin `hit`, termina con código 2');
  const caja = fs.mkdtempSync(path.join(os.tmpdir(), 'guarda-solo-hit-'));
  const URL_GOLDEN = 'http://127.0.0.1:9/golden-falsa', URL_HIT = 'http://127.0.0.1:9/hit-falsa';
  const envGolden = `SUPABASE_URL=${URL_GOLDEN}\nSUPABASE_SERVICE_KEY=llave-golden-falsa\nCLERK_SECRET_KEY=sk_test_falsa\nRESEND_API_KEY=correo-golden-falso\nLLAVE_FACTURACION=agenda-golden-falsa\n`;
  const envHit = `SUPABASE_URL=${URL_HIT}\nSUPABASE_SERVICE_KEY=llave-hit-falsa\nCLERK_SECRET_KEY=sk_test_falsa\nEMPRESA_SLUG=hit\n`;
  fs.writeFileSync(path.join(caja, '.env.local'), envGolden); fs.writeFileSync(path.join(caja, '.env.hit.vercel'), envHit);
  const TSX = path.join(REPO, 'node_modules/tsx/dist/cli.mjs');
  // El ambiente del hijo simula el peor caso: una terminal donde ya se hizo `source .env.local`.
  const ambiente: NodeJS.ProcessEnv = { NODE_ENV: 'test', PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SUPABASE_URL: URL_GOLDEN, SUPABASE_SERVICE_KEY: 'llave-golden-falsa', SUPABASE_SERVICE_ROLE_KEY: 'llave-golden-falsa', RESEND_API_KEY: 'correo-golden-falso', LLAVE_FACTURACION: 'agenda-golden-falsa' };
  type Corrida = { codigo: number | null; salida: string; colgado: boolean };
  const correr = (archivo: string, args: string[], cwd = caja): Promise<Corrida> => new Promise(res => {
    const h = spawn(process.execPath, [TSX, archivo, ...args], { cwd, env: ambiente, stdio: ['ignore', 'pipe', 'pipe'] });
    let salida = ''; h.stdout.on('data', d => { salida += d; }); h.stderr.on('data', d => { salida += d; });
    const t = setTimeout(() => { h.kill('SIGKILL'); res({ codigo: null, salida, colgado: true }); }, 60_000);
    h.on('close', codigo => { clearTimeout(t); res({ codigo, salida, colgado: false }); });
  });
  const enTanda = async <T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> => { const out: R[] = new Array(xs.length); let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < xs.length) { const k = i++; out[k] = await f(xs[k]); } })); return out; };

  const casos: { f: string; args: string[] }[] = [];
  for (const f of VALIDADORES) for (const a of [[], [''], ['golden'], ['local'], ['GOLDEN'], ['--sin-e2e']]) casos.push({ f, args: a });
  for (const f of E2E) for (const a of [[], ['--env', ''], ['--env', 'golden'], ['--env', 'local'], ['--env'], ['golden']]) casos.push({ f, args: a });
  for (const [f, m] of Object.entries(MIXTOS)) for (const a of m.niega) casos.push({ f, args: a });
  const res = await enTanda(casos, 8, async c => ({ c, r: await correr(path.join(REPO, 'scripts', c.f), c.args) }));
  const mal = res.filter(x => x.r.codigo !== 2 || x.r.colgado || /🟢|🔴/.test(x.r.salida));
  ok(mal.length === 0, `${casos.length} corridas de ${VALIDADORES.length + E2E.length + Object.keys(MIXTOS).length} scripts (sin argumento, vacío, golden, local, GOLDEN): todas terminan con código 2 antes de su primera comprobación${mal.length ? ' — FALLAN: ' + mal.map(x => `${x.c.f} [${x.c.args.join(' ')}] → ${x.r.colgado ? 'no terminó' : 'código ' + x.r.codigo}`).join('; ') : ''}`);
  const sinAviso = res.filter(x => [...VALIDADORES, ...E2E].includes(x.c.f) && !/nunca contra Golden/.test(x.r.salida));
  ok(sinAviso.length === 0, `el aviso dice que solo corre contra HIT, nunca contra Golden, y cómo invocarlo${sinAviso.length ? ' — SIN AVISO: ' + [...new Set(sinAviso.map(x => x.c.f))].join(', ') : ''}`);

  /* ───────────── C. La guarda misma ───────────── */
  console.log('\nC. La guarda (scripts/_solo-hit.ts)');
  const sonda = path.join(caja, 'sonda.ts');
  fs.writeFileSync(sonda, `import { soloHit } from ${JSON.stringify(path.join(REPO, 'scripts/_solo-hit.ts'))};\nconst b = soloHit('sonda.ts', process.argv[2]);\nconsole.log(JSON.stringify({ b, url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_KEY, role: process.env.SUPABASE_SERVICE_ROLE_KEY ?? null, correo: process.env.RESEND_API_KEY ?? null, agenda: process.env.LLAVE_FACTURACION ?? null, slug: process.env.EMPRESA_SLUG }));\n`);
  const s1 = await correr(sonda, ['hit']);
  let j: Record<string, string | null> = {}; try { j = JSON.parse(s1.salida.trim().split('\n').pop() ?? '{}'); } catch { /* queda vacío */ }
  ok(s1.codigo === 0 && j.b === 'hit' && j.url === URL_HIT && j.key === 'llave-hit-falsa' && j.role === null && j.slug === 'hit', `con \`hit\`, el proceso queda apuntando a HIT aunque el ambiente traiga las credenciales de Golden — ${s1.salida.trim().slice(0, 200)}`);
  ok(j.correo === null && j.agenda === null, 'las llaves que solo existen en .env.local (correo, Agenda) se quitan del proceso si traen el valor de Golden');
  const s2 = await correr(sonda, [' HIT ']);
  ok(s2.codigo === 0, '` HIT ` (mayúsculas, espacios) se acepta como hit');
  for (const a of [[], [''], ['golden'], ['local'], ['hit2'], ['--hit']]) { const r = await correr(sonda, a); if (r.codigo !== 2) ok(false, `sonda [${a.join(' ')}] → código ${r.codigo}`); }
  ok(true, 'sin argumento, vacío, golden, local, hit2 y --hit se niegan');
  const caja2 = fs.mkdtempSync(path.join(os.tmpdir(), 'guarda-solo-hit-b-'));
  fs.writeFileSync(path.join(caja2, '.env.local'), envGolden); fs.writeFileSync(path.join(caja2, '.env.hit.vercel'), envHit.replace(URL_HIT, URL_GOLDEN.toUpperCase() + '/'));
  const s3 = await correr(sonda, ['hit'], caja2);
  ok(s3.codigo === 2 && /apunta a la misma base/.test(s3.salida), 'si .env.hit.vercel apunta a la misma base que .env.local (Golden), `hit` tampoco corre');
  fs.writeFileSync(path.join(caja2, '.env.hit.vercel'), envHit.replace('llave-hit-falsa', 'llave-golden-falsa'));
  const s4 = await correr(sonda, ['hit'], caja2);
  ok(s4.codigo === 2, 'ni si trae la llave de servicio de Golden');
  fs.writeFileSync(path.join(caja2, '.env.hit.vercel'), envHit.replace('EMPRESA_SLUG=hit\n', ''));
  const s5 = await correr(sonda, ['hit'], caja2);
  ok(s5.codigo === 2, 'ni sin el EMPRESA_SLUG de HIT (en un E2E, el usuario descartable solo recibe acceso a esa empresa)');
  fs.rmSync(path.join(caja2, '.env.hit.vercel'));
  const s6 = await correr(sonda, ['hit'], caja2);
  ok(s6.codigo === 2 && /Falta \.env\.hit\.vercel/.test(s6.salida), 'ni sin .env.hit.vercel: no cae en .env.local');
  const e2e = [...E2E, ...Object.keys(MIXTOS).filter(f => f.startsWith('e2e-'))].filter(f => todos.includes(f));
  const slugFijo = e2e.filter(f => !/process\.env\.EMPRESA_SLUG/.test(rd(f)) || /empresa_slug: '(golden|hit)'/.test(rd(f)));
  ok(slugFijo.length === 0, `los ${e2e.length} E2E que escriben dan al usuario descartable acceso solo a la empresa de la guarda (EMPRESA_SLUG), no a Golden${slugFijo.length ? ' — ' + slugFijo.join(', ') : ''}`);
  fs.rmSync(caja, { recursive: true, force: true }); fs.rmSync(caja2, { recursive: true, force: true });

  console.log(`\n== ${pass} 🟢 / ${fail} 🔴 ==\n`);
  process.exit(fail ? 1 : 0);
})();
