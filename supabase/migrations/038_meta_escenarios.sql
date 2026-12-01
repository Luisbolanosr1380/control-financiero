-- 038 · META DEL MES Y ESCENARIOS: la meta mensual, el «Plan del mes» y su artículo de ayuda
--
-- Por qué: el CFO quiere poner su meta del mes (por ejemplo facturar Q350,000 sin IVA) y que el sistema le diga, con
-- su histórico, qué combinación de palancas la alcanza (facturar lo ya producido, cargar tarifas faltantes, recuperar
-- clientes en caída, subir precio, subir volumen, cliente nuevo) y si el ritmo diario de la Agenda alcanza.
--
-- Qué hace:
--  1. meta_mensual: UNA fila por mes (mes = día 1), monto sin IVA, notas, quién la puso.
--  2. meta_plan: el escenario que se guardó como «Plan del mes» (uno por mes: guardar de nuevo lo reemplaza), con la
--     meta, los niveles de cada palanca y el resumen tal como se vieron al guardarlo.
--  3. meta_plan_accion: cada palanca elegida pasa a ser una acción con responsable y fecha; `clientes` guarda las
--     claves (NIT o c:<id de cliente>) cuya facturación del mes mide el avance real de la acción.
--  4. meta_plan_guardar(p_actor, p_mes, p_plan, p_acciones): guarda el plan y sus acciones en una transacción
--     (reemplaza las acciones del plan anterior de ese mes). Solo service_role.
--  5. Artículo de ayuda «Meta del mes» (upsert por slug).
--
-- Todo el CÁLCULO (base, ritmo, palancas, escenarios) vive en la app (src/lib/meta), en solo lectura sobre lo que ya
-- existe: no se crea ninguna función que lea facturas, tarifas ni la Agenda, y simular no cambia ningún dato.
-- No toca: el tarifario, la regla FEL (030), la definición de «cobrada» (026), los paquetes (034/036).
-- RLS activado y solo service_role. Idempotente; sin drop de tablas, sin truncate, sin begin / commit. El único delete
-- es el de meta_plan_guardar sobre las acciones del plan que se reemplaza (tabla nueva de esta migración).

-- ── 1. la meta ─────────────────────────────────────────────────────────────────────────────────
create table if not exists meta_mensual (
  mes            date primary key,
  monto_sin_iva  numeric(14,2) not null,
  notas          text,
  creado_por     text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint meta_mensual_mes_dia_1 check (extract(day from mes) = 1),
  constraint meta_mensual_monto_positivo check (monto_sin_iva > 0)
);
comment on table meta_mensual is '038: meta de facturación del mes, sin IVA. Una fila por mes (mes = día 1).';
alter table meta_mensual enable row level security;

-- ── 2. el plan del mes ─────────────────────────────────────────────────────────────────────────
create table if not exists meta_plan (
  id            uuid primary key default gen_random_uuid(),
  mes           date not null unique,
  escenario     text not null check (escenario in ('rapido', 'precio', 'crecimiento', 'propio')),
  nombre        text not null,
  meta_sin_iva  numeric(14,2) not null check (meta_sin_iva > 0),
  resumen       text,
  niveles       jsonb not null default '{}'::jsonb,
  creado_por    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint meta_plan_mes_dia_1 check (extract(day from mes) = 1)
);
comment on table meta_plan is '038: escenario guardado como «Plan del mes» (uno por mes; guardar de nuevo lo reemplaza).';
alter table meta_plan enable row level security;

create table if not exists meta_plan_accion (
  id              uuid primary key default gen_random_uuid(),
  plan_id         uuid not null references meta_plan(id) on delete cascade,
  orden           integer not null default 0,
  palanca         text not null check (palanca in ('facturar_listo', 'tarifas', 'recuperar', 'precio', 'volumen', 'cliente_nuevo')),
  nombre          text not null,
  tipo            text not null check (tipo in ('timing', 'recurrente')),
  monto_objetivo  numeric(14,2) not null default 0 check (monto_objetivo >= 0),
  confianza       text not null default 'media' check (confianza in ('alta', 'media', 'baja')),
  responsable     text not null check (length(btrim(responsable)) > 0),
  fecha_limite    date not null,
  clientes        text[] not null default '{}',
  detalle         text,
  hecha           boolean not null default false,
  updated_at      timestamptz not null default now()
);
comment on table meta_plan_accion is '038: una acción por palanca elegida del plan, con responsable y fecha. `clientes` = claves (NIT o c:<id>) cuya facturación del mes mide el avance.';
create index if not exists idx_meta_plan_accion_plan on meta_plan_accion (plan_id, orden);
alter table meta_plan_accion enable row level security;

