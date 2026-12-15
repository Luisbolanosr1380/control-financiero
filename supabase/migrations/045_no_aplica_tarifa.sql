-- 045 · «NO APLICA TARIFA» EN POR FACTURAR · AGENDA
--
-- Problema: una prueba que la Agenda da por cobrable pero que el cliente NO paga (p. ej. el FEE de un socio cancelado)
-- se quedaba en «Falta tarifa» para siempre y contaba como dinero por cobrar.
--
-- Regla que NO cambia: Q0 en el tarifario sigue siendo «sin tarifa definida, no es gratis». «No se cobra» se dice con
-- un dato explícito y aparte, en dos niveles:
--
--  1. Por cliente y servicio (la regla de fondo): tarifario.no_aplica. La fila usa la llave de siempre
--     (nit, tipo_prueba, categoria, territorio); con no_aplica = true el monto se ignora y se guarda en 0.
--  2. Por prueba (la excepción): facturacion_prueba_no_aplica. No vive en facturacion_componente porque el sync
--     recalcula esa tabla y la borraría. Deshacer no borra: llena revertido_por / revertido_en.
--
-- En los dos niveles el mapeo de la app deja la prueba con situacion = 'no_cobra' y estado_tarifa = 'no_aplica'.
-- Las RPC de cola, de grupos, de En proceso y de producción ya filtran por situacion = 'cobra' (024 → 040), así que la
-- prueba sale sola de la cola, de «Falta tarifa» y del backlog, y en Producción mensual entra en «no se cobran».
-- Por eso NO se toca ninguna de esas funciones ni facturacion_agenda_cobro_pendiente.
--
-- Qué hace:
--  1. tarifario.no_aplica.
--  2. Las dos RPC de escritura del tarifario (015) aceptan `no_aplica` (escriben por lista de columnas: sin esto la app
--     no podría guardarlo) y la bitácora registra cuándo una fila pasa a «no aplica» o vuelve a cobrarse.
--  3. facturacion_prueba_no_aplica, con RLS como las demás (solo service_role) y el índice único parcial.
--  4. facturacion_expediente.estado_tarifa admite 'no_aplica' (el expediente cuyas pruebas no se cobran por esta
--     decisión). facturacion_componente.estado_tarifa no tiene CHECK: no hay nada que cambiar ahí.
--  5. Ayuda: «Falta tarifa vs. No aplica».
--
-- Sin cambios de datos de negocio: ninguna fila del tarifario cambia y la tabla nueva nace vacía.
-- Idempotente; sin drop de tablas / funciones, sin truncate, sin delete, sin begin / commit.
--
-- REVERSA (solo si no se usó; si hay filas «no aplica», primero volver a cobrarlas desde la app):
--   drop table facturacion_prueba_no_aplica;
--   alter table tarifario drop column no_aplica;
--   alter table facturacion_expediente drop constraint facturacion_expediente_estado_tarifa_check;
--   alter table facturacion_expediente add constraint facturacion_expediente_estado_tarifa_check
--     check (estado_tarifa in ('resuelta', 'sin_tarifa', 'cliente_sin_mapear', 'excluido_psicometrica', 'excluido_no_factura'));
--   alter table tarifario_historial drop constraint tarifario_historial_accion_check;
--   alter table tarifario_historial add constraint tarifario_historial_accion_check
--     check (accion in ('alta', 'cambio_precio', 'aprobacion', 'desactivacion', 'reactivacion'));
--   y volver a aplicar las tres funciones de la 015 (tarifario_historial_registrar, tarifario_insertar, tarifario_actualizar).

-- ── 1. tarifario: la regla por cliente y servicio ──────────────────────────────────────────────
alter table tarifario add column if not exists no_aplica boolean not null default false;
comment on column tarifario.no_aplica is '045: acordado que este servicio NO se le cobra a este cliente. El monto se ignora (se guarda en 0). No es Q0: Q0 sigue siendo «sin tarifa definida, no es gratis».';

-- ── 2. bitácora y RPC de escritura del tarifario ───────────────────────────────────────────────
alter table tarifario_historial drop constraint if exists tarifario_historial_accion_check;
alter table tarifario_historial add constraint tarifario_historial_accion_check
  check (accion in ('alta', 'cambio_precio', 'aprobacion', 'desactivacion', 'reactivacion', 'no_aplica', 'vuelve_a_cobrar'));

-- Igual que en la 015, más: pasar a «no aplica» / volver a cobrar es su propio renglón. Cuando el monto cambia SOLO
-- porque la fila pasa a «no aplica» (queda en 0) no se registra como cambio de precio: no fue una baja de precio.
create or replace function tarifario_historial_registrar()
returns trigger
language plpgsql
as $fn$
declare
  v_actor  text := nullif(current_setting('app.actor', true), '');
  v_motivo text := nullif(current_setting('app.motivo', true), '');
  v_pct    numeric(10,2);
