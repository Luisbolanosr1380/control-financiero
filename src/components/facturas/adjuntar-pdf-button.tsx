'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { I } from '@/components/common/icons';
import { subirAdjuntoFactura } from '@/lib/facturas/subir-adjunto';

const MAX_BYTES = 15 * 1024 * 1024;
const TIPOS = 'application/pdf,image/jpeg,image/png,image/webp';

/** «Adjuntar PDF» / «Reemplazar» en el detalle de una factura ya registrada. */
export function AdjuntarPdfButton({ facturaId, reemplazar }: { facturaId: string; reemplazar?: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);

  const elegido = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_BYTES) { toast.error('El archivo pesa más de 15 MB.'); return; }
    if (!TIPOS.split(',').includes(file.type)) { toast.error('Solo PDF o imagen (JPG, PNG, WebP).'); return; }
    setSubiendo(true);
    const fallo = await subirAdjuntoFactura(facturaId, file);
    setSubiendo(false);
    if (input.current) input.current.value = '';
    if (fallo) { toast.error(`No se pudo adjuntar: ${fallo}`); return; }
    toast.success('Documento adjuntado');
    router.refresh();
  };

  return (
    <>
      <input ref={input} type="file" accept={TIPOS} hidden onChange={e => elegido(e.target.files?.[0])} />
      <button type="button" className={reemplazar ? 'btn btn-ghost' : 'btn btn-secondary'}
        disabled={subiendo} onClick={() => input.current?.click()}>
        <I.Paperclip size={13} /> {subiendo ? 'Subiendo…' : reemplazar ? 'Reemplazar' : 'Adjuntar PDF'}
      </button>
    </>
  );
}
