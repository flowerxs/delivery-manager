-- Apply after courier_availability.sql. Installs the action; does not start any shift.
begin;
create or replace function public.check_in_courier_from_store(
  p_courier_id uuid,
  p_shift_code text
) returns uuid language plpgsql security definer set search_path = '' as $function$
declare
  v_shift public.courier_shifts%rowtype;
  v_has_route boolean;
begin
  if auth.uid() is null or coalesce(private.current_user_role(), '') not in ('admin','operations') then
    raise exception 'Solo el personal del local puede iniciar turnos de cadetes.';
  end if;
  if p_shift_code is null or p_shift_code not in ('11:30-15:30','15:00-23:00','19:30-00:00') then
    raise exception 'Elegí un turno válido.';
  end if;
  -- Same per-courier serialization as the courier's own check-in action.
  perform 1 from public.profiles where id=p_courier_id and role='courier' for update;
  if not found then raise exception 'El cadete elegido no existe.'; end if;
  -- Read routes before locking shifts, matching the store closure's table order.
  select exists(select 1 from public.delivery_routes where courier_id=p_courier_id and status in ('assigned','on_route')) into v_has_route;
  select * into v_shift from public.courier_shifts where courier_id=p_courier_id and ended_at is null for update;
  if found then
    if v_shift.shift_code <> p_shift_code then
      raise exception 'El cadete ya tiene otro horario abierto. Finalizá ese turno antes de cambiarlo.';
    end if;
    -- Returning after an operating-shift closure keeps ALL existing totals/history.
    update public.courier_shifts set is_available=true where id=v_shift.id;
    return v_shift.id;
  end if;
  if v_has_route then
    raise exception 'El cadete tiene una vuelta activa sin turno. Revisá esa vuelta antes de iniciar uno nuevo.';
  end if;
  insert into public.courier_shifts(courier_id,shift_code,started_by,is_available)
  values(p_courier_id,p_shift_code,auth.uid(),true) returning id into v_shift.id;
  return v_shift.id;
end;
$function$;
revoke all on function public.check_in_courier_from_store(uuid,text) from public, anon;
grant execute on function public.check_in_courier_from_store(uuid,text) to authenticated;
commit;
