'use client';

import { prepararAdjuntoFacturaAction, confirmarAdjuntoFacturaAction } from '@/app/(app)/facturacion/nueva/actions';

/**
 * Sube el PDF (o la foto) de una factura directo del navegador a Storage con una URL firmada
 * y lo liga a la factura. Devuelve '' si salió bien, o el motivo si no.
 * Lo usan el alta de factura y el detalle («Adjuntar PDF»).
 */
export async function subirAdjuntoFactura(recordId: string, file: File): Promise<string> {
  try {
    const tipo = file.type || 'application/pdf';
    const prep = await prepararAdjuntoFacturaAction(recordId, file.name || 'factura.pdf', tipo);
    if (!prep.ok) return prep.error;
    const ctrl = new AbortController();
    const corte = setTimeout(() => ctrl.abort(), 90_000);
    let resp: Response;
    try {
      resp = await fetch(prep.signedUrl, {
        method: 'PUT',
        headers: { 'content-type': tipo, 'x-upsert': 'true', 'cache-control': 'max-age=3600' },
        body: file,
        signal: ctrl.signal,
      });
    } finally { clearTimeout(corte); }
    if (!resp.ok) return `almacenamiento respondió ${resp.status}`;
    const conf = await confirmarAdjuntoFacturaAction(recordId, prep.path, prep.nombre);
    return conf.ok ? '' : conf.error;
  } catch (e) {
    return e instanceof Error && e.name === 'AbortError' ? 'la subida tardó demasiado' : 'error de red';
  }
}
