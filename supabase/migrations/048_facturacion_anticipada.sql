-- 048 · FACTURACIÓN ANTICIPADA EN EL DETALLE (cierre de año)
--
-- Problema: hay clientes que, por cierre de año y presupuesto, piden que se les facture HOY lo que tienen en curso,
-- aunque la prueba no haya terminado. El detalle (y la emisión) rechazaban toda prueba sin resultado.
--
-- Qué hace:
--  1. facturacion_componente gana la marca «anticipada»: anticipada_en / anticipada_por / anticipada_motivo
--     (las tres en null = no es anticipada).
--  2. detalle_facturacion_crear_pruebas(p_actor, p_componente_ids, p_notas, p_anticipadas, p_motivo_anticipo): la de
--     siempre con dos parámetros nuevos OPCIONALES (las llamadas de hoy no cambian). Una prueba de `p_anticipadas` entra
--     aunque esté `pendiente` si: tiene tarifa resuelta con monto > 0, no tiene factura ni otro detalle vivo, no la cubre
--     un paquete, su expediente no está eliminado ni cancelado, el cobro sigue pendiente en la Agenda (y no es anterior
--     al arranque del cliente) y es del mismo cliente que el resto. Al entrar se llena anticipada_* en la misma
--     transacción; el motivo es obligatorio. Las demás reglas no cambian.
--  3. Una sola regla nueva, facturacion_componente_linea(c): la prueba es una línea válida del detalle si `cobra`, o si
--     está `pendiente` Y tiene anticipada_en. La usan recalcular, el link público (contenido y respuesta) y emitir.
--  4. Emitir (facturacion_agenda_emitir) factura también las anticipadas y, como ya tienen factura, no dejan el
--     expediente en «parcial»: el aviso a la Agenda (cobro FACTURADO) sale igual. Ídem cerrar_parciales.
--  5. Quitar la línea, anular el detalle o liberar la factura (anulación / refacturación) BORRAN la marca.
--  6. Precio especial (037): también sobre una prueba en proceso con tarifa resuelta.
--  7. Sincronización: una prueba anticipada YA FACTURADA sigue recibiendo su avance (estado, situación, motivo y fecha
--     de resultado). Nunca se pisa detalle_id / factura_id / el precio: al terminar no vuelve a Por facturar. Si pasa a
--     `no_cobra` (desiste, no se presentó, cancelado) la app la lista en «Anticipadas sin resultado».
--  8. Ayuda: artículo «Facturar por anticipado».
--
-- Idempotente. Un solo drop: la firma vieja de detalle_facturacion_crear_pruebas (3 parámetros), reemplazada por la
-- nueva en esta misma transacción; sin truncate, sin delete, sin begin / commit. Cada cuerpo de función es el vigente
-- (migración indicada en su título) más lo marcado 048.
--
-- Reversa: volver a correr las definiciones de las migraciones indicadas en cada título y
--   drop function detalle_facturacion_crear_pruebas(text, uuid[], text, uuid[], text);
--   alter table facturacion_componente drop column anticipada_en, drop column anticipada_por, drop column anticipada_motivo;
-- (solo si ninguna prueba quedó facturada por anticipado).

-- ── 1. la marca ────────────────────────────────────────────────────────────────────────────────
alter table facturacion_componente add column if not exists anticipada_en timestamptz;
alter table facturacion_componente add column if not exists anticipada_por text;
alter table facturacion_componente add column if not exists anticipada_motivo text;
comment on column facturacion_componente.anticipada_en is '048: la prueba entró a un detalle SIN resultado (facturación anticipada a solicitud del cliente). null = no es anticipada.';

do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'facturacion_componente_anticipada_check') then
    alter table facturacion_componente add constraint facturacion_componente_anticipada_check
      check ((anticipada_en is null and anticipada_por is null and anticipada_motivo is null)
          or (anticipada_en is not null and anticipada_motivo is not null and length(btrim(anticipada_motivo)) >= 3));
  end if;
end
$do$;

create index if not exists idx_fact_comp_anticipada on facturacion_componente (fuente, situacion) where anticipada_en is not null;

-- ── 2. la regla: ¿es una línea válida de un detalle? ───────────────────────────────────────────
create or replace function facturacion_componente_linea(c facturacion_componente)
returns boolean
language sql stable
as $fn$
  select c.situacion = 'cobra' or (c.situacion = 'pendiente' and c.anticipada_en is not null)
$fn$;

-- ── 3. crear el detalle (037 + anticipadas) ────────────────────────────────────────────────────
drop function if exists detalle_facturacion_crear_pruebas(text, uuid[], text);

create or replace function detalle_facturacion_crear_pruebas(p_actor text, p_componente_ids uuid[], p_notas text default null, p_anticipadas uuid[] default '{}', p_motivo_anticipo text default null)
returns jsonb
language plpgsql
as $fn$
declare
  v_nit      text;
  v_cliente  uuid;
  v_n        integer;
  v_exp      integer;
  v_sub      numeric(12,2);
  v_iva      numeric(12,2);
  v_total    numeric(12,2);
  v_id       uuid;
  v_row      detalle_facturacion%rowtype;
  v_fel      jsonb;
  v_ant      uuid[] := coalesce(p_anticipadas, '{}');
  v_motivo   text := nullif(btrim(regexp_replace(coalesce(p_motivo_anticipo, ''), '\s+', ' ', 'g')), '');
  v_marcar   uuid[];
begin
  if p_componente_ids is null or cardinality(p_componente_ids) = 0 then raise exception 'DETALLE_SIN_EXPEDIENTES'; end if;
  select count(*) into v_n from facturacion_componente c where c.id = any(p_componente_ids);
  if v_n <> cardinality(p_componente_ids) then raise exception 'EXPEDIENTE_DESCONOCIDO'; end if;
  if exists (select 1 from unnest(v_ant) a where not (a = any(p_componente_ids))) then
    raise exception 'ANTICIPADA_FUERA: una prueba marcada por anticipado no está entre las del detalle';
  end if;
  if exists (select 1 from paquete_consumo x where x.componente_id = any(p_componente_ids) and x.revertido_en is null) then
    raise exception 'PRUEBA_CUBIERTA_POR_PAQUETE: alguna prueba ya está cubierta por un paquete prepagado y no se vuelve a facturar';
  end if;
  if exists (
    select 1 from facturacion_componente c join detalle_facturacion d on d.id = c.detalle_id
     where c.id = any(p_componente_ids) and d.estado <> 'anulada'
  ) then raise exception 'EXPEDIENTE_RESERVADO: alguna prueba ya está en otro detalle'; end if;
  -- 048: las que de verdad se anticipan = las marcadas que siguen `pendiente` (si ya terminó, entra por la regla de siempre)
  select coalesce(array_agg(c.id), '{}') into v_marcar from facturacion_componente c where c.id = any(v_ant) and c.situacion = 'pendiente';
  if cardinality(v_marcar) > 0 and (v_motivo is null or length(v_motivo) < 3) then
    raise exception 'ANTICIPO_SIN_MOTIVO: escribí por qué se factura por anticipado';
  end if;
  if exists (
    select 1 from facturacion_componente c join facturacion_expediente e on e.id = c.expediente_id
     where c.id = any(p_componente_ids)
       and (c.estado_tarifa <> 'resuelta' or coalesce(c.monto_ajustado, c.monto_calculado, 0) <= 0 or e.nit_resuelto is null
            or not (facturacion_componente_en_cola(c, e)
                    -- 048: anticipada = pendiente, sin factura, expediente vivo (ni eliminado ni cancelado ni excluido), cobro pendiente en la Agenda
                    or (c.id = any(v_marcar) and c.factura_id is null
                        and not e.eliminado and not e.cancelado and e.estado_tarifa not in ('excluido_psicometrica', 'excluido_no_factura')
                        and facturacion_agenda_cobro_pendiente(e.status_cobro_externo, e.estatus_pago_externo)
                        and facturacion_agenda_en_arranque(e.fuente, e.empresa_id_externo, e.fecha_ingreso))))
  ) then raise exception 'EXPEDIENTE_NO_FACTURABLE: solo entran pruebas con resultado (o marcadas por anticipado), precio resuelto y en cola'; end if;
  select count(distinct e.nit_resuelto), min(e.nit_resuelto), min(e.cliente_id::text)::uuid, count(distinct e.id),
         fel_totales(array_agg(coalesce(c.monto_ajustado, c.monto_calculado)))
    into v_n, v_nit, v_cliente, v_exp, v_fel
    from facturacion_componente c join facturacion_expediente e on e.id = c.expediente_id where c.id = any(p_componente_ids);
  if v_n <> 1 then raise exception 'DETALLE_VARIOS_CLIENTES: un detalle es de UN cliente'; end if;
  v_total := (v_fel->>'total')::numeric; v_sub := (v_fel->>'base')::numeric; v_iva := (v_fel->>'iva')::numeric;
  insert into detalle_facturacion (fuente, cliente_id, nit, estado, subtotal, iva, total, expedientes, pruebas, creado_por, notas)
  values ('agenda', v_cliente, v_nit, 'borrador', v_sub, v_iva, v_total, v_exp, cardinality(p_componente_ids), p_actor, nullif(btrim(coalesce(p_notas, '')), ''))
  returning id into v_id;
  update facturacion_componente set detalle_id = v_id, updated_at = now() where id = any(p_componente_ids);
  update facturacion_componente
     set anticipada_en = now(), anticipada_por = p_actor, anticipada_motivo = left(v_motivo, 300), updated_at = now()
   where id = any(v_marcar);
  select * into v_row from detalle_facturacion where id = v_id;
  return to_jsonb(v_row);
