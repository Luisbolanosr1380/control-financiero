/**
 * META Y ESCENARIOS (038) — E2E en Chrome sobre un `next start`. SOLO LECTURA: abre /meta con ?meta= (simulación), mueve
 * palancas y supuestos en pantalla y NO guarda nada (ni la meta ni el plan), así que sirve también contra Golden.
 *  · admin a 1280 px: encabezado, base (A, B, C, D, proyección, brecha), ritmo diario con veredicto y gráfica, los tres
 *    escenarios armados + el propio, palancas con su tipo de dinero, supuestos; mover una palanca del escenario propio
 *    recalcula el total en vivo; editar un supuesto lo marca «editado»; el modal del plan exige responsable y fecha
 *    (se cancela); botón «Simular meta» en el Mapa de precios; el ítem del menú. Capturas a 1280 y 390 px.
 *  · contador: entra a /meta. · lectura: /meta por URL → /no-acceso y sin ítem en el menú.
 * Usuarios descartables de Clerk, que se borran al terminar.
 *
 * Con --guardar (SOLO HIT; se niega con cualquier otra base): además guarda de verdad desde la pantalla, en el mes de
 * --mes, que no puede tener meta ni plan previos: Guardar meta → recargar → sigue guardada; Guardar como Plan del mes
 * (responsable y fecha por acción) → aparece «Plan del mes» con su avance; marcar una acción como hecha; guardar otro
 * plan lo reemplaza; la tarjeta del Dashboard (si --mes es el mes en curso). Al terminar borra la meta y el plan de ese mes.
 *
 * Uso: npx tsx scripts/e2e-meta.ts --env golden --base http://localhost:3015 --out /ruta/capturas [--mes 2026-12] [--meta 350000]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { soloHit } from './_solo-hit';

const arg = (f: string, d: string) => { const i = process.argv.indexOf(f); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const BASE = arg('--base', 'http://localhost:3015').replace(/\/$/, '');
const OUT = arg('--out', path.join(os.tmpdir(), 'e2e-meta'));
const CHROME = arg('--chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const MES = arg('--mes', '2026-12'), META = arg('--meta', '350000');
const GUARDAR = process.argv.includes('--guardar');
// --guardar escribe: solo HIT, pedido explícito (scripts/_solo-hit.ts). Sin --guardar es solo lectura y sirve contra Golden.
const ENV = GUARDAR ? soloHit('e2e-meta.ts', arg('--env', ''), '--env hit --guardar') : arg('--env', 'hit');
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
  console.log(`\nE2E meta y escenarios · ${ENV.toUpperCase()} (${SLUG}) · ${BASE} · solo lectura`);
  const entrar = async (rol: string, ancho: number) => {
    const u = await clerk.users.createUser({ emailAddress: [`e2e.meta.${rol}+${STAMP}@example.com`], password: `E2e-${STAMP}-${Math.random().toString(36).slice(2)}!Aa9`, firstName: 'E2E', lastName: `Meta ${rol}`, skipPasswordChecks: true, publicMetadata: { accesos: [{ empresa_slug: SLUG, rol }] } });
    usuarios.push(u.id);
    const ticket = (await clerk.signInTokens.createSignInToken({ userId: u.id, expiresInSeconds: 600 })).token;
    const perfil = fs.mkdtempSync(path.join(os.tmpdir(), `e2e-meta-${rol}-`));
    const ctx = await chromium.launchPersistentContext(perfil, { executablePath: CHROME, headless: true, args: [`--user-agent=${UA}`], viewport: { width: ancho, height: 900 }, userAgent: UA, locale: 'es-GT' });
    await ctx.addInitScript({ content: 'window.__name = window.__name || (f => f);' });   // tsx (esbuild keepNames) envuelve las funciones con nombre de page.evaluate
    const page = ctx.pages()[0] ?? await ctx.newPage();
    page.setDefaultTimeout(45_000);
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
    return { ctx, page, erroresJs };
  };
  const num = (t: string | null | undefined) => Number(String(t ?? '').replace(/[^\d.-]/g, '').replace('−', '-')) || 0;

  try {
    // ── admin, 1280 px ──
    const A = await entrar('admin', 1280);
    const url = `${BASE}/meta?mes=${MES}&meta=${META}`;
    if (!GUARDAR) {
    await A.page.goto(url);
    await A.page.waitForSelector('[data-pagina="meta"] [data-seccion="escenarios"] [data-palanca]');
    await A.page.waitForSelector('[data-grafica="ritmo"] .recharts-bar-rectangle');
    const r = await A.page.evaluate(() => {
      const t = (s: string) => (document.querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ').trim();
      return {
        h1: t('h1'), meta: (document.querySelector('[data-campo="meta"]') as HTMLInputElement)?.value, estado: t('[data-estado-meta]'), falta038: !!document.querySelector('[data-falta-038]'),
        kpis: [...document.querySelectorAll('.kpi[data-kpi]')].map(k => `${k.getAttribute('data-kpi')}=${(k.querySelector('.kpi-value')?.textContent ?? '').trim()}`),
        base: [...document.querySelectorAll('[data-tabla="base"] tbody tr')].map(f => `${f.getAttribute('data-fila')}: ${(f.querySelector('td:last-child')?.textContent ?? '').trim()}`),
        cola: t('[data-fila="B-cola"]'), detalles: t('[data-fila="B-detalles"]'), filaC: t('[data-fila="C"]'),
        veredicto: t('[data-veredicto] strong'), llega: document.querySelector('[data-veredicto]')?.getAttribute('data-veredicto'), causa: t('[data-causa]'), alertas: [...document.querySelectorAll('[data-alerta]')].map(a => (a.textContent ?? '').trim()),
        barras: document.querySelectorAll('[data-grafica="ritmo"] .recharts-bar-rectangle').length, lineas: document.querySelectorAll('[data-grafica="ritmo"] .recharts-line-curve').length, requerido: document.querySelectorAll('[data-grafica="ritmo"] .recharts-reference-line').length,
        cobertura: [...document.querySelectorAll('[data-tabla="ritmo-lineas"] tr[data-linea]')].map(f => `${f.getAttribute('data-linea')}: ${(f.querySelector('[data-cobertura]')?.textContent ?? '').trim()}`),
        meses: [...document.querySelectorAll('[data-tabla="ritmo-meses"] tbody tr')].map(f => [...f.querySelectorAll('td')].map(c => (c.textContent ?? '').trim()).join(' | ')),
        menos: document.querySelectorAll('[data-tabla="quien-trae-menos"] tbody tr').length,
        escenarios: [...document.querySelectorAll('[data-escenario]')].map(e => `${e.getAttribute('data-escenario')}: ${(e.textContent ?? '').replace(/\s+/g, ' ').trim()}`),
        palancas: [...document.querySelectorAll('[data-palanca]')].map(p => `${p.getAttribute('data-palanca')} [${p.getAttribute('data-tipo')}] Q${p.getAttribute('data-monto')}`),
        resumen: t('[data-resumen]'), supuestos: document.querySelectorAll('[data-supuesto]').length, sinDatos: document.querySelectorAll('[data-sin-datos]').length,
        historia: document.querySelectorAll('[data-grafica="historia"] .recharts-bar-rectangle').length, estacionalidad: t('[data-bloque="estacionalidad"]'),
        menu: document.querySelectorAll('a[href="/meta"]').length, desborda: document.documentElement.scrollWidth > window.innerWidth + 2,
      };
    });
    console.log(JSON.stringify(r, null, 1));
    ok(/Meta y escenarios/.test(r.h1) && r.meta === META && /simulación/.test(r.estado), `admin: /meta rinde con la meta Q${META} de ${MES} como simulación (sin guardar)`);
    ok(r.kpis.length === 4 && r.base.some(x => x.startsWith('A:')) && r.base.some(x => x.startsWith('B:')) && r.base.some(x => x.startsWith('C:')) && r.base.some(x => x.startsWith('D:')) && r.base.some(x => x.startsWith('proyeccion:')) && r.base.some(x => x.startsWith('brecha:')), `base con A, B, C, D, proyección y brecha · ${r.kpis.join(' · ')}`);
    ok(/pruebas con precio/.test(r.cola) && /detalles/.test(r.detalles) && /fracción/.test(r.filaC), `B: ${r.cola} · ${r.detalles}`);
    ok(r.veredicto.startsWith('Con el paso actual') && !!r.llega && r.barras > 30 && r.lineas >= 2 && r.requerido === 1, `ritmo: gráfica (${r.barras} días, ${r.lineas} promedios móviles, línea del requerido) y veredicto «${r.veredicto}»`);
    ok(r.cobertura.length === 4 && r.cobertura.some(x => /poligrafo: terminadas desde/.test(x)) && r.meses.length >= 2, `cobertura por línea: ${r.cobertura.slice(0, 3).join(' · ')}`);
    ok(r.escenarios.length === 4 && r.palancas.length === 6 && r.palancas.filter(x => x.includes('[timing]')).length === 1 && r.palancas[0].startsWith('facturar_listo [timing]') && r.resumen.startsWith('Para llegar a'), `4 escenarios y 6 palancas (solo «Facturar lo ya producido» es timing): ${r.escenarios.join(' · ')}`);
    ok(r.supuestos >= 9 && r.historia >= 12 && r.menu === 1 && !r.desborda, 'panel Supuestos, gráfica de 13 meses con el año anterior, ítem en el menú y sin desborde horizontal');
    await A.page.screenshot({ path: path.join(OUT, `meta-${ENV}-1280.png`), fullPage: true });

    // modo sostenible
    await A.page.click('[data-modo="sostenible"]');
    const sost = await A.page.evaluate(() => (document.querySelector('[data-veredicto] strong')?.textContent ?? '').trim());
    ok(/todos los meses/.test(sost) && sost !== r.veredicto, `selector «Sostenible» recalcula el ritmo requerido: «${sost}»`);
    await A.page.click('[data-modo="mes"]');

    // escenario propio: mover una palanca recalcula en vivo
    await A.page.click('[data-escenario="propio"]');
    const antes = await A.page.evaluate(() => (document.querySelector('[data-total="proyectado"]')?.textContent ?? '').trim());
    await A.page.evaluate(() => { const i = document.querySelector('[data-control="facturar_listo"]') as HTMLInputElement; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(i, '1'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); });
    await A.page.waitForFunction((a) => (document.querySelector('[data-total="proyectado"]')?.textContent ?? '').trim() !== a, antes);
    const vivo = await A.page.evaluate(() => ({ total: (document.querySelector('[data-total="proyectado"]')?.textContent ?? '').trim(), timing: (document.querySelector('[data-total="timing"]')?.textContent ?? '').trim(), rec: (document.querySelector('[data-total="recurrente"]')?.textContent ?? '').trim(), proy: (document.querySelector('[data-valor="proyeccion"]')?.textContent ?? '').trim() }));
    ok(num(vivo.total) > num(antes) && num(vivo.timing) > 0 && num(vivo.rec) === 0 && Math.abs(num(vivo.total) - num(vivo.proy)) <= 1, `escenario propio: subir «Facturar lo ya producido» al 100 % mueve el total en vivo (${antes} → ${vivo.total}, timing ${vivo.timing}, recurrente ${vivo.rec}) y da la proyección de la base (${vivo.proy})`);

    // supuesto editado
    await A.page.fill('[data-supuesto="fraccion"] input', '50');
    await A.page.waitForSelector('[data-supuesto="fraccion"] [data-origen="editado"]');
    const proy2 = await A.page.evaluate(() => (document.querySelector('[data-valor="proyeccion"]')?.textContent ?? '').trim());
    ok(proy2 !== vivo.proy, `supuesto editado (fracción 50 %): queda marcado «editado» y la proyección cambia (${vivo.proy} → ${proy2})`);
    await A.page.click('[data-supuesto="fraccion"] button');

    // plan: el botón existe; sin la 038 queda deshabilitado, con la 038 abre el modal (que se cancela: no se guarda nada)
    const plan = await A.page.evaluate(() => { const b = document.querySelector('[data-accion="guardar-plan"]') as HTMLButtonElement | null; return { hay: !!b, deshabilitado: !!b?.disabled }; });
    if (r.falta038) ok(plan.hay && plan.deshabilitado, 'sin la migración 038: aviso en pantalla, se puede simular y «Guardar como Plan del mes» queda deshabilitado');
    else {
      await A.page.click('[data-accion="guardar-plan"]');
      await A.page.waitForSelector('[data-modal="plan"] [data-accion-borrador]');
      const m = await A.page.evaluate(() => ({ acciones: document.querySelectorAll('[data-accion-borrador]').length, responsables: document.querySelectorAll('[data-modal="plan"] [data-campo="responsable"]').length, fechas: document.querySelectorAll('[data-modal="plan"] [data-campo="fecha"]').length }));
      ok(m.acciones >= 1 && m.responsables === m.acciones && m.fechas === m.acciones, `modal «Guardar como Plan del mes»: ${m.acciones} acciones, cada una con responsable y fecha (se cancela sin guardar)`);
      await A.page.click('[data-modal="plan"] .btn-ghost');
    }
    ok(A.erroresJs.length === 0, `sin errores de JavaScript en la página${A.erroresJs.length ? ': ' + A.erroresJs.join(' | ').slice(0, 200) : ''}`);

    }
    // ── guardar de verdad (solo HIT) ──
    if (GUARDAR) {
      const { supabase } = await import('../src/lib/supabase/client');
      const sb = supabase()!;
      const dia = `${MES}-01`; let otroMes: string | null = null;
      const previa = await sb.from('meta_mensual').select('mes').eq('mes', dia), planPrevio = await sb.from('meta_plan').select('id').eq('mes', dia);
      if (previa.error || planPrevio.error) throw new Error(`HIT sin la 038: ${previa.error?.message ?? planPrevio.error?.message}`);
      if ((previa.data ?? []).length || (planPrevio.data ?? []).length) throw new Error(`${MES} ya tiene meta o plan en HIT: elegí otro mes con --mes (no se pisa nada que no haya creado esta prueba).`);
      try {
        await A.page.goto(`${BASE}/meta?mes=${MES}`);
        await A.page.waitForSelector('[data-pagina="meta"] [data-seccion="escenarios"] [data-palanca]');
        ok(await A.page.evaluate(() => !document.querySelector('[data-falta-038]')), 'HIT tiene la 038: no aparece el aviso de migración faltante');
        await A.page.fill('[data-campo="meta"]', META);
        await A.page.click('[data-accion="guardar-meta"]');
        await A.page.waitForFunction(() => /Guardada/.test(document.querySelector('[data-estado-meta]')?.textContent ?? ''), null, { timeout: 30_000 });
        const fila = await sb.from('meta_mensual').select('mes, monto_sin_iva, creado_por').eq('mes', dia);
        await A.page.reload();
        await A.page.waitForSelector('[data-pagina="meta"] [data-seccion="escenarios"] [data-palanca]');
        const tras = await A.page.evaluate(() => ({ meta: (document.querySelector('[data-campo="meta"]') as HTMLInputElement).value, estado: (document.querySelector('[data-estado-meta]')?.textContent ?? '').trim() }));
        ok((fila.data ?? []).length === 1 && Number(fila.data![0].monto_sin_iva) === Number(META) && /e2e\.meta\.admin/.test(String(fila.data![0].creado_por)) && tras.meta === META && /^Guardada por e2e\.meta\.admin/.test(tras.estado), `GUARDAR META desde la pantalla: una fila en meta_mensual (${MES}, Q${META}, creado_por el usuario) y al recargar sigue ahí: «${tras.estado}»`);

        // plan: escenario propio con una palanca que no depende de los datos de la base (cliente nuevo con tamaño editado en Supuestos)
        await A.page.fill('[data-supuesto="cliente-mediano"] input', '6300');
        await A.page.click('[data-escenario="propio"]');
        await A.page.fill('[data-control="cliente-n"]', '2');
        await A.page.waitForFunction(() => Number(document.querySelector('[data-palanca="cliente_nuevo"]')?.getAttribute('data-monto')) > 0);
        const esperadas = await A.page.evaluate(() => [...document.querySelectorAll('[data-palanca]')].filter(p => Number(p.getAttribute('data-monto')) > 0).map(p => `${p.getAttribute('data-palanca')}=${p.getAttribute('data-monto')}`));
        await A.page.click('[data-accion="guardar-plan"]');
        await A.page.waitForSelector('[data-modal="plan"] [data-accion-borrador]');
        await A.page.click('[data-accion="confirmar-plan"]');
        await A.page.waitForTimeout(800);
        const sinResp = await sb.from('meta_plan').select('id').eq('mes', dia);
        ok((sinResp.data ?? []).length === 0 && await A.page.evaluate(() => !!document.querySelector('[data-modal="plan"]')), 'plan sin responsable: no se guarda y el modal sigue abierto');
        const n = await A.page.locator('[data-modal="plan"] [data-campo="responsable"]').count();
        for (let i = 0; i < n; i++) { await A.page.locator('[data-modal="plan"] [data-campo="responsable"]').nth(i).fill(`Responsable ${i + 1}`); await A.page.locator('[data-modal="plan"] [data-campo="fecha"]').nth(i).fill(`${MES}-28`); }
        await A.page.fill('[data-campo="plan-nombre"]', 'Plan E2E');
        await A.page.click('[data-accion="confirmar-plan"]');
        await A.page.waitForSelector('[data-seccion="plan"] [data-accion-plan]', { timeout: 30_000 });
        const plan1 = await sb.from('meta_plan').select('id, nombre, escenario, meta_sin_iva, creado_por, meta_plan_accion(palanca, tipo, responsable, fecha_limite, monto_objetivo, clientes, hecha)').eq('mes', dia);
        const acc = ((plan1.data?.[0]?.meta_plan_accion ?? []) as { palanca: string; tipo: string; responsable: string; fecha_limite: string; monto_objetivo: number; clientes: string[]; hecha: boolean }[]);
        const vista = await A.page.evaluate(() => ({ titulo: (document.querySelector('[data-seccion="plan"] .card-title')?.textContent ?? '').trim(), filas: [...document.querySelectorAll('[data-seccion="plan"] [data-accion-plan]')].map(f => `${f.getAttribute('data-accion-plan')}: avance ${f.querySelector('[data-avance]')?.getAttribute('data-avance')}`) }));
        ok((plan1.data ?? []).length === 1 && plan1.data![0].nombre === 'Plan E2E' && plan1.data![0].escenario === 'propio' && Number(plan1.data![0].meta_sin_iva) === Number(META) && /e2e\.meta\.admin/.test(String(plan1.data![0].creado_por)) && acc.length === esperadas.length && acc.length >= 1 && acc.every(a => /^Responsable \d$/.test(a.responsable) && a.fecha_limite === `${MES}-28`) && esperadas.every(p => acc.some(a => a.palanca === p.split('=')[0] && Math.round(Number(a.monto_objetivo)) === Number(p.split('=')[1]))),
          `GUARDAR PLAN desde la pantalla: meta_plan «Plan E2E» (escenario propio, Q${META}) con ${acc.length} acción(es) (${acc.map(a => `${a.palanca} · ${a.tipo} · Q${Math.round(Number(a.monto_objetivo))} · ${a.responsable} · ${a.fecha_limite} · ${a.clientes.length} clientes`).join('; ')})`);
        ok(/Plan E2E/.test(vista.titulo) && vista.filas.length === acc.length && vista.filas.every(f => /avance (\d+|sin-lista)$/.test(f)), `la página muestra «${vista.titulo}» con el avance de cada acción: ${vista.filas.join(' · ')}`);

        // marcar una acción como hecha
        await A.page.locator('[data-seccion="plan"] [data-accion-plan] input[type="checkbox"]').first().click();   // controlado: se tilda cuando el servidor confirma y la página refresca
        await A.page.waitForFunction(() => (document.querySelector('[data-seccion="plan"] [data-accion-plan] input[type="checkbox"]') as HTMLInputElement | null)?.checked === true, null, { timeout: 30_000 });
        const hecha = await sb.from('meta_plan_accion').select('hecha').eq('plan_id', plan1.data![0].id).eq('hecha', true);
        ok((hecha.data ?? []).length === 1, 'marcar una acción como hecha queda guardado en meta_plan_accion');

        // guardar otro plan en el mismo mes lo reemplaza
        await A.page.fill('[data-supuesto="cliente-mediano"] input', '6300');
        await A.page.click('[data-escenario="propio"]');
        await A.page.fill('[data-control="cliente-n"]', '4');
        await A.page.waitForFunction(() => Number(document.querySelector('[data-palanca="cliente_nuevo"]')?.getAttribute('data-monto')) > 0);
        await A.page.click('[data-accion="guardar-plan"]');
        await A.page.waitForSelector('[data-modal="plan"] [data-accion-borrador]');
        const aviso = await A.page.evaluate(() => /guardar lo reemplaza/.test(document.querySelector('[data-modal="plan"]')?.textContent ?? ''));
        const n2 = await A.page.locator('[data-modal="plan"] [data-campo="responsable"]').count();
        for (let i = 0; i < n2; i++) { await A.page.locator('[data-modal="plan"] [data-campo="responsable"]').nth(i).fill('Otra persona'); await A.page.locator('[data-modal="plan"] [data-campo="fecha"]').nth(i).fill(`${MES}-27`); }
        await A.page.fill('[data-campo="plan-nombre"]', 'Plan E2E 2');
        await A.page.click('[data-accion="confirmar-plan"]');
        await A.page.waitForFunction(() => /Plan E2E 2/.test(document.querySelector('[data-seccion="plan"] .card-title')?.textContent ?? '') && !document.querySelector('[data-modal="plan"]'), null, { timeout: 30_000 });
        const plan2 = await sb.from('meta_plan').select('id, nombre, meta_plan_accion(palanca, responsable, hecha, monto_objetivo)').eq('mes', dia);
        const acc2 = (plan2.data?.[0]?.meta_plan_accion ?? []) as { responsable: string; hecha: boolean; monto_objetivo: number }[];
        ok(aviso && (plan2.data ?? []).length === 1 && plan2.data![0].id === plan1.data![0].id && plan2.data![0].nombre === 'Plan E2E 2' && acc2.length === n2 && acc2.every(a => a.responsable === 'Otra persona' && !a.hecha) && Number(acc2[0].monto_objetivo) > Number(acc[0].monto_objetivo),
          `guardar otro plan en el mismo mes avisa y REEMPLAZA: sigue habiendo un solo plan («Plan E2E 2»), con sus acciones nuevas (Q${Math.round(Number(acc2[0]?.monto_objetivo))}) y sin las anteriores`);

        // tarjeta del Dashboard: necesita meta guardada en el mes en curso
        const mesHoy = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 7);
        if (MES !== mesHoy) {
          const hay = await sb.from('meta_mensual').select('mes').eq('mes', `${mesHoy}-01`);
          if ((hay.data ?? []).length) console.log(`  · ${mesHoy} ya tiene meta en HIT: la tarjeta se prueba con esa, sin tocarla`);
          else {
            otroMes = mesHoy;
            await A.page.goto(`${BASE}/meta?mes=${mesHoy}`);
            await A.page.waitForSelector('[data-pagina="meta"] [data-campo="meta"]');
            await A.page.fill('[data-campo="meta"]', META);
            await A.page.click('[data-accion="guardar-meta"]');
            await A.page.waitForFunction(() => /Guardada/.test(document.querySelector('[data-estado-meta]')?.textContent ?? ''), null, { timeout: 30_000 });
          }
        }
        await A.page.goto(`${BASE}/dashboard`);
        await A.page.waitForSelector('[data-tarjeta="meta-del-mes"]', { timeout: 30_000 });
        const tarjeta = await A.page.evaluate(() => (document.querySelector('[data-tarjeta="meta-del-mes"]')?.textContent ?? '').replace(/\s+/g, ' ').trim());
        ok(/^Meta del mes: \d+ % · (faltan Q|meta cubierta)/.test(tarjeta), `Dashboard: tarjeta «${tarjeta}»`);
        await A.page.click('[data-tarjeta="meta-del-mes"]');
        await A.page.waitForURL(u => u.pathname === '/meta');
        ok(true, 'la tarjeta del Dashboard lleva a /meta');
        await A.page.screenshot({ path: path.join(OUT, `meta-${ENV}-plan-guardado.png`), fullPage: true });
      } finally {
        const p = await sb.from('meta_plan').delete().eq('mes', dia).select('id'), m = await sb.from('meta_mensual').delete().in('mes', otroMes ? [dia, `${otroMes}-01`] : [dia]).select('mes');
        console.log(`  (limpieza en HIT: ${(p.data ?? []).length} plan y ${(m.data ?? []).length} meta(s) creados por esta prueba (${MES}${otroMes ? ` y ${otroMes}` : ''}) borrados${p.error || m.error ? ` · ERROR ${p.error?.message ?? m.error?.message}` : ''})`);
      }
    }

    if (!GUARDAR) {
    // 390 px
    await A.page.setViewportSize({ width: 390, height: 844 });
    await A.page.goto(url);
    await A.page.waitForSelector('[data-pagina="meta"] [data-seccion="escenarios"] [data-palanca]');
    await A.page.waitForSelector('[data-grafica="ritmo"] .recharts-bar-rectangle');
    const movil = await A.page.evaluate(() => ({ desborda: document.documentElement.scrollWidth > window.innerWidth + 2, ancho: document.documentElement.scrollWidth, palancas: document.querySelectorAll('[data-palanca]').length, veredicto: !!document.querySelector('[data-veredicto] strong') }));
    ok(!movil.desborda && movil.palancas === 6 && movil.veredicto, `390 px: rinde completa sin desborde horizontal (ancho del documento ${movil.ancho})`);
    await A.page.screenshot({ path: path.join(OUT, `meta-${ENV}-390.png`), fullPage: true });

    // Mapa de precios → Simular meta
    await A.page.setViewportSize({ width: 1280, height: 900 });
    await A.page.goto(`${BASE}/admin/precios`);
    await A.page.waitForSelector('[data-accion="simular-meta"]');
    await A.page.click('[data-accion="simular-meta"]');
    await A.page.waitForURL(u => u.pathname === '/meta');
    ok(true, 'Mapa de precios: el botón «Simular meta» lleva a /meta');
    }
    await A.ctx.close();

    // ── contador ──
    const C = await entrar('contador', 1280);
    await C.page.goto(url);
    await C.page.waitForSelector('[data-pagina="meta"] [data-seccion="escenarios"] [data-palanca]');
    const c = await C.page.evaluate(() => ({ menu: document.querySelectorAll('a[href="/meta"]').length, mapa: document.querySelectorAll('[data-accion="mapa-precios"]').length, guardar: document.querySelectorAll('[data-accion="guardar-meta"]').length }));
    ok(c.menu === 1 && c.mapa === 0 && c.guardar === 1, 'contador: entra a /meta, tiene el ítem en el menú y «Guardar meta»; no ve el enlace al Mapa de precios (solo admin)');
    await C.ctx.close();

    // ── lectura ──
    const L = await entrar('lectura', 1280);
    await L.page.goto(url);
    await L.page.waitForURL(u => u.pathname.startsWith('/no-acceso'), { timeout: 20_000 }).catch(() => null);
    ok(new URL(L.page.url()).pathname.startsWith('/no-acceso'), 'lectura: /meta por URL directa → /no-acceso');
    await L.page.goto(`${BASE}/dashboard`);
    await L.page.waitForSelector('a[href="/dashboard"]', { timeout: 20_000 }).catch(() => null);
    ok(await L.page.evaluate(() => document.querySelectorAll('a[href="/meta"]').length === 0 && document.querySelectorAll('[data-tarjeta="meta-del-mes"]').length === 0), 'lectura: sin ítem en el menú ni tarjeta en el Dashboard');
    await L.ctx.close();
  } finally {
    for (const id of usuarios) await clerk.users.deleteUser(id).catch(() => null);
    console.log(`  (usuarios descartables borrados: ${usuarios.length})`);
  }
  console.log(`  capturas en ${OUT}`);
  console.log(`\n${pass} 🟢 / ${fail} 🔴`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
