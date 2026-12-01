/**
 * META · RESUMEN EJECUTIVO CON IA (039) · versión imprimible (server component): una página carta con el logo y el
 * molde del detalle (serif, sin el shell). Titular, situación, hallazgos, las tres estrategias, la recomendación, las
 * acciones de 30 días y las advertencias, con el pie «generado con IA… revisá antes de decidir».
 */
import { Q } from '@/lib/utils';
import type { AnalisisMeta } from '@/lib/db/meta-analisis';
import { etiquetaDia, etiquetaMesLarga } from '@/lib/meta/calendario';
import { ImprimirBoton } from '@/components/por-facturar/imprimir-boton';

const fechaHora = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('es-GT', { timeZone: 'America/Guatemala', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
};

export function ResumenImprimible({ analisis: a, emisor, volverA }: { analisis: AnalisisMeta; emisor: { nombre: string; logoUrl?: string | null }; volverA: string }) {
  const r = a.resultado;
  const recomendada = (n: string) => n.trim().toLowerCase() === r.recomendacion.estrategia.trim().toLowerCase();
  return (
    <main style={{ fontFamily: 'Georgia, "Times New Roman", serif', color: '#111', maxWidth: 820, margin: '0 auto', padding: '32px 28px', background: '#fff' }} data-resumen-imprimible={a.id}>
      <style>{`
        .doc-mute { color: #666; font-size: 9.5px; }
        .doc-h { font-weight: 600; border-bottom: 1px solid #111; padding-bottom: 2px; margin: 10px 0 4px; font-size: 9.5px; text-transform: uppercase; letter-spacing: .05em; }
        .doc-tit { font-size: 17px; line-height: 1.25; margin: 0 0 6px; }
        .doc-p { font-size: 11px; line-height: 1.5; margin: 0; }
        .doc-ests { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
        .doc-est { border: 1px solid #bbb; padding: 7px 9px; font-size: 9.8px; line-height: 1.38; }
        .doc-est.rec { border: 1.5px solid #111; }
        .doc-est ul, .doc-lista { margin: 3px 0; padding-left: 15px; list-style: disc; }
        ol.doc-lista { list-style: decimal; }
        .doc-lista { font-size: 10.5px; line-height: 1.42; }
        .doc-rec { border: 1.5px solid #111; padding: 7px 10px; margin-top: 10px; font-size: 11px; line-height: 1.45; }
        @media (max-width: 640px) { .doc-ests { grid-template-columns: 1fr; } }
        /* Una hoja carta: en papel todo baja un punto y los márgenes se aprietan. */
        @media print {
          .no-print { display: none !important; } body { margin: 0; } main { padding: 0 !important; max-width: none !important; } @page { size: letter portrait; margin: 9mm 10mm; }
          .doc-est { break-inside: avoid; page-break-inside: avoid; font-size: 7.9px; line-height: 1.3; padding: 5px 7px; } .doc-ests { gap: 6px; }
          .doc-tit { font-size: 14px; margin-bottom: 4px; } .doc-p { font-size: 9px; line-height: 1.38; } .doc-lista { font-size: 8.6px; line-height: 1.32; margin: 2px 0; }
          .doc-h { margin: 6px 0 3px; font-size: 8px; } .doc-rec { font-size: 9px; line-height: 1.35; padding: 5px 8px; margin-top: 6px; } .doc-mute { font-size: 7.5px; }
          .doc-cab { padding-bottom: 6px !important; margin-bottom: 6px !important; } .doc-cab img { height: 30px !important; margin-bottom: 3px !important; } .doc-pie { margin-top: 6px !important; }
        }
      `}</style>
      <div className="no-print" style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginBottom: 16 }}>
        <a href={volverA} style={{ fontSize: 13, color: '#444', alignSelf: 'center' }}>← Volver a Meta y escenarios</a>
        <ImprimirBoton />
      </div>
      <header className="doc-cab" style={{ display: 'flex', justifyContent: 'space-between', gap: 24, borderBottom: '2px solid #111', paddingBottom: 10, marginBottom: 10 }}>
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {emisor.logoUrl && <img src={emisor.logoUrl} alt={emisor.nombre} style={{ height: 42, width: 'auto', display: 'block', marginBottom: 6 }} data-logo />}
          <div style={{ fontSize: 14, fontWeight: 600 }}>{emisor.nombre}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 17, fontWeight: 600 }}>Resumen ejecutivo · meta del mes</div>
          <div style={{ fontSize: 12 }}>{etiquetaMesLarga(a.mes)} · meta {Q(a.metaSinIva)} sin IVA</div>
          <div className="doc-mute">Datos al {etiquetaDia(a.hechos.hoy)}{a.vigente ? '' : ' · versión anterior'}</div>
        </div>
      </header>
      <h1 className="doc-tit" data-titular>{r.titular}</h1>
      <p className="doc-p">{r.situacion}</p>
      <div className="doc-h">Hallazgos</div>
      <ul className="doc-lista">{r.hallazgos.map((h, i) => <li key={i}>{h.texto}</li>)}</ul>
      <div className="doc-h">Tres estrategias</div>
      <div className="doc-ests">
        {r.estrategias.map((e, i) => (
          <div key={i} className={`doc-est${recomendada(e.nombre) ? ' rec' : ''}`} data-estrategia={i + 1}>
            <div style={{ fontWeight: 600, fontSize: 11 }}>{i + 1}. {e.nombre}</div>
            <div className="doc-mute">Factibilidad {e.factibilidad}{recomendada(e.nombre) ? ' · RECOMENDADA' : ''}</div>
            <ul>{e.que_hacer.map((q, j) => <li key={j}>{q}</li>)}</ul>
            <div><strong>Logra:</strong> {e.logra}</div>
            <div><strong>Por qué:</strong> {e.por_que}</div>
            <div><strong>Riesgo:</strong> {e.riesgo}</div>
          </div>
        ))}
      </div>
      <div className="doc-rec" data-recomendacion><strong>Recomendación: {r.recomendacion.estrategia}.</strong> {r.recomendacion.por_que}</div>
      <div className="doc-h">Acciones de 30 días</div>
      <ol className="doc-lista">{r.acciones_30_dias.map((x, i) => <li key={i}>{x}</li>)}</ol>
      {r.advertencias.length > 0 && <><div className="doc-h">Advertencias</div><ul className="doc-lista">{r.advertencias.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
      <p className="doc-mute doc-pie" style={{ marginTop: 12 }}>Generado con IA el {fechaHora(a.creado)} con datos al {etiquetaDia(a.hechos.hoy)}{a.creadoPor ? ` · por ${a.creadoPor}` : ''}. La IA redacta sobre los números de Meta y escenarios; cada número fue revisado contra esos datos. Montos sin IVA. Revisá antes de decidir.</p>
    </main>
  );
}
