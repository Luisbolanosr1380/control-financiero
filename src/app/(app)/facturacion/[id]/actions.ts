'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { currentUser } from '@clerk/nextjs/server';
import {
  editarFacturaNoContable,
  type AnularFacturaResult,
  type EditarFacturaResult,
  type MotivoAnulacion,
  type CambiosFacturaPermitidos,
} from '@/lib/db/facturas';
import {
  crearNotaCredito,
  anularNotaCredito,
  aprobarNotaCredito,
  editarAutorizacionFelNC,
  type CrearNotaCreditoInput,
  type CrearNotaCreditoResult,
  type EditarAutorizacionFelResult,
  type AnularNCResult,
  type AprobarNCResult,
} from '@/lib/db/notas-credito';
import { autorizar } from '@/lib/auth/guard';
import {
  registrarCobro, anularCobro, anularCobroLegacy,
  type RegistrarCobroInput, type RegistrarCobroResult, type AnularCobroResult,
} from '@/lib/db/cobros';
import { notificarCobroAgenda } from '@/lib/db/facturacion-agenda';
import { anularFacturaYLiberar, liberarFactura, reintentarAvisoLiberacion } from '@/lib/db/liberar-factura';
import type { AvisoAgendaLiberacion, ResultadoLiberacion } from '@/lib/facturacion-agenda/liberacion';
import {
  uploadAttachment,
  CONSTANCIA_FIELD_ID,
  ATTACHMENT_MIME_ACCEPTED,
  ATTACHMENT_MAX_BYTES,
} from '@/lib/db/attachments';

export type AnularResult = AnularFacturaResult;
export type CobroResult = RegistrarCobroResult & {
  /** F-035.1: avisos no-fatales (ej. "constancia del componente #2 no se pudo subir"). */
  avisos?: string[];
};

function revalidarTodo() {
  revalidatePath('/facturacion');
  revalidatePath('/facturacion', 'layout');   // alcanza /facturacion/[id]
  revalidatePath('/dashboard');
  revalidatePath('/clientes');
  revalidatePath('/analitica');
  revalidatePath('/cobros');
  revalidatePath('/cobros/identificar');
  revalidatePath('/retenciones');
  revalidatePath('/notas-credito');           // F-045
}

/** 044: al liberar, los procesos vuelven a Por facturar y cambia el historial de cobranza del cliente. */
function revalidarLiberacion() {
  revalidatePath('/por-facturar');
  revalidatePath('/por-facturar', 'layout');
  revalidatePath('/cobranza', 'layout');
}

