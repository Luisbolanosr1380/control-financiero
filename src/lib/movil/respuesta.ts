/**
 * AUROS EN EL TELÉFONO — forma de la respuesta. PURO (sin IO): lo usan el prompt, la ruta del chat, la pantalla y
 * el validador.
 *
 *  · Tarjetas: en el canal móvil Auros escribe cada cifra clave en una línea propia `[[cifra|Etiqueta|Valor|nota]]`
 *    y la pantalla la dibuja como tarjeta (en vez de una tabla). El valor es texto del modelo: la guarda de cifras
 *    de la ruta lo revisa igual que el resto de la respuesta.
 *  · «Ver detalle»: NO lo decide el modelo. Sale de la herramienta que se usó para responder (mapa de abajo), así
 *    el enlace siempre existe y respeta lo que el rol puede ver.
 *  · Lectura en voz alta: el mismo texto sin marcas ni Markdown.
 */
import { vistasResumen } from './secciones';
import type { Rol } from '../auth/roles';

export const MAX_PALABRAS_MOVIL = 80;
export const MAX_TARJETAS = 4;

export interface TarjetaCifra { etiqueta: string; valor: string; nota: string }
export interface RespuestaMovil { tarjetas: TarjetaCifra[]; texto: string }

const MARCA = /^[ \t]*\[\[cifra\|([^|\]\n]{1,60})\|([^|\]\n]{1,40})(?:\|([^\]\n]{0,120}))?\]\][ \t]*$/gim;

/** Separa las tarjetas del resto. Una marca mal formada se deja como texto (sin los corchetes) para no perder el dato. */
export function partirRespuesta(contenido: string): RespuestaMovil {
  const tarjetas: TarjetaCifra[] = [];
  let texto = contenido.replace(MARCA, (_m, e: string, v: string, n?: string) => {
    if (tarjetas.length >= MAX_TARJETAS) return `**${e.trim()}:** ${v.trim()}${n?.trim() ? ` (${n.trim()})` : ''}`;
    tarjetas.push({ etiqueta: e.trim(), valor: v.trim(), nota: (n ?? '').trim() });
    return '';
  });
  texto = texto.replace(/\[\[cifra\|([^\]\n]*)\]\]/gi, (_m, r: string) => r.split('|').map(x => x.trim()).filter(Boolean).join(': '));
  return { tarjetas, texto: texto.replace(/\n{3,}/g, '\n\n').trim() };
}

