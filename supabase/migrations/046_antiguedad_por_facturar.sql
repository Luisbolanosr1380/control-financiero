-- 046 · ANTIGÜEDAD EN POR FACTURAR · AGENDA («lo que lleva meses sin facturarse»)
--
-- Problema: en Por facturar no se veía qué clientes tienen pruebas listas desde hace uno o dos meses o más. Si se
-- facturan tarde, el cliente ya no quiere pagar meses vencidos.
--
-- Qué hace:
--  1. facturacion_agenda_resumen (037) devuelve una llave más, `antiguedad`: por cliente (NIT) y por DÍA de la fecha
--     de resultado de la prueba (zona America/Guatemala; si la prueba no la tiene, el ingreso del expediente), cuántas
--     pruebas listas y sin facturar hay con tarifa, su monto sin IVA, cuántas sin tarifa y cuántas están reservadas
--     en un detalle. Así la app no pagina todas las pruebas (tope de 1,000 filas de PostgREST): son unas pocas filas
--     agregadas dentro del mismo JSON.
--     · Cuenta por prueba con la regla de cola de siempre (cobro pendiente, arranque del cliente, terminado o servicio
--       por estado, sin factura, no cubierta por paquete). Una prueba en un detalle vigente TAMBIÉN cuenta.
--     · Los cortes (30 y 60 días) NO están en SQL: viven en un solo lugar, src/lib/facturacion-agenda/antiguedad.ts.
--     · Todo lo demás que devuelve la función queda EXACTAMENTE igual (el cuerpo es el de la 037 más lo marcado 046).
--  2. Ayuda de Por facturar: qué significan «+60 días» y «30–60 días».
--
-- No cambia la cola ni ninguna RPC de escritura. Sin cambios de datos (salvo el texto de la ayuda). Idempotente;
-- sin drop, sin truncate, sin delete, sin begin / commit.
--
-- Reversa: volver a correr el `create or replace function facturacion_agenda_resumen` de la 037 (sección 5). La app
-- sin la llave `antiguedad` muestra las columnas vacías y avisa que falta la 046.