/** 044: base pública del deploy para los enlaces del correo de aviso (APP_URL si está; si no, el host de la petición). */
async function baseUrlPublica(): Promise<string> {
  const fija = String(process.env.APP_URL ?? '').split(',')[0].trim().replace(/\/$/, '');
  if (/^https?:\/\//.test(fija)) return fija;
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export async function anularFacturaAction(
  noFactura: string,
  motivo?: string,
  motivoTipo?: MotivoAnulacion,
): Promise<AnularResult> {
  const permiso = await autorizar('anular');
  if (!permiso.ok) return { ok: false, noFactura, recordsActualizados: 0, recordsTotal: 0, error: permiso.error };
  // 044: anular o refacturar libera el detalle (procesos de vuelta en Por facturar, aviso a la Agenda y correo).
  const result = await anularFacturaYLiberar(noFactura, motivo, motivoTipo, { actor: permiso.email, liberar: { baseUrl: await baseUrlPublica() } });
  if (result.ok || result.recordsActualizados > 0) { revalidarTodo(); revalidarLiberacion(); }
  return result;
}

/**
 * 044 · «Liberar procesos» de una factura que YA está anulada o refacturada y todavía tiene procesos de la Agenda
 * ligados (anuladas antes de la 044, o una liberación que falló). La RPC rechaza una factura viva.
 */
export async function liberarProcesosFacturaAction(noFactura: string): Promise<{ ok: true; liberacion: ResultadoLiberacion | null } | { ok: false; error: string }> {
  const permiso = await autorizar('anular');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  const r = await liberarFactura(noFactura, permiso.email, { baseUrl: await baseUrlPublica() });
  if (!r.ok) return { ok: false, error: r.error };
  revalidarTodo(); revalidarLiberacion();
  return r;
}

/** 044 · «Reintentar aviso a la Agenda»: vuelve a leer los expedientes liberados sin confirmar y reenvía el PENDIENTE. */
export async function reintentarAvisoLiberacionAction(noFactura: string): Promise<{ ok: true; agenda: AvisoAgendaLiberacion } | { ok: false; error: string }> {
  const permiso = await autorizar('anular');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  const agenda = await reintentarAvisoLiberacion(noFactura, permiso.email);
  revalidarTodo(); revalidarLiberacion();
  return { ok: true, agenda };
}

/**
 * F-035.1: acepta FormData con el JSON del cobro + N archivos `constancia_<idx>`
 * para componentes de retención. Mismo patrón que crearFacturaAction usa para
 * el PDF de factura: registramos primero, después adjuntamos por separado para
 * que un upload caído no pierda el cobro.
 */
export async function registrarCobroAction(formData: FormData): Promise<CobroResult> {
  const permiso = await autorizar('registrar_cobro');
  if (!permiso.ok) return errorResult(permiso.error);
  const raw = formData.get('data');
  if (typeof raw !== 'string') {
    return { ...errorResult('Datos del cobro faltantes en el formulario.') };
  }
  let input: RegistrarCobroInput;
  try {
    input = JSON.parse(raw) as RegistrarCobroInput;
  } catch {
    return { ...errorResult('Datos del cobro inválidos.') };
  }

  const result = await registrarCobro(input);
  const avisos: string[] = [];

  // FACTURACIÓN AGENDA (brief §8): si la factura quedó COBRADA y cubre expedientes de la
  // Agenda, se empuja PAGADO con POST /lote (siActualizadoEn). Fail-soft: un error ahí no
  // deshace el cobro; queda en facturacion_log y en el estado del expediente.
  if (result.ok && result.estadoNuevo === 'COBRADO') {
    const push = await notificarCobroAgenda(result.noFactura, permiso.email);
    if (push.estado === 'conflicto' || push.estado === 'error') avisos.push(`Agenda: ${push.detalle}`);
  }

  // Subir constancias (si las hay) — solo si los records se crearon ok.
  if (result.cobrosCreados > 0) {
    for (let i = 0; i < input.componentes.length; i++) {
      const file = formData.get(`constancia_${i}`);
      if (!(file instanceof File) || file.size === 0) continue;
      // Validación tipo + tamaño (espejo de lo que el modal valida cliente-side).
      if (!ATTACHMENT_MIME_ACCEPTED.includes(file.type as typeof ATTACHMENT_MIME_ACCEPTED[number])) {
        avisos.push(`Componente #${i + 1}: tipo de archivo no soportado (${file.type || 'desconocido'}).`);
        continue;
      }
      if (file.size > ATTACHMENT_MAX_BYTES) {
        avisos.push(`Componente #${i + 1}: archivo excede 15MB (${(file.size / 1024 / 1024).toFixed(1)}MB).`);
        continue;
      }
      const recordId = result.componentesRecordIds[i]?.[0];
      if (!recordId) {
        avisos.push(`Componente #${i + 1}: no se encontró record creado para subirle la constancia.`);
        continue;
      }
      try {
        const buf = await file.arrayBuffer();
        await uploadAttachment(recordId, CONSTANCIA_FIELD_ID, file.name, file.type, buf);
      } catch (err) {
        console.error(`Error subiendo constancia componente ${i}:`, err);
        avisos.push(`Componente #${i + 1}: cobro registrado pero la constancia no se pudo adjuntar (podés reintentar manualmente en Airtable).`);
      }
    }
  }

  if (result.ok || result.cobrosCreados > 0) revalidarTodo();
  return avisos.length > 0 ? { ...result, avisos } : result;
}

/* F-045: emitir nota de crédito desde el detalle de factura. */
export async function emitirNotaCreditoAction(input: CrearNotaCreditoInput): Promise<CrearNotaCreditoResult> {
  const permiso = await autorizar('anular');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  const user = await currentUser();
  const email = user?.emailAddresses?.[0]?.emailAddress ?? 'sistema';
  const result = await crearNotaCredito(input, email);
  if (result.ok) revalidarTodo();
  return result;
}

/* 013: setear/editar el número de autorización FEL de una NC (quien emite/edita NC). */
export async function editarAutorizacionFelNCAction(ncId: string, numero: string): Promise<EditarAutorizacionFelResult> {
  const permiso = await autorizar('anular');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  const result = await editarAutorizacionFelNC(ncId, numero);
  if (result.ok) revalidarTodo();
  return result;
}

/* F-045: aprobar una NC (solo admin). */
export async function aprobarNotaCreditoAction(ncId: string): Promise<AprobarNCResult> {
  const permiso = await autorizar('anular');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  // F-045: NC > Q5K requiere admin (regla de negocio sobre la base 'anular').
  const result = await aprobarNotaCredito(ncId, permiso.email || 'sistema', permiso.rol === 'admin');
  if (result.ok) revalidarTodo();
  return result;
}

/* F-045: anular una NC (revierte el saldo). */
export async function anularNotaCreditoAction(ncId: string, motivo: string): Promise<AnularNCResult> {
  const permiso = await autorizar('anular');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  const user = await currentUser();
  const email = user?.emailAddresses?.[0]?.emailAddress ?? 'sistema';
  const result = await anularNotaCredito(ncId, motivo, email);
  if (result.ok) revalidarTodo();
  return result;
}

/* F-044: editar campos NO-contables de una factura. */
export async function editarFacturaAction(
  facturaId: string,
  cambios: CambiosFacturaPermitidos,
): Promise<EditarFacturaResult> {
  const permiso = await autorizar('emitir_factura');
  if (!permiso.ok) return { ok: false, facturaId, recordsActualizados: 0, recordsTotal: 0, auditoriaPersistida: false, error: permiso.error };
  const user = await currentUser();
  const email = user?.emailAddresses?.[0]?.emailAddress ?? 'sistema';
  const result = await editarFacturaNoContable(facturaId, cambios, email);
  if (result.ok) revalidarTodo();
  return result;
}

/* F-036: anular un cobro por grupoId (o por recordId si es legacy). */
export async function anularCobroAction(
  grupoId: string,
  motivo: string,
): Promise<AnularCobroResult> {
  const permiso = await autorizar('anular');
  if (!permiso.ok) return { ok: false, grupoId, noFactura: '', cobrosAnulados: 0, saldoAnterior: 0, saldoNuevo: 0, estadoNuevo: '', error: permiso.error };
  const user = await currentUser();
  const email = user?.emailAddresses?.[0]?.emailAddress ?? 'sistema';
  const result = grupoId.startsWith('__legacy__')
    ? await anularCobroLegacy(grupoId.replace('__legacy__', ''), motivo, email)
    : await anularCobro(grupoId, motivo, email);
  if (result.ok) revalidarTodo();
  return result;
}

function errorResult(msg: string): RegistrarCobroResult {
  return {
    ok: false,
    noFactura: '',
    grupoId: '',
    totalCobrado: 0,
    saldoAnterior: 0,
    saldoNuevo: 0,
    estadoNuevo: '',
    cobrosCreados: 0,
    recordsActualizados: 0,
    desglose: { transferencia: 0, cheque: 0, efectivo: 0, tarjeta: 0, retencionIVA: 0, retencionISR: 0 },
    componentesRecordIds: [],
    error: msg,
  };
}
