import { generateText } from 'ai';
import { getSesion } from '@/lib/auth/guard';
import { tienePermiso } from '@/lib/auth/permissions';
import { googleConHerramientas as google, MODELO_AUROS } from '@/lib/ai/modelo';
import { MAX_AUDIO_BYTES, TIPOS_AUDIO, limpiarTranscripcion } from '@/lib/movil/voz';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * AUROS MÓVIL · DICTADO DE RESPALDO. Cuando el navegador no trae dictado propio (o falla), el teléfono graba el
 * audio y lo manda acá; Gemini lo transcribe y se devuelve SOLO el texto, que el usuario ve y corrige antes de
 * enviar. El audio no se guarda en ningún lado: vive en memoria lo que dura este pedido.
 */
export async function POST(req: Request) {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) return Response.json({ ok: false, mensaje: 'Falta la llave del modelo.' }, { status: 500 });
  const { rol } = await getSesion();
  if (!rol) return Response.json({ ok: false, mensaje: 'Tu sesión expiró. Volvé a iniciar sesión.' }, { status: 401 });
  if (!tienePermiso(rol, 'aurosChat')) return Response.json({ ok: false, mensaje: 'Tu rol no incluye acceso a Auros.' }, { status: 403 });

  let audio: File | null = null;
  try { const f = (await req.formData()).get('audio'); audio = f instanceof File ? f : null; } catch { /* abajo */ }
  if (!audio || audio.size === 0) return Response.json({ ok: false, mensaje: 'No llegó ningún audio.' }, { status: 400 });
  if (audio.size > MAX_AUDIO_BYTES) return Response.json({ ok: false, mensaje: 'El audio es muy largo. Grabá un mensaje más corto.' }, { status: 413 });
  const tipo = (audio.type || '').split(';')[0].trim().toLowerCase();
  if (!TIPOS_AUDIO.includes(tipo)) return Response.json({ ok: false, mensaje: 'Formato de audio no soportado.' }, { status: 415 });

  try {
    const r = await generateText({
      model: google(MODELO_AUROS),
      temperature: 0,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'Transcribí este audio en español tal como se dijo. Es una pregunta o un pedido a un asistente financiero de una empresa en Guatemala: puede traer nombres de personas, números de factura y montos en quetzales. Devolvé SOLO la transcripción, sin comillas ni comentarios. Si no se entiende nada o no hay voz, devolvé una cadena vacía.' },
          { type: 'file', data: new Uint8Array(await audio.arrayBuffer()), mimeType: tipo },
        ],
      }],
    });
    const texto = limpiarTranscripcion(r.text);
    if (!texto) return Response.json({ ok: false, mensaje: 'No se entendió el audio. Probá de nuevo o escribilo.' }, { status: 422 });
    return Response.json({ ok: true, texto });
  } catch (err) {
    console.error('Error en /api/ai/transcribir:', err instanceof Error ? err.message : String(err));
    return Response.json({ ok: false, mensaje: 'No se pudo transcribir el audio. Escribilo o probá de nuevo.' }, { status: 500 });
  }
}
