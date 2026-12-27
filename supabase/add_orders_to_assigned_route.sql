-- Run this entire file once in the Supabase SQL Editor.
-- Updates assignment atomically; no orders or routes are changed by installing it.
-- Existing RLS, fee totals and immutable history triggers remain enforced.
begin;

alter table public.courier_shift_orders add column if not exists delivery_zone_key text;


create or replace function public.assign_delivery_route(
  p_courier_id uuid,
  p_order_ids uuid[]
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_route_id uuid;
  v_route public.delivery_routes%rowtype;
  v_active_count integer := 0;
  v_last_stop integer := 0;
  v_shift_id uuid;
  v_requested_count integer;
  v_ready_count integer;
begin
  if auth.uid() is null
     or coalesce(private.current_user_role(), '') not in ('admin', 'operations') then
    raise exception 'Solo operaciones puede asignar vueltas.';
  end if;

  if p_courier_id is null
     or not exists (
       select 1 from public.profiles as p
       where p.id = p_courier_id and p.role = 'courier'
     ) then
    raise exception 'El cadete elegido no existe o no tiene el rol correcto.';
  end if;

  -- Lock the open shift so two assignments for the same courier cannot race.
  select s.id
  into v_shift_id
  from public.courier_shifts as s
  where s.courier_id = p_courier_id and s.ended_at is null and s.is_available
  for update;

  if not found then
    raise exception 'El cadete debe ingresar y marcarse disponible antes de recibir pedidos.';
  end if;

  -- Lock the route as well: starting the trip and adding stops cannot race.
  for v_route in
    select r.* from public.delivery_routes as r
    where r.courier_id = p_courier_id and r.status in ('assigned', 'on_route')
    order by r.id for update
  loop
    if v_route.status = 'on_route' then
      raise exception 'El cadete ya salió del local. Elegí otro cadete para estos pedidos.';
    end if;
    v_active_count := v_active_count + 1;
    if v_active_count > 1 then
      raise exception 'El cadete tiene más de una vuelta activa. Revisalas antes de sumar pedidos.';
    end if;
    v_route_id := v_route.id;
  end loop;

  if p_order_ids is null or cardinality(p_order_ids) = 0 then
    raise exception 'Seleccioná al menos un pedido.';
  end if;

  select count(distinct requested.id)::integer
  into v_requested_count
  from unnest(p_order_ids) as requested(id);

  if v_requested_count <> cardinality(p_order_ids) then
    raise exception 'La selección contiene pedidos repetidos.';
  end if;

  perform o.id
  from public.orders as o
  where o.id = any(p_order_ids)
  order by o.id
  for update;

  select count(*)::integer
  into v_ready_count
  from public.orders as o
  where o.id = any(p_order_ids)
    and o.status = 'ready'
    and not exists (
      select 1
      from public.route_orders as ro
      join public.delivery_routes as r on r.id = ro.route_id
      where ro.order_id = o.id and r.status in ('assigned', 'on_route')
    );

  if v_ready_count <> cardinality(p_order_ids) then
    raise exception 'Uno o más pedidos ya no están listos o ya fueron asignados. Actualizá la pantalla e intentá otra vez.';
  end if;

  -- Orders without a quoted fee remain assignable. The route_orders trigger
  -- records them in orders_without_fee_count and excludes them from the total.
  if v_route_id is null then
    insert into public.delivery_routes (courier_id, assigned_by, status)
    values (p_courier_id, auth.uid(), 'assigned')
    returning id into v_route_id;
  else
    select coalesce(max(ro.stop_number), 0) into v_last_stop
    from public.route_orders as ro where ro.route_id = v_route_id;
  end if;

  insert into public.route_orders (route_id, order_id, stop_number)
  select v_route_id, requested.id, v_last_stop + requested.ordinality::integer
  from unnest(p_order_ids) with ordinality as requested(id, ordinality);

  update public.orders
  set status = 'assigned'
  where id = any(p_order_ids);

  return v_route_id;
end;
$function$;

revoke all on function public.assign_delivery_route(uuid, uuid[]) from public, anon;
grant execute on function public.assign_delivery_route(uuid, uuid[]) to authenticated;

create or replace function public.record_courier_shift_order()
returns trigger language plpgsql security definer set search_path = '' as $body$
begin
  insert into public.courier_shift_orders
    (route_id, order_id, shift_id, courier_id, order_number, delivery_address, delivery_fee, zone, assigned_at, delivery_zone_key)
  select r.id, o.id, s.id, r.courier_id, o.order_number, o.delivery_address, o.delivery_fee, o.zone, clock_timestamp(),
    case when nullif(o.delivery_zone_id, '') is not null then 'id:' || o.delivery_zone_id
      else 'name:' || lower(coalesce(nullif(btrim(o.zone), ''), 'sin zona')) end
  from public.delivery_routes r join public.orders o on o.id = new.order_id
  join public.courier_shifts s on s.courier_id = r.courier_id and s.ended_at is null
  where r.id = new.route_id;
  if not found then raise exception 'No se pudo guardar el pedido en el turno del cadete.'; end if;
  return new;
end;
$body$;
revoke all on function public.record_courier_shift_order() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;

select position('v_last_stop' in pg_get_functiondef('public.assign_delivery_route(uuid,uuid[])'::regprocedure)) > 0 as sumar_pedidos_antes_de_salir;
