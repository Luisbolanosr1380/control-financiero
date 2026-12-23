-- ============================================================
-- 051 · «Wrapped»: el enlace se puede volver a copiar desde Admin
--
-- Hasta acá cada enlace guardaba solo el sha256 de su token: el enlace completo se veía una sola vez, al generarlo.
-- Esta columna guarda además el token CIFRADO (AES-256-GCM, clave derivada de DETALLE_LINK_SECRET, solo servidor),
-- para que Admin › Wrapped tenga «Copiar enlace». La búsqueda al abrir sigue siendo por token_hash.
-- Los enlaces creados antes quedan con NULL: no se pueden recuperar; se reemplazan con «Nuevo enlace».
--
-- Solo agrega una columna nula. Reversa:
--   alter table wrapped_link drop column if exists token_cifrado;
--   delete from _migraciones where nombre = '051_wrapped_enlace_recuperable.sql';
-- ============================================================
alter table wrapped_link add column if not exists token_cifrado text;
comment on column wrapped_link.token_cifrado is '051: token del enlace cifrado (AES-256-GCM, clave derivada de DETALLE_LINK_SECRET). NULL en los enlaces anteriores a la 051: no se pueden volver a mostrar.';
