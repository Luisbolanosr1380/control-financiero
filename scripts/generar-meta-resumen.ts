/**
 * META · RESUMEN EJECUTIVO CON IA (039) — generar el análisis desde la terminal, con el mismo código que la ruta
 * POST /api/ai/meta-resumen (paquete de hechos → IA → validación → un reintento).
 *
 * Por defecto es un ENSAYO: lee la base en solo lectura, llama a la IA, valida e imprime el resultado y su costo.
 * No escribe nada. Con --guardar guarda la fila en meta_analisis (necesita la migración 039 en esa base) y es lo
 * único que escribe.
 *
 * Uso: npx tsx scripts/generar-meta-resumen.ts golden 2026-12 350000 [hoy] [--hechos] [--json archivo] [--guardar correo]
 *      --hechos   imprime el paquete de hechos y termina (no llama a la IA)
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import Module from 'node:module';

const args = process.argv.slice(2), pos = args.filter((a, i) => !a.startsWith('--') && !['--json', '--guardar'].includes(args[i - 1] ?? ''));
const opcion = (n: string): string | null => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] ?? '' : null; };
const BASE = (pos[0] ?? 'golden').toLowerCase();
for (const line of fs.readFileSync(path.join(process.cwd(), BASE === 'hit' ? '.env.hit.vercel' : '.env.local'), 'utf8').split('\n')) {
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('='); process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}
// `server-only` no existe fuera de Next: en un script es un módulo vacío.
const vacio = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'meta-resumen-')), 'vacio.cjs'); fs.writeFileSync(vacio, 'module.exports = {};');
const resolver = (Module as unknown as { _resolveFilename: (...a: unknown[]) => string })._resolveFilename;
(Module as unknown as { _resolveFilename: (...a: unknown[]) => string })._resolveFilename = function (req: unknown, ...rest: unknown[]) { return req === 'server-only' ? vacio : resolver.call(this, req, ...rest); };

(async () => {
  const { cargarCrudoMeta } = await import('../src/lib/db/meta');
  const { armarHechos } = await import('../src/lib/meta/hechos');
  const { PROMPT_VERSION, generarConReintento } = await import('../src/lib/meta/resumen');
  const { etiquetaMes, sumarMeses, mesDe } = await import('../src/lib/meta/calendario');
  const { obtenerFechaHoyGuatemala } = await import('../src/lib/utils/fechas');
  const { calcularCostoUSD } = await import('../src/lib/db/ai-analisis');
  const hoy = pos[3] ?? obtenerFechaHoyGuatemala(), mes = pos[1] ?? sumarMeses(mesDe(hoy), 1), meta = Number(pos[2] ?? 350000);
  const crudo = await cargarCrudoMeta(hoy);
  if (!crudo) { console.error('Sin conexión a la base.'); process.exit(1); }
  const paquete = armarHechos(crudo, mes, meta);
  console.log(`\n${BASE.toUpperCase()} · resumen ejecutivo de la meta de ${etiquetaMes(mes)} = Q${meta.toLocaleString('en-US')} sin IVA · datos al ${hoy} · ${paquete.hechos.length} hechos`);
  if (args.includes('--hechos')) { for (const h of paquete.hechos) console.log(`  ${h.id.padEnd(40)} ${String(h.valor ?? 'sin datos').padEnd(16)} ${h.unidad.padEnd(16)} ${h.etiqueta} · ${h.periodo} · ${h.fuente}`); console.log('\n  No se llamó a la IA ni se escribió nada.'); return; }

  const { MODELO_META, generadorMeta } = await import('../src/lib/ai/meta-resumen');
  const t0 = Date.now();
  const { intentos, resumen } = await generarConReintento(paquete, generadorMeta);
  const tin = intentos.reduce((s, i) => s + i.tokensIn, 0), tout = intentos.reduce((s, i) => s + i.tokensOut, 0), costo = calcularCostoUSD(tin, tout);
  intentos.forEach((x, i) => { console.log(`\n  intento ${i + 1}: ${x.valido ? '🟢 pasó la validación' : `🔴 rechazado (${x.errores.length} errores)`} · ${x.tokensIn} tokens de entrada, ${x.tokensOut} de salida`); for (const e of x.errores) console.log(`     · ${e}`); });
  console.log(`\n  modelo ${MODELO_META} · ${PROMPT_VERSION} · ${intentos.length} intento(s) · ${tin} + ${tout} tokens · costo US$${costo.toFixed(4)} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const json = opcion('--json'); if (json) fs.writeFileSync(json, JSON.stringify({ paquete, intentos, resumen, costo }, null, 2));
  if (!resumen) { console.log('\n  Ningún intento pasó la validación: la pantalla mostraría el resumen automático. No se escribió nada.\n'); process.exit(1); }

  console.log(`\nTITULAR\n  ${resumen.titular}\n\nSITUACIÓN\n  ${resumen.situacion}\n\nHALLAZGOS`);
  for (const x of resumen.hallazgos) console.log(`  · ${x.texto}\n      [${x.hechos.join(', ')}]`);
  resumen.estrategias.forEach((e, i) => console.log(`\nESTRATEGIA ${i + 1} · ${e.nombre} · factibilidad ${e.factibilidad} · palancas: ${e.palancas.join(', ')}\n  Qué hacer:\n${e.que_hacer.map(q => `    - ${q}`).join('\n')}\n  Logra: ${e.logra}\n  Por qué: ${e.por_que}\n  Riesgo: ${e.riesgo}\n      [${e.hechos.join(', ')}]`));
  console.log(`\nRECOMENDACIÓN · ${resumen.recomendacion.estrategia}\n  ${resumen.recomendacion.por_que}\n\nACCIONES DE 30 DÍAS\n${resumen.acciones_30_dias.map(a => `  · ${a}`).join('\n')}\n\nADVERTENCIAS\n${resumen.advertencias.map(a => `  · ${a}`).join('\n') || '  (ninguna)'}\n\nDERIVADOS\n${resumen.derivados.map(d => `  · ${d.expresion} = ${d.valor}`).join('\n') || '  (ninguno)'}`);

  const correo = opcion('--guardar');
  if (correo === null) { console.log('\n  Ensayo: no se escribió nada (con --guardar <correo> se guarda la fila de meta_analisis).\n'); return; }
  if (!correo.includes('@')) { console.error('\n  --guardar necesita el correo de quien genera.'); process.exit(2); }
  const { guardarAnalisisMeta } = await import('../src/lib/db/meta-analisis');
  for (const intento of intentos) {
    const g = await guardarAnalisisMeta({ mes, meta, paquete, intento, modelo: MODELO_META, promptVersion: PROMPT_VERSION, costoUsd: calcularCostoUSD(intento.tokensIn, intento.tokensOut) }, correo);
    console.log(g.ok ? `\n  Guardado en meta_analisis (${intento.valido ? 'vigente' : 'intento rechazado, no vigente'}): ${g.id}` : `\n  🔴 No se guardó: ${g.error}`);
    if (!g.ok) process.exit(1);
  }
})();