end
$fn$;

comment on function detalle_facturacion_crear_pruebas(text, uuid[], text, uuid[], text) is
  '048: crea el detalle en borrador y reserva sus pruebas. p_anticipadas = pruebas que entran aunque estén pendientes (facturación anticipada, con p_motivo_anticipo obligatorio).';
revoke all on function detalle_facturacion_crear_pruebas(text, uuid[], text, uuid[], text) from public, anon, authenticated;
grant execute on function detalle_facturacion_crear_pruebas(text, uuid[], text, uuid[], text) to service_role;


-- ── 4. totales del detalle (037): las anticipadas suman ────────────────────────────────────────
create or replace function detalle_facturacion_recalcular(p_detalle_id uuid)
returns void
language plpgsql
as $fn$
declare
  v_fel jsonb; v_n integer; v_exp integer;
begin
  select fel_totales(array_agg(coalesce(c.monto_ajustado, c.monto_calculado)) filter (where facturacion_componente_linea(c) and c.estado_tarifa = 'resuelta' and coalesce(c.monto_ajustado, c.monto_calculado, 0) > 0)), count(*), count(distinct c.expediente_id)
    into v_fel, v_n, v_exp
    from facturacion_componente c where c.detalle_id = p_detalle_id;
  update detalle_facturacion
     set subtotal = (v_fel->>'base')::numeric, iva = (v_fel->>'iva')::numeric, total = (v_fel->>'total')::numeric, pruebas = v_n, expedientes = v_exp, updated_at = now()
   where id = p_detalle_id;
end
$fn$;

-- ── 5. link público (037): contenido y respuesta cuentan las anticipadas ───────────────────────
create or replace function detalle_link_contenido(p_detalle detalle_facturacion)
returns jsonb
language sql stable
as $fn$
  select jsonb_build_object(
    'correlativo', p_detalle.correlativo, 'version', p_detalle.version, 'estado', p_detalle.estado, 'nit', p_detalle.nit,
    'titulo', p_detalle.titulo, 'dirigido_a', p_detalle.dirigido_a, 'notas', p_detalle.notas,
    'cliente', coalesce((select btrim(x.nombre_empresa) from clientes x where x.nit = p_detalle.nit and x.activo limit 1),
                        (select max(e.empresa_nombre_externo) from facturacion_componente c join facturacion_expediente e on e.id = c.expediente_id where c.detalle_id = p_detalle.id),
                        'Cliente'),
    'subtotal', p_detalle.subtotal, 'iva', p_detalle.iva, 'total', p_detalle.total,
    'respondido_en', p_detalle.respondido_en, 'respondido_por_nombre', p_detalle.respondido_por_nombre, 'respondido_por_cargo', p_detalle.respondido_por_cargo,
    'firma_png', p_detalle.firma_png, 'documento_hash', p_detalle.documento_hash,
    'lineas', (select coalesce(jsonb_agg(jsonb_build_object(
                 'componente_id', c.id, 'persona', e.persona, 'puesto', e.puesto, 'solicitante', upper(btrim(coalesce(e.solicitante, ''))),
                 'fecha_ingreso', e.fecha_ingreso, 'servicio', c.servicio, 'estado_prueba', c.estado_prueba, 'categoria', c.categoria, 'territorio', c.territorio,
                 'monto', fel_precio_con_iva(coalesce(c.monto_ajustado, c.monto_calculado)),
                 -- 048: facturada por anticipado (el proceso sigue en curso): la página muestra su estado real y la marca
                 'anticipada', (c.anticipada_en is not null), 'situacion', c.situacion,
                 -- 037: el motivo del precio especial SOLO si es de tipo cliente (los internos no salen)
                 'nota_precio', case when c.monto_ajustado is not null and c.ajuste_motivo_cliente then c.ajuste_motivo end) order by e.persona, c.servicio), '[]'::jsonb)
                 from facturacion_componente c join facturacion_expediente e on e.id = c.expediente_id
                where c.detalle_id = p_detalle.id and facturacion_componente_linea(c) and c.estado_tarifa = 'resuelta' and coalesce(c.monto_ajustado, c.monto_calculado, 0) > 0),
    'respuestas', (select coalesce(jsonb_agg(jsonb_build_object('componente_id', r.componente_id, 'version', r.version, 'decision', r.decision, 'nota', r.nota, 'respuesta_golden', r.respuesta_golden) order by r.version, r.componente_id), '[]'::jsonb)
                     from detalle_facturacion_respuesta r where r.detalle_id = p_detalle.id and r.version >= p_detalle.version - 1)
  )
$fn$;

create or replace function detalle_link_responder(p_token_hash text, p_respuestas jsonb, p_firma jsonb default null, p_ip text default null, p_user_agent text default null, p_documento_hash text default null)
returns jsonb
language plpgsql
as $fn$
declare
  v_link detalle_facturacion_link%rowtype;
  v_row detalle_facturacion%rowtype;
  v_n_lineas integer; v_n_resp integer; v_n_distintas integer; v_n_fuera integer; v_n_no_aprobadas integer; v_sin_nota integer; v_malas integer;
  v_todas boolean; v_nombre text; v_cargo text; v_correo text; v_png text; v_autoriza boolean;
