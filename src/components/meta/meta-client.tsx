'use client';

/**
 * META Y ESCENARIOS (038). Admin y contador (la página y las acciones lo exigen; acá solo se pinta).
 * Encabezado (mes, meta sin IVA, barra de avance, días hábiles, ritmo necesario) · Base (A + B + C + D, cada número con
 * período, fuente y enlace) · Ritmo diario de la Agenda (gráfica, veredicto, causa, alertas, quién trae menos) ·
 * Palancas y escenarios (tres armados + uno propio, timing y recurrente por separado, nominal y ponderado) · Plan del
 * mes (acciones con responsable, fecha y avance real) · Supuestos editables.
 * Todo el cálculo es puro (src/lib/meta) y corre acá en vivo: mover una palanca o un supuesto no va al servidor.
 * Montos SIN IVA. Lo que no se puede medir dice «sin datos», nunca 0. Sin diálogos del navegador.
 */
import { useMemo, useState, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { I } from '@/components/common/icons';
import { HelpButton } from '@/components/ayuda/help-button';
import { Q } from '@/lib/utils';
import type { EstadoMeta } from '@/lib/db/meta';
import type { EstadoAnalisis } from '@/lib/db/meta-analisis';
import { etiquetaDia, etiquetaMes, etiquetaMesLarga, mesValido } from '@/lib/meta/calendario';
import { DIAS_GRAFICA, ETIQUETA_LINEA, LINEAS, type DatosMeta, type Linea } from '@/lib/meta/datos';
import {
  NOMBRE_ESCENARIO, PESO_CONFIANZA, Qk, armarEscenario, avancePlan, calcularBase, calcularRitmo, capacidadDe, clienteNuevoDe, escenariosArmados, etiquetaFraccion, nivelesCero, planDesdeEscenario, supuestosPorDefecto, validarPlan,
  type AccionPlan, type Escenario, type EscenarioId, type Esfuerzo, type ModoRitmo, type Nivel3, type Niveles, type PalancaId, type PlanMes, type ResultadoPalanca, type Supuestos, type Tamano, type Valor,
} from '@/lib/meta/escenarios';
import { guardarMetaAction, guardarPlanAction, marcarAccionAction } from '@/app/(app)/meta/actions';
import { ResumenEjecutivo } from './resumen-ejecutivo';

interface Props {
  datos: DatosMeta | null;
  estado: EstadoMeta;
  /** El resumen ejecutivo con IA guardado del mes (039). */
  analisis: EstadoAnalisis;
  puedeGenerarAnalisis: boolean;
  mes: string;
  metaSimulada: number | null;
  puedeGuardar: boolean;
  verMapaPrecios: boolean;
  puedeFacturar: boolean;
  verCobranza: boolean;
}

const SIN = <span className="cell-mute" data-sin-datos>sin datos</span>;
const q0 = (v: number | null | undefined): ReactNode => (v === null || v === undefined ? SIN : Q(Math.round(v)));
const n1 = (v: number | null | undefined): ReactNode => (v === null || v === undefined ? SIN : v.toLocaleString('en-US', { maximumFractionDigits: 1 }));
const pct0 = (v: number): string => `${Math.round(v * 100)} %`;
const aNumero = (t: string): number => { const n = Number(String(t).replace(/[^\d.]/g, '')); return Number.isFinite(n) ? n : 0; };
const COLOR_LINEA: Record<Linea, string> = { poligrafo: 'var(--line-poligrafo)', socio: 'var(--line-socio)', otros: 'var(--line-talenttrack)' };
const ESTADO_DETALLE: Record<string, string> = { borrador: 'Borrador', enviada: 'Enviado', con_observaciones: 'Con observaciones', aprobada: 'Aprobado' };
const NOTA = { fontSize: 11.5, color: 'var(--ink-4)', lineHeight: 1.45 } as const;
const enlace = { color: 'var(--ink)', textDecoration: 'underline', textDecorationColor: 'var(--line-2)', textUnderlineOffset: 3 } as const;

function Origen({ v, defecto }: { v: Valor; defecto?: boolean }) {
  if (defecto && v.origen === 'medido') return <span className="badge badge-outline" data-origen="defecto">por defecto</span>;
  if (v.origen === 'editado') return <span className="badge badge-warn" title="Lo cambiaste en Supuestos" data-origen="editado">editado</span>;
  if (v.origen === 'sin_datos') return <span className="badge badge-mute" data-origen="sin-datos">sin datos</span>;
  return <span className="badge badge-outline" title="Medido con tus datos" data-origen="medido">medido</span>;
}

function BadgeFraccion({ datos }: { datos: DatosMeta }) {
  const e = etiquetaFraccion(datos);
  if (!e) return null;
  return <span className={`badge ${e.baja ? 'badge-warn' : 'badge-outline'}`} style={{ marginLeft: 4 }} data-fraccion-confianza={e.baja ? 'baja' : 'normal'} title={e.baja ? 'Se midió con menos de 3 meses: tomala como una primera señal. Se puede ajustar en Supuestos.' : 'Medida con 3 meses o más'}>{e.texto}</span>;
}

function Plegable({ titulo, n, children, abierto = false, id }: { titulo: string; n?: number; children: ReactNode; abierto?: boolean; id?: string }) {
  return (
    <details open={abierto} data-lista={id} style={{ marginTop: 8 }}>
      <summary style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--ink-2)', userSelect: 'none' }}>{titulo}{n !== undefined ? ` (${n})` : ''}</summary>
      <div className="table-scroll" style={{ marginTop: 6 }}>{children}</div>
    </details>
  );
}

