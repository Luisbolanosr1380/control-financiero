-- ============================================================
-- 052 · wrapped_link_abrir: lee solo las columnas que usa
--
-- La 050 leía la fila entera (`select * into v_link wrapped_link%rowtype`). Al agregar una columna (051:
-- token_cifrado), las conexiones que ya tenían la función compilada siguieron con la forma vieja de la fila y la
-- llamada fallaba: la página pública decía «Este enlace ya no está disponible» con un enlace vigente.
-- Ahora lee columnas por nombre: agregar columnas a wrapped_link ya no la afecta. Misma conducta y mismo resultado.
--
-- Reversa: volver a correr el bloque 5 de 050_wrapped_anual.sql.
-- ============================================================
create or replace function wrapped_link_abrir(p_token_hash text, p_ip_hash text default null, p_dispositivo text default null, p_navegador text default null, p_registrar boolean default true)
returns jsonb
language plpgsql
as $fn$
declare
  v_id uuid; v_anio integer; v_empresa text; v_vence timestamptz; v_revocado timestamptz; v_mostrar boolean;
  v_disp text;
begin
  select id, anio, empresa, vence_en, revocado_en, mostrar_clientes
    into v_id, v_anio, v_empresa, v_vence, v_revocado, v_mostrar
    from wrapped_link where token_hash = p_token_hash;
  if v_id is null then return jsonb_build_object('estado', 'invalido'); end if;
  if v_revocado is not null then return jsonb_build_object('estado', 'revocado'); end if;
  if v_vence <= now() then return jsonb_build_object('estado', 'vencido'); end if;
  if p_registrar then
    v_disp := case when p_dispositivo in ('movil', 'escritorio', 'tablet') then p_dispositivo else 'desconocido' end;
    if not exists (
      select 1 from wrapped_link_apertura a
       where a.link_id = v_id and a.abierto_en > now() - interval '10 minutes'
         and a.dispositivo = v_disp and a.ip_hash is not distinct from p_ip_hash
    ) then
      insert into wrapped_link_apertura (link_id, dispositivo, navegador, ip_hash)
      values (v_id, v_disp, left(coalesce(p_navegador, ''), 60), p_ip_hash);
    end if;
  end if;
  return jsonb_build_object('estado', 'vigente', 'anio', v_anio, 'empresa', v_empresa,
                            'mostrar_clientes', v_mostrar, 'vence_en', v_vence);
end;
$fn$;
comment on function wrapped_link_abrir(text, text, text, text, boolean) is '050/052: valida un enlace del Wrapped por el sha256 de su token y registra la apertura. Lee columnas por nombre. No devuelve IDs internos.';
revoke all on function wrapped_link_abrir(text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function wrapped_link_abrir(text, text, text, text, boolean) to service_role;
