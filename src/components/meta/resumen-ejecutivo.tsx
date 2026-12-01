'use client';

/**
 * META · RESUMEN EJECUTIVO CON IA (039). Tarjeta arriba de la base de /meta.
 * Muestra el análisis GUARDADO del mes: entrar a la página nunca llama a la IA. Solo quien tiene el permiso
 * generar_analisis_meta ve «Generar análisis del mes» y «Regenerar» (la ruta lo vuelve a exigir: esto es solo lo que se
 * pinta). Titular, situación, hallazgos, tres estrategias lado a lado (apiladas en móvil) con «Usar como escenario»,
 * recomendación, acciones de 30 días y advertencias. Escuchar (voz en español del navegador), Imprimir / PDF, los
 * hechos usados y las versiones anteriores del mes. Sin diálogos del navegador.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { I } from '@/components/common/icons';
import { Q } from '@/lib/utils';
import type { AnalisisMeta, EstadoAnalisis } from '@/lib/db/meta-analisis';
import { etiquetaDia, etiquetaMes } from '@/lib/meta/calendario';
import { NOMBRE_PALANCA, type Niveles } from '@/lib/meta/escenarios';
import { numeroHecho } from '@/lib/meta/hechos';
import { AVISO_RESPALDO, cambioRelevante, nivelesParaEstrategia, textoParaEscuchar, type Estrategia, type NivelFactibilidad } from '@/lib/meta/resumen';

interface Props {
  mes: string;
  /** La meta que está escrita en la pantalla (0 = sin meta). */
  meta: number;
  estado: EstadoAnalisis;
  puedeGenerar: boolean;
  /** Los números de hoy con la meta del análisis: para avisar si quedó viejo. null = sin datos. */
  actual: { facturado: number; brecha: number } | null;
  /** El resumen por plantilla del 038: lo que se muestra si la IA no pasa la validación. */
  respaldo: string | null;
  nivelesCero: Niveles;
  onUsar: (niveles: Niveles, nombre: string) => void;
}

