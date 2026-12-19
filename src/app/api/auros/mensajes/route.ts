import { getSesion } from '@/lib/auth/guard';
import { enviarMensajeAuros, type PedidoEnvio } from '@/lib/auros/mensajes';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * AUROS · ENVIAR UN MENSAJE AL EQUIPO (048). La llama SOLO el botón «Enviar» de la tarjeta del borrador: el modelo
 * no tiene ninguna herramienta que llegue acá.
 *
 * Todo se valida de nuevo en el servidor (enviarMensajeAuros): sesión con rol en esta empresa, permiso por usuario
 * `auros_enviar`, destinatarios que sean usuarios internos activos (por id; una dirección o un id desconocido se
 * rechaza), textos y límite diario. Lo que venga del navegador no se da por bueno.
 */
export async function POST(req: Request) {
  const s = await getSesion();
  let pedido: PedidoEnvio;
  try { pedido = await req.json(); } catch { return Response.json({ ok: false, motivo: 'error', mensaje: 'Pedido inválido.' }, { status: 400 }); }
  if (!pedido || typeof pedido !== 'object') return Response.json({ ok: false, motivo: 'error', mensaje: 'Pedido inválido.' }, { status: 400 });
  try {
    const r = await enviarMensajeAuros(s.userId ? { email: s.email, nombre: s.nombre, rol: s.rol } : null, pedido);
    return Response.json(r, { status: r.ok ? 200 : r.estado });
  } catch (err) {
    console.error('Error en /api/auros/mensajes:', err instanceof Error ? err.message : String(err));
    return Response.json({ ok: false, motivo: 'error', mensaje: 'No se pudo enviar el mensaje.' }, { status: 500 });
  }
}
