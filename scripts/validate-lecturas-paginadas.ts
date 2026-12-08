/**
 * LECTURAS PAGINADAS — ninguna ordena por una columna `id` que la tabla no tiene.
 *
 * `fetchAll` (y los otros paginadores) ordenan por `id` para que las páginas sean estables. En una tabla SIN columna `id`
 * (llave compuesta o natural) PostgREST rechaza la consulta entera. Pasó dos veces: los puentes de etiquetas (008) y, el
 * 8-dic-2026, facturacion_pagador / pagador_alias (040): la asignación de quién paga se guardaba pero no se aplicaba.
 *
 *  A. Estático (siempre): saca de las migraciones qué tablas no tienen `id` y revisa TODAS las lecturas paginadas del
 *     código (fetchAll, `todas` de meta.ts, `.order('id')` a mano). Sobre una tabla sin `id`, fetchAll exige `llave`.
 *     Una llamada con la tabla en una variable tiene que estar en la lista de conocidas.
 *  B. `hit` / `golden` (SOLO LECTURA): lo mismo contra el esquema REAL de la base (por si una tabla se creó o cambió
 *     fuera de las migraciones) y una lectura de verdad de cada tabla sin `id` que la app lee paginada.
 *
 * Uso: npx tsx scripts/validate-lecturas-paginadas.ts [local | hit | golden]
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.argv[2] ?? 'local').toLowerCase();
if (!['local', 'hit', 'golden'].includes(BASE)) { console.error('Uso: validate-lecturas-paginadas.ts local | hit | golden'); process.exit(2); }
if (BASE !== 'local') for (const line of fs.readFileSync(path.join(process.cwd(), BASE === 'hit' ? '.env.hit.vercel' : '.env.local'), 'utf8').split('\n')) {
  const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const [k, ...r] = t.split('='); process.env[k.trim()] = r.join('=').trim().replace(/^"|"$/g, '');
}
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log(`  🟢 ${m}`); } else { fail++; console.log(`  🔴 ${m}`); } };

/** Tablas de las migraciones y si tienen columna `id`. */
function tablasDeMigraciones(): Map<string, boolean> {
  const t = new Map<string, boolean>();
  for (const dir of ['supabase/migrations', 'supabase']) {
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.sql')).sort()) {
      const s = fs.readFileSync(path.join(dir, f), 'utf8').replace(/--.*$/gm, '');
      const re = /create table (?:if not exists )?(?:public\.)?([a-z_0-9]+)\s*\(/gi;
      for (let m = re.exec(s); m; m = re.exec(s)) {
        let i = re.lastIndex, prof = 1;
        while (prof && i < s.length) { if (s[i] === '(') prof++; else if (s[i] === ')') prof--; i++; }
        const cols: string[] = []; let cur = '', p = 0;
        for (const ch of s.slice(re.lastIndex, i - 1)) { if (ch === '(') p++; if (ch === ')') p--; if (ch === ',' && p === 0) { cols.push(cur.trim()); cur = ''; } else cur += ch; }
        cols.push(cur.trim());
        t.set(m[1].toLowerCase(), cols.some(c => /^id\s/i.test(c)));
      }
      const ra = /alter table (?:if exists )?(?:public\.)?([a-z_0-9]+)\s+add column (?:if not exists )?id\s/gi;
      for (let m = ra.exec(s); m; m = ra.exec(s)) if (t.has(m[1].toLowerCase())) t.set(m[1].toLowerCase(), true);
    }
  }
  return t;
}

