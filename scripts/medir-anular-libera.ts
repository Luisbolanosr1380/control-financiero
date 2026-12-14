/**
 * ANULAR O REFACTURAR LIBERA EL DETALLE (044) — medición de SOLO LECTURA.
 *
 * 1. Una factura (por defecto la 2391229703 del brief): sus líneas y estado, las pruebas y expedientes de la Agenda que
 *    siguen ligados a ella, su detalle (y si ya se le envió al cliente) y los consumos de paquete de esas pruebas.
 *    Es exactamente lo que liberaría `facturacion_agenda_liberar_factura`.
 * 2. Todas las facturas ANULADO / REFACTURADO que todavía tienen pruebas ligadas (conteo y lista).
 *
 * NO escribe nada: solo `select`. La liberación real se hace desde la pantalla de la factura («Liberar procesos») o con
 * la RPC, después del merge y de aplicar la 044.
 *
 * Uso: npx tsx scripts/medir-anular-libera.ts golden [no_factura]
 *      npx tsx scripts/medir-anular-libera.ts hit [no_factura]
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.argv[2] ?? 'golden').toLowerCase();
if (BASE !== 'golden' && BASE !== 'hit') { console.error('Uso: medir-anular-libera.ts golden|hit [no_factura]'); process.exit(2); }
const ENV = BASE === 'hit' ? '.env.hit.vercel' : '.env.local';
for (const line of fs.readFileSync(path.join(process.cwd(), ENV), 'utf8').split('\n')) {
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('='); process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}
const NF = (process.argv[3] ?? '2391229703').trim();
const q = (n: number) => 'Q' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
type Fila = Record<string, unknown>;
const txt = (v: unknown) => String(v ?? '');

(async () => {
  const { supabase } = await import('../src/lib/supabase/client');
  const { esLineaInactiva, estadoFacturaCanon } = await import('../src/lib/facturacion-agenda/estado-factura');
  const sb = supabase()!;
  const todas = async (tabla: string, select: string, filtro: (x: any) => any = x => x, orden = 'id'): Promise<Fila[]> => {   // eslint-disable-line @typescript-eslint/no-explicit-any
    const out: Fila[] = [];
    for (let p = 0; ; p++) {
      const { data, error } = await filtro(sb.from(tabla).select(select)).order(orden).range(p * 1000, p * 1000 + 999);
      if (error) throw new Error(`${tabla}: ${error.message}`);
      out.push(...((data ?? []) as Fila[])); if ((data ?? []).length < 1000) break;
    }
    return out;
  };

  console.log(`\n${BASE.toUpperCase()} · solo lectura · ${new Date().toISOString().slice(0, 16)}Z`);

  /* ── 1. la factura ── */
  console.log(`\n1. Factura ${NF}`);
  const lineas = await todas('facturas_clientes', 'id, airtable_id, no_factura, estado, total, subtotal, cliente_id, fecha_emision, observaciones', x => x.eq('no_factura', NF));
  if (!lineas.length) console.log('   (no existe en esta base)');
  else {
    const { data: cli } = await sb.from('clientes').select('nombre_empresa, nit').eq('id', txt(lineas[0].cliente_id)).maybeSingle();
    console.log(`   cliente: ${txt((cli as Fila | null)?.nombre_empresa).trim() || '—'} · NIT ${txt((cli as Fila | null)?.nit)} · emitida ${txt(lineas[0].fecha_emision).slice(0, 10)}`);
    console.log(`   líneas: ${lineas.length} · estados: ${[...new Set(lineas.map(l => estadoFacturaCanon(l.estado)))].join(', ')} · total ${q(lineas.reduce((s, l) => s + Number(l.total ?? 0), 0))}`);
    const nota = txt(lineas[0].observaciones).split('\n').filter(x => /^\[(Anulado|Refacturado)/.test(x)).pop();
    if (nota) console.log(`   nota: ${nota}`);
  }
  const comps = await todas('facturacion_componente', 'id, id_externo, expediente_id, servicio, situacion, monto_calculado, monto_ajustado, detalle_id, factura_id, no_factura, facturado_en, facturado_por', x => x.eq('no_factura', NF));
  const expIds = [...new Set(comps.map(c => txt(c.expediente_id)))];
  const exps = expIds.length ? await todas('facturacion_expediente', 'id, id_externo, persona, empresa_nombre_externo, nit_resuelto, status_cobro_externo, estatus_pago_externo, numero_factura_externo, factura_id, no_factura, writeback_estado, cobro_writeback_estado, detalle_id, eliminado', x => x.in('id', expIds)) : [];
  const porExp = new Map(exps.map(e => [txt(e.id), e]));
  console.log(`   pruebas ligadas: ${comps.length} de ${expIds.length} expediente(s) · ${q(comps.reduce((s, c) => s + Number(c.monto_ajustado ?? c.monto_calculado ?? 0), 0))} sin IVA`);
  for (const e of exps.sort((a, b) => txt(a.persona).localeCompare(txt(b.persona), 'es'))) {
    const mios = comps.filter(c => c.expediente_id === e.id);
    console.log(`     · ${txt(e.id_externo)} · ${txt(e.persona) || '—'} · Agenda: ${txt(e.status_cobro_externo) || 'sin status'}${e.estatus_pago_externo ? ' / ' + txt(e.estatus_pago_externo) : ''} «${txt(e.numero_factura_externo)}» · write-back ${txt(e.writeback_estado) || '—'}${e.eliminado ? ' · ELIMINADO' : ''}`);
    for (const c of mios) console.log(`         ${txt(c.servicio)} · ${q(Number(c.monto_ajustado ?? c.monto_calculado ?? 0))}${c.monto_ajustado !== null && c.monto_ajustado !== undefined ? ' (precio especial)' : ''} · ${txt(c.id)}`);
  }
  const detIds = [...new Set(comps.map(c => txt(c.detalle_id)).filter(Boolean))];
  const { data: detNf } = await sb.from('detalle_facturacion').select('id').eq('no_factura', NF);
  for (const d of (detNf ?? []) as Fila[]) if (!detIds.includes(txt(d.id))) detIds.push(txt(d.id));
  if (detIds.length) {
    const dets = await todas('detalle_facturacion', 'id, correlativo, estado, total, pruebas, aprobado_por, aprobada_en, aprobado_canal, no_factura', x => x.in('id', detIds));
    for (const d of dets) {
      const { count: envios } = await sb.from('detalle_facturacion_envio').select('id', { count: 'exact', head: true }).eq('detalle_id', txt(d.id)).eq('tipo', 'envio');
      const { count: links } = await sb.from('detalle_facturacion_link').select('id', { count: 'exact', head: true }).eq('detalle_id', txt(d.id));
      const otras = await todas('facturacion_componente', 'id, no_factura', x => x.eq('detalle_id', txt(d.id)));
      const fuera = otras.filter(c => txt(c.no_factura) !== NF).length;
      console.log(`   detalle: ${txt(d.correlativo)} · ${txt(d.estado)} · ${q(Number(d.total ?? 0))} · ${d.pruebas} prueba(s) · aprobado por ${txt(d.aprobado_por) || '—'} (${txt(d.aprobado_canal) || '—'}) · enviado al cliente: ${(envios ?? 0) + (links ?? 0) > 0 ? `sí (${envios ?? 0} envío(s), ${links ?? 0} link(s))` : 'no'}${fuera ? ` · OJO: ${fuera} prueba(s) del detalle NO son de esta factura` : ''}`);
    }
  } else console.log('   detalle: ninguno');
  if (comps.length) {
    const { data: cons, error } = await sb.from('paquete_consumo').select('id, componente_id').in('componente_id', comps.map(c => txt(c.id))).is('revertido_en', null);
    console.log(`   consumos de paquete vigentes en esas pruebas: ${error ? 'sin paquetes en esta base' : (cons ?? []).length}`);
  }
  const hist = await todas('factura_detalle_expediente', 'id, id_externo, monto', x => x.eq('no_factura', NF));
  console.log(`   renglones en factura_detalle_expediente: ${hist.length} · ${q(hist.reduce((s, h) => s + Number(h.monto ?? 0), 0))}`);
  void porExp;

  /* ── 2. todas las anuladas / refacturadas con pruebas ligadas ── */
  console.log('\n2. Facturas ANULADO / REFACTURADO con pruebas todavía ligadas');
  const ligadas = await todas('facturacion_componente', 'id, id_externo, expediente_id, no_factura', x => x.not('no_factura', 'is', null));
  const numeros = [...new Set(ligadas.map(c => txt(c.no_factura).trim()).filter(Boolean))];
  const estados = new Map<string, string[]>();
  for (let i = 0; i < numeros.length; i += 200) {
    const fs2 = await todas('facturas_clientes', 'id, no_factura, estado', x => x.in('no_factura', numeros.slice(i, i + 200)));
    for (const f of fs2) { const k = txt(f.no_factura).trim(); (estados.get(k) ?? estados.set(k, []).get(k)!).push(txt(f.estado)); }
  }
  const atrapadas = numeros.filter(n => { const es = estados.get(n); return !!es?.length && es.every(esLineaInactiva); });
  const sinFactura = numeros.filter(n => !estados.get(n)?.length);
  console.log(`   facturas de la Agenda con pruebas ligadas: ${numeros.length} · anuladas / refacturadas: ${atrapadas.length} · número que ya no existe en facturas_clientes: ${sinFactura.length}`);
  for (const n of atrapadas.sort()) {
    const cs = ligadas.filter(c => txt(c.no_factura).trim() === n);
    console.log(`     · ${n} · ${[...new Set((estados.get(n) ?? []).map(estadoFacturaCanon))].join(', ')} · ${cs.length} prueba(s) de ${new Set(cs.map(c => c.expediente_id)).size} expediente(s)${n === NF ? '  ← la del brief' : ''}`);
  }
  for (const n of sinFactura.sort()) console.log(`     · ${n} · sin fila en facturas_clientes · ${ligadas.filter(c => txt(c.no_factura).trim() === n).length} prueba(s)`);
  console.log(`   total atrapado: ${atrapadas.reduce((s, n) => s + ligadas.filter(c => txt(c.no_factura).trim() === n).length, 0)} prueba(s) en ${atrapadas.length} factura(s). No se liberó nada.\n`);
})().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