revoke all on meta_mensual, meta_plan, meta_plan_accion from public;
revoke all on meta_mensual, meta_plan, meta_plan_accion from anon, authenticated;
grant all on meta_mensual, meta_plan, meta_plan_accion to service_role;

-- ── 3. guardar el plan (transaccional) ─────────────────────────────────────────────────────────
-- p_plan:     { escenario, nombre, meta_sin_iva, resumen, niveles }
-- p_acciones: [ { palanca, nombre, tipo, monto_objetivo, confianza, responsable, fecha_limite, clientes: [..], detalle } ]
create or replace function meta_plan_guardar(p_actor text, p_mes date, p_plan jsonb, p_acciones jsonb)
returns uuid
language plpgsql
as $fn$
declare
  v_id   uuid;
  v_mes  date := date_trunc('month', p_mes)::date;
  a      jsonb;
  v_n    integer := 0;
begin
  if p_acciones is null or jsonb_typeof(p_acciones) <> 'array' or jsonb_array_length(p_acciones) = 0 then
    raise exception 'PLAN_SIN_ACCIONES: el plan necesita al menos una acción';
  end if;
  insert into meta_plan (mes, escenario, nombre, meta_sin_iva, resumen, niveles, creado_por)
  values (v_mes, coalesce(p_plan->>'escenario', 'propio'), coalesce(nullif(btrim(p_plan->>'nombre'), ''), 'Plan del mes'),
          (p_plan->>'meta_sin_iva')::numeric, p_plan->>'resumen', coalesce(p_plan->'niveles', '{}'::jsonb), p_actor)
  on conflict (mes) do update
    set escenario = excluded.escenario, nombre = excluded.nombre, meta_sin_iva = excluded.meta_sin_iva, resumen = excluded.resumen,
        niveles = excluded.niveles, creado_por = excluded.creado_por, updated_at = now()
  returning id into v_id;
  -- guardar de nuevo reemplaza las acciones del plan de ese mes
  delete from meta_plan_accion where plan_id = v_id;
  for a in select * from jsonb_array_elements(p_acciones) loop
    v_n := v_n + 1;
    insert into meta_plan_accion (plan_id, orden, palanca, nombre, tipo, monto_objetivo, confianza, responsable, fecha_limite, clientes, detalle)
    values (v_id, v_n, a->>'palanca', a->>'nombre', a->>'tipo', coalesce((a->>'monto_objetivo')::numeric, 0), coalesce(a->>'confianza', 'media'),
            btrim(coalesce(a->>'responsable', '')), (a->>'fecha_limite')::date,
            coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(a->'clientes', '[]'::jsonb)) x), '{}'), a->>'detalle');
  end loop;
  return v_id;
end
$fn$;

comment on function meta_plan_guardar(text, date, jsonb, jsonb) is
  '038: guarda el «Plan del mes» (uno por mes) y reemplaza sus acciones en una transacción. Solo service_role: la app valida el permiso gestionar_meta antes de llamarla.';
revoke all on function meta_plan_guardar(text, date, jsonb, jsonb) from public;
revoke all on function meta_plan_guardar(text, date, jsonb, jsonb) from anon, authenticated;
grant execute on function meta_plan_guardar(text, date, jsonb, jsonb) to service_role;