/** Lo que se lee en voz alta: tarjetas como «Etiqueta: valor» y el texto sin Markdown, enlaces ni tablas. */
export function textoParaVoz(contenido: string): string {
  const { tarjetas, texto } = partirRespuesta(contenido);
  const plano = texto
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*\|?[\s:|-]{3,}\|?\s*$/gm, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`#>|]/g, ' ')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\bQ\s?(\d[\d,]*(?:\.\d+)?)/g, '$1 quetzales')
    .replace(/\s+/g, ' ').trim();
  const cabeza = tarjetas.map(t => `${t.etiqueta}: ${t.valor.replace(/^Q\s?/, '')}${/^Q/.test(t.valor) ? ' quetzales' : ''}${t.nota ? `, ${t.nota}` : ''}.`).join(' ');
  return [cabeza, plano].filter(Boolean).join(' ').trim();
}

export interface EnlaceDetalle { href: string; etiqueta: string }

const COBRAR: EnlaceDetalle = { href: '/m/resumen/cobrar', etiqueta: 'Ver por cobrar' };
const FLUJO: EnlaceDetalle = { href: '/m/resumen/flujo', etiqueta: 'Ver flujo de caja' };
const HOY: EnlaceDetalle = { href: '/m/resumen', etiqueta: 'Ver resumen de hoy' };
const POR_FACTURAR: EnlaceDetalle = { href: '/por-facturar', etiqueta: 'Ver por facturar' };
const FACTURACION: EnlaceDetalle = { href: '/facturacion', etiqueta: 'Ver facturación' };
const GASTOS: EnlaceDetalle = { href: '/gastos', etiqueta: 'Ver gastos' };

/** Herramienta → pantalla donde está el detalle. Lo que no está acá no lleva «Ver detalle». */
export const DETALLE_POR_HERRAMIENTA: Record<string, EnlaceDetalle> = {
  resumenHoy: HOY, getMesEnCursoConReferencia: HOY,
  getPendientesCobro: COBRAR, getTopDeudores: COBRAR, getClientesEnRiesgo: COBRAR, promesasDePago: COBRAR, getGestionesCobro: COBRAR, seguimientoFactura: COBRAR,
  flujoProyectado: FLUJO, pagosDeLaSemana: FLUJO,
  porFacturarResumen: POR_FACTURAR, porFacturarCliente: POR_FACTURAR, detallesPendientes: POR_FACTURAR,
  atrasadosPorMes: { href: '/por-facturar/atrasados', etiqueta: 'Ver atrasados por mes' },
  enProceso: POR_FACTURAR,
  getKPIs: FACTURACION, getFacturadoPorPeriodo: FACTURACION, getReporteFacturacion: FACTURACION, getFacturasPorEstado: FACTURACION, getFacturasPorCliente: FACTURACION,
  getCobrosPorPeriodo: { href: '/cobros', etiqueta: 'Ver cobros' },
  gastosDelMes: GASTOS, gastosPorProveedor: GASTOS, gastosPorCC: GASTOS, cxpPendientes: GASTOS, cxpVencidas: GASTOS,
  factorajesVigentes: { href: '/factoraje', etiqueta: 'Ver factorajes' },
  paquetes: { href: '/paquetes', etiqueta: 'Ver paquetes' },
  metaDelMes: { href: '/meta', etiqueta: 'Ver la meta del mes' },
};

/** El enlace de la respuesta: el de la ÚLTIMA herramienta usada que tenga pantalla y que el rol pueda abrir. */
export function detalleDe(herramientas: readonly string[], rol: Rol | null | undefined): EnlaceDetalle | null {
  const vistas = vistasResumen(rol);
  for (const h of [...herramientas].reverse()) {
    const d = DETALLE_POR_HERRAMIENTA[h];
    if (!d) continue;
    if (d.href === '/m/resumen/flujo' && !vistas.includes('flujo')) continue;
    if (d.href.startsWith('/m/resumen') && vistas.length === 0) continue;
    if (d.href === '/meta' && rol !== 'admin' && rol !== 'contador') continue;
    return d;
  }
  return null;
}

/** Bloque del prompt cuando el chat viene del teléfono. */
export function instruccionesCanalMovil(puedeEnviar: boolean): string {
  return `

CANAL: TELÉFONO (esta conversación es desde la app del teléfono; estas reglas mandan sobre el formato de arriba):
- Respuesta CORTA: máximo ~${MAX_PALABRAS_MOVIL} palabras, salvo que el usuario pida más detalle ("explicame", "dame el detalle", "la lista completa"). La cifra va PRIMERO; después dos o tres líneas con lo que importa. Sin introducción ni cierre.
- NADA de tablas. Cada cifra clave (máximo ${MAX_TARJETAS}) va en una línea propia con este formato exacto, al principio de la respuesta:
  [[cifra|Etiqueta corta|Valor|nota breve opcional]]
  Ejemplo: [[cifra|Por cobrar|Q120,500.00|14 facturas · con IVA]]
  El valor es el número tal como lo devolvió la herramienta; la nota dice el rango, si lleva IVA o cuántos documentos. No repitas después en el texto las cifras que ya pusiste en tarjetas.
- Las reglas de fondo no cambian: el rango exacto, si el monto lleva IVA y los avisos de período en curso siguen yendo, pero en la nota de la tarjeta o en una línea breve.
- No escribas enlaces ni rutas: la pantalla agrega sola el botón «Ver detalle».
- El usuario puede estar dictando por voz: si una palabra parece mal transcrita (un nombre, un número de factura), confirmá lo que entendiste antes de asumir.${puedeEnviar ? `

MENSAJES AL EQUIPO (prepararMensaje):
- Cuando el usuario pida escribirle, preguntarle o avisarle a alguien del equipo ("mandale a Roberto…", "preguntale a cobros…"), llamá prepararMensaje. Eso SOLO arma un borrador: vos NUNCA enviás. El usuario lo revisa en una tarjeta y lo manda él con «Enviar».
- En "para" van los nombres tal como los dijo (o el equipo: "cobros", "contabilidad"). Nunca inventes ni pidas direcciones de correo. Solo se puede escribir a usuarios internos de la plataforma: si pide escribirle a un cliente o a alguien de afuera, decile que eso no se puede desde acá.
- Redactá el cuerpo en primera persona del usuario, breve, con la pregunta o el pedido concreto. Si el usuario dictó el texto, respetalo.
- Si el mensaje menciona una cifra ("¿por qué solo llevamos esto facturado?"), consultá primero la herramienta que da esa cifra y pasala en adjuntar_contexto.nota. Si menciona una factura, pasá su número en adjuntar_contexto.factura.
- Si prepararMensaje devuelve destinatario_ambiguo, preguntá cuál de las opciones. Si devuelve otro motivo, explicalo en una línea. En ningún caso digas que el mensaje se envió.
- Después de armar el borrador respondé una sola línea ("Te dejé el borrador para Roberto; revisalo y tocá Enviar."), sin repetir el texto.` : `
- Si el usuario pide mandarle un mensaje o un correo a alguien, decile que su usuario no tiene habilitado enviar mensajes desde Auros y que un admin lo activa en Admin › Usuarios. No ofrezcas enviarlo vos.`}`;
}
