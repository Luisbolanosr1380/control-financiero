/**
 * ANULAR O REFACTURAR LIBERA EL DETALLE (044) — orquestación en el servidor.
 *
 * `liberarFactura` corre DESPUÉS de que la factura quedó ANULADO / REFACTURADO:
 *   1. RPC facturacion_agenda_liberar_factura: pruebas, expedientes, renglones, consumos de paquete y detalle, en UNA
 *      transacción. Los procesos vuelven a Por facturar y el detalle queda «anulado por factura N». Idempotente.
 *   2. Aviso a la Agenda (avisarLiberacionAgenda): cobro PENDIENTE sin número, con siActualizadoEn. Un 409, la falta de
 *      llave o FACTURAR_WRITEBACK apagado NO deshacen la liberación: quedan como conflicto / omitido y la pantalla lo dice.
 *   3. Correo a la lista de facturación (app_config.avisos_anulacion_factura; vacía = los admins). Si falla, la anulación
 *      y la liberación quedan hechas y el resultado dice «aviso no enviado». Al cliente NUNCA se le escribe.
 *   4. Evento factura_anulada / factura_refacturada en la bitácora de cobranza del cliente.
 *
 * Una factura que no viene de la Agenda (sin pruebas ligadas) no libera nada: sin correo y sin evento.
 */
import { supabase } from '@/lib/supabase/client';
import { empresaConfig } from '@/lib/config/empresa';
import { enviarCorreo } from '@/lib/correo/resend';
import type { AgendaApi } from '@/lib/facturacion-agenda/agenda-api';
import { AVISO_AGENDA_VACIO, CLAVE_AVISOS_ANULACION, comentarioBitacora, correoAnulacion, correosDeConfig, huboLiberacion, parseLiberacionRpc, type AvisoAgendaLiberacion, type ResultadoLiberacion } from '@/lib/facturacion-agenda/liberacion';
import { avisarLiberacionAgenda } from './facturacion-agenda';
import { registrarEventoAutomatico } from './cobranza';
import { anularFactura, type AnularFacturaResult, type MotivoAnulacion } from './facturas';
import { writeSource } from '../config/data-source';

export interface OpcionesLiberar {
  /** «Refacturación — se factura en enero». Si no viene, se toma de la nota de anulación de la factura. */
  motivo?: string;
  /** Cliente del API de la Agenda (pruebas). `null` = no avisar (queda omitido). Sin definir: el del deploy. */
  api?: AgendaApi | null;
  /** A quién avisar (pruebas). Sin definir: app_config.avisos_anulacion_factura o, si está vacía, los admins. */
  destinatarios?: string[];
  /** Base pública del deploy para los enlaces del correo (por defecto APP_URL). */
  baseUrl?: string;
}

export type LiberarResult =
  | { ok: true; /** null = la factura no tenía procesos de la Agenda por liberar */ liberacion: ResultadoLiberacion | null }
  | { ok: false; error: string; /** falta la migración 044 en esta base */ sinMigracion?: boolean };

const noExiste = (e: { code?: string; message: string }): boolean => e.code === 'PGRST202' || e.code === '42883' || /could not find the function|function .* does not exist|schema cache/i.test(e.message);

/**
 * A quién se le avisa: la lista de app_config (clave avisos_anulacion_factura) y, si está vacía o no existe, los
 * administradores de la empresa de este deploy (Clerk). Nunca lanza: sin lista y sin Clerk devuelve [].
 */
export async function destinatariosAvisoAnulacion(): Promise<string[]> {
  try {
    const sb = supabase();
    if (sb) {
      const { data } = await sb.from('app_config').select('valor').eq('clave', CLAVE_AVISOS_ANULACION).maybeSingle();
      const lista = correosDeConfig((data as { valor?: unknown } | null)?.valor);
      if (lista.length) return lista;
    }
  } catch { /* sin app_config: los admins */ }
  try {
    const { listarUsuarios } = await import('@/lib/auth/usuarios-clerk');
    const slug = empresaConfig().slug;
    return [...new Set((await listarUsuarios()).filter(u => u.tipo === 'usuario' && !u.bloqueado && u.email && u.accesos.some(a => a.empresa_slug === slug && a.rol === 'admin')).map(u => u.email.toLowerCase()))];
  } catch (e) { console.error('destinatariosAvisoAnulacion:', e instanceof Error ? e.message.slice(0, 120) : String(e)); return []; }
}

