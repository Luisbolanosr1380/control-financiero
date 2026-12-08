'use server';

/**
 * F-050 — Bootstrap del modal de revisión.
 *
 * Carga en paralelo las 3 listas que el form necesita: centros de costo
 * activos, cuentas de gasto, bancos activos con cuenta contable configurada.
 *
 * Se invoca una vez al abrir el modal y el resultado se mantiene en estado
 * local del componente. No revalida.
 *
 * F-050.2: el check de "banco tiene cuenta_contable" se hace con UNA sola
 * query usando returnFieldsByFieldId:true. Antes hacíamos N `.find()` (uno
 * por banco) y `.find()` NO acepta returnFieldsByFieldId, así que leía por
 * nombre de campo — devolvía undefined silenciosamente y todos los bancos
 * caían a `bancosSinCuenta` aunque CUENTA_CONTABLE estuviera poblado.
 */

import { exigir } from '@/lib/auth/guard';
import { getCentrosCostoActivos } from '@/lib/db/centros';
import { getBancosActivos } from '@/lib/db/bancos';
import { getCuentasGasto } from '@/lib/db/cuentas';

export interface OpcionSelector {
  id: string;
  label: string;
  hint?: string;
}

export interface OpcionesModal {
  centrosCosto: OpcionSelector[];
  cuentasGasto: OpcionSelector[];
  bancos: OpcionSelector[];        // con cuenta_contable configurada
  bancosSinCuenta: OpcionSelector[]; // para warning informativo
}

/**
 * F-050.2: lee el link cuenta_contable de todos los bancos en una sola
 * query con returnFieldsByFieldId. Normaliza el shape del campo
 * multipleRecordLinks (puede llegar como `string[]` o `{id}[]` según
 * versión del SDK).
 */
async function mapaCuentaContablePorBanco(): Promise<Map<string, string | undefined>> {
  // 8-dic-2026: leía Airtable (fuera de servicio) y podía quedar colgada hasta el corte de 300 s,
  // trabando el modal y las demás acciones de la pantalla (corren en fila). Ahora lee Supabase:
  // banco (airtable_id) → cuenta contable (airtable_id), los mismos ids que usa el resto del modal.
  const m = new Map<string, string | undefined>();
  try {
    const { supabase } = await import('@/lib/supabase/client');
    const sb = supabase();
    if (!sb) return m;
    const { data, error } = await sb.from('bancos').select('airtable_id, cuenta:cuentas!bancos_cuenta_contable_id_fkey(airtable_id)');
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<{ airtable_id: string | null; cuenta: { airtable_id: string | null } | Array<{ airtable_id: string | null }> | null }>) {
      if (!r.airtable_id) continue;
      const c = Array.isArray(r.cuenta) ? r.cuenta[0] : r.cuenta;
      m.set(r.airtable_id, c?.airtable_id || undefined);
    }
  } catch (err) {
    console.warn('F-050.2: mapaCuentaContablePorBanco falló:', err instanceof Error ? err.message : err);
  }
  return m;
}

export async function cargarOpcionesModalAction(): Promise<OpcionesModal> {
  await exigir('ver');
  const [centros, cuentas, bancos, mapaCuentaPorBanco] = await Promise.all([
    getCentrosCostoActivos(),
    getCuentasGasto(),
    getBancosActivos(),
    mapaCuentaContablePorBanco(),
  ]);

  const centrosCosto: OpcionSelector[] = centros.map(c => ({
    id: c.id,
    label: c.nombre,
  }));

  const cuentasGasto: OpcionSelector[] = cuentas
    .filter(c => c.codigo || c.nombre)
    .map(c => ({
      id: c.id,
      label: c.codigo ? `${c.codigo} · ${c.nombre}` : c.nombre,
      hint: c.codigo,
    }));

  const bancosConCuenta: OpcionSelector[] = [];
  const bancosSinCuenta: OpcionSelector[] = [];
  for (const b of bancos) {
    const label = b.nombreCuenta || b.banco || b.id;
    if (mapaCuentaPorBanco.get(b.id)) {
      bancosConCuenta.push({ id: b.id, label });
    } else {
      bancosSinCuenta.push({ id: b.id, label });
    }
  }

  return {
    centrosCosto,
    cuentasGasto,
    bancos: bancosConCuenta,
    bancosSinCuenta,
  };
}
