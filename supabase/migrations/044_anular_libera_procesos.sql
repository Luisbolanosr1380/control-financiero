-- 044 · ANULAR O REFACTURAR UNA FACTURA LIBERA SU DETALLE
--
-- Problema: al anular o refacturar una factura de la Agenda solo cambiaba facturas_clientes.estado. Las pruebas
-- (facturacion_componente) y los expedientes seguían con factura_id / no_factura / detalle_id, el detalle seguía
-- «facturada» y la Agenda seguía diciendo FACTURADO: los procesos no volvían a Por facturar.
--
-- Decisión del CFO (14-dic-2026): SIEMPRE se libera el detalle. No se re-amarra el detalle viejo a la factura nueva:
-- se cierra, los procesos vuelven a la cola y se arma un detalle NUEVO. Igual para «Anular» y para «Refacturar».
--
-- Qué hace:
--  1. detalle_facturacion: estado nuevo 'anulada_por_factura' (+ anulada_por_factura = el número que lo cerró). El detalle
--     no se borra: conserva quién lo aprobó, su factura y sus envíos.
--  2. facturacion_expediente: liberado_de / liberado_en / liberado_por y el estado del AVISO a la Agenda
--     (liberacion_estado: pendiente → confirmado / conflicto / error / omitido; no_requiere = la Agenda ya lo tenía pendiente).
--  3. factura_detalle_expediente: liberado_en / liberado_por. Los renglones quedan como HISTÓRICO de la factura anulada
--     (no se borran); su componente_id pasa a componente_id_liberado para que la factura nueva sea la única ligada a la prueba
--     (producción 025–040 lee «el renglón de la prueba» por componente_id).
--  4. cobranza_evento: tipos nuevos factura_anulada / factura_refacturada.
--  5. app_config: avisos_anulacion_factura = lista de correos que reciben el aviso (vacía = los admins).
--  6. facturacion_agenda_liberar_factura(p_actor, p_no_factura, p_motivo): TODO en una transacción. Exige que la factura
--     ya esté ANULADO / REFACTURADO (todas sus líneas). Idempotente: una segunda llamada no encuentra nada que liberar.
--  7. detalle_link_abrir: el link público de un detalle cerrado por anulación responde 'reemplazado' (sin contenido ni montos).
--  8. Ayuda.
--
-- No toca: la regla de cola (facturacion_componente_en_cola), el tarifario, la regla FEL (030), los intermediarios
-- (040/041), el precio especial (037: monto_ajustado se CONSERVA) ni los cobros (la anulación sigue bloqueada con cobros activos).
-- RLS sin cambios (tablas existentes); la RPC solo la ejecuta service_role. Idempotente; sin drop de tablas / funciones,
-- sin truncate, sin delete, sin begin / commit.

-- ── 1. detalle: estado «anulado por factura» ───────────────────────────────────────────────────
alter table detalle_facturacion add column if not exists anulada_por_factura text;
comment on column detalle_facturacion.anulada_por_factura is '044: número de la factura cuya anulación / refacturación cerró este detalle (estado anulada_por_factura).';
alter table detalle_facturacion drop constraint if exists detalle_facturacion_estado_check;
alter table detalle_facturacion add constraint detalle_facturacion_estado_check
  check (estado in ('borrador', 'enviada', 'con_observaciones', 'aprobada', 'facturada', 'anulada', 'anulada_por_factura'));

-- ── 2. expediente: de qué factura se liberó y cómo va el aviso a la Agenda ─────────────────────
alter table facturacion_expediente add column if not exists liberado_de text;
alter table facturacion_expediente add column if not exists liberado_en timestamptz;
alter table facturacion_expediente add column if not exists liberado_por text;
alter table facturacion_expediente add column if not exists liberacion_estado text;
alter table facturacion_expediente add column if not exists liberacion_detalle text;
alter table facturacion_expediente add column if not exists liberacion_en timestamptz;
alter table facturacion_expediente drop constraint if exists facturacion_expediente_liberacion_estado_check;
alter table facturacion_expediente add constraint facturacion_expediente_liberacion_estado_check
  check (liberacion_estado is null or liberacion_estado in ('pendiente', 'confirmado', 'conflicto', 'error', 'omitido', 'no_requiere'));
comment on column facturacion_expediente.liberado_de is '044: última factura anulada / refacturada de la que se liberó este expediente.';
comment on column facturacion_expediente.liberacion_estado is '044: aviso a la Agenda de que el cobro volvió a PENDIENTE: pendiente (falta enviar), confirmado, conflicto (409), error, omitido (sin llave o FACTURAR_WRITEBACK apagado), no_requiere (la Agenda ya lo tenía pendiente).';
create index if not exists idx_fact_exp_liberado_de on facturacion_expediente (liberado_de) where liberado_de is not null;

-- ── 3. renglones de la factura: histórico ──────────────────────────────────────────────────────
alter table factura_detalle_expediente add column if not exists liberado_en timestamptz;
alter table factura_detalle_expediente add column if not exists liberado_por text;
alter table factura_detalle_expediente add column if not exists componente_id_liberado uuid;
comment on column factura_detalle_expediente.liberado_en is '044: la factura se anuló / refacturó y este renglón quedó como histórico (la prueba volvió a Por facturar).';
comment on column factura_detalle_expediente.componente_id_liberado is '044: la prueba que cubría el renglón antes de liberarse (componente_id queda en null para que solo la factura vigente esté ligada a la prueba).';

