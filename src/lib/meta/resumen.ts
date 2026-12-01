/**
 * META · RESUMEN EJECUTIVO CON IA (039) · Prompt, forma de la respuesta y validación — PURO (sin IO, sin SDK de IA).
 *
 * La IA redacta; no calcula. `validarResumenMeta` es la garantía, no el prompt: después de cada respuesta revisa que
 *  · todos los hechos citados existan en el paquete,
 *  · todo número del texto con valor ≥ 10 esté en el paquete o en `derivados` (con tolerancia de redondeo),
 *  · cada `derivado` sea una suma o resta de hechos y, recalculado, dé lo mismo.
 * Un texto que no pasa NUNCA se muestra: la ruta reintenta una vez con la lista de errores y, si vuelve a fallar, la
 * pantalla muestra el resumen por plantilla del 038.
 */
import { PALANCAS, type Niveles, type PalancaId } from './escenarios';
import { nivelesDeEstrategia, type PaqueteHechos } from './hechos';

export const PROMPT_VERSION = 'PROMPT_META_V1';

export const PROMPT_META_V1 = `Eres el CFO y consultor financiero de una empresa guatemalteca de evaluación de personal (polígrafo, estudios socioeconómicos y TalentTrackAI). Le escribes al CEO el resumen ejecutivo de la meta de facturación del mes. Hablas como un experto en finanzas y proyecciones: directo, ejecutivo, sin relleno, en español de Guatemala, en primera persona del plural («nos falta», «podemos»). Todos los montos son en quetzales y SIN IVA.

REGLAS QUE NO SE NEGOCIAN
1. SOLO puedes usar los números del PAQUETE DE HECHOS. No calculas cifras nuevas: ni porcentajes, ni promedios, ni multiplicaciones, ni proyecciones propias. La única excepción son sumas o restas simples entre hechos, y cada una la dejas explícita en «derivados» con la forma «id_de_hecho - id_de_hecho» (solo ids del paquete unidos por + o -) y su valor. Si un número no está en el paquete ni en «derivados», no lo escribas. En «derivados» NO inventes ids (algo como «estrategia2.total» no existe): si necesitas el total de una estrategia, súmalo con los ids de sus hechos.
2. Un hecho con valor null es «sin datos»: lo dices así, nunca lo conviertes en cero ni lo estimas.
3. TODA afirmación sobre si algo es alcanzable se apoya en la factibilidad histórica del paquete (hechos «hist.*» y «fact.*»). Ejemplo de la forma: «se necesitan 64 pruebas por día; el máximo histórico es 35 (20-nov) y nunca se llegó a ese ritmo, así que por volumen no es realista este mes». Si la etiqueta es «nunca», lo dices sin suavizar; si es «alguna_vez», dices cuántas veces; si es «frecuente», lo dices también.
4. Separa siempre el dinero de TIMING del RECURRENTE. Si una palanca es de timing lo dices con estas palabras: «adelanta ingreso, no lo repite». Una meta que se cubre solo con timing deja el mismo hueco el mes siguiente: dilo si aplica.
5. Si la causa principal del ritmo es la baja de entradas, eso va primero: ninguna palanca de facturación lo arregla.
6. TOMAS POSTURA: recomiendas UNA de las tres estrategias y dices por qué, con números del paquete.
7. Las tres estrategias logran cosas DISTINTAS. Lo más simple es apoyarte en los escenarios armados y en las palancas del paquete: sus montos ya son hechos. Si dos escenarios dan el mismo resultado, no los presentes como dos estrategias: la otra se arma con una palanca distinta del paquete.
8. Menciona en «advertencias» los supuestos de baja confianza y los datos cortos (por ejemplo, una fracción medida con un solo mes o una línea con pocas semanas de historia).

CÓMO ESCRIBIR
- No escribas porcentajes ni proporciones que no estén en el paquete (nada de «eso es el 60 % de la meta» si ese porcentaje no es un hecho).
- Montos como «Q57,821» o «Q58k». Ritmos como «64 pruebas por día». Porcentajes como «24.8 %».
- Las etiquetas del paquete se dicen en palabras: «alguna vez» (no «alguna_vez»), «sin datos», «nunca».
- Fechas como «20-nov». Para plazos usa fechas o «esta semana», «la primera quincena»: no inventes cantidades de días.
- Nombra a los clientes y las tarifas del paquete cuando propongas una acción: el CEO quiere saber a quién llamar.
- NO escribas ids de hechos dentro del texto: los ids van solo en las listas «hechos» y en «derivados».
- En las listas «hechos» van SOLO ids que existen en el paquete, copiados tal cual. Un derivado no es un hecho: no se cita ni se le inventa un id.
- Nada de markdown, viñetas ni saltos de línea dentro de un campo: texto corrido.

FORMA DE LA RESPUESTA
- titular: una frase, el veredicto.
- situacion: un párrafo con lo que está pasando (meta, proyección, brecha, ritmo actual contra el requerido, y si ese ritmo se ha alcanzado alguna vez).
- hallazgos: de 2 a 4. Cada uno con su texto y la lista «hechos» con los ids en que se apoya.
- estrategias: EXACTAMENTE 3, distintas entre sí. Cada una con: nombre corto; que_hacer (pasos concretos); logra («si hacemos esto, logramos Q… (Q… recurrente)», con montos del paquete); factibilidad (alta, media o baja); por_que (apoyado en la factibilidad histórica y en la confianza de las palancas); riesgo; palancas (las palancas del paquete que mueve: facturar_listo, tarifas, recuperar, precio, volumen, cliente_nuevo); hechos (ids).
- recomendacion: «estrategia» es el nombre EXACTO de una de las tres; «por_que» en una o dos frases.
- acciones_30_dias: de 3 a 5 acciones concretas, cada una con un responsable sugerido por rol (gerencia comercial, facturación, operaciones, gerencia general).
- advertencias: supuestos de baja confianza y datos cortos.
- derivados: las sumas o restas que usaste (lista vacía si no usaste ninguna).`;

