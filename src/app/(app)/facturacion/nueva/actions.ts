'use server';

import { autorizar, exigir } from '@/lib/auth/guard';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { createFactura } from '@/lib/db/facturas';
import { uploadAttachment, ADJUNTO_FIELD_ID, ATTACHMENT_MIME_ACCEPTED, ATTACHMENT_MIME_PDF } from '@/lib/db/attachments';
import { airtable, TABLES } from '@/lib/db/airtable';
import { F } from '@/lib/db/mappers';

export interface FacturaExisteResult {
  existe: boolean;
  datos?: { cliente: string; total: number; fecha: string; numLineas: number };
}

// Verificación puntual: ¿ya existe ese NO.FACTURA? (query filtrada, no trae todo)
export async function checkFacturaExiste(noFactura: string): Promise<FacturaExisteResult> {
  await exigir('ver');
  const nf = (noFactura ?? '').trim();
  if (!nf || !airtable) return { existe: false };

  try {
    const esc = nf.replace(/"/g, '\\"');
    const rows = await airtable(TABLES.FACTURAS)
      .select({ filterByFormula: `{${F.NO_FACTURA}} = "${esc}"`, maxRecords: 50 })
      .all();

    if (rows.length === 0) return { existe: false };

    const total = rows.reduce((s, r) => s + Number(r.fields[F.TOTAL] ?? 0), 0);
    const cliente = String(
      (rows[0].fields[F.RAZON_SOCIAL] as string[] | undefined)?.[0] ??
      (rows[0].fields[F.CLIENTE] as string[] | undefined)?.[0] ??
      '—',
    );
    const fecha = String(rows[0].fields[F.FECHA_EMISION] ?? '');

    return { existe: true, datos: { cliente, total, fecha, numLineas: rows.length } };
  } catch {
    // Si la verificación falla, no bloqueamos al usuario (el guardia de createFactura protege igual)
    return { existe: false };
  }
}

const schema = z.object({
  noFactura: z.string().trim().min(1, 'NO.FACTURA es requerido'),
  custId: z.string().min(1, 'Cliente es requerido'),
  fechaEmision: z.string().min(1, 'Fecha de emisión es requerida'),
  lineas: z.array(z.object({
    centroCostoId: z.string().min(1, 'Centro de costo requerido'),
    total: z.number().positive('Total debe ser mayor a 0'),
    iva: z.number().min(0, 'IVA inválido'),
  })).min(1, 'Se requiere al menos una línea'),
  // F-ETIQUETAS: metadata libre (sin efecto contable) — se aplican tras crear.
  etiquetas: z.array(z.string().trim().min(1)).max(20).optional(),
});

export type CrearFacturaResult =
  | { ok: true; noFactura: string; recordsCreados: number; pdfAdjuntado: boolean; aviso?: string; recordIdPrincipal?: string }
  | { ok: false; error: string; duplicado?: boolean };

export async function crearFacturaAction(formData: FormData): Promise<CrearFacturaResult> {
  const permiso = await autorizar('emitir_factura');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  const rawData = formData.get('data');
  if (typeof rawData !== 'string') return { ok: false, error: 'Datos faltantes en el formulario.' };

  let json: unknown;
  try { json = JSON.parse(rawData); } catch { return { ok: false, error: 'Datos del formulario inválidos.' }; }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map(i => i.message).join(' · ') };
  }

  // 1) Crear la factura (filas en Airtable)
  let creada;
  try {
    creada = await createFactura(parsed.data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg, duplicado: /ya existe/i.test(msg) };
  }
  revalidatePath('/facturacion');
  revalidatePath('/dashboard');
  revalidatePath('/clientes');
  revalidatePath('/analitica');
  revalidatePath('/cobros/identificar');

  // 2) Adjuntar PDF (opcional). Si falla, NO se pierde la factura ya creada.
  const pdf = formData.get('pdf');
  // F-ETIQUETAS: fail-soft — si fallan, la factura ya quedó creada (aviso).
  let avisoEtiquetas = '';
  if (parsed.data.etiquetas?.length && creada.recordIdPrincipal) {
    try {
      const { setEtiquetasDocumento } = await import('@/lib/db/etiquetas');
      await setEtiquetasDocumento('factura', creada.recordIdPrincipal, parsed.data.etiquetas);
    } catch (e) {
      avisoEtiquetas = ` Etiquetas no guardadas (${e instanceof Error ? e.message : 'error'}) — agregalas desde el detalle.`;
    }
  }

  if (pdf instanceof File && pdf.size > 0 && creada.recordIdPrincipal) {
    try {
      const buf = await pdf.arrayBuffer();
      // MÓVIL: el adjunto puede ser la foto de la factura (JPG/PNG/WebP), no solo el PDF.
      const tipo = (ATTACHMENT_MIME_ACCEPTED as readonly string[]).includes(pdf.type) ? pdf.type : ATTACHMENT_MIME_PDF;
      await uploadAttachment(creada.recordIdPrincipal, ADJUNTO_FIELD_ID, pdf.name || 'factura.pdf', tipo, buf);
      return { ok: true, noFactura: creada.noFactura, recordsCreados: creada.recordsCreados, recordIdPrincipal: creada.recordIdPrincipal, pdfAdjuntado: true, aviso: avisoEtiquetas || undefined };
    } catch (err) {
      console.error('Error adjuntando PDF a la factura:', err);
      return {
        ok: true,
        noFactura: creada.noFactura,
        recordsCreados: creada.recordsCreados,
        recordIdPrincipal: creada.recordIdPrincipal,
        pdfAdjuntado: false,
        aviso: 'Factura registrada, pero el PDF no se pudo adjuntar (podés reintentar más tarde).',
      };
    }
  }

  return { ok: true, noFactura: creada.noFactura, recordsCreados: creada.recordsCreados, recordIdPrincipal: creada.recordIdPrincipal, pdfAdjuntado: false, aviso: avisoEtiquetas || undefined };
}

