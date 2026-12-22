import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { COOKIE_USO_MOVIL, DIAS_SIN_USO_MOVIL, sesionMovilVencida } from '@/lib/movil/secciones';

const isPublicRoute = createRouteMatcher([
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/no-acceso',
  '/api/cron(.*)',
  '/api/webhook(.*)',   // FACTURACIÓN AGENDA: avisos firmados por HMAC (la firma es la auth)
]);
// DETALLE DIGITAL (029): la página pública del cliente y su endpoint NO pasan por Clerk (ni handshake ni cookies):
// el link lleva su propio token (en el fragmento #) y la RPC valida todo. El layout raíz lee el header para no cargar
// ClerkProvider ni el service worker en esa página (nada de terceros).
const isRutaPublicaCliente = createRouteMatcher(['/aprobar-detalle(.*)', '/api/aprobar-detalle(.*)']);

const isMovil = createRouteMatcher(['/m', '/m/(.*)']);

const conClerk = clerkMiddleware(async (auth, req) => {
  if (!isPublicRoute(req)) {
    await auth.protect();
  }
  // AUROS MÓVIL (049): la app del teléfono vuelve a pedir el login si pasaron DIAS_SIN_USO_MOVIL días sin abrirla.
  // La marca de último uso es una cookie propia; al vencer se cierra la sesión de Clerk y se vuelve a entrar por /m.
  if (isMovil(req) && req.nextUrl.pathname !== '/m/sesion-vencida') {
    const ahora = Date.now();
    if (sesionMovilVencida(Number(req.cookies.get(COOKIE_USO_MOVIL)?.value), ahora)) {
      return NextResponse.redirect(new URL('/m/sesion-vencida', req.url));
    }
    const h = new Headers(req.headers); h.delete('x-ruta-publica'); h.set('x-ruta', req.nextUrl.pathname);
    const res = NextResponse.next({ request: { headers: h } });
    res.cookies.set(COOKIE_USO_MOVIL, String(ahora), { path: '/', httpOnly: true, sameSite: 'lax', secure: req.nextUrl.protocol === 'https:', maxAge: (DIAS_SIN_USO_MOVIL + 30) * 86_400 });
    return res;
  }
  // x-ruta-publica solo lo pone este middleware en /aprobar-detalle: si llega de afuera en otra ruta, se descarta.
  // x-ruta (033): la ruta pedida, para que el layout de la app limite al rol cobranza a sus pantallas; se pisa siempre.
  const h = new Headers(req.headers); h.delete('x-ruta-publica'); h.set('x-ruta', req.nextUrl.pathname);
  return NextResponse.next({ request: { headers: h } });
});

export default function middleware(req: NextRequest, ev: NextFetchEvent) {
  if (isRutaPublicaCliente(req)) {
    const h = new Headers(req.headers); h.set('x-ruta-publica', '1');
    return NextResponse.next({ request: { headers: h } });
  }
  return conClerk(req, ev);
}

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
};
