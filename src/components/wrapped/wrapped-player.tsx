'use client';

/**
 * «WRAPPED» ANUAL (050) · la vista en formato de historias. Misma pieza en Admin (con botón de cerrar) y en la página
 * pública del enlace. Pantallas a pantalla completa con color plano, números grandes con conteo, barras de progreso
 * arriba, avance por toque, flechas del teclado o los botones ‹ ›, y música original generada en el navegador
 * (WebAudio: no carga ningún archivo ni recurso de terceros). Respeta «reducir movimiento».
 *
 * Todo lo que muestra sale de `datos` (calculado en el servidor): acá no hay ninguna cifra escrita a mano.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Archivo } from 'next/font/google';
import { Q, entero, fechaLarga, nombreMes, type CierreWrapped, type WrappedDatos } from '@/lib/wrapped/calculo';

const archivo = Archivo({ subsets: ['latin'], display: 'swap' });
const DURACION = 6500;

const CSS = `
.wr-root{position:fixed;inset:0;z-index:1000;background:#0d1714;color:#fff8ea;font-size:17px;line-height:1.4;overflow:hidden;color-scheme:dark}
.wr-root *{box-sizing:border-box;min-width:0;margin:0}
.wr-s{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:76px max(22px,6vw) 100px;overflow:hidden;animation:wr-in .6s cubic-bezier(.2,.8,.2,1)}
.wr-s>.wr-w{width:100%;max-width:760px;margin:0 auto}
.wr-deco{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0;overflow:visible}
.wr-deco-der{display:none}
@media (min-aspect-ratio:3/4){.wr-deco{right:auto;width:50vh}.wr-deco-der{display:block;left:auto;right:0}}
.wr-s>.wr-w{position:relative;z-index:1}
@keyframes wr-flota{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}
@keyframes wr-giro{to{transform:rotate(360deg)}}
@keyframes wr-late{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes wr-crece{from{transform:scaleY(0)}to{transform:scaleY(1)}}
@keyframes wr-dibuja{from{stroke-dashoffset:900}to{stroke-dashoffset:0}}
@keyframes wr-cae{0%{transform:translateY(-30px);opacity:0}15%{opacity:1}100%{transform:translateY(60px);opacity:0}}
.wr-f1{animation:wr-flota 5s ease-in-out infinite}.wr-f2{animation:wr-flota 6.5s ease-in-out infinite .8s}.wr-f3{animation:wr-flota 4.2s ease-in-out infinite 1.6s}
.wr-gira{animation:wr-giro 9s linear infinite}.wr-gira-lento{animation:wr-giro 40s linear infinite}
.wr-late{animation:wr-late 3s ease-in-out infinite}
.wr-barras rect{transform-box:fill-box;transform-origin:bottom;animation:wr-crece .9s cubic-bezier(.2,.8,.2,1) both}
.wr-traza{stroke-dasharray:900;animation:wr-dibuja 1.6s cubic-bezier(.4,0,.2,1) both}
.wr-onda{animation:wr-flota 4s ease-in-out infinite}
.wr-confeti{animation:wr-cae 3.2s linear infinite}
@media (prefers-reduced-motion:reduce){.wr-deco *{animation:none!important}}
@keyframes wr-in{from{opacity:0;transform:translateY(24px) scale(.98)}to{opacity:1;transform:none}}
.wr-k{font-size:15px;font-weight:800;opacity:.85;margin-bottom:12px}
.wr-h1{font-weight:900;font-size:clamp(34px,9vw,76px);line-height:.95;letter-spacing:-.02em;overflow-wrap:anywhere}
.wr-h2{font-weight:900;font-size:clamp(30px,7vw,56px);line-height:1}
.wr-big{font-weight:900;font-size:min(11vw,104px);line-height:.95;letter-spacing:-.03em;margin:10px 0;white-space:nowrap}
.wr-t{font-size:clamp(17px,3.6vw,22px);font-weight:500;max-width:30ch;margin-top:14px}
.wr-t b{font-weight:800}
.wr-bars{position:absolute;top:14px;left:14px;right:14px;display:flex;gap:5px;z-index:5}
.wr-bars i{flex:1;height:4px;border-radius:2px;background:rgba(255,255,255,.3);overflow:hidden}
.wr-bars i b{display:block;height:100%;width:0;background:#fff}
.wr-bars i.wr-ya b{width:100%}
.wr-bars i.wr-va b{animation:wr-bar ${DURACION}ms linear forwards}
@keyframes wr-bar{from{width:0}to{width:100%}}
.wr-ui{position:absolute;top:28px;right:14px;z-index:6;display:flex;gap:8px}
.wr-btn{font:inherit;font-weight:800;font-size:14px;color:#fff;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.4);border-radius:999px;padding:10px 16px;min-height:44px;cursor:pointer}
.wr-btn:focus-visible{outline:2px solid #fff;outline-offset:2px}
.wr-hint{position:absolute;bottom:14px;left:0;right:0;text-align:center;font-size:13px;opacity:.7;z-index:5;pointer-events:none}
.wr-tap{position:absolute;top:80px;bottom:100px;z-index:4;background:none;border:0;cursor:pointer;padding:0}
.wr-ctl{position:absolute;bottom:44px;left:0;right:0;display:flex;justify-content:center;gap:10px;z-index:6}
.wr-ctl .wr-btn{font-size:15px;min-width:48px;padding:0 16px;background:rgba(0,0,0,.25);border-color:rgba(255,255,255,.45)}
.wr-light .wr-btn{color:#1d1a10;background:rgba(255,255,255,.45);border-color:rgba(0,0,0,.3)}
.wr-light .wr-bars i{background:rgba(0,0,0,.22)}
.wr-light .wr-bars i b{background:#1d1a10}
.wr-light .wr-hint{color:#1d1a10}
.wr-months{display:flex;align-items:flex-end;gap:6px;height:min(38vh,260px);margin-top:22px}
.wr-months div{flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:6px;height:100%;font-size:12px;font-weight:800}
.wr-months span{display:block;width:100%;border-radius:6px 6px 0 0;background:rgba(255,248,234,.35);transform-origin:bottom;animation:wr-grow .9s cubic-bezier(.2,.8,.2,1) both}
.wr-months .wr-hi span{background:#ffd34d}
.wr-months .wr-lo span{background:#ff7a6b}
@keyframes wr-grow{from{transform:scaleY(0)}}
.wr-top{list-style:none;padding:0;margin-top:18px;display:grid;gap:8px}
.wr-top li{display:grid;grid-template-columns:2.2em 1fr auto;gap:10px;align-items:baseline;font-size:clamp(15px,3.2vw,19px);font-weight:800;animation:wr-in .5s both}
.wr-top li em{font-style:normal;font-size:1.4em;opacity:.6}
.wr-top li small{font-weight:500;opacity:.85;font-size:inherit}
.wr-gauge{width:min(260px,70%);margin:4px 0 -6px}.wr-gauge svg{width:100%;display:block}
.wr-gauge-fondo{fill:none;stroke:rgba(255,248,234,.18);stroke-width:16;stroke-linecap:round}
.wr-gauge-valor{fill:none;stroke:#ffd54f;stroke-width:16;stroke-linecap:round;stroke-dasharray:267;stroke-dashoffset:267;animation:wr-llena 1.4s .2s cubic-bezier(.2,.8,.2,1) forwards}
@keyframes wr-llena{to{stroke-dashoffset:var(--wr-v)}}
.wr-hbar{display:grid;gap:10px;margin-top:18px;max-width:520px}
.wr-hbar div{display:grid;grid-template-columns:130px 1fr auto;align-items:center;gap:10px;font-size:14px}
.wr-hbar i{display:block;height:14px;border-radius:7px;background:#ffd54f;transform-origin:left;animation:wr-ancho 1s cubic-bezier(.2,.8,.2,1) both}
.wr-hbar div+div i{background:#ff8a65}
@keyframes wr-ancho{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.wr-fila{display:flex;align-items:center;gap:20px;flex-wrap:wrap}
.wr-dona{position:relative;width:132px;height:132px;flex:none}.wr-dona svg{width:100%;height:100%;transform:rotate(-90deg)}
.wr-dona b{position:absolute;inset:0;display:grid;place-items:center;font-size:30px;font-weight:900}
.wr-dona-fondo{fill:none;stroke:rgba(255,248,234,.18);stroke-width:14}
.wr-dona-valor{fill:none;stroke:#ffd54f;stroke-width:14;stroke-linecap:round;stroke-dasharray:314;stroke-dashoffset:314;animation:wr-llena 1.4s .2s cubic-bezier(.2,.8,.2,1) forwards}
.wr-meta{margin:22px 0 6px;max-width:560px}
.wr-meta-pista{height:22px;border-radius:11px;background:rgba(255,248,234,.16);overflow:hidden;position:relative}
.wr-meta-pista::after{content:"";position:absolute;right:0;top:0;bottom:0;width:4px;background:#ffd54f}
.wr-meta-pista i{display:block;height:100%;border-radius:11px;background:linear-gradient(90deg,#ff8a65,#ffd54f);transform-origin:left;animation:wr-ancho 1.6s .3s cubic-bezier(.2,.8,.2,1) both}
.wr-meta-etq{display:flex;justify-content:space-between;font-size:14px;margin-top:8px;opacity:.9}
.wr-mini{display:flex;align-items:flex-end;gap:8px;height:120px;margin-top:20px;max-width:520px}
.wr-mini div{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:6px}
.wr-mini i{display:block;width:100%;border-radius:6px 6px 2px 2px;background:rgba(255,248,234,.35);transform-origin:bottom;animation:wr-crece .9s cubic-bezier(.2,.8,.2,1) both}
.wr-mini span{font-size:12px;opacity:.8;text-transform:capitalize}
.wr-mini-bajo i{background:#ff8a65}.wr-mini-despues i{background:#ffd54f}.wr-mini-actual i{background:repeating-linear-gradient(45deg,#ffd54f 0 6px,rgba(255,213,79,.45) 6px 12px)}
.wr-split{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:22px}
.wr-split.wr-dos{grid-template-columns:repeat(2,minmax(0,1fr))}
.wr-split div{background:rgba(0,0,0,.18);border-radius:14px;padding:14px;font-size:15px}
.wr-split b{display:block;font-size:clamp(26px,6vw,44px);font-weight:900}
.wr-note{font-size:12px;opacity:.7;margin-top:18px}
@media (prefers-reduced-motion:reduce){.wr-root *,.wr-root *::before,.wr-root *::after{animation-duration:.001ms!important;transition:none!important}}
`;

/** Número que cuenta desde cero hasta `n` al entrar la pantalla. */
function Conteo({ n, q = false }: { n: number; q?: boolean }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const quieto = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion:reduce)').matches;
    if (quieto) { setV(n); return; }
    let raf = 0; const t0 = performance.now();
    const paso = (t: number) => { const k = Math.min(1, (t - t0) / 1400); setV(n * (1 - Math.pow(1 - k, 3))); if (k < 1) raf = requestAnimationFrame(paso); };
    raf = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(raf);
  }, [n]);
  return <>{q ? Q(v) : entero(v)}</>;
}