/** Motivo de la última nota «[Anulado 2026-12-14: Refacturación — …]» de la factura ('' si no hay). */
export const motivoDeNota = (observaciones: string | null | undefined): string => {
  const notas = String(observaciones ?? '').split('\n').map(l => l.trim().match(/^\[(?:Anulado|Refacturado) \d{4}-\d{2}-\d{2}(?:: (.*))?\]$/)).filter((m): m is RegExpMatchArray => !!m);
  return (notas[notas.length - 1]?.[1] ?? '').trim();
};

export async function liberarFactura(noFactura: string, actor: string, opts: OpcionesLiberar = {}): Promise<LiberarResult> {
  const sb = supabase(); if (!sb) return { ok: false, error: 'Supabase no está configurado.' };
  const nf = String(noFactura ?? '').trim();
  if (!nf) return { ok: false, error: 'El número de factura es requerido.' };
  const { data: lineas } = await sb.from('facturas_clientes').select('airtable_id, total, observaciones').eq('no_factura', nf).order('total', { ascending: false }).limit(50);
  const filas = (lineas ?? []) as { airtable_id: string | null; total: number | string | null; observaciones: string | null }[];
  const motivo = (opts.motivo ?? '').trim() || motivoDeNota(filas.find(f => f.observaciones)?.observaciones);

  // 1 · liberar (transacción)
  const { data, error } = await sb.rpc('facturacion_agenda_liberar_factura', { p_actor: actor, p_no_factura: nf, p_motivo: motivo || null });
  if (error) {
    if (noExiste(error)) return { ok: false, sinMigracion: true, error: 'Falta la migración 044 en esta base: la factura quedó anulada pero sus procesos NO se liberaron.' };
    if (/FACTURA_VIVA/.test(error.message)) return { ok: false, error: `La factura ${nf} no está anulada ni refacturada: sus procesos no se liberan.` };
    if (/FACTURA_NO_EXISTE/.test(error.message)) return { ok: false, error: `No se encontró la factura ${nf}.` };
    return { ok: false, error: `No se pudieron liberar los procesos de la factura ${nf}: ${error.message}` };
  }
  const base = parseLiberacionRpc(data);
  if (!huboLiberacion(base)) return { ok: true, liberacion: null };

  // 2 · aviso a la Agenda (nunca lanza; un 409 / sin llave no deshace nada)
  let agenda: AvisoAgendaLiberacion;
  try { agenda = await avisarLiberacionAgenda(nf, actor, { api: opts.api }); }
  catch (e) { agenda = { ...AVISO_AGENDA_VACIO, pendientes: base.avisar.length, noRequiere: base.noRequiere, detalle: e instanceof Error ? e.message : String(e) }; }

  // 3 · correo a la lista de facturación (no bloquea)
  let cliente = '', nit = base.nits[0] ?? '';
  if (base.clienteUuid) {
    const { data: c } = await sb.from('clientes').select('nombre_empresa, nit').eq('id', base.clienteUuid).maybeSingle();
    cliente = String((c as { nombre_empresa?: string } | null)?.nombre_empresa ?? '').trim();
    nit = nit || String((c as { nit?: string } | null)?.nit ?? '').trim();
  }
  const correo: ResultadoLiberacion['correo'] = { estado: 'no_enviado', detalle: '', destinatarios: [] };
  try {
    const para = opts.destinatarios ?? await destinatariosAvisoAnulacion();
    correo.destinatarios = para;
    if (!para.length) { correo.estado = 'sin_destinatarios'; correo.detalle = 'No hay correos en avisos_anulacion_factura ni administradores con correo.'; }
    else {
      const baseUrl = (opts.baseUrl ?? String(process.env.APP_URL ?? '').split(',')[0]).trim().replace(/\/$/, '');
      const emp = empresaConfig();
      const c = correoAnulacion({
        noFactura: nf, estadoFactura: base.estadoFactura, cliente: cliente || (nit ? `NIT ${nit}` : 'Cliente'), nit, actor, motivo,
        pruebas: base.pruebas, expedientes: base.expedientes, monto: base.monto, detalles: base.detalles, consumosRevertidos: base.consumosRevertidos, agenda,
        linkPorFacturar: baseUrl && nit ? `${baseUrl}/por-facturar/${encodeURIComponent('n-' + nit)}` : '',
        linkFactura: baseUrl && filas[0]?.airtable_id ? `${baseUrl}/facturacion/${filas[0].airtable_id}` : '',
        emisor: emp.nombre,
      });
      const r = await enviarCorreo({ para, asunto: c.asunto, html: c.html, texto: c.texto, respuestaA: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(actor) ? actor : undefined });
      if (r.ok) correo.estado = 'enviado'; else correo.detalle = r.error;
    }
  } catch (e) { correo.estado = 'no_enviado'; correo.detalle = e instanceof Error ? e.message : String(e); }

  // 4 · bitácora de cobranza del cliente (fail-soft)
  const parcial = { ...base, agenda };
  const eventoId = await registrarEventoAutomatico({ uuid: base.clienteUuid, noFactura: nf }, {
    tipo: base.estadoFactura === 'REFACTURADO' ? 'factura_refacturada' : 'factura_anulada', facturas: [nf], actor,
    monto: Math.round(filas.reduce((s, f) => s + Number(f.total ?? 0), 0) * 100) / 100,
    comentario: comentarioBitacora(parcial, motivo),
    datos: {
      motivo, pruebas: base.pruebas, expedientes: base.expedientes, montoSinIva: base.monto, consumosRevertidos: base.consumosRevertidos,
      detalles: base.detalles.map(d => ({ id: d.id, correlativo: d.correlativo, cerrado: d.cerrado, enviadoAlCliente: d.enviadoAlCliente })),
      agenda: { confirmados: agenda.confirmados, pendientes: agenda.pendientes, conflictos: agenda.conflictos, errores: agenda.errores, omitidos: agenda.omitidos, noRequiere: agenda.noRequiere },
      correo: { estado: correo.estado, destinatarios: correo.destinatarios.length }, facturaId: filas[0]?.airtable_id ?? null,
    },
  });

  const { avisar: _a, noRequiere: _n, ...resto } = base; void _a; void _n;
  return { ok: true, liberacion: { ...resto, agenda, correo, eventoId } };
}

