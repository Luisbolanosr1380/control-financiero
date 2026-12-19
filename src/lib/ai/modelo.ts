/**
 * AUROS — el modelo con herramientas.
 *
 * Gemini devuelve cada llamada a herramienta con una firma (`thoughtSignature`) y exige recibirla de vuelta en el paso
 * siguiente. La versión del SDK que usa la app (@ai-sdk/google 1.x, la última de esa línea) no la conserva, y la API
 * (visto el 19-dic-2026) rechaza el segundo paso con «Function call is missing a thought_signature in functionCall
 * parts»: cualquier pregunta que necesita una herramienta termina en error.
 *
 * Mientras la app no suba de versión mayor del SDK (que sí conserva la firma), a las llamadas a herramienta que
 * viajan sin firma se les pone el valor que Google documenta para omitir esa validación. No cambia qué herramienta se
 * llama ni con qué argumentos; solo permite que la conversación siga.
 * https://aistudio.google.com/docs/thought-signatures (el enlace que da el propio error)
 */
import { createGoogleGenerativeAI } from '@ai-sdk/google';

export const MODELO_AUROS = 'gemini-2.5-flash';
export const FIRMA_OMITIR_VALIDACION = 'skip_thought_signature_validator';

/** Pone la firma en las partes `functionCall` que no la traen. Devuelve el mismo texto si no hay nada que cambiar o no es JSON. */
export function conFirmaEnLlamadas(cuerpo: string): string {
  let json: { contents?: Array<{ parts?: Array<Record<string, unknown>> }> };
  try { json = JSON.parse(cuerpo); } catch { return cuerpo; }
  let cambios = 0;
  for (const c of json?.contents ?? []) {
    for (const p of c?.parts ?? []) {
      if (p && typeof p === 'object' && p.functionCall && !p.thoughtSignature) { p.thoughtSignature = FIRMA_OMITIR_VALIDACION; cambios++; }
    }
  }
  return cambios ? JSON.stringify(json) : cuerpo;
}

const fetchConFirma: typeof fetch = (url, init) =>
  fetch(url, init && typeof init.body === 'string' ? { ...init, body: conFirmaEnLlamadas(init.body) } : init);

/** Proveedor de Google para las consultas con herramientas (el chat de Auros). */
export const googleConHerramientas = createGoogleGenerativeAI({ fetch: fetchConFirma });
