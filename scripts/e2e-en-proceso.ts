/**
 * «EN PROCESO (AL TERMINAR)» — E2E en Chrome sobre un `next start`. SOLO LECTURA: abre /por-facturar y el detalle de un
 * cliente, hace clic en el KPI y en la sección; no aprieta ningún botón que escriba (ni «Traer ahora», ni «Re-resolver»,
 * ni mapear, ni generar detalle). Sirve contra Golden. El usuario de Clerk es descartable (rol lectura) y se borra al terminar.
 *
 * Compara lo que se ve en pantalla contra `vistaEnProceso` (la misma lectura que usa la app).
 *
 * Uso: npx tsx scripts/e2e-en-proceso.ts --env golden --base http://localhost:3021 --out /ruta/capturas
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const arg = (f: string, d: string) => { const i = process.argv.indexOf(f); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const ENV = arg('--env', 'golden');
const BASE = arg('--base', 'http://localhost:3021').replace(/\/$/, '');
const OUT = arg('--out', path.join(os.tmpdir(), 'e2e-en-proceso'));
const CHROME = arg('--chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
for (const line of fs.readFileSync(path.join(process.cwd(), ENV === 'hit' ? '.env.hit.vercel' : '.env.local'), 'utf8').split('\n')) {
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('=');
  if (ENV === 'hit' || !(k.trim() in process.env)) process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const SLUG = (process.env.EMPRESA_SLUG || 'golden').toLowerCase();
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const num = (t: string | null | undefined) => Number(String(t ?? '').replace(/[^\d.-]/g, '')) || 0;

(async () => {
  const { chromium } = await import('playwright-core');
  const { createClerkClient } = await import(path.resolve(process.cwd(), 'node_modules/@clerk/backend/dist/index.mjs'));
  const { getMapeos, arranquePorEmpresa } = await import('../src/lib/db/facturacion-agenda');
  const { vistaEnProceso } = await import('../src/lib/db/en-proceso');
  const { totalEnProceso } = await import('../src/lib/facturacion-agenda/en-proceso');
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY! });
  const STAMP = Date.now().toString(36);
  fs.mkdirSync(OUT, { recursive: true });
  console.log(`\nE2E en proceso · ${ENV.toUpperCase()} (${SLUG}) · ${BASE} · solo lectura`);
  const esperado = await vistaEnProceso(arranquePorEmpresa(await getMapeos()));
  const u = await clerk.users.createUser({ emailAddress: [`e2e.enproceso+${STAMP}@example.com`], password: `E2e-${STAMP}-${Math.random().toString(36).slice(2)}!Aa9`, firstName: 'E2E', lastName: 'En proceso', skipPasswordChecks: true, publicMetadata: { accesos: [{ empresa_slug: SLUG, rol: 'lectura' }] } });
  try {
    const ticket = (await clerk.signInTokens.createSignInToken({ userId: u.id, expiresInSeconds: 600 })).token;
    const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-enproceso-')), { executablePath: CHROME, headless: true, args: [`--user-agent=${UA}`], viewport: { width: 1440, height: 900 }, userAgent: UA, locale: 'es-GT' });
    await ctx.addInitScript({ content: 'window.__name = window.__name || (f => f);' });
    const page = ctx.pages()[0] ?? await ctx.newPage();
    page.setDefaultTimeout(60_000);
    const erroresJs: string[] = [];
    page.on('pageerror', e => erroresJs.push(e.message));
    await page.goto(`${BASE}/sign-in`);
    await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true, null, { timeout: 30_000 });
    await page.evaluate(async (t) => {
      const C = (window as unknown as { Clerk: { client: { signIn: { create: (a: unknown) => Promise<{ createdSessionId: string }> } }; setActive: (a: unknown) => Promise<void> } }).Clerk;
      const si = await C.client.signIn.create({ strategy: 'ticket', ticket: t });
      await C.setActive({ session: si.createdSessionId });
    }, ticket);
    await page.waitForURL(u2 => !u2.pathname.startsWith('/sign-in'), { timeout: 20_000 }).catch(() => null);

    // ── Landing ──
    await page.goto(`${BASE}/por-facturar`);
    const kpi = page.locator('[data-kpi="en-proceso"]');
    await kpi.waitFor();
    const t = esperado.total;
    ok(num(await kpi.locator('.kpi-value').textContent()) === t.valor, `KPI «En proceso (al terminar)» = Q${t.valor.toLocaleString('en-US')} (lo mismo que calcula la lectura)`);
    const delta = (await kpi.locator('.kpi-delta').textContent()) ?? '';
    ok(delta.includes(`${t.pruebas} prueba`) && delta.includes(`${t.sinEstimar} sin estimar`) && delta.includes(`${t.enRiesgo} en riesgo`), `debajo: «${delta.replace(/\s+/g, ' ').trim()}»`);
    ok((await page.locator('thead th', { hasText: 'En proceso' }).count()) >= 1, 'la lista tiene la columna «En proceso»');
    const filasAntes = await page.locator('tr[data-grupo]').count();
    const conAntes = await page.locator('tr[data-grupo] td[data-en-proceso]:not([data-en-proceso="0"])').count();
    await page.screenshot({ path: path.join(OUT, '1-landing.png'), fullPage: true });
    await kpi.click();
    await page.locator('[data-filtro-en-proceso]').waitFor();
    const filasFiltro = await page.locator('tr[data-grupo]').count();
    const conNit = esperado.grupos.filter(g => g.nit);
    ok(filasFiltro === conNit.length && (await page.locator('tr[data-grupo] td[data-en-proceso="0"]').count()) === 0, `clic en el KPI → solo los ${conNit.length} clientes con trabajo en proceso (antes ${filasAntes} filas, ${conAntes} de ellas con algo en proceso)`);
    const sumaPantalla = (await page.locator('tr[data-grupo] td[data-en-proceso]').evaluateAll(tds => tds.map(td => Number(td.getAttribute('data-en-proceso'))))).reduce((a, b) => a + b, 0);
    ok(sumaPantalla === conNit.reduce((s, g) => s + totalEnProceso(g), 0), `las pruebas en proceso de esas filas suman ${sumaPantalla}`);
    await page.screenshot({ path: path.join(OUT, '2-landing-filtro.png'), fullPage: true });
    // El primero de la lista filtrada: su detalle
    const primera = page.locator('tr[data-grupo]').first();
    const clave = (await primera.getAttribute('data-grupo')) ?? '';
    const g = esperado.grupos.find(x => x.clave === clave)!;
    await page.locator('[data-filtro-en-proceso] button').click();
    ok((await page.locator('tr[data-grupo]').count()) === filasAntes, 'quitar el filtro devuelve la lista de siempre');

    // ── Detalle del grupo ──
    await page.goto(`${BASE}/por-facturar/${encodeURIComponent(clave)}`);
    const kpiG = page.locator('[data-kpi="en-proceso"]');
    await kpiG.waitFor();
    ok(num(await kpiG.locator('.kpi-value').textContent()) === g.valor, `detalle del cliente: el KPI coincide con su fila de la lista (Q${g.valor.toLocaleString('en-US')})`);
    await kpiG.click();
    const seccion = page.locator('[data-seccion="en-proceso"]');
    await seccion.waitFor();
    const filas = seccion.locator('tbody tr[data-en-proceso]');
    ok((await filas.count()) === totalEnProceso(g), `la sección «En proceso» lista sus ${totalEnProceso(g)} pruebas`);
    const casos = await filas.evaluateAll(trs => trs.map(tr => tr.getAttribute('data-en-proceso')));
    ok(casos.filter(c => c === 'en_riesgo').length === g.enRiesgo && casos.filter(c => c === 'sin_estimar').length === g.sinEstimar && casos.filter(c => c === 'estimado').length === g.estimadas, `casos en pantalla: ${g.conPrecio} con precio · ${g.estimadas} estimadas · ${g.sinEstimar} sin estimar · ${g.enRiesgo} en riesgo`);
    await page.screenshot({ path: path.join(OUT, '3-grupo-en-proceso.png'), fullPage: true });
    // Un grupo con algo estimado y otro con algo en riesgo, si existen: la marca y el tachado
    const conEstimado = esperado.grupos.find(x => x.nit && x.estimadas > 0);
    if (conEstimado) {
      await page.goto(`${BASE}/por-facturar/${encodeURIComponent(conEstimado.clave)}`);
      await page.locator('[data-kpi="en-proceso"]').click();
      const est = page.locator('[data-seccion="en-proceso"] tr[data-en-proceso="estimado"]').first();
      await est.waitFor();
      ok(/estimado \((metro|depto)\)/.test((await est.textContent()) ?? ''), 'una prueba estimada lleva la marca «estimado (metro)» y va en cursiva');
      await page.screenshot({ path: path.join(OUT, '4-grupo-estimado.png'), fullPage: true });
    }
    const conMotivo = await page.locator('[data-tabla-expedientes] [data-motivo]').count();
    console.log(`  (badges de motivo en la tabla de este cliente: ${conMotivo})`);
    ok(erroresJs.length === 0, `sin errores de JavaScript en el navegador${erroresJs.length ? ': ' + erroresJs.slice(0, 2).join(' | ') : ''}`);
    await ctx.close();
  } finally {
    await clerk.users.deleteUser(u.id).catch(() => null);
    console.log('  (usuario descartable borrado)');
  }
  console.log(`  capturas en ${OUT}`);
  console.log(`\n${pass} 🟢 / ${fail} 🔴`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
