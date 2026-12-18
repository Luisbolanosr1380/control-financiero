import { exigirPagina } from '@/lib/auth/guard';
import { empresaConfig } from '@/lib/config/empresa';
import { vistaAtrasados } from '@/lib/db/atrasados-por-mes';
import { atrasadosPorMes, corteValido } from '@/lib/facturacion-agenda/atrasados-por-mes';
import { etiquetaMesCorta } from '@/lib/facturacion-agenda/antiguedad';
import { AtrasadosTablas } from '@/components/por-facturar/atrasados-tablas';
import { ImprimirBoton } from '@/components/por-facturar/imprimir-boton';

export const dynamic = 'force-dynamic';

/** VISTA IMPRIMIBLE de «Atrasados por mes» (fuera del shell): fecha de corte, mes elegido, totales y las tres tablas. Requiere sesión (ver). */
export default async function ImprimirAtrasadosPage({ searchParams }: { searchParams: Promise<{ corte?: string }> }) {
  await exigirPagina('ver');
  const sp = await searchParams;
  const v = await vistaAtrasados();
  const corte = corteValido(sp.corte, v.hoy);
  const datos = atrasadosPorMes(v.clientes, corte, v.hoy);
  const emp = empresaConfig();
  return (
    <main style={{ fontFamily: 'Georgia, "Times New Roman", serif', color: '#111', maxWidth: 980, margin: '0 auto', padding: '28px 24px', background: '#fff' }} data-imprimible="atrasados" data-corte={corte} data-fecha-corte={v.hoy}>
      <style>{`
        @media print {
          .no-print { display: none !important; } body { margin: 0; } main { padding: 0 !important; max-width: none !important; } @page { size: letter landscape; margin: 12mm 10mm; }
          .doc-tabla thead { display: table-header-group; } .doc-tabla tr { break-inside: avoid; page-break-inside: avoid; }
        }
        .doc-tabla { width: 100%; border-collapse: collapse; font-size: 10.5px; line-height: 1.3; }
        .doc-tabla th { text-align: left; border-bottom: 1.5px solid #111; padding: 3px 5px; font-size: 9.5px; text-transform: uppercase; letter-spacing: .03em; }
        .doc-tabla td { border-bottom: 1px solid #ccc; padding: 3px 5px; vertical-align: top; }
        .doc-tabla .num { text-align: right; font-variant-numeric: tabular-nums; }
        .cell-mute { color: #555; }
      `}</style>
      <div className="no-print" style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 16 }}><ImprimirBoton /><a href={`/por-facturar/atrasados?corte=${corte}`} style={{ fontSize: 13, color: '#444' }}>← Volver</a></div>
      <div style={{ fontSize: 16, fontWeight: 600 }}>{emp.nombreLegal || emp.nombre}</div>
      <h1 style={{ fontSize: 18, margin: '10px 0 2px' }}>Por facturar · Atrasados por mes</h1>
      <div style={{ fontSize: 12.5, marginBottom: 12 }} data-encabezado-corte>Corte: <strong>{v.hoy}</strong> · Mes de corte: <strong>{etiquetaMesCorta(corte)}</strong></div>
      <AtrasadosTablas datos={datos} sinMapear={v.sinMapear} imprimir />
    </main>
  );
}