-- ── 4. bitácora de cobranza: eventos de anulación ──────────────────────────────────────────────
alter table cobranza_evento drop constraint if exists cobranza_evento_tipo_check;
alter table cobranza_evento add constraint cobranza_evento_tipo_check
  check (tipo in ('gestion', 'promesa', 'correo_enviado', 'correo_recibido', 'correo_copiado', 'factura_emitida', 'cobro_recibido', 'detalle_enviado', 'detalle_aprobado', 'detalle_observaciones', 'cambio_condicion', 'factura_anulada', 'factura_refacturada'));

-- ── 5. a quién se le avisa ─────────────────────────────────────────────────────────────────────
insert into app_config (clave, valor, descripcion, actualizado_por)
values ('avisos_anulacion_factura', '{"correos": []}'::jsonb,
        'Correos que reciben el aviso cuando se anula o refactura una factura de la Agenda y se libera su detalle. Lista vacía = los administradores de la empresa.', 'migración 044')
on conflict (clave) do nothing;

-- ── 6. liberar ─────────────────────────────────────────────────────────────────────────────────
-- Orden de bloqueo: primero el detalle, después las pruebas, después los expedientes (el mismo de quitar línea / emitir /
-- ajustar precio). Devuelve lo liberado y la lista de expedientes a los que hay que avisarle a la Agenda (`avisar`).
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
     set factura_id = null, no_factura = null, facturado_en = null, facturado_por = null, detalle_id = null, updated_at = v_ahora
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

comment on function facturacion_agenda_liberar_factura(text, text, text, text) is
  '044: libera las pruebas, los expedientes y el detalle de una factura ANULADO / REFACTURADO en una transacción (vuelven a Por facturar). Idempotente. La app avisa después a la Agenda (cobro PENDIENTE) y manda el correo.';
revoke all on function facturacion_agenda_liberar_factura(text, text, text, text) from public;
revoke all on function facturacion_agenda_liberar_factura(text, text, text, text) from anon, authenticated;
grant execute on function facturacion_agenda_liberar_factura(text, text, text, text) to service_role;

-- ── 7. link público: un detalle cerrado por anulación fue reemplazado ──────────────────────────
-- Igual que la 031, más el corte de 'anulada_por_factura' → 'reemplazado' (sin contenido: no muestra montos viejos).
create or replace function detalle_link_abrir(p_token_hash text, p_ip_hash text, p_dispositivo text, p_navegador text)
returns jsonb
language plpgsql
as $fn$
declare
  v_link detalle_facturacion_link%rowtype;
  v_row detalle_facturacion%rowtype;
  v_estado text;
  v_disp text;
  v_ap_id uuid;
  v_res jsonb;
begin
  select * into v_link from detalle_facturacion_link where token_hash = p_token_hash;
  if v_link.id is null then return jsonb_build_object('estado', 'invalido'); end if;
  select * into v_row from detalle_facturacion where id = v_link.detalle_id;
  -- 044: la factura de este detalle se anuló o se refacturó: el detalle fue reemplazado por uno nuevo
  if v_row.id is not null and v_row.estado = 'anulada_por_factura' then return jsonb_build_object('estado', 'reemplazado'); end if;
  if v_row.id is null or v_row.estado in ('anulada', 'facturada') and v_link.usado_en is null then return jsonb_build_object('estado', 'invalido'); end if;
  -- reemplazado por una versión nueva (aunque ya se haya respondido): "Hay una versión más nueva, revisá tu correo"
  if v_link.version < v_row.version or (v_link.revocado_en is not null and v_link.usado_en is null) then return jsonb_build_object('estado', 'nueva_version'); end if;
  if v_link.usado_en is not null then
    v_estado := 'respondido';
  else
    if v_link.expira_en < now() then return jsonb_build_object('estado', 'invalido'); end if;
    if v_row.estado <> 'enviada' then return jsonb_build_object('estado', 'invalido'); end if;
    v_estado := 'vigente';
    if v_link.abierto_en is null then update detalle_facturacion_link set abierto_en = now() where id = v_link.id; end if;
  end if;

  -- registro de la apertura (vigente o respondido): recargas del mismo ip_hash + dispositivo en 10 min → se actualiza la última
  v_disp := case when p_dispositivo in ('movil', 'escritorio', 'tablet') then p_dispositivo else 'desconocido' end;
  select id into v_ap_id from detalle_facturacion_link_apertura
   where link_id = v_link.id and ip_hash is not distinct from left(p_ip_hash, 16) and dispositivo = v_disp and abierto_en > now() - interval '10 minutes'
   order by abierto_en desc limit 1;
  if v_ap_id is not null then
    update detalle_facturacion_link_apertura set abierto_en = now(), navegador = coalesce(left(p_navegador, 40), navegador) where id = v_ap_id;
  else
    insert into detalle_facturacion_link_apertura (link_id, detalle_id, version, dispositivo, navegador, ip_hash)
    values (v_link.id, v_link.detalle_id, v_link.version, v_disp, left(p_navegador, 40), left(p_ip_hash, 16));
  end if;

  v_res := jsonb_build_object('estado', v_estado, 'version', v_link.version, 'expira_en', v_link.expira_en, 'huella', v_link.documento_hash, 'contenido', detalle_link_contenido(v_row));
  return v_res;
end
$fn$;

-- ── 8. ayuda ───────────────────────────────────────────────────────────────────────────────────
update ayuda
   set contenido = contenido || E'\n\n**Anular o refacturar:** Anular o refacturar una factura libera su detalle: los procesos vuelven a Por facturar, se arma un detalle nuevo y se avisa por correo.',
       updated_at = now()
 where slug = 'detalle-de-facturacion-armar-el-corte' and contenido not like '%**Anular o refacturar:**%';