begin
  select * into v_link from detalle_facturacion_link where token_hash = p_token_hash for update;
  if v_link.id is null then raise exception 'LINK_INVALIDO'; end if;
  select * into v_row from detalle_facturacion where id = v_link.detalle_id for update;
  if v_row.id is null or v_row.estado in ('anulada', 'facturada') then raise exception 'LINK_INVALIDO'; end if;
  if v_link.revocado_en is not null or v_link.version < v_row.version then raise exception 'LINK_NUEVA_VERSION'; end if;
  if v_link.usado_en is not null then raise exception 'LINK_USADO'; end if;
  if v_link.expira_en < now() then raise exception 'LINK_VENCIDO'; end if;
  if v_row.estado <> 'enviada' then raise exception 'LINK_INVALIDO'; end if;
  if p_documento_hash is null or p_documento_hash <> v_link.documento_hash then raise exception 'DOCUMENTO_CAMBIO: el detalle cambió desde que se envió'; end if;
  if p_respuestas is null or jsonb_typeof(p_respuestas) <> 'array' then raise exception 'RESPUESTAS_INVALIDAS'; end if;

  -- las respuestas cubren EXACTAMENTE las líneas del detalle (ni una más, ni una menos, sin repetidos)
  select count(*) into v_n_lineas from facturacion_componente c where c.detalle_id = v_row.id and facturacion_componente_linea(c) and c.estado_tarifa = 'resuelta' and coalesce(c.monto_ajustado, c.monto_calculado, 0) > 0;
  select count(*), count(distinct (r->>'componente_id')) into v_n_resp, v_n_distintas from jsonb_array_elements(p_respuestas) r;
  select count(*) into v_n_fuera from jsonb_array_elements(p_respuestas) r
   where not exists (select 1 from facturacion_componente c where c.id::text = r->>'componente_id' and c.detalle_id = v_row.id and facturacion_componente_linea(c) and c.estado_tarifa = 'resuelta' and coalesce(c.monto_ajustado, c.monto_calculado, 0) > 0);
  if v_n_resp <> v_n_lineas or v_n_distintas <> v_n_lineas or v_n_fuera > 0 then raise exception 'RESPUESTAS_NO_CUBREN: % respuestas para % líneas (% fuera)', v_n_resp, v_n_lineas, v_n_fuera; end if;
  select count(*) into v_malas from jsonb_array_elements(p_respuestas) r where coalesce(r->>'decision', '') not in ('aprobado', 'correccion', 'proximo_mes', 'no_aplica');
  if v_malas > 0 then raise exception 'DECISION_INVALIDA'; end if;
  select count(*) into v_sin_nota from jsonb_array_elements(p_respuestas) r where r->>'decision' <> 'aprobado' and length(btrim(coalesce(r->>'nota', ''))) < 3;
  if v_sin_nota > 0 then raise exception 'NOTA_OBLIGATORIA: % línea(s) sin motivo', v_sin_nota; end if;
  select count(*) into v_n_no_aprobadas from jsonb_array_elements(p_respuestas) r where r->>'decision' <> 'aprobado';
  v_todas := v_n_no_aprobadas = 0;

  if v_todas then
    -- solo se firma con todo aprobado
    v_nombre := nullif(btrim(coalesce(p_firma->>'nombre', '')), '');
    v_cargo := nullif(btrim(coalesce(p_firma->>'cargo', '')), '');
    v_correo := nullif(btrim(coalesce(p_firma->>'correo', '')), '');
    v_png := p_firma->>'png';
    v_autoriza := coalesce((p_firma->>'autoriza')::boolean, false);
    if v_nombre is null or v_cargo is null or v_correo is null then raise exception 'FIRMA_INCOMPLETA: nombre, cargo y correo son obligatorios'; end if;
    if v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'FIRMA_CORREO_INVALIDO'; end if;
    if not v_autoriza then raise exception 'FIRMA_SIN_AUTORIZACION: falta la casilla de autorización'; end if;
    if v_png is null or v_png not like 'data:image/png;base64,%' or length(v_png) < 200 or length(v_png) > 280000 then raise exception 'FIRMA_PNG_INVALIDA'; end if;
  end if;

  insert into detalle_facturacion_respuesta (detalle_id, version, componente_id, decision, nota)
  select v_row.id, v_link.version, (r->>'componente_id')::uuid, r->>'decision', nullif(btrim(coalesce(r->>'nota', '')), '')
    from jsonb_array_elements(p_respuestas) r
  on conflict (detalle_id, version, componente_id) do update set decision = excluded.decision, nota = excluded.nota, updated_at = now();

  update detalle_facturacion_link set usado_en = now(), ip_respuesta = left(p_ip, 64), user_agent_respuesta = left(p_user_agent, 300) where id = v_link.id;

  if v_todas then
    update detalle_facturacion
       set estado = 'aprobada', aprobada_en = now(), aprobado_por = left(v_nombre, 200), aprobado_canal = 'link',
           respondido_en = now(), respondido_por_nombre = left(v_nombre, 200), respondido_por_cargo = left(v_cargo, 200), respondido_por_correo = left(v_correo, 200),
           firma_png = v_png, documento_hash = v_link.documento_hash, updated_at = now()
     where id = v_row.id;
  else
    update detalle_facturacion
       set estado = 'con_observaciones', respondido_en = now(),
           respondido_por_nombre = nullif(left(btrim(coalesce(p_firma->>'nombre', '')), 200), ''), respondido_por_cargo = nullif(left(btrim(coalesce(p_firma->>'cargo', '')), 200), ''), respondido_por_correo = nullif(left(btrim(coalesce(p_firma->>'correo', '')), 200), ''),
           updated_at = now()
     where id = v_row.id;
  end if;
  return jsonb_build_object('estado', case when v_todas then 'aprobada' else 'con_observaciones' end, 'observaciones', v_n_no_aprobadas, 'version', v_link.version, 'huella', v_link.documento_hash);
end
$fn$;

-- ── 6. precio especial (037): también en una prueba en proceso ─────────────────────────────────
create or replace function facturacion_componente_ajustar(p_actor text, p_componente_id uuid, p_monto_sin_iva numeric, p_motivo text, p_motivo_cliente boolean default null)
returns jsonb
language plpgsql
as $fn$
declare
  v_c         facturacion_componente%rowtype;
  v_d         detalle_facturacion%rowtype;
  v_det       uuid;
  v_motivo    text := nullif(btrim(regexp_replace(coalesce(p_motivo, ''), '\s+', ' ', 'g')), '');
  v_monto     numeric(12,2) := round(p_monto_sin_iva, 2);
  v_cliente   boolean;
  v_ant       numeric(12,2);
  v_nuevo     numeric(12,2);
  v_total_ant numeric(12,2);
  v_vivo      boolean := false;
  v_reenviar  boolean := false;