interface Pantalla { fondo: string; clara?: boolean; contenido: ReactNode; /** dibujo abstracto de fondo */ deco?: TipoDeco }

const INICIALES = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const signo = (pct: number) => `${pct > 0 ? '+' : ''}${pct}%`;
const NUMEROS = ['', 'Un mes', 'Dos meses', 'Tres meses', 'Cuatro meses', 'Cinco meses', 'Seis meses', 'Siete meses', 'Ocho meses', 'Nueve meses', 'Diez meses', 'Once meses'];

/** Las pantallas que tienen datos (una empresa sin evaluaciones no muestra «el servicio estrella», por ejemplo). */
export function pantallasWrapped(d: WrappedDatos, cierre: CierreWrapped): Pantalla[] {
  const p: Pantalla[] = [];
  const hayFacturas = d.facturas.n > 0;
  p.push({ fondo: '#0f3d33', deco: 'intro', contenido: <>
    <div className="wr-k">{d.empresa}</div>
    <h1 className="wr-h1">Nuestro Wrapped {d.anio}</h1>
    <p className="wr-t">{d.servicios.total > 0 ? 'Un año de facturas, cobros y miles de evaluaciones, contado en números.' : 'Un año de facturas y cobros, contado en números.'}</p>
    {d.enCurso && <p className="wr-note">Cifras de facturación y cobro de {d.empresa} al {fechaLarga(d.corte)}.</p>}
  </> });
  if (!hayFacturas) {
    p.push({ fondo: '#14211d', deco: 'vacio', contenido: <><h2 className="wr-h2">Todavía no hay facturas de {d.anio}.</h2><p className="wr-t">Cuando las haya, este resumen se arma solo.</p></> });
    return p;
  }
  p.push({ fondo: '#e8b923', clara: true, deco: 'facturado', contenido: <>
    <div className="wr-k">Este año facturamos</div>
    <div className="wr-big"><Conteo n={d.facturado.sinIva} q /></div>
    <p className="wr-t">sin IVA. Con IVA: <b>{Q(d.facturado.conIva)}</b>. Un promedio de <b>{Q(d.facturado.promedioMensual)}</b> cada mes.</p>
    {d.comparacion && <p className="wr-t">{d.comparacion.pct >= 0 ? <>Facturamos <b>{d.comparacion.pct}% más</b></> : <>Facturamos <b>{Math.abs(d.comparacion.pct)}% menos</b></>} que en {d.comparacion.anioAnterior}{d.comparacion.mismoPeriodo ? ' a la misma fecha' : ''}.</p>}
  </> });
  p.push({ fondo: '#1b4fd8', deco: 'facturas', contenido: <>
    <div className="wr-k">Emitimos</div>
    <div className="wr-big"><Conteo n={d.facturas.n} /></div>
    <h2 className="wr-h2">{d.facturas.n === 1 ? 'factura' : 'facturas'}</h2>
    {d.facturas.diaTop && d.facturas.diaTop.n > 1 && <p className="wr-t">El día más intenso fue el <b>{fechaLarga(d.facturas.diaTop.fecha, false)}</b>: {d.facturas.diaTop.n} facturas en un solo día.</p>}
  </> });
  if (d.cobrado.n > 0) p.push({ fondo: '#0e7a5c', deco: 'cobro', contenido: <>
    <div className="wr-k">Y cobramos</div>
    <div className="wr-big"><Conteo n={d.cobrado.monto} q /></div>
    <p className="wr-t">en <b>{entero(d.cobrado.n)} cobros</b>: equivale al <b>{d.cobrado.pct}%</b> de lo facturado con IVA.{d.cobrado.mesTop ? <> {nombreMes(d.cobrado.mesTop, true)} fue el mes que más dinero entró.</> : null}</p>
  </> });
  const cz = d.cobranza;
  if (cz && cz.dias > 0) {
    const dif = cz.primerSemestre !== null && cz.segundoSemestre !== null ? cz.segundoSemestre - cz.primerSemestre : null;
    const escala = Math.max(60, cz.dias, cz.primerSemestre ?? 0, cz.segundoSemestre ?? 0);
    p.push({ fondo: '#1d3b8f', deco: 'cobranza', contenido: <>
      <div className="wr-k">Cobranza</div>
      <div className="wr-gauge" aria-hidden="true">
        <svg viewBox="0 0 200 110"><path d="M15 100 A85 85 0 0 1 185 100" className="wr-gauge-fondo" /><path d="M15 100 A85 85 0 0 1 185 100" className="wr-gauge-valor" style={{ ['--wr-v' as string]: String(Math.round(267 * (1 - Math.min(1, cz.dias / escala)))) }} /></svg>
      </div>
      <div className="wr-big"><Conteo n={cz.dias} /> días</div>
      <p className="wr-t">es lo que tarda, en promedio, en entrar el dinero de una factura{dif === null ? '.' : dif >= 3 ? <>. En la segunda mitad del año tardó <b>{dif} días más</b>: ahí hay espacio para mejorar.</> : dif <= -3 ? <>, y en la segunda mitad del año cobramos <b>{Math.abs(dif)} días más rápido</b>.</> : <>, y lo mantuvimos todo el año.</>}</p>
      {cz.primerSemestre !== null && cz.segundoSemestre !== null && <div className="wr-hbar">
        {[['Enero a junio', cz.primerSemestre], ['Julio a diciembre', cz.segundoSemestre]].map(([t, v], i) => <div key={i}><span>{t}</span><i style={{ width: `${Math.round(Number(v) / escala * 100)}%`, animationDelay: `${300 + i * 200}ms` }} /><b>{v} días</b></div>)}
      </div>}
    </> });
  }
  if (d.mejorMes) {
    const max = Math.max(...d.meses, 1);
    p.push({ fondo: '#14211d', deco: 'meses', contenido: <>
      <div className="wr-k">Mes a mes (sin IVA)</div>
      <h2 className="wr-h2">{nombreMes(d.mejorMes.mes, true)} fue el mejor mes.{d.peorMes && d.peorMes.mes !== d.mejorMes.mes ? ` ${nombreMes(d.peorMes.mes, true)}, el más flojo.` : ''}</h2>
      <div className="wr-months" role="img" aria-label="Facturación de cada mes">
        {d.meses.map((m, i) => <div key={i} className={i + 1 === d.mejorMes?.mes ? 'wr-hi' : i + 1 === d.peorMes?.mes ? 'wr-lo' : ''}><span style={{ height: `${(m / max * 100).toFixed(1)}%`, animationDelay: `${i * 60}ms` }} />{INICIALES[i]}</div>)}
      </div>
      <p className="wr-t" style={{ fontSize: 16 }}>{nombreMes(d.mejorMes.mes, true)}: <b>{Q(d.mejorMes.monto)}</b>{d.peorMes && d.peorMes.mes !== d.mejorMes.mes ? <> · {nombreMes(d.peorMes.mes, true)}: <b>{Q(d.peorMes.monto)}</b></> : null}</p>
    </> });
  }
  const { creciendo, salto, remontada } = d.rachas;
  if (creciendo || salto) p.push({ fondo: '#e4572e', deco: 'remontada', contenido: <>
    <div className="wr-k">Rachas y remontadas</div>
    {creciendo
      ? <><h2 className="wr-h2">{NUMEROS[creciendo.length] ?? `${creciendo.length} meses`} seguidos creciendo</h2>
        <p className="wr-t">{creciendo.map((m, i) => <span key={m.mes}>{i === 0 ? nombreMes(m.mes, true) : `${i === creciendo.length - 1 ? ' y ' : ', '}${nombreMes(m.mes)}`} {i === 0 ? 'subió' : 'otro'} <b>{m.pct}%</b></span>)}.</p></>
      : <h2 className="wr-h2">El gran salto del año</h2>}
    <div className={`wr-split ${remontada ? 'wr-dos' : 'wr-dos'}`}>
      {salto && <div><b>{signo(salto.pct)}</b>{nombreMes(salto.mes)} contra {nombreMes(salto.mes - 1)}: el gran salto del año</div>}
      {remontada && <div><b>{signo(remontada.pct)}</b>{nombreMes(remontada.mes)} se recuperó después de {nombreMes(remontada.mes - 1)}</div>}
    </div>
  </> });
  const rec = d.recuperacion;
  if (rec) {
    const rango = (a: number, b: number) => a === b ? nombreMes(a) : `${a + 1 === b ? '' : 'de '}${nombreMes(a)} ${a + 1 === b ? 'y' : 'a'} ${nombreMes(b)}`;
    const barras = [
      ...(rec.antes ? Array.from({ length: rec.antes.hasta - rec.antes.desde + 1 }, (_, i) => ({ mes: rec.antes!.desde + i, tipo: 'antes' })) : []),
      { mes: rec.mesBajo, tipo: 'bajo' },
      ...Array.from({ length: rec.despues.hasta - rec.despues.desde + 1 }, (_, i) => ({ mes: rec.despues.desde + i, tipo: 'despues' })),
      ...(rec.mesActual ? [{ mes: rec.mesActual.mes, tipo: 'actual' }] : []),
    ];
    const tope = Math.max(...barras.map(b => d.meses[b.mes - 1] ?? 0), 1);
    const vsAntes = rec.antes && rec.pctVsAntes !== null
      ? (rec.pctVsAntes >= 3 ? <> y <b>{rec.pctVsAntes}% más</b> que {rango(rec.antes.desde, rec.antes.hasta)}</>
        : rec.pctVsAntes <= -3 ? <>; todavía <b>{Math.abs(rec.pctVsAntes)}% abajo</b> de {rango(rec.antes.desde, rec.antes.hasta)} ({Q(rec.antes.promedio)} al mes)</>
        : <>: ya estamos al nivel de {rango(rec.antes.desde, rec.antes.hasta)} ({Q(rec.antes.promedio)} al mes)</>)
      : null;
    p.push({ fondo: '#0e5a73', deco: 'remontada', contenido: <>
      <div className="wr-k">Después de {nombreMes(rec.mesBajo)}</div>
      <h2 className="wr-h2">{rec.pctVsBajo > 0 ? 'Nos levantamos' : `Seguimos empujando después de ${nombreMes(rec.mesBajo)}`}</h2>
      {rec.pctVsBajo > 0 && <div className="wr-big">{signo(rec.pctVsBajo)}</div>}
      <p className="wr-t">{nombreMes(rec.mesBajo, true)} fue el mes más difícil ({Q(rec.montoBajo)}). {rango(rec.despues.desde, rec.despues.hasta).replace(/^./, c => c.toUpperCase())} promediamos <b>{Q(rec.despues.promedio)}</b> al mes{vsAntes}.{rec.mesActual ? <> {nombreMes(rec.mesActual.mes, true)} ya va en <b>{Q(rec.mesActual.monto)}</b> y todavía no termina.</> : null}</p>
      <div className="wr-mini" aria-hidden="true">{barras.map(b => <div key={b.mes} className={`wr-mini-${b.tipo}`}><i style={{ height: `${Math.max(6, Math.round((d.meses[b.mes - 1] ?? 0) / tope * 100))}%` }} /><span>{nombreMes(b.mes).slice(0, 3)}</span></div>)}</div>
    </> });
  }
  if (d.servicios.estrella) p.push({ fondo: '#0b2a4a', deco: 'servicio', contenido: <>
    <div className="wr-k">El servicio estrella</div>
    <h1 className="wr-h1">{d.servicios.estrella.nombre}</h1>
    <div className="wr-big"><Conteo n={d.servicios.estrella.n} /></div>
    <p className="wr-t">evaluaciones este año: el <b>{d.servicios.estrella.pct}%</b> de todas las que hicimos.</p>
    <div className={`wr-split ${d.servicios.familias.length === 2 ? 'wr-dos' : ''}`}>
      {d.servicios.familias.map(f => <div key={f.nombre}><b>{entero(f.n)}</b>{f.nombre}</div>)}
    </div>
  </> });
  const uno = d.clientes.top[0];
  if (uno) p.push({ fondo: '#c2185b', deco: 'cliente', contenido: <>
    <div className="wr-k">Cliente número 1</div>
    <h1 className="wr-h1">{uno.nombre}</h1>
    <div className="wr-big">{Q(uno.monto)}</div>
    <p className="wr-t">{uno.pct}% de todo lo facturado en el año, en {uno.facturas} {uno.facturas === 1 ? 'factura' : 'facturas'}.</p>
  </> });
  if (d.clientes.top.length > 1) p.push({ fondo: '#f4ead2', clara: true, deco: 'top', contenido: <>
    <div className="wr-k">Los {d.clientes.top.length} clientes que más facturamos</div>
    <ol className="wr-top">{d.clientes.top.map((c, i) => <li key={i} style={{ animationDelay: `${i * 90}ms` }}><em>{i + 1}</em><span>{c.nombre}</span><small>{Q(c.monto)}</small></li>)}</ol>
  </> });
  p.push({ fondo: '#5b2bd1', deco: 'personas', contenido: <>
    <div className="wr-k">Trabajamos con</div>
    <div className="wr-big"><Conteo n={d.clientes.distintos} /></div>
    <h2 className="wr-h2">{d.clientes.distintos === 1 ? 'cliente' : 'clientes distintos'}</h2>
    <p className="wr-t">{d.personas > 0 ? <>Detrás de todo, <b>{entero(d.personas)} personas evaluadas</b>. Y la </> : 'La '}factura más grande del año fue de <b>{Q(d.facturaMayor)}</b>.</p>
  </> });
  const rc = d.recurrencia;
  if (rc && rc.total >= 10 && rc.dosOMas > 0) {
    const pct = Math.round(rc.dosOMas / rc.total * 100);
    p.push({ fondo: '#00695c', deco: 'vuelven', contenido: <>
      <div className="wr-k">Los que vuelven</div>
      <div className="wr-fila">
        <div className="wr-dona" aria-hidden="true"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="50" className="wr-dona-fondo" /><circle cx="60" cy="60" r="50" className="wr-dona-valor" style={{ ['--wr-v' as string]: String(Math.round(314 * (1 - pct / 100))) }} /></svg><b>{pct}%</b></div>
        <div><div className="wr-big"><Conteo n={rc.dosOMas} /></div><h2 className="wr-h2" style={{ fontSize: 'clamp(22px,5vw,36px)' }}>clientes nos contrataron en más de un mes</h2></div>
      </div>
      <p className="wr-t">{pct >= 50 ? 'Más de la mitad' : `El ${pct}%`} de los {entero(rc.total)} clientes con los que trabajamos regresó.{rc.seisOMas > 0 ? <> <b>{entero(rc.seisOMas)}</b> estuvieron con nosotros 6 meses o más.</> : null}</p>
    </> });
  }
  const mt = d.meta;
  if (mt) {
    const avance = Math.min(100, Math.round(mt.ritmo / mt.monto * 100));
    p.push({ fondo: '#3a1c71', deco: 'meta', contenido: <>
      <div className="wr-k">Lo que viene</div>
      <h2 className="wr-h2">La meta: {Q(mt.monto)} al mes</h2>
      <div className="wr-meta" aria-hidden="true">
        <div className="wr-meta-pista"><i style={{ width: `${avance}%` }} /></div>
        <div className="wr-meta-etq"><span>Hoy: <b>{Q(mt.ritmo)}</b> al mes</span><span>Meta</span></div>
      </div>
      <p className="wr-t">{mt.falta > 0 ? <>Para llegar hay que crecer <b>{mt.falta}%</b> sobre el ritmo de los últimos meses.</> : <>El ritmo de los últimos meses ya alcanza la meta.</>}{mt.mejorMes && mt.mejorMes.monto >= mt.monto ? <> Ya lo hicimos una vez: en {nombreMes(mt.mejorMes.mes)} facturamos <b>{Q(mt.mejorMes.monto)}</b>.</> : null}</p>
    </> });
  }
  p.push({ fondo: '#0f3d33', deco: 'cierre', contenido: <>
    <div className="wr-k">{d.empresa} · Cierre {d.anio}</div>
    <h1 className="wr-h1" style={{ fontSize: 'clamp(30px,7vw,60px)' }}>{cierre.titulo}</h1>
    <p className="wr-t" style={{ whiteSpace: 'pre-line', maxWidth: '36ch' }}>{cierre.texto}</p>
    <p className="wr-note">{d.empresa} · Finanzas</p>
  </> });
  return p;
}