export type NivelFactibilidad = 'alta' | 'media' | 'baja';
export interface Hallazgo { texto: string; hechos: string[] }
export interface Estrategia { nombre: string; que_hacer: string[]; logra: string; factibilidad: NivelFactibilidad; por_que: string; riesgo: string; palancas: PalancaId[]; hechos: string[] }
export interface Derivado { expresion: string; valor: number }
export interface ResumenMeta {
  titular: string;
  situacion: string;
  hallazgos: Hallazgo[];
  estrategias: Estrategia[];
  recomendacion: { estrategia: string; por_que: string };
  acciones_30_dias: string[];
  advertencias: string[];
  derivados: Derivado[];
}

/** El mensaje del usuario: el paquete completo, en JSON. */
export function promptHechos(p: PaqueteHechos): string {
  return `PAQUETE DE HECHOS (mes de la meta: ${p.mes}; datos al ${p.hoy}). Cada hecho: id, etiqueta, valor, unidad, período y fuente.\n\n${JSON.stringify(p.hechos)}\n\nEscribe el resumen ejecutivo con la forma pedida.`;
}

/** El mensaje del reintento: la respuesta rechazada y por qué. */
export function promptReintento(p: PaqueteHechos, anterior: unknown, errores: readonly string[]): string {
  return `${promptHechos(p)}\n\nTU RESPUESTA ANTERIOR FUE RECHAZADA por la validación automática. Corrige TODOS estos errores y devuelve la respuesta completa de nuevo:\n${errores.map(e => `- ${e}`).join('\n')}\n\nRespuesta anterior (para corregirla, no para copiarla):\n${JSON.stringify(anterior)}`;
}

