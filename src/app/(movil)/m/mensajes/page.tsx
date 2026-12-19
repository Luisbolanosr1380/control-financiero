import { redirect } from 'next/navigation';
import { getSesion } from '@/lib/auth/guard';
import { marcarMensajesLeidos, mensajesRecibidos } from '@/lib/auros/mensajes';
import { ListaMensajes } from '@/components/auros/lista-mensajes';

export const dynamic = 'force-dynamic';

/** La campana en el teléfono: los mensajes que le mandaron al usuario desde Auros. Abrirla los marca como leídos. */
export default async function MensajesMovilPage() {
  const { email, rol } = await getSesion();
  if (!rol) redirect('/no-acceso');
  const mensajes = await mensajesRecibidos(email);
  if (mensajes.some(m => !m.leido)) await marcarMensajesLeidos(email);
  return <ListaMensajes mensajes={mensajes} />;
}
