/**
 * ANULAR O REFACTURAR LIBERA EL DETALLE (044) — PURO (sin IO).
 *
 * Al anular o refacturar una factura de la Agenda: sus pruebas y expedientes vuelven a Por facturar, su detalle se
 * cierra («anulado por factura N») y a la Agenda se le avisa que el cobro volvió a PENDIENTE. Acá viven los tipos del
 * resultado, los textos de pantalla (línea del modal, toast) y el correo de aviso (HTML sin recursos externos).
 */

/** Aviso a la Agenda por expediente (facturacion_expediente.liberacion_estado). */
export type LiberacionEstado = 'pendiente' | 'confirmado' | 'conflicto' | 'error' | 'omitido' | 'no_requiere';
export const ETIQUETA_LIBERACION: Record<LiberacionEstado, string> = {
  pendiente: 'Falta avisarle a la Agenda',
  confirmado: 'La Agenda confirmó PENDIENTE',
  conflicto: 'La Agenda cambió el expediente (409): se volvió a leer, reintentá el aviso',
  error: 'La Agenda rechazó el aviso',
  omitido: 'Sin avisar a la Agenda: actualizá el cobro en la Agenda',
  no_requiere: 'La Agenda ya lo tenía pendiente',
};

export interface AvisoAgendaLiberacion { confirmados: number; pendientes: number; conflictos: number; errores: number; omitidos: number; noRequiere: number; detalle: string }
export const AVISO_AGENDA_VACIO: AvisoAgendaLiberacion = { confirmados: 0, pendientes: 0, conflictos: 0, errores: 0, omitidos: 0, noRequiere: 0, detalle: '' };
/** Expedientes que la Agenda todavía NO confirmó como PENDIENTE (si ella sigue diciendo FACTURADO, el próximo sync los saca de la cola). */
export const sinConfirmarAgenda = (a: AvisoAgendaLiberacion): number => a.pendientes + a.conflictos + a.errores + a.omitidos;

export function contarLiberacion(estados: readonly (string | null | undefined)[]): AvisoAgendaLiberacion {
  const a = { ...AVISO_AGENDA_VACIO };
  for (const e of estados) {
    if (e === 'confirmado') a.confirmados++; else if (e === 'pendiente') a.pendientes++; else if (e === 'conflicto') a.conflictos++;
    else if (e === 'error') a.errores++; else if (e === 'omitido') a.omitidos++; else if (e === 'no_requiere') a.noRequiere++;
  }
  return a;
}

export interface DetalleLiberado { id: string; correlativo: string; estadoAnterior: string; /** quedó «anulado por factura» (todas sus pruebas liberadas) */ cerrado: boolean; /** ya se le había enviado al cliente (link, correo o «marcar como enviada») */ enviadoAlCliente: boolean; aprobadoPor: string; aprobadaEn: string | null; total: number; pruebas: number }

export type EstadoCorreoAviso = 'enviado' | 'no_enviado' | 'sin_destinatarios';

export interface ResultadoLiberacion {
  noFactura: string; estadoFactura: 'ANULADO' | 'REFACTURADO'; clienteUuid: string | null; nits: string[];
  /** pruebas (componentes) y procesos (expedientes) liberados; monto sin IVA de los renglones de la factura */
  pruebas: number; expedientes: number; monto: number;
  detalles: DetalleLiberado[]; consumosRevertidos: number; liberadoEn: string | null;
  agenda: AvisoAgendaLiberacion;
  correo: { estado: EstadoCorreoAviso; detalle: string; destinatarios: string[] };
  /** evento en la bitácora de cobranza del cliente (null si no se pudo registrar) */
  eventoId: string | null;
}

/** ¿La factura tenía algo de la Agenda que liberar? (false = factura manual, o ya estaba liberada) */
export const huboLiberacion = (r: Pick<ResultadoLiberacion, 'pruebas' | 'expedientes' | 'detalles'>): boolean => r.pruebas > 0 || r.expedientes > 0 || r.detalles.some(d => d.cerrado);

