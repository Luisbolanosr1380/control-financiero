-- ============================================================
-- 050 · «Wrapped» anual dentro del sistema
--
-- El resumen del año en formato de historias (Admin › Wrapped) se calcula solo desde las facturas, los cobros y las
-- evaluaciones. Esta migración guarda lo único que NO se calcula:
--   · wrapped_config        — mensaje de cierre editable por año (título y texto)
--   · wrapped_foto          — «Cerrar el año»: foto de los números (jsonb), para que el enlace compartido no cambie
--   · wrapped_link          — enlaces públicos /wrapped/<token>: uno por persona; del token se guarda SOLO su sha256; vencen, se renuevan
--                             (mismo enlace) y se revocan
--   · wrapped_link_apertura — registro de aperturas (dispositivo, navegador y hash de la red; nunca la IP)
-- y la función `wrapped_link_abrir`, que valida el enlace y registra la apertura en una sola llamada. Nunca devuelve
-- IDs internos.
--
-- Solo agrega: no toca ninguna tabla ni función existente. Todas las tablas van con RLS y sin acceso para anon /
-- authenticated (la app entra con service_role, como el resto).
--
-- Reversa:
--   drop function if exists wrapped_link_abrir(text, text, text, text, boolean);
--   drop table if exists wrapped_link_apertura, wrapped_link, wrapped_foto, wrapped_config;
--   delete from _migraciones where nombre = '050_wrapped_anual.sql';   (la registra quien la aplica)
-- ============================================================

-- ── 1. mensaje de cierre por año ─────────────────────────────────────────────────────────────────
create table if not exists wrapped_config (
  anio            integer not null check (anio between 2000 and 2100),
  empresa         text not null,
  titulo_cierre   text not null default '',
  texto_cierre    text not null default '',
  actualizado_por text,
  updated_at      timestamptz not null default now(),
  primary key (anio, empresa)
);
comment on table wrapped_config is '050: mensaje de cierre del Wrapped (título y texto), editable por año y empresa.';

-- ── 2. foto del año («Cerrar el año») ────────────────────────────────────────────────────────────
create table if not exists wrapped_foto (
  anio        integer not null check (anio between 2000 and 2100),
  empresa     text not null,
  datos       jsonb not null,
  cerrado_por text,
  cerrado_en  timestamptz not null default now(),
  primary key (anio, empresa)
);
comment on table wrapped_foto is '050: foto de los números del Wrapped al «Cerrar el año». Mientras exista, la vista y los enlaces muestran esta foto y no los datos vivos.';

-- ── 3. enlaces públicos ──────────────────────────────────────────────────────────────────────────
create table if not exists wrapped_link (
  id               uuid primary key default gen_random_uuid(),
  token_hash       text not null unique,
  anio             integer not null check (anio between 2000 and 2100),
  empresa          text not null,
  vence_en         timestamptz not null,
  revocado_en      timestamptz,
  revocado_por     text,
  mostrar_clientes boolean not null default false,
  destinatario     text not null default '',
  renovado_en      timestamptz,
  renovado_por     text,
  creado_por       text not null,
  creado_en        timestamptz not null default now(),
  creador_ip_hash  text
);
comment on table wrapped_link is '050: enlaces públicos del Wrapped (/wrapped/<token>). token_hash = sha256 del token; el token en claro no se guarda.';
comment on column wrapped_link.destinatario is '050: nombre o correo de la persona para quien se generó el enlace (un enlace por persona, para saber quién abrió y cortar o renovar uno solo).';
comment on column wrapped_link.renovado_en is '050: última vez que se extendió el vencimiento con «Renovar» (el enlace sigue siendo el mismo).';
comment on column wrapped_link.mostrar_clientes is '050: si es false, la página pública no lleva los nombres de los clientes (salen como «Cliente 1», «Cliente 2»…).';
create index if not exists idx_wrapped_link_anio on wrapped_link (empresa, anio, creado_en desc);

-- ── 4. aperturas ─────────────────────────────────────────────────────────────────────────────────
create table if not exists wrapped_link_apertura (
  id          uuid primary key default gen_random_uuid(),
  link_id     uuid not null references wrapped_link(id) on delete cascade,
  abierto_en  timestamptz not null default now(),
  dispositivo text not null default 'desconocido' check (dispositivo in ('movil', 'escritorio', 'tablet', 'desconocido')),
  navegador   text,
  ip_hash     text
);
comment on table wrapped_link_apertura is '050: una fila por apertura de un enlace del Wrapped (las recargas de la misma red y dispositivo dentro de 10 minutos no suman).';
create index if not exists idx_wrapped_link_apertura_link on wrapped_link_apertura (link_id, abierto_en desc);

alter table wrapped_config enable row level security;
alter table wrapped_foto enable row level security;
alter table wrapped_link enable row level security;
alter table wrapped_link_apertura enable row level security;
revoke all on table wrapped_config, wrapped_foto, wrapped_link, wrapped_link_apertura from public, anon, authenticated;
grant all on table wrapped_config, wrapped_foto, wrapped_link, wrapped_link_apertura to service_role;

-- ── 5. abrir un enlace: valida y registra la apertura ────────────────────────────────────────────
-- Devuelve { estado: 'invalido' | 'revocado' | 'vencido' } o { estado: 'vigente', anio, empresa, mostrar_clientes,
-- vence_en }. Con p_registrar = false solo valida (vista previa de WhatsApp, imagen Open Graph).
create or replace function wrapped_link_abrir(p_token_hash text, p_ip_hash text default null, p_dispositivo text default null, p_navegador text default null, p_registrar boolean default true)
returns jsonb
language plpgsql
as $fn$
declare
  v_link wrapped_link%rowtype;
  v_disp text;
begin
  select * into v_link from wrapped_link where token_hash = p_token_hash;
  if v_link.id is null then return jsonb_build_object('estado', 'invalido'); end if;
  if v_link.revocado_en is not null then return jsonb_build_object('estado', 'revocado'); end if;
  if v_link.vence_en <= now() then return jsonb_build_object('estado', 'vencido'); end if;
  if p_registrar then
    v_disp := case when p_dispositivo in ('movil', 'escritorio', 'tablet') then p_dispositivo else 'desconocido' end;
    if not exists (
      select 1 from wrapped_link_apertura a
       where a.link_id = v_link.id and a.abierto_en > now() - interval '10 minutes'
         and a.dispositivo = v_disp and a.ip_hash is not distinct from p_ip_hash
    ) then
      insert into wrapped_link_apertura (link_id, dispositivo, navegador, ip_hash)
      values (v_link.id, v_disp, left(coalesce(p_navegador, ''), 60), p_ip_hash);
    end if;
  end if;
  return jsonb_build_object('estado', 'vigente', 'anio', v_link.anio, 'empresa', v_link.empresa,
                            'mostrar_clientes', v_link.mostrar_clientes, 'vence_en', v_link.vence_en);
end;
$fn$;
comment on function wrapped_link_abrir(text, text, text, text, boolean) is '050: valida un enlace del Wrapped por el sha256 de su token y registra la apertura. No devuelve IDs internos.';
revoke all on function wrapped_link_abrir(text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function wrapped_link_abrir(text, text, text, text, boolean) to service_role;
