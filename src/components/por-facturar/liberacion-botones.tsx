'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { I } from '@/components/common/icons';
import { usePuede } from '@/components/auth/permisos';
import { liberarProcesosFacturaAction, reintentarAvisoLiberacionAction } from '@/app/(app)/facturacion/[id]/actions';
import { resumenLiberacion, sinConfirmarAgenda, textoAvisoAgenda } from '@/lib/facturacion-agenda/liberacion';

/**
 * 044 · «Liberar procesos» de una factura que ya está anulada o refacturada y todavía tiene procesos de la Agenda
 * ligados (se anuló antes de la 044, o la liberación falló). Un click = una liberación (la RPC es idempotente).
 */
export function LiberarProcesosButton({ noFactura }: { noFactura: string }) {
  const router = useRouter();
  const puede = usePuede();
  const [busy, setBusy] = useState(false);
  if (!puede('anular')) return null;
  const liberar = async () => {
    setBusy(true);
    try {
      const r = await liberarProcesosFacturaAction(noFactura);
      if (!r.ok) toast.error(r.error, { duration: 10000 });
      else if (!r.liberacion) toast.info(`La factura ${noFactura} no tiene procesos de la Agenda por liberar.`);
      else { const t = resumenLiberacion(r.liberacion); (t.atencion ? toast.warning : toast.success)(t.texto, { duration: 12000 }); }
      router.refresh();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Error de red al liberar'); }
    finally { setBusy(false); }
  };
  return (
    <button className="btn btn-primary" style={{ fontSize: 12 }} onClick={() => void liberar()} disabled={busy} data-accion="liberar-procesos" aria-label={`Liberar los procesos de la factura ${noFactura}`}>
      <I.Refresh size={12} /> {busy ? 'Liberando…' : 'Liberar procesos'}
    </button>
  );
}

/** 044 · Reintenta el aviso a la Agenda (cobro PENDIENTE) de los expedientes liberados que la Agenda no confirmó. Sin loop. */
export function ReintentarAvisoLiberacionButton({ noFactura }: { noFactura: string }) {
  const router = useRouter();
  const puede = usePuede();
  const [busy, setBusy] = useState(false);
  if (!puede('anular')) return null;
  const reintentar = async () => {
    setBusy(true);
    try {
      const r = await reintentarAvisoLiberacionAction(noFactura);
      if (!r.ok) toast.error(r.error);
      else { const falta = sinConfirmarAgenda(r.agenda); (falta ? toast.warning : toast.success)(`Agenda: ${textoAvisoAgenda(r.agenda)}.${r.agenda.detalle ? ` ${r.agenda.detalle}` : ''}`, { duration: 10000 }); }
      router.refresh();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Error de red al avisar a la Agenda'); }
    finally { setBusy(false); }
  };
  return (
    <button className="btn btn-ghost" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => void reintentar()} disabled={busy} data-accion="reintentar-aviso-liberacion" aria-label={`Reintentar el aviso a la Agenda de la factura ${noFactura}`}>
      <I.Refresh size={12} /> {busy ? 'Avisando…' : 'Reintentar aviso a la Agenda'}
    </button>
  );
}
