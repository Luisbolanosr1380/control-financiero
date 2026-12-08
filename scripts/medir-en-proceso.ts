/**
 * «EN PROCESO (AL TERMINAR)» — medición de SOLO LECTURA: el KPI de Por facturar tal como lo calcula la app
 * (`vistaEnProceso` + la regla pura `estimacionEnProceso`) y su desglose por statusProceso. No escribe nada.
 *
 * Uso: npx tsx scripts/medir-en-proceso.ts golden|hit
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.argv[2] ?? 'golden').toLowerCase();
const ENV = BASE === 'hit' ? '.env.hit.vercel' : '.env.local';
for (const line of fs.readFileSync(path.join(process.cwd(), ENV), 'utf8').split('\n')) {
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('='); process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}
const q = (n: number) => 'Q' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

(async () => {
  const { supabase } = await import('../src/lib/supabase/client');
  const { getMapeos, arranquePorEmpresa } = await import('../src/lib/db/facturacion-agenda');
  const { vistaEnProceso, hoyGuatemala } = await import('../src/lib/db/en-proceso');
  const { estimacionEnProceso, motivoSinTarifa, pruebaEnProceso, totalEnProceso } = await import('../src/lib/facturacion-agenda/en-proceso');
  const { antesDelArranque } = await import('../src/lib/facturacion-agenda/mapeo');
  const { normEstado } = await import('../src/lib/facturacion-agenda/situacion');
  const sb = supabase()!;
  const hoy = hoyGuatemala();
  const arranque = arranquePorEmpresa(await getMapeos());
  const v = await vistaEnProceso(arranque, hoy);
  const t = v.total;
  console.log(`\n${BASE.toUpperCase()} · En proceso (al terminar) · ${hoy} · solo lectura · montos sin IVA`);
  console.log(`  KPI: ${q(t.valor)} en ${t.pruebas} pruebas  (con precio ${q(t.valorConPrecio)} en ${t.conPrecio} · estimado ${q(t.valorEstimado)} en ${t.estimadas})`);
  console.log(`  + ${t.sinEstimar} sin estimar · ${t.enRiesgo} en riesgo (${q(t.valorEnRiesgo)}, no suma) · ${t.estancadas} estancadas (>90 días, sí suman)`);
  console.log(`  total en proceso: ${totalEnProceso(t)} pruebas · ${v.grupos.length} grupos (${v.grupos.filter(g => g.nit).length} con cliente, ${v.grupos.filter(g => !g.nit).length} sin mapear)`);

  // Desglose por statusProceso (para comparar con la tabla del brief) y por motivo de lo que no tiene precio.
  type F = { situacion: 'pendiente'; estado_tarifa: never; detalle_tarifa: string | null; monto_calculado: number | string | null; monto_ajustado?: number | string | null; detalle_id: string | null; factura_id: string | null; facturacion_expediente: { empresa_id_externo: string | null; estado_tarifa: never; terminado: boolean; cancelado: boolean; eliminado: boolean; fecha_ingreso: string | null; status_proceso: string | null; status_cobro_externo: string | null; estatus_pago_externo: string | null } };
  const filas: F[] = [];
  for (let p = 0; ; p++) {
    const { data, error } = await sb.from('facturacion_componente').select('*, facturacion_expediente!inner(empresa_id_externo, estado_tarifa, terminado, cancelado, eliminado, fecha_ingreso, status_proceso, status_cobro_externo, estatus_pago_externo)').eq('fuente', 'agenda').eq('situacion', 'pendiente').is('factura_id', null).eq('facturacion_expediente.eliminado', false).order('id').range(p * 1000, p * 1000 + 999);
    if (error) { console.error(error.message); process.exit(1); }
    filas.push(...((data ?? []) as unknown as F[])); if ((data ?? []).length < 1000) break;
  }
  const porStatus = new Map<string, { n: number; conPrecio: number; estimadas: number; valorEstimado: number; valor: number; sin: number }>();
  const porMotivo = new Map<string, number>();
  let leidas = 0, cancelados = 0;
  for (const f of filas) {
    leidas++;
    const e = f.facturacion_expediente;
    if (e.cancelado) cancelados++;
    const exp = { terminado: e.terminado, cancelado: e.cancelado, eliminado: e.eliminado, estadoTarifa: e.estado_tarifa, statusCobroExterno: e.status_cobro_externo, estatusPagoExterno: e.estatus_pago_externo, arranqueExcluido: antesDelArranque(e.fecha_ingreso, arranque.get(e.empresa_id_externo ?? '')) };
    if (!pruebaEnProceso({ situacion: f.situacion, facturaId: f.factura_id, detalleId: f.detalle_id, cubiertaPor: null }, exp)) continue;
    const pr = { situacion: f.situacion, estadoTarifa: f.estado_tarifa, detalleTarifa: f.detalle_tarifa ?? '', montoCalculado: f.monto_calculado === null ? null : Number(f.monto_calculado), montoAjustado: f.monto_ajustado === null || f.monto_ajustado === undefined ? null : Number(f.monto_ajustado) };
    const x = estimacionEnProceso(pr, { statusProceso: e.status_proceso, fechaIngreso: e.fecha_ingreso }, hoy)!;
    const k = normEstado(e.status_proceso) || '(vacío)';
    const s = porStatus.get(k) ?? { n: 0, conPrecio: 0, estimadas: 0, valorEstimado: 0, valor: 0, sin: 0 };
    s.n++;
    if (x.sinValor) { s.sin++; const m = motivoSinTarifa(pr); porMotivo.set(m?.etiqueta ?? '(otro)', (porMotivo.get(m?.etiqueta ?? '(otro)') ?? 0) + 1); }
    else if (x.estimado) { s.estimadas++; s.valorEstimado += x.valor; }
    else { s.conPrecio++; s.valor += x.valor; }
    porStatus.set(k, s);
  }
  console.log(`\n  pendientes sin factura leídas: ${leidas} (${cancelados} de expedientes cancelados, fuera)`);
  console.log('\n  statusProceso'.padEnd(34) + 'pruebas  con precio            estimadas             sin valor');
  for (const [k, s] of [...porStatus].sort((a, b) => b[1].n - a[1].n)) console.log('  ' + k.padEnd(32) + String(s.n).padStart(5) + '  ' + `${s.conPrecio} · ${q(s.valor)}`.padEnd(22) + `${s.estimadas} · ${q(s.valorEstimado)}`.padEnd(22) + s.sin);
  console.log('\n  Lo que no tiene valor, por motivo:');
  for (const [k, n] of [...porMotivo].sort((a, b) => b[1] - a[1])) console.log(`    ${String(n).padStart(4)}  ${k}`);
})().catch(e => { console.error(e); process.exit(1); });
