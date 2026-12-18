'use client';

import { useRouter } from 'next/navigation';
import { etiquetaMesCorta } from '@/lib/facturacion-agenda/antiguedad';

/** Selector del mes de corte de «Atrasados por mes»: cambia `?corte=YYYY-MM`. */
export function AtrasadosCorte({ corte, meses }: { corte: string; meses: string[] }) {
  const router = useRouter();
  return (
    <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12.5 }}>
      Mes de corte
      <select className="input" value={corte} onChange={e => router.push(`/por-facturar/atrasados?corte=${e.target.value}`)} aria-label="Mes de corte" data-selector-corte>
        {meses.map(m => <option key={m} value={m}>{etiquetaMesCorta(m)}</option>)}
      </select>
    </label>
  );
}