/* ── Dibujos abstractos de fondo (facturas, monedas, barras…), al estilo de las historias de Spotify ── */
type TipoDeco = 'intro' | 'vacio' | 'facturado' | 'facturas' | 'cobro' | 'cobranza' | 'meses' | 'remontada' | 'servicio' | 'cliente' | 'top' | 'personas' | 'vuelven' | 'meta' | 'cierre';
function Factura({ x, y, r = 0, s = 1, c, cl = 'wr-f1' }: { x: number; y: number; r?: number; s?: number; c: string; cl?: string }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`}><g className={cl}>
      <path d="M0 0h70v86l-7-6-7 6-7-6-7 6-7-6-7 6-7-6-7 6-7-6-7 6z" fill="none" stroke={c} strokeWidth="3" strokeLinejoin="round" />
      <path d="M12 16h30M12 28h46M12 40h38M12 52h46" stroke={c} strokeWidth="3" strokeLinecap="round" />
      <text x="58" y="70" fill={c} fontSize="16" fontWeight="800" textAnchor="end" fontFamily="inherit">Q</text>
    </g></g>
  );
}
function Moneda({ x, y, r = 22, c, cl = 'wr-f2' }: { x: number; y: number; r?: number; c: string; cl?: string }) {
  return <g className={cl}><circle cx={x} cy={y} r={r} fill="none" stroke={c} strokeWidth="3" /><circle cx={x} cy={y} r={r * .72} fill="none" stroke={c} strokeWidth="1.5" strokeDasharray="3 4" /><text x={x} y={y + r * .38} fill={c} fontSize={r * 1.05} fontWeight="800" textAnchor="middle" fontFamily="inherit">Q</text></g>;
}
const Chispa = ({ x, y, k = 1, c }: { x: number; y: number; k?: number; c: string }) => <path className="wr-gira" style={{ transformOrigin: `${x}px ${y}px` }} d={`M${x} ${y - 14 * k}L${x + 4 * k} ${y - 4 * k}L${x + 14 * k} ${y}L${x + 4 * k} ${y + 4 * k}L${x} ${y + 14 * k}L${x - 4 * k} ${y + 4 * k}L${x - 14 * k} ${y}L${x - 4 * k} ${y - 4 * k}z`} fill={c} />;

function Deco({ tipo, clara }: { tipo: TipoDeco; clara: boolean }) {
  const c = clara ? 'rgba(29,26,16,.16)' : 'rgba(255,248,234,.16)';
  const f = clara ? 'rgba(29,26,16,.07)' : 'rgba(255,248,234,.07)';
  const a = clara ? 'rgba(29,26,16,.28)' : 'rgba(255,248,234,.30)';
  // en pantallas anchas el dibujo va a los dos lados (en el centro está el texto)
  const esq = (hijos: ReactNode) => <>{['wr-deco', 'wr-deco wr-deco-der'].map(k => <svg key={k} className={k} viewBox="0 0 400 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true">{hijos}</svg>)}</>;
  switch (tipo) {
    case 'intro': return esq(<>
      <circle className="wr-late" cx="360" cy="90" r="150" fill={f} /><circle cx="30" cy="740" r="120" fill={f} />
      <circle cx="360" cy="90" r="95" fill="none" stroke={c} strokeWidth="3" strokeDasharray="10 12" className="wr-gira-lento" style={{ transformOrigin: '360px 90px' }} />
      <Factura x={300} y={600} r={14} c={c} /><Factura x={40} y={150} r={-12} s={.8} c={c} cl="wr-f2" />
      <Chispa x={90} y={420} c={a} /><Chispa x={330} y={330} k={.7} c={a} /><Chispa x={210} y={720} k={.6} c={a} />
    </>);
    case 'vacio': return esq(<><Factura x={160} y={560} r={-8} s={1.3} c={c} /><circle cx="340" cy="130" r="90" fill={f} /></>);
    case 'facturado': return esq(<>
      <rect x="-40" y="40" width="200" height="200" rx="100" fill={f} /><rect x="250" y="560" width="220" height="220" rx="40" fill={f} transform="rotate(18 360 670)" />
      <Factura x={290} y={70} r={12} c={c} /><Factura x={20} y={600} r={-16} s={1.1} c={c} cl="wr-f2" /><Factura x={310} y={430} r={-6} s={.7} c={c} cl="wr-f3" />
      <path d="M0 330 C66 290 133 290 200 330 S333 370 400 330" fill="none" stroke={c} strokeWidth="3" strokeLinecap="round" className="wr-onda" />
      <Chispa x={140} y={120} k={.8} c={a} /><Chispa x={240} y={740} k={.7} c={a} />
    </>);
    case 'facturas': return esq(<>
      {[0, 1, 2, 3, 4].map(i => <Factura key={i} x={250 + i * 6} y={70 + i * 14} r={8 - i * 5} s={.95} c={c} cl={i % 2 ? 'wr-f2' : 'wr-f1'} />)}
      {[0, 1, 2].map(i => <Factura key={`b${i}`} x={10 + i * 8} y={610 - i * 12} r={-10 + i * 7} s={.8} c={c} cl={i % 2 ? 'wr-f3' : 'wr-f2'} />)}
      <g fill={a}>{Array.from({ length: 24 }, (_, i) => <circle key={i} cx={250 + (i % 6) * 22} cy={560 + Math.floor(i / 6) * 22} r="3" />)}</g>
    </>);
    case 'cobro': return esq(<>
      <Moneda x={330} y={110} r={34} c={c} /><Moneda x={270} y={200} r={20} c={c} cl="wr-f3" /><Moneda x={60} y={640} r={40} c={c} cl="wr-f1" />
      <Moneda x={150} y={730} r={22} c={c} /><Moneda x={350} y={560} r={26} c={c} cl="wr-f3" />
      <path d="M40 120 h60 M40 140 h40 M40 160 h70" stroke={c} strokeWidth="3" strokeLinecap="round" />
      <path d="M250 640 l20 20 l40 -46" fill="none" stroke={a} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    </>);
    case 'meses': return esq(<>
      <g className="wr-barras">{[40, 70, 55, 90, 60, 30, 45, 75, 80, 65, 95, 70].map((h, i) => <rect key={i} x={14 + i * 32} y={800 - h * 1.6} width="20" height={h * 1.6} rx="5" fill={i === 3 ? a : f} stroke={c} strokeWidth="1.5" style={{ animationDelay: `${i * 40}ms` }} />)}</g>
      <circle cx="350" cy="80" r="60" fill="none" stroke={c} strokeWidth="3" strokeDasharray="6 10" className="wr-gira-lento" style={{ transformOrigin: '350px 80px' }} />
    </>);
    case 'remontada': return esq(<>
      <path d="M-10 700 L80 640 L140 670 L230 520 L290 560 L410 330" fill="none" stroke={a} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" className="wr-traza" />
      <path d="M380 320 l34 6 l-10 32" fill="none" stroke={a} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      <g fill={f}>{Array.from({ length: 6 }, (_, i) => <rect key={i} x={20 + i * 64} y={760 - i * 40} width="44" height={40 + i * 40} rx="8" />)}</g>
      <Chispa x={330} y={120} c={a} /><Chispa x={60} y={180} k={.6} c={a} />
    </>);
    case 'servicio': return esq(<>
      {[60, 100, 140, 180].map((r, i) => <circle key={r} cx="340" cy="140" r={r} fill="none" stroke={c} strokeWidth={i === 0 ? 3 : 1.5} strokeDasharray={i % 2 ? '4 8' : undefined} />)}
      <path d="M340 140 L340 -40 A180 180 0 0 1 515 180 z" fill={f} className="wr-gira-lento" style={{ transformOrigin: '340px 140px' }} />
      <path d="M50 610 l24 -42 l24 42 z M120 660 h46 v46 h-46 z" fill="none" stroke={c} strokeWidth="3" strokeLinejoin="round" />
      <circle cx="70" cy="720" r="22" fill="none" stroke={c} strokeWidth="3" />
    </>);
    case 'cliente': return esq(<>
      <g className="wr-gira-lento" style={{ transformOrigin: '320px 150px' }}>{Array.from({ length: 16 }, (_, i) => { const t = (i / 16) * Math.PI * 2; return <line key={i} x1={320 + Math.cos(t) * 70} y1={150 + Math.sin(t) * 70} x2={320 + Math.cos(t) * (i % 2 ? 120 : 150)} y2={150 + Math.sin(t) * (i % 2 ? 120 : 150)} stroke={c} strokeWidth="3" strokeLinecap="round" />; })}</g>
      <path d="M290 165 l-8 -40 l22 18 l16 -28 l16 28 l22 -18 l-8 40 z" fill={a} />
      <text x="40" y="760" fill={f} fontSize="190" fontWeight="900" fontFamily="inherit">#1</text>
    </>);
    case 'top': return esq(<>
      <g fill={f} stroke={c} strokeWidth="2"><rect x="262" y="740" width="40" height="70" rx="6" /><rect x="306" y="712" width="40" height="98" rx="6" /><rect x="350" y="756" width="40" height="54" rx="6" /></g>
      <text x="326" y="702" fill={a} fontSize="22" fontWeight="800" textAnchor="middle" fontFamily="inherit">1</text>
      <Factura x={10} y={660} r={-14} s={.8} c={c} /><Moneda x={150} y={740} r={24} c={c} />
    </>);
    case 'personas': return esq(<>
      <g fill={c}>{Array.from({ length: 60 }, (_, i) => { const x = 20 + (i % 10) * 40, y = 560 + Math.floor(i / 10) * 40; return <g key={i} className={i % 7 === 0 ? 'wr-late' : undefined}><circle cx={x} cy={y} r="7" /><path d={`M${x - 11} ${y + 22} a11 11 0 0 1 22 0 z`} /></g>; })}</g>
      <circle cx="330" cy="110" r="110" fill={f} /><Chispa x={300} y={100} c={a} />
    </>);
    case 'cobranza': return esq(<>
      <circle cx="330" cy="120" r="80" fill="none" stroke={c} strokeWidth="3" /><path d="M330 120 V70 M330 120 L365 140" stroke={a} strokeWidth="6" strokeLinecap="round" className="wr-gira-lento" style={{ transformOrigin: '330px 120px' }} />
      {Array.from({ length: 12 }, (_, i) => { const t = i / 12 * Math.PI * 2; return <circle key={i} cx={330 + Math.cos(t) * 66} cy={120 + Math.sin(t) * 66} r="3" fill={c} />; })}
      <Factura x={30} y={630} r={-10} c={c} /><Moneda x={150} y={720} r={24} c={c} cl="wr-f3" />
      <path d="M110 660 h30 l-8 -8 M140 660 l-8 8" stroke={a} strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" className="wr-f2" />
    </>);
    case 'vuelven': return esq(<>
      <g className="wr-gira-lento" style={{ transformOrigin: '320px 140px' }}><path d="M250 140 A70 70 0 0 1 380 110" fill="none" stroke={a} strokeWidth="6" strokeLinecap="round" /><path d="M370 92 l12 20 l-22 4" fill="none" stroke={a} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" /><path d="M390 140 A70 70 0 0 1 260 170" fill="none" stroke={c} strokeWidth="6" strokeLinecap="round" /></g>
      <g fill={c}>{Array.from({ length: 40 }, (_, i) => { const x = 30 + (i % 8) * 44, y = 620 + Math.floor(i / 8) * 40; return <circle key={i} cx={x} cy={y} r={i % 2 ? 6 : 9} className={i % 2 ? undefined : 'wr-late'} style={{ animationDelay: `${(i % 5) * 300}ms` }} />; })}</g>
    </>);
    case 'meta': return esq(<>
      {[110, 80, 50, 20].map((r, i) => <circle key={r} cx="320" cy="140" r={r} fill={i % 2 ? 'none' : f} stroke={c} strokeWidth="3" />)}
      <path d="M200 260 L318 142" stroke={a} strokeWidth="5" strokeLinecap="round" className="wr-traza" /><path d="M318 142 l-22 4 l4 -22" fill={a} />
      <path d="M60 760 V600" stroke={c} strokeWidth="4" /><path d="M60 600 h70 l-14 18 l14 18 h-70" fill={f} stroke={c} strokeWidth="3" className="wr-f1" />
      <Chispa x={110} y={160} k={.8} c={a} /><Chispa x={360} y={330} k={.6} c={a} />
    </>);
    case 'cierre': return esq(<>
      {Array.from({ length: 34 }, (_, i) => { const x = (i * 97) % 400, y = (i * 53) % 800, r = (i * 37) % 180; const col = [a, c, 'rgba(232,185,35,.55)', 'rgba(228,87,46,.45)'][i % 4]; return i % 3 === 0 ? <circle key={i} className="wr-confeti" style={{ animationDelay: `${(i % 9) * 300}ms` }} cx={x} cy={y} r="5" fill={col} /> : <rect key={i} className="wr-confeti" style={{ animationDelay: `${(i % 9) * 300}ms` }} x={x} y={y} width="12" height="5" rx="2" fill={col} transform={`rotate(${r} ${x} ${y})`} />; })}
      <Factura x={300} y={620} r={12} c={c} />
    </>);
  }
}

/* ── Música original, generada en el navegador: house / techno a 128 BPM (misma pieza que el Wrapped 2026 hecho a mano) ──
   Cada 4 frases: intro con filtro que se abre · dos vueltas completas · subida con ruido y redoble (el bombo se corta) · drop. */
const NOTA = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
const BPM = 128, PULSO = 60 / BPM, S16 = PULSO / 4;
const PROGRESION = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 59], [55, 59, 62, 65]]; // Am7 Fmaj7 Cmaj7 G7
const ACIDA = [0, 0, 12, 0, 0, 10, 0, 12, 0, 0, 15, 0, 12, 0, 7, 10];

function crearMotor(ac: AudioContext): () => (t0: number) => number {
  const master = ac.createGain(); master.gain.value = .5;
  const comp = ac.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
  master.connect(comp).connect(ac.destination);
  const ruido = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const dr = ruido.getChannelData(0); for (let i = 0; i < dr.length; i++) dr[i] = Math.random() * 2 - 1;
  const duck = ac.createGain(); duck.connect(master); // sidechain: baja con cada bombo
  const pad = ac.createGain(); const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400; pad.connect(lp).connect(duck);

  const env = (g: GainNode, t: number, at: number, d: number, pk: number) => { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(pk, t + at); g.gain.exponentialRampToValueAtTime(.0001, t + d); };
  const osc = (tipo: OscillatorType, f: number, t: number, d: number, pk: number, dest: AudioNode, det = 0) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = tipo; o.frequency.value = f; o.detune.value = det; env(g, t, .01, d, pk); o.connect(g).connect(dest); o.start(t); o.stop(t + d + .05); };
  const sonido = (t: number, d: number, pk: number, hp: number) => { const src = ac.createBufferSource(); src.buffer = ruido; const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; const g = ac.createGain(); env(g, t, .002, d, pk); src.connect(f).connect(g).connect(master); src.start(t); src.stop(t + d + .05); };
  const bombo = (t: number) => {
    const o = ac.createOscillator(), g = ac.createGain(); o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(48, t + .12); g.gain.setValueAtTime(1.1, t); g.gain.exponentialRampToValueAtTime(.001, t + .38); o.connect(g).connect(master); o.start(t); o.stop(t + .4);
    duck.gain.cancelScheduledValues(t); duck.gain.setValueAtTime(.15, t); duck.gain.linearRampToValueAtTime(1, t + PULSO * .55);
  };
  const acida = (f: number, t: number, d: number, corte: number) => { const o = ac.createOscillator(), fl = ac.createBiquadFilter(), g = ac.createGain(); o.type = 'sawtooth'; o.frequency.value = f; fl.type = 'lowpass'; fl.Q.value = 14; fl.frequency.setValueAtTime(corte * 3, t); fl.frequency.exponentialRampToValueAtTime(Math.max(120, corte * .4), t + d); env(g, t, .004, d, .13); o.connect(fl).connect(g).connect(duck); o.start(t); o.stop(t + d + .05); };
  const subida = (t: number, d: number) => { const src = ac.createBufferSource(); src.buffer = ruido; src.loop = true; const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 3; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(9000, t + d); const g = ac.createGain(); g.gain.setValueAtTime(.001, t); g.gain.exponentialRampToValueAtTime(.35, t + d); g.gain.setValueAtTime(0, t + d); src.connect(f).connect(g).connect(master); src.start(t); src.stop(t + d + .05); };

  let frase = 0;
  return () => (t0: number) => {
    const sec = frase % 4, largo = 16 * PULSO; // 0 intro filtrada · 1-2 completo · 3 subida
    lp.frequency.cancelScheduledValues(t0);
    if (sec === 0) { lp.frequency.setValueAtTime(500, t0); lp.frequency.exponentialRampToValueAtTime(2400, t0 + largo); }
    else if (sec === 3) { lp.frequency.setValueAtTime(2400, t0); lp.frequency.exponentialRampToValueAtTime(700, t0 + largo * .75); lp.frequency.exponentialRampToValueAtTime(5000, t0 + largo); }
    else lp.frequency.setValueAtTime(3200, t0);
    PROGRESION.forEach((acorde, ci) => {
      const t = t0 + ci * 4 * PULSO, raiz = acorde[0] - 24;
      for (let b = 0; b < 4; b++) {
        const tb = t + b * PULSO;
        if (!(sec === 3 && ci === 3 && b >= 2)) bombo(tb);
        if (b % 2 === 1) { sonido(tb, .16, .4, 1200); osc('triangle', 220, tb, .08, .2, master); } // aplauso
        sonido(tb + PULSO / 2, .13, .2, 6000); // platillo abierto a contratiempo
        if (sec > 0) for (let k = 0; k < 4; k++) sonido(tb + k * S16, .025, k % 2 ? .07 : .11, 9500);
        osc('sine', NOTA(raiz), tb + PULSO / 2, PULSO * .42, .35, duck); // sub bajo
      }
      for (let k = 0; k < 16; k++) { if (sec === 0 && k % 4) continue; acida(NOTA(raiz + 12 + ACIDA[k]), t + k * S16, S16 * .9, sec === 3 ? 600 + k * 90 : 1400); }
      for (const off of [0, 1.5, 2.5]) { const ts = t + off * PULSO; acorde.forEach(n => { osc('sawtooth', NOTA(n), ts, PULSO * .32, .04, pad, -10); osc('sawtooth', NOTA(n), ts, PULSO * .32, .04, pad, 10); }); }
      if (sec === 1 || sec === 2) for (let k = 0; k < 8; k++) osc('square', NOTA(acorde[(k * 3) % 4] + 12), t + k * PULSO / 2, PULSO * .25, .04, duck);
    });
    if (sec === 3) { subida(t0 + 8 * PULSO, 8 * PULSO); for (let i = 0; i < 16; i++) sonido(t0 + 12 * PULSO + i * S16, .04, .05 + i * .025, 2500); }
    frase++;
    return largo;
  };
}

export function WrappedPlayer({ datos, cierre, onCerrar }: { datos: WrappedDatos; cierre: CierreWrapped; /** Admin: botón «Cerrar» y tecla Esc */ onCerrar?: () => void }) {
  const pantallas = useMemo(() => pantallasWrapped(datos, cierre), [datos, cierre]);
  const [cur, setCur] = useState(0);
  const ir = useCallback((i: number) => setCur(Math.max(0, Math.min(pantallas.length - 1, i))), [pantallas.length]);

  // avance automático
  useEffect(() => {
    if (cur >= pantallas.length - 1) return;
    const t = setTimeout(() => setCur(c => Math.min(pantallas.length - 1, c + 1)), DURACION);
    return () => clearTimeout(t);
  }, [cur, pantallas.length]);

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); setCur(c => Math.min(pantallas.length - 1, c + 1)); }
      else if (e.key === 'ArrowLeft') setCur(c => Math.max(0, c - 1));
      else if (e.key === 'Escape' && onCerrar) onCerrar();
    };
    addEventListener('keydown', tecla);
    return () => removeEventListener('keydown', tecla);
  }, [pantallas.length, onCerrar]);

  // música
  const audio = useRef<{ ac: AudioContext | null; lazo: ReturnType<typeof setInterval> | null; compas: ((t0: number) => number) | null }>({ ac: null, lazo: null, compas: null });
  const [musica, setMusica] = useState<'apagada' | 'sonando' | 'sin_audio'>('apagada');
  const apagadaAMano = useRef(false);
  const encender = () => {
    try {
      const a = audio.current;
      // iPhone: sin esto Web Audio obedece al interruptor de silencio y no suena nada
      try { const nav = navigator as Navigator & { audioSession?: { type: string } }; if (nav.audioSession) nav.audioSession.type = 'playback'; } catch { /* navegador sin audioSession */ }
      if (!a.ac) { const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext; a.ac = new Ctor(); a.compas = crearMotor(a.ac)(); }
      const ac = a.ac, compas = a.compas!;
      void ac.resume().then(() => {
        if (a.lazo) return;
        let t = ac.currentTime + .1; t += compas(t);
        a.lazo = setInterval(() => { if (t - ac.currentTime < 4) t += compas(t); }, 1000);
      }).catch(() => setMusica('sin_audio'));
      setMusica('sonando');
    } catch { setMusica('sin_audio'); }
  };
  const alternarMusica = () => {
    const a = audio.current;
    if (musica === 'sonando') { apagadaAMano.current = true; if (a.lazo) clearInterval(a.lazo); a.lazo = null; void a.ac?.suspend(); setMusica('apagada'); return; }
    apagadaAMano.current = false; encender();
  };
  // la música arranca sola con el primer toque (los navegadores no dejan sonar nada antes de que la persona toque)
  const primerToque = (ev: React.PointerEvent) => { if ((ev.target as HTMLElement).closest?.('.wr-btn')) return; if (musica === 'apagada' && !apagadaAMano.current && !audio.current.lazo) encender(); };
  useEffect(() => () => { const a = audio.current; if (a.lazo) clearInterval(a.lazo); void a.ac?.close().catch(() => undefined); }, []);

  const actual = pantallas[cur];
  return (
    <div onPointerDownCapture={primerToque} className={`wr-root ${archivo.className}${actual.clara ? ' wr-light' : ''}`} role="region" aria-roledescription="historias" aria-label={`Wrapped ${datos.anio}`}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="wr-bars" aria-hidden="true">{pantallas.map((_, i) => <i key={`${i}-${i === cur ? cur : ''}`} className={i < cur ? 'wr-ya' : i === cur ? 'wr-va' : ''}><b /></i>)}</div>
      <div className="wr-ui">
        <button type="button" className="wr-btn" onClick={alternarMusica}>{musica === 'sonando' ? '❚❚ Pausa' : musica === 'sin_audio' ? 'Sin audio' : '♪ Música'}</button>
        {onCerrar && <button type="button" className="wr-btn" onClick={onCerrar} aria-label="Cerrar el Wrapped">✕ Cerrar</button>}
      </div>
      <button type="button" className="wr-tap" style={{ left: 0, width: '35%' }} aria-label="Anterior" tabIndex={-1} onClick={() => ir(cur - 1)} />
      <button type="button" className="wr-tap" style={{ right: 0, width: '65%' }} aria-label="Siguiente" tabIndex={-1} onClick={() => ir(cur + 1)} />
      <section key={cur} className="wr-s" style={{ background: actual.fondo, color: actual.clara ? '#1d1a10' : '#fff8ea' }} aria-live="polite">
        {actual.deco && <Deco tipo={actual.deco} clara={!!actual.clara} />}<div className="wr-w">{actual.contenido}</div>
      </section>
      <div className="wr-ctl">
        <button type="button" className="wr-btn" aria-label="Anterior" onClick={() => ir(cur - 1)} disabled={cur === 0}>‹</button>
        <button type="button" className="wr-btn" aria-label="Siguiente" onClick={() => ir(cur + 1)} disabled={cur === pantallas.length - 1}>›</button>
      </div>
      <div className="wr-hint">Tocá la pantalla o usá las flechas para avanzar</div>
    </div>
  );
}
