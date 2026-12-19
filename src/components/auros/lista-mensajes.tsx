import Link from 'next/link';
import type { MensajeRecibido } from '@/lib/auros/mensajes';
import s from '@/components/movil/movil.module.css';

const fecha = (iso: string) => new Date(iso).toLocaleString('es-GT', { timeZone: 'America/Guatemala', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Mensajes que le escribieron al usuario desde Auros (la campana). Se contestan respondiendo el correo que también llegó. */
export function ListaMensajes({ mensajes }: { mensajes: MensajeRecibido[] }) {
  if (mensajes.length === 0) {
    return <div className={s.captura}><div className={s.ayuda}>No tenés mensajes. Cuando alguien te escriba desde Auros, aparece acá y también te llega por correo.</div></div>;
  }
  return (
    <ul className={s.listaMensajes}>
      {mensajes.map(m => (
        <li key={m.id} className={`${s.mensajeRecibido} ${m.leido ? '' : s.mensajeNuevo}`}>
          <div className={s.mensajeCabeza}><span>{m.de}{m.leido ? '' : ' · nuevo'}</span><span>{fecha(m.fecha)}</span></div>
          <div className={s.mensajeAsunto}>{m.asunto}</div>
          <div className={s.mensajeCuerpo}>{m.cuerpo}</div>
          {m.contexto && (
            <div className={s.borradorContexto} style={{ marginTop: 8 }}>
              {m.contexto.texto}{m.contexto.url && <> · <Link href={m.contexto.url}>abrir</Link></>}
            </div>
          )}
        </li>
      ))}
      <li className={s.ayuda}>Para contestar, respondé el correo que te llegó con el mismo asunto: la respuesta le llega a quien te escribió.</li>
    </ul>
  );
}
