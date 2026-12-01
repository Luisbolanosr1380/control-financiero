import { exigirPagina } from '@/lib/auth/guard';
import { puede } from '@/lib/auth/roles';
import { getPaginaMeta } from '@/lib/db/meta';
import { mesDe, mesValido } from '@/lib/meta/calendario';
import { obtenerFechaHoyGuatemala } from '@/lib/utils/fechas';
import { MetaClient } from '@/components/meta/meta-client';

export const dynamic = 'force-dynamic';

/**
 * META Y ESCENARIOS (038). Admin y contador (`ver_meta`): la página lo exige y las acciones vuelven a validar.
 * ?mes=YYYY-MM elige el mes (por defecto, el mes en curso). ?meta=350000 simula una meta sin guardarla (sirve también
 * en una base sin la migración 038). Todo el cálculo es de solo lectura: simular no cambia tarifas ni facturas.
 */
export default async function MetaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { rol } = await exigirPagina('ver_meta');
  const sp = await searchParams;
  const uno = (k: string) => { const v = sp[k]; return Array.isArray(v) ? v[0] : v; };
  const hoy = obtenerFechaHoyGuatemala();
  const mes = mesValido(uno('mes')) ? uno('mes')! : mesDe(hoy);
  const simulada = Number(String(uno('meta') ?? '').replace(/[^\d.]/g, ''));
  const { datos, estado } = await getPaginaMeta(mes);
  return (
    <MetaClient
      key={mes}
      datos={datos}
      estado={estado}
      mes={mes}
      metaSimulada={Number.isFinite(simulada) && simulada > 0 ? simulada : null}
      puedeGuardar={puede(rol, 'gestionar_meta')}
      verMapaPrecios={puede(rol, 'ver_mapa_precios')}
      puedeFacturar={puede(rol, 'facturar_agenda')}
      verCobranza={puede(rol, 'ver_cobranza')}
    />
  );
}