begin
  -- Orden de bloqueo igual que quitar_linea / emitir / responder: primero el detalle, después la prueba.
  select detalle_id into v_det from facturacion_componente where id = p_componente_id;
  if not found then raise exception 'PRUEBA_NO_EXISTE'; end if;
  if v_det is not null then select * into v_d from detalle_facturacion where id = v_det for update; end if;
  select * into v_c from facturacion_componente where id = p_componente_id for update;
  if v_c.detalle_id is distinct from v_det then raise exception 'PRUEBA_CAMBIO: la prueba cambió de detalle mientras tanto; recargá'; end if;

  if v_c.factura_id is not null then raise exception 'PRUEBA_FACTURADA: la prueba ya está en la factura %; el precio de una prueba facturada no se cambia', coalesce(v_c.no_factura, ''); end if;
  if exists (select 1 from paquete_consumo x where x.componente_id = v_c.id and x.revertido_en is null) then
    raise exception 'PRUEBA_CUBIERTA_POR_PAQUETE: la prueba está cubierta por un paquete prepagado y no se cobra';
  end if;
  if v_d.id is not null and v_d.estado = 'aprobada' then raise exception 'DETALLE_APROBADO: el detalle % ya está aprobado por el cliente; anulá o reabrí el detalle primero', v_d.correlativo; end if;
  if v_d.id is not null and v_d.estado = 'facturada' then raise exception 'PRUEBA_FACTURADA: el detalle % ya está facturado', v_d.correlativo; end if;
  v_vivo := v_d.id is not null and v_d.estado in ('borrador', 'enviada', 'con_observaciones');

  if p_monto_sin_iva is not null then
    if v_monto <= 0 or v_monto > 9999999 then raise exception 'MONTO_INVALIDO: el precio especial debe ser mayor a 0 (sin IVA)'; end if;
    if v_motivo is null or length(v_motivo) < 3 then raise exception 'MOTIVO_OBLIGATORIO: escribí por qué se cobra distinto a la tarifa'; end if;
    -- 048: también una prueba EN PROCESO (para poder facturarla por anticipado a un precio distinto de la tarifa)
    if v_c.situacion not in ('cobra', 'pendiente') or v_c.estado_tarifa <> 'resuelta' or coalesce(v_c.monto_calculado, 0) <= 0 then
      raise exception 'PRUEBA_SIN_TARIFA: el precio especial se pone sobre una prueba cobrable con tarifa resuelta';
    end if;
    v_cliente := coalesce(p_motivo_cliente, v_motivo ilike 'Proceso incompleto%');
  end if;

  v_ant := coalesce(v_c.monto_ajustado, v_c.monto_calculado);
  v_nuevo := coalesce(v_monto, v_c.monto_calculado);
  -- sin cambio (mismo monto, mismo motivo y misma visibilidad, o quitar un ajuste que no hay): no se registra nada
  if (p_monto_sin_iva is null and v_c.monto_ajustado is null)
     or (p_monto_sin_iva is not null and v_c.monto_ajustado = v_monto and v_c.ajuste_motivo = left(v_motivo, 300) and v_c.ajuste_motivo_cliente = v_cliente) then
    return jsonb_build_object('sin_cambio', true, 'componente', to_jsonb(v_c), 'detalle', case when v_d.id is not null then to_jsonb(v_d) end, 'reenviar', false, 'monto_anterior', v_ant, 'monto_nuevo', v_ant);
  end if;

  update facturacion_componente
     set monto_ajustado = v_monto,
         ajuste_motivo = case when v_monto is null then null else left(v_motivo, 300) end,
         ajuste_motivo_cliente = case when v_monto is null then false else v_cliente end,
         ajustado_por = case when v_monto is null then null else p_actor end,
         ajustado_en = case when v_monto is null then null else now() end,
         updated_at = now()
   where id = v_c.id;

  if v_vivo then
    v_total_ant := v_d.total;
    perform detalle_facturacion_recalcular(v_d.id);
    if v_d.estado = 'enviada' then
      -- cambió después de enviado: versión nueva y el link viejo deja de servir para aprobar. UNA sola versión nueva por
      -- reenvío: si esta versión ya nació de un ajuste posterior al último envío, los ajustes siguientes no la vuelven a subir.
      if not exists (select 1 from facturacion_componente_ajuste a where a.detalle_id = v_d.id and a.detalle_version = v_d.version and a.creado_en > coalesce(v_d.enviada_en, '-infinity'::timestamptz)) then
        update detalle_facturacion set version = version + 1, updated_at = now() where id = v_d.id;
      end if;
      update detalle_facturacion_link set revocado_en = now(), revocado_motivo = 'precio especial: el detalle cambió después de enviado'
       where detalle_id = v_d.id and revocado_en is null and usado_en is null;
      v_reenviar := true;
    end if;
    select * into v_d from detalle_facturacion where id = v_d.id;
  end if;

  insert into facturacion_componente_ajuste (componente_id, detalle_id, detalle_version, monto_tarifa, monto_anterior, monto_nuevo, quita_ajuste, motivo, motivo_cliente, total_anterior, total_nuevo, actor)
  values (v_c.id, case when v_vivo then v_d.id end, case when v_vivo then v_d.version end, v_c.monto_calculado, v_ant, v_nuevo, v_monto is null,
          left(v_motivo, 300), coalesce(v_cliente, false), case when v_vivo then v_total_ant end, case when v_vivo then v_d.total end, p_actor);

  select * into v_c from facturacion_componente where id = v_c.id;
  return jsonb_build_object('sin_cambio', false, 'componente', to_jsonb(v_c), 'detalle', case when v_vivo then to_jsonb(v_d) end, 'reenviar', v_reenviar, 'monto_anterior', v_ant, 'monto_nuevo', v_nuevo);
end
$fn$;

-- ── 7. quitar línea (029) y anular el detalle (024): borran la marca ───────────────────────────
create or replace function detalle_facturacion_quitar_linea(p_actor text, p_detalle_id uuid, p_componente_id uuid, p_motivo text default null, p_diferir_hasta date default null)
returns jsonb
language plpgsql
as $fn$
declare
  v_row detalle_facturacion%rowtype;
begin
  select * into v_row from detalle_facturacion where id = p_detalle_id for update;
  if v_row.id is null then raise exception 'DETALLE_NO_EXISTE'; end if;
  if v_row.estado not in ('borrador', 'con_observaciones') then raise exception 'DETALLE_NO_EDITABLE: solo se quitan líneas en borrador o con observaciones'; end if;
  if not exists (select 1 from facturacion_componente c where c.id = p_componente_id and c.detalle_id = p_detalle_id and c.factura_id is null) then
    raise exception 'LINEA_NO_ESTA: la prueba no está en este detalle';
  end if;
  update facturacion_componente
     set detalle_id = null, diferida_hasta = coalesce(p_diferir_hasta, diferida_hasta),
         anticipada_en = null, anticipada_por = null, anticipada_motivo = null,   -- 048: fuera del detalle deja de ser anticipada
         updated_at = now()
   where id = p_componente_id;
  -- queda la nota del cliente y el motivo de Golden en la respuesta de la versión vigente (si existe)
  update detalle_facturacion_respuesta
     set respuesta_golden = coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), respuesta_golden), respondida_por = p_actor, updated_at = now()
   where detalle_id = p_detalle_id and version = v_row.version and componente_id = p_componente_id;
  perform detalle_facturacion_recalcular(p_detalle_id);
  select * into v_row from detalle_facturacion where id = p_detalle_id;
  return to_jsonb(v_row);
end
$fn$;

create or replace function detalle_facturacion_anular(p_actor text, p_id uuid, p_motivo text default null)
returns jsonb
language plpgsql
as $fn$
declare
  v_row detalle_facturacion%rowtype;
begin
  select * into v_row from detalle_facturacion where id = p_id for update;
  if v_row.id is null then raise exception 'DETALLE_NO_EXISTE'; end if;
  if v_row.estado = 'facturada' then raise exception 'DETALLE_FACTURADO: un detalle facturado no se anula (anulá la factura)'; end if;
  if v_row.estado = 'anulada' then return to_jsonb(v_row); end if;
  update facturacion_componente set detalle_id = null, anticipada_en = null, anticipada_por = null, anticipada_motivo = null, updated_at = now() where detalle_id = p_id and factura_id is null;   -- 048: sin detalle no hay anticipo
  update facturacion_expediente set detalle_id = null, updated_at = now() where detalle_id = p_id;
  update detalle_facturacion
     set estado = 'anulada', anulada_en = now(), anulada_por = p_actor, motivo_anulacion = nullif(btrim(coalesce(p_motivo, '')), ''), updated_at = now()
   where id = p_id;
  select * into v_row from detalle_facturacion where id = p_id;
  return to_jsonb(v_row);
end
$fn$;

-- ── 8. emitir (034) y cerrar parciales (034) ───────────────────────────────────────────────────
create or replace function facturacion_agenda_emitir(p_actor text, p_factura jsonb, p_lineas jsonb, p_detalle jsonb)
returns jsonb
language plpgsql
as $fn$
declare
  v_nf        text := btrim(coalesce(p_factura->>'no_factura', ''), E' \t\r\n' || chr(160));
  v_cliente   uuid := (p_factura->>'cliente_id')::uuid;
  v_fecha     date := (p_factura->>'fecha_emision')::date;
  v_wb        text := coalesce(nullif(p_factura->>'writeback_estado', ''), 'pendiente');
  v_cids      uuid[];
  v_exps      uuid[];
  v_principal uuid;
  v_app       text;
  v_n         integer;
  v_completos integer := 0;
  l           jsonb;
  d           jsonb;
  x           record;
