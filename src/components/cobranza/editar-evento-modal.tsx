'use client';

/** Corregir una gestión o promesa ya registrada: fecha prometida, monto, próximo seguimiento y comentario. */

import { useState } from 'react';
import { toast } from 'sonner';
import { ModalBase } from '@/components/conciliacion/modal-base';
import { editarEventoCobranzaAction } from '@/app/(app)/cobranza/actions';
import type { EventoCobranza } from '@/lib/db/cobranza';

export const esEditable = (e: EventoCobranza) => e.origen === 'manual' && (e.tipo === 'gestion' || e.tipo === 'promesa');

export function EditarEventoModal({ evento: e, onClose, onListo }: { evento: EventoCobranza; onClose: () => void; onListo: () => void }) {
  const [comentario, setComentario] = useState(e.comentario);
  const [proximo, setProximo] = useState(e.proximoSeguimiento ?? '');
  const [fechaPromesa, setFechaPromesa] = useState(e.fechaPromesa ?? '');
  const [monto, setMonto] = useState(e.monto != null ? String(e.monto) : '');
  const [busy, setBusy] = useState(false);
  const esGestion = e.tipo === 'gestion';
  // Una gestión sin promesa no crea una promesa al editarla: para eso se registra una gestión nueva.
  const conPromesa = !esGestion || !!e.fechaPromesa;

  const guardar = async () => {
    setBusy(true);
    const r = await editarEventoCobranzaAction(e.id, {
      ...(esGestion ? { comentario, proximoSeguimiento: proximo || null } : {}),
      ...(conPromesa ? { fechaPromesa: fechaPromesa || null, monto: monto.trim() === '' ? null : Number(monto.replace(/,/g, '')) } : {}),
    });
    setBusy(false);
    if (!r.ok) { toast.error(r.error); return; }
    toast.success('Seguimiento corregido');
    onListo();
  };

  return (
    <ModalBase titulo={esGestion ? 'Editar gestión' : 'Editar promesa de pago'} ancho={520} onClose={onClose}
      pie={<>
        <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
        <button className="btn btn-primary" onClick={() => void guardar()} disabled={busy} data-accion="guardar-edicion-evento">{busy ? 'Guardando…' : 'Guardar cambios'}</button>
      </>}>
      <div style={{ display: 'grid', gap: 12, fontSize: 13 }}>
        {esGestion && (
          <label style={{ display: 'grid', gap: 4 }}>Comentario
            <textarea className="input" rows={3} value={comentario} onChange={ev => setComentario(ev.target.value)} maxLength={4000} />
          </label>
        )}
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: '1fr 1fr' }}>
          {conPromesa && <>
            <label style={{ display: 'grid', gap: 4 }}>Fecha prometida de pago
              <input className="input" type="date" value={fechaPromesa} onChange={ev => setFechaPromesa(ev.target.value)} />
            </label>
            <label style={{ display: 'grid', gap: 4 }}>Monto prometido (Q)
              <input className="input num" inputMode="decimal" value={monto} onChange={ev => setMonto(ev.target.value)} placeholder="opcional" />
            </label>
          </>}
          {esGestion && (
            <label style={{ display: 'grid', gap: 4 }}>Próximo seguimiento
              <input className="input" type="date" value={proximo} onChange={ev => setProximo(ev.target.value)} />
            </label>
          )}
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--ink-4)' }}>
          La corrección queda anotada en el historial (quién y cuándo). Si la promesa tiene una gestión de origen, las dos se actualizan juntas.
        </div>
      </div>
    </ModalBase>
  );
}