const num = (v: unknown): number => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0; };
const txt = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

/** Respuesta de la RPC facturacion_agenda_liberar_factura → resultado (sin el aviso a la Agenda ni el correo, que van después). */
export function parseLiberacionRpc(data: unknown): Omit<ResultadoLiberacion, 'agenda' | 'correo' | 'eventoId'> & { avisar: string[]; noRequiere: number } {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const dets = Array.isArray(d.detalles) ? d.detalles as Record<string, unknown>[] : [];
  return {
    noFactura: txt(d.no_factura), estadoFactura: txt(d.estado_factura) === 'REFACTURADO' ? 'REFACTURADO' : 'ANULADO', clienteUuid: d.cliente_id ? txt(d.cliente_id) : null,
    nits: Array.isArray(d.nits) ? d.nits.map(txt).filter(Boolean) : [],
    pruebas: num(d.pruebas), expedientes: num(d.expedientes), monto: Math.round(num(d.monto) * 100) / 100,
    detalles: dets.map(x => ({ id: txt(x.id), correlativo: txt(x.correlativo), estadoAnterior: txt(x.estado_anterior), cerrado: x.cerrado === true, enviadoAlCliente: x.enviado_al_cliente === true, aprobadoPor: txt(x.aprobado_por), aprobadaEn: x.aprobada_en ? txt(x.aprobada_en) : null, total: num(x.total), pruebas: num(x.pruebas) })),
    consumosRevertidos: num(d.consumos_revertidos), liberadoEn: d.liberado_en ? txt(d.liberado_en) : null,
    avisar: Array.isArray(d.avisar) ? d.avisar.map(txt).filter(Boolean) : [], noRequiere: num(d.no_requiere),
  };
}

const pl = (n: number, uno: string, varios: string): string => `${n} ${n === 1 ? uno : varios}`;

/** Modal de anular / refacturar, antes de confirmar. */
export const lineaPreviaLiberacion = (procesos: number, pruebas: number, detalles: number): string =>
  `Se ${procesos === 1 ? 'liberará' : 'liberarán'} ${pl(procesos, 'proceso', 'procesos')} (${pl(pruebas, 'prueba', 'pruebas')}) de ${detalles} detalle(s). ${procesos === 1 ? 'Volverá' : 'Volverán'} a Por facturar.`;

/** «7 confirmados · 2 pendientes · 1 omitido» (solo lo que hay). */
export function textoAvisoAgenda(a: AvisoAgendaLiberacion): string {
  const partes: string[] = [];
  if (a.confirmados) partes.push(pl(a.confirmados, 'confirmado', 'confirmados'));
  if (a.pendientes) partes.push(pl(a.pendientes, 'pendiente', 'pendientes'));
  if (a.conflictos) partes.push(pl(a.conflictos, 'en conflicto', 'en conflicto'));
  if (a.errores) partes.push(pl(a.errores, 'con error', 'con error'));
  if (a.omitidos) partes.push(pl(a.omitidos, 'omitido', 'omitidos'));
  if (a.noRequiere) partes.push(`${a.noRequiere} que la Agenda ya tenía pendiente${a.noRequiere === 1 ? '' : 's'}`);
  return partes.join(' · ') || 'nada que avisar';
}

export const textoCorreoAviso = (c: ResultadoLiberacion['correo']): string =>
  c.estado === 'enviado' ? `aviso enviado a ${pl(c.destinatarios.length, 'correo', 'correos')}` : c.estado === 'sin_destinatarios' ? 'aviso no enviado (no hay a quién avisar)' : `aviso no enviado${c.detalle ? ` (${c.detalle})` : ''}`;

