'use client';

/**
 * Ceder facturas a un factoraje: lista las facturas con saldo por cobrar
 * que NO están cedidas (el servidor recalcula y la base tiene el candado
 * anti-doble-cesión), permite elegir varias y ajustar el monto a ceder
 * (por defecto el saldo; nunca más que el saldo).
 *
 * Con «Incluir anuladas y cobradas» también se pueden VINCULAR al factoraje
 * facturas que se anularon o se cobraron después de pedirlo: al banco se le
 * paga igual. Para esas el tope es el total de la factura.
 */

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Q } from '@/lib/utils';
import { ModalBase } from '@/components/conciliacion/modal-base';
import type { Factoraje, FacturaCedible } from '@/lib/db/factoraje';
import { cederFacturasAction, getFacturasCediblesAction } from '@/app/(app)/factoraje/actions';

/** Deja solo dígitos y UN punto decimal, con hasta 2 decimales («11634.96»). */
function limpiarMonto(txt: string): string {
  const t = txt.replace(/,/g, '').replace(/[^\d.]/g, '');
  const [ent, ...resto] = t.split('.');
  return resto.length ? `${ent}.${resto.join('').slice(0, 2)}` : ent;
}
const aMonto = (txt: string) => Math.round((Number(txt) || 0) * 100) / 100;

const fmtFecha = (f: string) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '—');

