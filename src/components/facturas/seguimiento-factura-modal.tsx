'use client';

/**
 * Historial de seguimiento de UNA factura (Pendientes de cobro): qué se hizo, cuándo y quién.
 * Muestra los eventos que nombran la factura y las gestiones generales del cliente (sin factura).
 */

import { useEffect, useState } from 'react';
import { ModalBase } from '@/components/conciliacion/modal-base';
import { Q, formatDate } from '@/lib/utils';
import { getHistorialFacturaAction } from '@/app/(app)/facturacion/pendientes/actions';
import type { EventoCobranza } from '@/lib/db/cobranza';
import { EditarEventoModal, esEditable } from '@/components/cobranza/editar-evento-modal';
import { ETIQUETA_TIPO_EVENTO, ETIQUETA_CANAL, ETIQUETA_RESULTADO, ETIQUETA_PROMESA, esResultado } from '@/lib/cobranza/estado';

/** Color del seguimiento por antigüedad de la última gestión. */
export function colorSeguimiento(dias: number | null): { color: string; fondo: string; texto: string } {
  if (dias === null) return { color: 'var(--ink-4)', fondo: 'transparent', texto: 'Sin seguimiento' };
  if (dias <= 7) return { color: '#2E6B3A', fondo: '#E3F0E1', texto: dias === 0 ? 'Hoy' : `Hace ${dias}d` };
  if (dias <= 30) return { color: '#7A5A12', fondo: '#F7EBCB', texto: `Hace ${dias}d` };
  return { color: 'var(--wine)', fondo: '#F4DEDC', texto: `Hace ${dias}d` };
}

const quien = (email: string) => (email && email !== 'sistema' ? email.split('@')[0] : 'Sistema');

export function SeguimientoFacturaModal({ noFactura, cliente, saldo, onRegistrar, onClose }: {
  noFactura: string; cliente: string; saldo: number; onRegistrar: () => void; onClose: () => void;
}) {
  const [eventos, setEventos] = useState<EventoCobranza[] | null>(null);
  const [error, setError] = useState('');
  const [editando, setEditando] = useState<EventoCobranza | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let vivo = true;
    getHistorialFacturaAction(noFactura).then(r => {
      if (!vivo) return;
      if (r.ok) setEventos(r.eventos); else { setError(r.error); setEventos([]); }
    });
    return () => { vivo = false; };
  }, [noFactura, version]);

  return (
    <ModalBase titulo={`Seguimiento · factura ${noFactura}`} ancho={680} onClose={onClose}
      pie={<>
        <button className="btn btn-ghost" onClick={onClose}>Cerrar</button>
        <button className="btn btn-primary" onClick={onRegistrar}>Registrar gestión</button>
      </>}>
      <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 12 }}>
        {cliente} · saldo <strong className="num">{Q(saldo)}</strong>
      </div>
      {eventos === null ? <div style={{ padding: 20, color: 'var(--ink-4)' }}>Cargando…</div>
        : error ? <div style={{ padding: 12, color: 'var(--wine)' }}>No se pudo leer el historial: {error}</div>
        : eventos.length === 0 ? <div style={{ padding: 20, color: 'var(--ink-4)', textAlign: 'center' }}>Esta factura todavía no tiene seguimiento.</div>
        : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {eventos.map(ev => {
              const general = !ev.facturas.includes(noFactura);
              return (
                <div key={ev.id} style={{ borderLeft: `3px solid ${ev.tipo === 'promesa' ? 'var(--amber)' : ev.origen === 'automatico' ? 'var(--line-2)' : 'var(--olive)'}`, padding: '6px 10px', background: 'var(--paper-2, transparent)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12.5 }}>
                    <span>
                      <strong>{ETIQUETA_TIPO_EVENTO[ev.tipo] ?? ev.tipo}</strong>
                      {ev.canal && <> · {ETIQUETA_CANAL[ev.canal]}</>}
                      {esResultado(ev.resultado) && <> · {ETIQUETA_RESULTADO[ev.resultado]}</>}
                      {general && <span className="badge badge-outline" style={{ fontSize: 10, marginLeft: 6 }}>general del cliente</span>}
                    </span>
                    <span className="num" style={{ color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>
                      {formatDate(ev.fecha.slice(0, 10))} · {quien(ev.creadoPor)}
                      {esEditable(ev) && <button type="button" className="btn btn-ghost" style={{ padding: '0 6px', fontSize: 11, marginLeft: 4 }} onClick={() => setEditando(ev)}>Editar</button>}
                    </span>
                  </div>
                  {(ev.contactoNombre || ev.contactoTexto) && <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Con: {ev.contactoNombre || ev.contactoTexto}</div>}
                  {ev.comentario && <div style={{ fontSize: 12.5, marginTop: 3, whiteSpace: 'pre-wrap' }}>{ev.comentario}</div>}
                  {ev.tipo === 'promesa' && ev.fechaPromesa && (
                    <div style={{ fontSize: 11.5, marginTop: 3 }}>
                      Promete pagar el <strong>{formatDate(ev.fechaPromesa)}</strong>{ev.monto != null && <> · <span className="num">{Q(ev.monto)}</span></>}{ev.promesaEstado && <> · {ETIQUETA_PROMESA[ev.promesaEstado]}</>}
                    </div>
                  )}
                  {ev.proximoSeguimiento && !ev.seguimientoHechoEn && (
                    <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>Próximo seguimiento: {formatDate(ev.proximoSeguimiento)}</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      {editando && <EditarEventoModal evento={editando} onClose={() => setEditando(null)} onListo={() => { setEditando(null); setVersion(v => v + 1); }} />}
    </ModalBase>
  );
}
