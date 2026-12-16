'use client';

/**
 * «NO APLICA» EN POR FACTURAR (045): el botón de la fila, el modal y el pill gris con «Deshacer».
 *
 * Una prueba que la Agenda da por cobrable pero que el cliente no paga (p. ej. el FEE de un socio cancelado) se marca
 * «No aplica»: sale de «Falta tarifa» y deja de contar como dinero por cobrar. El motivo es obligatorio.
 * «Aplicar a todo este cliente para este servicio» no crea marcas sueltas: deja la regla en el tarifario del cliente.
 * No es lo mismo que «Falta tarifa» (hay que pactar el precio y cargarlo) ni que Q0 (sin tarifa definida).
 * Sin diálogos del navegador. Permiso: quien llama decide si muestra el botón (facturar_agenda); el servidor revalida.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { I } from '@/components/common/icons';
import { deshacerNoAplicaAction, marcarNoAplicaAction } from '@/app/(app)/por-facturar/actions';

export const MOTIVO_NO_APLICA_MIN = 5;
export const MOTIVOS_NO_APLICA: readonly string[] = ['No se le cobra el socio cancelado', 'Acuerdo comercial con el cliente', 'Cortesía'];

export interface PruebaNoAplica { componenteId: string; persona: string; servicio: string; cliente: string; /** ¿puede crear la regla en el tarifario? (permiso 'catalogos' y el cliente con NIT) */ puedeTodoElCliente: boolean }

/** Botón «No aplica» de la fila, al lado del pill «Falta tarifa». */
export function NoAplicaBoton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="btn btn-ghost" style={{ fontSize: 11, padding: '1px 6px', marginLeft: 4, verticalAlign: 'middle' }} onClick={onClick} disabled={disabled}
      title="No aplica: acordado que esta prueba no se cobra. Sale de «Falta tarifa» y de lo por cobrar." data-accion="no-aplica">
      No aplica
    </button>
  );
}

/** Pill gris «No aplica» con el motivo en el tooltip y, si es una marca por prueba, el botón «Deshacer». */
export function NoAplicaPill({ componenteId, motivo, porTarifario, puede, onHecho }: { componenteId: string; motivo: string; /** viene de la regla del tarifario (se cambia allá) */ porTarifario: boolean; puede: boolean; onHecho: () => void }) {
  const [busy, setBusy] = useState(false);
  const deshacer = async () => {
    setBusy(true);
    try {
      const r = await deshacerNoAplicaAction(componenteId);
      if (!r.ok) { toast.error(r.error); return; }
      toast.success(r.mensaje);
      onHecho();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Error de red'); }
    finally { setBusy(false); }
  };
  return (
    <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
      <span className="badge badge-mute" style={{ fontSize: 10 }} data-pill-no-aplica={porTarifario ? 'tarifario' : 'prueba'} title={porTarifario ? `${motivo || 'No aplica'} · Regla del tarifario del cliente: se cambia en el Tarifario.` : motivo || 'No aplica'}>No aplica</span>
      {!porTarifario && puede && <button type="button" className="btn btn-ghost" style={{ fontSize: 11, padding: '1px 6px' }} onClick={() => void deshacer()} disabled={busy} data-accion="deshacer-no-aplica" title="Deshacer: la prueba vuelve a su estado anterior. La marca queda en el historial.">{busy ? 'Deshaciendo…' : 'Deshacer'}</button>}
    </span>
  );
}

export function NoAplicaDialogo({ prueba, onClose, onHecho }: { prueba: PruebaNoAplica; onClose: () => void; onHecho: () => void }) {
  const [motivo, setMotivo] = useState('');
  const [todo, setTodo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [montado, setMontado] = useState(false);
  useEffect(() => { setMontado(true); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);
  const motivoOk = motivo.trim().length >= MOTIVO_NO_APLICA_MIN;

  const guardar = async () => {
    if (!motivoOk) return;
    setBusy(true);
    try {
      const r = await marcarNoAplicaAction(prueba.componenteId, { motivo: motivo.trim(), todoElCliente: todo });
      if (!r.ok) { toast.error(r.error); return; }
      toast.success(r.mensaje);
      onHecho();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Error de red'); }
    finally { setBusy(false); }
  };

  if (!montado) return null;
  return createPortal(
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="No aplica" onClick={busy ? undefined : onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', zIndex: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <div className="card" style={{ maxWidth: 480, width: '100%', maxHeight: '92vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()} data-dialogo-no-aplica={prueba.componenteId}>
        <div className="card-head"><div className="card-title">No aplica</div><div className="card-actions"><span className="cell-mute" style={{ fontSize: 11 }}>no se cobra · se puede deshacer</span></div></div>
        <div className="card-pad" style={{ display: 'grid', gap: 12, fontSize: 13 }}>
          <div>
            <strong>{prueba.persona}</strong> · {prueba.servicio}
            <div className="cell-mute" style={{ fontSize: 12 }}>La prueba sale de «Falta tarifa» y deja de contar como dinero por cobrar. Si en realidad falta pactar el precio, cargalo en el tarifario en lugar de marcarla.</div>
          </div>
          <label style={{ display: 'grid', gap: 4 }}>Motivo (obligatorio)
            <input className="input" value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={300} placeholder="Por qué no se cobra" aria-label="Motivo" autoFocus disabled={busy} data-campo="motivo"
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void guardar(); } }} />
          </label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} data-sugerencias-motivo>
            {MOTIVOS_NO_APLICA.map(m => <button key={m} type="button" className={'btn ' + (motivo === m ? 'btn-secondary' : 'btn-ghost')} style={{ fontSize: 12 }} onClick={() => setMotivo(m)} disabled={busy} data-sugerencia={m}>{m}</button>)}
          </div>
          {prueba.puedeTodoElCliente && (
            <label style={{ display: 'inline-flex', gap: 6, alignItems: 'flex-start', cursor: 'pointer' }}>
              <input type="checkbox" checked={todo} onChange={e => setTodo(e.target.checked)} disabled={busy} data-campo="todo-el-cliente" style={{ marginTop: 3 }} />
              <span>Aplicar a todo este cliente para este servicio<span className="cell-mute" style={{ display: 'block', fontSize: 11.5 }}>Deja la regla en el tarifario de {prueba.cliente}: {prueba.servicio} no se le cobra, tampoco en lo que llegue después. Se cambia desde el Tarifario.</span></span>
            </label>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
            <button type="button" className="btn btn-primary" onClick={() => void guardar()} disabled={busy || !motivoOk} data-accion="guardar-no-aplica"><I.Check size={13} /> {busy ? 'Guardando…' : todo ? 'No aplica para todo el cliente' : 'Marcar «No aplica»'}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
