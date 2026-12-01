/**
 * META Y ESCENARIOS (038) — medición de SOLO LECTURA: la misma carga y el mismo cálculo que la pantalla /meta, en texto.
 * Sirve para pegar contra la pantalla (y contra las referencias del brief) sin abrir el navegador. No escribe nada y no
 * necesita la migración 038 (la meta va por argumento).
 *
 * Uso: npx tsx scripts/medir-meta.ts golden [mes = el mes siguiente a hoy] [meta sin IVA = 350000] [hoy = hoy en Guatemala]
 *      npx tsx scripts/medir-meta.ts golden 2026-12 350000 2026-11-30
 */
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';

const BASE = (process.argv[2] ?? 'golden').toLowerCase();
const ENV = BASE === 'hit' ? '.env.hit.vercel' : '.env.local';
for (const line of fs.readFileSync(path.join(process.cwd(), ENV), 'utf8').split('\n')) {
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('='); process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}
// `server-only` no existe fuera de Next: en un script es un módulo vacío.
const resolver = (Module as unknown as { _resolveFilename: (...a: unknown[]) => string })._resolveFilename;
(Module as unknown as { _resolveFilename: (...a: unknown[]) => string })._resolveFilename = function (req: unknown, ...rest: unknown[]) { return req === 'server-only' ? path.join(process.cwd(), 'scripts/medir-meta.ts') : resolver.call(this, req, ...rest); };

const q = (n: number | null | undefined) => (n === null || n === undefined ? 'sin datos' : 'Q' + Math.round(n).toLocaleString('en-US'));
const d1 = (n: number | null | undefined) => (n === null || n === undefined ? 'sin datos' : n.toFixed(1));

