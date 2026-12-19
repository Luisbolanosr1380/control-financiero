import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSesion } from '@/lib/auth/guard';
import { esTelefono } from '@/lib/movil/secciones';
import { marcarMensajesLeidos, mensajesRecibidos } from '@/lib/auros/mensajes';
import { ListaMensajes } from '@/components/auros/lista-mensajes';

export const dynamic = 'force-dynamic';

/** La campana en escritorio (048): mensajes que le mandaron al usuario desde Auros. En un teléfono abre la versión móvil. */
export default async function MensajesPage() {
  if (esTelefono((await headers()).get('user-agent'))) redirect('/m/mensajes');
  const { email, rol } = await getSesion();
  if (!rol) redirect('/no-acceso');
  const mensajes = await mensajesRecibidos(email);
  if (mensajes.some(m => !m.leido)) await marcarMensajesLeidos(email);
  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Mensajes</h1>
          <div className="page-subtitle">Lo que te escribieron desde Auros. También te llega por correo.</div>
        </div>
      </div>
      <div style={{ maxWidth: 640 }}><ListaMensajes mensajes={mensajes} /></div>
    </div>
  );
}