interface Lectura { archivo: string; linea: number; tipo: 'fetchAll' | 'todas' | 'order-id'; tabla: string | null; conLlave: boolean; texto: string }
/** Todas las lecturas paginadas de src/ y scripts/ (la llamada completa, aunque ocupe varias líneas). */
function lecturas(): Lectura[] {
  const out: Lectura[] = [];
  const andar = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.name === 'node_modules' || e.name.startsWith('.') ? [] : e.isDirectory() ? andar(path.join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(d, e.name)] : []);
  for (const archivo of [...andar('src'), ...andar('scripts')]) {
    if (archivo.endsWith('validate-lecturas-paginadas.ts')) continue;
    const s = fs.readFileSync(archivo, 'utf8');
    const linea = (i: number) => s.slice(0, i).split('\n').length;
    const llamada = (desde: number) => { let i = desde + 1, p = 1; while (p && i < s.length) { if (s[i] === '(') p++; else if (s[i] === ')') p--; i++; } return s.slice(desde, i); };
    const re = /\b(fetchAll|todas|todasSiExiste)\b(?=\s*[<(])/g;
    for (let m = re.exec(s); m; m = re.exec(s)) {
      // Salta el tipo genérico (`fetchAll<{ id: string; … }>(`), que puede traer `;`, `=>` y paréntesis.
      let j = m.index + m[1].length;
      if (s[j] === '<') { let p = 1; j++; while (p && j < s.length) { if (s[j] === '<') p++; else if (s[j] === '>' && s[j - 1] !== '=') p--; j++; } }
      if (s[j] !== '(') continue;
      const antes = s.slice(Math.max(0, m.index - 30), m.index);
      if (/function\s+$/.test(antes) || /\*[^\n]*$/.test(s.slice(s.lastIndexOf('\n', m.index), m.index)) || /\/\/[^\n]*$/.test(s.slice(s.lastIndexOf('\n', m.index), m.index))) continue;   // la definición o un comentario
      const texto = llamada(j - 1 < m.index ? m.index : j), args = texto.slice(1);
      if (m[1] === 'todas' && /^\s*sb\s*,\s*tabla\s*,/.test(args)) continue;   // todasSiExiste, que solo reenvía a `todas`
      const tabla = m[1] === 'fetchAll' ? /^\s*'([a-z_0-9]+)'/.exec(args)?.[1] ?? null : /^\s*sb\s*,\s*'([a-z_0-9]+)'/.exec(args)?.[1] ?? null;
      if (m[1] !== 'fetchAll' && !/^\s*sb\s*,/.test(args)) continue;   // otro `todas` que no es el paginador de meta.ts
      out.push({ archivo, linea: linea(m.index), tipo: m[1] === 'fetchAll' ? 'fetchAll' : 'todas', tabla, conLlave: /\bllave\s*:/.test(texto), texto: texto.slice(0, 120).replace(/\s+/g, ' ') });
    }
    // `.order('id')` a mano: la tabla es el último .from('…') anterior en la misma sentencia.
    const ro = /\.order\(\s*'id'/g;
    for (let m = ro.exec(s); m; m = ro.exec(s)) {
      const sentencia = s.slice(Math.max(s.lastIndexOf(';', m.index), s.lastIndexOf('\n\n', m.index), 0), m.index);
      const froms = [...sentencia.matchAll(/\.from\(\s*'([a-z_0-9]+)'\s*\)/g)];
      if (/opts\.llave|q = q\.order|filtrar\(sb\.from\(tabla\)/.test(s.slice(s.lastIndexOf('\n', m.index), m.index + 40))) continue;   // los propios paginadores (fetchAll, `todas`)
      out.push({ archivo, linea: linea(m.index), tipo: 'order-id', tabla: froms.length ? froms[froms.length - 1][1] : null, conLlave: false, texto: s.slice(s.lastIndexOf('\n', m.index) + 1, m.index + 12).trim().slice(0, 120) });
    }
  }
  return out;
}

/** Llamadas con la tabla en una variable: revisadas a mano, todas piden la columna `id` de tablas que la tienen. */
const DINAMICAS_CONOCIDAS = ['src/lib/supabase/id-bridge.ts'];

(async () => {
  console.log('\nA. Estático: lecturas paginadas contra las tablas de las migraciones');
  const tablas = tablasDeMigraciones();
  const sinId = new Set([...tablas].filter(([, id]) => !id).map(([t]) => t));
  const L = lecturas();
  const fa = L.filter(l => l.tipo === 'fetchAll'), otras = L.filter(l => l.tipo !== 'fetchAll');
  ok(tablas.size >= 80 && sinId.has('facturacion_pagador') && sinId.has('pagador_alias') && sinId.has('factura_etiquetas') && !sinId.has('clientes') && !sinId.has('facturacion_componente'),
    `migraciones: ${tablas.size} tablas, ${sinId.size} sin columna id (${[...sinId].sort().join(', ')})`);
  ok(fa.length >= 95 && otras.length >= 15, `encontré ${fa.length} llamadas a fetchAll y ${otras.length} lecturas más que ordenan por id (\`todas\` de meta.ts y .order('id') a mano)`);
  const malas = fa.filter(l => l.tabla && sinId.has(l.tabla) && !l.conLlave);
  ok(malas.length === 0, `ningún fetchAll sobre una tabla sin id sin pasar \`llave\`${malas.map(l => `\n       ✗ ${l.archivo}:${l.linea} · ${l.tabla}`).join('')}`);
  const conLlave = fa.filter(l => l.conLlave);
  ok(conLlave.length >= 2 && conLlave.every(l => l.tabla && sinId.has(l.tabla)), `las ${conLlave.length} llamadas con \`llave\` son sobre tablas sin id (${conLlave.map(l => l.tabla).join(', ')})`);
  const desconocidas = fa.filter(l => l.tabla && !tablas.has(l.tabla));
  ok(desconocidas.length === 0, `todas las tablas que lee fetchAll están en las migraciones${desconocidas.map(l => `\n       ✗ ${l.archivo}:${l.linea} · ${l.tabla}`).join('')}`);
  const dinamicas = fa.filter(l => !l.tabla);
  ok(dinamicas.every(l => DINAMICAS_CONOCIDAS.includes(l.archivo) && /select: 'id, /.test(fs.readFileSync(l.archivo, 'utf8'))), `fetchAll con la tabla en una variable: solo las conocidas, y piden la columna id (${dinamicas.map(l => `${l.archivo}:${l.linea}`).join(', ') || 'ninguna'})`);
  const malasOtras = otras.filter(l => !l.tabla || sinId.has(l.tabla) || !tablas.has(l.tabla));
  ok(malasOtras.length === 0, `las otras lecturas que ordenan por id son sobre tablas que la tienen${malasOtras.map(l => `\n       ✗ ${l.archivo}:${l.linea} · ${l.tabla ?? 'tabla no identificada'} · ${l.texto}`).join('')}`);
  const cli = fs.readFileSync('src/lib/supabase/client.ts', 'utf8'), inter = fs.readFileSync('src/lib/db/intermediarios.ts', 'utf8');
  ok(/for \(const c of opts\.llave\?\.length \? opts\.llave : \['id'\]\) q = q\.order\(c, \{ ascending: true \}\)/.test(cli), 'fetchAll: ordena por `llave` si se la pasan y, si no, por id');
  const lp = inter.slice(inter.indexOf('export async function leerPagadores'), inter.indexOf('export { claveAlias }'));
  ok(/llave: \['fuente', 'id_externo'\]/.test(lp) && /llave: \['empresa_id_externo', 'nombre_normalizado'\]/.test(lp) && /if \(sinTablaPagadores\(m\)\) return out; throw new Error/.test(lp) && !/console\.error/.test(lp) && /could not find the table\|relation \.\* does not exist/.test(inter),
    'leerPagadores: lee por la llave de cada tabla; solo «la tabla no existe» da vacío, cualquier otra falla se lanza (no se traga)');

  if (BASE !== 'local') {
    console.log(`\nB. ${BASE.toUpperCase()} (SOLO LECTURA): lo mismo contra el esquema real`);
    const key = process.env.SUPABASE_SERVICE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
    const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    const defs = ((await r.json()) as { definitions?: Record<string, { properties?: Record<string, unknown> }> }).definitions ?? {};
    const reales = new Map(Object.entries(defs).map(([t, d]) => [t, 'id' in (d.properties ?? {})]));
    const sinIdReal = new Set([...reales].filter(([, id]) => !id).map(([t]) => t));
    ok(r.ok && reales.size >= 70, `esquema leído: ${reales.size} tablas y vistas, ${sinIdReal.size} sin columna id`);
    const soloReal = [...sinIdReal].filter(t => !sinId.has(t) && !t.startsWith('_')), soloMig = [...sinId].filter(t => reales.has(t) && !sinIdReal.has(t));
    ok(soloReal.length === 0 && soloMig.length === 0, `las tablas sin id de la base son las mismas que dicen las migraciones${soloReal.length ? ` · solo en la base: ${soloReal.join(', ')}` : ''}${soloMig.length ? ` · con id en la base: ${soloMig.join(', ')}` : ''}`);
    const malasR = L.filter(l => l.tabla && reales.has(l.tabla) && sinIdReal.has(l.tabla) && !l.conLlave);
    ok(malasR.length === 0, `ninguna lectura paginada ordena por id sobre una tabla que en esta base no la tiene${malasR.map(l => `\n       ✗ ${l.archivo}:${l.linea} · ${l.tabla}`).join('')}`);
    const faltan = [...new Set(L.filter(l => l.tabla && !reales.has(l.tabla)).map(l => l.tabla!))];
    console.log(`     (tablas que el código lee y esta base no tiene: ${faltan.join(', ') || 'ninguna'})`);
    // Lectura de verdad: cada tabla sin id que la app lee con fetchAll + llave, contra el conteo directo.
    const { fetchAll, supabase } = await import('../src/lib/supabase/client');
    const sb = supabase()!;
    for (const l of conLlave) {
      if (!reales.has(l.tabla!)) { console.log(`     (${l.tabla}: no existe en esta base)`); continue; }
      const llave = [.../llave:\s*\[([^\]]*)\]/.exec(fs.readFileSync(l.archivo, 'utf8').slice(fs.readFileSync(l.archivo, 'utf8').indexOf(`'${l.tabla}'`)))![1].matchAll(/'([a-z_0-9]+)'/g)].map(m => m[1]);
      const { count, error } = await sb.from(l.tabla!).select('*', { count: 'exact', head: true });
      let filas = -1, err = '';
      try { filas = (await fetchAll(l.tabla!, { llave })).length; } catch (e) { err = e instanceof Error ? e.message : String(e); }
      ok(!error && filas === (count ?? 0), `${l.tabla}: fetchAll con llave [${llave.join(', ')}] lee ${filas} filas = ${count ?? '?'} del conteo directo${err ? ' · ' + err : ''}`);
      let sinLlave = '';
      try { await fetchAll(l.tabla!, {}); } catch (e) { sinLlave = e instanceof Error ? e.message : String(e); }
      ok(/id does not exist/.test(sinLlave), `${l.tabla}: sin \`llave\` la lectura FALLA con error (${sinLlave.slice(0, 70) || 'no falló'}) — es la falla del 8-dic`);
    }
  }
  console.log(`\n${pass} 🟢 / ${fail} 🔴`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
