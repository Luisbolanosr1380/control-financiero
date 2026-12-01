'use server';

import { revalidatePath } from 'next/cache';
import { autorizar } from '@/lib/auth/guard';
import { guardarMeta, guardarPlan, marcarAccion, type ResultadoMeta } from '@/lib/db/meta';
import type { PlanMes } from '@/lib/meta/escenarios';

/** META Y ESCENARIOS (038): guardar la meta y el plan = 'gestionar_meta' (admin y contador). La UI oculta los botones; esto es la seguridad real. */
function revalidar() { revalidatePath('/meta'); revalidatePath('/dashboard'); }

export async function guardarMetaAction(input: { mes: string; monto: number; notas?: string }): Promise<ResultadoMeta> {
  const permiso = await autorizar('gestionar_meta');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  const r = await guardarMeta(input, permiso.email);
  if (r.ok) revalidar();
  return r;
}

export async function guardarPlanAction(plan: PlanMes): Promise<ResultadoMeta> {
  const permiso = await autorizar('gestionar_meta');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  const r = await guardarPlan(plan, permiso.email);
  if (r.ok) revalidar();
  return r;
}

export async function marcarAccionAction(id: string, hecha: boolean): Promise<ResultadoMeta> {
  const permiso = await autorizar('gestionar_meta');
  if (!permiso.ok) return { ok: false, error: permiso.error };
  const r = await marcarAccion(id, hecha);
  if (r.ok) revalidar();
  return r;
}
