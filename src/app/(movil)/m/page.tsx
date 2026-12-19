import { redirect } from 'next/navigation';
import { getSesion } from '@/lib/auth/guard';
import { inicioMovilDe } from '@/lib/movil/secciones';
import { getAjustesUsuario } from '@/lib/db/usuario-ajustes';

export const dynamic = 'force-dynamic';

/** Home móvil: la preferencia del usuario (Admin › Usuarios, 048) y, si no eligió, el inicio de su rol. */
export default async function MovilHome() {
  const { rol, email } = await getSesion();
  const home = inicioMovilDe(rol, (await getAjustesUsuario(email)).inicioMovil);
  redirect(home ? `/m/${home}` : '/dashboard');
}
