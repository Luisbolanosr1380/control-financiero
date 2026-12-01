-- 039 · META DEL MES: resumen ejecutivo escrito por IA (voz de CFO)
--
-- Por qué: el CFO quiere que, sobre los mismos números de /meta (038), la IA le escriba un resumen ejecutivo: qué está
-- pasando, si el ritmo requerido se ha alcanzado alguna vez, tres estrategias («si hacemos esto, logramos aquello») y
-- una recomendación. La IA NO calcula: recibe un paquete de hechos armado por la app y la app valida cada número de la
-- respuesta antes de mostrarla.
--
-- Qué hace:
--  1. app_config: configuración de la app por clave (jsonb). Arranca con `generar_analisis_meta`: la lista de correos
--     que pueden generar o regenerar el análisis. Es un permiso por DATOS, no por rol: se cambia editando esta fila.
--     La semilla NO pisa una lista ya editada (on conflict do nothing).
--  2. meta_analisis: cada análisis generado (el paquete de hechos, su hash, el resultado, si pasó la validación y sus
--     errores, modelo, versión del prompt, tokens, costo, quién y cuándo). UN análisis VIGENTE por mes (índice único
--     parcial); los anteriores quedan como versiones viejas (vigente = false). Un intento que no pasó la validación se
--     guarda para auditoría y nunca es vigente.
--  3. meta_analisis_guardar(...): guarda un análisis. Si es válido, en la misma transacción deja el anterior del mes
--     como no vigente y el nuevo como vigente. Solo service_role.
--  4. Ayuda «Meta del mes»: agrega la sección «Resumen ejecutivo con IA» (append idempotente).
--
-- No toca: el cálculo del 038 (la IA solo lo lee), el tarifario, la Agenda ni las facturas.
-- RLS activado y solo service_role. Idempotente; sin drop, sin truncate, sin delete, sin begin / commit.

-- ── 1. configuración de la app ─────────────────────────────────────────────────────────────────
create table if not exists app_config (
  clave            text primary key,
  valor            jsonb not null,
  descripcion      text,
  actualizado_por  text,
  updated_at       timestamptz not null default now()
);
comment on table app_config is '039: configuración de la app por clave (permisos por datos, no por código).';
alter table app_config enable row level security;
revoke all on app_config from anon, authenticated;
grant all on app_config to service_role;

insert into app_config (clave, valor, descripcion, actualizado_por)
values ('generar_analisis_meta', '{"correos": ["luis@goldentalent.org"]}'::jsonb,
        'Correos que pueden generar o regenerar el resumen ejecutivo con IA de /meta. Los demás (admin y contador) solo lo leen.', 'migración 039')
on conflict (clave) do nothing;

-- ── 2. los análisis ────────────────────────────────────────────────────────────────────────────
create table if not exists meta_analisis (
  id              uuid primary key default gen_random_uuid(),
  mes             date not null,
  meta_sin_iva    numeric(14,2) not null check (meta_sin_iva > 0),
  hechos          jsonb not null,
  hechos_hash     text not null,
  resultado       jsonb,
  valido          boolean not null default false,
  errores         jsonb not null default '[]'::jsonb,
  vigente         boolean not null default false,
  modelo          text,
  prompt_version  text,
  tokens_in       integer not null default 0,
  tokens_out      integer not null default 0,
  costo_usd       numeric(10,6) not null default 0,
  creado_por      text,
  created_at      timestamptz not null default now(),
  constraint meta_analisis_mes_dia_1 check (extract(day from mes) = 1),
  constraint meta_analisis_vigente_valido check (not vigente or (valido and resultado is not null))
);
comment on table meta_analisis is '039: resumen ejecutivo con IA de la meta del mes. Uno vigente por mes; los anteriores quedan como versiones (vigente = false). Un intento inválido se guarda y nunca es vigente.';
create unique index if not exists meta_analisis_un_vigente_por_mes on meta_analisis (mes) where vigente;
create index if not exists meta_analisis_mes_fecha on meta_analisis (mes, created_at desc);
alter table meta_analisis enable row level security;
revoke all on meta_analisis from anon, authenticated;
grant all on meta_analisis to service_role;

