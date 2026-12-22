'use client';

import { I } from '@/components/common/icons';
import { UserButton } from '@clerk/nextjs';
import Link from 'next/link';
import { Bell } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { PeriodPicker } from './period-picker';

interface TopbarProps {
  aiOpen: boolean;
  setAiOpen: (open: boolean) => void;
  onSearch: () => void;
  /** Mensajes de Auros sin leer (049). La campana solo aparece si hay alguno o si ya se está en /mensajes. */
  mensajesSinLeer?: number;
}

const ROUTE_CRUMBS: Record<string, string[]> = {
  '/dashboard':   ['Dashboard'],
  '/facturacion': ['Operación', 'Facturación'],
  '/cobros':      ['Operación', 'Cobros'],
  '/clientes':    ['Operación', 'Clientes'],
  '/tarifario':   ['Operación', 'Tarifario'],
  '/por-facturar': ['Operación', 'Por facturar'],
  '/gastos':      ['Gastos'],
  '/conciliacion': ['Gastos', 'Conciliación bancaria'],
  '/factoraje':   ['Gastos', 'Factoraje'],
  '/tesoreria':   ['Gastos', 'Flujo de caja proyectado'],
  '/presupuesto': ['Contabilidad', 'Presupuesto'],
  '/planilla':    ['Gastos', 'Planilla'],
  '/deudas':      ['Gastos', 'Deudas'],
  '/asientos':    ['Contabilidad', 'Asientos'],
  '/estados':     ['Contabilidad', 'Estados'],
  '/ai':          ['Inteligencia'],
  '/mensajes':    ['Mensajes'],
};

function getCrumbs(pathname: string | null): string[] {
  if (!pathname) return ['Inicio'];
  // facturacion/[id]
  if (pathname.startsWith('/facturacion/')) return ['Operación', 'Facturación', 'Detalle'];
  if (pathname.startsWith('/clientes/'))    return ['Operación', 'Clientes', 'Cliente'];
  if (pathname.startsWith('/tarifario/'))   return ['Operación', 'Tarifario', 'Empresa'];
  if (pathname.startsWith('/por-facturar/detalle/')) return ['Operación', 'Por facturar', 'Detalle de facturación'];
  if (pathname.startsWith('/por-facturar/produccion')) return ['Operación', 'Por facturar', 'Producción por mes'];
  if (pathname.startsWith('/por-facturar/')) return ['Operación', 'Por facturar', 'Cliente'];
  return ROUTE_CRUMBS[pathname] ?? [pathname.slice(1)];
}

export function Topbar({ aiOpen, setAiOpen, onSearch, mensajesSinLeer = 0 }: TopbarProps) {
  const pathname = usePathname();
  const crumbs = getCrumbs(pathname);

  return (
    <header className="topbar">
      <div className="breadcrumb">
        {crumbs.map((c, i) => (
          <span key={i}>
            {i > 0 && <span className="sep">/</span>}
            <span className={i === crumbs.length - 1 ? 'crumb-current' : ''}>{c}</span>
          </span>
        ))}
      </div>

      <PeriodPicker />

      <button className="global-search" onClick={onSearch}>
        <I.Search size={14} />
        <span>Buscar facturas, clientes, asientos…</span>
        <span className="kbd">⌘K</span>
      </button>

      <div className="topbar-right">
        <button className="btn btn-secondary">
          <I.Plus size={13} /> Nuevo <span className="kbd">⌘N</span>
        </button>
        <button
          className={'btn ' + (aiOpen ? 'btn-secondary' : 'btn-primary')}
          onClick={() => setAiOpen(!aiOpen)}
        >
          <I.Sparkles size={13} /> Auros
        </button>
        {(mensajesSinLeer > 0 || pathname === '/mensajes') && (
          <Link href="/mensajes" className="btn btn-secondary" aria-label={`Mensajes: ${mensajesSinLeer} sin leer`} title="Mensajes que te escribieron desde Auros">
            <Bell size={13} /> {mensajesSinLeer > 0 ? mensajesSinLeer : 'Mensajes'}
          </Link>
        )}
        <div style={{ display: 'flex', alignItems: 'center', marginLeft: 4 }}>
          <UserButton />
        </div>
      </div>
    </header>
  );
}
