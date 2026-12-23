import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { abrirWrappedPublico } from '@/lib/db/wrapped';
import { dentroDelLimite } from '@/lib/db/detalle-link';
import { empresaConfig } from '@/lib/config/empresa';
import { MENSAJE_NO_DISPONIBLE, MENSAJE_VENCIDO, tituloWrapped } from '@/lib/wrapped/enlaces';
import { WrappedPlayer } from '@/components/wrapped/wrapped-player';

export const dynamic = 'force-dynamic';

/**
 * «WRAPPED» ANUAL (050) · página pública del enlace /wrapped/<token>. Solo lectura, sin sesión, sin Clerk y sin el
 * shell de la app (el middleware la marca como ruta pública). El token se valida en la base por su sha256; un enlace
 * vencido, revocado o desconocido no muestra ningún dato. No lleva NIT, números de factura ni IDs internos, y los
 * nombres de los clientes solo salen si el enlace se generó con «mostrar nombres de clientes».
 */
type Props = { params: Promise<{ token: string }> };

async function peticion() {
  const h = await headers();
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || h.get('x-real-ip') || 'desconocida';
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https');
  const fija = String(process.env.APP_URL ?? '').split(',')[0].trim().replace(/\/$/, '');
  return { ip, userAgent: (h.get('user-agent') ?? '').slice(0, 600), base: /^https?:\/\//.test(fija) ? fija : `${proto}://${host}` };
}

const SIN_INDEXAR = { index: false, follow: false, noarchive: true, nocache: true } as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const { base } = await peticion();
  // la vista previa valida el enlace pero no cuenta como apertura
  const a = await abrirWrappedPublico(token, null, { registrar: false });
  if (a.estado !== 'vigente') return { title: 'Wrapped', robots: SIN_INDEXAR, referrer: 'no-referrer' };
  const titulo = tituloWrapped(a.datos.anio);
  const descripcion = `El ${a.datos.anio} de ${a.datos.empresa}, contado en números.`;
  return {
    metadataBase: new URL(base), title: titulo, description: descripcion, robots: SIN_INDEXAR, referrer: 'no-referrer',
    openGraph: { title: titulo, description: descripcion, type: 'website', siteName: a.datos.empresa },
    twitter: { card: 'summary_large_image', title: titulo, description: descripcion },
  };
}

function Aviso({ texto }: { texto: string }) {
  return (
    <main style={{ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center', background: '#0f3d33', color: '#fff8ea', padding: 24, textAlign: 'center', fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ maxWidth: 420 }}>
        <div style={{ fontSize: 13, fontWeight: 700, opacity: .8, marginBottom: 10 }}>{empresaConfig().nombre}</div>
        <p style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.25, margin: 0 }}>{texto}</p>
      </div>
    </main>
  );
}

export default async function WrappedPublicoPage({ params }: Props) {
  const { token } = await params;
  const { ip, userAgent } = await peticion();
  if (!(await dentroDelLimite(`wrapped:ip:${ip}`, 40, 60))) return <Aviso texto="Demasiados intentos. Probá de nuevo en un minuto." />;
  const a = await abrirWrappedPublico(token, { ip, userAgent });
  if (a.estado === 'vencido') return <Aviso texto={MENSAJE_VENCIDO} />;
  if (a.estado !== 'vigente') return <Aviso texto={MENSAJE_NO_DISPONIBLE} />;
  return <WrappedPlayer datos={a.datos} cierre={a.cierre} />;
}