-- ── 4. ayuda ───────────────────────────────────────────────────────────────────────────────────
insert into ayuda (titulo, slug, categoria, descripcion_corta, contenido, orden, activo, tags_contextuales)
values (
  'Meta del mes — cuánto falta y con qué palancas se llega',
  'meta-del-mes',
  'Reportes',
  'Poné la meta de facturación del mes (sin IVA) y mirá qué pasa si no se hace nada distinto, si el ritmo diario de la Agenda alcanza, y qué combinación de palancas cubre lo que falta. Se puede guardar como Plan del mes.',
  E'## Qué es\n\n**Meta y escenarios** (menú → Meta y escenarios, o el botón *Simular meta* del Mapa de precios) responde tres preguntas: **¿llego a la meta del mes?**, **¿el ritmo de la operación alcanza?** y **¿qué puedo echar a andar para llegar?** La ven admin y contador. Todos los montos son **sin IVA**. Simular **no cambia nada**: ni tarifas, ni facturas, ni la Agenda.\n\n## 1 · La meta\n\nElegí el mes, escribí la **meta sin IVA** y guardá. La barra muestra lo **facturado del mes a la fecha** contra la meta (la misma definición que Reportes → Facturación: subtotal sin IVA, sin anuladas), los **días hábiles que quedan** (lunes a viernes sin feriados) y el **ritmo diario necesario** para cerrar la meta.\n\n## 2 · Cómo leer la base\n\nLa base es **qué pasa si no hacemos nada distinto**. Cada número dice su período y su fuente y enlaza a su origen:\n\n- **A · Ya facturado** en el mes.\n- **B · Listo para facturar:** la cola de *Por facturar* más los detalles vivos (borrador, enviados, con observaciones o aprobados).\n- **C · Producción esperada del resto del mes:** las pruebas que la Agenda termina por día hábil (promedio de los últimos 3 meses, por línea) × los días hábiles que quedan × el precio promedio × la **fracción que se factura dentro del mismo mes**. Esa fracción se **mide** con tus datos, no se supone.\n- **D · Recurrentes fuera de la Agenda:** TalentTrackAI, Administrativo y lo demás que no sale de la Agenda, al promedio de los últimos 3 meses por centro de costo.\n\n**Proyección = A + B + C + D. Brecha = meta − proyección.** También se ve el **mismo mes del año anterior**, por la estacionalidad.\n\nSi un dato no se puede medir vas a ver **«sin datos»**, nunca un cero. Lo que se puede ajustar a mano (la fracción, la capacidad, el tamaño de un cliente nuevo, los recurrentes) está en el panel **Supuestos**, marcado como *editado*.\n\n## 3 · Ritmo diario\n\nSale solo de la Agenda. Muestra, por día hábil, las **entradas** (expedientes nuevos: el indicador adelantado) y las **terminadas cobrables** (en pruebas y en Q), con el promedio móvil de 10 días y la línea del **ritmo requerido**:\n\n- **Este mes:** lo que hay que producir por día en lo que queda del mes para llegar a la meta.\n- **Sostenible:** lo que la operación tiene que producir **todos los meses** para facturar la meta sin depender de la cola acumulada.\n\nEl **veredicto** lo dice en una frase («No llegás: te faltan 17 pruebas por día») y señala la **causa principal**: baja de afluencia, cuello de botella operativo o baja del precio promedio. Abajo están las alertas, **quién trae menos** (clientes cuyas entradas cayeron) y el rezago de ingreso a resultado. Junto a cada línea dice **«datos desde…»**: antes de esa fecha no se compara.\n\n## 4 · Dinero de timing y dinero recurrente\n\nCada palanca dice qué tipo de dinero mueve:\n\n- **Timing (una vez):** *Facturar lo ya producido*. Adelanta un ingreso que ya existe; no crea uno nuevo. El mes que viene esa cola ya no está.\n- **Recurrente:** cargar tarifas faltantes, recuperar clientes en caída, subir precio, subir volumen y cliente nuevo. Se repiten mes a mes.\n\nEl total de un escenario muestra **las dos partes por separado**, y cada palanca tiene **esfuerzo** y **confianza** (editables): el total se ve **nominal** y **ponderado por confianza**. Si la meta solo se cubre con timing, el mes siguiente arranca con el mismo hueco.\n\n**Subir volumen** tiene tope: la capacidad, que es el máximo mensual histórico de terminadas por línea. Lo que pasa del tope dice *requiere más capacidad* y no suma. **Subir precio** se simula a volumen constante: un aumento puede reducir volumen.\n\n## 5 · Escenarios y Plan del mes\n\nHay tres escenarios ya armados que se recalculan contra lo que falta: **Rápido** (facturar todo lo listo, cargar las tarifas, recuperar la mitad de los clientes en caída), **Precio** (lo del rápido más el aumento mínimo que cubre la brecha, con tope de 10 %) y **Crecimiento** (lo del rápido más volumen hasta la capacidad y clientes nuevos). En el **escenario propio** movés las palancas y ves en vivo lo que falta, en rojo o en verde.\n\nPara **guardar un plan**: elegí el escenario → *Guardar como Plan del mes* → poné **responsable y fecha** a cada acción → Guardar. Hay un plan por mes; guardar de nuevo lo reemplaza. Durante el mes la página muestra el **avance real** de cada acción: lo facturado a los clientes de su lista.\n\n> **Tip:** empezá por el veredicto del ritmo. Si la causa es baja de entradas, ninguna palanca de facturación la arregla: mirá *Quién trae menos*.',
  36, true, 'meta, meta del mes, escenarios, palancas, plan del mes, ritmo diario, proyeccion, brecha, timing, recurrente, reportes'
)
on conflict (slug) do update set
  titulo = excluded.titulo, categoria = excluded.categoria, descripcion_corta = excluded.descripcion_corta,
  contenido = excluded.contenido, orden = excluded.orden, activo = excluded.activo,
  tags_contextuales = excluded.tags_contextuales, updated_at = now();
