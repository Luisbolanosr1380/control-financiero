'use client';

/** Días de crédito del cliente, editables en la misma línea (ficha del cliente). */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { editarDiasCreditoAction } from '@/app/(app)/clientes/actions';

export function DiasCreditoInline({ clienteId, dias }: { clienteId: string; dias: number }) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState(String(dias));
  const [busy, setBusy] = useState(false);

  const guardar = async () => {
    const n = Number(valor);
    if (!Number.isInteger(n) || n < 0 || n > 365) { toast.error('Escribí un número entero entre 0 y 365.'); return; }
    setBusy(true);
    const r = await editarDiasCreditoAction(clienteId, n);
    setBusy(false);
    if (!r.ok) { toast.error(r.error); return; }
    toast.success(`Días de crédito: ${r.diasCredito}. Se recalcula el vencimiento de sus facturas abiertas.`);
    setEditando(false);
    router.refresh();
  };

  if (!editando) return (
    <span>
      · <strong className="num">{dias}</strong> días de crédito{' '}
      <button type="button" className="btn btn-ghost" style={{ padding: '0 6px', fontSize: 12 }} onClick={() => { setValor(String(dias)); setEditando(true); }} data-accion="editar-dias-credito">Cambiar</button>
    </span>
  );
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      · <input className="input num" type="number" min={0} max={365} step={1} value={valor} onChange={e => setValor(e.target.value)} style={{ width: 80, padding: '2px 6px' }} autoFocus
        onKeyDown={e => { if (e.key === 'Enter') void guardar(); if (e.key === 'Escape') setEditando(false); }} disabled={busy} />
      días de crédito
      <button type="button" className="btn btn-primary" style={{ padding: '2px 10px', fontSize: 12 }} onClick={() => void guardar()} disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
      <button type="button" className="btn btn-ghost" style={{ padding: '2px 8px', fontSize: 12 }} onClick={() => setEditando(false)} disabled={busy}>Cancelar</button>
    </span>
  );
}