export function MetaClient({ datos, estado, analisis, puedeGenerarAnalisis, mes, metaSimulada, puedeGuardar, verMapaPrecios, puedeFacturar, verCobranza }: Props) {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  const metaInicial = estado.meta?.monto ?? metaSimulada ?? 0;
  const [metaTxt, setMetaTxt] = useState(metaInicial ? String(metaInicial) : '');
  const [sup, setSup] = useState<Supuestos>(supuestosPorDefecto);
  const [modo, setModo] = useState<ModoRitmo>('mes');
  const [activo, setActivo] = useState<EscenarioId>('rapido');
  const [propio, setPropio] = useState<Niveles>(nivelesCero);
  const [borrador, setBorrador] = useState<PlanMes | null>(null);
  const meta = aNumero(metaTxt);
  const hayMeta = meta > 0;
  const sinGuardar = hayMeta && meta !== (estado.meta?.monto ?? 0);

  const base = useMemo(() => (datos ? calcularBase(datos, meta, sup) : null), [datos, meta, sup]);
  const ritmo = useMemo(() => (datos && base ? calcularRitmo(datos, base, modo) : null), [datos, base, modo]);
  const armados = useMemo(() => (datos && base ? escenariosArmados(datos, base, sup) : []), [datos, base, sup]);
  const escPropio = useMemo(() => (datos && base ? armarEscenario('propio', datos, base, sup, propio) : null), [datos, base, sup, propio]);
  const escenarios = useMemo(() => (escPropio ? [...armados, escPropio] : armados), [armados, escPropio]);
  const esc = escenarios.find(e => e.id === activo) ?? escenarios[0] ?? null;
  const avance = useMemo(() => (estado.plan && datos ? avancePlan(estado.plan, datos.facturadoPorClave) : []), [estado.plan, datos]);
  const grafica = useMemo(() => (ritmo ? ritmo.puntos.slice(-DIAS_GRAFICA).map(p => ({ ...p, dia: etiquetaDia(p.fecha) })) : []), [ritmo]);

  const irAMes = (m: string) => { if (mesValido(m)) router.push(`/meta?mes=${m}`); };
  const guardarMeta = () => iniciar(async () => {
    const r = await guardarMetaAction({ mes, monto: meta });
    if (r.ok) { toast.success(`${r.mensaje} ${etiquetaMes(mes)}: ${Q(meta)} sin IVA.`); router.refresh(); } else toast.error(r.error);
  });
  const guardarPlan = () => {
    if (!borrador) return;
    const mal = validarPlan(borrador);
    if (mal) { toast.error(mal); return; }
    iniciar(async () => {
      const r = await guardarPlanAction(borrador);
      if (r.ok) { toast.success(r.mensaje); setBorrador(null); router.refresh(); } else toast.error(r.error);
    });
  };
  const marcar = (a: AccionPlan, hecha: boolean) => iniciar(async () => {
    const r = await marcarAccionAction(a.id!, hecha);
    if (r.ok) { toast.success(r.mensaje); router.refresh(); } else toast.error(r.error);
  });
  // Resumen ejecutivo (039): los números de hoy con la meta del análisis guardado, para avisar si quedó viejo.
  const actualAnalisis = useMemo(() => {
    if (!datos || !analisis.vigente) return null;
    const b = calcularBase(datos, analisis.vigente.metaSinIva, supuestosPorDefecto());
    return { facturado: b.facturado, brecha: b.brecha };
  }, [datos, analisis.vigente]);
  const respaldo = hayMeta && ritmo && armados[0] ? `${ritmo.veredicto} ${armados[0].resumen}` : null;
  const usarEstrategia = (niveles: Niveles, nombre: string) => {
    setPropio(niveles); setActivo('propio');
    toast.success(`«${nombre}» cargada en el escenario propio: ajustá las palancas y guardala como Plan del mes.`);
    requestAnimationFrame(() => document.querySelector('[data-seccion="escenarios"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const copiarAPropio = (e: Escenario) => { setPropio(JSON.parse(JSON.stringify(e.niveles)) as Niveles); setActivo('propio'); };
  const mover = (cambio: Partial<Niveles>) => setPropio(p => ({ ...p, ...cambio }));
  const editable = esc?.id === 'propio';

  return (
    <div className="page" data-pagina="meta">
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>Meta y escenarios <HelpButton tag="meta del mes" /></h1>
          <div className="page-subtitle">Cuánto falta para la meta de <strong>{etiquetaMesLarga(mes)}</strong>, si el ritmo de la Agenda alcanza y qué combinación de palancas la cubre. Montos <strong>sin IVA</strong>. Simular no cambia tarifas ni facturas.{datos ? ` Datos al ${etiquetaDia(datos.hoy)}.` : ''}</div>
        </div>
        <div className="page-actions">
          {verMapaPrecios && <Link href="/admin/precios" className="btn btn-ghost" data-accion="mapa-precios"><I.PieChart size={13} /> Mapa de precios</Link>}
        </div>
      </div>

      {!estado.migracion && <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 12 }} role="status" data-falta-038><div className="card-pad" style={{ fontSize: 13 }}>Falta aplicar la migración <strong>038_meta_escenarios</strong> en esta base: se puede <strong>simular</strong> (escribí la meta abajo), pero no guardar la meta ni el plan. Aplicarla no cambia ningún dato.</div></div>}
      {!datos && <div className="card" style={{ marginBottom: 12 }}><div className="card-pad" style={{ fontSize: 13 }}>Sin conexión a la base: no hay datos para medir.</div></div>}

      {/* 1 · La meta */}
      <div className="card" style={{ marginBottom: 12 }} data-seccion="meta">
        <div className="card-pad" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>Mes<input className="input" type="month" value={mes} onChange={e => irAMes(e.target.value)} data-campo="mes" aria-label="Mes de la meta" /></label>
          <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>Meta sin IVA (Q)<input className="input num" inputMode="decimal" placeholder="350000" value={metaTxt} onChange={e => setMetaTxt(e.target.value)} style={{ width: 150 }} data-campo="meta" aria-label="Meta sin IVA" /></label>
          {puedeGuardar && <button className="btn btn-primary" onClick={guardarMeta} disabled={!hayMeta || !sinGuardar || pendiente || !estado.migracion} data-accion="guardar-meta">Guardar meta</button>}
          <span style={{ ...NOTA, paddingBottom: 8 }} data-estado-meta>
            {!hayMeta ? 'Escribí la meta del mes para ver la brecha.' : sinGuardar ? 'Meta sin guardar: es una simulación.' : `Guardada${estado.meta?.creadoPor ? ` por ${estado.meta.creadoPor}` : ''}.`}
          </span>
        </div>
        {datos && base && (
          <div className="card-pad" style={{ paddingTop: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 5, gap: 8, flexWrap: 'wrap' }}>
              <span><strong data-kpi="facturado">{Q(Math.round(base.facturado))}</strong> facturado en {etiquetaMes(mes)} a la fecha{hayMeta ? <> de <strong>{Q(meta)}</strong></> : null}</span>
              {hayMeta && <span data-kpi="avance"><strong>{pct0(base.avance)}</strong> · faltan {Q(Math.round(Math.max(meta - base.facturado, 0)))}</span>}
            </div>
            <div style={{ height: 12, borderRadius: 6, background: 'var(--bg-2)', overflow: 'hidden', border: '1px solid var(--line-3)' }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(base.avance, 1) * 100)} aria-label="Facturado contra la meta">
              <div style={{ width: `${Math.min(base.avance, 1) * 100}%`, height: '100%', background: base.avance >= 1 ? 'var(--olive)' : 'var(--accent)' }} />
            </div>
            <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)', marginTop: 12 }}>
              <div className="kpi" data-kpi="dias"><div className="kpi-label">Días hábiles restantes</div><div className="kpi-value">{n1(datos.diasRestantes)}</div><div className="kpi-delta"><span className="vs">de {n1(datos.diasMes)} del mes · lunes a viernes sin feriados</span></div></div>
              <div className="kpi" data-kpi="ritmo-necesario" title="(meta − facturado) ÷ días hábiles restantes"><div className="kpi-label">Ritmo diario necesario</div><div className="kpi-value">{hayMeta ? q0(base.ritmoNecesario) : '—'}</div><div className="kpi-delta"><span className="vs">a facturar por día hábil</span></div></div>
              <div className="kpi" data-kpi="proyeccion" title="A ya facturado + B listo para facturar + C producción esperada + D recurrentes"><div className="kpi-label">Proyección</div><div className="kpi-value">{Q(Math.round(base.proyeccion))}</div><div className="kpi-delta"><span className="vs">si no se hace nada distinto</span></div></div>
              <div className="kpi" data-kpi="brecha" title="meta − proyección"><div className="kpi-label">Brecha</div><div className="kpi-value" style={{ color: !hayMeta ? undefined : base.brecha > 0 ? 'var(--wine)' : 'var(--olive)' }}>{!hayMeta ? '—' : base.brecha > 0 ? Q(Math.round(base.brecha)) : `+${Q(Math.round(-base.brecha))}`}</div><div className="kpi-delta"><span className="vs">{!hayMeta ? 'falta la meta' : base.brecha > 0 ? 'falta para la meta' : 'la proyección pasa la meta'}</span></div></div>
            </div>
          </div>
        )}
      </div>

      {/* Resumen ejecutivo con IA (039): muestra lo guardado; entrar a la página nunca llama a la IA */}
      {datos && <ResumenEjecutivo mes={mes} meta={meta} estado={analisis} puedeGenerar={puedeGenerarAnalisis} actual={actualAnalisis} respaldo={respaldo} nivelesCero={nivelesCero()} onUsar={usarEstrategia} />}

      {datos && base && ritmo && (
        <>
          {/* 2 · La base */}
          <div className="card" style={{ marginBottom: 12 }} data-seccion="base">
            <div className="card-head"><div className="card-title">La base: qué pasa si no hacemos nada distinto</div><div className="card-actions" style={NOTA}>últimos 3 meses = {etiquetaMes(datos.ventana.meses[0])} a {etiquetaDia(datos.ventana.hasta)}</div></div>
            <div className="table-scroll">
              <table className="table" data-tabla="base">
                <thead><tr><th>Componente</th><th>De dónde sale</th><th className="num">Monto</th></tr></thead>
                <tbody>
                  <tr data-fila="A"><td className="cell-strong">A · Ya facturado</td><td style={NOTA}>{datos.facturado.facturas} facturas emitidas en {etiquetaMes(mes)} (subtotal, sin anuladas) · <Link href="/reportes/facturacion" style={enlace}>Reporte de facturación</Link></td><td className="num cell-strong">{Q(Math.round(base.facturado))}</td></tr>
                  <tr data-fila="B"><td className="cell-strong">B · Listo para facturar</td><td style={NOTA}>Hoy, {etiquetaDia(datos.hoy)}</td><td className="num cell-strong">{Q(Math.round(base.listo))}</td></tr>
                  <tr data-fila="B-cola"><td style={{ paddingLeft: 26 }}>Cola de Por facturar</td><td style={NOTA}>{datos.cola.pruebas} pruebas con precio de {datos.cola.clientes.length} clientes · <Link href="/por-facturar" style={enlace}>Por facturar</Link></td><td className="num">{Q(Math.round(base.cola))}</td></tr>
                  <tr data-fila="B-detalles"><td style={{ paddingLeft: 26 }}>Detalles vivos</td><td style={NOTA}>{datos.detallesVivos.lista.length} detalles en borrador, enviados, con observaciones o aprobados (su subtotal)</td><td className="num">{Q(Math.round(base.detallesVivos))}</td></tr>
                  <tr data-fila="C"><td className="cell-strong">C · Producción esperada del resto del mes</td><td style={NOTA}>Terminadas por día hábil × {n1(datos.diasRestantes)} días hábiles × precio promedio × fracción que se factura en el mismo mes ({base.fraccion.valor === null ? 'sin datos' : `${(base.fraccion.valor * 100).toFixed(1)} %`}) <Origen v={base.fraccion} />{base.fraccion.origen === 'medido' && <BadgeFraccion datos={datos} />} · <Link href="/por-facturar/produccion" style={enlace}>Producción mensual</Link></td><td className="num cell-strong">{q0(base.produccion)}</td></tr>
                  {base.porLinea.map(l => (
                    <tr key={l.linea} data-fila={`C-${l.linea}`}><td style={{ paddingLeft: 26 }}>{ETIQUETA_LINEA[l.linea]}</td><td style={NOTA}>{l.terminadasDia === null ? 'sin datos de terminadas en la Agenda' : <>{n1(l.terminadasDia)} terminadas por día · {q0(l.precio)} por prueba · {q0(l.qDia)} por día · datos desde {l.desde ? etiquetaDia(l.desde, datos.hoy) : '—'}</>}</td><td className="num">{q0(l.esperado)}</td></tr>
                  ))}
                  <tr data-fila="D"><td className="cell-strong">D · Recurrentes fuera de la Agenda</td><td style={NOTA}>Promedio de {etiquetaMes(datos.ventana.meses[0])} a {etiquetaMes(datos.ventana.meses[2])} de las facturas que no salen de la Agenda, por centro de costo <Origen v={base.recurrentes} /> · <Link href="/reportes/facturacion" style={enlace}>Reporte de facturación</Link></td><td className="num cell-strong">{q0(base.recurrentes.valor)}</td></tr>
                  {base.recurrentes.origen === 'medido' && datos.recurrentes.centros.map(c => (
                    <tr key={c.id || 'sin'} data-fila="D-centro"><td style={{ paddingLeft: 26 }}>{c.nombre}</td><td style={NOTA}>{c.meses.map(m => `${etiquetaMes(m.mes)} ${m.cuenta ? Qk(m.q) : `(${Qk(m.q)} no cuenta)`}`).join(' · ')}{c.cubiertoPorAgenda ? ` · hoy este centro se factura desde la Agenda: solo cuenta desde ${datos.recurrentes.agendaDesde ? etiquetaMes(datos.recurrentes.agendaDesde) : '—'}, para no duplicar B y C` : ''}</td><td className="num">{Q(Math.round(c.promedio))}</td></tr>
                  ))}
                  <tr data-fila="proyeccion" style={{ background: 'var(--bg-2)' }}><td className="cell-strong">Proyección = A + B + C + D</td><td style={NOTA}>{base.sinDatos.length ? `Sin datos de ${base.sinDatos.join(', ')}: no suma (no se inventa).` : 'Todo medido con tus datos.'}</td><td className="num cell-strong" data-valor="proyeccion">{Q(Math.round(base.proyeccion))}</td></tr>
                  <tr data-fila="brecha"><td className="cell-strong">Brecha = meta − proyección</td><td style={NOTA}>{hayMeta ? (base.brecha > 0 ? 'Lo que las palancas tienen que cubrir además de facturar todo lo listo.' : 'La proyección pasa la meta si se factura todo lo listo.') : 'Escribí la meta arriba.'}</td><td className="num cell-strong" data-valor="brecha" style={{ color: !hayMeta ? undefined : base.brecha > 0 ? 'var(--wine)' : 'var(--olive)' }}>{!hayMeta ? '—' : Q(Math.round(base.brecha))}</td></tr>
                </tbody>
              </table>
            </div>
            <div className="card-pad" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, alignItems: 'center' }}>
              <div style={{ fontSize: 12.5, lineHeight: 1.7 }} data-bloque="estacionalidad">
                <div>Mismo mes del año anterior ({etiquetaMes(datos.mismoMesAnioAnterior.mes)}): <strong>{q0(datos.mismoMesAnioAnterior.q)}</strong></div>
                <div>Promedio de 12 meses: <strong>{q0(datos.prom12)}</strong> · de los últimos 3: <strong>{q0(datos.prom3)}</strong></div>
                <div style={NOTA}>Facturación emitida por mes, sin IVA y sin anuladas. La línea es la meta.</div>
              </div>
              <div style={{ width: '100%', height: 150 }} data-grafica="historia">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={datos.historia.map(h => ({ ...h, etiqueta: etiquetaMes(h.mes).slice(0, 3) }))} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--line-3)" vertical={false} />
                    <XAxis dataKey="etiqueta" tick={{ fontSize: 10 }} interval={0} />
                    <YAxis tick={{ fontSize: 10 }} width={42} tickFormatter={(v: number) => Qk(v)} />
                    <Tooltip formatter={(v: number) => Q(Math.round(v))} labelFormatter={(_, p) => (p?.[0]?.payload ? etiquetaMes((p[0].payload as { mes: string }).mes) : '')} />
                    {hayMeta && <ReferenceLine y={meta} stroke="var(--wine)" strokeDasharray="4 4" />}
                    <Bar dataKey="q" name="Facturado" isAnimationActive={false}>{datos.historia.map(h => <Cell key={h.mes} fill={h.mes === datos.mismoMesAnioAnterior.mes ? 'var(--amber)' : 'var(--ink-3)'} />)}</Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* 2b · Ritmo diario */}
          <div className="card" style={{ marginBottom: 12 }} data-seccion="ritmo">
            <div className="card-head">
              <div className="card-title">Ritmo diario <span style={{ ...NOTA, fontFamily: 'var(--sans)' }}>· solo datos de la Agenda</span></div>
              <div className="card-actions" style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }}>
                Ritmo requerido:
                <div className="tabs" style={{ margin: 0 }} role="tablist" aria-label="Modo del ritmo requerido">
                  <button className={`tab${modo === 'mes' ? ' active' : ''}`} role="tab" aria-selected={modo === 'mes'} onClick={() => setModo('mes')} data-modo="mes" title="(meta − facturado − listo − recurrentes) ÷ días hábiles restantes ÷ fracción facturada en el mes">Este mes</button>
                  <button className={`tab${modo === 'sostenible' ? ' active' : ''}`} role="tab" aria-selected={modo === 'sostenible'} onClick={() => setModo('sostenible')} data-modo="sostenible" title="(meta − recurrentes) ÷ días hábiles del mes: lo que hay que producir todos los meses">Sostenible</button>
                </div>
              </div>
            </div>
            <div className="card-pad" style={{ paddingTop: 4 }}>
              <div data-veredicto={ritmo.llega === null ? 'sin-datos' : ritmo.llega ? 'llega' : 'no-llega'} style={{ borderLeft: `3px solid ${ritmo.llega === null ? 'var(--line-2)' : ritmo.llega ? 'var(--olive)' : 'var(--wine)'}`, padding: '6px 12px', fontSize: 14, lineHeight: 1.55, background: 'var(--paper-tint)', borderRadius: 4 }}>
                {hayMeta ? <strong>{ritmo.veredicto}</strong> : 'Escribí la meta arriba para ver si el ritmo alcanza.'}
                {hayMeta && ritmo.causaTexto && <div style={{ fontSize: 12.5, marginTop: 4, color: 'var(--ink-2)' }} data-causa={ritmo.causa}>{ritmo.causaTexto}</div>}
              </div>
              {ritmo.alertas.length > 0 && <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }} data-alertas>{ritmo.alertas.map(a => <li key={a.tipo + a.texto} data-alerta={a.tipo} style={{ color: 'var(--amber)' }}><span style={{ color: 'var(--ink-2)' }}>{a.texto}</span></li>)}</ul>}
              <div style={{ width: '100%', height: 280, marginTop: 12 }} data-grafica="ritmo">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={grafica} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--line-3)" vertical={false} />
                    <XAxis dataKey="dia" tick={{ fontSize: 10 }} interval="preserveStartEnd" minTickGap={28} />
                    <YAxis tick={{ fontSize: 10 }} width={32} allowDecimals={false} domain={[0, (max: number) => Math.ceil(Math.max(max, hayMeta && ritmo.requeridoN ? ritmo.requeridoN : 0) * 1.1)]} />
                    <Tooltip formatter={(v: number, nombre: string) => [typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 1 }) : v, nombre]} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="terminadas" name="Terminadas cobrables" fill="var(--line-2)" fillOpacity={0.55} isAnimationActive={false} />
                    <Line dataKey="mmTerminadas" name="Terminadas · promedio móvil 10 días" stroke="var(--indigo)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                    <Line dataKey="mmEntradas" name="Entradas · promedio móvil 10 días" stroke="var(--amber)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                    {hayMeta && ritmo.requeridoN !== null && <ReferenceLine y={ritmo.requeridoN} stroke="var(--wine)" strokeDasharray="5 4" label={{ value: `requerido ${ritmo.requeridoN.toFixed(0)} por día`, position: 'insideTopRight', fontSize: 11, fill: 'var(--wine)' }} />}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div style={NOTA}>Últimas 12 semanas, por día hábil. Entradas = expedientes nuevos por fecha de ingreso (el indicador adelantado). Terminadas cobrables = pruebas que se cobran, por fecha de resultado. El trabajo de un sábado cuenta en el viernes.</div>
            </div>
            <div className="table-scroll">
              <table className="table" data-tabla="ritmo-lineas">
                <thead><tr><th>Línea</th><th>Datos desde</th><th className="num" title="Promedio móvil de 10 días hábiles">Paso actual</th><th className="num">Q por día</th><th className="num">Requerido</th><th className="num" title="Promedio de los últimos 3 meses">Prom. 3 meses</th><th className="num">Entradas por día</th><th className="num">Precio promedio</th><th className="num" title="Mediana de días de ingreso a resultado">Rezago</th><th className="num">Máx. en un día</th></tr></thead>
                <tbody>
                  {LINEAS.map(l => { const m = datos.lineas[l]; return (
                    <tr key={l} data-linea={l}>
                      <td className="cell-strong"><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: COLOR_LINEA[l], marginRight: 6 }} />{ETIQUETA_LINEA[l]}</td>
                      <td style={NOTA} data-cobertura>{m.terminadasDesde ? `terminadas desde ${etiquetaDia(m.terminadasDesde, datos.hoy)}` : 'sin datos'}</td>
                      <td className="num">{m.terminadasDesde ? n1(ritmo.pasoLinea[l].n) : SIN}</td>
                      <td className="num">{m.terminadasDesde ? Q(Math.round(ritmo.pasoLinea[l].q)) : SIN}</td>
                      <td className="num" style={{ color: 'var(--wine)' }}>{hayMeta ? n1(ritmo.requeridoLinea[l]) : '—'}</td>
                      <td className="num">{n1(m.terminadasDia)}</td>
                      <td className="num">{n1(m.entradasDia)}</td>
                      <td className="num">{q0(m.precio)}</td>
                      <td className="num">{m.rezago === null ? SIN : `${m.rezago.toLocaleString('en-US', { maximumFractionDigits: 1 })} días`}</td>
                      <td className="num">{m.maxDia === null ? SIN : <span title={m.maxDiaFecha ?? ''}>{m.maxDia} <span className="cell-mute">· {etiquetaDia(m.maxDiaFecha!, datos.hoy)}</span></span>}</td>
                    </tr>
                  ); })}
                  <tr data-linea="total" style={{ background: 'var(--bg-2)' }}><td className="cell-strong">Total</td><td /><td className="num cell-strong">{n1(ritmo.pasoN)}</td><td className="num cell-strong">{q0(ritmo.pasoQ)}</td><td className="num cell-strong" style={{ color: 'var(--wine)' }}>{hayMeta ? <>{n1(ritmo.requeridoN)} <span className="cell-mute">· {q0(ritmo.requeridoQ)}</span></> : '—'}</td><td colSpan={5} style={NOTA}>Producción de la Agenda en {etiquetaMes(mes)} a la fecha: {Q(Math.round(datos.produccionMes.q))} · al paso actual cierra en {q0(ritmo.produccionEstimada)}</td></tr>
                </tbody>
              </table>
            </div>
            <div className="card-pad" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
              <div>
                <div className="label">Por mes, por día hábil</div>
                <div className="table-scroll">
                  <table className="table" data-tabla="ritmo-meses">
                    <thead><tr><th>Mes</th><th className="num">Hábiles</th><th className="num">Entradas</th><th className="num">Socio</th><th className="num">Polígrafo</th><th className="num">Producción</th></tr></thead>
                    <tbody>{datos.mesesRitmo.map(m => (
                      <tr key={m.mes} data-mes={m.mes}><td>{etiquetaMes(m.mes)}</td><td className="num">{n1(m.habiles)}</td><td className="num">{n1(m.entradasDia)}</td><td className="num">{n1(m.terminadasDia.socio)}</td><td className="num">{n1(m.terminadasDia.poligrafo)}{m.desde.poligrafo ? <span className="cell-mute" style={{ fontSize: 10.5 }}> desde {etiquetaDia(m.desde.poligrafo)}</span> : null}</td><td className="num">{Q(Math.round(m.produccionQ))}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
                <div style={{ ...NOTA, marginTop: 6 }}>Abiertos (ingresados y sin terminar): {ritmo.abiertos ? `${ritmo.abiertos.hace2} → ${ritmo.abiertos.hace1} → ${ritmo.abiertos.hoy} en las últimas 2 semanas` : 'sin datos'}.</div>
              </div>
              <div>
                <div className="label">Quién trae menos <span style={{ ...NOTA, textTransform: 'none', letterSpacing: 0 }}>· entradas de las últimas 4 semanas contra el promedio de las 12 anteriores</span></div>
                <div className="table-scroll" style={{ maxHeight: 260, overflowY: 'auto' }}>
                  <table className="table" data-tabla="quien-trae-menos">
                    <thead><tr><th>Cliente</th><th className="num">Últimas 4</th><th className="num">Antes</th><th className="num">Q perdida</th></tr></thead>
                    <tbody>
                      {datos.menos.slice(0, 15).map(c => (
                        <tr key={c.clave}><td title={c.cliente}><div className="cell-ellipsis" style={{ maxWidth: 190 }}>{c.nit ? <Link href={`/tarifario/${encodeURIComponent(c.nit)}`} style={{ color: 'var(--ink)', textDecoration: 'none' }}>{c.cliente}</Link> : c.cliente}</div></td><td className="num">{c.ultimas4}</td><td className="num">{n1(c.promedioPrevio)}</td><td className="num" style={{ color: 'var(--wine)' }} title={c.precio === null ? 'Sin precio promedio del cliente' : `${n1(c.perdidas)} entradas × ${Q(c.precio)}`}>{q0(c.qPerdida)}</td></tr>
                      ))}
                      {!datos.menos.length && <tr><td colSpan={4} className="cell-mute">Ningún cliente trae menos que antes.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>

          {/* 3 y 4 · Palancas y escenarios */}
          {esc && (
            <div className="card" style={{ marginBottom: 12 }} data-seccion="escenarios">
              <div className="card-head"><div className="card-title">Palancas y escenarios</div><div className="card-actions" style={NOTA}>parten de A + C + D = {Q(Math.round(base.piso))}; lo listo (B) entra por «Facturar lo ya producido»</div></div>
              <div className="card-pad" style={{ paddingTop: 0 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }} role="tablist" aria-label="Escenarios">
                  {escenarios.map(e => (
                    <button key={e.id} role="tab" aria-selected={e.id === esc.id} onClick={() => setActivo(e.id)} data-escenario={e.id} className="card" style={{ textAlign: 'left', padding: '10px 12px', cursor: 'pointer', borderColor: e.id === esc.id ? 'var(--ink)' : 'var(--line)', background: e.id === esc.id ? 'var(--paper-2)' : 'var(--paper)' }}>
                      <div className="cell-strong" style={{ fontSize: 13 }}>{e.nombre}</div>
                      <div style={{ fontSize: 17, fontFamily: 'var(--serif)', margin: '2px 0' }}>{Q(Math.round(e.total))}</div>
                      <div style={{ fontSize: 11.5, color: !hayMeta ? 'var(--ink-4)' : e.restante <= 0 ? 'var(--olive)' : 'var(--wine)' }} data-restante={hayMeta ? Math.round(e.restante) : ''}>{!hayMeta ? 'falta la meta' : e.restante <= 0 ? `meta cubierta · sobran ${Qk(-e.restante)}` : `faltan ${Qk(e.restante)}`}</div>
                    </button>
                  ))}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, margin: '12px 0', fontSize: 12.5 }} data-totales>
                  <div><div className="label">Piso (A + C + D)</div><div className="cell-strong">{Q(Math.round(base.piso))}</div></div>
                  <div><div className="label">Timing · una vez</div><div className="cell-strong" data-total="timing" style={{ color: 'var(--amber)' }}>{Q(Math.round(esc.timing))}</div></div>
                  <div><div className="label">Recurrente</div><div className="cell-strong" data-total="recurrente" style={{ color: 'var(--olive)' }}>{Q(Math.round(esc.recurrente))}</div></div>
                  <div><div className="label">Total nominal</div><div className="cell-strong" data-total="proyectado">{Q(Math.round(esc.proyectado))}</div><div style={NOTA}>{hayMeta ? (esc.restante <= 0 ? `cubre la meta (+${Qk(-esc.restante)})` : `faltan ${Qk(esc.restante)}`) : ''}</div></div>
                  <div><div className="label">Ponderado por confianza</div><div className="cell-strong" data-total="ponderado">{Q(Math.round(esc.proyectadoPonderado))}</div><div style={NOTA}>{hayMeta ? (esc.restantePonderado <= 0 ? `cubre la meta (+${Qk(-esc.restantePonderado)})` : `faltan ${Qk(esc.restantePonderado)}`) : ''}</div></div>
                </div>
                {hayMeta && <div data-resumen style={{ fontSize: 13.5, lineHeight: 1.6, padding: '8px 12px', background: 'var(--paper-tint)', borderRadius: 4, borderLeft: `3px solid ${esc.restante <= 0 ? 'var(--olive)' : 'var(--wine)'}` }}>{esc.resumen}</div>}
                <div style={{ display: 'flex', gap: 8, margin: '10px 0 2px', flexWrap: 'wrap', alignItems: 'center' }}>
                  {!editable && <button className="btn btn-secondary" onClick={() => copiarAPropio(esc)} data-accion="copiar-a-propio"><I.Slider size={13} /> Ajustarlo como escenario propio</button>}
                  {editable && <button className="btn btn-ghost" onClick={() => setPropio(nivelesCero())} data-accion="reiniciar-propio">Poner las palancas en cero</button>}
                  {puedeGuardar && <button className="btn btn-primary" disabled={!hayMeta || !estado.migracion || !esc.palancas.some(p => p.monto > 0)} onClick={() => setBorrador(planDesdeEscenario(datos, base, esc))} data-accion="guardar-plan"><I.Check size={13} /> Guardar como Plan del mes</button>}
                  <span style={NOTA}>{editable ? 'Mové las palancas: el total se recalcula en vivo.' : `«${NOMBRE_ESCENARIO[esc.id]}» se recalcula solo contra lo que falta.`}</span>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))', gap: 10, padding: '0 16px 16px' }} data-palancas>
                {esc.palancas.map(p => (
                  <TarjetaPalanca key={p.id} p={p} datos={datos} sup={sup} setSup={setSup} niveles={esc.niveles} editable={editable} mover={mover} puedeFacturar={puedeFacturar} verCobranza={verCobranza} verMapaPrecios={verMapaPrecios} />
                ))}
              </div>
            </div>
          )}

          {/* Plan del mes */}
          {estado.plan && (
            <div className="card" style={{ marginBottom: 12 }} data-seccion="plan">
              <div className="card-head"><div className="card-title">Plan del mes · {estado.plan.nombre}</div><div className="card-actions" style={NOTA}>meta {Q(estado.plan.metaSinIva)}{estado.plan.creadoPor ? ` · guardado por ${estado.plan.creadoPor}` : ''}</div></div>
              {estado.plan.resumen && <div className="card-pad" style={{ paddingTop: 0, fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>{estado.plan.resumen}</div>}
              <div className="table-scroll">
                <table className="table" data-tabla="plan">
                  <thead><tr><th>Acción</th><th>Responsable</th><th>Fecha</th><th className="num">Objetivo</th><th style={{ minWidth: 190 }}>Avance real · facturado a sus clientes en {etiquetaMes(mes)}</th><th>Hecha</th></tr></thead>
                  <tbody>
                    {avance.map(({ accion: a, facturado, pct }) => (
                      <tr key={a.id ?? a.palanca} data-accion-plan={a.palanca}>
                        <td><div className="cell-strong">{a.nombre}</div><div style={NOTA}>{a.tipo === 'timing' ? 'Timing · una vez' : 'Recurrente'} · confianza {a.confianza}</div></td>
                        <td>{a.responsable}</td>
                        <td style={{ whiteSpace: 'nowrap', color: a.fechaLimite && a.fechaLimite < datos.hoy && !a.hecha ? 'var(--wine)' : undefined }}>{a.fechaLimite ? etiquetaDia(a.fechaLimite, datos.hoy) : '—'}</td>
                        <td className="num">{Q(Math.round(a.montoObjetivo))}</td>
                        <td data-avance={facturado === null ? 'sin-lista' : Math.round(facturado)}>
                          {facturado === null ? <span style={NOTA}>Sin lista de clientes: el avance no se puede medir.</span> : (
                            <>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span>{Q(Math.round(facturado))}</span><span className="cell-mute">{pct === null ? '' : pct0(pct)} · {a.clientes.length} clientes</span></div>
                              <div style={{ height: 6, borderRadius: 3, background: 'var(--bg-2)', overflow: 'hidden' }}><div style={{ width: `${Math.min(pct ?? 0, 1) * 100}%`, height: '100%', background: (pct ?? 0) >= 1 ? 'var(--olive)' : 'var(--indigo)' }} /></div>
                            </>
                          )}
                        </td>
                        <td><input type="checkbox" checked={!!a.hecha} disabled={!puedeGuardar || pendiente || !a.id} onChange={e => marcar(a, e.target.checked)} aria-label={`Marcar «${a.nombre}» como hecha`} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 5 · Supuestos */}
          <PanelSupuestos datos={datos} sup={sup} setSup={setSup} />
        </>
      )}

      {borrador && (
        <div role="dialog" aria-modal="true" aria-label="Guardar como Plan del mes" data-modal="plan" onClick={pendiente ? undefined : () => setBorrador(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(14,42,36,.45)', zIndex: 100, display: 'grid', placeItems: 'center', padding: 12 }}>
          <div className="modal-card" style={{ maxWidth: 720 }} onClick={e => e.stopPropagation()}>
            <div className="modal-head"><div className="modal-title">Guardar como Plan del mes · {etiquetaMes(mes)}</div></div>
            <div className="modal-body" style={{ padding: '14px 20px' }}>
              <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.55, marginBottom: 12 }}>{borrador.resumen}</div>
              {estado.plan && <div style={{ ...NOTA, color: 'var(--amber)', marginBottom: 10 }}>Ya hay un plan para {etiquetaMes(mes)} («{estado.plan.nombre}»): guardar lo reemplaza.</div>}
              <label style={{ display: 'grid', gap: 4, fontSize: 12, marginBottom: 12 }}>Nombre del plan<input className="input" value={borrador.nombre} onChange={e => setBorrador({ ...borrador, nombre: e.target.value })} data-campo="plan-nombre" /></label>
              <div style={{ display: 'grid', gap: 10 }}>
                {borrador.acciones.map((a, i) => (
                  <div key={a.palanca} style={{ border: '1px solid var(--line-3)', borderRadius: 6, padding: 10 }} data-accion-borrador={a.palanca}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13 }}><span className="cell-strong">{a.nombre}</span><span>{Q(Math.round(a.montoObjetivo))} · {a.tipo === 'timing' ? 'una vez' : 'recurrente'}</span></div>
                    <div style={{ ...NOTA, margin: '2px 0 8px' }}>{a.detalle}{a.clientes.length ? ` · avance medido sobre ${a.clientes.length} clientes` : ' · sin lista de clientes: el avance no se mide'}</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <input className="input" placeholder="Responsable" value={a.responsable} onChange={e => setBorrador({ ...borrador, acciones: borrador.acciones.map((x, j) => (j === i ? { ...x, responsable: e.target.value } : x)) })} style={{ flex: '1 1 200px' }} data-campo="responsable" aria-label={`Responsable de ${a.nombre}`} />
                      <input className="input" type="date" min={datos?.hoy} value={a.fechaLimite ?? ''} onChange={e => setBorrador({ ...borrador, acciones: borrador.acciones.map((x, j) => (j === i ? { ...x, fechaLimite: e.target.value || null } : x)) })} data-campo="fecha" aria-label={`Fecha de ${a.nombre}`} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="modal-foot"><span className="spacer" /><button className="btn btn-ghost" onClick={() => setBorrador(null)} disabled={pendiente}>Cancelar</button><button className="btn btn-primary" onClick={guardarPlan} disabled={pendiente} data-accion="confirmar-plan">{pendiente ? 'Guardando…' : 'Guardar plan'}</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Tarjeta de una palanca ─────────────────────────────────────────────────────────────────────
interface TarjetaProps {
  p: ResultadoPalanca; datos: DatosMeta; sup: Supuestos; setSup: (f: (s: Supuestos) => Supuestos) => void; niveles: Niveles; editable: boolean;
  mover: (cambio: Partial<Niveles>) => void; puedeFacturar: boolean; verCobranza: boolean; verMapaPrecios: boolean;
}

function Deslizador({ valor, max, paso, onChange, disabled, etiqueta, id }: { valor: number; max: number; paso: number; onChange: (v: number) => void; disabled: boolean; etiqueta: string; id: string }) {
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
      <input type="range" min={0} max={max} step={paso} value={Math.min(valor, max)} disabled={disabled} onChange={e => onChange(Number(e.target.value))} style={{ flex: 1, accentColor: 'var(--accent)' }} data-control={id} aria-label={etiqueta} />
      <span className="num" style={{ fontSize: 12.5, minWidth: 64, textAlign: 'right' }}>{etiqueta}</span>
    </div>
  );
}

function TarjetaPalanca({ p, datos, sup, setSup, niveles, editable, mover, puedeFacturar, verCobranza, verMapaPrecios }: TarjetaProps) {
  const ponConfianza = (v: Nivel3) => setSup(s => ({ ...s, confianza: { ...s.confianza, [p.id]: v } }));
  const ponEsfuerzo = (v: Esfuerzo) => setSup(s => ({ ...s, esfuerzo: { ...s.esfuerzo, [p.id]: v } }));
  const no = !editable;
  const control: Record<PalancaId, ReactNode> = {
    facturar_listo: <Deslizador id="facturar_listo" valor={niveles.facturar_listo} max={1} paso={0.05} disabled={no} onChange={v => mover({ facturar_listo: v })} etiqueta={pct0(niveles.facturar_listo)} />,
    tarifas: <Deslizador id="tarifas" valor={niveles.tarifas} max={1} paso={0.05} disabled={no} onChange={v => mover({ tarifas: v })} etiqueta={pct0(niveles.tarifas)} />,
    recuperar: <Deslizador id="recuperar" valor={niveles.recuperar} max={1} paso={0.05} disabled={no} onChange={v => mover({ recuperar: v })} etiqueta={pct0(niveles.recuperar)} />,
    precio: <Deslizador id="precio" valor={niveles.precio} max={Math.max(sup.topePrecio, 0.005)} paso={0.005} disabled={no} onChange={v => mover({ precio: v })} etiqueta={`+${(niveles.precio * 100).toFixed(1)} %`} />,
    volumen: (
      <div style={{ display: 'grid', gap: 4 }}>
        {(p.volumen ?? []).map(v => (
          <div key={v.linea} data-volumen={v.linea}>
            <Deslizador id={`volumen-${v.linea}`} valor={v.pedido} max={Math.max(Math.ceil((v.holgura ?? 0) * 1.5), 20)} paso={1} disabled={no || v.precio === null} onChange={x => mover({ volumen: { ...niveles.volumen, [v.linea]: x } })} etiqueta={`+${v.pedido}`} />
            <div style={NOTA}>{ETIQUETA_LINEA[v.linea]}: {v.baseMes === null ? 'sin datos del volumen' : `${Math.round(v.baseMes)} al mes hoy`} · capacidad {v.capacidad.valor === null ? 'sin datos' : `${Math.round(v.capacidad.valor)}${v.capacidadDe ? ` (máx. de ${etiquetaMes(v.capacidadDe)})` : ' (editada)'}`} · holgura {v.holgura ?? 'sin datos'}{v.exceso > 0 ? <strong style={{ color: 'var(--wine)' }} data-requiere-capacidad> · {v.exceso} requieren más capacidad</strong> : null}</div>
          </div>
        ))}
      </div>
    ),
    cliente_nuevo: (
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5 }}>
        <input className="input num" type="number" min={0} max={50} step={1} value={niveles.cliente_nuevo.n} disabled={no} onChange={e => mover({ cliente_nuevo: { ...niveles.cliente_nuevo, n: Math.max(Number(e.target.value) || 0, 0) } })} style={{ width: 64 }} data-control="cliente-n" aria-label="Clientes nuevos" />
        <select className="input" value={niveles.cliente_nuevo.tamano} disabled={no} onChange={e => mover({ cliente_nuevo: { ...niveles.cliente_nuevo, tamano: e.target.value as Tamano } })} data-control="cliente-tamano" aria-label="Tamaño del cliente nuevo">
          {(['chico', 'mediano', 'grande'] as const).map(t => { const v = clienteNuevoDe(datos, sup, t).valor; return <option key={t} value={t}>{t} · {v === null ? 'sin datos' : `${Qk(v)} al mes`}</option>; })}
        </select>
        <select className="input" value={niveles.cliente_nuevo.arranque} disabled={no} onChange={e => mover({ cliente_nuevo: { ...niveles.cliente_nuevo, arranque: e.target.value as 'este_mes' | 'proximo_mes' } })} data-control="cliente-arranque" aria-label="Mes de arranque">
          <option value="este_mes">arranca en {etiquetaMes(datos.mes)}</option><option value="proximo_mes">arranca el mes siguiente</option>
        </select>
      </div>
    ),
  };
  const th = (xs: string[]) => <thead><tr>{xs.map((x, i) => <th key={x} className={i > 0 && !['Cliente', 'Servicio', 'Tarifa', 'Estado', 'Última factura'].includes(x) ? 'num' : undefined}>{x}</th>)}</tr></thead>;
  const listaAccionable: Record<PalancaId, ReactNode> = {
    facturar_listo: (
      <>
        <Plegable id="listo-cola" titulo="Clientes con más monto listo" n={datos.cola.clientes.length}>
          <table className="table">{th(['Cliente', 'Pruebas', 'Monto listo', ''])}<tbody>{datos.cola.clientes.slice(0, 25).map(c => (
            <tr key={c.nit}><td title={c.cliente}><div className="cell-ellipsis" style={{ maxWidth: 170 }}>{c.cliente}</div></td><td className="num">{c.pruebas}</td><td className="num">{Q(Math.round(c.monto))}</td><td className="num"><Link href={`/por-facturar/${encodeURIComponent('n-' + c.nit)}`} className="btn btn-ghost" style={{ fontSize: 11.5, padding: '2px 8px' }} data-accion="armar-detalle">{puedeFacturar ? 'Armar detalle' : 'Ver'}</Link></td></tr>
          ))}</tbody></table>
        </Plegable>
        <Plegable id="listo-detalles" titulo="Detalles vivos" n={datos.detallesVivos.lista.length}>
          <table className="table">{th(['Cliente', 'Estado', 'Subtotal'])}<tbody>{datos.detallesVivos.lista.map(x => (
            <tr key={x.id}><td><div className="cell-ellipsis" style={{ maxWidth: 190 }}><Link href={`/por-facturar/detalle/${x.id}`} style={enlace}>{x.correlativo}</Link> · {x.cliente}</div></td><td>{ESTADO_DETALLE[x.estado] ?? x.estado}</td><td className="num">{Q(Math.round(x.subtotal))}</td></tr>
          ))}</tbody></table>
        </Plegable>
      </>
    ),
    tarifas: (
      <Plegable id="sin-tarifa" titulo="Servicio, categoría y cliente sin tarifa" n={datos.sinTarifa.grupos.length}>
        <table className="table">{th(['Cliente', 'Servicio', 'Pruebas', 'Precio ref.', 'Monto'])}<tbody>{datos.sinTarifa.grupos.map(g => (
          <tr key={`${g.servicio}|${g.categoria}|${g.nit}|${g.cliente}`}><td title={g.cliente}><div className="cell-ellipsis" style={{ maxWidth: 150 }}>{g.nit ? <Link href={`/tarifario/${encodeURIComponent(g.nit)}`} style={enlace} data-accion="ir-tarifario">{g.cliente}</Link> : g.cliente}</div></td><td style={{ fontSize: 11.5 }}>{g.servicio}{g.categoria ? ` · ${g.categoria}` : ''}</td><td className="num">{g.pruebas}</td><td className="num">{q0(g.precioRef)}</td><td className="num">{q0(g.monto)}</td></tr>
        ))}</tbody></table>
      </Plegable>
    ),
    recuperar: (
      <Plegable id="en-caida" titulo="Clientes en caída" n={datos.enCaida.clientes.length}>
        <table className="table">{th(['Cliente', '12 meses', '3 meses', 'Potencial', 'Última factura', ''])}<tbody>{datos.enCaida.clientes.slice(0, 30).map(c => (
          <tr key={c.clave}><td title={c.cliente}><div className="cell-ellipsis" style={{ maxWidth: 150 }}>{c.cliente}</div></td><td className="num">{Q(Math.round(c.prom12))}</td><td className="num">{Q(Math.round(c.prom3))}</td><td className="num" style={{ color: 'var(--olive)' }}>{Q(Math.round(c.potencial))}</td><td style={{ whiteSpace: 'nowrap', fontSize: 11.5 }}>{c.ultimaFactura ? etiquetaDia(c.ultimaFactura, datos.hoy) : '—'}</td><td>{verCobranza && c.clienteId ? <Link href={`/cobranza/${encodeURIComponent(c.clienteId)}`} className="btn btn-ghost" style={{ fontSize: 11.5, padding: '2px 8px', whiteSpace: 'nowrap' }} data-accion="registrar-gestion" title="Abre la ficha del cliente para registrar una gestión comercial o de cobranza">Registrar gestión</Link> : null}</td></tr>
        ))}</tbody></table>
        {datos.enCaida.clientes.length > 30 && <div style={{ ...NOTA, padding: '4px 8px' }}>Se muestran los 30 de mayor potencial de {datos.enCaida.clientes.length}.</div>}
      </Plegable>
    ),
    precio: (
      <Plegable id="tarifas-precio" titulo="Cliente y tarifa: actual → propuesta" n={datos.tarifas.candidatas.length}>
        <table className="table">{th(['Cliente', 'Tarifa', 'Actual → propuesta', 'Pruebas al mes', 'Monto del mes'])}<tbody>{datos.tarifas.candidatas.slice(0, 40).map(t => (
          <tr key={t.id}><td title={t.cliente}><div className="cell-ellipsis" style={{ maxWidth: 140 }}><Link href={`/tarifario/${encodeURIComponent(t.nit)}`} style={enlace} data-accion="ir-tarifa" title="Ir a la tarifa (simular no la cambia)">{t.cliente}</Link></div></td>
            <td style={{ fontSize: 11.5 }}>{t.servicio}{t.categoria ? ` · ${t.categoria}` : ''}{t.territorio ? ` · ${t.territorio}` : ''}<div>{t.estancada && <span className="badge badge-warn" title={`${t.mesesSinSubir} meses sin subir`}>estancada</span>} {t.bajoMediana && <span className="badge badge-wine" title={verMapaPrecios && t.mediana !== null ? `Mediana del servicio: ${Q(t.mediana)}` : 'Debajo de la mediana de su servicio'}>bajo mediana</span>}</div></td>
            <td className="num" style={{ whiteSpace: 'nowrap' }}>{Q(t.monto)} → <strong>{Q(Math.round(t.monto * (1 + niveles.precio) * 100) / 100)}</strong></td><td className="num">{n1(t.volumenMes)}</td><td className="num" style={{ color: 'var(--olive)' }}>+{Q(Math.round(t.baseMes * niveles.precio))}</td></tr>
        ))}</tbody></table>
        {datos.tarifas.candidatas.length > 40 && <div style={{ ...NOTA, padding: '4px 8px' }}>Se muestran las 40 de mayor volumen de {datos.tarifas.candidatas.length}.</div>}
      </Plegable>
    ),
    volumen: null,
    cliente_nuevo: null,
  };
  return (
    <div className="card" style={{ padding: 12, display: 'grid', gap: 8, alignContent: 'start' }} data-palanca={p.id} data-tipo={p.tipo} data-monto={Math.round(p.monto)}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
        <div className="cell-strong" style={{ fontSize: 13.5 }}>{p.nombre}</div>
        <div style={{ fontSize: 17, fontFamily: 'var(--serif)', whiteSpace: 'nowrap' }}>{Q(Math.round(p.monto))}</div>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 11.5 }}>
        <span className={`badge ${p.tipo === 'timing' ? 'badge-warn' : 'badge-olive'}`} data-tipo-dinero={p.tipo}>{p.tipo === 'timing' ? 'Timing · una vez' : 'Recurrente'}</span>
        <span className="cell-mute">potencial {p.potencial === null ? 'sin datos' : Q(Math.round(p.potencial))}</span>
        <span className="cell-mute">· ponderado {Q(Math.round(p.ponderado))}</span>
      </div>
      {control[p.id]}
      <div style={{ fontSize: 12, color: 'var(--ink-2)', lineHeight: 1.45 }}>{p.detalle}</div>
      {p.avisos.map(a => <div key={a} style={NOTA} data-aviso>{a}</div>)}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11.5, alignItems: 'center' }}>
        <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>Confianza
          <select className="input" style={{ fontSize: 11.5, padding: '2px 4px' }} value={p.confianza} onChange={e => ponConfianza(e.target.value as Nivel3)} data-control={`confianza-${p.id}`}>{(['alta', 'media', 'baja'] as const).map(v => <option key={v} value={v}>{v} · {pct0(PESO_CONFIANZA[v])}</option>)}</select></label>
        <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>Esfuerzo
          <select className="input" style={{ fontSize: 11.5, padding: '2px 4px' }} value={p.esfuerzo} onChange={e => ponEsfuerzo(e.target.value as Esfuerzo)} data-control={`esfuerzo-${p.id}`}>{(['bajo', 'medio', 'alto'] as const).map(v => <option key={v} value={v}>{v}</option>)}</select></label>
      </div>
      {listaAccionable[p.id]}
    </div>
  );
}

