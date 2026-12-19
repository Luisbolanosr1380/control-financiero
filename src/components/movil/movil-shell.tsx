'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell, Camera, LayoutGrid, Menu, Monitor, Sparkles } from 'lucide-react';
import { PermisosProvider } from '@/components/auth/permisos';
import type { Role } from '@/lib/auth/allowlist';
import type { SeccionMovil } from '@/lib/movil/secciones';
import { BannerInstalar } from './banner-instalar';
import s from './movil.module.css';

interface Props {
  children: React.ReactNode;
  rol: Role;
  secciones: SeccionMovil[];
  empresa: string;
  nombreApp: string;
  iniciales: string;
  iconoUrl: string | null;
  colorMarca: string;
  /** Quien eligió arrancar en Auros ve el chat a pantalla completa: sin barra de secciones, con un solo ícono de menú. */
  chatCompleto?: boolean;
  mensajesSinLeer?: number;
}

const ROL_LABEL: Record<Role, string> = { admin: 'Admin', contador: 'Contador', auxiliar: 'Auxiliar', lectura: 'Solo lectura', cobranza: 'Cobranza' };
const SECCION: Record<SeccionMovil, { href: string; label: string; Icono: typeof Sparkles }> = {
  auros: { href: '/m/auros', label: 'Auros', Icono: Sparkles },
  captura: { href: '/m/captura', label: 'Capturar', Icono: Camera },
  resumen: { href: '/m/resumen', label: 'Resumen', Icono: LayoutGrid },
};

export function MovilShell({ children, rol, secciones, empresa, nombreApp, iniciales, iconoUrl, colorMarca, chatCompleto = false, mensajesSinLeer = 0 }: Props) {
  const pathname = usePathname() ?? '';
  const [menu, setMenu] = useState(false);
  // Pantalla completa solo dentro del chat: en el resto de la app vuelve la barra de secciones para moverse.
  const sinBarra = chatCompleto && pathname.startsWith('/m/auros');
  return (
    <PermisosProvider rol={rol}>
      <div className={s.app}>
        <header className={s.head}>
          <div className={s.marca} style={{ background: colorMarca }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {iconoUrl ? <img src={iconoUrl} alt="" /> : iniciales}
          </div>
          <div className={s.headTxt}>
            <div className={s.headTitulo}>{sinBarra ? 'Auros' : nombreApp}</div>
            <div className={s.headSub}>{empresa} · {ROL_LABEL[rol]}</div>
          </div>
          {!sinBarra && (
            <Link href="/m/mensajes" className={s.headBtn} aria-label={mensajesSinLeer > 0 ? `Mensajes: ${mensajesSinLeer} sin leer` : 'Mensajes'}>
              <Bell size={20} />
              {mensajesSinLeer > 0 && <span className={s.globo}>{mensajesSinLeer > 9 ? '9+' : mensajesSinLeer}</span>}
            </Link>
          )}
          {sinBarra && (
            <>
              <button type="button" className={s.headBtn} aria-label="Abrir el resto del sistema" aria-expanded={menu} onClick={() => setMenu(v => !v)}>
                <Menu size={22} />
                {mensajesSinLeer > 0 && <span className={s.globo}>{mensajesSinLeer > 9 ? '9+' : mensajesSinLeer}</span>}
              </button>
              {menu && (
                <>
                  <button type="button" className={s.fondoMenu} aria-label="Cerrar el menú" onClick={() => setMenu(false)} />
                  <nav className={s.menu} aria-label="Resto del sistema">
                    {secciones.filter(k => k !== 'auros').map(k => {
                      const { href, label, Icono } = SECCION[k];
                      return <Link key={k} href={href} onClick={() => setMenu(false)}><Icono size={18} /> {label}</Link>;
                    })}
                    <Link href="/m/mensajes" onClick={() => setMenu(false)}><Bell size={18} /> Mensajes{mensajesSinLeer > 0 ? ` (${mensajesSinLeer})` : ''}</Link>
                    <Link href="/dashboard" onClick={() => setMenu(false)}><Monitor size={18} /> Versión de escritorio</Link>
                  </nav>
                </>
              )}
            </>
          )}
        </header>
        {!sinBarra && <BannerInstalar />}
        <main className={s.contenido}>{children}</main>
        {!sinBarra && (
          <nav className={s.nav} aria-label="Secciones">
            {secciones.map(k => {
              const { href, label, Icono } = SECCION[k];
              const activo = pathname.startsWith(href);
              return (
                <Link key={k} href={href} className={`${s.navItem} ${activo ? s.navItemActivo : ''}`} aria-current={activo ? 'page' : undefined}>
                  <Icono size={20} strokeWidth={activo ? 2.2 : 1.7} />
                  {label}
                </Link>
              );
            })}
          </nav>
        )}
      </div>
    </PermisosProvider>
  );
}
