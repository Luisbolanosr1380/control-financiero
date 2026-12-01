import { notFound } from 'next/navigation';
import { exigirPagina } from '@/lib/auth/guard';
import { empresaConfig } from '@/lib/config/empresa';
import { getEstadoAnalisis } from '@/lib/db/meta-analisis';
import { mesValido } from '@/lib/meta/calendario';
import { ResumenImprimible } from '@/components/meta/resumen-imprimible';

export const dynamic = 'force-dynamic';

/**
 * META · RESUMEN EJECUTIVO CON IA (039) · «Imprimir / PDF»: una página con el logo (el molde del detalle) para pasarla
 * a gerencia. Muestra el análisis GUARDADO del mes (o una versión anterior con ?v=<id>): no llama a la IA. Con sesión
 * (ver_meta: admin y contador).
 */
export default async function ImprimirMetaResumenPage({ params, searchParams }: { params: Promise<{ mes: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await exigirPagina('ver_meta');
  const [{ mes }, sp] = await Promise.all([params, searchParams]);
  if (!mesValido(mes)) notFound();
  const v = Array.isArray(sp.v) ? sp.v[0] : sp.v;
  const estado = await getEstadoAnalisis(mes);
  const analisis = v ? [estado.vigente, ...estado.anteriores].find(a => a?.id === v) ?? null : estado.vigente;
  if (!analisis) notFound();
  const emp = empresaConfig();
  return <ResumenImprimible analisis={analisis} emisor={{ nombre: emp.nombreLegal || emp.nombre, logoUrl: emp.logoUrl }} volverA={`/meta?mes=${mes}`} />;
}
