/**
 * FACTURACIÓN ANTICIPADA (048) · lo que hay que vigilar después — PURO (sin IO).
 *
 * Una prueba facturada por anticipado ya tiene factura: no vuelve a la cola cuando termina. Si en cambio queda en
 * `no_cobra` (desiste, no se presentó, cancelado), se le cobró al cliente algo que no se hizo: aparece en el aviso
 * «Anticipadas sin resultado» con su factura, para decidir si hace falta una nota de crédito. Es solo un aviso:
 * ningún documento se crea solo.
 */
import { round2 } from '@/lib/tarifario/canon';
import { montoEfectivo, type PruebaLocal } from './tipos';

/** La prueba se facturó por anticipado y después quedó sin cobro en la Agenda. */
export const anticipadaSinResultado = (p: Pick<PruebaLocal, 'anticipadaEn' | 'facturaId' | 'situacion'>): boolean => !!p.anticipadaEn && !!p.facturaId && p.situacion === 'no_cobra';

export interface AnticipadaSinResultado {
  componenteId: string; idExterno: string; persona: string; servicio: string; /** estado que trae la Agenda (DESISTE, NO SE PRESENTO, CANCELADO…) */ estadoPrueba: string; motivo: string;
  noFactura: string; /** sin IVA: lo que se facturó por esa prueba */ monto: number;
  nit: string | null; cliente: string; anticipadaEn: string | null; anticipadaMotivo: string;
}

export interface ResumenAnticipadasSinResultado { n: number; /** Q sin IVA */ monto: number; facturas: string[]; filas: AnticipadaSinResultado[] }

export function resumirAnticipadasSinResultado(filas: readonly AnticipadaSinResultado[]): ResumenAnticipadasSinResultado {
  const ordenadas = [...filas].sort((a, b) => a.cliente.localeCompare(b.cliente, 'es') || a.noFactura.localeCompare(b.noFactura) || a.persona.localeCompare(b.persona, 'es'));
  return { n: ordenadas.length, monto: round2(ordenadas.reduce((s, f) => s + f.monto, 0)), facturas: [...new Set(ordenadas.map(f => f.noFactura).filter(Boolean))], filas: ordenadas };
}

/** «Anticipadas sin resultado: 2 · Q848.22» (Q sin IVA). */
export const textoAvisoAnticipadas = (r: Pick<ResumenAnticipadasSinResultado, 'n' | 'monto'>, q: (n: number) => string): string => `Anticipadas sin resultado: ${r.n} · ${q(r.monto)}`;

/** Monto facturado de una prueba anticipada (el efectivo: precio especial o tarifa). */
export const montoAnticipado = (p: Parameters<typeof montoEfectivo>[0]): number => round2(montoEfectivo(p) ?? 0);
