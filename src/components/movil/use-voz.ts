'use client';

/**
 * AUROS MÓVIL · VOZ (dictar y leer en voz alta). Todo pasa en el teléfono salvo el dictado de respaldo.
 *
 *  · Dictar: SpeechRecognition del navegador (Chrome/Android, Safari/iOS). Si no existe, o falla por algo que no es
 *    el permiso del micrófono, la siguiente vez se graba con MediaRecorder y se transcribe en /api/ai/transcribir.
 *    El texto se entrega con `onTexto` para ponerlo en el campo: este hook nunca envía nada al chat.
 *  · Leer: speechSynthesis en español. El audio grabado no se guarda: se descarta apenas vuelve el texto.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { IDIOMA_VOZ, MAX_SEGUNDOS_GRABACION, TIPOS_GRABACION, limpiarTranscripcion } from '@/lib/movil/voz';

type EstadoDictado = 'inactivo' | 'escuchando' | 'grabando' | 'transcribiendo';

interface ResultadoSR { isFinal: boolean; 0: { transcript: string } }
interface EventoSR { resultIndex: number; results: { length: number; [i: number]: ResultadoSR } }
interface Reconocedor {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onresult: ((e: EventoSR) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
}
type ConstructorSR = new () => Reconocedor;

const constructorSR = (): ConstructorSR | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: ConstructorSR; webkitSpeechRecognition?: ConstructorSR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
const puedeGrabar = () => typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

export function useVoz(args: { onTexto: (texto: string, final: boolean) => void }) {
  const { onTexto } = args;
  const onTextoRef = useRef(onTexto);
  onTextoRef.current = onTexto;

  const [estado, setEstado] = useState<EstadoDictado>('inactivo');
  const [aviso, setAviso] = useState<string | null>(null);
  const [dictadoDisponible, setDictadoDisponible] = useState(false);
  const [lecturaDisponible, setLecturaDisponible] = useState(false);
  const [leyendo, setLeyendo] = useState<number | null>(null);

  const srFallo = useRef(false);            // el dictado del navegador falló: de acá en más, grabación
  const reconocedor = useRef<Reconocedor | null>(null);
  const grabador = useRef<MediaRecorder | null>(null);
  const flujo = useRef<MediaStream | null>(null);
  const tope = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDictadoDisponible(!!constructorSR() || puedeGrabar());
    setLecturaDisponible(typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined');
    return () => {
      try { reconocedor.current?.abort(); } catch { /* ya cerrado */ }
      try { if (grabador.current && grabador.current.state !== 'inactive') grabador.current.stop(); } catch { /* ya cerrado */ }
      flujo.current?.getTracks().forEach(t => t.stop());
      if (tope.current) clearTimeout(tope.current);
      try { window.speechSynthesis?.cancel(); } catch { /* sin síntesis */ }
    };
  }, []);

  const soltarMicrofono = () => {
    flujo.current?.getTracks().forEach(t => t.stop());
    flujo.current = null;
    if (tope.current) { clearTimeout(tope.current); tope.current = null; }
  };

  const grabar = useCallback(async () => {
    if (!puedeGrabar()) { setAviso('Este teléfono no permite dictar. Escribí tu pregunta.'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      flujo.current = stream;
      const tipo = TIPOS_GRABACION.find(t => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, tipo ? { mimeType: tipo } : undefined);
      const partes: Blob[] = [];
      rec.ondataavailable = e => { if (e.data.size > 0) partes.push(e.data); };
      rec.onstop = async () => {
        soltarMicrofono();
        grabador.current = null;
        const audio = new Blob(partes, { type: rec.mimeType || tipo || 'audio/webm' });
        partes.length = 0;                       // el audio no se conserva: se manda una vez y se suelta
        if (audio.size === 0) { setEstado('inactivo'); return; }
        setEstado('transcribiendo');
        try {
          const fd = new FormData();
          fd.append('audio', audio, 'dictado');
          const r = await fetch('/api/ai/transcribir', { method: 'POST', body: fd });
          const d = await r.json() as { ok: boolean; texto?: string; mensaje?: string };
          if (d.ok && d.texto) onTextoRef.current(limpiarTranscripcion(d.texto), true);
          else setAviso(d.mensaje ?? 'No se pudo transcribir el audio.');
        } catch {
          setAviso('No se pudo transcribir el audio. Revisá la conexión.');
        } finally { setEstado('inactivo'); }
      };
      grabador.current = rec;
      rec.start();
      setEstado('grabando');
      tope.current = setTimeout(() => { try { if (rec.state !== 'inactive') rec.stop(); } catch { /* ya paró */ } }, MAX_SEGUNDOS_GRABACION * 1000);
    } catch {
      soltarMicrofono();
      setEstado('inactivo');
      setAviso('No hay permiso para usar el micrófono. Activalo en los ajustes del navegador.');
    }
  }, []);

  const escuchar = useCallback(() => {
    const SR = constructorSR();
    if (!SR) { void grabar(); return; }
    const rec = new SR();
    rec.lang = IDIOMA_VOZ; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    let definitivo = '';
    rec.onresult = e => {
      let parcial = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) definitivo += r[0].transcript; else parcial += r[0].transcript;
      }
      onTextoRef.current(limpiarTranscripcion(definitivo + parcial), false);
    };
    rec.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed') { setAviso('No hay permiso para usar el micrófono. Activalo en los ajustes del navegador.'); return; }
      // Sin servicio de dictado (pasa en la app instalada de iPhone y sin conexión): la próxima vez se graba.
      srFallo.current = true;
      setAviso(puedeGrabar() ? 'El dictado del teléfono no respondió. Tocá el micrófono de nuevo para grabar tu pregunta.' : 'El dictado no está disponible. Escribí tu pregunta.');
    };
    rec.onend = () => {
      reconocedor.current = null;
      setEstado('inactivo');
      if (definitivo.trim()) onTextoRef.current(limpiarTranscripcion(definitivo), true);
    };
    reconocedor.current = rec;
    try { rec.start(); setEstado('escuchando'); }
    catch { reconocedor.current = null; srFallo.current = true; void grabar(); }
  }, [grabar]);

  /** Un solo botón: empieza a dictar o, si ya está dictando, termina. */
  const alternarDictado = useCallback(() => {
    setAviso(null);
    if (estado === 'escuchando') { try { reconocedor.current?.stop(); } catch { /* ya paró */ } return; }
    if (estado === 'grabando') { try { grabador.current?.stop(); } catch { /* ya paró */ } return; }
    if (estado === 'transcribiendo') return;
    try { window.speechSynthesis?.cancel(); } catch { /* sin síntesis */ }
    setLeyendo(null);
    if (srFallo.current) void grabar(); else escuchar();
  }, [estado, escuchar, grabar]);

  const callar = useCallback(() => {
    try { window.speechSynthesis?.cancel(); } catch { /* sin síntesis */ }
    setLeyendo(null);
  }, []);

  /** Lee `texto` en español. `id` identifica la respuesta para mostrar cuál suena. */
  const leer = useCallback((id: number, texto: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !texto.trim()) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(texto);
    const voces = synth.getVoices().filter(v => /^es([-_]|$)/i.test(v.lang));
    const voz = voces.find(v => /es[-_](MX|US|419|GT)/i.test(v.lang)) ?? voces[0];
    if (voz) u.voice = voz;
    u.lang = voz?.lang ?? IDIOMA_VOZ;
    u.rate = 1.02;
    u.onend = () => setLeyendo(actual => (actual === id ? null : actual));
    u.onerror = () => setLeyendo(actual => (actual === id ? null : actual));
    setLeyendo(id);
    synth.speak(u);
  }, []);

  /** iOS solo deja hablar después de un toque: se llama al activar el modo conversación. */
  const habilitarLectura = useCallback(() => {
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; window.speechSynthesis.speak(u); } catch { /* sin síntesis */ }
  }, []);

  return { estado, aviso, dictadoDisponible, lecturaDisponible, leyendo, alternarDictado, leer, callar, habilitarLectura, cerrarAviso: () => setAviso(null) };
}