begin
  if v_nf = '' then raise exception 'FACTURA_SIN_NUMERO'; end if;
  if v_cliente is null then raise exception 'FACTURA_SIN_CLIENTE'; end if;
  if v_fecha is null then raise exception 'FACTURA_SIN_FECHA'; end if;
  if p_lineas is null or jsonb_array_length(p_lineas) = 0 then raise exception 'FACTURA_SIN_LINEAS'; end if;
  if p_detalle is null or jsonb_array_length(p_detalle) = 0 then raise exception 'FACTURA_SIN_EXPEDIENTES'; end if;
  if exists (select 1 from facturas_clientes where no_factura = v_nf) then
    raise exception 'FACTURA_DUPLICADA: la factura % ya existe', v_nf;
  end if;

  select array_agg(distinct (y->>'componente_id')::uuid) into v_cids from jsonb_array_elements(p_detalle) y;
  select count(*) into v_n from facturacion_componente c where c.id = any(v_cids);
  if v_n <> cardinality(v_cids) then raise exception 'EXPEDIENTE_DESCONOCIDO'; end if;
  if exists (select 1 from paquete_consumo pc where pc.componente_id = any(v_cids) and pc.revertido_en is null) then
    raise exception 'PRUEBA_CUBIERTA_POR_PAQUETE: alguna prueba ya está cubierta por un paquete prepagado y no se vuelve a facturar';
  end if;
  if exists (
    select 1 from facturacion_componente c join facturacion_expediente e on e.id = c.expediente_id
     where c.id = any(v_cids)
       -- 048: una prueba pendiente entra solo si está marcada como anticipada (y su expediente no está cancelado)
       and (not facturacion_componente_linea(c) or c.estado_tarifa <> 'resuelta' or c.factura_id is not null or e.eliminado
            or not (facturacion_servicio_por_estado(c.servicio) or (e.terminado and not e.cancelado) or (c.anticipada_en is not null and not e.cancelado)))
  ) then
    raise exception 'EXPEDIENTE_NO_FACTURABLE: alguna prueba no tiene resultado cobrable, no está resuelta o ya tiene factura';
  end if;
  select array_agg(distinct expediente_id) into v_exps from facturacion_componente where id = any(v_cids);

  for l in select * from jsonb_array_elements(p_lineas) loop
    insert into facturas_clientes (airtable_id, no_factura, cliente_id, centro_costo_id, fecha_emision, total, iva, subtotal, estado)
    values (l->>'airtable_id', v_nf, v_cliente, (l->>'centro_costo_id')::uuid, v_fecha,
            (l->>'total')::numeric, (l->>'iva')::numeric, (l->>'subtotal')::numeric, 'EMITIDA');
  end loop;

  select id, airtable_id into v_principal, v_app
    from facturas_clientes where no_factura = v_nf
   order by total desc, created_at asc limit 1;

  for d in select * from jsonb_array_elements(p_detalle) loop
    insert into factura_detalle_expediente (factura_id, no_factura, expediente_id, id_externo, fuente, tipo_prueba, categoria, territorio, monto, centro_costo_id, persona, componente_id, resultado)
    select v_principal, v_nf, e.id, e.id_externo, 'agenda', d->>'tipo_prueba', d->>'categoria', d->>'territorio',
           (d->>'monto')::numeric, nullif(d->>'centro_costo_id', '')::uuid, e.persona, c.id, nullif(d->>'resultado', '')
      from facturacion_componente c join facturacion_expediente e on e.id = c.expediente_id
     where c.id = (d->>'componente_id')::uuid;
  end loop;

  update facturacion_componente
     set factura_id = v_principal, no_factura = v_nf, facturado_en = now(), facturado_por = p_actor, updated_at = now()
   where id = any(v_cids);

  for x in select e.id,
                  not exists (select 1 from facturacion_componente c where c.expediente_id = e.id and c.situacion = 'cobra' and c.factura_id is null and not paquete_componente_cubierto(c.id)) as sin_cobrables,
                  not exists (select 1 from facturacion_componente c where c.expediente_id = e.id and c.situacion = 'pendiente' and c.factura_id is null) as sin_pendientes   /* 048: una anticipada ya facturada no deja el expediente «parcial» */,
                  (select string_agg(c.servicio || ' (' || c.situacion || ')', ', ' order by c.servicio) from facturacion_componente c where c.expediente_id = e.id and c.factura_id is null and c.situacion <> 'no_cobra' and not paquete_componente_cubierto(c.id)) as faltan
             from facturacion_expediente e where e.id = any(v_exps)
  loop
    if x.sin_cobrables and x.sin_pendientes then
      update facturacion_expediente
         set factura_id = v_principal, factura_app_id = v_app, no_factura = v_nf, facturado_en = now(), facturado_por = p_actor,
             writeback_estado = v_wb, writeback_detalle = null, writeback_en = null, detalle_id = null, updated_at = now()
       where id = x.id;
      v_completos := v_completos + 1;
    else
      update facturacion_expediente
         set no_factura = v_nf, factura_app_id = v_app, writeback_estado = 'parcial',
             writeback_detalle = ('Cobro parcial: facturada una prueba; falta ' || coalesce(x.faltan, '') || '. No se escribe a la Agenda hasta completar.'),
             writeback_en = now(), updated_at = now()
       where id = x.id;
    end if;
  end loop;

  return jsonb_build_object('factura_id', v_principal, 'factura_app_id', v_app, 'no_factura', v_nf,
                            'lineas', jsonb_array_length(p_lineas), 'expedientes', cardinality(v_exps), 'pruebas', cardinality(v_cids), 'completos', v_completos);
end
$fn$;

create or replace function facturacion_agenda_cerrar_parciales(p_fuente text default 'agenda')
returns jsonb
language plpgsql
as $fn$
declare
  x        record;
  v_out    jsonb := '[]'::jsonb;
  v_token  text;
begin
  for x in
    select e.id, e.id_externo,
           exists (select 1 from facturacion_componente c where c.expediente_id = e.id and c.factura_id is not null) as con_factura
      from facturacion_expediente e
     where e.fuente = p_fuente and e.factura_id is null and not e.eliminado
       and (e.writeback_estado = 'parcial'
            or (coalesce(e.writeback_estado, '') not in ('confirmado', 'omitido', 'pendiente', 'conflicto', 'error')
                and exists (select 1 from facturacion_componente c join paquete_consumo pc on pc.componente_id = c.id and pc.revertido_en is null where c.expediente_id = e.id)))
       and not exists (select 1 from facturacion_componente c where c.expediente_id = e.id and c.situacion = 'cobra' and c.factura_id is null and not paquete_componente_cubierto(c.id))
       and not exists (select 1 from facturacion_componente c where c.expediente_id = e.id and c.situacion = 'pendiente' and c.factura_id is null)   -- 048
       and exists (select 1 from facturacion_componente c where c.expediente_id = e.id and (c.factura_id is not null or paquete_componente_cubierto(c.id)))
  loop
    if x.con_factura then
      update facturacion_expediente e
         set factura_id = u.factura_id, factura_app_id = f.airtable_id, no_factura = u.no_factura, facturado_en = u.facturado_en, facturado_por = u.facturado_por,
             writeback_estado = 'pendiente', writeback_detalle = 'Expediente completo: se escribe a la Agenda con todas sus facturas.', writeback_en = now(), updated_at = now()
        from (select c.factura_id, c.no_factura, c.facturado_en, c.facturado_por from facturacion_componente c where c.expediente_id = x.id and c.factura_id is not null order by c.facturado_en desc nulls last limit 1) u
        left join facturas_clientes f on f.id = u.factura_id
       where e.id = x.id;
    else
      -- 034: todo cubierto por paquete: el número del anticipo del paquete (de la prueba cubierta más vieja)
      select paquete_token(p) into v_token
        from facturacion_componente c join paquete_consumo pc on pc.componente_id = c.id and pc.revertido_en is null
        join paquete_linea l on l.id = pc.paquete_linea_id join paquete p on p.id = l.paquete_id
       where c.expediente_id = x.id order by pc.fecha, pc.id limit 1;
      update facturacion_expediente
         set no_factura = v_token, factura_app_id = null, facturado_en = now(), facturado_por = 'paquete',
             writeback_estado = 'pendiente', writeback_detalle = 'Expediente cubierto por el paquete prepagado ' || v_token || ': se escribe a la Agenda como FACTURADO.', writeback_en = now(), updated_at = now()
       where id = x.id;
    end if;
    v_out := v_out || jsonb_build_object('id_externo', x.id_externo, 'no_factura', (select no_factura from facturacion_expediente where id = x.id));
  end loop;
  return v_out;
