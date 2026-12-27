begin;

create or replace function public.update_courier_display_name(
  p_courier_id uuid, p_expected_name text, p_full_name text
) returns void language plpgsql security definer set search_path = '' as $function$
declare
  v_name text := btrim(p_full_name);
begin
  if auth.uid() is null or coalesce(private.current_user_role(), '') not in ('admin', 'operations') then
    raise exception 'Solo el personal del local puede editar perfiles de cadetes.' using errcode = '42501';
  end if;

  if v_name is null or char_length(v_name) not between 1 and 80 or v_name ~ '[[:cntrl:]]' then
    raise exception 'Escribí un nombre válido de hasta 80 caracteres.' using errcode = '22023';
  end if;

  update public.profiles set full_name = v_name
  where id = p_courier_id and role = 'courier' and full_name is not distinct from p_expected_name;

  if not found then
    raise exception 'El perfil cambió o ya no está disponible. Volvé a abrirlo antes de guardar.';
  end if;
end;
$function$;

revoke all on function public.update_courier_display_name(uuid, text, text) from public, anon;
grant execute on function public.update_courier_display_name(uuid, text, text) to authenticated;

commit;
