'use client';

/**
 * POR FACTURAR · DETALLE de un cliente: sus expedientes (persona solo para
 * identificar, servicio, categoría, territorio, precio resuelto o su estado),
 * filtros por mes de ingreso, mes de terminación, estado de cobro y, para armar el
 * corte (028), por servicio / categoría / territorio / solicitante A NIVEL PRUEBA (en
 * un COMPLETO, "Polígrafo" deja solo el polígrafo); los filtros viajan en la URL.
 * Selección → "Generar detalle" con título del corte (propuesto desde los filtros) y
 * "dirigido a"; y "Mapear" cuando la empresa de la Agenda no apunta a un cliente.
 * Confirmaciones en línea / modal propio: sin diálogos del navegador.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { I } from '@/components/common/icons';
import { usePuede } from '@/components/auth/permisos';
import { BADGE_ESTADO, ETIQUETA_ESTADO, esCompartido, estadoEfectivo, etiquetaCompartido, textoBanner, tituloNits } from '@/lib/paquetes/paquete';
import { NOMBRE_SERVICIO } from '@/lib/facturacion-agenda/situacion';
import { Q } from '@/lib/utils';
import { crearDetalleAction, mapearClienteAction, marcarNoFacturaAction, quitarNoFacturaAction } from '@/app/(app)/por-facturar/actions';
import { armarFactura, centroPorServicio, conPrecioEfectivo, enCola, esAnticipada, esMitadDeCompleto, facturable, montoFacturable, montoFacturableConIva, anticipableSalvoPrecio, pruebaAnticipable, pruebaEnCola, pruebaParaFactura, pruebasEnCola, pruebasFacturables, pruebasParaFactura, pruebasPendientes } from '@/lib/facturacion-agenda/mapeo';
import { ETIQUETA_SITUACION, ICONO_SITUACION, resultadoLegible } from '@/lib/facturacion-agenda/situacion';
import { filtrarExpedientes, mesesDisponibles, mesesResultadoDisponibles, pruebasTerminadasEn, type FiltroCobro } from '@/lib/facturacion-agenda/resumen';
import { diaGuatemala, ETIQUETA_FUENTE_FECHA } from '@/lib/facturacion-agenda/fecha-resultado';
import { etiquetaMes } from '@/lib/facturacion-agenda/produccion';
import { diferidaVigente, MARCA_ANTICIPADO, MOTIVO_ANTICIPO_SUGERIDO, NOTA_ANTICIPADAS, textoConfirmarAnticipo } from '@/lib/facturacion-agenda/detalle';
import { SIN_SOLICITANTE, etiquetaCategoria, etiquetaServicio, etiquetaSolicitante, etiquetaTerritorio, expedienteCumple, filtrosDesdeParams, hayFiltrosPrueba, opcionesFiltros, paramsDeFiltros, pruebasQueCumplen, tituloPropuesto, type FiltrosPrueba } from '@/lib/facturacion-agenda/filtros-detalle';
import { ETIQUETA_CASO, estimacionEnProceso, marcaEstimado, motivoSinTarifa, pruebasEnProceso, resumirEnProceso, totalEnProceso, EN_PROCESO_CONFIG } from '@/lib/facturacion-agenda/en-proceso';
import { ETIQUETA_ESTADO_TARIFA, ETIQUETA_WRITEBACK, montoEfectivo, tienePrecioEspecial, type ExpedienteLocal, type PruebaLocal, type WritebackEstado } from '@/lib/facturacion-agenda/tipos';
import { PrecioEspecialBoton, PrecioEspecialDialogo, PrecioEspecialMonto } from './precio-especial';
import { NoAplicaBoton, NoAplicaDialogo, NoAplicaPill } from './no-aplica';
import { COLOR_TRAMO, ETIQUETA_TRAMO, antiguedadDePrueba, textoHace } from '@/lib/facturacion-agenda/antiguedad';
import type { GrupoDetalle } from '@/lib/db/facturacion-agenda';
import { ReintentarWritebackButton } from './reintentar-writeback-button';
import { GenerarTarifas } from '@/components/tarifario/generar-tarifas';
import { ModalClienteForm } from '@/components/clientes/modal-cliente-form';
import { buscarClientes } from '@/lib/clientes/buscar';
import { etiquetaOpcionCliente } from './etiqueta-cliente';
import type { Customer } from '@/lib/types';
import { IntermediarioBanner, QuienPagaCelda, QuienPagaDialogo } from './quien-paga';

interface Props { datos: GrupoDetalle; writeback: boolean; configurada: boolean; montoModo: 'con_iva' | 'sin_iva'; /** abrir "Generar tarifas" de entrada (llega de crear cliente + mapear) */ generarInicial?: boolean }

const WB_BADGE: Record<WritebackEstado, string> = { confirmado: 'badge-olive', omitido: 'badge-mute', pendiente: 'badge-warn', conflicto: 'badge-wine', error: 'badge-wine', parcial: 'badge-warn' };
const WB_TEXTO: Record<WritebackEstado, string> = { confirmado: 'En Agenda', omitido: 'Sin enviar', pendiente: 'Falta confirmar', conflicto: 'Conflicto', error: 'Error', parcial: 'Cobro parcial' };

