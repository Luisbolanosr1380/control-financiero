-- 047 · AYUDA: AUROS AL DÍA
--
-- Solo toca el artículo de ayuda «Qué le podés preguntar a Auros»: le agrega los ejemplos de preguntas del día y la
-- semana, las comparaciones y lo operativo (por facturar, detalles, factoraje, paquetes, promesas, meta). No crea tablas
-- ni columnas y no toca ninguna función: Auros funciona igual con o sin esta migración.
--
-- Donde el artículo ya existe, agrega la sección al final (una sola vez). Donde no existe, lo crea con esa sección.
-- Idempotente; sin drop, sin delete.

insert into ayuda (titulo, slug, categoria, descripcion_corta, contenido, orden, activo, tags_contextuales)
values (
  'Qué le podés preguntar a Auros',
  'que-le-podes-preguntar-a-auros',
  'Auros',
  'Ejemplos de preguntas que Auros contesta con los datos del sistema: hoy, la semana, comparaciones, por facturar, cobranza, factoraje, paquetes y meta.',
  E'## Qué es Auros\n\nAuros es el asistente del sistema. **No inventa números**: cada cifra que da la consulta en el momento a los mismos datos que ven las pantallas. Escribile en lenguaje normal, como le preguntarías a un colega. Solo consulta: nunca registra ni modifica nada.',
  10, true, 'auros, asistente, preguntas, chat, ia'
)
on conflict (slug) do nothing;

update ayuda
   set contenido = contenido || E'\n\n---\n\n## Hoy y esta semana\n\n- *"¿Cómo vamos hoy?"* — en una sola respuesta: facturado y cobrado de hoy, por cobrar (total y vencido), por facturar, en proceso, pagos programados y saldo de bancos.\n- *"¿Cuánto se facturó hoy?"* / *"¿cuánto recuperamos hoy?"* / *"¿cuánto tengo pendiente de cobro hoy?"*\n- *"¿Cuánto cobramos ayer?"* / *"¿cuánto facturamos en los últimos 7 días?"* / *"¿y en los últimos 30?"*\n- *"¿Qué pagos tengo programados para hoy y para la semana?"*\n\nLas semanas van de lunes a domingo, con la fecha de Guatemala. Auros siempre dice el rango exacto (*"del lunes 14 al sábado 19 de diciembre"*) y si el monto lleva IVA o no.\n\n## Comparaciones\n\n- *"¿Cuánto facturamos la última semana y cómo se compara con las anteriores?"* — contra el promedio de las 4 semanas previas, con la serie de las últimas 8.\n- *"¿Cobramos más esta semana que la pasada?"* — si la semana sigue en curso, compara a la misma altura (lunes a hoy contra lunes al mismo día).\n- *"¿Hoy facturamos más que ayer?"* / *"¿cuánto gastamos esta semana comparado con la pasada?"*\n\nSe puede comparar lo facturado, lo cobrado, los gastos y la producción terminada.\n\n## Por facturar (Agenda)\n\n- *"¿Cuánto tengo por facturar?"* — lo listo, lo que está sin tarifa o sin mapear, lo que ya está en un detalle y lo atrasado más de 30 días.\n- *"¿Cuánto le tengo por facturar a tal cliente y desde cuándo?"* — por nombre o por NIT.\n- *"¿Qué llevo meses sin facturar y a quién le facturo primero?"* — las prioridades de Atrasados por mes; se le puede dar el mes de corte.\n- *"¿Cuánto viene en camino?"* — el estimado de lo que está en proceso.\n- *"¿Qué detalles están pendientes de facturar?"* / *"¿cuántos tengo en borrador?"*\n\n## Cobranza, factoraje y paquetes\n\n- *"¿Qué promesas de pago tengo esta semana?"* / *"¿quién prometió pagar y no pagó?"*\n- *"¿Qué se ha hecho para cobrar la factura 12345?"* — el historial de gestiones de esa factura: con quién se habló, quién lo registró y el próximo seguimiento.\n- *"¿Quién editó la factura 12345?"* — con el número de factura alcanza.\n- *"¿Qué factorajes tengo vigentes y cuándo vencen?"* / *"¿qué facturas están cedidas?"*\n- *"¿Cuánto le queda a tal cliente de su paquete?"* / *"¿qué paquetes hay vigentes?"*\n\n## Meta del mes\n\n- *"¿Cómo voy contra la meta?"* / *"¿cuánto me falta?"* / *"¿llego a la meta?"* — meta, facturado, lo que falta y la proyección al cierre (sin IVA).\n\n## Cuando Auros no tiene el dato\n\nSi algo no se puede consultar (o el cliente, la factura o la meta no existen), Auros lo dice y no da ningún número: nunca estima.',
       updated_at = now()
 where slug = 'que-le-podes-preguntar-a-auros' and contenido not like '%## Hoy y esta semana%';