(async () => {
  const { cargarCrudoMeta } = await import('../src/lib/db/meta');
  const { prepararDatos, LINEAS, ETIQUETA_LINEA } = await import('../src/lib/meta/datos');
  const { calcularBase, calcularRitmo, escenariosArmados, etiquetaFraccion, supuestosPorDefecto } = await import('../src/lib/meta/escenarios');
  const { etiquetaMes, etiquetaDia, sumarMeses, mesDe } = await import('../src/lib/meta/calendario');
  const { obtenerFechaHoyGuatemala } = await import('../src/lib/utils/fechas');
  const hoy = process.argv[5] ?? obtenerFechaHoyGuatemala();
  const mes = process.argv[3] ?? sumarMeses(mesDe(hoy), 1);
  const meta = Number(process.argv[4] ?? 350000);
  const t0 = Date.now();
  const crudo = await cargarCrudoMeta(hoy);
  if (!crudo) { console.error('Sin conexión a la base.'); process.exit(1); }
  const ms = Date.now() - t0;
  const d = prepararDatos(crudo, mes), s = supuestosPorDefecto(), b = calcularBase(d, meta, s);
  console.log(`\n${BASE.toUpperCase()} · meta de ${etiquetaMes(mes)} = ${q(meta)} sin IVA · hoy ${hoy} · solo lectura (${crudo.pruebas.length} pruebas, ${crudo.facturas.length} líneas de factura, ${ms} ms)`);
  console.log(`  días hábiles: ${d.diasMes} en el mes, ${d.diasRestantes} por delante · ritmo diario necesario ${q(b.ritmoNecesario)}`);
  console.log('\nBASE');
  console.log(`  A ya facturado            ${q(b.facturado)} (${d.facturado.facturas} facturas)`);
  console.log(`  B listo para facturar     ${q(b.listo)} = cola ${q(d.cola.total)} (${d.cola.pruebas} pruebas, ${d.cola.clientes.length} clientes) + detalles vivos ${q(d.detallesVivos.total)} (${d.detallesVivos.lista.length})`);
  console.log(`  C producción esperada     ${q(b.produccion)} · fracción facturada en el mismo mes ${d.fraccion.valor === null ? 'sin datos' : (d.fraccion.valor * 100).toFixed(1) + ' %'} [${etiquetaFraccion(d)?.texto ?? 'sin medida'}] (${d.fraccion.meses.map(m => `${etiquetaMes(m.mes)}: ${q(m.facturadoMismoMes)} de ${q(m.producido)}`).join('; ') || 'sin meses medibles'})`);
  for (const l of b.porLinea) console.log(`      ${ETIQUETA_LINEA[l.linea].padEnd(16)} ${d1(l.terminadasDia)} terminadas/día · precio ${q(l.precio)} · ${q(l.qDia)}/día → ${q(l.esperado)} · datos desde ${l.desde ? etiquetaDia(l.desde, hoy) : 'sin datos'}`);
  console.log(`  D recurrentes fuera Agenda ${q(b.recurrentes.valor)} · ${d.recurrentes.centros.map(c => `${c.nombre} ${q(c.promedio)}${c.cubiertoPorAgenda ? ` (solo desde ${d.recurrentes.agendaDesde ? etiquetaMes(d.recurrentes.agendaDesde) : '—'})` : ''}`).join(' · ')}`);
  console.log(`  PROYECCIÓN ${q(b.proyeccion)} · BRECHA ${q(b.brecha)} · piso (A+C+D) ${q(b.piso)} · falta sin lo listo ${q(b.faltante)}`);
  console.log(`  mismo mes del año anterior (${etiquetaMes(d.mismoMesAnioAnterior.mes)}): ${q(d.mismoMesAnioAnterior.q)} · promedio 12 meses ${q(d.prom12)} · promedio 3 meses ${q(d.prom3)}`);
  console.log(`  historia: ${d.historia.map(h => `${etiquetaMes(h.mes)} ${q(h.q)}`).join(' | ')}`);
  console.log('\nRITMO DIARIO (por día hábil)');
  console.log('  mes       hábiles  entradas  socio  polígrafo  otros  producción  precio polígrafo / socio');
  for (const m of d.mesesRitmo) console.log(`  ${etiquetaMes(m.mes).padEnd(9)} ${String(m.habiles).padEnd(8)} ${d1(m.entradasDia).padEnd(9)} ${d1(m.terminadasDia.socio).padEnd(6)} ${(d1(m.terminadasDia.poligrafo) + (m.desde.poligrafo ? ` (desde ${etiquetaDia(m.desde.poligrafo)})` : '')).padEnd(10)} ${d1(m.terminadasDia.otros).padEnd(6)} ${q(m.produccionQ).padEnd(11)} ${q(m.precio.poligrafo)} / ${q(m.precio.socio)}`);
  for (const modo of ['mes', 'sostenible'] as const) { const r = calcularRitmo(d, b, modo); console.log(`  [${modo}] ${r.veredicto}${r.causaTexto ? '\n         ' + r.causaTexto : ''}`); if (modo === 'mes') for (const a of r.alertas) console.log(`         ⚠ ${a.texto}`); }
  console.log(`  rezago (mediana de ingreso a resultado): ${LINEAS.map(l => `${ETIQUETA_LINEA[l]} ${d.lineas[l].rezago === null ? 'sin datos' : d.lineas[l].rezago + ' días'}`).join(' · ')}`);
  console.log(`  quién trae menos: ${d.menos.slice(0, 6).map(c => `${c.cliente} ${c.ultimas4} vs ${d1(c.promedioPrevio)} (${q(c.qPerdida)})`).join(' · ')}`);
  console.log('\nPALANCAS');
  console.log(`  sin tarifa: ${d.sinTarifa.pruebas} pruebas → ${q(d.sinTarifa.monto)} (${d.sinTarifa.sinReferencia} sin referencia)`);
  console.log(`  clientes en caída: ${d.enCaida.clientes.length}, potencial ${q(d.enCaida.potencial)} · ${d.enCaida.clientes.slice(0, 6).map(c => `${c.cliente} (${q(c.prom12)} → ${q(c.prom3)})`).join(' · ')}`);
  console.log(`  subir precio: ${d.tarifas.candidatas.length} tarifas con volumen (${d.tarifas.estancadas} estancadas, ${d.tarifas.bajoMediana} debajo de la mediana), ${q(d.tarifas.baseMes)} al mes`);
  console.log(`  capacidad (máximo mensual): ${LINEAS.map(l => `${ETIQUETA_LINEA[l]} ${d.lineas[l].capacidadMes ?? 'sin datos'}${d.lineas[l].capacidadMesDe ? ` (${etiquetaMes(d.lineas[l].capacidadMesDe!)})` : ''}`).join(' · ')}`);
  console.log(`  cliente nuevo (${d.clienteNuevo.activos} clientes con factura en 3+ de los últimos 12 meses): chico ${q(d.clienteNuevo.chico)} · mediano ${q(d.clienteNuevo.mediano)} · grande ${q(d.clienteNuevo.grande)} al mes`);
  console.log('\nESCENARIOS');
  for (const e of escenariosArmados(d, b, s)) {
    console.log(`  ${e.nombre}: timing ${q(e.timing)} + recurrente ${q(e.recurrente)} = ${q(e.total)} (ponderado ${q(e.ponderado)}) → proyectado ${q(e.proyectado)} · ${e.restante <= 0 ? `meta cubierta (sobran ${q(-e.restante)})` : `faltan ${q(e.restante)}`}`);
    console.log(`     ${e.resumen}`);
  }
  console.log('\n  No se escribió nada.\n');
  process.exit(0);
})();