end
$fn$;

-- ── 9. liberar la factura (044): borra la marca ────────────────────────────────────────────────
create or replace function facturacion_agenda_liberar_factura(p_actor text, p_no_factura text, p_motivo text default null, p_fuente text default 'agenda')
returns jsonb
language plpgsql
as $fn$
declare
  v_nf        text := btrim(coalesce(p_no_factura, ''), E' \t\r\n' || chr(160));
  v_actor     text := coalesce(nullif(btrim(coalesce(p_actor, '')), ''), 'sistema');
  v_motivo    text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_ahora     timestamptz := now();
  v_lineas    integer;
  v_vivas     integer;
  v_refact    boolean;
  v_estado    text;
  v_verbo     text;
  v_cliente   uuid;
  v_dids      uuid[];
  v_cids      uuid[];
  v_eids      uuid[];
  v_monto     numeric := 0;
  v_consumos  integer := 0;
  v_cerrados  integer := 0;
  v_no_req    integer := 0;
  v_dets      jsonb := '[]'::jsonb;
  v_avisar    jsonb := '[]'::jsonb;
  v_req       boolean;
  v_pago      boolean;
  v_enviado   boolean;
  v_cerrar    boolean;
  x           record;
  o           record;
  dd          record;
begin
  if v_nf = '' then raise exception 'FACTURA_SIN_NUMERO'; end if;
  select count(*),
         count(*) filter (where upper(btrim(coalesce(f.estado, ''))) not in ('ANULADO', 'ANULADA', 'REFACTURADO', 'REFACTURADA')),
         coalesce(bool_or(upper(btrim(coalesce(f.estado, ''))) like 'REFACTURAD%'), false),
         (array_agg(f.cliente_id) filter (where f.cliente_id is not null))[1]
    into v_lineas, v_vivas, v_refact, v_cliente
    from facturas_clientes f where f.no_factura = v_nf;
  if v_lineas = 0 then raise exception 'FACTURA_NO_EXISTE: la factura % no existe', v_nf; end if;
  if v_vivas > 0 then raise exception 'FACTURA_VIVA: la factura % no está anulada ni refacturada; sus procesos no se liberan', v_nf; end if;
  v_estado := case when v_refact then 'REFACTURADO' else 'ANULADO' end;
  v_verbo  := case when v_refact then 'refacturación' else 'anulación' end;

  -- a) bloqueo: detalles → pruebas
  select coalesce(array_agg(s.id), array[]::uuid[]) into v_dids
    from (select d.id from detalle_facturacion d
           where d.fuente = p_fuente
             and (d.no_factura = v_nf or d.id in (select c.detalle_id from facturacion_componente c where c.fuente = p_fuente and c.no_factura = v_nf and c.detalle_id is not null))
           order by d.id for update of d) s;
  select coalesce(array_agg(s.id), array[]::uuid[]) into v_cids
    from (select c.id from facturacion_componente c where c.fuente = p_fuente and c.no_factura = v_nf order by c.id for update of c) s;
  select coalesce(array_agg(distinct s.id), array[]::uuid[]) into v_eids
    from (select c.expediente_id as id from facturacion_componente c where c.id = any(v_cids)
          union
          select e.id from facturacion_expediente e where e.fuente = p_fuente and e.no_factura = v_nf) s;

  select coalesce(sum(h.monto), 0) into v_monto from factura_detalle_expediente h where h.no_factura = v_nf and h.liberado_en is null;

  -- b) paquete (034/036): un consumo vigente de estas pruebas se revierte (la unidad vuelve al paquete; la fila se conserva)
  with rev as (
    update paquete_consumo pc
       set revertido_en = v_ahora, motivo_reversion = v_verbo || ' de la factura ' || v_nf
     where pc.componente_id = any(v_cids) and pc.revertido_en is null
    returning 1
  ) select count(*) into v_consumos from rev;

  -- c) renglones de la factura: histórico (no se borran)
  update factura_detalle_expediente
     set liberado_en = v_ahora, liberado_por = v_actor, componente_id_liberado = coalesce(componente_id, componente_id_liberado), componente_id = null
   where no_factura = v_nf and liberado_en is null;

  -- d) pruebas: sin factura y sin detalle. monto_ajustado (037) se conserva: es un acuerdo de precio, no depende de la factura.
  update facturacion_componente
     set factura_id = null, no_factura = null, facturado_en = null, facturado_por = null, detalle_id = null,
         anticipada_en = null, anticipada_por = null, anticipada_motivo = null,   -- 048: sin factura deja de ser anticipada (si sigue en curso, vuelve a «En proceso»)
         updated_at = v_ahora
   where id = any(v_cids);

  -- e) expedientes
  for x in select e.* from facturacion_expediente e where e.id = any(v_eids) order by e.id for update of e loop
    -- ¿le queda otra factura viva en otra prueba? (cobro en dos facturas: «F-123 / F-140»)
    select c.no_factura, f.airtable_id into o
      from facturacion_componente c left join facturas_clientes f on f.id = c.factura_id
     where c.expediente_id = x.id and c.factura_id is not null
     order by c.facturado_en desc nulls last limit 1;
    -- Hay que avisarle a la Agenda solo si ella lo tiene fuera de «pendiente» por esta factura (lo escribimos nosotros o trae este número).
    v_req := not x.eliminado
             and not facturacion_agenda_cobro_pendiente(x.status_cobro_externo, x.estatus_pago_externo)
             and (x.writeback_estado = 'confirmado' or position(v_nf in coalesce(x.numero_factura_externo, '')) > 0);
    v_pago := v_req and coalesce(x.cobro_writeback_estado, '') = 'confirmado';   -- el PAGADO lo empujó financiero al cobrar esta factura
    update facturacion_expediente
       set factura_id = null,
           no_factura = o.no_factura,
           factura_app_id = o.airtable_id,
           facturado_en = null, facturado_por = null,
           writeback_estado = case when o.no_factura is not null then 'parcial' else null end,
           writeback_detalle = case when o.no_factura is not null then 'Cobro parcial: se liberó la factura ' || v_nf || ' (' || v_verbo || '); sigue facturada una prueba en ' || o.no_factura || '. No se escribe a la Agenda hasta completar.' else null end,
           writeback_en = case when o.no_factura is not null then v_ahora else null end,
           detalle_id = case when detalle_id = any(v_dids) then null else detalle_id end,
           liberado_de = v_nf, liberado_en = v_ahora, liberado_por = v_actor,
           liberacion_estado = case when v_req then 'pendiente' else 'no_requiere' end,
           liberacion_detalle = case when v_req then 'Falta avisarle a la Agenda que el cobro volvió a PENDIENTE.'
                                     when facturacion_agenda_cobro_pendiente(x.status_cobro_externo, x.estatus_pago_externo) then 'La Agenda ya lo tenía pendiente: no hay nada que avisar.'
                                     when x.eliminado then 'El expediente está eliminado en la Agenda.'
                                     else 'La Agenda lo tiene «' || coalesce(x.status_cobro_externo, '') || coalesce(' / ' || x.estatus_pago_externo, '') || '» por algo ajeno a esta factura: no se toca. Revisalo en la Agenda.' end,
           liberacion_en = v_ahora,
           status_cobro_externo = case when v_req then 'PENDIENTE' else status_cobro_externo end,
           numero_factura_externo = case when v_req then null else numero_factura_externo end,
           fecha_factura_externo = case when v_req then null else fecha_factura_externo end,
           estatus_pago_externo = case when v_pago then 'NO PAGADO' else estatus_pago_externo end,
           cobro_writeback_estado = case when v_req then null else cobro_writeback_estado end,
           cobro_writeback_detalle = case when v_req then null else cobro_writeback_detalle end,
           cobro_writeback_en = case when v_req then null else cobro_writeback_en end,
           -- el espejo crudo también: re-resolver vuelve a clasificar desde `raw` y no debe devolverlo a FACTURADO
           raw = case when v_req and jsonb_typeof(raw) = 'object'
                      then jsonb_set(raw, '{cobro}',
                             coalesce(nullif(raw->'cobro', 'null'::jsonb), '{}'::jsonb)
                             || jsonb_build_object('statusCobro', 'PENDIENTE', 'numeroFactura', null, 'fechaFactura', null)
                             || case when v_pago then jsonb_build_object('estatusPago', 'NO PAGADO') else '{}'::jsonb end)
                      else raw end,
           updated_at = v_ahora
     where id = x.id;
    if v_req then v_avisar := v_avisar || to_jsonb(x.id_externo); else v_no_req := v_no_req + 1; end if;
  end loop;

  -- f) detalles: si TODAS sus pruebas quedaron liberadas, se cierra («anulado por factura N»). No se borra.
  for dd in select d.* from detalle_facturacion d where d.id = any(v_dids) order by d.created_at loop
    v_cerrar := dd.estado not in ('anulada', 'anulada_por_factura')
                and not exists (select 1 from facturacion_componente c where c.detalle_id = dd.id);
    v_enviado := dd.enviada_en is not null
                 or exists (select 1 from detalle_facturacion_envio ev where ev.detalle_id = dd.id and ev.tipo = 'envio')
                 or exists (select 1 from detalle_facturacion_link lk where lk.detalle_id = dd.id);
    if v_cerrar then
      update detalle_facturacion
         set estado = 'anulada_por_factura', anulada_en = v_ahora, anulada_por = v_actor, anulada_por_factura = v_nf,
             motivo_anulacion = 'Cerrado por ' || v_verbo || ' de la factura ' || v_nf || coalesce(' · ' || v_motivo, ''),
             updated_at = v_ahora
       where id = dd.id;
      update detalle_facturacion_link set revocado_en = v_ahora where detalle_id = dd.id and revocado_en is null and usado_en is null;
      v_cerrados := v_cerrados + 1;
    end if;
    v_dets := v_dets || jsonb_build_object(
      'id', dd.id, 'correlativo', dd.correlativo, 'estado_anterior', dd.estado, 'cerrado', v_cerrar,
      'enviado_al_cliente', v_enviado, 'aprobado_por', dd.aprobado_por, 'aprobada_en', dd.aprobada_en,
      'total', dd.total, 'pruebas', dd.pruebas);
  end loop;

  return jsonb_build_object(
    'no_factura', v_nf, 'estado_factura', v_estado, 'cliente_id', v_cliente,
    'pruebas', cardinality(v_cids), 'expedientes', cardinality(v_eids), 'monto', v_monto,
    'detalles', v_dets, 'detalles_cerrados', v_cerrados, 'consumos_revertidos', v_consumos,
    'avisar', v_avisar, 'no_requiere', v_no_req,
    'nits', (select coalesce(jsonb_agg(distinct e.nit_resuelto), '[]'::jsonb) from facturacion_expediente e where e.id = any(v_eids) and e.nit_resuelto is not null),
    'liberado_en', v_ahora);
