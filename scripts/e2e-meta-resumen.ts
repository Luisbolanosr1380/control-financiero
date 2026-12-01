/**
 * META · RESUMEN EJECUTIVO CON IA (039) — E2E en Chrome sobre un `next start`. SOLO LECTURA: no genera ni guarda nada
 * (los usuarios de prueba no están en la lista de correos autorizados, así que la ruta les responde 403 antes de leer
 * la base o llamar a la IA). Sirve contra Golden.
 *  · admin a 1280 px y contador a 390 px: /meta rinde con la tarjeta «Resumen ejecutivo» ARRIBA de la base; cargar la
 *    página NO hace ninguna petición a /api/ai; no hay botón de generar; POST /api/ai/meta-resumen → 403 (también con
 *    «reemplazar»). lectura: 403. Sin sesión: no pasa.
 *  · Con --analisis <json del ensayo de generar-meta-resumen.ts>: pinta la tarjeta y la versión imprimible con ese
 *    análisis y el CSS del build (render estático: sirve para ver el diseño a 1280 y 390 px sin escribir en la base):
 *    tres estrategias lado a lado a 1280 y apiladas a 390, sin desborde horizontal.
 * Usuarios descartables de Clerk, que se borran al terminar.
 *
 * Uso: npx tsx scripts/e2e-meta-resumen.ts --env golden --base http://localhost:3017 --out /ruta/capturas [--analisis ensayo.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import React, { createElement } from 'react';

const arg = (f: string, d: string) => { const i = process.argv.indexOf(f); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const ENV = arg('--env', 'golden');
const BASE = arg('--base', 'http://localhost:3017').replace(/\/$/, '');
const OUT = arg('--out', path.join(os.tmpdir(), 'e2e-meta-resumen'));
const CHROME = arg('--chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const MES = arg('--mes', '2026-12'), META = arg('--meta', '350000'), ANALISIS = arg('--analisis', '');
for (const line of fs.readFileSync(path.join(process.cwd(), ENV === 'hit' ? '.env.hit.vercel' : '.env.local'), 'utf8').split('\n')) {
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('=');
  if (ENV === 'hit' || !(k.trim() in process.env)) process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const SLUG = (process.env.EMPRESA_SLUG || 'golden').toLowerCase();
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

(async () => {
  const { chromium } = await import('playwright-core');
  const { createClerkClient } = await import(path.resolve(process.cwd(), 'node_modules/@clerk/backend/dist/index.mjs'));
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY! });
  const STAMP = Date.now().toString(36);
  const usuarios: string[] = [];
  fs.mkdirSync(OUT, { recursive: true });
  console.log(`\nE2E resumen ejecutivo de la meta · ${ENV.toUpperCase()} (${SLUG}) · ${BASE} · solo lectura`);
  const entrar = async (rol: string, ancho: number) => {
    const u = await clerk.users.createUser({ emailAddress: [`e2e.metaresumen.${rol}+${STAMP}@example.com`], password: `E2e-${STAMP}-${Math.random().toString(36).slice(2)}!Aa9`, firstName: 'E2E', lastName: `Resumen ${rol}`, skipPasswordChecks: true, publicMetadata: { accesos: [{ empresa_slug: SLUG, rol }] } });
    usuarios.push(u.id);
    const ticket = (await clerk.signInTokens.createSignInToken({ userId: u.id, expiresInSeconds: 600 })).token;
    const perfil = fs.mkdtempSync(path.join(os.tmpdir(), `e2e-metaresumen-${rol}-`));
    const ctx = await chromium.launchPersistentContext(perfil, { executablePath: CHROME, headless: true, args: [`--user-agent=${UA}`], viewport: { width: ancho, height: 900 }, userAgent: UA, locale: 'es-GT' });
    await ctx.addInitScript({ content: 'window.__name = window.__name || (f => f);' });   // tsx (esbuild keepNames) envuelve las funciones con nombre de page.evaluate
    const page = ctx.pages()[0] ?? await ctx.newPage();
    page.setDefaultTimeout(45_000);
    const ia: string[] = [], erroresJs: string[] = [];
    page.on('request', r => { if (/\/api\/ai\//.test(r.url())) ia.push(`${r.method()} ${new URL(r.url()).pathname}`); });
    page.on('pageerror', e => erroresJs.push(e.message));
    await page.goto(`${BASE}/sign-in`);
    await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true, null, { timeout: 30_000 });
    await page.evaluate(async (t) => {
      const C = (window as unknown as { Clerk: { client: { signIn: { create: (a: unknown) => Promise<{ createdSessionId: string }> } }; setActive: (a: unknown) => Promise<void> } }).Clerk;
      const si = await C.client.signIn.create({ strategy: 'ticket', ticket: t });
      await C.setActive({ session: si.createdSessionId });
    }, ticket);
    await page.waitForURL(u2 => !u2.pathname.startsWith('/sign-in'), { timeout: 20_000 }).catch(() => null);
    return { ctx, page, ia, erroresJs };
  };
  const postear = (page: import('playwright-core').Page, cuerpo: unknown) => page.evaluate(async (b) => {
    const r = await fetch('/api/ai/meta-resumen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const j = await r.json().catch(() => null) as { error?: string; mensaje?: string } | null;
    return { status: r.status, error: j?.error ?? '', mensaje: j?.mensaje ?? '' };
  }, cuerpo);
  const leer = (page: import('playwright-core').Page) => page.evaluate(() => {
    const t = (s: string) => (document.querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const tarjeta = document.querySelector('[data-seccion="resumen-ejecutivo"]'), base = document.querySelector('[data-seccion="base"]'), meta = document.querySelector('[data-seccion="meta"]');
    return {
      hay: !!tarjeta, estado: tarjeta?.getAttribute('data-estado') ?? '', texto: t('[data-seccion="resumen-ejecutivo"]'),
      arribaDeLaBase: !!tarjeta && !!base && !!(tarjeta.compareDocumentPosition(base) & Node.DOCUMENT_POSITION_FOLLOWING), debajoDeLaMeta: !!tarjeta && !!meta && !!(meta.compareDocumentPosition(tarjeta) & Node.DOCUMENT_POSITION_FOLLOWING),
      generar: document.querySelectorAll('[data-accion="generar-analisis"]').length, regenerar: document.querySelectorAll('[data-accion="regenerar-analisis"]').length, falta039: !!document.querySelector('[data-falta-039]'),
      base: !!document.querySelector('[data-tabla="base"] [data-fila="proyeccion"]'), escenarios: document.querySelectorAll('[data-escenario]').length, desborda: document.documentElement.scrollWidth > window.innerWidth + 2,
    };
  });

  try {
    const url = `${BASE}/meta?mes=${MES}&meta=${META}`;
    // ── admin (no está en la lista), 1280 px ──
    const A = await entrar('admin', 1280);
    A.ia.length = 0;
    await A.page.goto(url);
    await A.page.waitForSelector('[data-pagina="meta"] [data-seccion="escenarios"] [data-palanca]');
    await A.page.waitForTimeout(1500);
    const a = await leer(A.page);
    console.log('  admin:', JSON.stringify({ ...a, texto: a.texto.slice(0, 160) }));
    ok(a.hay && a.arribaDeLaBase && a.debajoDeLaMeta && a.base && a.escenarios === 4 && !a.desborda && !A.erroresJs.length, `admin a 1280 px: /meta rinde con la tarjeta «Resumen ejecutivo» entre la meta y la base (estado «${a.estado}»), el resto de la página intacto y sin errores de JS`);
    ok(A.ia.length === 0, `ENTRAR A LA PÁGINA NO LLAMA A LA IA: cero peticiones a /api/ai al cargar /meta${A.ia.length ? ` (hubo ${A.ia.join(', ')})` : ''}`);
    ok(a.generar === 0 && a.regenerar === 0 && (a.falta039 ? /Falta aplicar la migración 039/.test(a.texto) : /Todavía no hay análisis de este mes|Resumen ejecutivo/.test(a.texto)), `otro admin NO ve «Generar» ni «Regenerar»${a.falta039 ? ' (esta base todavía no tiene la 039: la tarjeta lo dice)' : ''}`);
    const pa = await postear(A.page, { mes: MES, meta: Number(META) }), pa2 = await postear(A.page, { mes: MES, meta: Number(META), reemplazar: true });
    ok(pa.status === 403 && pa.error === 'SIN_PERMISO' && pa2.status === 403, `otro admin: POST /api/ai/meta-resumen → ${pa.status} ${pa.error} («${pa.mensaje}»); con «reemplazar» → ${pa2.status}`);
    await A.page.screenshot({ path: path.join(OUT, `meta-resumen-${ENV}-admin-1280.png`), fullPage: false });
    const imp = await A.page.goto(`${BASE}/imprimir/meta-resumen/${MES}`);
    ok(imp?.status() === 404 || (imp?.status() === 200 && await A.page.locator('[data-resumen-imprimible]').count() === 1), `/imprimir/meta-resumen/${MES}: ${imp?.status()} (${imp?.status() === 404 ? 'sin análisis guardado no hay nada que imprimir' : 'imprime el análisis guardado'})`);
    await A.ctx.close();

    // ── contador, 390 px ──
    const C = await entrar('contador', 390);
    C.ia.length = 0;
    await C.page.goto(url);
    await C.page.waitForSelector('[data-pagina="meta"] [data-seccion="resumen-ejecutivo"]');
    await C.page.waitForTimeout(1500);
    const c = await leer(C.page);
    const pc = await postear(C.page, { mes: MES, meta: Number(META) });
    ok(c.hay && c.arribaDeLaBase && c.generar === 0 && c.regenerar === 0 && C.ia.filter(x => !x.includes('meta-resumen')).length === 0 && !C.erroresJs.length, `contador a 390 px: ve la tarjeta (estado «${c.estado}»), sin botón de generar${c.desborda ? ' · (la página desborda a 390 px)' : ''}`);
    ok(pc.status === 403 && pc.error === 'SIN_PERMISO', `contador: POST /api/ai/meta-resumen → ${pc.status} ${pc.error}`);
    await C.page.locator('[data-seccion="resumen-ejecutivo"]').scrollIntoViewIfNeeded();
    await C.page.screenshot({ path: path.join(OUT, `meta-resumen-${ENV}-contador-390.png`), fullPage: false });
    await C.ctx.close();

    // ── lectura y sin sesión ──
    const L = await entrar('lectura', 1280);
    await L.page.goto(`${BASE}/dashboard`).catch(() => null);
    const pl = await postear(L.page, { mes: MES, meta: Number(META) });
    ok(pl.status === 403, `lectura (sin ver_meta): POST → ${pl.status}`);
    await L.ctx.close();
    const anon = await fetch(`${BASE}/api/ai/meta-resumen`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mes: MES, meta: Number(META) }), redirect: 'manual' });
    ok(anon.status !== 200 && anon.status < 500, `sin sesión: POST → ${anon.status} (no pasa)`);

    // ── La tarjeta con un análisis real (render estático con el CSS del build) ──
    if (ANALISIS) {
      const { paquete, resumen, costo, intentos } = JSON.parse(fs.readFileSync(ANALISIS, 'utf8'));
      (globalThis as unknown as { React: typeof React }).React = React;
      const { renderToStaticMarkup } = await import('react-dom/server');
      const { AppRouterContext } = await import('next/dist/shared/lib/app-router-context.shared-runtime');
      const { ResumenEjecutivo } = await import('../src/components/meta/resumen-ejecutivo');
      const { ResumenImprimible } = await import('../src/components/meta/resumen-imprimible');
      const { nivelesCero } = await import('../src/lib/meta/escenarios');
      const analisis = { id: 'ensayo', mes: paquete.mes, metaSinIva: paquete.meta, hechos: paquete, resultado: resumen, vigente: true, modelo: 'gemini-2.5-flash', promptVersion: 'PROMPT_META_V1', tokensIn: intentos.reduce((s: number, i: { tokensIn: number }) => s + i.tokensIn, 0), tokensOut: intentos.reduce((s: number, i: { tokensOut: number }) => s + i.tokensOut, 0), costoUsd: costo, creadoPor: 'ensayo', creado: new Date().toISOString() };
      const tarjeta = (puedeGenerar: boolean) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: { refresh() {}, push() {} } as never },
        createElement(ResumenEjecutivo, { mes: paquete.mes, meta: paquete.meta, estado: { migracion: true, vigente: analisis, anteriores: [], ultimoFallido: null }, puedeGenerar, actual: null, respaldo: null, nivelesCero: nivelesCero(), onUsar: () => {} })));
      const cssDir = path.join(process.cwd(), '.next/static/css');
      const css = fs.existsSync(cssDir) ? fs.readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => fs.readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
      const html = (cuerpo: string) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>${cuerpo}</body></html>`;
      const f1 = path.join(OUT, 'tarjeta.html'), f2 = path.join(OUT, 'imprimible.html');
      fs.writeFileSync(f1, html(`<div class="page">${tarjeta(true)}</div>`));
      fs.writeFileSync(f2, html(renderToStaticMarkup(createElement(ResumenImprimible, { analisis, emisor: { nombre: 'Golden Talent S.A.', logoUrl: `${BASE}/brand/logo-golden-talent.png` }, volverA: '/meta' }))));
      const b = await chromium.launch({ executablePath: CHROME, headless: true });
      for (const ancho of [1280, 390]) {
        const pg = await b.newPage({ viewport: { width: ancho, height: 900 } });
        await pg.goto(`file://${f1}`);
        const m = await pg.evaluate(() => {
          const e = [...document.querySelectorAll('[data-estrategia]')].map(x => x.getBoundingClientRect());
          return { n: e.length, mismaFila: e.every(r => Math.abs(r.top - e[0].top) < 2), apiladas: e.every((r, i) => i === 0 || r.top >= e[i - 1].bottom - 1), desborda: document.documentElement.scrollWidth > window.innerWidth + 2, titular: (document.querySelector('[data-titular]')?.textContent ?? '').trim(), titularPx: parseFloat(getComputedStyle(document.querySelector('[data-titular]')!).fontSize),
            badges: [...document.querySelectorAll('[data-factibilidad]')].map(x => x.getAttribute('data-factibilidad')).join(','), recomendada: document.querySelectorAll('[data-recomendada="si"]').length, usar: document.querySelectorAll('[data-accion="usar-como-escenario"]').length, regenerar: document.querySelectorAll('[data-accion="regenerar-analisis"]').length, pie: (document.querySelector('[data-pie]')?.textContent ?? '').trim() };
        });
        ok(m.n === 3 && (ancho === 1280 ? m.mismaFila : m.apiladas) && !m.desborda && m.titularPx >= 20 && m.recomendada === 1 && m.usar === 3 && m.regenerar === 1 && /Generado con IA el .* con datos al .* · revisá antes de decidir/.test(m.pie),
          `tarjeta con el análisis real a ${ancho} px: titular grande, 3 estrategias ${ancho === 1280 ? 'lado a lado' : 'apiladas'} (factibilidad ${m.badges}), una recomendada, «Usar como escenario» en cada una, pie, sin desborde`);
        await pg.screenshot({ path: path.join(OUT, `tarjeta-${ancho}.png`), fullPage: true });
        await pg.goto(`file://${f2}`);
        const i2 = await pg.evaluate(() => ({ logo: (document.querySelector('[data-logo]') as HTMLImageElement | null)?.naturalWidth ?? 0, n: document.querySelectorAll('[data-estrategia]').length, desborda: document.documentElement.scrollWidth > window.innerWidth + 2, alto: document.documentElement.scrollHeight }));
        ok(i2.n === 3 && i2.logo > 0 && !i2.desborda, `versión imprimible a ${ancho} px: con el logo, las 3 estrategias y sin desborde (alto ${i2.alto} px)`);
        await pg.screenshot({ path: path.join(OUT, `imprimible-${ancho}.png`), fullPage: true });
        if (ancho === 1280) { await pg.emulateMedia({ media: 'print' }); const pdf = await pg.pdf({ format: 'Letter', printBackground: true }); fs.writeFileSync(path.join(OUT, 'imprimible.pdf'), pdf); const paginas = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length; ok(paginas === 1, `«Imprimir / PDF»: el análisis real cabe en ${paginas} página carta`); }
        await pg.close();
      }
      await b.close();
    }
  } catch (e) {
    ok(false, `el E2E se cayó: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    for (const id of usuarios) await clerk.users.deleteUser(id).catch(() => null);
    console.log(`  usuarios descartables borrados: ${usuarios.length}`);
  }
  console.log(`\n== ${pass} 🟢 / ${fail} 🔴 == capturas en ${OUT}\n`);
  process.exit(fail ? 1 : 0);
})();
