import { redirect } from 'next/navigation';
import { getSesion } from '@/lib/auth/guard';
import { slugsConAcceso } from '@/lib/auth/roles';
import { empresaConfig, inicialesEmpresa } from '@/lib/config/empresa';
import { chatPantallaCompleta, seccionesMovil } from '@/lib/movil/secciones';
import { getAjustesUsuario } from '@/lib/db/usuario-ajustes';
import { mensajesSinLeer } from '@/lib/auros/mensajes';
import { MovilShell } from '@/components/movil/movil-shell';

export const dynamic = 'force-dynamic';

/**
 * MÓVIL — shell de la PWA (/m). Mismo control de acceso que el layout de
 * escritorio: el rol se resuelve por empresa; cada página revalida su
 * sección y las server actions validan su propio permiso.
 */
export default async function MovilLayout({ children }: { children: React.ReactNode }) {
  const marca = empresaConfig();
  const { rol, meta, email } = await getSesion();
  if (!rol) {
    const empresas = slugsConAcceso(meta);
    redirect(empresas && empresas.some(x => x !== marca.slug) ? '/empresas' : '/no-acceso');
  }
  const secciones = seccionesMovil(rol);
  if (secciones.length === 0) redirect('/dashboard');
  // 049: preferencia de inicio del usuario y avisos sin leer (las dos lecturas degradan a «como siempre» si fallan).
  const [ajustes, sinLeer] = await Promise.all([getAjustesUsuario(email), mensajesSinLeer(email)]);

  return (
    <MovilShell
      rol={rol}
      secciones={secciones}
      empresa={marca.nombre}
      nombreApp={marca.nombreApp}
      iniciales={inicialesEmpresa(marca.nombre)}
      iconoUrl={marca.iconoUrl}
      colorMarca={marca.colorMarca}
      chatCompleto={chatPantallaCompleta(rol, ajustes.inicioMovil)}
      mensajesSinLeer={sinLeer}
    >
      {children}
    </MovilShell>
  );
}
