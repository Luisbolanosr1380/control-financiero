-- 041 · TARIFARIO DEL INTERMEDIARIO
--
-- Decisión del CFO (8-dic-2026): lo que llega POR un intermediario (Cibus, Grupo Apolo, Walmart) se cobra al precio
-- pactado con el intermediario. Lo que llega directo del cliente se cobra al precio del cliente. Si al intermediario le
-- falta ese servicio (o está en Q0), manda el tarifario del cliente que paga. La regla vive en la app (mapeo.ts).
--
--  1. intermediarios.tarifa_nit: el NIT cuyo tarifario aplica. Puede ser el NIT real del intermediario (Cibus) o una
--     llave «INT…» cuando el intermediario no es cliente (Grupo Apolo). null = sin precio propio (manda el cliente).
--  2. Semilla: Cibus → 103360808 (ya tiene su tarifario). Grupo Apolo → INTGRUPOAPOLO con SOCIOECONOMICO EMPRESARIAL a
--     Q1,100 con IVA (982.14 sin IVA), metro y departamental, aprobado por el CFO. Walmart sin precio todavía.
--
-- Después: «Re-resolver precios». Idempotente; sin drop, sin delete.

alter table intermediarios add column if not exists tarifa_nit text;
alter table intermediarios drop constraint if exists intermediarios_tarifa_nit_formato;
alter table intermediarios add constraint intermediarios_tarifa_nit_formato check (tarifa_nit is null or tarifa_nit ~ '^[0-9A-Z]+$');

update intermediarios set tarifa_nit = '103360808' where nombre = 'Cibus' and tarifa_nit is null;
update intermediarios set tarifa_nit = 'INTGRUPOAPOLO' where nombre = 'Grupo Apolo' and tarifa_nit is null;

insert into tarifario (nit, razon_social, tipo_prueba, categoria, territorio, monto, anio, aprobado_por, aprobado_en, activo)
select 'INTGRUPOAPOLO', 'GRUPO APOLO (INTERMEDIARIO)', 'SOCIOECONOMICO EMPRESARIAL', 'UNICA', t.ter, 982.14, '2026', 'CFO (8-dic-2026)', now(), true
  from (values ('METROPOLITANA'), ('DEPARTAMENTAL')) as t(ter)
 where not exists (select 1 from tarifario x where x.nit = 'INTGRUPOAPOLO' and x.tipo_prueba = 'SOCIOECONOMICO EMPRESARIAL' and x.territorio = t.ter and x.activo);

