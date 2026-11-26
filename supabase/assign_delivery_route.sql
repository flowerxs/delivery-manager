-- Create one route and attach its ready orders in a single transaction.
-- Run this once in Supabase SQL Editor.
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
  v_requested_count integer;
  v_ready_count integer;
begin
  if auth.uid() is null
     or private.current_user_role() not in ('admin', 'operations') then
    raise exception 'Solo operaciones puede asignar vueltas.';
  end if;

  if p_courier_id is null
     or not exists (
       select 1
       from public.profiles as p
       where p.id = p_courier_id
         and p.role = 'courier'
     ) then
    raise exception 'El cadete elegido no existe o no tiene el rol correcto.';
  end if;

  if p_order_ids is null or cardinality(p_order_ids) = 0 then
    raise exception 'Seleccioná al menos un pedido.';
  end if;

  select count(distinct requested.id)::integer
  into v_requested_count
  from unnest(p_order_ids) as requested(id);

  if v_requested_count <> cardinality(p_order_ids) then
    raise exception 'La selección contiene pedidos repetidos.';
  end if;

  -- Lock the selected rows so two users cannot assign them simultaneously.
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
      where ro.order_id = o.id
        and r.status in ('assigned', 'on_route')
    );

  if v_ready_count <> cardinality(p_order_ids) then
    raise exception 'Uno o más pedidos ya no están listos o ya fueron asignados. Actualizá la pantalla e intentá otra vez.';
  end if;

  insert into public.delivery_routes (courier_id, assigned_by, status)
  values (p_courier_id, auth.uid(), 'assigned')
  returning id into v_route_id;

  insert into public.route_orders (route_id, order_id, stop_number)
  select v_route_id, requested.id, requested.ordinality::integer
  from unnest(p_order_ids) with ordinality as requested(id, ordinality);

  update public.orders
  set status = 'assigned'
  where id = any(p_order_ids);

  return v_route_id;
end;
$function$;

revoke all on function public.assign_delivery_route(uuid, uuid[]) from public, anon;
grant execute on function public.assign_delivery_route(uuid, uuid[]) to authenticated;
