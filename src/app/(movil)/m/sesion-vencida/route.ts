import { auth, clerkClient } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { COOKIE_USO_MOVIL } from '@/lib/movil/secciones';

export const dynamic = 'force-dynamic';

/**
 * AUROS MÓVIL (048): la app del teléfono pasó DIAS_SIN_USO_MOVIL días sin abrirse (lo detecta el middleware).
 * Se cierra la sesión de Clerk y se manda al login, que después vuelve a /m. La marca de último uso se borra para
 * que el próximo ingreso arranque la cuenta de nuevo.
 */
export async function GET(req: Request) {
  try {
    const { sessionId } = await auth();
    if (sessionId) await (await clerkClient()).sessions.revokeSession(sessionId);
  } catch (err) {
    console.warn('sesion-vencida: no se pudo cerrar la sesión', err instanceof Error ? err.message : String(err));
  }
  const res = NextResponse.redirect(new URL('/sign-in?redirect_url=%2Fm', req.url));
  res.cookies.delete(COOKIE_USO_MOVIL);
  return res;
}
