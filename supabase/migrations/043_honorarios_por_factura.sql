-- 043 · HONORARIOS POR FACTURA (salario mixto)
--
-- Un colaborador puede cobrar una parte por planilla y otra con factura (servicios profesionales). La parte por factura
-- no lleva IGSS ni prestaciones: se registra aparte y se suma al costo total del colaborador. No entra a la planilla.
-- Idempotente; sin drop, sin delete.
alter table empleados add column if not exists honorarios_factura_mensual numeric not null default 0;
alter table empleados drop constraint if exists empleados_honorarios_factura_no_negativo;
alter table empleados add constraint empleados_honorarios_factura_no_negativo check (honorarios_factura_mensual >= 0);
