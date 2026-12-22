'use client';

/**
 * Auros en el teléfono: chat con voz. Burbujas, cifras en tarjetas, «Ver detalle», micrófono que dicta al campo
 * (el texto se corrige antes de enviar), «escuchar» en cada respuesta, modo conversación y la tarjeta del borrador
 * cuando Auros arma un mensaje para el equipo. La lógica del chat es la del escritorio (useAurosChat → /api/ai/chat)
 * con canal 'movil'.
 */
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Headphones, Loader2, Mic, Send, Square, Volume2 } from 'lucide-react';
import type { Role } from '@/lib/auth/allowlist';
import { useAurosChat, type ChatMensaje } from '@/components/auros/use-auros-chat';
import { MensajeAuros } from '@/components/auros/mensaje-auros';
import { SUGERENCIAS_MOVIL } from '@/lib/movil/secciones';
import { partirRespuesta, textoParaVoz } from '@/lib/movil/respuesta';
import { unirDictado } from '@/lib/movil/voz';
import { useVoz } from './use-voz';
import { TarjetaBorrador } from './tarjeta-borrador';
import s from './movil.module.css';

const MAX_HISTORIAL = 40;
const CLAVE_CONVERSACION = 'auros-movil-conversacion';

interface Props { rol: Role; consumoMensual: number; limiteMensual: number; dueno: string; usuarioId: string; puedeEnviar: boolean }

