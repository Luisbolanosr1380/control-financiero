/**
 * AUROS — el modelo vuelve a poder usar herramientas (firma de las llamadas). Validador de solo lectura.
 *
 *  A. Estático: el chat usa el proveedor con firma y el modelo no cambió.
 *  B. Puro: la firma se pone solo en las llamadas a herramienta que no la traen; el resto del pedido no se toca.
 *  C. Con `hit`: preguntas reales por el modelo con las herramientas de Auros (lee HIT, no escribe): cada una llama a
 *     una herramienta y vuelve con respuesta. Informa además si el modelo sin el arreglo sigue fallando.
 *
 * Uso: npx tsx --conditions=react-server scripts/validate-auros-modelo.ts        (A y B)
 *      npx tsx --conditions=react-server scripts/validate-auros-modelo.ts hit    (A, B y C)
 */
import fs from 'node:fs';
import { cargarEnvHit } from './_solo-hit';

const BASE = (process.argv[2] ?? '').toLowerCase();
if (BASE && BASE !== 'hit') { console.error(`⛔ validate-auros-modelo.ts: sin argumento corre lo estático y lo puro; con «hit» pregunta al modelo leyendo HIT. Recibí «${BASE}».`); process.exit(2); }
if (BASE === 'hit') cargarEnvHit('validate-auros-modelo.ts');
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };
const fin = () => { console.log(`\n== ${pass} 🟢 / ${fail} 🔴 ==\n`); process.exit(fail ? 1 : 0); };

(async () => {
  console.log('\nA. Estático');
  const ruta = fs.readFileSync('src/app/api/ai/chat/route.ts', 'utf8'), modelo = fs.readFileSync('src/lib/ai/modelo.ts', 'utf8');
  ok(/import \{ googleConHerramientas as google, MODELO_AUROS \} from '@\/lib\/ai\/modelo'/.test(ruta) && !/from '@ai-sdk\/google'/.test(ruta), 'el chat de Auros usa el proveedor con firma (ya no importa el de @ai-sdk/google directo)');
  ok(/MODELO_AUROS = 'gemini-2\.5-flash'/.test(modelo) && /const MODELO = MODELO_AUROS;/.test(ruta), 'el modelo no cambió: gemini-2.5-flash');
  ok((ruta.match(/model: google\(MODELO\)/g) ?? []).length === 4, 'las 4 consultas del chat (normal, forzada, redacción y paso final) pasan por el mismo proveedor');

  console.log('\nB. Puro');
  const M = await import('../src/lib/ai/modelo');
  const pedido = { contents: [
    { role: 'user', parts: [{ text: '¿Cuánto me deben?' }] },
    { role: 'model', parts: [{ functionCall: { name: 'getPendientesCobro', args: { limite: 30 } } }, { functionCall: { name: 'getKPIs', args: {} }, thoughtSignature: 'firma-real' }] },
    { role: 'user', parts: [{ functionResponse: { name: 'getPendientesCobro', response: { total: 1 } } }] },
  ], tools: [{ functionDeclarations: [] }], generationConfig: { temperature: 0.3 } };
  const sale = JSON.parse(M.conFirmaEnLlamadas(JSON.stringify(pedido)));
  ok(sale.contents[1].parts[0].thoughtSignature === M.FIRMA_OMITIR_VALIDACION && sale.contents[1].parts[0].functionCall.name === 'getPendientesCobro' && sale.contents[1].parts[0].functionCall.args.limite === 30,
    'una llamada a herramienta sin firma sale con la firma; su nombre y sus argumentos no cambian');
  ok(sale.contents[1].parts[1].thoughtSignature === 'firma-real', 'una llamada que ya trae firma se respeta');
  ok(sale.contents[0].parts[0].thoughtSignature === undefined && sale.contents[2].parts[0].thoughtSignature === undefined && JSON.stringify(sale.tools) === JSON.stringify(pedido.tools) && sale.generationConfig.temperature === 0.3,
    'el texto del usuario, los resultados de herramientas y el resto del pedido no se tocan');
  const sinLlamadas = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hola' }] }] });
  ok(M.conFirmaEnLlamadas(sinLlamadas) === sinLlamadas && M.conFirmaEnLlamadas('no es json') === 'no es json' && M.conFirmaEnLlamadas('{}') === '{}', 'un pedido sin llamadas, vacío o que no es JSON pasa idéntico');

  if (BASE !== 'hit') return fin();

  console.log('\nC. Preguntas reales por el modelo (lee HIT)');
  const { generateText } = await import('ai');
  const { google: sinArreglo } = await import('@ai-sdk/google');
  const { aiTools } = await import('../src/lib/ai/tools');
  const { buildSystemPrompt, hoyGuatemala } = await import('../src/lib/ai/system-prompt');
  const preguntar = (proveedor: typeof M.googleConHerramientas, q: string) => generateText({ model: proveedor(M.MODELO_AUROS), system: buildSystemPrompt(hoyGuatemala(), ''), messages: [{ role: 'user', content: q }], tools: aiTools, maxSteps: 8, temperature: 0.3 });
  for (const q of ['¿Cuánto me deben los clientes?', '¿Cuánto debo en total?', '¿Qué tengo que pagar esta semana?']) {
    try {
      const r = await preguntar(M.googleConHerramientas, q);
      const usadas = r.steps.flatMap(s => (s.toolCalls ?? []).map(c => c.toolName));
      ok(usadas.length > 0 && r.text.trim().length > 20, `«${q}» → ${usadas.join(' → ') || '(sin herramienta)'} → respuesta de ${r.text.trim().length} caracteres`);
    } catch (e) { ok(false, `«${q}» → error: ${e instanceof Error ? e.message.slice(0, 160) : e}`); }
  }
  try { await preguntar(sinArreglo, '¿Cuánto me deben los clientes?'); console.log('     · sin el arreglo el modelo ya responde: Google dejó de exigir la firma (el arreglo sigue siendo inocuo)'); }
  catch (e) { console.log(`     · sin el arreglo sigue fallando: ${e instanceof Error ? e.message.slice(0, 110) : e}`); }
  fin();
})();
