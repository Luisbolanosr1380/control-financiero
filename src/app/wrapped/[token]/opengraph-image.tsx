import { ImageResponse } from 'next/og';
import { abrirWrappedPublico } from '@/lib/db/wrapped';
import { empresaConfig } from '@/lib/config/empresa';
import { Q } from '@/lib/wrapped/calculo';
import { tituloWrapped } from '@/lib/wrapped/enlaces';

/**
 * «WRAPPED» ANUAL (050) · imagen de la vista previa (Open Graph) al pegar el enlace en WhatsApp: el título y el
 * número principal del año. Un enlace vencido, revocado o desconocido recibe una imagen sin ninguna cifra. Pedir la
 * imagen no cuenta como apertura.
 */
export const dynamic = 'force-dynamic';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'Nuestro Wrapped';

export default async function Image({ params }: { params: { token: string } | Promise<{ token: string }> }) {
  const { token } = await params;
  const a = await abrirWrappedPublico(token, null, { registrar: false });
  const vigente = a.estado === 'vigente';
  const empresa = vigente ? a.datos.empresa : empresaConfig().nombre;
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', background: '#0f3d33', color: '#fff8ea', padding: '70px 80px' }}>
        <div style={{ display: 'flex', fontSize: 30, fontWeight: 700, opacity: 0.85 }}>{empresa}</div>
        <div style={{ display: 'flex', fontSize: 84, fontWeight: 900, letterSpacing: -2, lineHeight: 1, marginTop: 14 }}>{vigente ? tituloWrapped(a.datos.anio) : 'Nuestro Wrapped'}</div>
        {vigente && a.datos.facturas.n > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 44 }}>
            <div style={{ display: 'flex', fontSize: 150, fontWeight: 900, letterSpacing: -5, lineHeight: 1, color: '#e8b923' }}>{Q(a.datos.facturado.sinIva)}</div>
            <div style={{ display: 'flex', fontSize: 34, fontWeight: 700, marginTop: 14 }}>facturados sin IVA en {a.datos.facturas.n.toLocaleString('en-US')} facturas</div>
          </div>
        )}
      </div>
    ),
    size,
  );
}
