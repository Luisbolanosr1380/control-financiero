'use client';

/**
 * «WRAPPED» ANUAL (050) · Admin › Wrapped: elegir el año, verlo a pantalla completa, editar el mensaje de cierre,
 * cerrar el año (foto) y compartir. Un enlace por persona, con su lista (destinatario, vencimiento, aperturas),
 * «Renovar» (mismo enlace, 7 / 30 / 90 días) y «Revocar», y el aviso de los que vencen en los próximos 3 días.
 */
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Q, entero, fechaLarga, type CierreWrapped, type WrappedDatos } from '@/lib/wrapped/calculo';
import { DIAS_AVISO_VENCE, DIAS_POR_DEFECTO, DIAS_RENOVAR, estadoEnlace, leerDestinatarios, porVencer, textoVence, type EnlaceWrapped } from '@/lib/wrapped/enlaces';
import { formatearFechaCompacta, formatearFechaLarga } from '@/lib/utils/fechas';
import { cerrarAnioAction, compartirWrappedAction, guardarCierreAction, reemplazarEnlaceAction, renovarEnlaceAction, revocarEnlaceAction, verEnlaceAction } from '@/app/(app)/admin/wrapped/actions';
import type { EnlaceCreado } from '@/lib/db/wrapped';
import { WrappedPlayer } from './wrapped-player';

interface Props {
  anio: number; anios: number[]; datos: WrappedDatos; cierre: CierreWrapped;
  foto: { cerradoPor: string; cerradoEn: string } | null;
  enlaces: EnlaceWrapped[]; /** false: falta la migración 050 en esta base */ migracion: boolean;
  usuarios: Array<{ nombre: string; email: string }>; correoListo: boolean;
}

const etiqueta: React.CSSProperties = { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-3)', marginBottom: 4 };
const copiar = async (texto: string, aviso: string) => { try { await navigator.clipboard.writeText(texto); toast.success(aviso); } catch { toast.error('No se pudo copiar: seleccioná el enlace y copialo a mano.'); } };