export function GrupoDetalleView({ datos, writeback, configurada, montoModo, generarInicial = false }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const puede = usePuede();
  const puedeFacturar = puede('facturar_agenda');
  // 040: empresa de forma A (intermediario): acá se asigna QUIÉN PAGA cada expediente; se factura desde el grupo de cada cliente.
  const formaA = !!datos.intermediario;
  const puedeSeleccionar = puedeFacturar && !formaA;
  const [eligiendo, setEligiendo] = useState<ExpedienteLocal | null>(null);
  const clientePorId = useMemo(() => new Map(datos.clientes.map(c => [c.id, c])), [datos.clientes]);
  const viaNombres = useMemo(() => [...new Set(Object.values(datos.via ?? {}))], [datos.via]);
  // 028: los filtros arrancan desde la URL (search params) y se escriben ahí al cambiar: al volver atrás no se pierden.
  const inicial = useMemo(() => filtrosDesdeParams(k => searchParams.get(k)), [searchParams]);
  const [mes, setMes] = useState(inicial.mes ?? '');
  const [mesResultado, setMesResultado] = useState(inicial.mesResultado ?? '');   // 025: "terminadas en <mes>" para facturar por corte mensual
  const [cobro, setCobro] = useState<FiltroCobro>((inicial.cobro as FiltroCobro | undefined) ?? 'por_facturar');
  const [soloListos, setSoloListos] = useState(!!inicial.soloListos);
  const [fp, setFp] = useState<FiltrosPrueba>({ servicio: inicial.servicio, categoria: inicial.categoria, territorio: inicial.territorio, solicitante: inicial.solicitante });
  const [sel, setSel] = useState<Set<string>>(new Set());
  // 048: pruebas EN PROCESO marcadas «Facturar por anticipado» (casilla aparte) y la confirmación con el motivo
  const [ant, setAnt] = useState<Set<string>>(new Set());
  const [confirmandoAnticipo, setConfirmandoAnticipo] = useState(false);
  const [motivoAnticipo, setMotivoAnticipo] = useState(MOTIVO_ANTICIPO_SUGERIDO);
  const [creando, setCreando] = useState(false);
  const [generando, setGenerando] = useState(generarInicial && !!datos.nit);
  const [titulo, setTitulo] = useState('');
  const [tituloEditado, setTituloEditado] = useState(false);
  const [dirigidoA, setDirigidoA] = useState('');
  // 037: precio especial de una prueba (lápiz de la línea)
  const [ajustando, setAjustando] = useState<{ e: ExpedienteLocal; p: PruebaLocal } | null>(null);
  /** 045: prueba para la que se abre el modal «No aplica». */
  const [noAplicando, setNoAplicando] = useState<{ e: ExpedienteLocal; p: PruebaLocal } | null>(null);
  const spRef = useRef(searchParams.toString());
  useEffect(() => { spRef.current = searchParams.toString(); }, [searchParams]);
  const filtrosLista = useMemo(() => ({ ...fp, mes: mes || undefined, mesResultado: mesResultado || undefined, cobro, soloListos }), [fp, mes, mesResultado, cobro, soloListos]);
  useEffect(() => {
    const qs = paramsDeFiltros(filtrosLista, new URLSearchParams(spRef.current));
    const actual = spRef.current ? `?${spRef.current}` : '';
    if (qs !== actual) router.replace(`${pathname}${qs}`, { scroll: false });
  }, [filtrosLista, pathname, router]);
  // El título propuesto sigue a los filtros hasta que el usuario lo edita.
  useEffect(() => { if (!tituloEditado) setTitulo(tituloPropuesto(filtrosLista)); }, [filtrosLista, tituloEditado]);
  const setFiltroPrueba = (k: keyof FiltrosPrueba, v: string) => setFp(f => ({ ...f, [k]: v || undefined }));

  const exps = datos.expedientes;
  const meses = useMemo(() => mesesDisponibles(exps), [exps]);
  const mesesTermino = useMemo(() => mesesResultadoDisponibles(exps), [exps]);
  const opciones = useMemo(() => opcionesFiltros(exps), [exps]);
  const filas = useMemo(() => filtrarExpedientes(exps, { mes: mes || undefined, cobro, soloListos, mesResultado: mesResultado || undefined }).filter(e => expedienteCumple(e, fp)), [exps, mes, cobro, soloListos, mesResultado, fp]);
  /** Pruebas que se muestran de un candidato: solo lo cobrable si está marcado; solo las terminadas en el mes elegido (025); solo las que pasan los filtros de prueba (028). */
  const pruebasVisibles = (e: ExpedienteLocal): PruebaLocal[] => { const base = soloListos ? pruebasFacturables(e).filter(p => !esDiferida(p)) : e.pruebas; const porMes = mesResultado ? base.filter(p => pruebasTerminadasEn({ pruebas: [p] }, mesResultado).length > 0) : base; return pruebasQueCumplen(porMes, e, fp); };
  const conFiltrosPrueba = hayFiltrosPrueba(fp);
  // 029: "cobrar el próximo mes" es solo una marca: "Solo cobrable" las esconde hasta ese mes; se cuentan aparte
  const hoyGt = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guatemala' });
  const esDiferida = (p: PruebaLocal) => diferidaVigente(p.diferidaHasta, hoyGt);
  const diferidas = exps.flatMap(pruebasFacturables).filter(esDiferida);
  // 024: la unidad es la PRUEBA. Listos / total / sin tarifa / pendientes se cuentan por prueba (misma regla que la cola en SQL).
  const listos = exps.flatMap(pruebasFacturables);
  const totalListo = Math.round(exps.reduce((s, e) => s + montoFacturable(e), 0) * 100) / 100;
  const totalListoConIva = Math.round(exps.reduce((s, e) => s + montoFacturableConIva(e), 0) * 100) / 100;   // 030: suma de precios con IVA por prueba
  const sinTarifa = exps.reduce((n, e) => n + pruebasEnCola(e).filter(p => p.estadoTarifa === 'sin_tarifa').length, 0);
  const sinMapear = exps.reduce((n, e) => n + pruebasEnCola(e).filter(p => p.estadoTarifa === 'cliente_sin_mapear').length, 0);
  const pendientes = exps.flatMap(pruebasPendientes);
  // «En proceso (al terminar)»: las pruebas pendientes del cliente con su valor estimado (regla única: estimacionEnProceso).
  const enProcesoFilas = useMemo(() => exps.flatMap(e => pruebasEnProceso(e).map(p => ({ e, p, x: estimacionEnProceso(p, e, hoyGt)! }))).filter(f => f.x)
    .sort((a, b) => Number(a.x.caso === 'en_riesgo') - Number(b.x.caso === 'en_riesgo') || (b.x.dias ?? -1) - (a.x.dias ?? -1)), [exps, hoyGt]);
  const enProc = useMemo(() => resumirEnProceso(exps, hoyGt), [exps, hoyGt]);
  const [verEnProceso, setVerEnProceso] = useState(false);
  const facturados = exps.filter(e => e.facturaId || e.pruebas.some(p => p.facturaId)).length;
  const parciales = exps.filter(e => e.writebackEstado === 'parcial').length;
  // 048: las anticipadas elegidas que SIGUEN siendo anticipables (si mientras tanto terminó o cambió, sale sola de la selección)
  const anticipadas = useMemo(() => exps.flatMap(e => e.pruebas.filter(p => ant.has(p.id) && pruebaAnticipable(p, e)).map(p => pruebaParaFactura(p, e.persona))), [exps, ant]);
  const seleccion = useMemo(() => [...pruebasParaFactura(exps, p => sel.has(p.id)), ...anticipadas], [exps, sel, anticipadas]);
  const preview = useMemo(() => armarFactura(seleccion, t => centroPorServicio(t, datos.centros)), [seleccion, datos.centros]);
  const facturablesVisibles = filas.flatMap(e => pruebasVisibles(e).filter(p => pruebaEnCola(p, e) && conPrecioEfectivo(p)));
  const todosSel = facturablesVisibles.length > 0 && facturablesVisibles.every(p => sel.has(p.id));

  const generarDetalle = async (confirmado = false) => {
    if (!seleccion.length) return;
    // 048: con alguna anticipada, primero la confirmación con el motivo (obligatorio)
    if (anticipadas.length && !confirmado) { setConfirmandoAnticipo(true); return; }
    if (anticipadas.length && motivoAnticipo.trim().length < 3) { toast.error('Escribí el motivo: por qué se factura por anticipado.'); return; }
    setCreando(true);
    try {
      const r = await crearDetalleAction({ componenteIds: seleccion.map(p => p.id), titulo: titulo.trim() || undefined, dirigidoA: dirigidoA.trim() || undefined, ...(anticipadas.length ? { anticipadas: anticipadas.map(p => p.id), motivoAnticipo: motivoAnticipo.trim() } : {}) });
      if (!r.ok) { toast.error(r.error); return; }
      toast.success(`Detalle ${r.detalle.correlativo} generado en borrador · ${r.detalle.pruebas || r.detalle.expedientes} prueba(s) de ${r.detalle.expedientes} candidato(s) · ${Q(r.detalle.total)} con IVA${r.detalle.titulo ? ` · "${r.detalle.titulo}"` : ''}`);
      setSel(new Set()); setAnt(new Set()); setConfirmandoAnticipo(false); setTituloEditado(false); setDirigidoA('');
      router.push(`/por-facturar/detalle/${r.detalle.id}`);
    } finally { setCreando(false); }
  };
  const toggle = (id: string) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAnticipar = (id: string) => setAnt(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleTodos = () => setSel(s => { const n = new Set(s); if (todosSel) facturablesVisibles.forEach(p => n.delete(p.id)); else facturablesVisibles.forEach(p => n.add(p.id)); return n; });

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div style={{ fontSize: 12, marginBottom: 4 }}><Link href="/por-facturar" style={{ color: 'var(--ink-3)', textDecoration: 'none' }}>← Por facturar</Link></div>
          <h1 className="page-title">{datos.nombre || datos.nombreExterno || 'Cliente'}</h1>
          <div className="page-subtitle">
            {datos.nit ? <><span className="num">NIT {datos.nit}</span>{datos.nombreExterno && datos.nombreExterno !== datos.nombre ? <> · en la Agenda: <strong>{datos.nombreExterno}</strong></> : null}</> : formaA ? <span data-titulo-intermediario><strong>{datos.intermediario!.nombre}</strong> · Intermediario · {datos.intermediario!.porAsignar ? <span style={{ color: 'var(--wine)' }}><strong>{datos.intermediario!.porAsignar}</strong> por asignar quién paga</span> : 'todos con quién paga'}</span> : <>Empresa de la Agenda <strong>{datos.nombreExterno || datos.empresaIdExterno}</strong> · {datos.noFactura ? <span style={{ color: 'var(--ink-3)' }}>marcada como <strong>no se factura</strong> por este flujo</span> : <span style={{ color: 'var(--wine)' }}>sin mapear a un cliente de financiero</span>}</>}
            {!formaA && viaNombres.length > 0 && <> · <span className="badge badge-outline" style={{ fontSize: 10.5 }} data-chip-via={viaNombres.join(', ')} title="Intermediario: trajo el negocio; no paga ni cobra comisión">vía {viaNombres.join(', ')}</span></>}
            {' '}· precios <strong>sin IVA</strong> del tarifario.
          </div>
        </div>
        <div className="page-actions">
          {datos.nit && sinTarifa > 0 && puedeFacturar && !generando && <button className="btn btn-secondary" onClick={() => setGenerando(true)} data-accion="generar-tarifas"><I.Plus size={13} /> Generar tarifas faltantes</button>}
          {datos.nit && <Link href={`/tarifario/${encodeURIComponent(datos.nit)}`} className="btn btn-ghost"><I.Coins size={13} /> Tarifario del cliente</Link>}
          {datos.nit && <Link href={`/cobranza/${encodeURIComponent('n-' + datos.nit)}`} className="btn btn-ghost" data-accion="ir-cobranza"><I.Phone size={13} /> Cobranza</Link>}
        </div>
      </div>

      {generando && generarInicial && datos.nit && <div className="card" role="status" data-recien-mapeado style={{ borderColor: 'var(--olive)', marginBottom: 10 }}><div className="card-pad" style={{ fontSize: 13 }}><strong>{datos.nombre}</strong> quedó creado y mapeado a <strong>{datos.nombreExterno || 'la empresa de la Agenda'}</strong>. Si todavía no tiene tarifario, generalo acá abajo: las filas nacen en Q0 y al cargar el precio los expedientes se resuelven solos.</div></div>}
      {generando && datos.nit && <GenerarTarifas nit={datos.nit} razonSocial={datos.nombre} modo="tarjeta" />}
      {datos.noFactura && <NoFacturaBanner datos={datos} puede={puedeFacturar} />}
      {/* 034: paquetes prepagados activos del cliente: remanente por línea; las pruebas cubiertas se ven abajo como «Cubierta por PAQ-…» */}
      {datos.paquetes?.filter(pq => pq.estado !== 'cerrado').map(pq => { const est = estadoEfectivo(pq, hoyGt); return (
        <div key={pq.id} className="card" role="status" data-banner-paquete={pq.correlativo} data-estado={est} style={{ marginBottom: 10, borderColor: est === 'activo' ? 'var(--olive)' : est === 'cerrado' ? 'var(--line-2)' : 'var(--burnt, #b5651d)' }}>
          <div className="card-pad" style={{ fontSize: 13, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span><I.Coins size={13} /> <strong>{textoBanner(pq, s => NOMBRE_SERVICIO[s] ?? (s === 'PSICOMETRICAS' ? 'Psicométricas' : s))}</strong></span>
            <span className={'badge ' + BADGE_ESTADO[est]} data-badge-estado={est}>{ETIQUETA_ESTADO[est]}</span>
            {/* 036: paquete de varios NIT: el banner sale en cada empresa que lo usa */}
            {datos.nit && pq.nit !== datos.nit ? <span className="badge badge-outline" data-compartido="adicional">{etiquetaCompartido(pq)}</span> : esCompartido(pq) ? <span className="badge badge-outline" data-compartido="titular" title={tituloNits(pq)}>Compartido con {pq.nitsAdicionales.length} empresa{pq.nitsAdicionales.length === 1 ? '' : 's'} más</span> : null}
            <span className="cell-mute" style={{ fontSize: 12 }}>{est === 'vencido' ? 'vencido: no descuenta; extendelo o cerralo en el detalle' : est === 'agotado' ? 'agotado: las siguientes pruebas se facturan a tarifa' : 'cada prueba terminada que calza se descuenta y no se factura'}</span>
            <Link href={`/tarifario/paquetes/${pq.id}`} className="btn btn-ghost" style={{ marginLeft: 'auto', fontSize: 12 }} data-accion="ver-paquete">Detalle del paquete →</Link>
          </div>
        </div>
      ); })}
      {datos.arranque && <div className="card" role="status" data-arranque style={{ marginBottom: 14 }}><div className="card-pad" style={{ fontSize: 13 }}>Este cliente se factura por este flujo <strong>desde el {datos.arranque.facturarDesde}</strong>: <strong>{datos.arranque.fuera}</strong> expediente{datos.arranque.fuera === 1 ? '' : 's'} con ingreso anterior quedan <strong>fuera de la cola</strong> (histórico ya cubierto, p. ej. por provisión). Siguen en la lista, atenuados y marcados &quot;antes del arranque&quot;, para conciliar.</div></div>}
      {formaA && !datos.noFactura && <IntermediarioBanner datos={datos} puede={puedeFacturar} />}
      {!datos.nit && !datos.noFactura && !formaA && puedeFacturar && <MapearCliente datos={datos} />}
      {!datos.nit && !datos.noFactura && !formaA && !puedeFacturar && <div className="card" role="status" style={{ borderColor: 'var(--wine)', marginBottom: 14 }}><div className="card-pad" style={{ fontSize: 13 }}>Esta empresa de la Agenda todavía no está mapeada a un cliente: un admin o contador tiene que mapearla antes de facturar.</div></div>}

      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(7, 1fr)', marginBottom: 14 }}>
        <div className="kpi" data-kpi="listos"><div className="kpi-label">Cobrable ahora</div><div className="kpi-value">{listos.length}</div><div className="kpi-delta"><span className="vs">prueba{listos.length === 1 ? '' : 's'} con resultado y precio · {exps.filter(enCola).length} candidato{exps.filter(enCola).length === 1 ? '' : 's'} en cola{diferidas.length ? <> · <span className="badge badge-warn" style={{ fontSize: 10 }} data-kpi-diferidas={diferidas.length} title="El cliente pidió cobrarlas el próximo mes: 'Solo cobrable' las esconde hasta entonces">{diferidas.length} diferida{diferidas.length === 1 ? '' : 's'}</span></> : null}</span></div></div>
        <div className="kpi" data-kpi="pendientes" title="Pruebas que esperan resultado en la Agenda: se cobran cuando lo carguen"><div className="kpi-label">Pendiente de resultado</div><div className="kpi-value" style={{ color: 'var(--ink-3)' }}>{pendientes.length}</div><div className="kpi-delta"><span className="vs">{parciales ? `${parciales} candidato${parciales === 1 ? '' : 's'} con cobro parcial` : 'esperan a la Agenda'}</span></div></div>
        <div className="kpi" data-kpi="en-proceso" role="button" tabIndex={0} aria-expanded={verEnProceso} onClick={() => setVerEnProceso(v => !v)} onKeyDown={ev => { if (ev.key === 'Enter') setVerEnProceso(v => !v); }} style={{ cursor: 'pointer', outline: verEnProceso ? '2px solid var(--ink-3)' : undefined }} title="Lo que ya está agendado o en curso y se va a poder facturar cuando termine. Es un estimado, sin IVA. Clic: ver cada prueba."><div className="kpi-label">En proceso (al terminar)</div><div className="kpi-value" style={{ color: 'var(--ink-3)' }}>{Q(enProc.valor)}</div><div className="kpi-delta"><span className="vs">{enProc.pruebas} prueba{enProc.pruebas === 1 ? '' : 's'} · + {enProc.sinEstimar} sin estimar · {enProc.enRiesgo} en riesgo</span></div></div>
        <div className="kpi" data-kpi="total"><div className="kpi-label">Facturable ahora · sin IVA</div><div className="kpi-value">{Q(totalListo)}</div><div className="kpi-delta"><span className="vs">con IVA {Q(totalListoConIva)}</span></div></div>
        <div className="kpi" data-kpi="sin-tarifa"><div className="kpi-label">Sin tarifa</div><div className="kpi-value" style={{ color: sinTarifa ? 'var(--burnt, #b5651d)' : undefined }}>{sinTarifa}</div><div className="kpi-delta"><span className="vs">{sinTarifa ? 'cargá la tarifa y se resuelve solo' : 'todas con precio'}</span></div></div>
        <div className="kpi" data-kpi="sin-mapear"><div className="kpi-label">{formaA ? 'Falta quién paga' : 'Cliente sin mapear'}</div><div className="kpi-value" style={{ color: sinMapear ? 'var(--wine)' : undefined }}>{sinMapear}</div><div className="kpi-delta"><span className="vs">{formaA ? (sinMapear ? 'asigná quién paga' : 'todos asignados') : sinMapear ? 'mapeá la empresa' : 'mapeado'}</span></div></div>
        <div className="kpi" data-kpi="facturados"><div className="kpi-label">Facturados desde acá</div><div className="kpi-value">{facturados}</div><div className="kpi-delta"><span className="vs">{exps.filter(e => e.facturaId && e.writebackEstado && !['confirmado', 'omitido'].includes(e.writebackEstado)).length} sin confirmar en Agenda</span></div></div>
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-pad" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5 }}>
          <select className="input" value={mes} onChange={e => setMes(e.target.value)} aria-label="Mes de ingreso" title="Mes de ingreso"><option value="">Ingreso: todos los meses</option>{meses.map(m => <option key={m} value={m}>Ingreso en {m}</option>)}</select>
          <select className="input" value={mesResultado} onChange={e => setMesResultado(e.target.value)} aria-label="Mes de terminación" title="Pruebas terminadas (con resultado) en ese mes: para facturar por corte mensual" data-filtro="mes-resultado"><option value="">Terminadas: cualquier mes</option>{mesesTermino.map(m => <option key={m} value={m}>Terminadas en {etiquetaMes(m)}</option>)}</select>
          <select className="input" value={cobro} onChange={e => setCobro(e.target.value as FiltroCobro)} aria-label="Estado de cobro" title="Estado de cobro"><option value="por_facturar">Por facturar (cobro pendiente en Agenda)</option><option value="facturados">Facturados / resueltos</option><option value="todos">Todos</option></select>
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}><input type="checkbox" checked={soloListos} onChange={e => setSoloListos(e.target.checked)} aria-label="Solo lo cobrable ahora" data-filtro="solo-listos" /> Solo lo cobrable ahora</label>
          <span style={{ marginLeft: 'auto', color: 'var(--ink-4)' }} data-conteo-candidatos={filas.length}>{filas.length} candidato{filas.length === 1 ? '' : 's'} · {filas.reduce((n, e) => n + ((soloListos || mesResultado || conFiltrosPrueba) ? pruebasVisibles(e).length : Math.max(e.pruebas.length, 1)), 0)} prueba(s)</span>
        </div>
        {/* 028: filtros para armar el corte, por PRUEBA (solo lo que el cliente tiene) */}
        <div className="card-pad" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5, borderTop: '1px solid var(--line-2)' }} data-filtros-corte>
          <span className="cell-mute" style={{ fontSize: 12 }}>Armar el corte:</span>
          <select className="input" value={fp.servicio ?? ''} onChange={e => setFiltroPrueba('servicio', e.target.value)} aria-label="Servicio" title="Solo las pruebas de este servicio (en un COMPLETO, solo esa mitad)" data-filtro="servicio" style={{ width: 'auto' }}><option value="">Servicio: todos</option>{opciones.servicios.map(x => <option key={x} value={x}>{etiquetaServicio(x)}</option>)}</select>
          <select className="input" value={fp.categoria ?? ''} onChange={e => setFiltroPrueba('categoria', e.target.value)} aria-label="Categoría" title="Categoría de la prueba" data-filtro="categoria" style={{ width: 'auto' }}><option value="">Categoría: todas</option>{opciones.categorias.map(x => <option key={x} value={x}>{etiquetaCategoria(x)}</option>)}</select>
          <select className="input" value={fp.territorio ?? ''} onChange={e => setFiltroPrueba('territorio', e.target.value)} aria-label="Territorio" title="Territorio de la prueba" data-filtro="territorio" style={{ width: 'auto' }}><option value="">Territorio: todos</option>{opciones.territorios.map(x => <option key={x} value={x}>{etiquetaTerritorio(x)}</option>)}</select>
          <select className="input" value={fp.solicitante ?? ''} onChange={e => setFiltroPrueba('solicitante', e.target.value)} aria-label="Solicitante" title="Quién pidió la evaluación del lado del cliente (campo solicitante de la Agenda)" data-filtro="solicitante" style={{ width: 'auto', maxWidth: 300 }}><option value="">Solicitante: todos</option>{opciones.solicitantes.map(x => <option key={x} value={x}>{etiquetaSolicitante(x)}</option>)}</select>
          {conFiltrosPrueba && <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={() => setFp({})} data-accion="limpiar-filtros-corte">Quitar filtros del corte</button>}
          {conFiltrosPrueba && <span className="cell-mute" style={{ fontSize: 11.5 }} data-titulo-propuesto={tituloPropuesto(filtrosLista)}>corte: <strong>{tituloPropuesto(filtrosLista) || '—'}</strong></span>}
        </div>
      </div>

      {verEnProceso && (
        <div className="card" style={{ marginBottom: 12 }} data-seccion="en-proceso">
          <div className="card-head"><div className="card-title">En proceso · {totalEnProceso(enProc)} prueba{totalEnProceso(enProc) === 1 ? '' : 's'}</div><div className="card-actions"><span className="cell-mute" style={{ fontSize: 11 }}>todavía no se pueden facturar: es lo que viene. <em>Estimado</em> = sin visita todavía, se calcula con el precio metropolitano. Lo que está en riesgo no suma.</span></div></div>
          <div className="table-scroll">
            <table className="table">
              <thead><tr><th>Persona</th><th>Prueba</th><th>Estado en la Agenda</th><th className="num" title="Días corridos desde la fecha de ingreso">Días</th><th className="num">Valor sin IVA</th><th>Caso</th></tr></thead>
              <tbody>
                {enProcesoFilas.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 22, color: 'var(--ink-4)' }}>Este cliente no tiene pruebas en proceso.</td></tr>}
                {enProcesoFilas.map(({ e, p, x }) => {
                  const riesgo = x.caso === 'en_riesgo';
                  const m = x.sinValor ? motivoSinTarifa(p) : null;
                  return (
                    <tr key={p.id} data-en-proceso={x.caso} data-estancado={x.estancado ? 'si' : undefined} style={riesgo ? { color: 'var(--ink-4)' } : undefined}>
                      <td><span className={riesgo ? undefined : 'cell-strong'}>{e.persona || '—'}</span><div className="cell-mute" style={{ fontSize: 11 }}>{e.puesto || e.idExterno}</div></td>
                      <td>{NOMBRE_SERVICIO[p.servicio] ?? p.servicio}</td>
                      <td style={{ fontSize: 12 }}>{e.statusProceso || <span className="cell-mute">sin estado</span>}{p.estadoPrueba && p.estadoPrueba !== e.statusProceso ? <div className="cell-mute" style={{ fontSize: 11 }}>prueba: {p.estadoPrueba}</div> : null}</td>
                      <td className="num">{x.dias ?? '—'}{x.estancado && <span className="badge badge-warn" style={{ fontSize: 9.5, marginLeft: 6 }} title={`Más de ${EN_PROCESO_CONFIG.diasEstancado} días desde el ingreso (${e.fechaIngreso ?? ''}): probablemente está estancada. Sigue sumando al estimado.`}>estancada</span>}</td>
                      <td className="num">{x.sinValor ? <span className="cell-mute">—</span> : <span style={{ fontStyle: x.estimado ? 'italic' : undefined, textDecoration: riesgo ? 'line-through' : undefined }} title={x.estimado ? p.detalleTarifa : undefined}>{Q(x.valor)}</span>}{x.estimado && <div className="cell-mute" style={{ fontSize: 10.5, fontStyle: 'italic' }}>{marcaEstimado(x.territorio)}</div>}</td>
                      <td>
                        <span className={'badge ' + (riesgo ? 'badge-mute' : x.caso === 'sin_estimar' ? (m?.problema ? 'badge-warn' : 'badge-mute') : 'badge-outline')} style={{ fontSize: 10, fontStyle: x.caso === 'estimado' ? 'italic' : undefined }}>{ETIQUETA_CASO[x.caso]}{riesgo ? ' · no suma' : ''}</span>
                        {m && <span className={'badge ' + (m.problema ? (m.clave === 'falta_tarifa' || m.clave === 'falta_dato' ? 'badge-warn' : 'badge-wine') : 'badge-mute')} style={{ fontSize: 10, marginLeft: 4 }} data-motivo={m.clave} title={p.detalleTarifa || undefined}>{m.etiqueta}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* FIX OVERFLOW: la tabla desplaza dentro de la tarjeta (no la página); selección + persona fijas a la izquierda, factura a la derecha. */}
      <div className="card" style={{ marginBottom: seleccion.length ? 70 : 0 }}>
        <div className="table-scroll" data-tabla-expedientes>
          <table className="table" style={{ '--col-persona-left': puedeSeleccionar ? '56px' : '0px' } as React.CSSProperties}>
            <thead><tr>
              {puedeSeleccionar && <th className="col-sel"><input type="checkbox" checked={todosSel} onChange={toggleTodos} aria-label="Seleccionar todos los facturables visibles" disabled={facturablesVisibles.length === 0} /></th>}
              <th className="col-persona">{formaA ? 'Expediente (quien paga viene en el nombre)' : 'Persona'}</th>{formaA && <th data-col="quien-paga">Quién paga</th>}<th>Ingreso</th><th>Prueba · estado</th><th title="Fecha en que la prueba tuvo resultado (producción). Pasá el cursor sobre la fecha para ver la fuente.">Terminó</th><th>Categoría</th><th>Territorio</th><th className="num col-precio">Precio sin IVA</th><th>Cobro en Agenda</th><th className="col-acciones">Factura</th>
            </tr></thead>
            <tbody>
              {filas.length === 0 && <tr><td colSpan={11} style={{ textAlign: 'center', padding: 28, color: 'var(--ink-4)' }}>Ningún expediente con esos filtros.</td></tr>}
              {filas.flatMap(e => {
                // 024: una fila por PRUEBA del candidato (✅ cobrada · 🟡 por cobrar · ⏳ pendiente · ⛔ no se cobra); sin pruebas calculadas → la fila del expediente como antes.
                const pruebas = pruebasVisibles(e);
                // 040: en forma A cada fila lleva su «Quién paga» (asignado, sugerido o por elegir); en un grupo normal, el chip «vía …» del intermediario.
                const sugId = datos.sugerenciasPagador?.[e.idExterno];
                const quienPaga = formaA ? <QuienPagaCelda idExterno={e.idExterno} nombre={e.persona} pagador={datos.pagadores?.[e.idExterno]} sugerido={sugId ? clientePorId.get(sugId) : undefined} bloqueado={!!e.facturaId || e.eliminado || e.estadoTarifa.startsWith('excluido') || e.pruebas.some(x => !!x.facturaId || !!x.detalleId)} puede={puedeFacturar} onElegir={() => setEligiendo(e)} /> : undefined;
                const via = formaA ? undefined : datos.via?.[e.empresaIdExterno];
                if (!pruebas.length) return [<FilaExpediente key={e.idExterno} e={e} p={null} primera puede={puedeSeleccionar} sel={false} onToggle={() => undefined} quienPaga={quienPaga} conQuienPaga={formaA} via={via} />];
                return pruebas.map((p, i) => <FilaExpediente key={p.id} e={e} p={p} primera={i === 0} puede={puedeSeleccionar} sel={sel.has(p.id)} onToggle={() => toggle(p.id)} onPrecio={formaA ? undefined : () => setAjustando({ e, p })} onNoAplica={puedeFacturar ? () => setNoAplicando({ e, p }) : undefined} onRefrescar={() => router.refresh()} quienPaga={i === 0 ? quienPaga : undefined} conQuienPaga={formaA} via={via} anticipar={ant.has(p.id)} onAnticipar={() => toggleAnticipar(p.id)} />);
              })}
            </tbody>
          </table>
        </div>
      </div>

      {seleccion.length > 0 && puedeFacturar && (
        <div role="region" aria-label="Selección para el detalle" style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 50, background: 'var(--paper)', borderTop: '1px solid var(--line-2)', boxShadow: '0 -8px 24px rgba(0,0,0,0.08)' }}>
          <div style={{ maxWidth: 1400, margin: '0 auto', padding: '10px 24px', display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
            <div><strong>{seleccion.length}</strong> prueba{seleccion.length === 1 ? '' : 's'} seleccionada{seleccion.length === 1 ? '' : 's'} <span className="cell-mute">({new Set(seleccion.map(p => p.idExterno)).size} candidato{new Set(seleccion.map(p => p.idExterno)).size === 1 ? '' : 's'})</span>{anticipadas.length > 0 && <span className="badge badge-warn" style={{ fontSize: 10.5, marginLeft: 6 }} data-seleccion-anticipadas={anticipadas.length} title={NOTA_ANTICIPADAS}>{anticipadas.length} por anticipado</span>}</div>
            <div className="num">Subtotal <strong>{Q(preview.subtotal)}</strong> · IVA {Q(preview.iva)} · Total <strong>{Q(preview.total)}</strong></div>
            {/* 028: título del corte (propuesto desde los filtros, editable) y a quién va dirigido; los dos opcionales */}
            <input className="input" placeholder="Título del corte (opcional): Polígrafos rutina · Solicitante … · Oct 2026" value={titulo} onChange={e => { setTitulo(e.target.value); setTituloEditado(true); }} aria-label="Título del corte" style={{ minWidth: 300, flex: 1 }} maxLength={200} disabled={creando} data-campo="titulo" />
            <input className="input" placeholder="Dirigido a (opcional): nombre en el cliente" value={dirigidoA} onChange={e => setDirigidoA(e.target.value)} aria-label="Dirigido a" style={{ minWidth: 220 }} maxLength={120} disabled={creando} data-campo="dirigido-a" />
            <button className="btn btn-ghost" onClick={() => { setSel(new Set()); setAnt(new Set()); }}>Limpiar</button>
            <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={() => void generarDetalle()} disabled={seleccion.length === 0 || creando} data-accion="generar-detalle"><I.Receipt size={13} /> {creando ? 'Generando…' : 'Generar detalle'}</button>
          </div>
        </div>
      )}

      {confirmandoAnticipo && anticipadas.length > 0 && (
        <ConfirmarAnticipoDialogo n={anticipadas.length} total={seleccion.length} montoTotal={preview.total} motivo={motivoAnticipo} onMotivo={setMotivoAnticipo} busy={creando}
          onClose={() => setConfirmandoAnticipo(false)} onConfirmar={() => void generarDetalle(true)} />
      )}
      {eligiendo && (
        <QuienPagaDialogo
          idExterno={eligiendo.idExterno} nombre={eligiendo.persona} intermediario={datos.intermediario?.nombre ?? ''} clientes={datos.clientes}
          sugerido={datos.sugerenciasPagador?.[eligiendo.idExterno] ? clientePorId.get(datos.sugerenciasPagador[eligiendo.idExterno]) : undefined}
          actual={datos.pagadores?.[eligiendo.idExterno]}
          onClose={() => setEligiendo(null)} onHecho={() => { setEligiendo(null); router.refresh(); }}
        />
      )}
      {noAplicando && (
        <NoAplicaDialogo
          prueba={{ componenteId: noAplicando.p.id, persona: noAplicando.e.persona || noAplicando.e.idExterno, servicio: resultadoLegible(noAplicando.p.servicio, noAplicando.p.estadoPrueba), cliente: datos.nombre || noAplicando.e.empresaNombreExterno || 'este cliente', puedeTodoElCliente: puede('catalogos') && !!noAplicando.e.nitResuelto }}
          onClose={() => setNoAplicando(null)}
          onHecho={() => { setNoAplicando(null); router.refresh(); }}
        />
      )}
      {ajustando && (
        <PrecioEspecialDialogo
          prueba={{ componenteId: ajustando.p.id, persona: ajustando.e.persona || ajustando.e.idExterno, servicio: resultadoLegible(ajustando.p.servicio, ajustando.p.estadoPrueba), montoTarifa: ajustando.p.montoCalculado ?? 0, actual: tienePrecioEspecial(ajustando.p) ? { monto: ajustando.p.montoAjustado!, motivo: ajustando.p.ajusteMotivo ?? '', cliente: !!ajustando.p.ajusteMotivoCliente } : null }}
          onClose={() => setAjustando(null)}
          onHecho={() => { setAjustando(null); router.refresh(); }}
        />
      )}
    </div>
  );
}

/**
 * Servicio REAL de la fila (lo que se cobra) y, debajo, el proceso: una mitad de un
 * COMPLETO dice "COMPLETO · esta fila cobra solo X; la otra mitad es su propia fila"
 * para que se vea que su precio es el de esa mitad y no el de los dos.
 */
function ServicioCell({ e }: { e: ExpedienteLocal }) {
  const servicio = e.tipoCobrado || e.tipoPrueba || '—';
  const proceso = (e.procesoSolicitado ?? '').trim();
  const mitad = esMitadDeCompleto(e);
  const completoEnUno = /COMPLET/i.test(proceso) && e.tipoCobrado.includes(' + ');
  const sinServicio = /COMPLET/i.test(proceso) && !e.tipoCobrado;
  return (
    <>
      <div data-servicio={e.tipoCobrado || ''}>{servicio}</div>
      {mitad && <div className="cell-mute" style={{ fontSize: 11 }} title="La Agenda parte un completo en dos expedientes: uno POLIGRAFO y otro SOCIOECONOMICO. Esta fila cobra solo su servicio; la otra mitad es su propia fila.">COMPLETO · mitad: solo {servicio.toLowerCase()}</div>}
      {completoEnUno && <div className="cell-mute" style={{ fontSize: 11 }} title="Este registro trae los dos servicios en la misma fila: se cobran los dos.">COMPLETO en un registro</div>}
      {sinServicio && <div className="cell-mute" style={{ fontSize: 11, color: 'var(--wine)' }}>COMPLETO sin servicio: dato a revisar en la Agenda</div>}
      {!mitad && !completoEnUno && !sinServicio && proceso && proceso.toUpperCase() !== e.tipoCobrado ? <div className="cell-mute" style={{ fontSize: 11 }}>{proceso}</div> : null}
    </>
  );
}

function FilaExpediente({ e, p, primera, puede, sel, onToggle, onPrecio, onNoAplica, onRefrescar, quienPaga, conQuienPaga = false, via, anticipar = false, onAnticipar }: { e: ExpedienteLocal; p: PruebaLocal | null; primera: boolean; puede: boolean; sel: boolean; onToggle: () => void; /** 037: abre el modal «Precio especial» de la prueba */ onPrecio?: () => void; /** 045: abre el modal «No aplica» (undefined = sin permiso) */ onNoAplica?: () => void; /** 045: tras «Deshacer» */ onRefrescar?: () => void; /** 040: celda «Quién paga» (solo en una empresa de forma A) */ quienPaga?: React.ReactNode; conQuienPaga?: boolean; /** 040: intermediario que trajo el expediente */ via?: string; /** 048: casilla «Facturar por anticipado» de una prueba en proceso */ anticipar?: boolean; onAnticipar?: () => void }) {
  const esFacturable = p ? pruebaEnCola(p, e) && conPrecioEfectivo(p) : facturable(e);
  // 048: una prueba EN PROCESO con precio se puede facturar por anticipado (casilla aparte); sin precio, no.
  const anticipable = !!p && pruebaAnticipable(p, e);
  const enProcesoSinPrecio = !!p && !anticipable && anticipableSalvoPrecio(p, e);
  const anticipada = !!p && esAnticipada(p);
  const cubierta = p?.cubiertaPor ?? null;   // 034: cubierta por un paquete prepagado: sin checkbox, en gris, fuera de los totales
  const estadoCobro = [e.statusCobroExterno, e.estatusPagoExterno].filter(Boolean).join(' · ') || 'sin estado';
  const cobrada = !!p?.facturaId;
  const enColaP = !!p && pruebaEnCola(p, e);
  const icono = cobrada ? '✅' : cubierta ? '📦' : p ? (enColaP ? '🟡' : ICONO_SITUACION[p.situacion]) : '';
  const etiqueta = cobrada ? `cobrada${anticipada ? ' por anticipado' : ''} · factura ${p!.noFactura ?? ''}` : cubierta ? `cubierta por ${cubierta.correlativo}` : p ? (p.situacion === 'cobra' ? (enColaP ? 'por cobrar' : 'con resultado · fuera de la cola') : ETIQUETA_SITUACION[p.situacion].toLowerCase()) : '';
  const atenuada = p ? (!enColaP && !cobrada) : (!enCola(e) && !e.facturaId);
  // 045: «No aplica» = decisión comercial de no cobrar (regla del tarifario si trae tarifarioId; si no, marca de esta prueba).
  const noAplica = !!p && p.estadoTarifa === 'no_aplica';
  // El botón va en las filas en cola (sin factura, sin detalle, sin paquete) que siguen en «Falta tarifa» o con la tarifa sin aprobar.
  const puedeNoAplica = !!p && !!onNoAplica && enColaP && (p.estadoTarifa === 'sin_tarifa' || (p.estadoTarifa === 'resuelta' && p.aprobada === false));
  const cat = p ? p.categoria : e.categoriaCanon, ter = p ? p.territorio : e.territorioResuelto;
  // 046: antigüedad de la prueba lista y sin facturar (rojo: +60 días · ámbar: 30–60), contra hoy en Guatemala.
  const ant = p ? antiguedadDePrueba(p, e, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guatemala' })) : null;
  const atraso = ant && ant.tramo !== 'reciente' ? ant.tramo : null;
  return (
    <tr data-expediente={e.idExterno} data-prueba={p?.id ?? ''} data-situacion={p ? (cobrada ? 'cobrada' : cubierta ? 'cubierta' : enColaP ? 'en_cola' : p.situacion) : ''} data-cubierta-por={cubierta?.correlativo ?? ''} data-antiguedad={ant?.tramo ?? ''} data-dias={ant?.dias ?? ''} style={{ opacity: atenuada && !atraso ? 0.65 : 1, background: atraso === 'mas60' ? 'var(--wine-bg)' : atraso === 'de30a60' ? 'var(--amber-bg)' : undefined, boxShadow: atraso ? `inset 3px 0 0 ${COLOR_TRAMO[atraso]}` : undefined }}>
      {puede && <td className="col-sel">{p && !cubierta ? <input type="checkbox" checked={sel} onChange={onToggle} disabled={!esFacturable} aria-label={`Seleccionar ${e.persona || e.idExterno} · ${p.servicio}`} /> : null}</td>}
      <td className="col-persona">
        {primera ? <>
          <span className="cell-strong cell-ellipsis" title={e.persona || e.idExterno}>{e.persona || '—'}</span>
          {via && <span className="badge badge-outline" style={{ fontSize: 9.5 }} data-via={via} title={`Lo trajo ${via} (intermediario). Se factura a este cliente.`}>vía {via}</span>}
          <span className="cell-mute cell-ellipsis" style={{ fontSize: 11 }} title={`${e.puesto || e.idExterno}${e.statusProceso ? ` · ${e.statusProceso}` : ''}${e.solicitante ? ` · solicita ${e.solicitante}` : ''}`}>{e.puesto || e.idExterno}{e.statusProceso ? ` · ${e.statusProceso}` : ''}</span>
        </> : <span className="cell-mute" style={{ fontSize: 11 }}>└ mismo candidato</span>}
      </td>
      {conQuienPaga && <td style={{ fontSize: 12, minWidth: 190, maxWidth: 260 }}>{quienPaga ?? null}</td>}
      <td className="num" style={{ fontSize: 12 }}>{primera ? e.fechaIngreso ?? '—' : ''}</td>
      <td className="col-servicio">
        {p ? <>
          <div data-servicio={p.servicio}>{icono} {p.servicio === 'FEE VISITA SOCIO CANCELADO' ? resultadoLegible(p.servicio, p.estadoPrueba) : p.servicio}</div>
          <div className="cell-mute" style={{ fontSize: 11 }} title={p.motivo}>{noAplica ? 'no se cobra · no aplica tarifa' : <>{etiqueta}{p.estadoPrueba ? ` · ${p.estadoPrueba}` : ''}</>}</div>
          {anticipada && <span className="badge badge-warn" style={{ fontSize: 10 }} data-anticipada={p.id} title={`Facturada por anticipado${p.anticipadaMotivo ? `: ${p.anticipadaMotivo}` : ''}${p.anticipadaPor ? ` · ${p.anticipadaPor}` : ''}. No se vuelve a facturar cuando termine.`}>{MARCA_ANTICIPADO}</span>}
          {puede && onAnticipar && anticipable && <label style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontSize: 11.5, cursor: 'pointer', marginTop: 2 }} title="El cliente pidió que se le facture hoy aunque la prueba no haya terminado. Se factura ahora y no se vuelve a facturar cuando termine."><input type="checkbox" checked={anticipar} onChange={onAnticipar} data-anticipar={p.id} aria-label={`Facturar por anticipado ${e.persona || e.idExterno} · ${p.servicio}`} /> Facturar por anticipado</label>}
          {puede && onAnticipar && enProcesoSinPrecio && <label style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontSize: 11.5, color: 'var(--ink-4)', marginTop: 2 }} title="Una prueba sin precio no se puede anticipar: primero resolvé su tarifa (y, si el precio acordado es otro, «Precio especial»)."><input type="checkbox" disabled data-anticipar-sin-precio={p.id} aria-label="Sin precio: no se puede anticipar" /> Facturar por anticipado · falta el precio</label>}
          {cubierta && <Link href={`/tarifario/paquetes/${cubierta.paqueteId}`} className="badge badge-mute" style={{ fontSize: 10, textDecoration: 'none' }} data-etiqueta-cubierta={cubierta.correlativo} title={`Pagada por adelantado con el paquete ${cubierta.correlativo}${cubierta.noFactura ? ` (factura ${cubierta.noFactura})` : ''}: no se vuelve a facturar`}>Cubierta por {cubierta.correlativo}</Link>}
          {p.diferidaHasta && diferidaVigente(p.diferidaHasta, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guatemala' })) && <span className="badge badge-warn" style={{ fontSize: 10 }} data-diferida={p.diferidaHasta} title="El cliente pidió cobrarla el próximo mes (quedó fuera de un detalle); sigue en la cola">Diferida a {etiquetaMes(p.diferidaHasta.slice(0, 7))}</span>}
          {primera && esMitadDeCompleto(e) && <div className="cell-mute" style={{ fontSize: 11 }} title="La Agenda parte un completo en dos expedientes: esta fila cobra solo su prueba; la otra mitad es su propia fila.">COMPLETO · mitad</div>}
        </> : <ServicioCell e={e} />}
      </td>
      <td className="num" style={{ fontSize: 12 }} data-termino={p ? (p.fechaResultado ? diaGuatemala(p.fechaResultado) : p.fechaResultadoFuente ?? '') : ''}>
        {p
          ? (p.fechaResultado
              ? <span title={`Fuente: ${p.fechaResultadoFuente ? ETIQUETA_FUENTE_FECHA[p.fechaResultadoFuente] : '—'}`}>{diaGuatemala(p.fechaResultado)}{p.fechaResultadoFuente && p.fechaResultadoFuente !== 'agenda' && <span className="cell-mute" style={{ fontSize: 10, marginLeft: 3 }}>{p.fechaResultadoFuente === 'detectado' ? '≈' : '~'}</span>}</span>
              : p.situacion === 'pendiente' ? <span className="cell-mute" title="Todavía sin resultado en la Agenda">—</span> : <span className="cell-mute" title="Sin fecha confiable: la Agenda no la mandó y la entrega del expediente no sirve para esta prueba">sin dato</span>)
          : <span className="cell-mute" title="Fecha de entrega del expediente (sin pruebas calculadas)">{e.fechaEntrega ?? '—'}</span>}
        {ant && ant.dias !== null && <div data-hace={ant.dias} style={{ fontSize: 11, color: COLOR_TRAMO[ant.tramo] ?? 'var(--ink-4)', fontWeight: atraso ? 600 : undefined }} title={`${ant.porIngreso ? 'Sin fecha de resultado: se cuenta desde el ingreso' : 'Desde la fecha de resultado'} (${ant.fecha}) · ${ETIQUETA_TRAMO[ant.tramo]} sin facturar`}>{textoHace(ant.dias)}{ant.porIngreso ? ' (ingreso)' : ''}</div>}
      </td>
      <td title={e.categoriaPrueba || 'sin categoría'}>{cat && cat !== 'UNICA' ? cat : <span className="cell-mute">—</span>}</td>
      <td title={e.deptoVisita || 'sin depto. de visita'}>{ter && ter !== 'UNICA' ? ter : <span className="cell-mute">{p ? '—' : 'no indicado'}</span>}</td>
      <td className="num col-precio">
        {p
          ? (p.estadoTarifa === 'resuelta' && p.montoCalculado !== null
              ? <span className="cell-strong" title={p.detalleTarifa || undefined}>{tienePrecioEspecial(p) ? <PrecioEspecialMonto tarifa={p.montoCalculado} nuevo={montoEfectivo(p) ?? 0} motivo={p.ajusteMotivo ?? ''} cliente={!!p.ajusteMotivoCliente} /> : Q(p.montoCalculado)}{puede && onPrecio && (p.situacion === 'cobra' || anticipable) && !p.facturaId && !p.cubiertaPor && !p.detalleId && p.montoCalculado > 0 && <PrecioEspecialBoton onClick={onPrecio} tiene={tienePrecioEspecial(p)} />}{p.aprobada === false && <span className="badge badge-warn" style={{ fontSize: 9, marginLeft: 4 }} title="La tarifa no está aprobada en el tarifario">no aprobada</span>}{p.aprobada === false && puedeNoAplica && <NoAplicaBoton onClick={onNoAplica!} />}</span>
              : p.situacion === 'cobra'
                ? (() => { const m = p.estadoTarifa === 'sin_tarifa' ? motivoSinTarifa(p) : null; return <><span className={'badge ' + (p.estadoTarifa === 'cliente_sin_mapear' ? 'badge-wine' : p.estadoTarifa.startsWith('excluido') ? 'badge-mute' : 'badge-warn')} style={{ fontSize: 10 }} data-motivo={m?.clave} title={p.detalleTarifa || undefined}>{conQuienPaga && p.estadoTarifa === 'cliente_sin_mapear' ? 'Falta quién paga' : m ? m.etiqueta : ETIQUETA_ESTADO_TARIFA[p.estadoTarifa]}</span>{puedeNoAplica && <NoAplicaBoton onClick={onNoAplica!} />}</>; })()
                : noAplica ? <NoAplicaPill componenteId={p.id} motivo={p.motivo} porTarifario={!!p.tarifarioId} puede={!!onNoAplica && !p.facturaId && !p.detalleId} onHecho={() => onRefrescar?.()} />
                : (() => { const m = p.situacion === 'pendiente' ? motivoSinTarifa(p) : null; return m ? <span className={'badge ' + (m.clave === 'en_proceso' ? 'badge-mute' : m.clave === 'falta_tarifa' ? 'badge-warn' : 'badge-wine')} style={{ fontSize: 10 }} data-motivo={m.clave} title={m.clave === 'en_proceso' ? `${m.etiqueta}. ${p.detalleTarifa}` : p.detalleTarifa || undefined}>{m.clave === 'falta_pagador' && conQuienPaga ? 'Falta quién paga' : m.clave === 'en_proceso' ? 'En proceso' : m.etiqueta}</span> : <span className="cell-mute" title={p.motivo}>—</span>; })())
          : (e.estadoTarifa === 'resuelta' && e.montoCalculado !== null
              ? <span className="cell-strong" title={e.detalleTarifa || undefined}>{Q(e.montoCalculado)}</span>
              : <span className={'badge ' + (e.estadoTarifa === 'cliente_sin_mapear' ? 'badge-wine' : e.estadoTarifa === 'excluido_psicometrica' || e.estadoTarifa === 'excluido_no_factura' ? 'badge-mute' : 'badge-warn')} style={{ fontSize: 10 }} title={e.detalleTarifa || undefined}>{ETIQUETA_ESTADO_TARIFA[e.estadoTarifa]}</span>)}
      </td>
      <td style={{ fontSize: 12 }}>
        {primera && <>
          <div>{estadoCobro}</div>
          {e.arranqueExcluido && <span className="badge badge-mute" data-antes-arranque style={{ fontSize: 10 }} title="Ingreso anterior al arranque de la facturación de este cliente: fuera de la cola, sigue en la data para conciliar">antes del arranque</span>}
          {e.montoExterno !== null && <div className="cell-mute num" style={{ fontSize: 11 }} title="Monto registrado en la Agenda">Agenda: {Q(e.montoExterno)}</div>}
          {(e.cobroMegapaca ?? 0) > 0 && <span className="badge badge-outline" style={{ fontSize: 10 }} title="Cobro aparte de Megapaca: no se mezcla con el monto normal">Megapaca {Q(e.cobroMegapaca)}</span>}
        </>}
      </td>
      <td className="col-acciones" style={{ fontSize: 12 }}>
        {p && cobrada
          ? <>
              {e.facturaAppId && e.noFactura === p.noFactura ? <Link href={`/facturacion/${e.facturaAppId}`} className="cell-strong" style={{ textDecoration: 'none', color: 'var(--ink)' }}>{p.noFactura}</Link> : <span className="cell-strong">{p.noFactura}</span>}
              {primera && e.writebackEstado && <span className={'badge ' + WB_BADGE[e.writebackEstado]} style={{ fontSize: 10, marginLeft: 6 }} title={e.writebackDetalle || ETIQUETA_WRITEBACK[e.writebackEstado]}>{WB_TEXTO[e.writebackEstado]}</span>}
              {primera && e.writebackEstado && ['pendiente', 'conflicto', 'error'].includes(e.writebackEstado) && e.noFactura && <div style={{ marginTop: 4 }}><ReintentarWritebackButton noFactura={e.noFactura} compacto /></div>}
              {primera && e.cobroWritebackEstado && <div className="cell-mute" style={{ fontSize: 10 }} title={e.cobroWritebackDetalle || undefined}>cobro → Agenda: {e.cobroWritebackEstado}</div>}
            </>
          : p && p.detalleId ? <Link href={`/por-facturar/detalle/${p.detalleId}`} className="badge badge-warn" style={{ fontSize: 10, textDecoration: 'none' }} title="Reservada en un detalle de facturación (pre-liquidación)">En detalle →</Link>
          : !p && e.facturaId && e.noFactura ? <Link href={`/facturacion/${e.facturaAppId ?? ''}`} className="cell-strong" style={{ textDecoration: 'none', color: 'var(--ink)' }}>{e.noFactura}</Link>
          : primera && e.numeroFacturaExterno ? <span className="cell-mute cell-ellipsis" title={`Facturado fuera de la app (número que tiene la Agenda): ${e.numeroFacturaExterno}`}>{e.numeroFacturaExterno}</span> : <span className="cell-mute">—</span>}
      </td>
    </tr>
  );
}
function NoFacturaBanner({ datos, puede }: { datos: GrupoDetalle; puede: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const quitar = async () => {
    setBusy(true);
    try {
      const r = await quitarNoFacturaAction(datos.empresaIdExterno);
      if (r.ok) { toast.success(`"${datos.nombreExterno}" vuelve a la cola · ${r.reclasificados} expediente(s) re-resueltos`); router.refresh(); } else toast.error(r.error);
    } finally { setBusy(false); }
  };
  return (
    <div className="card" role="status" data-no-factura style={{ borderColor: 'var(--line-2)', marginBottom: 14 }}>
      <div className="card-pad" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
        <div style={{ flex: 1, minWidth: 280, lineHeight: 1.45 }}>
          <strong>No se factura por evaluaciones.</strong> Sus expedientes están fuera de la cola y no se cotizan.
          {datos.noFactura?.motivo ? <> Motivo: <em>{datos.noFactura.motivo}</em>.</> : null}
          {datos.noFactura?.marcadoPor ? <span className="cell-mute"> · marcado por {datos.noFactura.marcadoPor}</span> : null}
          <div className="cell-mute" style={{ fontSize: 12, marginTop: 2 }}>No significa que nunca se facture: el reclutamiento va por la Fase A; esto solo la saca de la cola de evaluaciones.</div>
        </div>
        {puede && <button className="btn btn-secondary" onClick={() => void quitar()} disabled={busy}>{busy ? <><I.Refresh size={13} /> Quitando…</> : 'Quitar la marca (volver a la cola)'}</button>}
      </div>
    </div>
  );
}

function MapearCliente({ datos }: { datos: GrupoDetalle }) {
  const router = useRouter();
  const puede = usePuede();
  const [filtro, setFiltro] = useState('');
  const [motivo, setMotivo] = useState('');
  const [modoNoFactura, setModoNoFactura] = useState(false);
  const [clienteId, setClienteId] = useState(datos.sugerencias[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [crear, setCrear] = useState(false);
  // Buscador: sin tildes ni mayúsculas, por nombre / razón social / nombre comercial / marcas (020) / nombre en la Agenda / NIT; sin tope de 60.
  const opciones = useMemo(() => buscarClientes(datos.clientes, filtro), [datos.clientes, filtro]);
  useEffect(() => { if (filtro.trim() && opciones.length === 1 && clienteId !== opciones[0].id) setClienteId(opciones[0].id); }, [filtro, opciones, clienteId]);
  const elegido = datos.clientes.find(c => c.id === clienteId);
  const mapearA = async (id: string, creado?: Customer) => {
    setBusy(true);
    try {
      const r = await mapearClienteAction({ empresaIdExterno: datos.empresaIdExterno, empresaNombreExterno: datos.nombreExterno, clienteAppId: id });
      if (r.ok) {
        toast.success(`${creado ? `Cliente "${creado.name}" creado y mapeado` : `"${datos.nombreExterno}" → ${r.clienteNombre} (NIT ${r.nit})`} · ${r.reclasificados} expediente(s) re-resueltos`);
        // Recién creado: ir al cliente con "Generar tarifas" abierto (nace sin tarifario).
        router.push(`/por-facturar/${encodeURIComponent('n-' + r.nit)}${creado ? '?generar=1' : ''}`);
      } else toast.error(creado ? `El cliente "${creado.name}" se creó, pero no se pudo mapear: ${r.error}` : r.error);
    } finally { setBusy(false); }
  };
  const mapear = () => { if (clienteId) void mapearA(clienteId); };
  const marcarNoFactura = async () => {
    setBusy(true);
    try {
      const r = await marcarNoFacturaAction({ empresaIdExterno: datos.empresaIdExterno, empresaNombreExterno: datos.nombreExterno, motivo });
      if (r.ok) { toast.success(`"${datos.nombreExterno}" marcada como no se factura · ${r.reclasificados} expediente(s) fuera de la cola`); router.refresh(); } else toast.error(r.error);
    } finally { setBusy(false); }
  };
  return (
    <div className="card" role="region" aria-label="Mapear cliente" style={{ borderColor: 'var(--wine)', marginBottom: 14 }}>
      <div className="card-head"><div className="card-title">Mapear &quot;{datos.nombreExterno || datos.empresaIdExterno}&quot; a un cliente de financiero</div><div className="card-actions"><span className="cell-mute" style={{ fontSize: 11 }}>id en la Agenda: {datos.empresaIdExterno}</span></div></div>
      <div className="card-pad" style={{ fontSize: 13, display: 'grid', gap: 10 }}>
        <div style={{ color: 'var(--ink-3)', fontSize: 12.5 }}>Mientras no esté mapeada, sus expedientes quedan en <strong>cliente sin mapear</strong> y no se facturan. El tarifario se busca por el NIT del cliente elegido.</div>
        {datos.sugerencias.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="cell-mute" style={{ fontSize: 12 }}>Sugeridos por nombre:</span>
            {datos.sugerencias.map(s => <button key={s.id} type="button" className={'btn ' + (clienteId === s.id ? 'btn-secondary' : 'btn-ghost')} style={{ fontSize: 12 }} onClick={() => setClienteId(s.id)}>{s.name} <span className="cell-mute num" style={{ fontSize: 11 }}>NIT {s.nit || '—'}</span></button>)}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input className="input" placeholder="Buscar por nombre, razón social, marca, nombre en la Agenda o NIT…" value={filtro} onChange={e => setFiltro(e.target.value)} aria-label="Buscar cliente para mapear" style={{ minWidth: 300 }} />
          <select className="input" value={clienteId} onChange={e => setClienteId(e.target.value)} aria-label="Cliente de financiero" style={{ minWidth: 320 }}>
            <option value="">{filtro.trim() ? `${opciones.length} coincidencia${opciones.length === 1 ? '' : 's'}…` : 'Elegí el cliente…'}</option>
            {opciones.map(c => <option key={c.id} value={c.id}>{etiquetaOpcionCliente(c, filtro)}</option>)}
          </select>
          <button className="btn btn-primary" onClick={mapear} disabled={busy || !clienteId}>{busy ? <><I.Refresh size={13} /> Mapeando…</> : <><I.Check size={13} /> Mapear{elegido ? ` a ${elegido.name}` : ''}</>}</button>
          {puede('emitir_factura') && <button type="button" className="btn btn-ghost" onClick={() => setCrear(true)} disabled={busy} data-accion="crear-cliente-inline" title="El cliente no existe en financiero: crearlo acá y dejarlo mapeado en un paso"><I.Plus size={13} /> Crear cliente nuevo</button>}
        </div>
        {filtro.trim() && opciones.length === 0 && <div className="cell-mute" style={{ fontSize: 12 }}>Ningún cliente coincide con &quot;{filtro.trim()}&quot;. Probá otro nombre o NIT, o creá el cliente nuevo.</div>}
        {crear && (
          <ModalClienteForm
            onClose={() => setCrear(false)}
            nombreInicial={datos.nombreExterno}
            exigirNit
            subtitulo={`para mapear "${datos.nombreExterno || datos.empresaIdExterno}"`}
            onCreado={c => { void mapearA(c.id, c); }}
          />
        )}
        <div style={{ borderTop: '1px solid var(--line-2)', paddingTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="cell-mute" style={{ fontSize: 12 }}>O, si no se factura por este flujo (interna / intercompany / reclutamiento = Fase A):</span>
          {!modoNoFactura
            ? <button type="button" className="btn btn-ghost" onClick={() => setModoNoFactura(true)} disabled={busy} data-accion="no-factura">No se factura (interno / no aplica)</button>
            : <>
                <input className="input" placeholder="Motivo (opcional): intercompany, reclutamiento — Fase A…" value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={200} aria-label="Motivo de no facturar" style={{ minWidth: 320 }} disabled={busy} />
                <button type="button" className="btn btn-ghost" onClick={() => setModoNoFactura(false)} disabled={busy}>Volver</button>
                <button type="button" className="btn btn-secondary" onClick={() => void marcarNoFactura()} disabled={busy} data-accion="confirmar-no-factura">{busy ? <><I.Refresh size={13} /> Marcando…</> : <><I.Check size={13} /> Confirmar: no se factura</>}</button>
              </>}
        </div>
      </div>
    </div>
  );
}

/** 048: confirmación al armar un detalle con pruebas que todavía no terminan: el texto claro y el motivo, obligatorio. */
function ConfirmarAnticipoDialogo({ n, total, montoTotal, motivo, onMotivo, busy, onClose, onConfirmar }: { n: number; total: number; montoTotal: number; motivo: string; onMotivo: (v: string) => void; busy: boolean; onClose: () => void; onConfirmar: () => void }) {
  const [montado, setMontado] = useState(false);
  useEffect(() => { setMontado(true); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);
  const motivoOk = motivo.trim().length >= 3;
  if (!montado) return null;
  return createPortal(
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Facturar por anticipado" onClick={busy ? undefined : onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', zIndex: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <div className="card" style={{ maxWidth: 500, width: '100%', maxHeight: '92vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()} data-dialogo-anticipo={n}>
        <div className="card-head"><div className="card-title">Facturar por anticipado</div><div className="card-actions"><span className="cell-mute" style={{ fontSize: 11 }}>{total} prueba{total === 1 ? '' : 's'} en el detalle · {Q(montoTotal)} con IVA</span></div></div>
        <div className="card-pad" style={{ display: 'grid', gap: 12, fontSize: 13 }}>
          <div data-texto-anticipo><strong>{textoConfirmarAnticipo(n)}</strong></div>
          <div className="cell-mute" style={{ fontSize: 12 }}>En el detalle que ve el cliente salen con su estado real y la marca «{MARCA_ANTICIPADO}». Si después alguna no termina, vas a verla en «Anticipadas sin resultado».</div>
          <label style={{ display: 'grid', gap: 4 }}>Motivo (obligatorio)
            <input className="input" value={motivo} onChange={e => onMotivo(e.target.value)} maxLength={300} placeholder="Por qué se factura antes de terminar" aria-label="Motivo del anticipo" autoFocus disabled={busy} data-campo="motivo-anticipo"
              onKeyDown={e => { if (e.key === 'Enter' && motivoOk) { e.preventDefault(); onConfirmar(); } }} />
          </label>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
            <button type="button" className="btn btn-primary" onClick={onConfirmar} disabled={busy || !motivoOk} data-accion="confirmar-anticipo"><I.Receipt size={13} /> {busy ? 'Generando…' : 'Generar detalle con anticipadas'}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
