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

interface Pantalla { fondo: string; clara?: boolean; contenido: ReactNode }

const INICIALES = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const signo = (pct: number) => `${pct > 0 ? '+' : ''}${pct}%`;
const NUMEROS = ['', 'Un mes', 'Dos meses', 'Tres meses', 'Cuatro meses', 'Cinco meses', 'Seis meses', 'Siete meses', 'Ocho meses', 'Nueve meses', 'Diez meses', 'Once meses'];

/** Las pantallas que tienen datos (una empresa sin evaluaciones no muestra «el servicio estrella», por ejemplo). */
export function pantallasWrapped(d: WrappedDatos, cierre: CierreWrapped): Pantalla[] {
  const p: Pantalla[] = [];
  const hayFacturas = d.facturas.n > 0;
  p.push({ fondo: '#0f3d33', contenido: <>
    <div className="wr-k">{d.empresa}</div>
    <h1 className="wr-h1">Nuestro Wrapped {d.anio}</h1>
    <p className="wr-t">{d.servicios.total > 0 ? 'Un año de facturas, cobros y miles de evaluaciones, contado en números.' : 'Un año de facturas y cobros, contado en números.'}</p>
    {d.enCurso && <p className="wr-note">Cifras de facturación y cobro de {d.empresa} al {fechaLarga(d.corte)}.</p>}
  </> });
  if (!hayFacturas) {
    p.push({ fondo: '#14211d', contenido: <><h2 className="wr-h2">Todavía no hay facturas de {d.anio}.</h2><p className="wr-t">Cuando las haya, este resumen se arma solo.</p></> });
    return p;
  }
  p.push({ fondo: '#e8b923', clara: true, contenido: <>
    <div className="wr-k">Este año facturamos</div>
    <div className="wr-big"><Conteo n={d.facturado.sinIva} q /></div>
    <p className="wr-t">sin IVA. Con IVA: <b>{Q(d.facturado.conIva)}</b>. Un promedio de <b>{Q(d.facturado.promedioMensual)}</b> cada mes.</p>
    {d.comparacion && <p className="wr-t">{d.comparacion.pct >= 0 ? <>Facturamos <b>{d.comparacion.pct}% más</b></> : <>Facturamos <b>{Math.abs(d.comparacion.pct)}% menos</b></>} que en {d.comparacion.anioAnterior}{d.comparacion.mismoPeriodo ? ' a la misma fecha' : ''}.</p>}
  </> });
  p.push({ fondo: '#1b4fd8', contenido: <>
    <div className="wr-k">Emitimos</div>
    <div className="wr-big"><Conteo n={d.facturas.n} /></div>
    <h2 className="wr-h2">{d.facturas.n === 1 ? 'factura' : 'facturas'}</h2>
    {d.facturas.diaTop && d.facturas.diaTop.n > 1 && <p className="wr-t">El día más intenso fue el <b>{fechaLarga(d.facturas.diaTop.fecha, false)}</b>: {d.facturas.diaTop.n} facturas en un solo día.</p>}
  </> });
  if (d.cobrado.n > 0) p.push({ fondo: '#0e7a5c', contenido: <>
    <div className="wr-k">Y cobramos</div>
    <div className="wr-big"><Conteo n={d.cobrado.monto} q /></div>
    <p className="wr-t">en <b>{entero(d.cobrado.n)} cobros</b>: equivale al <b>{d.cobrado.pct}%</b> de lo facturado con IVA.{d.cobrado.mesTop ? <> {nombreMes(d.cobrado.mesTop, true)} fue el mes que más dinero entró.</> : null}</p>
  </> });
  if (d.mejorMes) {
    const max = Math.max(...d.meses, 1);
    p.push({ fondo: '#14211d', contenido: <>
      <div className="wr-k">Mes a mes (sin IVA)</div>
      <h2 className="wr-h2">{nombreMes(d.mejorMes.mes, true)} fue el mejor mes.{d.peorMes && d.peorMes.mes !== d.mejorMes.mes ? ` ${nombreMes(d.peorMes.mes, true)}, el más flojo.` : ''}</h2>
      <div className="wr-months" role="img" aria-label="Facturación de cada mes">
        {d.meses.map((m, i) => <div key={i} className={i + 1 === d.mejorMes?.mes ? 'wr-hi' : i + 1 === d.peorMes?.mes ? 'wr-lo' : ''}><span style={{ height: `${(m / max * 100).toFixed(1)}%`, animationDelay: `${i * 60}ms` }} />{INICIALES[i]}</div>)}
      </div>
      <p className="wr-t" style={{ fontSize: 16 }}>{nombreMes(d.mejorMes.mes, true)}: <b>{Q(d.mejorMes.monto)}</b>{d.peorMes && d.peorMes.mes !== d.mejorMes.mes ? <> · {nombreMes(d.peorMes.mes, true)}: <b>{Q(d.peorMes.monto)}</b></> : null}</p>
    </> });
  }
  const { creciendo, salto, remontada } = d.rachas;
  if (creciendo || salto) p.push({ fondo: '#e4572e', contenido: <>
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
  if (d.servicios.estrella) p.push({ fondo: '#0b2a4a', contenido: <>
    <div className="wr-k">El servicio estrella</div>
    <h1 className="wr-h1">{d.servicios.estrella.nombre}</h1>
    <div className="wr-big"><Conteo n={d.servicios.estrella.n} /></div>
    <p className="wr-t">evaluaciones este año: el <b>{d.servicios.estrella.pct}%</b> de todas las que hicimos.</p>
    <div className={`wr-split ${d.servicios.familias.length === 2 ? 'wr-dos' : ''}`}>
      {d.servicios.familias.map(f => <div key={f.nombre}><b>{entero(f.n)}</b>{f.nombre}</div>)}
    </div>
  </> });
  const uno = d.clientes.top[0];
  if (uno) p.push({ fondo: '#c2185b', contenido: <>
    <div className="wr-k">Cliente número 1</div>
    <h1 className="wr-h1">{uno.nombre}</h1>
    <div className="wr-big">{Q(uno.monto)}</div>
    <p className="wr-t">{uno.pct}% de todo lo facturado en el año, en {uno.facturas} {uno.facturas === 1 ? 'factura' : 'facturas'}.</p>
  </> });
  if (d.clientes.top.length > 1) p.push({ fondo: '#f4ead2', clara: true, contenido: <>
    <div className="wr-k">Los {d.clientes.top.length} clientes que más facturamos</div>
    <ol className="wr-top">{d.clientes.top.map((c, i) => <li key={i} style={{ animationDelay: `${i * 90}ms` }}><em>{i + 1}</em><span>{c.nombre}</span><small>{Q(c.monto)}</small></li>)}</ol>
  </> });
  p.push({ fondo: '#5b2bd1', contenido: <>
    <div className="wr-k">Trabajamos con</div>
    <div className="wr-big"><Conteo n={d.clientes.distintos} /></div>
    <h2 className="wr-h2">{d.clientes.distintos === 1 ? 'cliente' : 'clientes distintos'}</h2>
    <p className="wr-t">{d.personas > 0 ? <>Detrás de todo, <b>{entero(d.personas)} personas evaluadas</b>. Y la </> : 'La '}factura más grande del año fue de <b>{Q(d.facturaMayor)}</b>.</p>
  </> });
  p.push({ fondo: '#0f3d33', contenido: <>
    <div className="wr-k">{d.empresa} · Cierre {d.anio}</div>
    <h1 className="wr-h1" style={{ fontSize: 'clamp(30px,7vw,60px)' }}>{cierre.titulo}</h1>
    <p className="wr-t" style={{ whiteSpace: 'pre-line', maxWidth: '36ch' }}>{cierre.texto}</p>
    <p className="wr-note">{d.empresa} · Finanzas</p>
  </> });
  return p;
}

/* ── Música original, generada en el navegador (misma pieza que el Wrapped 2026 hecho a mano) ── */
const NOTA = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
const PROGRESION = [[60, 64, 67], [67, 71, 74], [69, 72, 76], [65, 69, 72]];
function tono(ac: AudioContext, f: number, t: number, d: number, tipo: OscillatorType, g: number) {
  const o = ac.createOscillator(), v = ac.createGain();
  o.type = tipo; o.frequency.value = f; v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(g, t + .02); v.gain.exponentialRampToValueAtTime(.0001, t + d);
  o.connect(v).connect(ac.destination); o.start(t); o.stop(t + d + .05);
}
function bombo(ac: AudioContext, t: number) {
  const o = ac.createOscillator(), v = ac.createGain();
  o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(45, t + .25); v.gain.setValueAtTime(.5, t); v.gain.exponentialRampToValueAtTime(.001, t + .3);
  o.connect(v).connect(ac.destination); o.start(t); o.stop(t + .35);
}
function compas(ac: AudioContext, t0: number): number {
  const pulso = 60 / 108;
  PROGRESION.forEach((acorde, ci) => {
    const t = t0 + ci * 4 * pulso;
    acorde.forEach(n => tono(ac, NOTA(n - 12), t, 4 * pulso, 'triangle', .05));
    tono(ac, NOTA(acorde[0] - 24), t, 2 * pulso, 'sine', .18); tono(ac, NOTA(acorde[0] - 24), t + 2 * pulso, 2 * pulso, 'sine', .15);
    for (let s = 0; s < 8; s++) tono(ac, NOTA(acorde[s % 3] + (s > 3 ? 12 : 0)), t + s * pulso / 2, pulso * .45, 'square', .025);
    for (let k = 0; k < 4; k++) bombo(ac, t + k * pulso);
  });
  return 16 * pulso;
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
  const audio = useRef<{ ac: AudioContext | null; lazo: ReturnType<typeof setInterval> | null }>({ ac: null, lazo: null });
  const [musica, setMusica] = useState<'apagada' | 'sonando' | 'sin_audio'>('apagada');
  const alternarMusica = () => {
    try {
      const a = audio.current;
      if (!a.ac) { const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext; a.ac = new Ctor(); }
      const ac = a.ac;
      if (musica === 'sonando') { if (a.lazo) clearInterval(a.lazo); a.lazo = null; void ac.suspend(); setMusica('apagada'); return; }
      void ac.resume();
      let t = ac.currentTime + .1; const largo = compas(ac, t); t += largo;
      a.lazo = setInterval(() => { if (t - ac.currentTime < 4) { compas(ac, t); t += largo; } }, 1000);
      setMusica('sonando');
    } catch { setMusica('sin_audio'); }
  };
  useEffect(() => () => { const a = audio.current; if (a.lazo) clearInterval(a.lazo); void a.ac?.close().catch(() => undefined); }, []);

  const actual = pantallas[cur];
  return (
    <div className={`wr-root ${archivo.className}${actual.clara ? ' wr-light' : ''}`} role="region" aria-roledescription="historias" aria-label={`Wrapped ${datos.anio}`}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="wr-bars" aria-hidden="true">{pantallas.map((_, i) => <i key={`${i}-${i === cur ? cur : ''}`} className={i < cur ? 'wr-ya' : i === cur ? 'wr-va' : ''}><b /></i>)}</div>
      <div className="wr-ui">
        <button type="button" className="wr-btn" onClick={alternarMusica}>{musica === 'sonando' ? '❚❚ Pausa' : musica === 'sin_audio' ? 'Sin audio' : '♪ Música'}</button>
        {onCerrar && <button type="button" className="wr-btn" onClick={onCerrar} aria-label="Cerrar el Wrapped">✕ Cerrar</button>}
      </div>
      <button type="button" className="wr-tap" style={{ left: 0, width: '35%' }} aria-label="Anterior" tabIndex={-1} onClick={() => ir(cur - 1)} />
      <button type="button" className="wr-tap" style={{ right: 0, width: '65%' }} aria-label="Siguiente" tabIndex={-1} onClick={() => ir(cur + 1)} />
      <section key={cur} className="wr-s" style={{ background: actual.fondo, color: actual.clara ? '#1d1a10' : '#fff8ea' }} aria-live="polite">
        <div className="wr-w">{actual.contenido}</div>
      </section>
      <div className="wr-ctl">
        <button type="button" className="wr-btn" aria-label="Anterior" onClick={() => ir(cur - 1)} disabled={cur === 0}>‹</button>
        <button type="button" className="wr-btn" aria-label="Siguiente" onClick={() => ir(cur + 1)} disabled={cur === pantallas.length - 1}>›</button>
      </div>
      <div className="wr-hint">Tocá la pantalla o usá las flechas para avanzar</div>
    </div>
  );
}
