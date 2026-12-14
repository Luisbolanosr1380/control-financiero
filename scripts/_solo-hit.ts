/**
 * GUARDA «SOLO HIT» — para todo script que ESCRIBE en la base (validadores y E2E que siembran, guardan o borran).
 *
 * Regla: un validador que escribe nunca corre contra Golden. Los de Golden son de solo lectura.
 *
 *  1. La base se pide EXPLÍCITA y solo puede ser `hit`. Sin argumento, vacío, `golden`, `local` o cualquier otra cosa:
 *     el script termina con código 2 antes de importar la capa de datos. (El 8-dic-2026 un `local` y un argumento
 *     vacío cayeron en `.env.local`, que es Golden.)
 *  2. Las credenciales salen SIEMPRE de `.env.hit.vercel` y pisan lo que traiga el ambiente (un `source .env.local`
 *     previo en la terminal no cuenta).
 *  3. Después de cargar se comprueba que la base a la que apunta el proceso NO es la de `.env.local` (Golden): si
 *     `.env.hit.vercel` quedó apuntando a Golden por error, tampoco corre.
 *  4. Las variables que solo existen en `.env.local` (correo real, llave y webhook de la Agenda, firma del link) se
 *     quitan del proceso si traen el valor de Golden: un validador no manda correos reales ni llama a la Agenda real.
 *
 * En un E2E, además, el usuario descartable de Clerk recibe acceso solo a la empresa de `.env.hit.vercel`
 * (EMPRESA_SLUG): un servidor levantado contra Golden lo manda a /no-acceso y no llega a ninguna pantalla que guarde.
 *
 * Uso:  const BASE = soloHit('validate-x.ts', process.argv[2]);
 *       const ENV  = soloHit('e2e-x.ts', arg('--env', ''), '--env hit');
 *
 * `scripts/validate-guarda-solo-hit.ts` comprueba que ningún script que escribe quede sin esta guarda.
 */
import fs from 'node:fs';
import path from 'node:path';

export const ENV_HIT = '.env.hit.vercel';
export const ENV_GOLDEN = '.env.local';

function leerEnv(archivo: string): Map<string, string> | null {
  const ruta = path.join(process.cwd(), archivo);
  if (!fs.existsSync(ruta)) return null;
  const m = new Map<string, string>();
  for (const line of fs.readFileSync(ruta, 'utf8').split('\n')) {
    const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
    const [k, ...r] = t.split('=');
    m.set(k.trim(), r.join('=').trim().replace(/^"|"$/g, ''));
  }
  return m;
}

const igual = (a: string | undefined, b: string | undefined) => !!a && !!b && a.trim().replace(/\/+$/, '').toLowerCase() === b.trim().replace(/\/+$/, '').toLowerCase();

function negar(script: string, motivo: string, uso: string): never {
  console.error(`⛔ ${script} escribe en la base: solo corre contra HIT, nunca contra Golden. ${motivo}\n   Uso: npx tsx scripts/${script} ${uso}`);
  process.exit(2);
}

/** Exige que la base pedida sea `hit`, escrita. Cualquier otra cosa (también vacío) termina el proceso con código 2. */
export function exigirHit(script: string, recibido: string | null | undefined, uso = 'hit'): 'hit' {
  const v = (recibido ?? '').trim().toLowerCase();
  if (v !== 'hit') negar(script, v ? `Recibí «${v}».` : 'No recibí la base (sin argumento no corre).', uso);
  return 'hit';
}

/** Carga `.env.hit.vercel` pisando el ambiente y comprueba que el proceso no quedó apuntando a Golden. */
export function cargarEnvHit(script: string, uso = 'hit'): void {
  const hit = leerEnv(ENV_HIT);
  if (!hit) negar(script, `Falta ${ENV_HIT} en ${process.cwd()}.`, uso);
  if (!hit.get('SUPABASE_URL') || !hit.get('SUPABASE_SERVICE_KEY')) negar(script, `${ENV_HIT} no trae SUPABASE_URL y SUPABASE_SERVICE_KEY.`, uso);
  const golden = leerEnv(ENV_GOLDEN);
  // Lo que el cliente de Supabase leería como respaldo no puede venir del ambiente.
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  for (const [k, v] of hit) process.env[k] = v;
  if (golden) {
    for (const [k, v] of golden) if (!hit.has(k) && process.env[k] === v) delete process.env[k];
    if (igual(process.env.SUPABASE_URL, golden.get('SUPABASE_URL')) || igual(process.env.SUPABASE_SERVICE_KEY, golden.get('SUPABASE_SERVICE_KEY')) || igual(process.env.SUPABASE_SERVICE_ROLE_KEY, golden.get('SUPABASE_SERVICE_KEY')))
      negar(script, `${ENV_HIT} apunta a la misma base que ${ENV_GOLDEN} (Golden).`, uso);
  }
  if (!igual(process.env.SUPABASE_URL, hit.get('SUPABASE_URL'))) negar(script, 'El proceso no quedó apuntando a HIT.', uso);
  if (!process.env.EMPRESA_SLUG || process.env.EMPRESA_SLUG.toLowerCase() === 'golden') negar(script, `${ENV_HIT} no trae el EMPRESA_SLUG de HIT.`, uso);
}

/** Las dos cosas: exige `hit` y deja el proceso con las credenciales de HIT. Devuelve 'hit'. */
export function soloHit(script: string, recibido: string | null | undefined, uso = 'hit'): 'hit' {
  exigirHit(script, recibido, uso);
  cargarEnvHit(script, uso);
  return 'hit';
}