// ── Validación ─────────────────────────────────────────────────────────────────────────────────
const MES = '(?:ene(?:ro)?|feb(?:rero)?|mar(?:zo)?|abr(?:il)?|may(?:o)?|jun(?:io)?|jul(?:io)?|ago(?:sto)?|sep(?:t|tiembre)?|oct(?:ubre)?|nov(?:iembre)?|dic(?:iembre)?)';
const FECHAS: RegExp[] = [
  new RegExp(`\\b\\d{1,2}(?:\\s*(?:-|/|\\s)\\s*|\\s+de\\s+)${MES}\\.?(?:(?:\\s*(?:-|/)\\s*|\\s+(?:de\\s+|del\\s+)?)\\d{4})?(?![a-záéíóúñ])`, 'gi'),   // 20-nov · 20 de noviembre de 2026
  new RegExp(`\\b${MES}\\.?(?:\\s*(?:-|/)\\s*|\\s+(?:de\\s+|del\\s+)?)\\d{4}\\b`, 'gi'),                                                              // nov-2026 · noviembre de 2026
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, /\b\d{4}-\d{2}(?:-\d{2})?\b/g, /\b(?:19|20)\d{2}\b/g,
];
/** Plazos redondos del lenguaje de un plan: no son cifras del negocio. */
const PLAZOS = /\b(?:15|30|45|60|90)\s+d[ií]as\b(?!\s+h[aá]biles)|\b(?:24|48|72)\s+horas\b|\b(?:12|24)\s+meses\b/gi;
const ID_EN_TEXTO = /\b[a-z_]+(?:\.[a-z0-9_]+)+\b/g;
const NUMERO = /(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:\s?(k|mil(?:es)?|mm|m|mill[oó]n(?:es)?)(?![a-záéíóúñ0-9]))?/gi;

export interface NumeroTexto { texto: string; valor: number; tolerancia: number }

/** Los números de un texto, sin fechas, años, plazos redondos ni ids. «Q58k» vale 58,000 con ±500 (su último dígito). */
export function numerosDe(texto: string): NumeroTexto[] {
  let t = ` ${texto} `;
  for (const r of FECHAS) t = t.replace(r, ' ');
  t = t.replace(PLAZOS, ' ').replace(ID_EN_TEXTO, ' ');
  const out: NumeroTexto[] = [];
  for (const m of t.matchAll(NUMERO)) {
    const suf = (m[3] ?? '').toLowerCase();
    const mult = !suf ? 1 : suf === 'k' || suf.startsWith('mil') && !suf.startsWith('mill') ? 1_000 : 1_000_000;
    const decimales = m[2] ? m[2].length - 1 : 0;
    const valor = Number(m[1].replace(/,/g, '') + (m[2] ?? '')) * mult;
    if (Number.isFinite(valor)) out.push({ texto: m[0].trim(), valor, tolerancia: 0.5 * 10 ** -decimales * mult });
  }
  return out;
}

const coincide = (n: NumeroTexto, permitido: number): boolean => Math.abs(n.valor - Math.abs(permitido)) <= Math.max(Math.abs(permitido) * 0.005, 1, n.tolerancia) + 1e-9;

/** Recalcula un derivado: solo ids de hechos numéricos unidos por + o − (se admiten paréntesis). null = expresión inválida. */
export function evaluarDerivado(expresion: string, p: PaqueteHechos): { valor: number | null; error?: string } {
  const fichas = expresion.replace(/[−–—]/g, '-').match(/[()+-]|[^()+\-\s]+/g) ?? [];
  if (!fichas.length) return { valor: null, error: 'expresión vacía' };
  let i = 0, error: string | undefined;
  const falla = (e: string): number => { error ??= e; return Number.NaN; };
  const termino = (): number => {
    const f = fichas[i++];
    if (f === undefined) return falla('expresión incompleta');
    if (f === '-') return -termino();
    if (f === '+') return termino();
    if (f === '(') { const v = suma(); if (fichas[i++] !== ')') return falla('falta cerrar un paréntesis'); return v; }
    if (f === ')') return falla('paréntesis de más');
    const h = p.hechos.find(x => x.id === f);
    if (!h) return falla(`«${f}» no es un id del paquete (la expresión solo admite ids del paquete unidos por + o -)`);
    if (typeof h.valor !== 'number') return falla(`«${f}» no tiene valor numérico`);
    return h.valor;
  };
  function suma(): number {
    let v = termino();
    while (!error && (fichas[i] === '+' || fichas[i] === '-')) v = fichas[i++] === '+' ? v + termino() : v - termino();
    return v;
  }
  const valor = suma();
  if (!error && i < fichas.length) error = `sobra «${fichas[i]}» (la expresión solo admite ids del paquete unidos por + o -)`;
  return error || !Number.isFinite(valor) ? { valor: null, error: error ?? 'expresión inválida' } : { valor };
}

