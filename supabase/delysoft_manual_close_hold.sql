set local lock_timeout='4s';
create or replace function delivery_internal.close_operating_shift(
 p_request_id uuid,p_expected_last_closure uuid default null,p_confirm_pending boolean default false,p_close_day boolean default false
) returns uuid language plpgsql security definer set search_path='' as $close$
 
declare
  v_id uuid;
  v_closed_at timestamptz := clock_timestamp();
  v_count integer;
  v_kitchen integer;
  v_pending integer;
  v_routes integer;
  v_latest uuid;
  v_order_ids uuid[];
  v_route_ids uuid[];
begin
  if auth.uid() is null or coalesce(private.current_user_role(), '') not in ('admin', 'operations') then
    raise exception 'Solo el personal del local puede cerrar el turno.';
  end if;
  if to_regclass('public.courier_shift_orders') is null then
    raise exception 'Aplicá courier_availability.sql antes de cerrar para conservar los pedidos de cada cadete.';
  end if;

  perform 1 from public.delysoft_cashbox_state where local='MISUSHI_MVD' for update;

  -- Freeze operational writes while the archive and cleanup commit together.
  -- Any concurrent insert waits and then belongs to the new operating turn.
  lock table public.orders, public.delivery_routes, public.route_orders,
    public.courier_locations, public.courier_shifts in exclusive mode;
  v_closed_at := clock_timestamp();
  if p_request_id is null then raise exception 'Falta identificar la solicitud de cierre.'; end if;
  if exists (select 1 from public.operating_shift_closures where id = p_request_id) then
    return p_request_id;
  end if;
  select id into v_latest from public.operating_shift_closures order by closed_at desc, id desc limit 1;
  if v_latest is distinct from p_expected_last_closure then
    raise exception 'Otra persona ya cerró el turno. Volvé a consultar el resumen antes de continuar.';
  end if;

  select count(*), count(*) filter (where status in ('pending', 'preparing')),
    count(*) filter (where status <> 'delivered')
  into v_count, v_kitchen, v_pending from public.orders where deleted_at is null;
  select count(*) into v_routes from public.delivery_routes where status in ('assigned', 'on_route');

  if (v_pending > 0 or v_routes > 0) and not p_confirm_pending then
    raise exception 'Quedan pedidos o vueltas pendientes. Revisá el aviso y confirmá el cierre de todas formas.';
  end if;
  if v_count = 0 and not exists (select 1 from public.orders) and not exists (select 1 from public.delivery_routes)
     and not exists (select 1 from public.courier_shifts where ended_at is null and (is_available or p_close_day)) then
    raise exception 'El turno ya está vacío. No hay nada para cerrar.';
  end if;

  insert into public.operating_shift_closures
    (id, closed_at, closed_by, order_count, kitchen_count, undelivered_count, active_route_count, is_day_close, archive)
  values (p_request_id, v_closed_at, auth.uid(), v_count, v_kitchen, v_pending, v_routes, p_close_day,
    jsonb_build_object(
      'orders', (select coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb) from public.orders o),
      'delivery_routes', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.delivery_routes r),
      'route_orders', (select coalesce(jsonb_agg(to_jsonb(ro)), '[]'::jsonb) from public.route_orders ro),
      'courier_shifts', (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from public.courier_shifts s where ended_at is null)
    )) returning id into v_id;

  -- Scope cleanup to the exact records archived above. New writes remain
  -- blocked by the table locks until this transaction has committed.
  select coalesce(array_agg(id), '{}'::uuid[]) into v_order_ids from public.orders o
  where not (
    o.status in ('pending','preparing','ready')
    and exists(select 1 from public.delysoft_order_imports i where i.order_id=o.id)
    and not exists(select 1 from public.route_orders r where r.order_id=o.id)
  );
  select coalesce(array_agg(id), '{}'::uuid[]) into v_route_ids from public.delivery_routes;
  delete from public.courier_locations where route_id = any(v_route_ids);
  delete from public.route_orders where route_id = any(v_route_ids);
  delete from public.delivery_routes where id = any(v_route_ids);
  delete from public.orders where id = any(v_order_ids);
  update public.orders o set deleted_at=v_closed_at,delysoft_hold_at=v_closed_at
  where o.deleted_at is null and o.status in ('pending','preparing','ready')
    and not (o.id=any(v_order_ids))
    and exists(select 1 from public.delysoft_order_imports i where i.order_id=o.id);
  update public.delysoft_cashbox_state set rebuild_after=v_closed_at where local='MISUSHI_MVD';
  update public.delysoft_sync_state set version=null,last_run_at=null where local='MISUSHI_MVD';
  if p_close_day then
    -- Preserve the archived history; tomorrow starts with new working shifts.
    update public.courier_shifts set is_available = false, ended_at = v_closed_at, ended_by = auth.uid()
    where ended_at is null;
  else
    update public.courier_shifts set is_available = false where ended_at is null;
  end if;
  return v_id;
end;
 
$close$;
do $repair$
declare
 c public.operating_shift_closures%rowtype;
 capture timestamptz;
begin
 perform 1 from public.delysoft_cashbox_state where local='MISUSHI_MVD' for update;
 lock table public.orders in share row exclusive mode;
 select * into c from public.operating_shift_closures order by closed_at desc,id desc limit 1;
 select captured_at into capture from public.delysoft_sync_state where local='MISUSHI_MVD';
 if c.id is null or capture is null or capture>c.closed_at then return; end if;
 update public.orders o set deleted_at=c.closed_at,delysoft_hold_at=c.closed_at
 where o.deleted_at is null and o.status in ('pending','preparing','ready')
 and exists(select 1 from public.delysoft_order_imports i where i.order_id=o.id)
 and exists(select 1 from jsonb_array_elements(c.archive->'orders') historical where historical->>'id'=o.id::text)
 and not exists(select 1 from public.route_orders r where r.order_id=o.id);
 if found then
   update public.delysoft_cashbox_state set rebuild_after=greatest(rebuild_after,c.closed_at) where local='MISUSHI_MVD';
   update public.delysoft_sync_state set version=null,last_run_at=null where local='MISUSHI_MVD';
 end if;
end $repair$;
