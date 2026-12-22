'use client';

/**
 * AUROS MÓVIL (049) — en Admin › Usuarios: con qué arranca la app del teléfono de cada usuario, quién puede enviar
 * mensajes desde Auros y el registro de lo enviado. El servidor revalida todo (guardarAjustesUsuarioAction).
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ROL_LABEL, type Rol } from '@/lib/auth/roles';
import { INICIOS_MOVIL, INICIO_MOVIL_LABEL, type InicioMovil } from '@/lib/movil/secciones';
import type { MensajeRegistro } from '@/lib/auros/mensajes';
import { guardarAjustesUsuarioAction } from '@/app/(app)/admin/usuarios/actions';

interface UsuarioMovil { id: string; nombre: string; email: string; rol: Rol; usaAuros: boolean; inicioMovil: InicioMovil; aurosEnviar: boolean }
interface Props { usuarios: UsuarioMovil[]; disponible: boolean; mensajes: MensajeRegistro[]; limiteDiario: number }

const CORREO_LABEL: Record<string, string> = { enviado: 'Enviado', mock: 'Prueba (sin correo real)', sin_llave: 'Sin correo configurado', error: 'El correo falló', pendiente: 'Pendiente' };
const fecha = (iso: string) => new Date(iso).toLocaleString('es-GT', { timeZone: 'America/Guatemala', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function AurosMovilAdmin({ usuarios, disponible, mensajes, limiteDiario }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);

  const guardar = async (u: UsuarioMovil, cambio: Partial<Pick<UsuarioMovil, 'inicioMovil' | 'aurosEnviar'>>) => {
    setBusy(u.id);
    try {
      const r = await guardarAjustesUsuarioAction(u.id, { inicioMovil: cambio.inicioMovil ?? u.inicioMovil, aurosEnviar: cambio.aurosEnviar ?? u.aurosEnviar });
      if (r.ok) { toast.success(r.mensaje); router.refresh(); } else toast.error(r.error);
    } finally { setBusy(null); }
  };

  return (
    <div className="page" style={{ paddingTop: 0 }}>
      <div className="page-header">
        <div>
          <h2 className="page-title" style={{ fontSize: 22 }}>Auros en el teléfono</h2>
          <div className="page-subtitle">
            Con qué pantalla arranca la app de cada usuario y quién puede pedirle a Auros que le escriba al equipo. Auros solo arma el borrador: el mensaje sale cuando el usuario toca «Enviar». Límite: {limiteDiario} mensajes por usuario por día.
          </div>
        </div>
      </div>

      {!disponible && (
        <div className="card card-pad" style={{ marginBottom: 22, fontSize: 13, color: 'var(--wine)' }}>
          Falta aplicar la migración 049 en esta base. Hasta entonces todos arrancan como siempre y nadie puede enviar mensajes.
        </div>
      )}

      <div className="card" style={{ marginBottom: 22 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Usuario</th>
              <th style={{ width: 120 }}>Rol</th>
              <th style={{ width: 240 }}>La app del teléfono arranca en</th>
              <th style={{ width: 200 }}>Enviar mensajes desde Auros</th>
            </tr>
          </thead>
          <tbody>
            {usuarios.map(u => (
              <tr key={u.id}>
                <td>
                  <div className="cell-strong" style={{ fontSize: 13 }}>{u.nombre || u.email}</div>
                  {u.nombre && <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{u.email}</div>}
                </td>
                <td>{ROL_LABEL[u.rol]}</td>
                <td>
                  <select className="input" style={{ fontSize: 12, padding: '4px 6px' }} value={u.inicioMovil} disabled={!disponible || busy === u.id}
                    aria-label={`Inicio del teléfono de ${u.nombre || u.email}`}
                    onChange={e => guardar(u, { inicioMovil: e.target.value as InicioMovil })}>
                    {INICIOS_MOVIL.map(i => <option key={i} value={i} disabled={i === 'auros' && !u.usaAuros}>{INICIO_MOVIL_LABEL[i]}</option>)}
                  </select>
                </td>
                <td>
                  {u.usaAuros ? (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                      <input type="checkbox" checked={u.aurosEnviar} disabled={!disponible || busy === u.id} onChange={e => guardar(u, { aurosEnviar: e.target.checked })} />
                      {u.aurosEnviar ? 'Puede enviar' : 'No puede'}
                    </label>
                  ) : <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>Su rol no usa Auros</span>}
                </td>
              </tr>
            ))}
            {usuarios.length === 0 && <tr><td colSpan={4} style={{ padding: 24, textAlign: 'center', color: 'var(--ink-4)', fontSize: 13 }}>Sin usuarios activos en esta empresa.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ marginBottom: 22 }}>
        <div className="card-head">
          <div className="card-title">Mensajes enviados desde Auros</div>
          <div className="card-actions" style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{mensajes.length === 0 ? 'Ninguno todavía' : `Últimos ${mensajes.length}`}</div>
        </div>
        {mensajes.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 140 }}>Fecha</th>
                <th style={{ width: 170 }}>De</th>
                <th style={{ width: 200 }}>Para</th>
                <th>Asunto</th>
                <th style={{ width: 150 }}>Correo</th>
                <th className="num" style={{ width: 80 }}>Leído</th>
              </tr>
            </thead>
            <tbody>
              {mensajes.map(m => (
                <tr key={m.id} onClick={() => setAbierto(abierto === m.id ? null : m.id)} style={{ cursor: 'pointer', verticalAlign: 'top' }}>
                  <td className="cell-mute" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>{fecha(m.fecha)}</td>
                  <td>{m.de}</td>
                  <td>{m.para.join(', ')}</td>
                  <td>
                    <div className="cell-strong">{m.asunto}</div>
                    {abierto === m.id && (
                      <div style={{ marginTop: 6, fontSize: 12.5, whiteSpace: 'pre-wrap', color: 'var(--ink-2)' }}>
                        {m.cuerpo}
                        {m.contexto && <div style={{ marginTop: 6, color: 'var(--ink-3)' }}>Contexto: {m.contexto.texto}</div>}
                      </div>
                    )}
                  </td>
                  <td style={{ fontSize: 12, color: m.correo === 'error' || m.correo === 'sin_llave' ? 'var(--wine)' : 'var(--ink-3)' }}>{CORREO_LABEL[m.correo] ?? m.correo}</td>
                  <td className="num cell-mute">{m.leidos} de {m.para.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