const NOTA = { fontSize: 11.5, color: 'var(--ink-4)', lineHeight: 1.45 } as const;
const BADGE: Record<NivelFactibilidad, string> = { alta: 'badge-olive', media: 'badge-warn', baja: 'badge-wine' };
const fechaHora = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = new Intl.DateTimeFormat('es-GT', { timeZone: 'America/Guatemala', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const v = (t: string) => p.find(x => x.type === t)?.value ?? '';
  return `${v('day')}-${v('month').replace('.', '')} ${v('hour')}:${v('minute')}`;
};

export function ResumenEjecutivo({ mes, meta, estado, puedeGenerar, actual, respaldo, nivelesCero, onUsar }: Props) {
  const router = useRouter();
  const [generando, setGenerando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [fallo, setFallo] = useState(false);
  const [verHechos, setVerHechos] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  const [hayVoz, setHayVoz] = useState(false);
  const [voz, setVoz] = useState<'quieta' | 'leyendo' | 'pausada'>('quieta');
  const vozRef = useRef<SpeechSynthesisVoice | null>(null);

  const a: AnalisisMeta | null = (version ? estado.anteriores.find(x => x.id === version) : null) ?? estado.vigente;
  const esVieja = !!a && !a.vigente;
  const mostrarRespaldo = !estado.vigente && (fallo || !!estado.ultimoFallido);

  // «Escuchar»: solo si el navegador tiene una voz en español (las voces cargan de forma asíncrona).
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const s = window.speechSynthesis;
    const buscar = () => { const es = s.getVoices().filter(x => x.lang?.toLowerCase().startsWith('es')); vozRef.current = es.find(x => /es[-_](gt|mx|us|419)/i.test(x.lang)) ?? es[0] ?? null; setHayVoz(!!vozRef.current); };
    buscar();
    s.addEventListener?.('voiceschanged', buscar);
    return () => { s.removeEventListener?.('voiceschanged', buscar); s.cancel(); };
  }, []);
  useEffect(() => { if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel(); setVoz('quieta'); }, [a?.id]);

  const escuchar = () => {
    if (!a || !vozRef.current) return;
    const s = window.speechSynthesis;
    if (voz === 'leyendo') { s.pause(); setVoz('pausada'); return; }
    if (voz === 'pausada') { s.resume(); setVoz('leyendo'); return; }
    s.cancel();
    const partes = textoParaEscuchar(a.resultado);
    partes.forEach((texto, i) => {
      const u = new SpeechSynthesisUtterance(texto);
      u.voice = vozRef.current; u.lang = vozRef.current!.lang; u.rate = 1;
      if (i === partes.length - 1) { u.onend = () => setVoz('quieta'); u.onerror = () => setVoz('quieta'); }
      s.speak(u);
    });
    setVoz('leyendo');
  };
  const detener = () => { window.speechSynthesis.cancel(); setVoz('quieta'); };

  const generar = async (reemplazar: boolean) => {
    setConfirmar(false); setGenerando(true); setFallo(false);
    try {
      const r = await fetch('/api/ai/meta-resumen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mes, meta, reemplazar }) });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; respaldo?: boolean; mensaje?: string; costoUsd?: number } | null;
      if (j?.ok) { toast.success(`Análisis de ${etiquetaMes(mes)} generado${typeof j.costoUsd === 'number' ? ` · costo US$${j.costoUsd.toFixed(3)}` : ''}.`); setVersion(null); router.refresh(); }
      else if (j?.respaldo) { setFallo(true); toast.error(reemplazar ? 'La IA no pasó la validación: se conserva el análisis anterior.' : `${AVISO_RESPALDO}.`); router.refresh(); }
      else toast.error(j?.mensaje ?? 'No se pudo generar el análisis.');
    } catch { toast.error('No se pudo generar el análisis: revisá la conexión.'); }
    finally { setGenerando(false); }
  };

  const aviso = useMemo(() => {
    if (!a || esVieja || !actual) return null;
    const f0 = numeroHecho(a.hechos, 'base.facturado'), b0 = numeroHecho(a.hechos, 'base.brecha');
    const partes: string[] = [];
    if (cambioRelevante(f0, Math.round(actual.facturado))) partes.push(`el facturado ${actual.facturado > (f0 ?? 0) ? 'subió' : 'bajó'} de ${Q(f0 ?? 0)} a ${Q(Math.round(actual.facturado))}`);
    const b1 = Math.round(Math.max(actual.brecha, 0));
    if (cambioRelevante(b0, b1)) partes.push(`la brecha pasó de ${Q(b0 ?? 0)} a ${Q(b1)}`);
    return partes.length ? `Generado con datos del ${etiquetaDia(a.hechos.hoy)}; desde entonces ${partes.join(' y ')}.` : null;
  }, [a, esVieja, actual]);

  const r = a?.resultado ?? null;
  const etiquetaDe = (id: string): string => a?.hechos.hechos.find(h => h.id === id)?.etiqueta ?? id;

  return (
    <div className="card" style={{ marginBottom: 12 }} data-seccion="resumen-ejecutivo" data-analisis={a?.id ?? ''} data-estado={a ? (esVieja ? 'version-anterior' : 'vigente') : mostrarRespaldo ? 'respaldo' : 'sin-analisis'}>
      <div className="card-head">
        <div className="card-title" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><I.Sparkles size={14} /> Resumen ejecutivo{esVieja ? <span className="badge badge-mute">versión anterior</span> : null}</div>
        <div className="card-actions" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {r && hayVoz && <button className="btn btn-ghost" onClick={escuchar} data-accion="escuchar" aria-label={voz === 'leyendo' ? 'Pausar la lectura' : voz === 'pausada' ? 'Seguir leyendo' : 'Escuchar el resumen'}>{voz === 'leyendo' ? 'Pausar' : voz === 'pausada' ? 'Seguir' : 'Escuchar'}</button>}
          {r && hayVoz && voz !== 'quieta' && <button className="btn btn-ghost" onClick={detener} data-accion="detener-lectura">Detener</button>}
          {r && <a className="btn btn-ghost" href={`/imprimir/meta-resumen/${mes}${esVieja ? `?v=${a!.id}` : ''}`} target="_blank" rel="noreferrer" data-accion="imprimir-resumen"><I.Print size={13} /> Imprimir / PDF</a>}
          {puedeGenerar && estado.vigente && <button className="btn btn-secondary" onClick={() => setConfirmar(true)} disabled={generando || !(meta > 0)} data-accion="regenerar-analisis"><I.Refresh size={13} /> {generando ? 'Generando…' : 'Regenerar'}</button>}
        </div>
      </div>

      {!estado.migracion && <div className="card-pad" style={{ paddingTop: 0, fontSize: 13 }} role="status" data-falta-039>Falta aplicar la migración <strong>039_meta_resumen_ia</strong> en esta base: todavía no se puede generar ni guardar el análisis con IA.</div>}

      {estado.migracion && !a && (
        <div className="card-pad" style={{ paddingTop: 0 }}>
          {mostrarRespaldo && (
            <div data-respaldo style={{ marginBottom: 10 }}>
              <div className="badge badge-warn" style={{ marginBottom: 6 }}>{AVISO_RESPALDO}</div>
              <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>{respaldo ?? 'Escribí la meta del mes para ver el resumen automático.'}</div>
            </div>
          )}
          {puedeGenerar ? (
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button className="btn btn-primary" onClick={() => generar(false)} disabled={generando || !(meta > 0)} data-accion="generar-analisis"><I.Sparkles size={13} /> {generando ? 'Generando el análisis…' : mostrarRespaldo ? 'Intentar de nuevo' : 'Generar análisis del mes'}</button>
              <span style={NOTA}>{!(meta > 0) ? 'Escribí la meta del mes para generar el análisis.' : generando ? 'La IA redacta y la app revisa cada número: tarda alrededor de un minuto.' : `Lee los números de esta página con la meta de ${Q(meta)} y escribe el veredicto, tres estrategias y una recomendación. Se genera una vez y queda guardado.`}</span>
            </div>
          ) : !mostrarRespaldo ? <div style={{ fontSize: 13, color: 'var(--ink-3)' }} data-sin-analisis>Todavía no hay análisis de este mes.</div> : null}
        </div>
      )}

      {a && r && (
        <div className="card-pad" style={{ paddingTop: 0, display: 'grid', gap: 14 }}>
          {aviso && <div className="badge badge-warn" style={{ whiteSpace: 'normal', lineHeight: 1.45, padding: '5px 9px', justifySelf: 'start' }} role="status" data-aviso-datos>{aviso}</div>}
          {!esVieja && meta > 0 && Math.round(meta) !== Math.round(a.metaSinIva) && <div style={NOTA} data-aviso-meta>Este análisis se hizo con una meta de {Q(a.metaSinIva)}; en pantalla hay {Q(meta)}.</div>}
          {generando && <div style={NOTA} role="status">Generando un análisis nuevo: la IA redacta y la app revisa cada número. Tarda alrededor de un minuto.</div>}
          <div>
            <h2 data-titular style={{ fontFamily: 'var(--serif)', fontSize: 22, lineHeight: 1.25, margin: 0, fontWeight: 600 }}>{r.titular}</h2>
            <p data-situacion style={{ fontSize: 14, lineHeight: 1.65, margin: '8px 0 0', color: 'var(--ink-2)' }}>{r.situacion}</p>
          </div>
          <ul data-hallazgos style={{ margin: 0, paddingLeft: 18, listStyle: 'disc', display: 'grid', gap: 6, fontSize: 13.5, lineHeight: 1.55 }}>
            {r.hallazgos.map((h, i) => <li key={i} title={`Se apoya en: ${h.hechos.map(etiquetaDe).join(' · ')}`}>{h.texto}</li>)}
          </ul>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 10 }} data-estrategias>
            {r.estrategias.map((e: Estrategia, i) => {
              const recomendada = e.nombre.trim().toLowerCase() === r.recomendacion.estrategia.trim().toLowerCase();
              return (
                <div key={i} className="card" data-estrategia={i + 1} data-recomendada={recomendada ? 'si' : 'no'} style={{ padding: 12, display: 'grid', gap: 8, alignContent: 'start', borderColor: recomendada ? 'var(--ink)' : 'var(--line)', background: recomendada ? 'var(--paper-2)' : 'var(--paper)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                    <div className="cell-strong" style={{ fontSize: 14 }}>{i + 1}. {e.nombre}</div>
                    <span className={`badge ${BADGE[e.factibilidad]}`} data-factibilidad={e.factibilidad} style={{ whiteSpace: 'nowrap' }}>factibilidad {e.factibilidad}</span>
                  </div>
                  {recomendada && <span className="badge badge-indigo" style={{ justifySelf: 'start' }}>Recomendada</span>}
                  <ul style={{ margin: 0, paddingLeft: 16, listStyle: 'disc', fontSize: 12.5, lineHeight: 1.5, display: 'grid', gap: 3 }}>{e.que_hacer.map((q, j) => <li key={j}>{q}</li>)}</ul>
                  <div style={{ fontSize: 13, lineHeight: 1.5, padding: '6px 9px', background: 'var(--paper-tint)', borderRadius: 4, borderLeft: '3px solid var(--olive)' }} data-logra><strong>Logra:</strong> {e.logra}</div>
                  <div style={{ fontSize: 12.5, lineHeight: 1.5 }}><strong>Por qué:</strong> {e.por_que}</div>
                  <div style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink-2)' }}><strong>Riesgo:</strong> {e.riesgo}</div>
                  <div style={NOTA}>Palancas: {e.palancas.map(p => NOMBRE_PALANCA[p]).join(' · ')}</div>
                  <button className="btn btn-secondary" style={{ justifySelf: 'start' }} onClick={() => onUsar(nivelesParaEstrategia(a.hechos, e, nivelesCero), e.nombre)} data-accion="usar-como-escenario"><I.Slider size={13} /> Usar como escenario</button>
                </div>
              );
            })}
          </div>

          <div data-recomendacion style={{ padding: '10px 14px', background: 'var(--paper-tint)', borderLeft: '3px solid var(--ink)', borderRadius: 4 }}>
            <div className="label" style={{ marginBottom: 2 }}>Recomendación</div>
            <div style={{ fontSize: 14.5, lineHeight: 1.55 }}><strong>{r.recomendacion.estrategia}.</strong> {r.recomendacion.por_que}</div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
            <div data-acciones>
              <div className="label">Acciones de 30 días</div>
              <ol style={{ margin: '4px 0 0', paddingLeft: 18, listStyle: 'decimal', fontSize: 13, lineHeight: 1.55, display: 'grid', gap: 4 }}>{r.acciones_30_dias.map((x, i) => <li key={i}>{x}</li>)}</ol>
            </div>
            {r.advertencias.length > 0 && (
              <div data-advertencias>
                <div className="label">Advertencias</div>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18, listStyle: 'disc', fontSize: 12.5, lineHeight: 1.55, color: 'var(--ink-2)', display: 'grid', gap: 4 }}>{r.advertencias.map((x, i) => <li key={i}>{x}</li>)}</ul>
              </div>
            )}
          </div>

          <div style={{ ...NOTA, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', borderTop: '1px solid var(--line-3)', paddingTop: 8 }} data-pie>
            <span>Generado con IA el {fechaHora(a.creado)} con datos al {etiquetaDia(a.hechos.hoy)} · revisá antes de decidir</span>
            <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '2px 8px' }} onClick={() => setVerHechos(true)} data-accion="ver-hechos">Ver los hechos usados</button>
            {esVieja && <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '2px 8px' }} onClick={() => setVersion(null)} data-accion="volver-vigente">Volver al análisis vigente</button>}
          </div>

          {estado.anteriores.length > 0 && (
            <details data-versiones>
              <summary style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--ink-2)', userSelect: 'none' }}>Versiones anteriores de este mes ({estado.anteriores.length})</summary>
              <ul style={{ margin: '6px 0 0', paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 4, fontSize: 12.5 }}>
                {estado.anteriores.map(v => (
                  <li key={v.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }} data-version={v.id}>
                    <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '2px 8px' }} onClick={() => setVersion(v.id)} disabled={version === v.id}>{version === v.id ? 'Viéndola' : 'Ver'}</button>
                    <span className="cell-mute" style={{ whiteSpace: 'nowrap' }}>{fechaHora(v.creado)} · meta {Q(v.metaSinIva)}</span>
                    <span>{v.resultado.titular}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {confirmar && (
        <div role="dialog" aria-modal="true" aria-label="Regenerar el análisis" data-modal="regenerar" onClick={() => setConfirmar(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(14,42,36,.45)', zIndex: 100, display: 'grid', placeItems: 'center', padding: 12 }}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
            <div className="modal-head"><div className="modal-title">Regenerar el análisis de {etiquetaMes(mes)}</div></div>
            <div className="modal-body" style={{ padding: '14px 20px', fontSize: 13.5, lineHeight: 1.55 }}>Se va a reemplazar el análisis del mes con los datos de hoy{meta > 0 ? ` y la meta de ${Q(meta)}` : ''}. El análisis actual queda en «Versiones anteriores de este mes».</div>
            <div className="modal-foot"><span className="spacer" /><button className="btn btn-ghost" onClick={() => setConfirmar(false)}>Cancelar</button><button className="btn btn-primary" onClick={() => generar(true)} data-accion="confirmar-regenerar">Regenerar</button></div>
          </div>
        </div>
      )}

      {verHechos && a && (
        <div role="dialog" aria-modal="true" aria-label="Hechos usados" data-modal="hechos" onClick={() => setVerHechos(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(14,42,36,.45)', zIndex: 100, display: 'grid', placeItems: 'center', padding: 12 }}>
          <div className="modal-card" style={{ maxWidth: 980, width: '100%', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }} onClick={e => e.stopPropagation()}>
            <div className="modal-head"><div className="modal-title">Los hechos usados · {a.hechos.hechos.length} · datos al {etiquetaDia(a.hechos.hoy)}</div></div>
            <div className="modal-body" style={{ padding: '10px 16px', overflowY: 'auto' }}>
              <div style={{ ...NOTA, marginBottom: 8 }}>La IA solo pudo usar estos números (o sumas y restas entre ellos). Modelo {a.modelo} · {a.promptVersion} · {a.tokensIn.toLocaleString('en-US')} + {a.tokensOut.toLocaleString('en-US')} tokens · US${a.costoUsd.toFixed(4)}{a.creadoPor ? ` · generado por ${a.creadoPor}` : ''}.</div>
              {r && r.derivados.length > 0 && (
                <div style={{ marginBottom: 10, fontSize: 12.5 }} data-derivados>
                  <div className="label">Sumas y restas que hizo (recalculadas por la app)</div>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18, listStyle: 'disc', lineHeight: 1.55 }}>{r.derivados.map((dv, i) => <li key={i}><code style={{ fontSize: 11.5 }}>{dv.expresion}</code> = <strong>{dv.valor.toLocaleString('en-US')}</strong></li>)}</ul>
                </div>
              )}
              <div className="table-scroll">
                <table className="table" data-tabla="hechos">
                  <thead><tr><th>Hecho</th><th className="num">Valor</th><th>Unidad</th><th>Período</th><th>Fuente</th></tr></thead>
                  <tbody>{a.hechos.hechos.map(h => (
                    <tr key={h.id}><td><div style={{ fontSize: 12.5 }}>{h.etiqueta}</div><code style={{ fontSize: 10.5, color: 'var(--ink-4)' }}>{h.id}</code></td><td className="num cell-strong" style={{ whiteSpace: 'nowrap' }}>{h.valor === null ? <span className="cell-mute">sin datos</span> : typeof h.valor === 'number' ? h.valor.toLocaleString('en-US') : h.valor}</td><td style={NOTA}>{h.unidad}</td><td style={NOTA}>{h.periodo}</td><td style={NOTA}>{h.fuente}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </div>
            <div className="modal-foot"><span className="spacer" /><button className="btn btn-primary" onClick={() => setVerHechos(false)}>Cerrar</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
