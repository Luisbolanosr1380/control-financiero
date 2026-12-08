/**
 * INTERMEDIARIOS (040) · «Quién paga» — E2E en Chrome sobre un `next start` con la base de HIT. ESCRIBE: solo en HIT.
 *
 * Es la prueba que faltó el 8-dic-2026: la asignación de quién paga se guardaba pero no se aplicaba (la lectura de
 * facturacion_pagador / pagador_alias fallaba en silencio). Acá se asigna DESDE LA PANTALLA y se comprueba que el
 * expediente cambia de verdad: en la celda, en la base y en el grupo del cliente que paga.
 *
 *   1. detalle del intermediario: banner, 2 «Falta asignar», uno con sugerencia por nombre;
 *   2. «Sugerido: …» → el expediente pasa al NIT del que paga con su tarifa (celda + base + grupo del cliente);
 *   3. «Elegir quién paga…» → buscador → confirmar → ídem, a mano;
 *   4. tras recargar la página la asignación sigue ahí, y un expediente nuevo del mismo proveedor entra «recordado»;
 *   5. «Quitar la asignación» → vuelve a «Falta asignar» (también el que entró por el alias).
 * Siembra con el prefijo INTE- por la capa de datos de la app y limpia todo al terminar (también el usuario de Clerk).
 *
 * Uso: npx tsx scripts/e2e-intermediarios.ts --base http://localhost:3022 [--out /ruta/capturas] [--solo-limpiar]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import Module from 'node:module';
import type { ExpedienteAgenda } from '../src/lib/facturacion-agenda/tipos';

const arg = (f: string, d: string) => { const i = process.argv.indexOf(f); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const BASE = arg('--base', 'http://localhost:3022').replace(/\/$/, '');
const OUT = arg('--out', '');
const CHROME = arg('--chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
// Siempre HIT: este E2E escribe. Los valores de .env.hit.vercel pisan lo que haya en el ambiente.
for (const line of fs.readFileSync(path.join(process.cwd(), '.env.hit.vercel'), 'utf8').split('\n')) {
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('='); process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}
const vacio = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-interm-')), 'vacio.cjs'); fs.writeFileSync(vacio, 'module.exports = {};');
const resolver = (Module as unknown as { _resolveFilename: (...a: unknown[]) => string })._resolveFilename;
(Module as unknown as { _resolveFilename: (...a: unknown[]) => string })._resolveFilename = function (this: unknown, req: unknown, ...rest: unknown[]) { return req === 'server-only' ? vacio : resolver.call(this, req, ...rest); };

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const SLUG = (process.env.EMPRESA_SLUG || 'golden').toLowerCase();
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EMP = 'inte-emp-a', NIT = '99990402K', APP = 'sbwinte0000000001', CLIENTE = 'INTE RINNAI GUATEMALA', ACTOR = 'e2e@inte.example';

const exp = (id: string, nombre: string): ExpedienteAgenda => ({
  id, nombre, empresa: { id: EMP, nombre: 'INTE INTERMEDIARIO A' }, tipoPrueba: 'SOCIO EMPRESARIAL', procesoSolicitado: 'SOCIO EMPRESARIAL', deptoVisita: 'GUATEMALA', statusProceso: 'TERMINADO',
  terminado: true, cancelado: false, eliminado: false, fechaIngreso: '2026-11-10', fechaEntrega: '2026-11-20', cobro: { statusCobro: 'PENDIENTE' }, actualizadoEn: '2026-11-20T15:00:00.000Z',
} as ExpedienteAgenda);

(async () => {
  const { chromium } = await import('playwright-core');
  const { createClerkClient } = await import(path.resolve(process.cwd(), 'node_modules/@clerk/backend/dist/index.mjs'));
  const { supabase } = await import('../src/lib/supabase/client');
  const F = await import('../src/lib/db/facturacion-agenda');
  const A = await import('../src/lib/db/intermediarios-acciones');
  const { intermediariosDisponible } = await import('../src/lib/db/intermediarios');
  const sb = supabase()!;
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY! });
  const STAMP = Date.now().toString(36);
  let userId: string | null = null;
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const limpiar = async () => {
    const ids = ((await sb.from('facturacion_expediente').select('id').like('id_externo', 'INTE-%')).data ?? []).map(r => (r as { id: string }).id);
    if (ids.length) await sb.from('facturacion_componente').delete().in('expediente_id', ids);
    await sb.from('facturacion_pagador').delete().like('id_externo', 'INTE-%');
    await sb.from('pagador_alias').delete().eq('empresa_id_externo', EMP);
    await sb.from('facturacion_expediente').delete().like('id_externo', 'INTE-%');
    await sb.from('cliente_externo').delete().eq('empresa_id_externo', EMP);
    await sb.from('intermediarios').delete().like('nombre', 'INTE %');
    await sb.from('tarifario').delete().eq('nit', NIT);
    await sb.from('clientes').delete().eq('airtable_id', APP);
  };
  const enBase = async (id: string) => ((await sb.from('facturacion_expediente').select('estado_tarifa, nit_resuelto, monto_calculado, detalle_tarifa').eq('id_externo', id).maybeSingle()).data ?? {}) as { estado_tarifa?: string; nit_resuelto?: string | null; monto_calculado?: number | string | null; detalle_tarifa?: string | null };
  const resuelto = (x: Awaited<ReturnType<typeof enBase>>) => x.estado_tarifa === 'resuelta' && x.nit_resuelto === NIT && Number(x.monto_calculado) === 600;
  const faltaAsignar = (x: Awaited<ReturnType<typeof enBase>>) => x.estado_tarifa === 'cliente_sin_mapear' && !x.nit_resuelto && /falta asignar quién paga/.test(x.detalle_tarifa ?? '');

  console.log(`\nE2E intermediarios («Quién paga») · HIT (${SLUG}) · ${BASE}`);
  await limpiar();
  if (process.argv.includes('--solo-limpiar')) { console.log('  datos INTE- borrados'); process.exit(0); }
  if (!(await intermediariosDisponible())) { ok(false, 'la 040 no está aplicada en HIT'); process.exit(1); }
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-interm-perfil-')), { executablePath: CHROME, headless: true, args: [`--user-agent=${UA}`], viewport: { width: 1440, height: 900 }, userAgent: UA, locale: 'es-GT' });
  try {
    // Semilla por la capa de datos de la app (lo mismo que hacen el sync y «Es intermediario»).
    const { error: eC } = await sb.from('clientes').insert({ airtable_id: APP, nombre_empresa: CLIENTE, razon_social: `${CLIENTE}, SOCIEDAD ANONIMA`, nit: NIT, activo: true });
    const { error: eT } = await sb.from('tarifario').insert({ nit: NIT, razon_social: 'INTE', tipo_prueba: 'SOCIOECONOMICO EMPRESARIAL', categoria: 'UNICA', territorio: 'METROPOLITANA', monto: 600, anio: '2026', aprobado_por: 'e2e', aprobado_en: new Date().toISOString() });
    await F.procesarExpedientes([exp('INTE-1', CLIENTE), exp('INTE-2', 'INTE OTRO PROVEEDOR')], await F.cargarContexto());
    const m = await A.marcarIntermediario({ empresas: [{ empresaIdExterno: EMP, empresaNombreExterno: 'INTE INTERMEDIARIO A' }], nombre: 'INTE Intermediario', pagadorPorExpediente: true }, ACTOR);
    ok(!eC && !eT && m.ok && faltaAsignar(await enBase('INTE-1')) && faltaAsignar(await enBase('INTE-2')), `semilla: cliente ${NIT} con tarifa Q600 y un intermediario con 2 expedientes en «falta asignar quién paga»${eC ? ' · ' + eC.message : ''}${eT ? ' · ' + eT.message : ''}${m.ok ? '' : ' · ' + m.error}`);

    const u = await clerk.users.createUser({ emailAddress: [`e2e.intermediarios+${STAMP}@example.com`], password: `E2e-${STAMP}-${Math.random().toString(36).slice(2)}!Aa9`, firstName: 'E2E', lastName: 'Intermediarios', skipPasswordChecks: true, publicMetadata: { accesos: [{ empresa_slug: SLUG, rol: 'contador' }] } });
    userId = u.id;
    const ticket = (await clerk.signInTokens.createSignInToken({ userId: u.id, expiresInSeconds: 600 })).token;
    const page = ctx.pages()[0] ?? await ctx.newPage();
    page.setDefaultTimeout(45_000);
    await ctx.addInitScript({ content: 'window.__name = window.__name || (f => f);' });
    const erroresJs: string[] = [];
    page.on('pageerror', e => erroresJs.push(e.message));
    page.on('dialog', d => { erroresJs.push(`diálogo del navegador: ${d.message()}`); void d.dismiss(); });
    await page.goto(`${BASE}/sign-in`);
    await page.waitForFunction(() => (window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded === true, null, { timeout: 30_000 });
    await page.evaluate(async (t) => {
      const C = (window as unknown as { Clerk: { client: { signIn: { create: (a: unknown) => Promise<{ createdSessionId: string }> } }; setActive: (a: unknown) => Promise<void> } }).Clerk;
      const si = await C.client.signIn.create({ strategy: 'ticket', ticket: t });
      await C.setActive({ session: si.createdSessionId });
    }, ticket);
    await page.waitForURL(u2 => !u2.pathname.startsWith('/sign-in'), { timeout: 20_000 }).catch(() => null);
    const foto = async (n: string) => { if (OUT) await page.screenshot({ path: path.join(OUT, `${n}.png`), fullPage: true }); };
    const fila = (id: string) => page.locator(`tr[data-expediente="${id}"]`).first();
    const URL_INT = `${BASE}/por-facturar/${encodeURIComponent('e-' + EMP)}`, URL_CLI = `${BASE}/por-facturar/${encodeURIComponent('n-' + NIT)}`;

    // 1) Detalle del intermediario
    await page.goto(URL_INT);
    await page.waitForSelector('[data-intermediario-banner]');
    ok(await fila('INTE-1').locator('[data-quien-paga=""]').count() === 1 && await fila('INTE-2').locator('[data-quien-paga=""]').count() === 1 && await fila('INTE-1').locator('[data-accion="aceptar-sugerencia"]').getAttribute('data-sugerido') === NIT && await fila('INTE-2').locator('[data-accion="aceptar-sugerencia"]').count() === 0,
      'detalle del intermediario: los 2 expedientes en «Falta asignar»; INTE-1 trae la sugerencia por nombre, INTE-2 no');
    await foto('1-falta-asignar');

    // 2) Aceptar la sugerencia → se APLICA
    await fila('INTE-1').locator('[data-accion="aceptar-sugerencia"]').click();
    const aplico1 = await fila('INTE-1').locator(`[data-quien-paga="${NIT}"]`).waitFor({ timeout: 45_000 }).then(() => true).catch(() => false);
    ok(aplico1, 'clic en «Sugerido: …»: la celda de INTE-1 pasa a mostrar al cliente que paga, sin recargar');
    ok(resuelto(await enBase('INTE-1')), `en la base: INTE-1 quedó resuelto al NIT del que paga con su tarifa (Q600) — ${JSON.stringify(await enBase('INTE-1'))}`);
    await page.goto(URL_CLI);
    const enGrupo1 = await page.waitForSelector('tr[data-expediente="INTE-1"]', { timeout: 30_000 }).then(() => true).catch(() => false);
    ok(enGrupo1 && /Q\s?600\b/.test(enGrupo1 ? await fila('INTE-1').innerText() : '') && /vía INTE Intermediario/.test(await page.locator('body').innerText()), 'en el grupo del cliente que paga: INTE-1 aparece con Q600 y el chip «vía INTE Intermediario»');
    await foto('2-grupo-del-que-paga');

    // 3) Elegir a mano en el buscador
    await page.goto(URL_INT);
    await page.waitForSelector('[data-intermediario-banner]');
    ok(await fila('INTE-1').locator(`[data-quien-paga="${NIT}"]`).count() === 1, 'al volver a abrir el intermediario, INTE-1 sigue con quién paga (la asignación se LEE de la base)');
    await fila('INTE-2').locator('[data-accion="elegir-pagador"]').click();
    await page.waitForSelector('[data-dialogo="quien-paga"]');
    await page.getByLabel('Buscar cliente que paga').fill(CLIENTE);
    await page.waitForFunction(() => !(document.querySelector('[data-accion="confirmar-pagador"]') as HTMLButtonElement | null)?.disabled, null, { timeout: 15_000 });
    await foto('3-dialogo');
    await page.locator('[data-accion="confirmar-pagador"]').click();
    const aplico2 = await fila('INTE-2').locator(`[data-quien-paga="${NIT}"]`).waitFor({ timeout: 45_000 }).then(() => true).catch(() => false);
    ok(aplico2 && resuelto(await enBase('INTE-2')), `«Elegir quién paga…» → buscador → confirmar: INTE-2 pasa al cliente elegido, en la celda y en la base — ${JSON.stringify(await enBase('INTE-2'))}`);
    const { data: fp } = await sb.from('facturacion_pagador').select('id_externo, asignado_por').like('id_externo', 'INTE-%');
    ok((fp ?? []).length === 2 && (fp ?? []).every(r => /e2e\.intermediarios\+/.test((r as { asignado_por: string }).asignado_por ?? '')), 'las 2 asignaciones quedaron guardadas con el usuario que las hizo');

    // 4) Un expediente nuevo del mismo proveedor entra por el alias
    await F.procesarExpedientes([exp('INTE-3', 'inte otro  proveedor')], await F.cargarContexto());
    ok(resuelto(await enBase('INTE-3')), 'un expediente nuevo del mismo proveedor (sync) entra resuelto por el alias');
    await page.goto(URL_INT);
    await page.waitForSelector('[data-intermediario-banner]');
    ok(await fila('INTE-3').locator(`[data-quien-paga="${NIT}"][data-por="alias"]`).count() === 1 && /recordado/.test(await fila('INTE-3').innerText()) && /Todos los expedientes tienen quién paga/.test(await page.locator('[data-intermediario-banner]').innerText()),
      'en pantalla: INTE-3 sale con quién paga «recordado» y el banner dice que no falta ninguno');
    await foto('4-todos-asignados');

    // 5) Quitar la asignación
    await fila('INTE-2').locator('[data-accion="cambiar-pagador"]').click();
    await page.waitForSelector('[data-dialogo="quien-paga"]');
    await page.locator('[data-accion="quitar-pagador"]').click();
    const quito = await fila('INTE-2').locator('[data-quien-paga=""]').waitFor({ timeout: 45_000 }).then(() => true).catch(() => false);
    ok(quito && faltaAsignar(await enBase('INTE-2')) && faltaAsignar(await enBase('INTE-3')) && resuelto(await enBase('INTE-1')), '«Quitar la asignación»: INTE-2 y el que entró por su alias (INTE-3) vuelven a «falta asignar»; INTE-1 no se toca');
    await foto('5-quitada');
    ok(erroresJs.length === 0, `sin errores JS ni diálogos del navegador${erroresJs.length ? ': ' + erroresJs.join(' | ') : ''}`);
  } catch (e) { ok(false, `error: ${e instanceof Error ? e.message : String(e)}`); }
  finally {
    await ctx.close().catch(() => null);
    if (userId) await clerk.users.deleteUser(userId).catch((e: Error) => console.log(`     ✗ clerk: ${e.message}`));
    await limpiar();
    const quedan = ((await sb.from('facturacion_expediente').select('id').like('id_externo', 'INTE-%')).data ?? []).length + ((await sb.from('intermediarios').select('id').like('nombre', 'INTE %')).data ?? []).length + ((await sb.from('clientes').select('id').eq('airtable_id', APP)).data ?? []).length + ((await sb.from('facturacion_pagador').select('id_externo').like('id_externo', 'INTE-%')).data ?? []).length;
    ok(quedan === 0, 'HIT quedó sin datos de prueba (INTE-) y el usuario de Clerk se borró');
    console.log(`\n== ${pass} 🟢 / ${fail} 🔴 ==\n`);
    process.exit(fail ? 1 : 0);
  }
})();
