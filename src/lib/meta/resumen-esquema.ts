/**
 * META · RESUMEN EJECUTIVO CON IA (039) · El esquema zod que se le pasa a `generateObject` (solo servidor: la pantalla
 * usa los tipos de resumen.ts y no carga zod). Los conteos (2 a 4 hallazgos, exactamente 3 estrategias, 3 a 5 acciones)
 * NO van acá: los revisa `validarResumenMeta`, para que un conteo malo entre al reintento con su mensaje en vez de
 * abortar la llamada.
 */
import { z } from 'zod';
import type { ResumenMeta } from './resumen';

export const esquemaResumenMeta = z.object({
  titular: z.string().describe('Una frase: el veredicto.'),
  situacion: z.string().describe('Un párrafo: qué está pasando.'),
  hallazgos: z.array(z.object({ texto: z.string(), hechos: z.array(z.string()).describe('Ids de los hechos en que se apoya.') })).describe('De 2 a 4.'),
  estrategias: z.array(z.object({
    nombre: z.string(),
    que_hacer: z.array(z.string()),
    logra: z.string().describe('«Si hacemos esto, logramos Q… (Q… recurrente)».'),
    factibilidad: z.enum(['alta', 'media', 'baja']),
    por_que: z.string(),
    riesgo: z.string(),
    palancas: z.array(z.enum(['facturar_listo', 'tarifas', 'recuperar', 'precio', 'volumen', 'cliente_nuevo'])).describe('Las palancas del paquete que mueve esta estrategia.'),
    hechos: z.array(z.string()).describe('Ids de los hechos en que se apoya.'),
  })).describe('Exactamente 3.'),
  recomendacion: z.object({ estrategia: z.string().describe('El nombre exacto de una de las 3 estrategias.'), por_que: z.string() }),
  acciones_30_dias: z.array(z.string()).describe('De 3 a 5, concretas, con responsable sugerido por rol.'),
  advertencias: z.array(z.string()),
  derivados: z.array(z.object({ expresion: z.string().describe('Ids de hechos unidos por + o -, por ejemplo «base.brecha - esc.rapido.recurrente».'), valor: z.number() })),
}) satisfies z.ZodType<ResumenMeta>;