export function WrappedAdminClient({ anio, anios, datos, cierre, foto, enlaces, migracion, usuarios, correoListo }: Props) {
  const router = useRouter();
  const [ocupado, iniciar] = useTransition();
  const [viendo, setViendo] = useState(false);
  const [titulo, setTitulo] = useState(cierre.titulo);
  const [texto, setTexto] = useState(cierre.texto);
  // compartir
  const [abierto, setAbierto] = useState(false);
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [aMano, setAMano] = useState('');
  const [dias, setDias] = useState(DIAS_POR_DEFECTO);
  const [mostrarClientes, setMostrarClientes] = useState(true);
  const [conCorreo, setConCorreo] = useState(correoListo);
  const [mensaje, setMensaje] = useState('');
  const [creados, setCreados] = useState<EnlaceCreado[]>([]);
  /** 051: enlace ya generado que se volvió a mostrar («Copiar enlace») o el nuevo de «Nuevo enlace» */
  const [mostrado, setMostrado] = useState<{ destinatario: string; url: string; nuevo: boolean } | null>(null);

  const ahora = Date.now();
  const vencen = useMemo(() => enlaces.filter(e => porVencer(e, ahora)), [enlaces, ahora]);
  const textoDestinatarios = [...usuarios.filter(u => elegidos.includes(u.email)).map(u => `${u.nombre} <${u.email}>`), aMano].join('\n');
  const destinatarios = leerDestinatarios(textoDestinatarios);
  const cierreCambio = titulo.trim() !== cierre.titulo || texto.trim() !== cierre.texto;

  const correr = <T extends { ok: boolean; error?: string }>(accion: () => Promise<T>, exito: string | ((r: T) => void)) => iniciar(async () => {
    const r = await accion();
    if (!r.ok) { toast.error(r.error ?? 'No se pudo completar.'); return; }
    if (typeof exito === 'string') toast.success(exito); else exito(r);
    router.refresh();
  });

  const guardarCierre = () => correr(() => guardarCierreAction(anio, { titulo, texto }), 'Mensaje de cierre guardado.');
  const cerrar = () => {
    if (!window.confirm(foto
      ? `El ${anio} ya está cerrado. ¿Reemplazar la foto con los números de hoy? Los enlaces compartidos pasan a mostrar la foto nueva.`
      : `¿Cerrar el ${anio}? Se guarda una foto de los números de hoy: los enlaces compartidos dejan de cambiar aunque después se anule o se corrija una factura.`)) return;
    correr(() => cerrarAnioAction(anio), foto ? 'Foto del año actualizada.' : `El ${anio} quedó cerrado.`);
  };
  const compartir = () => correr(
    () => compartirWrappedAction(anio, { destinatarios: textoDestinatarios, dias, mostrarClientes, enviarCorreo: conCorreo, mensaje }),
    r => { const nuevos = (r as { enlaces?: EnlaceCreado[] }).enlaces ?? []; setCreados(nuevos); setElegidos([]); setAMano(''); toast.success(nuevos.length === 1 ? 'Enlace generado.' : `${nuevos.length} enlaces generados, uno por persona.`); },
  );

  const verEnlace = (e: EnlaceWrapped) => correr(() => verEnlaceAction(e.id), r => setMostrado({ destinatario: e.destinatario || 'Sin destinatario', url: (r as { url?: string }).url ?? '', nuevo: false }));
  const nuevoEnlace = (e: EnlaceWrapped) => {
    if (!window.confirm(`¿Generar un enlace nuevo para ${e.destinatario || 'sin destinatario'}? El anterior deja de funcionar: si ya se lo mandaste, mandale el nuevo.`)) return;
    correr(() => reemplazarEnlaceAction(e.id), r => { const n = (r as { enlace?: EnlaceCreado }).enlace; if (n) { setMostrado({ destinatario: n.destinatario || 'Sin destinatario', url: n.url, nuevo: true }); toast.success('Enlace nuevo generado; el anterior quedó revocado.'); } });
  };

  return (
    <div className="page page-narrow">
      <div className="page-header">
        <div>
          <h1 className="page-title">Wrapped <em>{anio}</em></h1>
          <p className="page-subtitle">El resumen del año en formato de historias. Los números se calculan solos desde las facturas, los cobros y las evaluaciones.</p>
        </div>
        <div className="page-actions">
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>Año
            <select className="input" style={{ width: 'auto' }} value={anio} onChange={e => router.push(`/admin/wrapped?anio=${e.target.value}`)} aria-label="Año del Wrapped">
              {anios.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <button type="button" className="btn btn-primary" onClick={() => setViendo(true)}>Ver el Wrapped</button>
        </div>
      </div>

      {!migracion && <div className="alert-banner warn" role="status" style={{ marginBottom: 14 }}><div>Falta aplicar la migración 050 en esta base: el Wrapped se puede ver, pero todavía no se guarda el mensaje de cierre, no se cierra el año ni se comparten enlaces.</div></div>}
      {vencen.length > 0 && (
        <div className="alert-banner warn" role="status" style={{ marginBottom: 14 }}>
          <div><strong>{vencen.length === 1 ? '1 enlace vence' : `${vencen.length} enlaces vencen`} en los próximos {DIAS_AVISO_VENCE} días:</strong> {vencen.map(e => `${e.destinatario || 'sin destinatario'} (${textoVence(e.venceEn, ahora)})`).join(' · ')}. Renovalos abajo si todavía hacen falta.</div>
        </div>
      )}

      <div className="card card-pad" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 32px', alignItems: 'baseline' }}>
          <Cifra rotulo="Facturado sin IVA" valor={Q(datos.facturado.sinIva)} />
          <Cifra rotulo="Facturas" valor={entero(datos.facturas.n)} />
          <Cifra rotulo="Clientes" valor={entero(datos.clientes.distintos)} />
          <Cifra rotulo="Cobrado" valor={Q(datos.cobrado.monto)} />
        </div>
        <p style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 12 }}>
          {foto
            ? <>Año <strong>cerrado</strong> el {formatearFechaLarga(foto.cerradoEn)} por {foto.cerradoPor || '—'}: estos son los números de la foto (al {fechaLarga(datos.corte)}) y no cambian.</>
            : <>Datos vivos al {fechaLarga(datos.corte)}. Mientras el año no se cierre, los enlaces compartidos muestran los números del momento.</>}
          {!datos.comparacion && datos.facturas.n > 0 && <> No se muestra la comparación con {anio - 1}: ese año está incompleto en el sistema.</>}
        </p>
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" onClick={cerrar} disabled={ocupado || !migracion || datos.facturas.n === 0}>{foto ? 'Actualizar la foto' : 'Cerrar el año'}</button>
          <button type="button" className="btn btn-secondary" onClick={() => setAbierto(v => !v)} disabled={!migracion} aria-expanded={abierto}>Compartir</button>
        </div>
      </div>

      {abierto && migracion && (
        <div className="card card-pad" style={{ marginBottom: 14 }}>
          <div className="card-title-sans" style={{ marginBottom: 4 }}>Compartir el Wrapped {anio}</div>
          <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 12 }}>Cada persona recibe su propio enlace: así se ve quién lo abrió y se puede cortar o renovar uno solo. No hace falta que entren al sistema.</p>
          {usuarios.length > 0 && (
            <div style={{ marginBottom: 10 }}>
              <span style={etiqueta}>Usuarios del sistema</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
                {usuarios.map(u => (
                  <label key={u.email} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    <input type="checkbox" checked={elegidos.includes(u.email)} onChange={e => setElegidos(v => e.target.checked ? [...v, u.email] : v.filter(x => x !== u.email))} />{u.nombre}
                  </label>
                ))}
              </div>
            </div>
          )}
          <label style={{ display: 'block', marginBottom: 10 }}>
            <span style={etiqueta}>Otras personas (una por línea: nombre o correo)</span>
            <textarea className="input" rows={3} value={aMano} onChange={e => setAMano(e.target.value)} placeholder={'Mónica\nricardo@empresa.com'} />
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px 24px', alignItems: 'center', marginBottom: 10 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>Vence en
              <input className="input" type="number" min={1} max={365} style={{ width: 76 }} value={dias} onChange={e => setDias(Number(e.target.value))} /> días
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={mostrarClientes} onChange={e => setMostrarClientes(e.target.checked)} />Mostrar nombres de clientes
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={conCorreo} disabled={!correoListo} onChange={e => setConCorreo(e.target.checked)} />Enviar por correo a quien tenga dirección
            </label>
          </div>
          <p style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 10 }}>
            {mostrarClientes ? 'El enlace muestra los nombres de los 10 clientes principales: usalo solo dentro del equipo.' : 'Los clientes salen como «Cliente 1», «Cliente 2»…: sirve para compartir fuera del equipo.'}
            {!correoListo && ' El correo no está configurado en este deploy: copiá cada enlace y mandalo a mano.'}
          </p>
          {conCorreo && correoListo && (
            <label style={{ display: 'block', marginBottom: 10 }}>
              <span style={etiqueta}>Mensaje corto del correo (opcional)</span>
              <textarea className="input" rows={2} maxLength={600} value={mensaje} onChange={e => setMensaje(e.target.value)} placeholder="Miren nuestro Wrapped." />
            </label>
          )}
          <button type="button" className="btn btn-primary" onClick={compartir} disabled={ocupado || destinatarios.length === 0}>
            {destinatarios.length <= 1 ? 'Generar enlace' : `Generar ${destinatarios.length} enlaces`}
          </button>
          {creados.length > 0 && (
            <div style={{ marginTop: 14 }} aria-live="polite">
              <p style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 6 }}>Si lo perdés, lo podés volver a copiar desde «Enlaces del {anio}», más abajo.</p>
              {creados.map(c => (
                <div key={c.url} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 8, alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--line)' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{c.destinatario}</div>
                    <input className="input" readOnly value={c.url} onFocus={e => e.currentTarget.select()} aria-label={`Enlace de ${c.destinatario}`} style={{ fontSize: 12, marginTop: 4 }} />
                    {c.detalleCorreo && <div style={{ fontSize: 12, color: c.correo === 'enviado' ? 'var(--olive)' : 'var(--amber)', marginTop: 4 }}>{c.detalleCorreo}</div>}
                  </div>
                  <button type="button" className="btn btn-secondary" onClick={() => copiar(c.url, `Enlace de ${c.destinatario} copiado.`)}>Copiar enlace</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="card card-pad" style={{ marginBottom: 14 }}>
        <div className="card-title-sans" style={{ marginBottom: 10 }}>Mensaje de cierre</div>
        <label style={{ display: 'block', marginBottom: 10 }}>
          <span style={etiqueta}>Título</span>
          <input className="input" maxLength={200} value={titulo} onChange={e => setTitulo(e.target.value)} disabled={!migracion} />
        </label>
        <label style={{ display: 'block', marginBottom: 10 }}>
          <span style={etiqueta}>Texto</span>
          <textarea className="input" rows={3} maxLength={600} value={texto} onChange={e => setTexto(e.target.value)} disabled={!migracion} />
        </label>
        <button type="button" className="btn btn-secondary" onClick={guardarCierre} disabled={ocupado || !migracion || !cierreCambio || !titulo.trim()}>Guardar mensaje</button>
      </div>

      {migracion && (
        <div className="card card-pad">
          <div className="card-title-sans" style={{ marginBottom: 10 }}>Enlaces del {anio}</div>
          {mostrado && (
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto auto', gap: 8, alignItems: 'end', padding: '10px 12px', marginBottom: 12, background: 'var(--bg-2)', borderRadius: 8 }} aria-live="polite">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{mostrado.nuevo ? 'Enlace nuevo de ' : 'Enlace de '}{mostrado.destinatario}</div>
                <input className="input" readOnly value={mostrado.url} onFocus={ev => ev.currentTarget.select()} aria-label={`Enlace de ${mostrado.destinatario}`} style={{ fontSize: 12, marginTop: 4 }} />
              </div>
              <button type="button" className="btn btn-secondary" onClick={() => copiar(mostrado.url, `Enlace de ${mostrado.destinatario} copiado.`)}>Copiar</button>
              <button type="button" className="btn btn-ghost" onClick={() => setMostrado(null)} aria-label="Ocultar el enlace">Ocultar</button>
            </div>
          )}
          {enlaces.length === 0
            ? <p style={{ fontSize: 13, color: 'var(--ink-3)' }}>Todavía no se compartió este Wrapped. Con «Compartir» se genera un enlace por persona.</p>
            : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ textAlign: 'left', color: 'var(--ink-3)', fontSize: 12 }}>
                      <th style={{ padding: '6px 8px 6px 0' }}>Destinatario</th><th style={{ padding: '6px 8px' }}>Estado</th><th style={{ padding: '6px 8px' }}>Vencimiento</th>
                      <th style={{ padding: '6px 8px', textAlign: 'right' }}>Aperturas</th><th style={{ padding: '6px 8px' }}>Última apertura</th><th style={{ padding: '6px 0 6px 8px' }}><span style={{ position: 'absolute', left: -9999 }}>Acciones</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {enlaces.map(e => {
                      const estado = estadoEnlace(e, ahora);
                      return (
                        <tr key={e.id} style={{ borderTop: '1px solid var(--line)' }}>
                          <td style={{ padding: '8px 8px 8px 0' }}>
                            {(() => { const m = /^(.*?)\s*<([^>]+)>$/.exec(e.destinatario); return <>
                              <div style={{ fontWeight: 600 }}>{(m ? m[1] : e.destinatario) || 'Sin destinatario'}</div>
                              <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{m ? `${m[2]} · ` : ''}{e.mostrarClientes ? 'con nombres de clientes' : 'sin nombres de clientes'}</div>
                            </>; })()}
                          </td>
                          <td style={{ padding: 8 }}><span className={`badge ${estado === 'vigente' ? (porVencer(e, ahora) ? 'badge-warn' : 'badge-olive') : estado === 'vencido' ? 'badge-wine' : 'badge-mute'}`}>{estado === 'vigente' ? 'Vigente' : estado === 'vencido' ? 'Vencido' : 'Revocado'}</span></td>
                          <td style={{ padding: 8 }}>
                            {estado === 'revocado' ? <>revocado el {formatearFechaCompacta(e.revocadoEn)}</> : <>{formatearFechaLarga(e.venceEn)}<div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{textoVence(e.venceEn, ahora)}{e.renovadoEn ? ' · renovado' : ''}</div></>}
                          </td>
                          <td style={{ padding: 8, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{e.aperturas}</td>
                          <td style={{ padding: 8 }}>{e.ultimaApertura ? formatearFechaCompacta(e.ultimaApertura) : 'Sin abrir'}</td>
                          <td style={{ padding: '8px 0 8px 8px' }}>
                            {estado !== 'revocado' && (
                              <div className="wr-acciones">
                                {e.recuperable
                                  ? <button type="button" className="btn btn-secondary" disabled={ocupado} onClick={() => verEnlace(e)}>Copiar enlace</button>
                                  : <button type="button" className="btn btn-secondary" disabled={ocupado} title="Este enlace se generó antes de que el sistema pudiera guardarlo: se reemplaza por uno nuevo y el anterior se revoca." onClick={() => nuevoEnlace(e)}>Nuevo enlace</button>}
                                <select className="input wr-renovar" value="" disabled={ocupado} aria-label={`Renovar el enlace de ${e.destinatario || 'sin destinatario'}`}
                                  onChange={ev => { const d = Number(ev.target.value); if (d) correr(() => renovarEnlaceAction(e.id, d), `Enlace de ${e.destinatario || 'sin destinatario'} renovado por ${d} días. Sigue siendo el mismo enlace.`); }}>
                                  <option value="">Renovar</option>
                                  {DIAS_RENOVAR.map(d => <option key={d} value={d}>{d} días</option>)}
                                </select>
                                <button type="button" className="btn btn-ghost" style={{ color: 'var(--wine)' }} disabled={ocupado}
                                  onClick={() => { if (window.confirm(`¿Revocar el enlace de ${e.destinatario || 'sin destinatario'}? Deja de funcionar de inmediato y no se puede reactivar.`)) correr(() => revocarEnlaceAction(e.id), 'Enlace revocado.'); }}>Revocar</button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
        </div>
      )}

      {viendo && <WrappedPlayer datos={datos} cierre={{ titulo: titulo.trim() || cierre.titulo, texto: texto.trim() || cierre.texto }} onCerrar={() => setViendo(false)} />}
    </div>
  );
}

function Cifra({ rotulo, valor }: { rotulo: string; valor: string }) {
  return <div><div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{rotulo}</div><div style={{ fontSize: 24, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{valor}</div></div>;
}