/** Toast después de anular: qué se liberó, cómo quedó la Agenda y si salió el correo. */
export function resumenLiberacion(r: ResultadoLiberacion): { texto: string; atencion: boolean } {
  const cerrados = r.detalles.filter(d => d.cerrado).map(d => d.correlativo);
  const falta = sinConfirmarAgenda(r.agenda);
  const partes = [
    `Se ${r.expedientes === 1 ? 'liberó' : 'liberaron'} ${pl(r.expedientes, 'proceso', 'procesos')} (${pl(r.pruebas, 'prueba', 'pruebas')})${cerrados.length ? ` y se cerró ${cerrados.join(', ')}` : ''}: ya están en Por facturar.`,
    `Agenda: ${textoAvisoAgenda(r.agenda)}.${r.agenda.omitidos ? ' Actualizá el cobro en la Agenda.' : falta ? ' Hasta que la Agenda confirme, el próximo sync puede sacarlos de la cola.' : ''}`,
    `Correo: ${textoCorreoAviso(r.correo)}.`,
  ];
  if (r.consumosRevertidos) partes.splice(1, 0, `${pl(r.consumosRevertidos, 'unidad volvió', 'unidades volvieron')} al paquete prepagado.`);
  return { texto: partes.join(' '), atencion: falta > 0 || r.correo.estado !== 'enviado' };
}

/** Comentario del evento en la bitácora de cobranza del cliente. */
export function comentarioBitacora(r: Pick<ResultadoLiberacion, 'noFactura' | 'estadoFactura' | 'pruebas' | 'expedientes' | 'detalles' | 'agenda'>, motivo: string): string {
  const cerrados = r.detalles.filter(d => d.cerrado).map(d => d.correlativo);
  return `Factura ${r.noFactura} ${r.estadoFactura === 'REFACTURADO' ? 'refacturada' : 'anulada'}${motivo ? `: ${motivo}` : ''} · ${pl(r.expedientes, 'proceso', 'procesos')} (${pl(r.pruebas, 'prueba', 'pruebas')}) volvieron a Por facturar${cerrados.length ? ` · detalle ${cerrados.join(', ')} cerrado` : ''} · Agenda: ${textoAvisoAgenda(r.agenda)}`;
}

// ── Correo de aviso ─────────────────────────────────────────────────────────────────────────────