export function AurosMovil({ rol, consumoMensual, limiteMensual, dueno, usuarioId, puedeEnviar }: Props) {
  // El historial se guarda en el teléfono, por usuario: sigue ahí al cerrar y volver a abrir la app.
  const claveHistorial = `auros-movil-historial:${usuarioId}`;
  const [mensajes, setMensajes] = useState<ChatMensaje[]>([]);
  const [cargado, setCargado] = useState(false);
  const [input, setInput] = useState('');
  const [conversacion, setConversacion] = useState(false);
  const msgsRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const baseDictado = useRef('');

  useEffect(() => {
    try {
      const g = localStorage.getItem(claveHistorial);
      if (g) setMensajes(JSON.parse(g));
      setConversacion(localStorage.getItem(CLAVE_CONVERSACION) === '1');
      sessionStorage.removeItem('auros-movil-historial');   // clave anterior (por sesión, sin usuario)
    } catch { /* sin storage */ }
    setCargado(true);
  }, [claveHistorial]);
  useEffect(() => {
    if (!cargado) return;
    try { localStorage.setItem(claveHistorial, JSON.stringify(mensajes.slice(-MAX_HISTORIAL))); } catch { /* sin storage */ }
  }, [mensajes, cargado, claveHistorial]);

  const voz = useVoz({ onTexto: texto => setInput(unirDictado(baseDictado.current, texto)) });
  const conversacionRef = useRef(conversacion);
  conversacionRef.current = conversacion;
  const totalRef = useRef(0);
  totalRef.current = mensajes.length;

  const chat = useAurosChat({
    rol, mensajes, setMensajes, consumoMensual, limiteMensual, canal: 'movil',
    onRespuesta: m => { if (conversacionRef.current) voz.leer(totalRef.current, textoParaVoz(m.contenido)); },
  });
  const { tienePermiso, consumoVivo, limiteVivo, sinLimite, limiteAlcanzado, pendiente, error, reintentar } = chat;

  useEffect(() => {
    msgsRef.current?.scrollTo({ top: msgsRef.current.scrollHeight, behavior: 'smooth' });
  }, [mensajes.length, pendiente, error]);

  const enviar = (texto?: string) => {
    const msg = (texto ?? input).trim();
    if (!msg || pendiente || limiteAlcanzado) return;
    setInput('');
    voz.callar();
    inputRef.current?.blur();   // baja el teclado para que se vea la respuesta
    void chat.enviar(msg);
  };

  const dictar = () => {
    baseDictado.current = input;
    voz.alternarDictado();
  };

  const alternarConversacion = () => {
    const nuevo = !conversacion;
    setConversacion(nuevo);
    try { localStorage.setItem(CLAVE_CONVERSACION, nuevo ? '1' : '0'); } catch { /* sin storage */ }
    if (nuevo) voz.habilitarLectura(); else voz.callar();
  };

  const cambiarBorrador = (i: number, c: { borrador?: ChatMensaje['borrador']; estado?: ChatMensaje['borradorEstado']; nota?: string }) =>
    setMensajes(prev => prev.map((m, j) => j !== i ? m : {
      ...m,
      ...(c.borrador !== undefined ? { borrador: c.borrador } : {}),
      ...(c.estado ? { borradorEstado: c.estado } : {}),
      ...(c.nota !== undefined ? { borradorNota: c.nota } : {}),
    }));

  if (!tienePermiso) {
    return <div className={s.captura}><div className={s.resultadoMal}>Tu rol no incluye Auros.</div></div>;
  }

  const dictando = voz.estado === 'escuchando' || voz.estado === 'grabando';

  return (
    <div className={s.chat}>
      <div className={s.mensajes} ref={msgsRef}>
        {cargado && mensajes.length === 0 && (
          <>
            <div className={s.bienvenida}>
              Hola {dueno}, soy <strong>Auros</strong>. Preguntame lo que quieras de los números de la empresa{voz.dictadoDisponible ? ', escribiendo o con el micrófono' : ''}.
              {puedeEnviar && <> También puedo dejarte listo un mensaje para alguien del equipo.</>}
            </div>
            <div className={s.sugerencias}>
              {SUGERENCIAS_MOVIL.map(t => (
                <button key={t} type="button" className={s.sugerencia} onClick={() => enviar(t)} disabled={pendiente || limiteAlcanzado}>{t}</button>
              ))}
            </div>
          </>
        )}
        {mensajes.map((m, i) => {
          if (m.rol === 'user') return <div key={i} className={s.burbujaUser}>{m.contenido}</div>;
          const { tarjetas, texto } = partirRespuesta(m.contenido);
          return (
            <div key={i} className={s.respuesta} data-respuesta>
              {tarjetas.length > 0 && (
                <div className={tarjetas.length > 1 ? s.cifras : s.cifrasUna}>
                  {tarjetas.map((t, k) => (
                    <div key={k} className={s.cifra} data-cifra>
                      <div className={s.tarjetaEtiqueta}>{t.etiqueta}</div>
                      <div className={tarjetas.length > 1 ? s.cifraValor : s.tarjetaValor}>{t.valor}</div>
                      {t.nota && <div className={s.tarjetaNota}>{t.nota}</div>}
                    </div>
                  ))}
                </div>
              )}
              {texto && <div className={s.burbujaAuros}><MensajeAuros mensaje={{ ...m, contenido: texto }} /></div>}
              {m.borrador && (
                <TarjetaBorrador borrador={m.borrador} estado={m.borradorEstado ?? 'pendiente'} nota={m.borradorNota} onCambio={c => cambiarBorrador(i, c)} />
              )}
              <div className={s.accionesRespuesta}>
                {voz.lecturaDisponible && (
                  voz.leyendo === i
                    ? <button type="button" className={s.accion} onClick={voz.callar}><Square size={13} /> Detener</button>
                    : <button type="button" className={s.accion} onClick={() => voz.leer(i, textoParaVoz(m.contenido))}><Volume2 size={14} /> Escuchar</button>
                )}
                {m.detalle && <Link href={m.detalle.href} className={s.accion}>{m.detalle.etiqueta} ›</Link>}
              </div>
            </div>
          );
        })}
        {pendiente && <div className={s.escribiendo}>Auros está buscando los datos…</div>}
        {error && (
          <div className={s.error} role="alert" data-auros-error>
            <span>{error}</span>
            {mensajes[mensajes.length - 1]?.rol === 'user' && <button type="button" className={s.linkBtn} onClick={reintentar}>Reintentar</button>}
          </div>
        )}
      </div>
      {voz.aviso && (
        <div className={s.avisoVoz} role="status">
          <span>{voz.aviso}</span>
          <button type="button" className={s.linkBtn} style={{ fontSize: 13, padding: 0 }} onClick={voz.cerrarAviso}>Cerrar</button>
        </div>
      )}
      {dictando && <div className={s.dictando} role="status">{voz.estado === 'grabando' ? 'Grabando… tocá el cuadrado para terminar' : 'Te escucho… el texto aparece abajo para que lo corrijas'}</div>}
      <div className={s.barraInput}>
        {voz.dictadoDisponible && (
          <button type="button" className={`${s.microfono} ${dictando ? s.microfonoActivo : ''}`} onClick={dictar}
            disabled={limiteAlcanzado || voz.estado === 'transcribiendo'} aria-label={dictando ? 'Terminar de dictar' : 'Dictar'} aria-pressed={dictando}>
            {voz.estado === 'transcribiendo' ? <Loader2 size={18} className={s.girando} /> : dictando ? <Square size={16} /> : <Mic size={19} />}
          </button>
        )}
        <textarea
          ref={inputRef}
          className={s.campoChat}
          value={input}
          rows={1}
          placeholder={limiteAlcanzado ? 'Llegaste al límite del mes' : voz.estado === 'transcribiendo' ? 'Transcribiendo…' : 'Preguntale a Auros…'}
          disabled={limiteAlcanzado}
          enterKeyHint="send"
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); } }}
        />
        <button type="button" className={s.enviar} onClick={() => enviar()} disabled={pendiente || !input.trim() || limiteAlcanzado || dictando} aria-label="Enviar">
          <Send size={18} />
        </button>
      </div>
      <div className={s.pie}>
        {sinLimite ? 'Consultas ilimitadas' : `${consumoVivo} de ${limiteVivo} consultas este mes`}
        {voz.lecturaDisponible && <> · <button type="button" className={`${s.pieBtn} ${conversacion ? s.pieBtnActivo : ''}`} onClick={alternarConversacion} aria-pressed={conversacion}><Headphones size={11} /> Conversación {conversacion ? 'activada' : 'apagada'}</button></>}
        {mensajes.length > 0 && <> · <button type="button" className={s.pieBtn} onClick={() => { chat.nuevoChat(); voz.callar(); setInput(''); }}>Nueva conversación</button></>}
      </div>
    </div>
  );
}
