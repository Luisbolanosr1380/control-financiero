/**
 * AUROS MÓVIL · VOZ — constantes y limpieza. PURO (sin IO ni APIs del navegador): lo usan la pantalla, la ruta de
 * transcripción y el validador.
 *
 *  · Hablarle: primero el dictado del navegador (SpeechRecognition / webkitSpeechRecognition). Si no existe o
 *    falla, se graba con MediaRecorder y se transcribe en el servidor (/api/ai/transcribir).
 *  · En los dos casos el texto queda en el campo para corregirlo: nunca se envía solo.
 *  · El audio no se guarda: solo el texto que el usuario envía.
 */
export const IDIOMA_VOZ = 'es-GT';
/** Tope de la grabación de respaldo. */
export const MAX_SEGUNDOS_GRABACION = 60;
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
/** Formatos que graban los navegadores del teléfono (Chrome/Android: webm · Safari/iOS: mp4). */
export const TIPOS_AUDIO: readonly string[] = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/aac', 'audio/x-m4a', 'audio/m4a'];
/** Orden de preferencia para MediaRecorder. */
export const TIPOS_GRABACION: readonly string[] = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

/** Deja la transcripción como una sola línea limpia, sin comillas envolventes. */
export function limpiarTranscripcion(t: string | null | undefined): string {
  return String(t ?? '').replace(/\s+/g, ' ').trim().replace(/^["«“']+|["»”']+$/g, '').trim().slice(0, 1000);
}

/** Une lo que ya estaba escrito con lo dictado, sin duplicar espacios. */
export function unirDictado(previo: string, dictado: string): string {
  const a = previo.trimEnd(), b = limpiarTranscripcion(dictado);
  if (!b) return previo;
  return a ? `${a} ${b}` : b;
}
