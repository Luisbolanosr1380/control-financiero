'use client';

/**
 * Borrador de mensaje que armó Auros. Acá, y solo acá, se envía: el botón «Enviar» llama a POST /api/auros/mensajes
 * con los ids de los destinatarios y el texto (editado o no). «Cancelar» lo descarta sin tocar el servidor.
 */
import { useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import type { BorradorMensaje } from '@/lib/auros/mensajes-reglas';
import { MAX_ASUNTO, MAX_CUERPO } from '@/lib/auros/mensajes-reglas';
import s from './movil.module.css';

interface Props {
  borrador: BorradorMensaje;
  estado: 'pendiente' | 'enviado' | 'cancelado';
  nota?: string;
  onCambio: (cambio: { borrador?: BorradorMensaje; estado?: 'pendiente' | 'enviado' | 'cancelado'; nota?: string }) => void;
}

export function TarjetaBorrador({ borrador, estado, nota, onCambio }: Props) {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editable = estado === 'pendiente' && !enviando;

  const enviar = async () => {
    if (enviando || estado !== 'pendiente') return;
    setEnviando(true); setError(null);
    try {
      const r = await fetch('/api/auros/mensajes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ para: borrador.para.map(p => p.id), asunto: borrador.asunto, cuerpo: borrador.cuerpo, contexto: borrador.contexto }),
      });
      const d = await r.json() as { ok: boolean; mensaje?: string };
      if (d.ok) onCambio({ estado: 'enviado', nota: d.mensaje ?? 'Enviado.' });
      else setError(d.mensaje ?? 'No se pudo enviar el mensaje.');
    } catch {
      setError('No se pudo enviar. Revisá la conexión y probá de nuevo.');
    } finally { setEnviando(false); }
  };

  return (
    <div className={s.borrador} data-borrador={estado}>
      <div className={s.borradorTitulo}>{estado === 'enviado' ? 'Mensaje enviado' : estado === 'cancelado' ? 'Borrador cancelado' : 'Borrador · todavía no se envió'}</div>
      <div className={s.borradorPara}>
        <span className={s.etiqueta}>Para</span>
        {borrador.para.map(p => (
          <span key={p.id} className={s.chip}>
            {p.nombre}
            {editable && borrador.para.length > 1 && (
              <button type="button" aria-label={`Quitar a ${p.nombre}`} onClick={() => onCambio({ borrador: { ...borrador, para: borrador.para.filter(x => x.id !== p.id) } })}><X size={13} /></button>
            )}
          </span>
        ))}
      </div>
      {estado === 'pendiente' ? (
        <>
          <label className={s.campo}>
            <span className={s.etiqueta}>Asunto</span>
            <input className={s.input} value={borrador.asunto} maxLength={MAX_ASUNTO} disabled={!editable} onChange={e => onCambio({ borrador: { ...borrador, asunto: e.target.value } })} />
          </label>
          <label className={s.campo}>
            <span className={s.etiqueta}>Mensaje</span>
            <textarea className={s.input} rows={4} value={borrador.cuerpo} maxLength={MAX_CUERPO} disabled={!editable} onChange={e => onCambio({ borrador: { ...borrador, cuerpo: e.target.value } })} />
          </label>
        </>
      ) : (
        <div className={s.borradorTexto}><strong>{borrador.asunto}</strong>{'\n'}{borrador.cuerpo}</div>
      )}
      {borrador.contexto && (
        <div className={s.borradorContexto}>
          {borrador.contexto.texto}
          {borrador.contexto.url && <> · <Link href={borrador.contexto.url}>abrir</Link></>}
          {editable && <button type="button" className={s.linkBtn} style={{ fontSize: 12.5, padding: '0 0 0 8px' }} onClick={() => onCambio({ borrador: { ...borrador, contexto: null } })}>quitar</button>}
        </div>
      )}
      {error && <div className={s.error} role="alert"><span>{error}</span></div>}
      {estado === 'pendiente' ? (
        <div className={s.borradorBotones}>
          <button type="button" className={s.botonSecundario} disabled={enviando} onClick={() => { setError(null); onCambio({ estado: 'cancelado' }); }}>Cancelar</button>
          <button type="button" className={s.botonPrimario} disabled={enviando || !borrador.asunto.trim() || !borrador.cuerpo.trim()} onClick={enviar}>{enviando ? 'Enviando…' : 'Enviar'}</button>
        </div>
      ) : (
        nota && <div className={estado === 'enviado' ? s.resultadoOk : s.ayuda}>{nota}</div>
      )}
    </div>
  );
}
