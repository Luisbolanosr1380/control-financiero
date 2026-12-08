-- 040 · INTERMEDIARIOS en Por facturar (Cibus, Grupo Apolo, Walmart…)
--
-- Por qué: algunas empresas de la Agenda TRAEN el negocio pero NO pagan: son intermediarios. Decisión del CFO
-- (8-dic-2026): la palabra es «Intermediario» y es solo para identificar quién generó el negocio; no hay comisión.
-- Llegan de dos formas:
--   A · una sola empresa en la Agenda (CIBUS, GRUPO APOLO) y el que paga viene en el nombre del expediente
--       (estudios SOCIO EMPRESARIAL de proveedores: «RINNAI GUATEMALA», «KAVE HOME»…). Cada proveedor paga su factura.
--   B · una empresa por pagador con el intermediario como prefijo (WALMART/GTL, WALMART/GUATEX…). Paga la empresa
--       después de la «/»; el intermediario es solo una etiqueta.
--
-- Qué hace:
--  1. intermediarios: el catálogo (nombre, prefijo de la Agenda opcional y único entre activos, airtable_id 'sbw…').
--  2. cliente_externo: + intermediario_id (la etiqueta) y pagador_por_expediente (= forma A).
--  3. facturacion_pagador: quién paga CADA expediente de una empresa de forma A. Tabla aparte: el sync, el webhook y
--     «Re-resolver» escriben facturacion_expediente / facturacion_componente y nunca esta tabla.
--  4. pagador_alias: recuerda la asignación (empresa + nombre normalizado del expediente → cliente) para que el
--     próximo expediente del mismo proveedor entre resuelto.
--  5. facturacion_agenda_sin_mapear: las empresas de forma A dejan de listarse como «sin mapear» (se atienden en
--     «Intermediarios») y cada fila trae la etiqueta de su intermediario. Conserva 017–034.
--  6. facturacion_intermediarios_resumen: la cola por intermediario (con quién paga / falta asignar / total sin IVA),
--     con la misma regla de cola que el resto (facturacion_componente_en_cola).
--  7. facturacion_empresas_agenda: las empresas del espejo con su etiqueta (para sugerir prefijos; nada se marca solo).
--  8. facturacion_produccion_mensual: + corte «por_intermediario» (cuánto generó cada uno en el mes). Conserva 025–037.
--  9. Semilla: Cibus y Grupo Apolo (forma A) y Walmart (prefijo WALMART, ligado a todas las WALMART/*). Nada más.
-- 10. Ayuda: párrafo «Intermediarios» (append idempotente).
--
-- La RESOLUCIÓN del cliente vive en la app (src/lib/facturacion-agenda/mapeo.ts): no hay paridad SQL que cambiar.
-- No toca: el tarifario y su lookup, la regla FEL (030), los paquetes (034/036), el precio especial (037) ni los
-- mapeos existentes de las empresas WALMART/* (siguen ligados a su cliente; solo ganan la etiqueta).
-- RLS activado y solo service_role. Idempotente; sin drop, sin truncate, sin delete, sin begin / commit.
--
-- Después de aplicarla: «Re-resolver precios» (o esperar el cron) para que los expedientes de Cibus y Grupo Apolo
-- pasen a «Intermediario: falta asignar quién paga».

-- ── 0. normalización (gemela de normalizarTexto / prefijoDe en la app) ─────────────────────────
create or replace function intermediario_normalizar(p text)
returns text
language sql immutable
as $fn$
  select btrim(regexp_replace(upper(translate(coalesce(p, ''),
    'áéíóúàèìòùäëïöüâêîôûñÁÉÍÓÚÀÈÌÒÙÄËÏÖÜÂÊÎÔÛÑ',
    'aeiouaeiouaeiouaeiounAEIOUAEIOUAEIOUAEIOUN')), '\s+', ' ', 'g'))
$fn$;

-- Prefijo de una empresa de la Agenda: lo que va antes de la primera «/», normalizado. '' si no hay «/».
create or replace function intermediario_prefijo(p_nombre text)
returns text
language sql immutable
as $fn$
  select case when position('/' in coalesce(p_nombre, '')) > 1 then intermediario_normalizar(split_part(p_nombre, '/', 1)) else '' end
$fn$;

-- ── 1. catálogo ────────────────────────────────────────────────────────────────────────────────
create table if not exists intermediarios (
  id              uuid primary key default gen_random_uuid(),
  airtable_id     text not null unique default fase2_nuevo_id() check (airtable_id ~ '^sbw[0-9a-f]{14}$'),
  nombre          text not null check (length(btrim(nombre)) >= 2),
  prefijo_agenda  text check (prefijo_agenda is null or (prefijo_agenda = intermediario_normalizar(prefijo_agenda) and prefijo_agenda <> '' and position('/' in prefijo_agenda) = 0)),
  activo          boolean not null default true,
  creado_por      text,
  created_at      timestamptz not null default now()
);
create unique index if not exists intermediarios_prefijo_activo on intermediarios (prefijo_agenda) where activo and prefijo_agenda is not null;
create unique index if not exists intermediarios_nombre_activo on intermediarios (intermediario_normalizar(nombre)) where activo;
alter table intermediarios enable row level security;
revoke all on intermediarios from anon, authenticated;
grant all on intermediarios to service_role;

-- ── 2. cliente_externo: etiqueta y forma A ─────────────────────────────────────────────────────
alter table cliente_externo add column if not exists intermediario_id uuid references intermediarios(id);
alter table cliente_externo add column if not exists pagador_por_expediente boolean not null default false;
alter table cliente_externo drop constraint if exists cliente_externo_pagador_con_intermediario;
alter table cliente_externo add constraint cliente_externo_pagador_con_intermediario check (not pagador_por_expediente or intermediario_id is not null);
create index if not exists idx_cliente_externo_intermediario on cliente_externo (intermediario_id) where intermediario_id is not null;

-- ── 3. quién paga cada expediente (forma A) ────────────────────────────────────────────────────
create table if not exists facturacion_pagador (
  fuente        text not null default 'agenda',
  id_externo    text not null,
  cliente_id    uuid not null references clientes(id),
  asignado_por  text,
  asignado_en   timestamptz not null default now(),
  primary key (fuente, id_externo)
);
create index if not exists idx_facturacion_pagador_cliente on facturacion_pagador (cliente_id);
alter table facturacion_pagador enable row level security;
revoke all on facturacion_pagador from anon, authenticated;
grant all on facturacion_pagador to service_role;

-- ── 4. alias: el mismo proveedor la próxima vez ────────────────────────────────────────────────
create table if not exists pagador_alias (
  empresa_id_externo  text not null,
  nombre_normalizado  text not null check (nombre_normalizado <> ''),
  cliente_id          uuid not null references clientes(id),
  creado_por          text,
  created_at          timestamptz not null default now(),
  primary key (empresa_id_externo, nombre_normalizado)
);
alter table pagador_alias enable row level security;
revoke all on pagador_alias from anon, authenticated;
grant all on pagador_alias to service_role;

-- ── 5. «Sin mapear»: fuera las empresas de forma A; cada fila con su etiqueta (conserva 017–034) ─
create or replace function facturacion_agenda_sin_mapear(p_fuente text default 'agenda', p_q text default '', p_limit integer default 25, p_offset integer default 0)
returns jsonb
language sql stable
as $fn$
with cola as (
  select e.empresa_id_externo, e.empresa_nombre_externo, e.fecha_ingreso, e.id as expediente_id, i.nombre as intermediario
    from facturacion_componente c
    join facturacion_expediente e on e.id = c.expediente_id
    left join cliente_externo m on m.fuente = e.fuente and m.empresa_id_externo = e.empresa_id_externo
    left join intermediarios i on i.id = m.intermediario_id
   where c.fuente = p_fuente and c.estado_tarifa = 'cliente_sin_mapear' and c.situacion = 'cobra' and c.factura_id is null and c.detalle_id is null
     and not e.eliminado and e.estado_tarifa not in ('excluido_psicometrica', 'excluido_no_factura')
     and facturacion_agenda_cobro_pendiente(e.status_cobro_externo, e.estatus_pago_externo)
     and facturacion_agenda_en_arranque(e.fuente, e.empresa_id_externo, e.fecha_ingreso)
     and (facturacion_servicio_por_estado(c.servicio) or (e.terminado and not e.cancelado))
     and not exists (select 1 from paquete_consumo x where x.componente_id = c.id and x.revertido_en is null)
     and not coalesce(m.pagador_por_expediente, false)   -- 040: forma A se atiende en «Intermediarios», no acá
), emp as (
  select empresa_id_externo,
         min(empresa_nombre_externo)   as empresa_nombre_externo,
         count(distinct expediente_id) as expedientes,
         min(fecha_ingreso)            as fecha_mas_antigua,
         max(fecha_ingreso)            as fecha_mas_reciente,
         min(intermediario)            as intermediario
    from cola
   group by empresa_id_externo
), filt as (
  select * from emp
   where coalesce(p_q, '') = ''
      or empresa_nombre_externo ilike '%' || p_q || '%'
      or empresa_id_externo ilike '%' || p_q || '%'
)
select jsonb_build_object(
  'total_empresas',    (select count(*) from filt),
  'total_expedientes', (select coalesce(sum(expedientes), 0) from filt),
  'filas', (select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb)
              from (select * from filt order by expedientes desc, empresa_nombre_externo nulls last, empresa_id_externo
                    limit greatest(p_limit, 1) offset greatest(p_offset, 0)) f)
)
$fn$;

-- ── 6. la cola por intermediario ───────────────────────────────────────────────────────────────
-- Una fila por (intermediario, cliente que paga). Sin cliente (nit_resuelto null) la fila es de la empresa de la Agenda:
-- en forma A = «falta asignar quién paga»; en forma B = empresa etiquetada pero todavía sin mapear.
create or replace function facturacion_intermediarios_resumen(p_fuente text default 'agenda')
returns jsonb
language sql stable
as $fn$
with cola as (
  select c.id, c.estado_tarifa, coalesce(c.monto_ajustado, c.monto_calculado, 0) as monto, e.id as expediente_id,
         e.nit_resuelto, e.empresa_id_externo, e.empresa_nombre_externo, m.intermediario_id, m.pagador_por_expediente
    from facturacion_componente c
    join facturacion_expediente e on e.id = c.expediente_id
    join cliente_externo m on m.fuente = e.fuente and m.empresa_id_externo = e.empresa_id_externo and m.intermediario_id is not null
   where c.fuente = p_fuente and facturacion_componente_en_cola(c, e)
), filas as (
  select i.id as intermediario_id, i.airtable_id, i.nombre, q.pagador_por_expediente, q.nit_resuelto,
         case when q.nit_resuelto is null then q.empresa_id_externo end as empresa_id_externo,
         min(q.empresa_nombre_externo) as empresa_nombre_externo,
         count(distinct q.expediente_id) as expedientes,
         count(*) as pruebas,
         coalesce(sum(q.monto) filter (where q.estado_tarifa = 'resuelta' and q.monto > 0), 0) as total_sin_iva
    from cola q join intermediarios i on i.id = q.intermediario_id
   group by i.id, i.airtable_id, i.nombre, q.pagador_por_expediente, q.nit_resuelto, case when q.nit_resuelto is null then q.empresa_id_externo end
)
select coalesce(jsonb_agg(to_jsonb(f) order by f.nombre, f.nit_resuelto nulls first), '[]'::jsonb) from filas f
$fn$;

-- ── 7. empresas del espejo con su etiqueta (para sugerir prefijos) ─────────────────────────────
create or replace function facturacion_empresas_agenda(p_fuente text default 'agenda')
returns jsonb
language sql stable
as $fn$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.empresa_nombre_externo), '[]'::jsonb)
    from (
      select e.empresa_id_externo, min(e.empresa_nombre_externo) as empresa_nombre_externo, count(*) as expedientes,
             (select m.intermediario_id from cliente_externo m where m.fuente = p_fuente and m.empresa_id_externo = e.empresa_id_externo) as intermediario_id
        from facturacion_expediente e
       where e.fuente = p_fuente and not e.eliminado and coalesce(e.empresa_id_externo, '') <> ''
       group by e.empresa_id_externo
    ) x
$fn$;

revoke all on function facturacion_intermediarios_resumen(text) from public, anon, authenticated;
grant execute on function facturacion_intermediarios_resumen(text) to service_role;
revoke all on function facturacion_empresas_agenda(text) from public, anon, authenticated;
grant execute on function facturacion_empresas_agenda(text) to service_role;

-- ── 8. producción mensual: + corte por intermediario (conserva 025 / 026 / 034 / 037) ──────────
-- `intermediario` es '' cuando la empresa no tiene; así el corte (mes, intermediario) se distingue del total del mes.
create or replace function facturacion_produccion_mensual(p_desde date, p_hasta date, p_fuente text default 'agenda')
returns jsonb
language sql stable
as $fn$
with base as (
  select c.id, c.servicio, facturacion_linea_negocio(c.servicio) as linea, c.situacion, c.estado_tarifa,
         -- 034: una prueba cubierta vale su precio unitario del paquete
         coalesce(pl.precio_unitario, c.monto_ajustado, c.monto_calculado, 0) as monto, c.factura_id, c.no_factura, c.fecha_resultado, c.fecha_resultado_fuente,
         (c.fecha_resultado at time zone 'America/Guatemala')::date as dia,
         to_char(c.fecha_resultado at time zone 'America/Guatemala', 'YYYY-MM') as mes,
         e.nit_resuelto, coalesce(nullif(e.empresa_nombre_externo, ''), e.empresa_id_externo, '—') as empresa, e.fecha_ingreso,
         (pc.id is not null or (c.estado_tarifa = 'resuelta' and coalesce(c.monto_ajustado, c.monto_calculado, 0) > 0)) as con_precio,
         (pc.id is not null) as cubierta,
         e.fuente as e_fuente, e.empresa_id_externo, e.status_cobro_externo, e.estatus_pago_externo, e.terminado, e.cancelado,
         coalesce(im.nombre, '') as intermediario   -- 040
    from facturacion_componente c
    join facturacion_expediente e on e.id = c.expediente_id
    left join paquete_consumo pc on pc.componente_id = c.id and pc.revertido_en is null
    left join paquete_linea pl on pl.id = pc.paquete_linea_id
    left join cliente_externo cx on cx.fuente = e.fuente and cx.empresa_id_externo = e.empresa_id_externo
    left join intermediarios im on im.id = cx.intermediario_id
   where c.fuente = p_fuente and c.situacion in ('cobra', 'no_cobra')
     and not e.eliminado and e.estado_tarifa <> 'excluido_no_factura'
     and (e.estado_tarifa <> 'excluido_psicometrica' or pc.id is not null)   -- 034: una psicométrica cuenta solo si la cubre un paquete
), fact as (
  select b.id,
         coalesce((select d.monto from factura_detalle_expediente d where d.componente_id = b.id order by d.id limit 1), b.monto) as monto_facturado,
         facturacion_factura_cobrada(b.no_factura) as cobrada
    from base b where b.factura_id is not null
), r as (
  select b.*, coalesce(f.monto_facturado, 0) as monto_facturado, coalesce(f.cobrada, false) as cobrada,
         ((now() at time zone 'America/Guatemala')::date - b.dia) as dias,
         (b.factura_id is null and not b.cubierta
            and facturacion_agenda_cobro_pendiente(b.status_cobro_externo, b.estatus_pago_externo)
            and facturacion_agenda_en_arranque(b.e_fuente, b.empresa_id_externo, b.fecha_ingreso)
            and (facturacion_servicio_por_estado(b.servicio) or (b.terminado and not b.cancelado))) as en_cola
    from base b left join fact f on f.id = b.id
   where b.dia between p_desde and p_hasta
), agg as (
  select mes, linea, nit_resuelto, empresa, intermediario,
         count(*) filter (where situacion = 'cobra') as terminado_n,
         coalesce(sum(monto) filter (where situacion = 'cobra' and con_precio), 0) as terminado_q,
         count(*) filter (where situacion = 'cobra' and not con_precio) as sin_tarifa_n,
         count(*) filter (where situacion = 'cobra' and factura_id is not null) as facturado_n,
         coalesce(sum(monto_facturado) filter (where situacion = 'cobra' and factura_id is not null), 0) as facturado_q,
         count(*) filter (where situacion = 'cobra' and cobrada) as cobrado_n,
         coalesce(sum(monto_facturado) filter (where situacion = 'cobra' and cobrada), 0) as cobrado_q,
         count(*) filter (where situacion = 'cobra' and cubierta) as cubierta_n,
         coalesce(sum(monto) filter (where situacion = 'cobra' and cubierta), 0) as cubierta_q,
         count(*) filter (where situacion = 'cobra' and factura_id is null and en_cola) as backlog_n,
         coalesce(sum(monto) filter (where situacion = 'cobra' and factura_id is null and en_cola and con_precio), 0) as backlog_q,
         round(avg(dias) filter (where situacion = 'cobra' and factura_id is null and en_cola)) as backlog_dias_prom,
         max(dias) filter (where situacion = 'cobra' and factura_id is null and en_cola) as backlog_dias_max,
         count(*) filter (where situacion = 'cobra' and factura_id is null and not en_cola and not cubierta) as fuera_cola_n,
         coalesce(sum(monto) filter (where situacion = 'cobra' and factura_id is null and not en_cola and not cubierta and con_precio), 0) as fuera_cola_q,
         count(*) filter (where situacion = 'no_cobra') as no_cobra_n
    from r
   group by grouping sets ((mes), (mes, linea), (mes, nit_resuelto, empresa), (mes, intermediario))
)
select jsonb_build_object(
  'desde', p_desde, 'hasta', p_hasta, 'hoy', (now() at time zone 'America/Guatemala')::date,
  'meses', (select coalesce(jsonb_agg(to_jsonb(a) - 'linea' - 'nit_resuelto' - 'empresa' - 'intermediario' order by a.mes), '[]'::jsonb) from agg a where a.linea is null and a.nit_resuelto is null and a.empresa is null and a.intermediario is null),
  'por_servicio', (select coalesce(jsonb_agg(to_jsonb(a) - 'nit_resuelto' - 'empresa' - 'intermediario' order by a.mes, a.linea), '[]'::jsonb) from agg a where a.linea is not null),
  'por_cliente', (select coalesce(jsonb_agg(to_jsonb(a) - 'linea' - 'intermediario' order by a.mes, a.terminado_q desc, a.empresa), '[]'::jsonb) from agg a where a.linea is null and a.empresa is not null),
  'por_intermediario', (select coalesce(jsonb_agg(to_jsonb(a) - 'linea' - 'nit_resuelto' - 'empresa' order by a.mes, a.terminado_q desc, a.intermediario), '[]'::jsonb) from agg a where a.intermediario is not null and a.intermediario <> ''),
  'sin_fecha', (select jsonb_build_object('n', count(*), 'q', coalesce(sum(monto) filter (where con_precio), 0), 'sin_factura_n', count(*) filter (where factura_id is null))
                  from base where situacion = 'cobra' and fecha_resultado is null),
  'por_fuente', (select coalesce(jsonb_agg(jsonb_build_object('fuente', coalesce(fecha_resultado_fuente, 'sin_fuente'), 'n', n) order by n desc), '[]'::jsonb)
                   from (select fecha_resultado_fuente, count(*) as n from base group by 1) f),
  'inconsistencias', (select count(*) from base where fecha_resultado is not null and fecha_ingreso is not null and dia < fecha_ingreso)
)
$fn$;

-- ── 9. semilla: Cibus y Grupo Apolo (forma A), Walmart (prefijo). Nada más ─────────────────────
insert into intermediarios (nombre, prefijo_agenda, creado_por)
select v.nombre, v.prefijo, 'migracion_040'
  from (values ('Cibus', null::text), ('Grupo Apolo', null::text), ('Walmart', 'WALMART')) as v(nombre, prefijo)
 where not exists (select 1 from intermediarios i where intermediario_normalizar(i.nombre) = intermediario_normalizar(v.nombre));

-- Forma A: la empresa de la Agenda que se llama igual que el intermediario. Si ya tenía mapeo (Cibus → su propio NIT),
-- el NIT y el cliente de la fila se conservan, pero dejan de mandar: manda quién paga cada expediente.
insert into cliente_externo (fuente, empresa_id_externo, empresa_nombre_externo, nit, cliente_id, activo, creado_por, intermediario_id, pagador_por_expediente)
select 'agenda', x.empresa_id_externo, x.nombre, '', null, false, 'migracion_040', i.id, true
  from (select empresa_id_externo, min(empresa_nombre_externo) as nombre
          from facturacion_expediente where fuente = 'agenda' and coalesce(empresa_id_externo, '') <> '' group by empresa_id_externo) x
  join intermediarios i on i.activo and i.nombre in ('Cibus', 'Grupo Apolo') and intermediario_normalizar(i.nombre) = intermediario_normalizar(x.nombre)
on conflict (fuente, empresa_id_externo) do update
   set intermediario_id = excluded.intermediario_id, pagador_por_expediente = true, updated_at = now()
 where cliente_externo.intermediario_id is null;

-- Forma B: las empresas cuyo nombre empieza con el prefijo de un intermediario. Las ya mapeadas solo ganan la etiqueta
-- (su NIT y su cliente no se tocan); las que no tenían fila quedan etiquetadas y SIN mapear.
update cliente_externo m
   set intermediario_id = i.id, updated_at = now()
  from intermediarios i
 where i.activo and i.prefijo_agenda is not null and m.fuente = 'agenda' and m.intermediario_id is null
   and intermediario_prefijo(m.empresa_nombre_externo) = i.prefijo_agenda;

insert into cliente_externo (fuente, empresa_id_externo, empresa_nombre_externo, nit, cliente_id, activo, creado_por, intermediario_id, pagador_por_expediente)
select 'agenda', x.empresa_id_externo, x.nombre, '', null, false, 'migracion_040', i.id, false
  from (select empresa_id_externo, min(empresa_nombre_externo) as nombre
          from facturacion_expediente where fuente = 'agenda' and coalesce(empresa_id_externo, '') <> '' group by empresa_id_externo) x
  join intermediarios i on i.activo and i.prefijo_agenda is not null and intermediario_prefijo(x.nombre) = i.prefijo_agenda
on conflict (fuente, empresa_id_externo) do nothing;

-- ── 10. ayuda (append idempotente) ─────────────────────────────────────────────────────────────
update ayuda
   set contenido = contenido || E'\n\n**Intermediarios:** algunas empresas (Cibus, Grupo Apolo, Walmart) traen el negocio pero no pagan. Aparecen con la etiqueta *Intermediario*. Si cada expediente lo paga una empresa distinta, elegí en la columna *Quién paga* a qué cliente se factura; el sistema lo recuerda para la próxima vez.',
       updated_at = now()
 where slug = 'detalle-de-facturacion-armar-el-corte' and contenido not like '%**Intermediarios:**%';