// ── PDF de la factura: subida directa desde el navegador (8-dic-2026) ──────────────────────────
// El PDF ya no viaja dentro de crearFacturaAction: con el archivo en el FormData la función se
// quedaba esperando el cuerpo hasta el corte de 300 s (la factura se grababa recién al final).
// Ahora: 1) crearFacturaAction sin PDF · 2) prepararAdjuntoFacturaAction da una URL firmada ·
// 3) el navegador sube el archivo a Storage · 4) confirmarAdjuntoFacturaAction lo liga a la factura.

export async function prepararAdjuntoFacturaAction(recordId: string, filename: string, contentType: string):
  Promise<{ ok: true; signedUrl: string; path: string; nombre: string } | { ok: false; error: string }> {
  const permiso = await autorizar('emitir_factura');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(recordId ?? '')) return { ok: false, error: 'Factura inválida.' };
  if (!(ATTACHMENT_MIME_ACCEPTED as readonly string[]).includes(contentType)) return { ok: false, error: 'Tipo de archivo no permitido.' };
  try {
    const { prepararSubidaFirmada } = await import('@/lib/supabase/storage');
    const r = await prepararSubidaFirmada({ carpeta: 'facturas', recordAppId: recordId, filename: filename || 'factura.pdf' });
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function confirmarAdjuntoFacturaAction(recordId: string, path: string, nombre: string):
  Promise<{ ok: true } | { ok: false; error: string }> {
  const permiso = await autorizar('emitir_factura');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  // Solo se acepta un archivo dentro de la carpeta de ESA factura.
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(recordId ?? '') || !path?.startsWith(`facturas/${recordId}/`) || path.includes('..')) {
    return { ok: false, error: 'Ruta de adjunto inválida.' };
  }
  try {
    const { urlPublicaAdjuntoSiExiste } = await import('@/lib/supabase/storage');
    const url = await urlPublicaAdjuntoSiExiste(path);
    if (!url) return { ok: false, error: 'El archivo no llegó al almacenamiento.' };
    const { actualizarPorAppId } = await import('@/lib/supabase/writes');
    await actualizarPorAppId('facturas_clientes', recordId, { adjunto_url: url, adjunto_nombre: nombre });
    revalidatePath('/facturacion');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

