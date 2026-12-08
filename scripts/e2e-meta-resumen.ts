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
 *  · Con --guardar (SOLO HIT; se niega con cualquier otra base): agrega el correo de un usuario descartable a
 *    app_config.generar_analisis_meta, y desde la pantalla GENERA un análisis de verdad (llama a la IA), lo recarga, abre
 *    los hechos, usa una estrategia como escenario, lo escucha (voz simulada), lo imprime, lo REGENERA con su confirmación
 *    y mira la versión anterior; después entra un contador que solo lee. Al terminar deja la lista de correos como
 *    estaba y borra los análisis y el registro de uso que creó. El mes de --mes no puede tener análisis previos.
 * Usuarios descartables de Clerk, que se borran al terminar.
 *
 * Uso: npx tsx scripts/e2e-meta-resumen.ts --env golden --base http://localhost:3017 --out /ruta/capturas [--analisis ensayo.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { soloHit } from './_solo-hit';
import React, { createElement } from 'react';

const arg = (f: string, d: string) => { const i = process.argv.indexOf(f); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const BASE = arg('--base', 'http://localhost:3017').replace(/\/$/, '');
const OUT = arg('--out', path.join(os.tmpdir(), 'e2e-meta-resumen'));
const CHROME = arg('--chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const MES = arg('--mes', '2026-12'), META = arg('--meta', '350000'), ANALISIS = arg('--analisis', '');
const GUARDAR = process.argv.includes('--guardar');
// --guardar genera y guarda análisis de verdad (y edita app_config durante la prueba): solo HIT, pedido explícito
// (scripts/_solo-hit.ts). Sin --guardar es solo lectura y sirve contra Golden.
const ENV = GUARDAR ? soloHit('e2e-meta-resumen.ts', arg('--env', ''), '--env hit --guardar') : arg('--env', 'golden');
if (!GUARDAR) for (const line of fs.readFileSync(path.join(process.cwd(), ENV === 'hit' ? '.env.hit.vercel' : '.env.local'), 'utf8').split('\n')) {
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

    // ── --guardar (SOLO HIT): generar, regenerar, versiones, usar como escenario, escuchar y PDF sobre un análisis guardado ──
    if (GUARDAR) {
      const { createClient } = await import('@supabase/supabase-js');
      const sb = createClient(process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false } });
      const dia = `${MES}-01`, correoGen = `e2e.metaresumen.admin2+${STAMP}@example.com`;
      const filas = async () => { const { data, error } = await sb.from('meta_analisis').select('id, valido, vigente, creado_por, costo_usd, tokens_in, tokens_out, created_at, resultado').eq('mes', dia).order('created_at'); if (error) throw new Error(error.message); return (data ?? []) as { id: string; valido: boolean; vigente: boolean; creado_por: string; costo_usd: number; tokens_in: number; tokens_out: number; resultado: { titular?: string } | null }[]; };
      const previas = await filas();
      if (previas.length) throw new Error(`${MES} ya tiene ${previas.length} análisis en HIT: elegí otro mes con --mes para no tocar datos ajenos`);
      const { data: cfg0, error: eCfg } = await sb.from('app_config').select('valor').eq('clave', 'generar_analisis_meta').single();
      if (eCfg) throw new Error(`app_config: ${eCfg.message}`);
      const original = cfg0.valor as { correos?: string[] };
      console.log(`\n  --guardar · HIT · mes ${MES} · lista original de generar_analisis_meta: ${JSON.stringify(original.correos)}`);
      try {
        const { error: eUp } = await sb.from('app_config').update({ valor: { ...original, correos: [...(original.correos ?? []), correoGen] }, actualizado_por: 'e2e-meta-resumen (temporal)' }).eq('clave', 'generar_analisis_meta');
        if (eUp) throw new Error(`app_config: ${eUp.message}`);
        // Voz simulada: Chrome sin pantalla no trae voces. Registra lo que la tarjeta le pide a speechSynthesis.
        const vozFalsa = `(() => { const log = []; window.__voz = log; const s = { speaking: false, paused: false, getVoices: () => [{ lang: 'es-MX', name: 'Voz de prueba', default: true, localService: true, voiceURI: 'prueba' }], speak: u => { log.push({ op: 'speak', lang: u.lang, texto: u.text }); }, pause: () => log.push({ op: 'pause' }), resume: () => log.push({ op: 'resume' }), cancel: () => log.push({ op: 'cancel' }), addEventListener() {}, removeEventListener() {} }; Object.defineProperty(window, 'speechSynthesis', { value: s, configurable: true }); window.SpeechSynthesisUtterance = function (t) { this.text = t; }; })();`;
        const entrarCon = async (correo: string, rol: string, ancho: number, conVoz: boolean) => {
          const u = await clerk.users.createUser({ emailAddress: [correo], password: `E2e-${STAMP}-${Math.random().toString(36).slice(2)}!Aa9`, firstName: 'E2E', lastName: `Resumen ${rol}`, skipPasswordChecks: true, publicMetadata: { accesos: [{ empresa_slug: SLUG, rol }] } });
          usuarios.push(u.id);
          const ticket = (await clerk.signInTokens.createSignInToken({ userId: u.id, expiresInSeconds: 600 })).token;
          const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-metaresumen-g-')), { executablePath: CHROME, headless: true, args: [`--user-agent=${UA}`], viewport: { width: ancho, height: 900 }, userAgent: UA, locale: 'es-GT' });
          await ctx.addInitScript({ content: 'window.__name = window.__name || (f => f);' });
          if (conVoz) await ctx.addInitScript({ content: vozFalsa });
          const page = ctx.pages()[0] ?? await ctx.newPage();
          page.setDefaultTimeout(45_000);
          const ia: string[] = [], erroresJs: string[] = [];
          page.on('request', r => { if (/\/api\/ai\//.test(r.url())) ia.push(`${r.method()} ${new URL(r.url()).pathname} ${r.postData() ?? ''}`); });
          page.on('pageerror', e => erroresJs.push(e.message));
          await page.goto(`${BASE}/sign-in`);
          await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true, null, { timeout: 30_000 });
          await page.evaluate(async (t) => { const C2 = (window as unknown as { Clerk: { client: { signIn: { create: (a: unknown) => Promise<{ createdSessionId: string }> } }; setActive: (a: unknown) => Promise<void> } }).Clerk; const si = await C2.client.signIn.create({ strategy: 'ticket', ticket: t }); await C2.setActive({ session: si.createdSessionId }); }, ticket);
          await page.waitForURL(u2 => !u2.pathname.startsWith('/sign-in'), { timeout: 20_000 }).catch(() => null);
          return { ctx, page, ia, erroresJs };
        };
        const G = await entrarCon(correoGen, 'admin', 1280, true);
        const tarjeta = () => G.page.evaluate(() => { const c = document.querySelector('[data-seccion="resumen-ejecutivo"]'); const t = (s: string) => (c?.querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ').trim(); return { estado: c?.getAttribute('data-estado') ?? '', id: c?.getAttribute('data-analisis') ?? '', titular: t('[data-titular]'), estrategias: c?.querySelectorAll('[data-estrategia]').length ?? 0, generar: c?.querySelectorAll('[data-accion="generar-analisis"]').length ?? 0, regenerar: c?.querySelectorAll('[data-accion="regenerar-analisis"]').length ?? 0, respaldo: !!c?.querySelector('[data-respaldo]'), pie: t('[data-pie]'), versiones: t('[data-versiones] summary'), recomendacion: t('[data-recomendacion]') }; });
        const esperarCambio = async (idAntes: string) => { await G.page.waitForFunction((id) => { const c = document.querySelector('[data-seccion="resumen-ejecutivo"]'); const ocupado = [...(c?.querySelectorAll('button') ?? [])].some(b => /Generando/.test(b.textContent ?? '')); return !ocupado && (((c?.getAttribute('data-analisis') ?? '') !== id) || !!c?.querySelector('[data-respaldo]') || true); }, idAntes, { timeout: 280_000, polling: 1000 }); await G.page.waitForTimeout(2500); };

        // 1 · Generar
        await G.page.goto(url);
        await G.page.waitForSelector('[data-seccion="resumen-ejecutivo"]');
        await G.page.waitForTimeout(1500);
        const t0 = await tarjeta();
        ok(t0.estado === 'sin-analisis' && t0.generar === 1 && t0.regenerar === 0 && G.ia.length === 0, `GENERAR · el correo de la lista ve «Generar análisis del mes» en un mes sin análisis, y cargar la página no llamó a la IA`);
        let intentosPantalla = 0, t1 = t0;
        while (intentosPantalla < 3 && !t1.titular) {
          intentosPantalla++;
          await G.page.click('[data-accion="generar-analisis"]');
          await G.page.waitForFunction(() => [...document.querySelectorAll('[data-seccion="resumen-ejecutivo"] button')].some(b => /Generando/.test(b.textContent ?? '')), null, { timeout: 10_000 }).catch(() => null);
          await esperarCambio('');
          t1 = await tarjeta();
          console.log(`     clic ${intentosPantalla} en Generar → estado «${t1.estado}»${t1.respaldo ? ' (la IA no pasó la validación: se vio el resumen automático con su aviso)' : ''}`);
        }
        let f = await filas();
        const v1 = f.find(x => x.vigente);
        ok(!!t1.titular && t1.estado === 'vigente' && t1.estrategias === 3 && !!v1 && t1.id === v1.id && v1.creado_por === correoGen && f.filter(x => x.vigente).length === 1 && /Generado con IA el .* con datos al .* · revisá antes de decidir/.test(t1.pie),
          `GENERAR · clic → análisis guardado y vigente en HIT (${intentosPantalla} clic${intentosPantalla === 1 ? '' : 's'}; ${f.length} fila${f.length === 1 ? '' : 's'} en meta_analisis, ${f.filter(x => !x.valido).length} intento(s) rechazado(s) guardado(s) sin ser vigentes) · titular: «${t1.titular}»`);
        const posts1 = G.ia.filter(x => x.startsWith('POST /api/ai/meta-resumen')).length;
        G.ia.length = 0;
        await G.page.reload();
        await G.page.waitForSelector('[data-titular]');
        await G.page.waitForTimeout(1500);
        const t2 = await tarjeta();
        ok(t2.titular === t1.titular && t2.id === t1.id && G.ia.length === 0 && (await filas()).length === f.length && posts1 === intentosPantalla, 'recargar muestra el MISMO análisis guardado, sin llamar a la IA y sin crear filas (una petición POST por clic, ninguna más)');
        await G.page.screenshot({ path: path.join(OUT, 'hit-generado-1280.png'), fullPage: false });

        // 2 · Ver los hechos usados
        await G.page.click('[data-accion="ver-hechos"]');
        await G.page.waitForSelector('[data-modal="hechos"] [data-tabla="hechos"] tbody tr');
        const hechos = await G.page.evaluate(() => ({ n: document.querySelectorAll('[data-tabla="hechos"] tbody tr').length, cab: (document.querySelector('[data-modal="hechos"] .modal-title')?.textContent ?? '').trim(), costo: /US\$\d/.test(document.querySelector('[data-modal="hechos"]')?.textContent ?? '') }));
        ok(hechos.n > 50 && hechos.costo, `«Ver los hechos usados» abre la lista legible: ${hechos.cab}, con modelo, tokens y costo`);
        await G.page.click('[data-modal="hechos"] .modal-foot button');

        // 3 · Usar como escenario
        const antes = await G.page.evaluate(() => document.querySelector('[data-escenario][aria-selected="true"]')?.getAttribute('data-escenario'));
        const palancasEstrategia = await G.page.evaluate(() => ([...document.querySelectorAll('[data-estrategia="1"] div')].map(x => x.textContent ?? '').find(x => x.startsWith('Palancas: ')) ?? '').replace('Palancas: ', ''));
        await G.page.click('[data-estrategia="1"] [data-accion="usar-como-escenario"]');
        await G.page.waitForFunction(() => document.querySelector('[data-escenario][aria-selected="true"]')?.getAttribute('data-escenario') === 'propio');
        const usar = await G.page.evaluate(() => ({ activo: document.querySelector('[data-escenario][aria-selected="true"]')?.getAttribute('data-escenario'), editable: !(document.querySelector('[data-control="facturar_listo"]') as HTMLInputElement | null)?.disabled, niveles: [...document.querySelectorAll('[data-palanca]')].map(p => `${p.getAttribute('data-palanca')}=${(p.querySelector('input[type="range"]') as HTMLInputElement | null)?.value ?? (p.querySelector('[data-control="cliente-n"]') as HTMLInputElement | null)?.value ?? ''}`).join(' '), guardarPlan: document.querySelectorAll('[data-accion="guardar-plan"]').length }));
        ok(antes !== 'propio' && usar.activo === 'propio' && usar.editable && usar.guardarPlan === 1, `«USAR COMO ESCENARIO» (estrategia 1: ${palancasEstrategia}) → pasa al escenario propio, editable, con sus palancas cargadas (${usar.niveles}) y listo para «Guardar como Plan del mes»`);

        // 4 · Escuchar (voz en español simulada)
        const vozLog = () => G.page.evaluate(() => (window as unknown as { __voz: { op: string; lang?: string; texto?: string }[] }).__voz.slice());
        await G.page.evaluate(() => { (window as unknown as { __voz: unknown[] }).__voz.length = 0; });
        const btn = G.page.locator('[data-accion="escuchar"]');
        const e0 = (await btn.textContent())?.trim();
        await btn.click(); const e1 = (await btn.textContent())?.trim(); const l1 = await vozLog();
        await btn.click(); const e2 = (await btn.textContent())?.trim();
        await btn.click(); const e3 = (await btn.textContent())?.trim();
        await G.page.click('[data-accion="detener-lectura"]'); const e4 = (await btn.textContent())?.trim(); const l4 = await vozLog();
        const dichos = l1.filter(x => x.op === 'speak');
        ok(e0 === 'Escuchar' && e1 === 'Pausar' && e2 === 'Seguir' && e3 === 'Pausar' && e4 === 'Escuchar' && dichos.length === 6 && dichos.every(x => x.lang === 'es-MX') && dichos[0].texto === t1.titular.replace(/\bQ\s?(\d[\d,]*(?:\.\d+)?)\s?k\b/g, '$1 mil quetzales').replace(/\bQ\s?(\d[\d,]*(?:\.\d+)?)/g, '$1 quetzales') && /^Estrategia 1:/.test(dichos[2].texto ?? '') && /^Recomendación:/.test(dichos[5].texto ?? '')
          && l4.some(x => x.op === 'pause') && l4.some(x => x.op === 'resume') && l4[l4.length - 1].op === 'cancel',
          `«ESCUCHAR» · manda a la voz es-MX 6 lecturas (titular, situación, 3 estrategias, recomendación); Pausar → Seguir → Detener funcionan (voz simulada: Chrome sin pantalla no tiene voces, el audio real no se oye acá)`);

        // 5 · Imprimir / PDF sobre el análisis guardado
        const href = await G.page.getAttribute('[data-accion="imprimir-resumen"]', 'href');
        const P = await G.ctx.newPage();
        const rp = await P.goto(`${BASE}${href}`);
        const imp = await P.evaluate(() => ({ ok: !!document.querySelector('[data-resumen-imprimible]'), logo: (document.querySelector('[data-logo]') as HTMLImageElement | null)?.naturalWidth ?? -1, titular: (document.querySelector('[data-titular]')?.textContent ?? '').trim(), n: document.querySelectorAll('[data-estrategia]').length, boton: document.querySelectorAll('[data-accion="imprimir-documento"]').length }));
        await P.emulateMedia({ media: 'print' });
        const pdf = await P.pdf({ format: 'Letter', printBackground: true });
        fs.writeFileSync(path.join(OUT, 'hit-imprimible.pdf'), pdf);
        const paginas = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
        ok(href === `/imprimir/meta-resumen/${MES}` && rp?.status() === 200 && imp.ok && imp.titular === t1.titular && imp.n === 3 && imp.boton === 1 && imp.logo !== 0, `«IMPRIMIR / PDF» · ${href} → 200 con el análisis guardado, ${imp.logo > 0 ? 'el logo' : 'la marca del deploy (HIT no tiene logo configurado)'}, las 3 estrategias y el botón de imprimir · PDF de ${paginas} página(s) carta`);
        await P.close();

        // 6 · Regenerar, con su confirmación
        await G.page.evaluate(() => window.scrollTo(0, 0));
        G.ia.length = 0;
        await G.page.click('[data-accion="regenerar-analisis"]');
        await G.page.waitForSelector('[data-modal="regenerar"]');
        const textoModal = (await G.page.textContent('[data-modal="regenerar"] .modal-body'))?.trim() ?? '';
        await G.page.click('[data-modal="regenerar"] .modal-foot .btn-ghost');
        await G.page.waitForTimeout(800);
        ok(/^Se va a reemplazar el análisis del mes con los datos de hoy/.test(textoModal) && G.ia.length === 0 && (await G.page.locator('[data-modal="regenerar"]').count()) === 0 && (await filas()).length === f.length, `REGENERAR · pide confirmación en un modal de la app («${textoModal.slice(0, 62)}…»); Cancelar no llama a la IA ni cambia nada`);
        let clicsRegen = 0, t3 = t2;
        while (clicsRegen < 3 && t3.id === t1.id) {
          clicsRegen++;
          await G.page.click('[data-accion="regenerar-analisis"]');
          await G.page.click('[data-accion="confirmar-regenerar"]');
          await G.page.waitForFunction(() => [...document.querySelectorAll('[data-seccion="resumen-ejecutivo"] button')].some(b => /Generando/.test(b.textContent ?? '')), null, { timeout: 10_000 }).catch(() => null);
          await esperarCambio(t1.id);
          t3 = await tarjeta();
          console.log(`     regenerar ${clicsRegen} → ${t3.id !== t1.id ? 'análisis nuevo' : 'la IA no pasó la validación: se conserva el análisis anterior'}`);
        }
        f = await filas();
        const viejo = f.find(x => x.id === t1.id), nuevo = f.find(x => x.vigente);
        ok(t3.id !== t1.id && !!nuevo && nuevo.id === t3.id && !!viejo && !viejo.vigente && viejo.valido && f.filter(x => x.vigente).length === 1 && G.ia.filter(x => x.includes('"reemplazar":true')).length === clicsRegen,
          `REGENERAR · confirmar → análisis nuevo vigente; el anterior queda guardado como NO vigente y hay un solo vigente (${f.length} filas, ${f.filter(x => x.valido).length} válidas) · titular nuevo: «${t3.titular}»`);

        // 7 · Versiones anteriores
        await G.page.click('[data-versiones] summary');
        const lista = await G.page.evaluate(() => [...document.querySelectorAll('[data-versiones] [data-version]')].map(v => ({ id: v.getAttribute('data-version'), texto: (v.textContent ?? '').replace(/\s+/g, ' ').trim() })));
        await G.page.click(`[data-version="${t1.id}"] button`);
        await G.page.waitForFunction(() => document.querySelector('[data-seccion="resumen-ejecutivo"]')?.getAttribute('data-estado') === 'version-anterior');
        const tv = await tarjeta();
        const hrefV = await G.page.getAttribute('[data-accion="imprimir-resumen"]', 'href');
        await G.page.screenshot({ path: path.join(OUT, 'hit-version-anterior-1280.png'), fullPage: false });
        await G.page.click('[data-accion="volver-vigente"]');
        const tvv = await tarjeta();
        ok(/Versiones anteriores de este mes \(1\)/.test(t3.versiones) && lista.length === 1 && lista[0].id === t1.id && lista[0].texto.includes(t1.titular) && tv.titular === t1.titular && tv.id === t1.id && hrefV === `/imprimir/meta-resumen/${MES}?v=${t1.id}` && tvv.estado === 'vigente' && tvv.id === t3.id,
          `VERSIONES ANTERIORES · «${t3.versiones}» lista la primera lectura con su fecha y titular; «Ver» la muestra completa marcada «versión anterior» (con su propio PDF) y «Volver al análisis vigente» regresa a la nueva`);
        ok(G.erroresJs.length === 0, `sin errores de JavaScript en toda la sesión${G.erroresJs.length ? ': ' + G.erroresJs.join(' | ') : ''}`);
        await G.ctx.close();

        // 8 · Quien no está en la lista: lee, no regenera
        const O = await entrarCon(`e2e.metaresumen.contador2+${STAMP}@example.com`, 'contador', 390, false);
        await O.page.goto(url);
        await O.page.waitForSelector('[data-titular]');
        const o = await O.page.evaluate(() => { const c = document.querySelector('[data-seccion="resumen-ejecutivo"]')!; return { titular: (c.querySelector('[data-titular]')?.textContent ?? '').trim(), n: c.querySelectorAll('[data-estrategia]').length, regenerar: c.querySelectorAll('[data-accion="regenerar-analisis"], [data-accion="generar-analisis"]').length, escuchar: c.querySelectorAll('[data-accion="escuchar"]').length, voces: 'speechSynthesis' in window ? window.speechSynthesis.getVoices().filter(v => v.lang.toLowerCase().startsWith('es')).length : 0, apiladas: (() => { const e = [...c.querySelectorAll('[data-estrategia]')].map(x => x.getBoundingClientRect()); return e.every((r, i) => i === 0 || r.top >= e[i - 1].bottom - 1); })(), desborda: document.documentElement.scrollWidth > window.innerWidth + 2 }; });
        const po = await postear(O.page, { mes: MES, meta: Number(META), reemplazar: true });
        ok(o.titular === t3.titular && o.n === 3 && o.regenerar === 0 && o.apiladas && po.status === 403 && (await filas()).length === f.length, `el contador (fuera de la lista) a 390 px LEE el análisis vigente, con las 3 estrategias apiladas, no ve «Regenerar» y su POST con «reemplazar» → ${po.status}${o.desborda ? ' · (la página desborda a 390 px)' : ''}`);
        ok((o.voces === 0) === (o.escuchar === 0), `«Escuchar» ${o.escuchar ? 'aparece' : 'NO aparece'} en este Chrome, que tiene ${o.voces} voz(es) en español: el botón solo existe si hay voz es-*`);
        await O.page.locator('[data-seccion="resumen-ejecutivo"]').scrollIntoViewIfNeeded();
        await O.page.screenshot({ path: path.join(OUT, 'hit-contador-390.png'), fullPage: false });
        await O.ctx.close();
        const { data: usos } = await sb.from('uso_auros').select('email, tipo, costo_usd, tokens_input, query_preview').eq('email', correoGen);
        const posts = intentosPantalla + clicsRegen;
        ok((usos ?? []).length === posts && (usos ?? []).every(x => x.tipo === 'analisis_manual' && Number(x.tokens_input) > 0 && /^Resumen ejecutivo de la meta · dic-2026/.test(String(x.query_preview))) && Math.abs((usos ?? []).reduce((a, x) => a + Number(x.costo_usd), 0) - f.reduce((a, x) => a + Number(x.costo_usd), 0)) < 0.001,
          `USO AUROS · cada generación quedó registrada (${(usos ?? []).length} registros «${usos?.[0]?.query_preview}», tipo analisis_manual) y su costo suma lo mismo que meta_analisis`);
        const costo = f.reduce((s, x) => s + Number(x.costo_usd), 0);
        console.log(`  costo de IA de la prueba: US$${costo.toFixed(4)} en ${f.length} llamadas (${f.reduce((s, x) => s + x.tokens_in, 0)} + ${f.reduce((s, x) => s + x.tokens_out, 0)} tokens)`);
        fs.writeFileSync(path.join(OUT, 'hit-analisis.json'), JSON.stringify(f, null, 2));
      } finally {
        // Limpieza: la lista vuelve a como estaba y se borra lo que creó la prueba.
        const { error: eR } = await sb.from('app_config').update({ valor: original, actualizado_por: 'migración 039' }).eq('clave', 'generar_analisis_meta');
        const { data: cfg1 } = await sb.from('app_config').select('valor').eq('clave', 'generar_analisis_meta').single();
        const { error: eD } = await sb.from('meta_analisis').delete().eq('mes', dia).like('creado_por', 'e2e.metaresumen.%');
        const { error: eU } = await sb.from('uso_auros').delete().like('email', 'e2e.metaresumen.%');
        const quedan = await filas().catch(() => [{ id: '?' }]);
        ok(!eR && !eD && !eU && JSON.stringify(cfg1?.valor) === JSON.stringify(original) && quedan.length === 0, `LIMPIEZA · app_config.generar_analisis_meta volvió a ${JSON.stringify((cfg1?.valor as { correos?: string[] })?.correos)}; meta_analisis de ${MES} quedó en ${quedan.length} filas; se borró el registro de Uso Auros de la prueba`);
      }
    }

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