-- ── 3. guardar un análisis ─────────────────────────────────────────────────────────────────────
create or replace function meta_analisis_guardar(p_actor text, p_mes date, p_analisis jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_mes    date := date_trunc('month', p_mes)::date;
  v_valido boolean := coalesce((p_analisis->>'valido')::boolean, false);
  v_id     uuid;
begin
  if p_analisis->'hechos' is null or jsonb_typeof(p_analisis->'hechos') <> 'object' then
    raise exception 'ANALISIS_SIN_HECHOS';
  end if;
  if v_valido and (p_analisis->'resultado' is null or jsonb_typeof(p_analisis->'resultado') <> 'object') then
    raise exception 'ANALISIS_VALIDO_SIN_RESULTADO';
  end if;
  -- Solo un análisis que pasó la validación reemplaza al vigente; el anterior queda como versión vieja.
  if v_valido then
    update meta_analisis set vigente = false where mes = v_mes and vigente;
  end if;
  insert into meta_analisis (mes, meta_sin_iva, hechos, hechos_hash, resultado, valido, errores, vigente, modelo, prompt_version, tokens_in, tokens_out, costo_usd, creado_por)
  values (v_mes, (p_analisis->>'meta_sin_iva')::numeric, p_analisis->'hechos', coalesce(p_analisis->>'hechos_hash', ''), p_analisis->'resultado', v_valido,
          coalesce(p_analisis->'errores', '[]'::jsonb), v_valido, p_analisis->>'modelo', p_analisis->>'prompt_version',
          coalesce((p_analisis->>'tokens_in')::integer, 0), coalesce((p_analisis->>'tokens_out')::integer, 0), coalesce((p_analisis->>'costo_usd')::numeric, 0), p_actor)
  returning id into v_id;
  return v_id;
end
$fn$;

comment on function meta_analisis_guardar(text, date, jsonb) is
  '039: guarda un resumen ejecutivo con IA. Si es válido pasa a ser el vigente del mes y el anterior queda como versión vieja, en una transacción. Solo service_role: la app valida antes el permiso generar_analisis_meta (app_config).';
revoke all on function meta_analisis_guardar(text, date, jsonb) from public;
revoke all on function meta_analisis_guardar(text, date, jsonb) from anon, authenticated;
grant execute on function meta_analisis_guardar(text, date, jsonb) to service_role;

-- ── 4. ayuda: sección «Resumen ejecutivo con IA» en «Meta del mes» (append idempotente) ────────
update ayuda
   set contenido = contenido || E'\n\n## 6 · Resumen ejecutivo con IA\n\nArriba de la base hay una tarjeta **Resumen ejecutivo**: un análisis escrito con la voz de un CFO que dice qué está pasando, si el ritmo que pide la meta **se ha alcanzado alguna vez**, **tres estrategias** («si hacemos esto, logramos tanto») y **cuál recomienda**.\n\n- **Qué lee:** los mismos números de esta página (la base, el ritmo, las palancas y los tres escenarios), más la **factibilidad histórica**: cuántos días hábiles se alcanzó el ritmo requerido, el máximo de un día y su fecha, y cuántos meses se facturó la meta. El enlace *Ver los hechos usados* muestra la lista completa.\n- **No inventa números:** la IA solo redacta. La app revisa cada número del texto contra los hechos; si alguno no calza, lo intenta una vez más y, si tampoco, muestra el **resumen automático** con el aviso *No se pudo generar el análisis con IA*. Un texto que no pasó la revisión nunca se muestra.\n- **Quién lo genera:** solo los correos autorizados. Los demás (admin y contador) lo leen. Se genera **una vez por mes** y queda guardado: entrar a la página no vuelve a llamar a la IA. *Regenerar* reemplaza el análisis y deja el anterior en *Versiones anteriores de este mes*. Si los datos cambiaron mucho desde que se generó, aparece un aviso.\n- **Usar como escenario:** cada estrategia tiene ese botón. Carga sus palancas en el **escenario propio** para que las ajustés y lo guardés como Plan del mes.\n- **Escuchar:** lee en voz alta el titular, la situación, las estrategias y la recomendación (con pausa). Usa la voz en español del navegador; si no hay, el botón no aparece.\n- **Imprimir / PDF:** una página con el logo, para pasarla a gerencia.\n\n> **Ojo:** es una lectura para decidir, no la decisión. Revisá los hechos antes de actuar.',
       tags_contextuales = case when tags_contextuales like '%resumen ejecutivo%' then tags_contextuales else tags_contextuales || ', resumen ejecutivo, analisis con ia' end,
       updated_at = now()
 where slug = 'meta-del-mes' and contenido not like '%## 6 · Resumen ejecutivo con IA%';