export interface DatosCorreoAnulacion {
  noFactura: string; estadoFactura: 'ANULADO' | 'REFACTURADO'; cliente: string; nit: string;
  /** quién anuló y con qué motivo («Refacturación — se factura en enero») */
  actor: string; motivo: string;
  pruebas: number; expedientes: number; monto: number;
  detalles: DetalleLiberado[]; consumosRevertidos: number; agenda: AvisoAgendaLiberacion;
  /** enlace a Por facturar de ese cliente ('' si no hay base pública) */
  linkPorFacturar: string; linkFactura: string; emisor: string;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const Q = (n: number): string => 'Q' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const AVISO_DETALLE_ENVIADO = 'Este detalle ya se le había enviado al cliente: avisale que se reemplaza';

export function correoAnulacion(d: DatosCorreoAnulacion): { asunto: string; html: string; texto: string } {
  const accion = d.estadoFactura === 'REFACTURADO' ? 'refacturada' : 'anulada';
  const cerrados = d.detalles.filter(x => x.cerrado);
  const enviados = cerrados.filter(x => x.enviadoAlCliente);
  const falta = sinConfirmarAgenda(d.agenda);
  const asunto = `Factura ${d.noFactura} ${accion} · ${d.cliente}: ${pl(d.expedientes, 'proceso vuelve', 'procesos vuelven')} a Por facturar`;
  const filas: Array<[string, string]> = [
    ['Factura', `${d.noFactura} (${d.estadoFactura})`],
    ['Cliente', `${d.cliente}${d.nit ? ` · NIT ${d.nit}` : ''}`],
    [d.estadoFactura === 'REFACTURADO' ? 'Refacturó' : 'Anuló', d.actor || 'sistema'],
    ['Motivo', d.motivo || 'sin motivo'],
    ['Liberado', `${pl(d.expedientes, 'proceso', 'procesos')} (${pl(d.pruebas, 'prueba', 'pruebas')}) · ${Q(d.monto)} sin IVA`],
    ['Detalle cerrado', cerrados.length ? cerrados.map(x => `${x.correlativo}${x.aprobadoPor ? ` (lo aprobó ${x.aprobadoPor})` : ''}`).join(', ') : 'ninguno'],
    ['Aviso a la Agenda', `${textoAvisoAgenda(d.agenda)}${d.agenda.omitidos ? ' · actualizá el cobro en la Agenda' : falta ? ' · falta confirmar: reintentá el aviso desde la factura' : ''}`],
  ];
  if (d.consumosRevertidos) filas.push(['Paquete prepagado', `${pl(d.consumosRevertidos, 'unidad volvió', 'unidades volvieron')} al paquete`]);
  const siguiente = 'Qué sigue: armar un detalle nuevo con esos procesos, que el cliente lo apruebe y facturar otra vez. El detalle viejo no se reusa.';
  const alerta = enviados.length ? `${AVISO_DETALLE_ENVIADO} (${enviados.map(x => x.correlativo).join(', ')}).` : '';
  const texto = [
    `La factura ${d.noFactura} de ${d.cliente} fue ${accion}.`, '',
    ...filas.map(([k, v]) => `${k}: ${v}`), '',
    ...(alerta ? [alerta, ''] : []),
    siguiente,
    ...(d.linkPorFacturar ? ['', `Por facturar de ${d.cliente}: ${d.linkPorFacturar}`] : []),
    ...(d.linkFactura ? [`Factura ${accion}: ${d.linkFactura}`] : []),
    '', d.emisor,
  ].join('\n');
  const html = `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f6f4ef;font-family:Georgia,'Times New Roman',serif;color:#1c1a17">
<div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e3ded3;border-radius:8px;padding:24px 28px">
<div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#7a7265">${esc(d.emisor)} · Facturación</div>
<h1 style="font-size:19px;margin:8px 0 14px;font-weight:600">Factura ${esc(d.noFactura)} ${accion}</h1>
<p style="font-size:14px;line-height:1.55;margin:0 0 14px">Sus procesos volvieron a <strong>Por facturar</strong> y su detalle quedó cerrado.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13.5px;line-height:1.5">
${filas.map(([k, v]) => `<tr><td style="padding:6px 10px 6px 0;color:#7a7265;vertical-align:top;white-space:nowrap;border-bottom:1px solid #eee9df">${esc(k)}</td><td style="padding:6px 0;border-bottom:1px solid #eee9df">${esc(v)}</td></tr>`).join('\n')}
</table>
${alerta ? `<p data-detalle-enviado style="font-size:13.5px;line-height:1.5;margin:16px 0 0;padding:10px 12px;border:1px solid #8a2d2d;border-radius:6px;background:#f5e2dd"><strong>${esc(alerta)}</strong> Al cliente no se le escribió nada.</p>` : ''}
<p style="font-size:13.5px;line-height:1.55;margin:16px 0 0">${esc(siguiente)}</p>
${d.linkPorFacturar ? `<p style="margin:18px 0 0"><a href="${esc(d.linkPorFacturar)}" style="display:inline-block;padding:9px 16px;background:#1c1a17;color:#ffffff;text-decoration:none;border-radius:6px;font-size:13.5px">Ver Por facturar de ${esc(d.cliente)}</a></p>` : ''}
${d.linkFactura ? `<p style="font-size:12.5px;margin:12px 0 0"><a href="${esc(d.linkFactura)}" style="color:#7a7265">Ver la factura ${accion}</a></p>` : ''}
</div></body></html>`;
  return { asunto, html, texto };
}

/** Lista de correos de la fila de app_config ({"correos": [...]}); cualquier otra forma = lista vacía (→ los admins). */
export const CLAVE_AVISOS_ANULACION = 'avisos_anulacion_factura';
export function correosDeConfig(valor: unknown): string[] {
  const xs = valor && typeof valor === 'object' && Array.isArray((valor as { correos?: unknown }).correos) ? (valor as { correos: unknown[] }).correos : [];
  return [...new Set(xs.map(x => String(x ?? '').trim().toLowerCase()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))];
}
