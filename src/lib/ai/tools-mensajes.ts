/**
 * AUROS · `prepararMensaje` — arma el BORRADOR de un mensaje para alguien del equipo. NO ENVÍA.
 *
 * El borrador vuelve al chat como una tarjeta con «Enviar» y «Cancelar»; el envío lo hace solo ese botón, contra
 * POST /api/auros/mensajes (que valida sesión, permiso y destinatarios de nuevo). Este archivo no importa el módulo
 * que envía ni el de correo, y no escribe en la base: `scripts/validate-auros-movil.ts` lo comprueba.
 *
 * La herramienta se arma por pedido (necesita saber quién pregunta) y solo se le da al modelo cuando el chat viene
 * del teléfono y el usuario tiene el permiso `auros_enviar`.
 */
import { tool } from 'ai';
import { z } from 'zod';
import { getFacturas } from '@/lib/db/facturas';
import {
  MENSAJE_MOTIVO, resolverDestinatarios, validarTexto,
  type BorradorMensaje, type ContextoMensaje, type UsuarioInterno,
} from '@/lib/auros/mensajes-reglas';

const fmtQ = (n: number) => `Q${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** «factura 123 · Q4,000.00 · vencida hace 12 días», con el enlace a la factura. null si el número no existe. */
export async function contextoDeFactura(noFactura: string): Promise<ContextoMensaje | null> {
  const nf = noFactura.trim().toLowerCase();
  if (!nf) return null;
  const f = (await getFacturas()).find(i => (i.noFactura ?? '').trim().toLowerCase() === nf);
  if (!f) return null;
  const estado = f.status === 'anulado' ? 'anulada'
    : f.status === 'cobrado' || f.balance <= 0.005 ? 'cobrada'
    : f.vencida && f.dueAgo > 0 ? `vencida hace ${f.dueAgo} día${f.dueAgo === 1 ? '' : 's'}`
    : f.vencida ? 'vencida' : 'por cobrar';
  const saldo = f.balance > 0.005 && Math.abs(f.balance - f.total) > 0.005 ? ` · saldo ${fmtQ(f.balance)}` : '';
  return { texto: `factura ${f.noFactura} · ${fmtQ(f.total)}${saldo} · ${estado}`, url: `/facturacion/${encodeURIComponent(f.id)}` };
}

export interface CtxMensajes { remitenteNombre: string; directorio: () => Promise<UsuarioInterno[]> }

export function toolsMensajes(ctx: CtxMensajes) {
  return {
    prepararMensaje: tool({
      description:
        'Arma el BORRADOR de un mensaje para una o más personas del equipo (usuarios internos de la plataforma). NO ENVÍA NADA: ' +
        'el usuario ve una tarjeta con los destinatarios, el asunto y el texto, y él decide con el botón «Enviar». ' +
        'USAR cuando pidan "mandale a Roberto…", "preguntale a cobros qué pasó con la factura 123", "escribile a Andrea que…", "avisale a contabilidad…". ' +
        'En `para` van los NOMBRES tal como los dijo el usuario (o un equipo: "cobros", "contabilidad"); nunca direcciones de correo. ' +
        'Si el mensaje habla de una factura, pasá su número en adjuntar_contexto.factura: el sistema adjunta monto, estado y enlace reales. ' +
        'Si habla de una cifra que ya consultaste en esta conversación, ponela en adjuntar_contexto.nota tal cual la devolvió la herramienta. ' +
        'Si devuelve ok=false, NO hay borrador: decile al usuario el motivo (si es destinatario_ambiguo, preguntale cuál de las opciones).',
      parameters: z.object({
        para: z.array(z.string()).min(1).describe('Nombres de las personas o equipos, como los dijo el usuario. Ej. ["Roberto", "Andrea"] o ["cobros"].'),
        asunto: z.string().describe('Asunto corto del mensaje (menos de 80 caracteres).'),
        cuerpo: z.string().describe('El texto del mensaje, en primera persona del usuario, breve y claro. Sin saludos largos ni firma.'),
        adjuntar_contexto: z.object({
          factura: z.string().optional().describe('Número de factura del que habla el mensaje.'),
          nota: z.string().optional().describe('Una línea con el dato que da contexto, copiado de una herramienta. Ej. "Facturado del mes al 19-dic: Q120,000.00 sin IVA".'),
        }).optional(),
      }),
      execute: async ({ para, asunto, cuerpo, adjuntar_contexto }) => {
        const texto = validarTexto(asunto, cuerpo);
        if (!texto.ok) return { ok: false, motivo: texto.motivo, nota: MENSAJE_MOTIVO[texto.motivo] };
        const r = resolverDestinatarios(para, await ctx.directorio());
        if (!r.ok) {
          return {
            ok: false, motivo: r.motivo, termino: r.termino, ...(r.opciones ? { opciones: r.opciones } : {}),
            nota: `${MENSAJE_MOTIVO[r.motivo]}${r.termino ? ` («${r.termino}»)` : ''}${r.opciones ? ` Opciones: ${r.opciones.join(' · ')}. Preguntale al usuario cuál.` : ''} No se armó ningún borrador.`,
          };
        }
        let contexto: ContextoMensaje | null = null;
        let avisoContexto: string | undefined;
        if (adjuntar_contexto?.factura?.trim()) {
          contexto = await contextoDeFactura(adjuntar_contexto.factura);
          if (!contexto) avisoContexto = `No hay ninguna factura con el número ${adjuntar_contexto.factura.trim()}: el borrador va sin ese contexto. Decíselo al usuario.`;
        }
        if (!contexto && adjuntar_contexto?.nota?.trim()) contexto = { texto: adjuntar_contexto.nota.replace(/\s+/g, ' ').trim().slice(0, 300) };
        const borrador: BorradorMensaje = {
          para: r.destinatarios.map(d => ({ id: d.id, nombre: d.nombre, rol: d.rol })),
          asunto: texto.asunto, cuerpo: texto.cuerpo, contexto,
        };
        return {
          ok: true, enviado: false, borrador,
          ...(avisoContexto ? { aviso: avisoContexto } : {}),
          nota: `Borrador listo para ${borrador.para.map(p => p.nombre).join(', ')}. TODAVÍA NO SE ENVIÓ: el usuario lo ve en una tarjeta y lo manda él con «Enviar» (de parte de ${ctx.remitenteNombre}). Respondé en una línea que le dejaste el borrador para revisar; no repitas el texto ni digas que ya se envió.`,
        };
      },
    }),
  };
}