export interface ValidacionResumen { ok: boolean; errores: string[] }
const esTexto = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const esLista = (x: unknown): x is unknown[] => Array.isArray(x);
const norma = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[«»"'.]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Los textos que se muestran, con su ubicación (para decirle a la IA dónde está el error). */
export function textosDe(r: ResumenMeta): { donde: string; texto: string }[] {
  return [
    { donde: 'titular', texto: r.titular }, { donde: 'situacion', texto: r.situacion },
    ...r.hallazgos.map((x, i) => ({ donde: `hallazgos[${i + 1}]`, texto: x.texto })),
    ...r.estrategias.flatMap((e, i) => [e.nombre, ...e.que_hacer, e.logra, e.por_que, e.riesgo].map(texto => ({ donde: `estrategias[${i + 1}] «${e.nombre}»`, texto }))),
    { donde: 'recomendacion', texto: `${r.recomendacion.estrategia}. ${r.recomendacion.por_que}` },
    ...r.acciones_30_dias.map((texto, i) => ({ donde: `acciones_30_dias[${i + 1}]`, texto })),
    ...r.advertencias.map((texto, i) => ({ donde: `advertencias[${i + 1}]`, texto })),
  ];
}

export function validarResumenMeta(resultado: unknown, p: PaqueteHechos): ValidacionResumen {
  const errores: string[] = [];
  const r = resultado as Partial<ResumenMeta> | null;
  // 1 · Forma
  if (!r || typeof r !== 'object') return { ok: false, errores: ['La respuesta no es un objeto.'] };
  if (!esTexto(r.titular)) errores.push('Falta «titular».');
  if (!esTexto(r.situacion)) errores.push('Falta «situacion».');
  if (!esLista(r.hallazgos) || r.hallazgos.length < 2 || r.hallazgos.length > 4) errores.push('«hallazgos» debe tener de 2 a 4 elementos.');
  if (!esLista(r.estrategias) || r.estrategias.length !== 3) errores.push('«estrategias» debe tener exactamente 3 elementos.');
  if (!r.recomendacion || !esTexto(r.recomendacion.estrategia) || !esTexto(r.recomendacion.por_que)) errores.push('Falta «recomendacion» (estrategia y por_que).');
  if (!esLista(r.acciones_30_dias) || r.acciones_30_dias.length < 3 || r.acciones_30_dias.length > 5 || !r.acciones_30_dias.every(esTexto)) errores.push('«acciones_30_dias» debe tener de 3 a 5 acciones.');
  if (!esLista(r.advertencias) || !r.advertencias.every(esTexto)) errores.push('«advertencias» debe ser una lista de textos.');
  if (!esLista(r.derivados)) errores.push('«derivados» debe ser una lista (vacía si no hay).');
  for (const [i, x] of (esLista(r.hallazgos) ? r.hallazgos : []).entries()) if (!x || !esTexto((x as Hallazgo).texto) || !esLista((x as Hallazgo).hechos) || !(x as Hallazgo).hechos.length) errores.push(`hallazgos[${i + 1}] necesita texto y al menos un hecho citado.`);
  for (const [i, x] of (esLista(r.estrategias) ? r.estrategias : []).entries()) {
    const e = x as Partial<Estrategia> | null;
    if (!e || !esTexto(e.nombre) || !esLista(e.que_hacer) || !e.que_hacer.length || !e.que_hacer.every(esTexto) || !esTexto(e.logra) || !esTexto(e.por_que) || !esTexto(e.riesgo)) errores.push(`estrategias[${i + 1}] está incompleta (nombre, que_hacer, logra, por_que, riesgo).`);
    else {
      if (!['alta', 'media', 'baja'].includes(e.factibilidad as string)) errores.push(`estrategias[${i + 1}]: «factibilidad» debe ser alta, media o baja.`);
      if (!esLista(e.palancas) || !e.palancas.length || !e.palancas.every(x2 => PALANCAS.includes(x2 as PalancaId))) errores.push(`estrategias[${i + 1}]: «palancas» debe listar al menos una de ${PALANCAS.join(', ')}.`);
      if (!esLista(e.hechos) || !e.hechos.length) errores.push(`estrategias[${i + 1}] necesita al menos un hecho citado.`);
    }
  }
  if (errores.length) return { ok: false, errores };
  const res = r as ResumenMeta;
  const nombres = res.estrategias.map(e => norma(e.nombre));
  if (new Set(nombres).size !== 3) errores.push('Las 3 estrategias deben tener nombres distintos.');
  if (!nombres.includes(norma(res.recomendacion.estrategia))) errores.push(`«recomendacion.estrategia» («${res.recomendacion.estrategia}») debe ser el nombre exacto de una de las 3 estrategias.`);

  // 2 · Hechos citados
  const ids = new Set(p.hechos.map(x => x.id));
  const citados = [...res.hallazgos.flatMap(x => x.hechos), ...res.estrategias.flatMap(x => x.hechos)];
  for (const id of new Set(citados)) if (!ids.has(id)) errores.push(`El hecho citado «${id}» no existe en el paquete.`);
  if (!citados.some(id => id.startsWith('hist.') || id.startsWith('fact.'))) errores.push('Ningún hallazgo ni estrategia cita la factibilidad histórica (hechos «hist.*» o «fact.*»): toda afirmación sobre si algo es alcanzable se apoya ahí.');

  // 3 · Derivados: se recalculan
  const permitidos: number[] = [], constantes = new Set<number>();
  for (const h of p.hechos) {
    if (typeof h.valor === 'number') permitidos.push(h.valor);
    // Las constantes de las definiciones («10 días hábiles», «60 %», «(90 pruebas)») también son del paquete, pero
    // solo EXACTAS: sin tolerancia, para que «59.6 %» no pase por parecerse al «60 %» de una definición.
    for (const n of numerosDe(`${h.etiqueta} ${h.periodo} ${h.fuente} ${typeof h.valor === 'string' ? h.valor : ''}`)) constantes.add(n.valor);
  }
  for (const [i, dv] of res.derivados.entries()) {
    if (!dv || !esTexto(dv.expresion) || typeof dv.valor !== 'number' || !Number.isFinite(dv.valor)) { errores.push(`derivados[${i + 1}] necesita «expresion» y un «valor» numérico.`); continue; }
    const ev = evaluarDerivado(dv.expresion, p);
    if (ev.valor === null) errores.push(`derivados[${i + 1}] «${dv.expresion}»: ${ev.error}.`);
    else if (Math.abs(ev.valor - dv.valor) > 1) errores.push(`derivados[${i + 1}] «${dv.expresion}» da ${Math.round(ev.valor * 100) / 100}, no ${dv.valor}.`);
    else permitidos.push(dv.valor);
  }

  // 4 · Todo número del texto con valor ≥ 10 está en el paquete o en derivados
  for (const { donde, texto } of textosDe(res)) {
    for (const n of numerosDe(texto)) {
      if (n.valor < 10) continue;
      if (!constantes.has(n.valor) && !permitidos.some(v => coincide(n, v))) errores.push(`${donde}: el número «${n.texto}» no está en el paquete de hechos ni en «derivados».`);
    }
  }
  return { ok: errores.length === 0, errores: [...new Set(errores)] };
}

// ── Lo que usa la pantalla ─────────────────────────────────────────────────────────────────────
/** Lo que lee «Escuchar»: titular, situación, las tres estrategias y la recomendación. */
export function textoParaEscuchar(r: ResumenMeta): string[] {
  return [
    r.titular, r.situacion,
    ...r.estrategias.map((e, i) => `Estrategia ${i + 1}: ${e.nombre}. ${e.que_hacer.join('. ')}. ${e.logra}. Factibilidad ${e.factibilidad}: ${e.por_que}. Riesgo: ${e.riesgo}`),
    `Recomendación: ${r.recomendacion.estrategia}. ${r.recomendacion.por_que}`,
  ].map(s => s.replace(/\bQ\s?(\d[\d,]*(?:\.\d+)?)\s?k\b/g, '$1 mil quetzales').replace(/\bQ\s?(\d[\d,]*(?:\.\d+)?)/g, '$1 quetzales').replace(/\s+/g, ' ').trim());
}

/** «Usar como escenario»: las palancas de la estrategia, al nivel del escenario armado que las usa. */
export const nivelesParaEstrategia = (p: PaqueteHechos, e: Estrategia, cero: Niveles): Niveles => nivelesDeEstrategia(p, e.palancas, cero);

export const AVISO_RESPALDO = 'No se pudo generar el análisis con IA; este es el resumen automático';
/** Cuánto tiene que moverse el facturado del mes o la brecha para avisar que el análisis quedó viejo. */
export const UMBRAL_CAMBIO = 0.1;
export function cambioRelevante(antes: number | null, ahora: number | null): boolean {
  if (antes === null || ahora === null) return false;
  if (antes === 0) return Math.abs(ahora) >= 1;
  return Math.abs(ahora - antes) / Math.abs(antes) >= UMBRAL_CAMBIO;
}

// ── Generar con un reintento (el generador se inyecta: la ruta pasa la IA, el validador una respuesta simulada) ──
export type Generador = (entrada: { system: string; prompt: string; intento: number }) => Promise<{ objeto: unknown; tokensIn: number; tokensOut: number }>;
export interface Intento { resultado: unknown; valido: boolean; errores: string[]; tokensIn: number; tokensOut: number }
export const MAX_INTENTOS = 2;

/** Llama a la IA, valida y, si falla, reintenta UNA vez con la lista de errores. `resumen` = null si ninguno pasó. */
export async function generarConReintento(p: PaqueteHechos, generar: Generador): Promise<{ intentos: Intento[]; resumen: ResumenMeta | null }> {
  const intentos: Intento[] = [];
  for (let i = 1; i <= MAX_INTENTOS; i++) {
    const previo = intentos[intentos.length - 1];
    const prompt = previo ? promptReintento(p, previo.resultado, previo.errores) : promptHechos(p);
    let intento: Intento;
    try {
      const r = await generar({ system: PROMPT_META_V1, prompt, intento: i });
      const v = validarResumenMeta(r.objeto, p);
      intento = { resultado: r.objeto, valido: v.ok, errores: v.errores, tokensIn: r.tokensIn, tokensOut: r.tokensOut };
    } catch (e) {
      intento = { resultado: null, valido: false, errores: [`La IA no devolvió una respuesta con la forma pedida: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500)], tokensIn: 0, tokensOut: 0 };
    }
    intentos.push(intento);
    if (intento.valido) return { intentos, resumen: intento.resultado as ResumenMeta };
  }
  return { intentos, resumen: null };
}

// ── Permiso: generar_analisis_meta (por datos: lista de correos en app_config) ───────────────────
export const PERMISO_ANALISIS_META = 'generar_analisis_meta';
export const correoNormal = (c: string): string => c.trim().toLowerCase();
/** Los correos de la fila de app_config ({"correos": [...]}); cualquier otra forma = nadie. */
export function correosAutorizados(valor: unknown): string[] {
  const lista = (valor as { correos?: unknown } | null)?.correos;
  return Array.isArray(lista) ? lista.filter((x): x is string => typeof x === 'string' && x.includes('@')).map(correoNormal) : [];
}
export type DecisionGenerar = { ok: true } | { ok: false; status: 401 | 403; error: string; mensaje: string };
/** Generar o regenerar: hay que poder ver /meta Y estar en la lista. Ser admin no alcanza. */
export function decidirGenerar(a: { sesion: boolean; puedeVerMeta: boolean; email: string; autorizados: readonly string[] }): DecisionGenerar {
  if (!a.sesion) return { ok: false, status: 401, error: 'NO_AUTORIZADO', mensaje: 'Iniciá sesión para continuar.' };
  if (!a.puedeVerMeta) return { ok: false, status: 403, error: 'SIN_PERMISO', mensaje: 'Tu rol no incluye la meta del mes.' };
  if (!a.email || !a.autorizados.includes(correoNormal(a.email))) return { ok: false, status: 403, error: 'SIN_PERMISO', mensaje: 'Solo los correos autorizados pueden generar o regenerar el análisis con IA. Podés leer el que ya está guardado.' };
  return { ok: true };
}