begin
  if tg_op = 'INSERT' then
    insert into tarifario_historial (tarifario_id, nit, tipo_prueba, categoria, territorio, accion, monto_anterior, monto_nuevo, variacion_pct, usuario, motivo, anio)
    values (new.id, new.nit, new.tipo_prueba, new.categoria, new.territorio, 'alta', null, new.monto, null, v_actor, v_motivo, new.anio);
    if new.no_aplica then
      insert into tarifario_historial (tarifario_id, nit, tipo_prueba, categoria, territorio, accion, monto_anterior, monto_nuevo, variacion_pct, usuario, motivo, anio)
      values (new.id, new.nit, new.tipo_prueba, new.categoria, new.territorio, 'no_aplica', null, new.monto, null, v_actor, v_motivo, new.anio);
    end if;
    return new;
  end if;

  -- 045: pasa a «no aplica» / vuelve a cobrarse
  if new.no_aplica is distinct from old.no_aplica then
    insert into tarifario_historial (tarifario_id, nit, tipo_prueba, categoria, territorio, accion, monto_anterior, monto_nuevo, variacion_pct, usuario, motivo, anio)
    values (new.id, new.nit, new.tipo_prueba, new.categoria, new.territorio, case when new.no_aplica then 'no_aplica' else 'vuelve_a_cobrar' end, old.monto, new.monto, null, v_actor, v_motivo, new.anio);
  end if;

  -- cambio de precio (no cuenta el 0 que deja el paso a «no aplica»)
  if new.monto is distinct from old.monto and new.no_aplica is not distinct from old.no_aplica then
    v_pct := case when coalesce(old.monto, 0) > 0 then round((new.monto - old.monto) / old.monto * 100, 2) else null end;
    insert into tarifario_historial (tarifario_id, nit, tipo_prueba, categoria, territorio, accion, monto_anterior, monto_nuevo, variacion_pct, usuario, motivo, anio)
    values (new.id, new.nit, new.tipo_prueba, new.categoria, new.territorio, 'cambio_precio', old.monto, new.monto, v_pct, v_actor, v_motivo, new.anio);
  end if;

  -- aprobación (quedar pendiente otra vez no es una acción: la implica el cambio de precio)
  if new.aprobado_en is not null and new.aprobado_en is distinct from old.aprobado_en then
    insert into tarifario_historial (tarifario_id, nit, tipo_prueba, categoria, territorio, accion, monto_anterior, monto_nuevo, variacion_pct, usuario, motivo, anio)
    values (new.id, new.nit, new.tipo_prueba, new.categoria, new.territorio, 'aprobacion', null, new.monto, null, coalesce(v_actor, new.aprobado_por), v_motivo, new.anio);
  end if;

  -- desactivación / reactivación
  if new.activo is distinct from old.activo then
    insert into tarifario_historial (tarifario_id, nit, tipo_prueba, categoria, territorio, accion, monto_anterior, monto_nuevo, variacion_pct, usuario, motivo, anio)
    values (new.id, new.nit, new.tipo_prueba, new.categoria, new.territorio, case when new.activo then 'reactivacion' else 'desactivacion' end, null, new.monto, null, v_actor, v_motivo, new.anio);
  end if;

  return new;
end
$fn$;

-- Alta. p_fila: {nit, razon_social, tipo_prueba, categoria, territorio, monto, anio, activo, no_aplica}. Devuelve el id.
create or replace function tarifario_insertar(p_actor text, p_motivo text, p_fila jsonb)
returns uuid
language plpgsql
as $fn$
declare
  v_id uuid;
  v_no_aplica boolean := coalesce((p_fila->>'no_aplica')::boolean, false);
begin
  perform set_config('app.actor',  coalesce(p_actor, ''),  true);
  perform set_config('app.motivo', coalesce(p_motivo, ''), true);
  insert into tarifario (nit, razon_social, tipo_prueba, categoria, territorio, monto, anio, activo, no_aplica)
  values (
    p_fila->>'nit',
    nullif(p_fila->>'razon_social', ''),
    p_fila->>'tipo_prueba',
    p_fila->>'categoria',
    p_fila->>'territorio',
    case when v_no_aplica then 0 else coalesce((p_fila->>'monto')::numeric, 0) end,   -- «no aplica»: el monto se ignora
    nullif(p_fila->>'anio', ''),
    coalesce((p_fila->>'activo')::boolean, true),
    v_no_aplica
  )
  returning id into v_id;
  return v_id;
end
$fn$;

-- Cambio. p_patch admite: monto, anio, razon_social, aprobado_por, aprobado_en, activo, no_aplica.
create or replace function tarifario_actualizar(p_actor text, p_motivo text, p_ids uuid[], p_patch jsonb)
returns integer
language plpgsql
as $fn$
declare
  n integer;
