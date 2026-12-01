/**
 * META · RESUMEN EJECUTIVO CON IA (039) · La llamada al modelo. El mismo proveedor y la misma variable de entorno
 * (GOOGLE_GENERATIVE_AI_API_KEY) que /api/ai/analisis, con `generateObject` y el esquema zod.
 * Lo usan la ruta POST /api/ai/meta-resumen y scripts/generar-meta-resumen.ts: nadie más (la página no lo importa).
 */
import { generateObject } from 'ai';
import { google } from '@ai-sdk/google';
import type { Generador } from '@/lib/meta/resumen';
import { esquemaResumenMeta } from '@/lib/meta/resumen-esquema';

export const MODELO_META = 'gemini-2.5-flash';

export const generadorMeta: Generador = async ({ system, prompt }) => {
  const { object, usage } = await generateObject({ model: google(MODELO_META), schema: esquemaResumenMeta, system, prompt, temperature: 0.3 });
  return { objeto: object, tokensIn: Number(usage?.promptTokens ?? 0), tokensOut: Number(usage?.completionTokens ?? 0) };
};