end
$fn$;

-- ── 10. sincronización (025): la anticipada facturada sigue su avance ──────────────────────────
create or replace function facturacion_componentes_sincronizar(p_fuente text, p_items jsonb)
returns integer
language plpgsql
as $fn$
declare
  it      jsonb;
  c       jsonb;
  v_exp   uuid;
  v_ids   text[];
  n       integer := 0;
begin
  if p_items is null then return 0; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    select id into v_exp from facturacion_expediente where fuente = p_fuente and id_externo = it->>'id_externo';
    if v_exp is null then continue; end if;
    v_ids := array[]::text[];
    for c in select * from jsonb_array_elements(coalesce(it->'componentes', '[]'::jsonb)) loop
      v_ids := v_ids || (c->>'servicio');
      insert into facturacion_componente (expediente_id, fuente, id_externo, servicio, estado_prueba, situacion, motivo, categoria, territorio, monto_calculado, estado_tarifa, detalle_tarifa, tarifario_id, aprobada, fecha_resultado, fecha_resultado_fuente)
      values (v_exp, p_fuente, it->>'id_externo', c->>'servicio', nullif(c->>'estado_prueba', ''), coalesce(c->>'situacion', 'pendiente'), nullif(c->>'motivo', ''),
              nullif(c->>'categoria', ''), nullif(c->>'territorio', ''), (c->>'monto_calculado')::numeric, coalesce(c->>'estado_tarifa', 'sin_tarifa'), nullif(c->>'detalle_tarifa', ''),
              nullif(c->>'tarifario_id', '')::uuid, (c->>'aprobada')::boolean,
              case when coalesce(c->>'situacion', 'pendiente') in ('cobra', 'no_cobra') then nullif(c->>'fecha_resultado', '')::timestamptz end,
              case when coalesce(c->>'situacion', 'pendiente') in ('cobra', 'no_cobra') then coalesce(nullif(c->>'fecha_resultado_fuente', ''), 'sin_dato') end)
      on conflict (expediente_id, servicio) do update
        set estado_prueba = excluded.estado_prueba, situacion = excluded.situacion, motivo = excluded.motivo, categoria = excluded.categoria, territorio = excluded.territorio,
            monto_calculado = excluded.monto_calculado, estado_tarifa = excluded.estado_tarifa, detalle_tarifa = excluded.detalle_tarifa, tarifario_id = excluded.tarifario_id, aprobada = excluded.aprobada,
            id_externo = excluded.id_externo, updated_at = now(),
            fecha_resultado = case
              when c->>'fecha_resultado_fuente' = 'agenda' and nullif(c->>'fecha_resultado', '') is not null then (c->>'fecha_resultado')::timestamptz
              when facturacion_componente.fecha_resultado is not null then facturacion_componente.fecha_resultado
              when excluded.situacion in ('cobra', 'no_cobra') and (facturacion_componente.fecha_resultado_fuente is null or facturacion_componente.situacion = 'pendiente') then nullif(c->>'fecha_resultado', '')::timestamptz
              else facturacion_componente.fecha_resultado end,
            fecha_resultado_fuente = case
              when c->>'fecha_resultado_fuente' = 'agenda' and nullif(c->>'fecha_resultado', '') is not null then 'agenda'
              when facturacion_componente.fecha_resultado is not null then facturacion_componente.fecha_resultado_fuente
              when excluded.situacion in ('cobra', 'no_cobra') and (facturacion_componente.fecha_resultado_fuente is null or facturacion_componente.situacion = 'pendiente') then coalesce(nullif(c->>'fecha_resultado_fuente', ''), 'sin_dato')
              else facturacion_componente.fecha_resultado_fuente end
        where facturacion_componente.factura_id is null;
      -- 048: una prueba facturada POR ANTICIPADO sigue su avance: estado, situación y motivo (y la fecha de resultado al
      -- terminar). Nunca el precio, el detalle ni la factura: por eso no vuelve a la cola.
      update facturacion_componente x
         set estado_prueba = nullif(c->>'estado_prueba', ''), situacion = coalesce(c->>'situacion', 'pendiente'), motivo = nullif(c->>'motivo', ''),
             fecha_resultado = case when x.fecha_resultado is null and x.situacion = 'pendiente' and coalesce(c->>'situacion', 'pendiente') in ('cobra', 'no_cobra')
                                    then nullif(c->>'fecha_resultado', '')::timestamptz else x.fecha_resultado end,
             fecha_resultado_fuente = case when x.fecha_resultado is null and x.situacion = 'pendiente' and coalesce(c->>'situacion', 'pendiente') in ('cobra', 'no_cobra')
                                           then coalesce(nullif(c->>'fecha_resultado_fuente', ''), 'sin_dato') else x.fecha_resultado_fuente end,
             updated_at = now()
       where x.expediente_id = v_exp and x.servicio = c->>'servicio' and x.factura_id is not null and x.anticipada_en is not null
         and (x.situacion is distinct from coalesce(c->>'situacion', 'pendiente') or x.estado_prueba is distinct from nullif(c->>'estado_prueba', '') or x.motivo is distinct from nullif(c->>'motivo', ''));
      -- Una prueba ya facturada no se toca… salvo para recibir la fecha REAL de la Agenda.
      if c->>'fecha_resultado_fuente' = 'agenda' and nullif(c->>'fecha_resultado', '') is not null then
        update facturacion_componente x
           set fecha_resultado = (c->>'fecha_resultado')::timestamptz, fecha_resultado_fuente = 'agenda', updated_at = now()
         where x.expediente_id = v_exp and x.servicio = c->>'servicio' and x.factura_id is not null
           and (x.fecha_resultado_fuente is distinct from 'agenda' or x.fecha_resultado is distinct from (c->>'fecha_resultado')::timestamptz);
      end if;
      n := n + 1;
    end loop;
    -- Las pruebas que ya no están en la fila (la Agenda cambió el servicio) no se borran: quedan 'no_cobra' con el motivo, salvo que estén reservadas o facturadas.
    update facturacion_componente x
       set situacion = 'no_cobra', motivo = 'ya no aplica: la Agenda cambió el servicio del expediente', updated_at = now()
     where x.expediente_id = v_exp and not (x.servicio = any(v_ids)) and x.situacion <> 'no_cobra'
       and ((x.factura_id is null and x.detalle_id is null)
            or (x.factura_id is not null and x.anticipada_en is not null));   -- 048: una anticipada facturada cuyo servicio desapareció → «Anticipadas sin resultado»
  end loop;
  return n;