begin
  perform set_config('app.actor',  coalesce(p_actor, ''),  true);
  perform set_config('app.motivo', coalesce(p_motivo, ''), true);
  update tarifario set
    monto        = case when p_patch ? 'monto'        then (p_patch->>'monto')::numeric        else monto        end,
    anio         = case when p_patch ? 'anio'         then nullif(p_patch->>'anio', '')        else anio         end,
    razon_social = case when p_patch ? 'razon_social' then nullif(p_patch->>'razon_social', '') else razon_social end,
    aprobado_por = case when p_patch ? 'aprobado_por' then p_patch->>'aprobado_por'            else aprobado_por end,
    aprobado_en  = case when p_patch ? 'aprobado_en'  then (p_patch->>'aprobado_en')::timestamptz else aprobado_en end,
    activo       = case when p_patch ? 'activo'       then (p_patch->>'activo')::boolean       else activo       end,
    no_aplica    = case when p_patch ? 'no_aplica'    then coalesce((p_patch->>'no_aplica')::boolean, false) else no_aplica end,
    updated_at   = now()
  where id = any(p_ids);
  get diagnostics n = row_count;
  return n;
end
$fn$;

-- ── 3. la excepción por prueba ─────────────────────────────────────────────────────────────────
create table if not exists facturacion_prueba_no_aplica (
  id             uuid primary key default gen_random_uuid(),
  id_externo     text not null,
  servicio       text not null,
  motivo         text not null check (length(trim(motivo)) >= 5),
  creado_por     text not null,
  created_at     timestamptz default now(),
  revertido_por  text,
  revertido_en   timestamptz
);
comment on table facturacion_prueba_no_aplica is 'NO APLICA (045): excepción por prueba. «A este candidato no se le cobra esta prueba, aunque al cliente normalmente sí». id_externo = expediente de la Agenda; servicio = el de la prueba (facturacion_componente.servicio). El mapeo la lee antes que el tarifario. Nunca se borra: deshacer llena revertido_por / revertido_en.';
create unique index if not exists uq_prueba_no_aplica_vigente on facturacion_prueba_no_aplica (id_externo, servicio) where revertido_en is null;
create index if not exists idx_prueba_no_aplica_externo on facturacion_prueba_no_aplica (id_externo);
alter table facturacion_prueba_no_aplica enable row level security;
revoke all on table facturacion_prueba_no_aplica from public, anon, authenticated;
grant all on table facturacion_prueba_no_aplica to service_role;

-- ── 4. expediente: estado «no aplica» ──────────────────────────────────────────────────────────
-- (drop + recreate idempotente del check de la 016 / 018)
alter table facturacion_expediente drop constraint if exists facturacion_expediente_estado_tarifa_check;
alter table facturacion_expediente add constraint facturacion_expediente_estado_tarifa_check
  check (estado_tarifa in ('resuelta', 'sin_tarifa', 'cliente_sin_mapear', 'excluido_psicometrica', 'excluido_no_factura', 'no_aplica'));

-- ── 5. ayuda ───────────────────────────────────────────────────────────────────────────────────
update ayuda
   set contenido = contenido || E'\n\n**Falta tarifa vs. No aplica:** *Falta tarifa* = hay que pactar el precio con el cliente y cargarlo en el tarifario; mientras tanto la prueba sigue contando como pendiente. *No aplica* = está acordado que esa prueba no se cobra (por ejemplo, el fee de un socio cancelado a un cliente que no lo paga): sale de «Falta tarifa» y deja de contar como dinero por cobrar. Se marca con el botón **No aplica** de la fila, con motivo; «Aplicar a todo este cliente para este servicio» deja la regla en el tarifario del cliente (interruptor **No se cobra (no aplica)**). Una marca por prueba se revierte con **Deshacer**. Q0 en el tarifario sigue siendo «sin tarifa definida», no «gratis».',
       updated_at = now()
 where slug = 'detalle-de-facturacion-armar-el-corte' and contenido not like '%**Falta tarifa vs. No aplica:**%';

-- ── Verificación (recién aplicada, las dos cuentas dan 0) ──────────────────────────────────────
--   select count(*) from tarifario where no_aplica;          -- 0
--   select count(*) from facturacion_prueba_no_aplica;       -- 0
do $ver$
declare
  v_tarifario integer;
  v_marcas integer;
begin
  select count(*) into v_tarifario from tarifario where no_aplica;
  select count(*) into v_marcas from facturacion_prueba_no_aplica;
  raise notice '045 verificación: tarifario con no_aplica = % · facturacion_prueba_no_aplica = % (recién aplicada: 0 y 0)', v_tarifario, v_marcas;
end
$ver$;