export function ModalCederFacturas({ factoraje, onClose, onListo }: { factoraje: Factoraje; onClose: () => void; onListo: () => void }) {
  const [facturas, setFacturas] = useState<FacturaCedible[] | null>(null);
  // facturaId → monto a ceder TAL COMO SE ESCRIBE (texto): convertirlo a número en cada tecla se come el punto decimal
  const [sel, setSel] = useState<Map<string, string>>(new Map());
  const [busq, setBusq] = useState('');
  const [nota, setNota] = useState('');
  const [busy, setBusy] = useState(false);
  const [incluirCerradas, setIncluirCerradas] = useState(false);

  useEffect(() => {
    let vivo = true;
    setFacturas(null);
    getFacturasCediblesAction(incluirCerradas)
      .then(f => {
        if (!vivo) return;
        setFacturas(f);
        // lo marcado que ya no está en la lista (se apagó el filtro) sale de la selección
        setSel(prev => { const ids = new Set(f.map(x => x.id)); return new Map([...prev].filter(([id]) => ids.has(id))); });
      })
      .catch(e => toast.error(e instanceof Error ? e.message : String(e)));
    return () => { vivo = false; };
  }, [incluirCerradas]);

  const visibles = useMemo(() => {
    const q = busq.trim().toLowerCase();
    return (facturas ?? []).filter(f => !q || f.noFactura.toLowerCase().includes(q) || f.cliente.toLowerCase().includes(q));
  }, [facturas, busq]);
  const total = [...sel.values()].reduce((s, m) => s + aMonto(m), 0);
  const porId = useMemo(() => new Map((facturas ?? []).map(f => [f.id, f])), [facturas]);
  const excedidos = [...sel].filter(([id, m]) => { const f = porId.get(id); return !f || !(aMonto(m) > 0) || aMonto(m) > f.tope + 0.005; }).length;

  const toggle = (f: FacturaCedible) => setSel(prev => { const n = new Map(prev); if (n.has(f.id)) n.delete(f.id); else n.set(f.id, f.tope.toFixed(2)); return n; });

  const ceder = async () => {
    setBusy(true);
    try {
      const r = await cederFacturasAction({
        factorajeId: factoraje.id,
        items: [...sel].map(([facturaId, monto]) => ({ facturaId, montoCedido: aMonto(monto), nota: nota.trim() || undefined })),
      });
      if (r.ok) { toast.success(r.mensaje); onListo(); } else toast.error(r.error);
    } finally { setBusy(false); }
  };

  return (
    <ModalBase titulo={`Ceder facturas a ${factoraje.financiador}`} ancho={860} onClose={onClose}
      pie={<>
        <span style={{ marginRight: 'auto', fontSize: 12.5 }}>{sel.size} factura(s) · <strong className="num">{Q(total)}</strong></span>
        <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
        <button className="btn btn-primary" onClick={ceder} disabled={busy || sel.size === 0 || excedidos > 0} title={excedidos ? 'Revisá los montos: cada uno debe ser mayor que 0 y no pasar el tope de su factura' : undefined}>{busy ? 'Cediendo…' : `Ceder ${sel.size || ''}`}</button>
      </>}>
      <div style={{ display: 'flex', gap: 10, marginBottom: 10 }}>
        <input className="input" placeholder="Buscar por número o cliente…" value={busq} onChange={e => setBusq(e.target.value)} style={{ flex: 1 }} />
        <input className="input" placeholder="Nota (opcional, ej. no. de contrato)" value={nota} onChange={e => setNota(e.target.value)} style={{ flex: 1 }} />
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, marginBottom: 6, cursor: 'pointer' }}>
        <input type="checkbox" checked={incluirCerradas} onChange={e => setIncluirCerradas(e.target.checked)} />
        Incluir facturas anuladas y cobradas
      </label>
      <div style={{ fontSize: 11.5, color: 'var(--ink-4)', marginBottom: 8 }}>
        {incluirCerradas
          ? 'Una factura anulada o cobrada después de pedir el factoraje se puede vincular igual: al banco se le paga de todos modos. Para esas el tope es el total de la factura y la cesión queda anotada como «anulada» o «cobrada».'
          : 'Solo facturas con saldo por cobrar (total − cobros − notas de crédito) y sin cesión activa. Una factura ya cedida no aparece; si alguien la cede al mismo tiempo, la base lo rechaza.'}
      </div>
      {facturas === null ? <div style={{ padding: 20, color: 'var(--ink-4)' }}>Cargando facturas…</div> : (
        <table className="table">
          <thead><tr><th style={{ width: 30 }}></th><th>Factura</th><th>Cliente</th><th style={{ width: 95 }}>Emisión</th><th className="num" style={{ width: 110 }}>{incluirCerradas ? 'Saldo / total' : 'Saldo'}</th><th className="num" style={{ width: 140 }}>Monto a ceder</th></tr></thead>
          <tbody>
            {visibles.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 22, color: 'var(--ink-4)' }}>No hay facturas disponibles para ceder.</td></tr>}
            {visibles.slice(0, 300).map(f => {
              const marcada = sel.has(f.id);
              return (
                <tr key={f.id} style={{ background: marcada ? 'var(--olive-bg)' : undefined }}>
                  <td><input type="checkbox" checked={marcada} onChange={() => toggle(f)} /></td>
                  <td className="num cell-strong">
                    {f.noFactura}
                    {f.situacion !== 'activa' && (
                      <span className={'badge ' + (f.situacion === 'anulada' ? 'badge-wine' : 'badge-outline')} style={{ fontSize: 10, marginLeft: 6 }}>
                        {f.situacion === 'anulada' ? 'Anulada' : 'Cobrada'}
                      </span>
                    )}
                  </td>
                  <td style={{ fontSize: 12.5 }}>{f.cliente}</td>
                  <td className="num">{fmtFecha(f.fechaEmision)}</td>
                  <td className="num">{f.situacion === 'activa' ? Q(f.saldo) : <span title="Total de la factura">{Q(f.total)}</span>}</td>
                  <td>
                    {marcada && (
                      <input className="input num" inputMode="decimal"
                        value={sel.get(f.id) ?? ''}
                        style={{ width: 120, padding: '3px 6px', fontSize: 12, borderColor: aMonto(sel.get(f.id) ?? '') > f.tope + 0.005 ? 'var(--wine)' : undefined }}
                        onChange={e => { const v = limpiarMonto(e.target.value); setSel(prev => new Map(prev).set(f.id, v)); }}
                        onBlur={() => setSel(prev => { const m = aMonto(prev.get(f.id) ?? ''); return new Map(prev).set(f.id, Math.min(m, f.tope).toFixed(2)); })} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </ModalBase>
  );
}