-- ── 1. grupos de Por facturar + antigüedad ─────────────────────────────────────────────────────
create or replace function facturacion_agenda_resumen(p_fuente text default 'agenda')
returns jsonb
language sql stable
as $fn$
with vig as (
  select * from facturacion_expediente
   where fuente = p_fuente and terminado and not cancelado and not eliminado
), comp_all as (
  select c.estado_tarifa, c.situacion, c.factura_id, c.expediente_id
    from facturacion_componente c
    join facturacion_expediente e on e.id = c.expediente_id
   where c.fuente = p_fuente and not e.eliminado
), cand as (
  select c.id, c.servicio, c.estado_tarifa, coalesce(c.monto_ajustado, c.monto_calculado) as monto, c.detalle_id,   -- 037: monto efectivo
         c.fecha_resultado,   -- 046
         e.nit_resuelto, e.empresa_id_externo, e.empresa_nombre_externo, e.fecha_ingreso, e.cobro_megapaca, e.id as expediente_id,
         (c.detalle_id is not null and exists (select 1 from detalle_facturacion d where d.id = c.detalle_id and d.estado not in ('anulada', 'facturada'))) as en_detalle,
         ((c.detalle_id is null or exists (select 1 from detalle_facturacion d where d.id = c.detalle_id and d.estado = 'anulada'))
            and facturacion_agenda_cobro_pendiente(e.status_cobro_externo, e.estatus_pago_externo)
            and facturacion_agenda_en_arranque(e.fuente, e.empresa_id_externo, e.fecha_ingreso)
            and (facturacion_servicio_por_estado(c.servicio) or (e.terminado and not e.cancelado))) as en_cola,
         -- 046: lista y SIN FACTURAR = la misma regla de cola sin mirar la reserva: una prueba en un detalle vigente
         -- todavía no está facturada y su antigüedad sigue corriendo.
         (facturacion_agenda_cobro_pendiente(e.status_cobro_externo, e.estatus_pago_externo)
            and facturacion_agenda_en_arranque(e.fuente, e.empresa_id_externo, e.fecha_ingreso)
            and (facturacion_servicio_por_estado(c.servicio) or (e.terminado and not e.cancelado))
            and not exists (select 1 from detalle_facturacion d where d.id = c.detalle_id and d.estado = 'facturada')) as sin_facturar
    from facturacion_componente c
    join facturacion_expediente e on e.id = c.expediente_id
   where c.fuente = p_fuente and c.situacion = 'cobra' and c.factura_id is null
     and not e.eliminado and e.estado_tarifa not in ('excluido_psicometrica', 'excluido_no_factura')
     and not exists (select 1 from paquete_consumo x where x.componente_id = c.id and x.revertido_en is null)   -- 034: las cubiertas no son candidatas
), cola as (
  select * from cand where en_cola
), conteos as (
  select a.estado_tarifa,
         count(*) as total,
         (select count(*) from cola x where x.estado_tarifa = a.estado_tarifa) as en_cola,
         (select count(distinct x.empresa_id_externo) from cola x where x.estado_tarifa = a.estado_tarifa) as empresas_en_cola
    from comp_all a
   group by 1
), grupos as (
  select nit_resuelto,
         min(empresa_id_externo)      as empresa_id_externo,
         min(empresa_nombre_externo)  as empresa_nombre_externo,
         count(*) filter (where estado_tarifa = 'resuelta' and coalesce(monto, 0) > 0) as listos,
         coalesce(sum(monto) filter (where estado_tarifa = 'resuelta' and coalesce(monto, 0) > 0), 0) as total_sin_iva,
         coalesce(sum(fel_precio_con_iva(monto)) filter (where estado_tarifa = 'resuelta' and coalesce(monto, 0) > 0), 0) as total_con_iva,
         count(*) filter (where estado_tarifa = 'sin_tarifa') as sin_tarifa,
         count(distinct expediente_id) filter (where coalesce(cobro_megapaca, 0) > 0) as con_megapaca,
         count(distinct expediente_id) as expedientes,
         min(fecha_ingreso) as fecha_mas_antigua
    from cola
   where estado_tarifa in ('resuelta', 'sin_tarifa') and nit_resuelto is not null
   group by nit_resuelto
), reservados as (
  select nit_resuelto, count(*) as en_detalle from cand where en_detalle and nit_resuelto is not null group by nit_resuelto
), pend as (
  select e.nit_resuelto, count(*) as pendientes
    from facturacion_componente c join facturacion_expediente e on e.id = c.expediente_id
   where c.fuente = p_fuente and c.situacion = 'pendiente' and c.factura_id is null and not e.eliminado and e.nit_resuelto is not null
   group by e.nit_resuelto
), grupos2 as (
  select g.nit_resuelto, g.empresa_id_externo, g.empresa_nombre_externo, g.listos, g.total_sin_iva, g.total_con_iva, g.sin_tarifa, g.con_megapaca,
         coalesce(r.en_detalle, 0) as en_detalle, g.expedientes, g.fecha_mas_antigua, coalesce(p.pendientes, 0) as pendientes
    from grupos g left join reservados r on r.nit_resuelto = g.nit_resuelto left join pend p on p.nit_resuelto = g.nit_resuelto
), fact as (
  select nit_resuelto,
         count(*) as facturados,
         count(*) filter (where writeback_estado is null or writeback_estado not in ('confirmado', 'omitido')) as writeback_pendiente,
         count(*) filter (where coalesce(cobro_megapaca, 0) > 0) as con_megapaca
    from facturacion_expediente
   where fuente = p_fuente and not eliminado and factura_id is not null
   group by nit_resuelto
), no_facturan as (
  select m.empresa_id_externo, m.empresa_nombre_externo, m.motivo_no_factura, m.creado_por, m.updated_at,
         (select count(*) from vig e where e.empresa_id_externo = m.empresa_id_externo and e.estado_tarifa = 'excluido_no_factura') as expedientes
    from cliente_externo m
   where m.fuente = p_fuente and m.activo and m.no_factura
), detalles as (
  select estado, count(*) as n, coalesce(sum(total), 0) as total
    from detalle_facturacion where fuente = p_fuente group by estado
), cubiertas as (
  -- 034: pruebas cubiertas por paquete (vigentes), por cliente: la pantalla las muestra aparte, fuera de los totales
  select e.nit_resuelto, count(*) as cubiertas
    from paquete_consumo x join facturacion_componente c on c.id = x.componente_id join facturacion_expediente e on e.id = c.expediente_id
   where x.revertido_en is null and c.fuente = p_fuente and not e.eliminado and e.nit_resuelto is not null
   group by e.nit_resuelto
), antig as (
  -- 046: antigüedad de lo listo y sin facturar, por cliente y DÍA (Guatemala) de la fecha de resultado; si la prueba
  -- no la tiene, el ingreso del expediente. Los cortes (30 / 60 días) NO viven acá: los aplica la app
  -- (src/lib/facturacion-agenda/antiguedad.ts). `pruebas` y `monto` son de las que tienen tarifa; las sin tarifa se
  -- cuentan aparte y no suman monto.
  select nit_resuelto,
         min(empresa_id_externo)     as empresa_id_externo,
         min(empresa_nombre_externo) as empresa_nombre_externo,
         coalesce((fecha_resultado at time zone 'America/Guatemala')::date, fecha_ingreso) as dia,
         count(*) filter (where estado_tarifa = 'resuelta') as pruebas,
         coalesce(sum(monto) filter (where estado_tarifa = 'resuelta'), 0) as monto,
         count(*) filter (where estado_tarifa = 'sin_tarifa') as sin_tarifa,
         count(*) filter (where en_detalle) as en_detalle
    from cand
   where sin_facturar and nit_resuelto is not null
     and (estado_tarifa = 'sin_tarifa' or (estado_tarifa = 'resuelta' and coalesce(monto, 0) > 0))
   group by nit_resuelto, coalesce((fecha_resultado at time zone 'America/Guatemala')::date, fecha_ingreso)
)
select jsonb_build_object(
  'conteos',    (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) from conteos c),
  'grupos',     (select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) from grupos2 g),
  'facturados', (select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb) from fact f),
  'total',      (select count(*) from facturacion_expediente where fuente = p_fuente),
  'excluidos',  (select count(*) from vig where estado_tarifa = 'excluido_psicometrica'),
  'excluidos_no_factura', (select count(*) from vig where estado_tarifa = 'excluido_no_factura'),
  'pendientes', (select count(*) from comp_all where situacion = 'pendiente' and factura_id is null),
  'pendientes_expedientes', (select count(distinct expediente_id) from comp_all where situacion = 'pendiente' and factura_id is null),
  'parciales',  (select count(*) from facturacion_expediente where fuente = p_fuente and writeback_estado = 'parcial'),
  'no_facturan', (select coalesce(jsonb_agg(to_jsonb(n) order by n.expedientes desc, n.empresa_nombre_externo), '[]'::jsonb) from no_facturan n),
  'detalles',   (select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) from detalles d),
  'cubiertas',  (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from cubiertas x),
  'antiguedad', (select coalesce(jsonb_agg(to_jsonb(a) order by a.nit_resuelto, a.dia), '[]'::jsonb) from antig a),   -- 046
  'por_prueba', true
)
$fn$;