/** «Reintentar aviso a la Agenda»: vuelve a leer cada expediente liberado sin confirmar y reenvía el PENDIENTE. */
export async function reintentarAvisoLiberacion(noFactura: string, actor: string, opts: { api?: AgendaApi | null } = {}): Promise<AvisoAgendaLiberacion> {
  return avisarLiberacionAgenda(String(noFactura ?? '').trim(), actor, { api: opts.api, releerAntes: true });
}

/** Quién anula (queda en la liberación, la bitácora y el correo) y opciones de la liberación (pruebas). */
export interface OpcionesAnular { actor?: string; liberar?: OpcionesLiberar }

/**
 * ANULAR O REFACTURAR LIBERA EL DETALLE (decisión del CFO, 14-dic-2026: siempre, igual para los dos). Anula la factura
 * (anularFactura: mismas reglas de siempre, incluido el bloqueo por cobros activos) y, con TODAS sus líneas ya en
 * ANULADO / REFACTURADO, libera: las pruebas y los expedientes de la Agenda vuelven a Por facturar, el detalle se
 * cierra, se le avisa a la Agenda y sale el correo. Nada de esto deshace la anulación: si la liberación falla, la
 * factura queda anulada (`liberacionError`) y se reintenta desde su pantalla («Liberar procesos»).
 */
export async function anularFacturaYLiberar(noFactura: string, motivo?: string, motivoTipo?: MotivoAnulacion, opts: OpcionesAnular = {}): Promise<AnularFacturaResult> {
  const r = await anularFactura(noFactura, motivo, motivoTipo);
  if (!r.ok || writeSource('facturacion') !== 'supabase') return r;
  try {
    const lib = await liberarFactura(r.noFactura, opts.actor ?? 'sistema', { ...opts.liberar });
    return lib.ok ? { ...r, liberacion: lib.liberacion } : { ...r, liberacionError: lib.error };
  } catch (err) {
    console.error('Error liberando los procesos de la factura anulada:', err);
    return { ...r, liberacionError: err instanceof Error ? err.message : String(err) };
  }
}
