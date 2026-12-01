import { revalidatePath } from 'next/cache';
import { getSesion } from '@/lib/auth/guard';
import { puede } from '@/lib/auth/roles';
import { calcularCostoUSD } from '@/lib/db/ai-analisis';
import { registrarUsoAuros } from '@/lib/db/uso-auros';
import { FALTA_039, armarHechosMeta, autorizadosAnalisisMeta, getEstadoAnalisis, guardarAnalisisMeta } from '@/lib/db/meta-analisis';
import { MODELO_META, generadorMeta } from '@/lib/ai/meta-resumen';
import { etiquetaMes, mesValido } from '@/lib/meta/calendario';
import { AVISO_RESPALDO, PROMPT_VERSION, decidirGenerar, generarConReintento } from '@/lib/meta/resumen';

export const dynamic = 'force-dynamic';
// Dos llamadas al modelo (la primera y, si no pasa la validación, el reintento): cada una tarda cerca de 45 s.
export const maxDuration = 300;

/**
 * META · RESUMEN EJECUTIVO CON IA (039). POST { mes, meta, reemplazar? }.
 * Solo los correos de app_config.generar_analisis_meta (403 a cualquier otro, también a los demás admin y al contador).
 * La IA redacta sobre el paquete de hechos; `validarResumenMeta` revisa cada número. Un reintento con la lista de
 * errores; si vuelve a fallar no se guarda nada como vigente y la pantalla muestra el resumen por plantilla.
 * Es la ÚNICA puerta a la IA de /meta: la página solo lee lo guardado.
 */
export async function POST(req: Request) {
  const sesion = await getSesion();
  const puedeVer = puede(sesion.rol, 'ver_meta');
  const autorizados = puedeVer ? await autorizadosAnalisisMeta() : [];
  const permiso = decidirGenerar({ sesion: !!sesion.userId && !!sesion.rol, puedeVerMeta: puedeVer, email: sesion.email, autorizados: autorizados ?? [] });
  if (!permiso.ok) return Response.json({ ok: false, error: permiso.error, mensaje: permiso.mensaje }, { status: permiso.status });
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) return Response.json({ ok: false, error: 'SIN_LLAVE', mensaje: 'Falta GOOGLE_GENERATIVE_AI_API_KEY en este deploy.' }, { status: 500 });

  const cuerpo = (await req.json().catch(() => null)) as { mes?: unknown; meta?: unknown; reemplazar?: unknown } | null;
  const mes = cuerpo?.mes, meta = Number(cuerpo?.meta);
  if (!mesValido(mes)) return Response.json({ ok: false, error: 'MES_INVALIDO', mensaje: 'Mes inválido.' }, { status: 400 });
  if (!Number.isFinite(meta) || meta <= 0 || meta > 1_000_000_000) return Response.json({ ok: false, error: 'META_INVALIDA', mensaje: 'La meta tiene que ser mayor que cero.' }, { status: 400 });

  try {
    const estado = await getEstadoAnalisis(mes);
    if (!estado.migracion) return Response.json({ ok: false, error: 'FALTA_039', mensaje: FALTA_039 }, { status: 409 });
    // Nunca se regenera solo: con un análisis vigente hace falta el «Regenerar» explícito.
    if (estado.vigente && cuerpo?.reemplazar !== true) return Response.json({ ok: false, error: 'YA_EXISTE', mensaje: `Ya hay un análisis de ${etiquetaMes(mes)}. Para reemplazarlo usá «Regenerar».` }, { status: 409 });

    const t0 = Date.now();
    const paquete = await armarHechosMeta(mes, meta);
    if (!paquete) return Response.json({ ok: false, error: 'SIN_BASE', mensaje: 'Sin conexión a la base: no hay datos para analizar.' }, { status: 500 });
    const { intentos, resumen } = await generarConReintento(paquete, generadorMeta);

    let id: string | null = null;
    for (const intento of intentos) {
      const g = await guardarAnalisisMeta({ mes, meta, paquete, intento, modelo: MODELO_META, promptVersion: PROMPT_VERSION, costoUsd: calcularCostoUSD(intento.tokensIn, intento.tokensOut) }, sesion.email);
      if (g.ok) { if (intento.valido) id = g.id; }
      else if (intento.valido) return Response.json({ ok: false, error: 'NO_GUARDADO', mensaje: g.error }, { status: 500 });
      else console.error('meta-resumen: no se pudo guardar el intento rechazado:', g.error);
    }
    const tokensIn = intentos.reduce((s, i) => s + i.tokensIn, 0), tokensOut = intentos.reduce((s, i) => s + i.tokensOut, 0), costoUsd = calcularCostoUSD(tokensIn, tokensOut);
    // Registro en «Uso Auros», igual que el análisis existente (silencioso si falla).
    await registrarUsoAuros({ email: sesion.email, tipo: 'analisis_manual', tokensIn, tokensOut, costoUsd, durSeg: (Date.now() - t0) / 1000, queryPreview: `Resumen ejecutivo de la meta · ${etiquetaMes(mes)}${resumen ? '' : ' (no pasó la validación)'}` });
    revalidatePath('/meta');

    if (!resumen) return Response.json({ ok: false, error: 'NO_VALIDO', respaldo: true, mensaje: `${AVISO_RESPALDO}.`, intentos: intentos.length, errores: intentos[intentos.length - 1].errores, costoUsd });
    return Response.json({ ok: true, id, intentos: intentos.length, tokens: { in: tokensIn, out: tokensOut }, costoUsd, resultado: resumen });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Error generando el resumen de la meta:', msg);
    return Response.json({ ok: false, error: 'ERROR', mensaje: msg }, { status: 500 });
  }
}