end
$fn$;

-- ── 11. ayuda ──────────────────────────────────────────────────────────────────────────────────
insert into ayuda (airtable_id, titulo, slug, categoria, descripcion_corta, contenido, orden, activo, tags_contextuales)
values ('sbw-ayuda-facturar-por-anticipado', 'Facturar por anticipado — pruebas que todavía no terminan', 'facturar-por-anticipado', 'Facturación',
  'Para quien factura: cuándo meter en el detalle una prueba en proceso, qué pasa cuando termina, qué pasa si no termina y en qué se diferencia de un paquete prepagado.',
  $md$## Qué es

**Facturar por anticipado** es meter en un detalle de facturación una prueba que **todavía no tiene resultado** (está agendada o en proceso en la Agenda). Se factura hoy, junto con las que ya terminaron, y **no se vuelve a facturar** cuando termine.

## Cuándo usarlo

- **Cierre de año o de presupuesto:** el cliente necesita que se le facture ahora todo lo que tiene en curso.
- **A solicitud del cliente**, por escrito. El motivo es obligatorio y queda guardado en cada prueba, con quién la anticipó y cuándo.

No es la forma normal de facturar: lo normal sigue siendo facturar la prueba cuando tiene resultado.

## Cómo se hace

1. Entrá a **Por facturar** y abrí el cliente.
2. Marcá las pruebas terminadas como siempre. En cada prueba **en proceso** que tenga precio aparece una casilla aparte: **«Facturar por anticipado»**. Marcá las que el cliente pidió.
3. Tocá **Generar detalle**. El sistema te avisa cuántas pruebas todavía no terminan y te pide el **motivo** (viene sugerido «A solicitud del cliente, cierre de año»).
4. El detalle sigue el camino de siempre: se envía, el cliente lo aprueba y se emite la factura.

Una prueba **sin precio** no se puede anticipar: primero hay que resolver su tarifa. Si el precio acordado es distinto al de la tarifa, usá **«Precio especial»** en la línea antes de armar el detalle.

Para sacar una prueba anticipada de un detalle en borrador, quitá la línea: vuelve a *En proceso* y deja de estar marcada.

## Cómo lo ve el cliente

En el detalle (pantalla, PDF y el enlace que aprueba el cliente) la línea sale con su **estado real** («En proceso», «Agendado») y la marca **«Anticipado»**. Al pie va la nota: *«Procesos en curso facturados por anticipado a solicitud del cliente. Se completarán en las fechas programadas y no se volverán a facturar.»* Los totales incluyen las anticipadas.

## Qué pasa cuando la prueba termina

Nada que hacer. La Agenda actualiza su resultado y su fecha, pero la prueba **ya tiene factura**: no vuelve a *Por facturar* ni cuenta como *En proceso*. En la Agenda el cobro queda como FACTURADO desde el día en que se emitió; eso es el estado del **cobro** y no cambia el avance del proceso.

## Qué pasa si no termina

Si una prueba que ya se facturó por anticipado queda en **desiste, no se presentó o cancelado**, aparece en *Por facturar* en el aviso **«Anticipadas sin resultado»**, con su número de factura. Es solo un aviso: el sistema **no crea ningún documento**. Ahí se decide con el cliente si corresponde una nota de crédito o si se reprograma.

Si la factura se anula o se refactura, sus pruebas se liberan como siempre: la que sigue en curso vuelve a *En proceso* sin la marca.

## Diferencia con un paquete prepagado

| | Anticipo | Paquete prepagado |
|---|---|---|
| Qué se factura | Personas **con nombre** que ya están en la Agenda | **N pruebas futuras** sin nombre |
| Cuándo se usa | El cliente quiere facturar lo que ya está en curso | El cliente compra por adelantado para ir consumiendo |
| Qué pasa después | Cada prueba ya quedó facturada; al terminar no se toca | Cada prueba que termina descuenta una unidad del paquete |

Si las personas ya están agendadas, usá el **anticipo**. Si el cliente compra pruebas que todavía no pidió, usá un **paquete**.$md$,
  53, true, 'anticipado, anticipo, cierre de año, por-facturar, detalle, modulo-facturacion, en proceso')
on conflict (slug) do nothing;

update ayuda
   set contenido = contenido || E'\n\n**Facturar por anticipado:** si el cliente pide que se le facture hoy una prueba que todavía no termina (cierre de año), marcá la casilla *Facturar por anticipado* de esa prueba en proceso. Ver el artículo *Facturar por anticipado*.',
       updated_at = now()
 where slug = 'detalle-de-facturacion-armar-el-corte' and contenido not like '%**Facturar por anticipado:**%';
