import { exigirPagina } from '@/lib/auth/guard';
import { aniosConFacturas, getWrappedParaVer, listarEnlaces } from '@/lib/db/wrapped';
import { listarUsuarios } from '@/lib/auth/usuarios-clerk';
import { empresaConfig } from '@/lib/config/empresa';
import { correoConfigurado } from '@/lib/correo/resend';
import { obtenerFechaHoyGuatemala } from '@/lib/utils/fechas';
import { WrappedAdminClient } from '@/components/wrapped/wrapped-admin-client';

export const dynamic = 'force-dynamic';

/**
 * «WRAPPED» ANUAL (050) · Admin › Wrapped. Solo administración (`ver_meta`: quien ya ve Meta). ?anio=2026 elige el
 * año entre los que tienen facturas. Los números se calculan solos; acá se edita el mensaje de cierre, se cierra el
 * año (foto) y se comparten los enlaces, uno por persona.
 */
export default async function WrappedAdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await exigirPagina('ver_meta');
  const sp = await searchParams;
  const pedido = Number(Array.isArray(sp.anio) ? sp.anio[0] : sp.anio);
  const anios = await aniosConFacturas();
  const anioHoy = Number(obtenerFechaHoyGuatemala().slice(0, 4));
  const anio = anios.includes(pedido) ? pedido : anios.includes(anioHoy) ? anioHoy : anios[0] ?? anioHoy;
  const slug = empresaConfig().slug;
  const [ver, enlaces, usuarios] = await Promise.all([
    getWrappedParaVer(anio),
    listarEnlaces(anio),
    // usuarios internos con acceso a esta empresa, para elegirlos como destinatarios (si Clerk falla, se escribe a mano)
    listarUsuarios().then(us => us.filter(u => u.tipo === 'usuario' && !u.bloqueado && u.email && u.accesos.some(a => a.empresa_slug === slug)).map(u => ({ nombre: u.nombre, email: u.email }))).catch(() => []),
  ]);
  return (
    <WrappedAdminClient
      key={anio}
      anio={anio}
      anios={anios.length ? anios : [anio]}
      datos={ver.datos}
      cierre={ver.cierre}
      foto={ver.foto ? { cerradoPor: ver.foto.cerradoPor, cerradoEn: ver.foto.cerradoEn } : null}
      enlaces={enlaces.enlaces}
      migracion={enlaces.migracion}
      usuarios={usuarios}
      correoListo={correoConfigurado()}
    />
  );
}
