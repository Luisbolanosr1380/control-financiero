-- 049 · AUROS MÓVIL PARA GERENCIA: inicio del teléfono por usuario y mensajes al equipo
--
-- Por qué: un gerente o socio abre la app del teléfono y llega directo al chat con Auros; desde ahí le puede pedir
-- que le escriba a alguien del equipo. Auros arma el borrador y el envío lo hace SOLO el botón «Enviar» del usuario.
--
-- Los usuarios viven en Clerk (login y rol por empresa), no en una tabla de esta base. Por eso lo que el brief pedía
-- como `usuarios.inicio_movil` y como permiso `auros_enviar` va en una tabla propia de ajustes por usuario, con el
-- correo como llave (la misma llave que ya usa uso_auros). Cada empresa tiene su base: el ajuste es por empresa.
--
-- Qué hace:
--  1. usuario_ajustes: por correo, `inicio_movil` ('auros' | 'resumen' | 'menu', default 'menu' = como hasta hoy)
--     y `auros_enviar` (default false: nadie manda mensajes hasta que un admin lo habilite en Admin › Usuarios).
--  2. auros_mensaje: el registro de cada envío (quién, asunto, texto, contexto adjunto, fecha y qué pasó con el correo).
--  3. auros_mensaje_destinatario: a quién fue cada mensaje y cuándo lo leyó en la plataforma (la campana).
--
-- No toca ninguna tabla existente ni ninguna función. Sin esta migración la app sigue funcionando: todos arrancan
-- como hoy y nadie puede enviar mensajes.
-- RLS activado y solo service_role, como las demás. Idempotente; sin drop, sin truncate, sin delete.

-- ── 1. ajustes por usuario ─────────────────────────────────────────────────────────────────────
create table if not exists usuario_ajustes (
  email            text primary key check (email = lower(btrim(email)) and position('@' in email) > 1),
  inicio_movil     text not null default 'menu' check (inicio_movil in ('auros', 'resumen', 'menu')),
  auros_enviar     boolean not null default false,
  actualizado_por  text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table usuario_ajustes enable row level security;
revoke all on usuario_ajustes from anon, authenticated;
grant all on usuario_ajustes to service_role;

-- ── 2. mensajes enviados desde Auros ───────────────────────────────────────────────────────────
create table if not exists auros_mensaje (
  id                uuid primary key default gen_random_uuid(),
  remitente_email   text not null check (remitente_email = lower(btrim(remitente_email))),
  remitente_nombre  text not null,
  asunto            text not null check (length(btrim(asunto)) between 1 and 200),
  cuerpo            text not null check (length(btrim(cuerpo)) between 1 and 4000),
  contexto          jsonb,                       -- { "texto": "factura 123 · Q4,000 · vencida 12 días", "url": "/facturacion/…" }
  correo_estado     text not null default 'pendiente' check (correo_estado in ('pendiente', 'enviado', 'mock', 'sin_llave', 'error')),
  correo_error      text,
  created_at        timestamptz not null default now()
);
create index if not exists auros_mensaje_remitente_fecha on auros_mensaje (remitente_email, created_at desc);
create index if not exists auros_mensaje_fecha on auros_mensaje (created_at desc);
alter table auros_mensaje enable row level security;
revoke all on auros_mensaje from anon, authenticated;
grant all on auros_mensaje to service_role;

-- ── 3. destinatarios y lectura (la campana) ────────────────────────────────────────────────────
create table if not exists auros_mensaje_destinatario (
  mensaje_id  uuid not null references auros_mensaje(id) on delete cascade,
  email       text not null check (email = lower(btrim(email))),
  nombre      text not null,
  leido_en    timestamptz,
  primary key (mensaje_id, email)
);
create index if not exists auros_mensaje_destinatario_bandeja on auros_mensaje_destinatario (email, leido_en);
alter table auros_mensaje_destinatario enable row level security;
revoke all on auros_mensaje_destinatario from anon, authenticated;
grant all on auros_mensaje_destinatario to service_role;
