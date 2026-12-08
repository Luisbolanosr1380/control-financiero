-- 042 · AYUDA: «EN PROCESO» EN POR FACTURAR
--
-- Solo agrega un párrafo al artículo de ayuda «Detalle de facturación: armar el corte». No crea tablas ni columnas y
-- no toca ninguna función: el KPI «En proceso (al terminar)» se arma en la app (src/lib/facturacion-agenda/en-proceso.ts)
-- sobre lo que ya se lee, así que la pantalla funciona igual con o sin esta migración.
--
-- Idempotente (no repite el párrafo); sin drop, sin delete.

update ayuda
   set contenido = contenido || E'\n\n**En proceso:** *En proceso* es lo que ya está agendado o en curso y se va a poder facturar cuando termine. Es un estimado: si todavía no hay visita, se calcula con el precio metropolitano. *Sin tarifa — en proceso* es normal; *Falta dato en la Agenda* o *Falta tarifa* hay que corregirlo.',
       updated_at = now()
 where slug = 'detalle-de-facturacion-armar-el-corte' and contenido not like '%**En proceso:**%';