-- ── 2. ayuda ───────────────────────────────────────────────────────────────────────────────────
update ayuda
   set contenido = contenido || E'\n\n**Antigüedad (+60 días / 30–60 días):** en la lista de clientes, **+60 días** (en rojo) son las pruebas listas para facturar cuyo resultado tiene más de 60 días y **30–60 días** (en ámbar) las que tienen entre 30 y 60; lo de menos de 30 días sigue en «Listos». Se cuenta desde la fecha de resultado de cada prueba (si no la tiene, desde el ingreso) y también cuenta lo que está en un detalle todavía sin facturar. Las pruebas sin tarifa cuentan en cantidad, no en monto. Sirve para priorizar la facturación de lo atrasado: el chip **Atrasados (+30 días)** deja solo esos clientes y **Exportar atrasados** baja el CSV por mes para la gestión de cobro.',
       updated_at = now()
 where slug = 'detalle-de-facturacion-armar-el-corte' and contenido not like '%**Antigüedad (+60 días / 30–60 días):**%';

-- ── Verificación ───────────────────────────────────────────────────────────────────────────────
--   select jsonb_array_length(facturacion_agenda_resumen('agenda')->'antiguedad');   -- filas cliente × día
--   La suma de pruebas de `antiguedad` es igual o mayor que la de `listos` + `sin_tarifa` de los grupos (la diferencia
--   son las pruebas reservadas en un detalle vigente).
do $ver$
declare
  r jsonb := facturacion_agenda_resumen('agenda');
  v_filas integer;
  v_ant integer;
  v_cola integer;
  v_det integer;
begin
  select count(*), coalesce(sum((a->>'pruebas')::int + (a->>'sin_tarifa')::int), 0), coalesce(sum((a->>'en_detalle')::int), 0) into v_filas, v_ant, v_det from jsonb_array_elements(r->'antiguedad') a;
  select coalesce(sum((g->>'listos')::int + (g->>'sin_tarifa')::int), 0) into v_cola from jsonb_array_elements(r->'grupos') g;
  raise notice '046 verificación: antiguedad = % filas cliente × día · % pruebas (% en detalle) · cola de los grupos = % pruebas (antiguedad − en detalle debe dar la cola)', v_filas, v_ant, v_det, v_cola;
end
$ver$;