// ── Supuestos ──────────────────────────────────────────────────────────────────────────────────
function PanelSupuestos({ datos, sup, setSup }: { datos: DatosMeta; sup: Supuestos; setSup: (f: (s: Supuestos) => Supuestos) => void }) {
  const campo = (id: string, etiqueta: string, v: Valor, medido: number | null, escala: number, sufijo: string, poner: (x: number | null) => void, nota: string, defecto = false) => (
    <div data-supuesto={id} style={{ display: 'grid', gap: 3 }}>
      <div style={{ fontSize: 12.5, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}><span className="cell-strong">{etiqueta}</span> <Origen v={v} defecto={defecto} />{id === 'fraccion' && v.origen === 'medido' && <BadgeFraccion datos={datos} />}</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input className="input num" inputMode="decimal" style={{ width: 110 }} value={v.origen === 'editado' && v.valor !== null ? String(Math.round(v.valor * escala * 100) / 100) : ''} placeholder={medido === null ? 'sin datos' : String(Math.round(medido * escala * 100) / 100)} onChange={e => { const t = e.target.value.trim(); poner(t === '' ? null : Math.max(aNumero(t), 0) / escala); }} aria-label={etiqueta} />
        <span style={{ fontSize: 12 }}>{sufijo}</span>
        {v.origen === 'editado' && <button className="btn btn-ghost" style={{ fontSize: 11.5, padding: '2px 8px' }} onClick={() => poner(null)}>Volver a lo medido</button>}
      </div>
      <div style={NOTA}>{nota}</div>
    </div>
  );
  const fr = datos.fraccion;
  return (
    <div className="card" style={{ marginBottom: 12 }} data-seccion="supuestos">
      <div className="card-head"><div className="card-title">Supuestos</div><div className="card-actions" style={NOTA}>vacío = lo medido con tus datos; lo que escribas queda marcado «editado» y solo vive en esta pantalla</div></div>
      <div className="card-pad" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: 18 }}>
        {campo('fraccion', 'Fracción facturada en el mismo mes', { valor: sup.fraccion ?? fr.valor, origen: sup.fraccion !== null ? 'editado' : fr.valor === null ? 'sin_datos' : 'medido' }, fr.valor, 100, '%', x => setSup(s => ({ ...s, fraccion: x === null ? null : Math.min(x, 1) })),
          fr.meses.length ? `Medida: ${fr.meses.map(m => `${etiquetaMes(m.mes)} ${Qk(m.facturadoMismoMes)} de ${Qk(m.producido)}`).join(' · ')}. Solo cuentan los meses en que ya se facturaba desde la Agenda (desde ${fr.desde ? etiquetaMes(fr.desde) : '—'}).` : 'Sin datos: todavía no hay un mes con facturas salidas de la Agenda. Escribí un valor para proyectar la producción.')}
        {campo('recurrentes', 'Recurrentes fuera de la Agenda', { valor: sup.recurrentes ?? datos.recurrentes.total, origen: sup.recurrentes !== null ? 'editado' : 'medido' }, datos.recurrentes.total, 1, 'Q al mes', x => setSup(s => ({ ...s, recurrentes: x })), `Medido: promedio de ${etiquetaMes(datos.ventana.meses[0])} a ${etiquetaMes(datos.ventana.meses[2])} por centro de costo.`)}
        {LINEAS.map(l => <div key={l}>{campo(`capacidad-${l}`, `Capacidad · ${ETIQUETA_LINEA[l]}`, capacidadDe(datos, sup, l), datos.lineas[l].capacidadMes, 1, 'pruebas al mes', x => setSup(s => ({ ...s, capacidad: { ...s.capacidad, [l]: x } })), datos.lineas[l].capacidadMes === null ? 'Sin datos de terminadas.' : `Medido: máximo mensual histórico de terminadas (${etiquetaMes(datos.lineas[l].capacidadMesDe!)}); datos desde ${datos.lineas[l].terminadasDesde ? etiquetaDia(datos.lineas[l].terminadasDesde!, datos.hoy) : '—'}.`)}</div>)}
        {(['chico', 'mediano', 'grande'] as const).map((t, i) => <div key={t}>{campo(`cliente-${t}`, `Cliente nuevo ${t}`, clienteNuevoDe(datos, sup, t), datos.clienteNuevo[t], 1, 'Q al mes', x => setSup(s => ({ ...s, clienteNuevo: { ...s.clienteNuevo, [t]: x } })), `Medido: ${['cuartil inferior', 'mediana', 'cuartil superior'][i]} de la facturación mensual (promedio de 12 meses) de los ${datos.clienteNuevo.activos} clientes con factura en 3 o más de los últimos 12 meses.`)}</div>)}
        {campo('tope-precio', 'Tope del aumento de precio', { valor: sup.topePrecio, origen: sup.topePrecio === 0.1 ? 'medido' : 'editado' }, 0.1, 100, '%', x => setSup(s => ({ ...s, topePrecio: x === null ? 0.1 : Math.min(x, 1) })), 'Tope del escenario «Precio» y del control de la palanca (10 % por defecto). Un aumento se simula a volumen constante: puede reducir volumen.', true)}
      </div>
    </div>
  );
}
