-- Apply the entire file in Supabase SQL Editor after add_orders_to_assigned_route.sql.
-- Installing this file does not close any trip or change order statuses or fees.
begin;

alter table public.delivery_routes
  add column if not exists closure_kind text check (closure_kind in ('completed', 'cancelled')),
  add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid references public.profiles(id);

alter table public.courier_shift_orders
  add column if not exists delivery_zone_key text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references public.profiles(id);

-- Preserve the same zone key that the fee accumulator used at assignment time.
update public.courier_shift_orders h
set delivery_zone_key = case
  when nullif(o.delivery_zone_id, '') is not null then 'id:' || o.delivery_zone_id
  else 'name:' || lower(coalesce(nullif(btrim(h.zone), ''), 'sin zona'))
end
from public.orders o
where o.id = h.order_id and h.delivery_zone_key is null;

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

create or replace function public.close_delivery_route(
  p_route_id uuid,
  p_action text,
  p_expected_order_ids uuid[],
  p_confirm_delivered boolean default false
)
returns jsonb language plpgsql security definer set search_path = '' as $body$
declare
  v_route public.delivery_routes%rowtype;
  v_entry public.courier_shift_orders%rowtype;
  v_shift public.courier_shifts%rowtype;
  v_courier_id uuid;
  v_kind text;
  v_pending uuid[];
  v_order_ids uuid[];
  v_count integer;
  v_history_count integer;
  v_refund numeric(10,2) := 0;
  v_zone_total numeric(10,2);
  v_zone_totals jsonb;
  v_closed_at timestamptz;
begin
  if auth.uid() is null or coalesce(private.current_user_role(), '') not in ('admin', 'operations') then
    raise exception 'Solo el personal del local puede finalizar o cancelar vueltas.';
  end if;
  if p_action is null or p_action not in ('complete', 'cancel') then
    raise exception 'Elegí finalizar o cancelar la vuelta.';
  end if;
  v_kind := case when p_action = 'cancel' then 'cancelled' else 'completed' end;
  select courier_id into v_courier_id from public.delivery_routes where id = p_route_id;
  if not found then raise exception 'La vuelta ya no existe. Actualizá la pantalla.'; end if;

  -- Match the assignment lock order: shifts first, route second, orders last.
  perform s.id from public.courier_shifts s
  where (s.courier_id = v_courier_id and s.ended_at is null)
    or s.id in (select h.shift_id from public.courier_shift_orders h where h.route_id = p_route_id)
  order by s.id for update;
  select * into v_route from public.delivery_routes where id = p_route_id for update;
  if not found then raise exception 'La vuelta ya no existe. Actualizá la pantalla.'; end if;
  if v_route.status not in ('assigned', 'on_route') then
    if coalesce(v_route.closure_kind, 'completed') = v_kind then
      return jsonb_build_object('already_closed', true, 'kind', v_kind, 'affected_orders', 0, 'refunded_fee', 0);
    end if;
    raise exception 'La vuelta ya fue cerrada con otra acción. Actualizá la pantalla.';
  end if;

  perform o.id from public.orders o
  join public.route_orders ro on ro.order_id = o.id
  where ro.route_id = p_route_id order by o.id for update of o;
  select coalesce(array_agg(ro.order_id order by ro.order_id), '{}'::uuid[]) into v_order_ids
  from public.route_orders ro where ro.route_id = p_route_id;
  if p_expected_order_ids is null
    or array(select id from unnest(p_expected_order_ids) as expected(id) order by id) is distinct from v_order_ids then
    raise exception 'Los pedidos de la vuelta cambiaron. Volvé a abrir la confirmación y revisalos.';
  end if;
  v_closed_at := clock_timestamp();
  select coalesce(array_agg(o.id), '{}'::uuid[]) into v_pending
  from public.orders o join public.route_orders ro on ro.order_id = o.id
  where ro.route_id = p_route_id and o.status <> 'delivered';
  v_count := cardinality(v_pending);

  if p_action = 'complete' then
    if v_count > 0 and not coalesce(p_confirm_delivered, false) then
      raise exception 'Quedan % pedidos sin entregar. Confirmá que todos se entregaron para finalizar.', v_count;
    end if;
    update public.orders set status = 'delivered' where id = any(v_pending);
  else
    select count(*) into v_history_count from public.courier_shift_orders
    where route_id = p_route_id and order_id = any(v_pending) and cancelled_at is null;
    if v_history_count <> v_count then
      raise exception 'Falta el historial de un pedido. No se canceló ni se descontó ningún envío.';
    end if;
    for v_entry in
      select * from public.courier_shift_orders
      where route_id = p_route_id and order_id = any(v_pending) and cancelled_at is null
      order by order_id for update
    loop
      select * into v_shift from public.courier_shifts where id = v_entry.shift_id for update;
      if not found or v_shift.assigned_order_count < 1
        or v_shift.delivery_fee_total < coalesce(v_entry.delivery_fee, 0)
        or (v_entry.delivery_fee is null and v_shift.orders_without_fee_count < 1) then
        raise exception 'Los acumulados no coinciden con el historial. No se canceló ningún pedido.';
      end if;
      v_zone_totals := v_shift.delivery_zone_totals;
      if v_entry.delivery_fee is not null then
        if v_entry.delivery_zone_key is null then
          raise exception 'Falta la zona del envío. No se canceló ningún pedido.';
        end if;
        v_zone_total := coalesce((v_zone_totals -> v_entry.delivery_zone_key ->> 'total')::numeric, 0);
        if v_zone_total < v_entry.delivery_fee then
          raise exception 'El acumulado de la zona no coincide. No se canceló ningún pedido.';
        end if;
        v_zone_totals := jsonb_set(v_zone_totals, array[v_entry.delivery_zone_key], jsonb_build_object(
          'name', coalesce(v_zone_totals -> v_entry.delivery_zone_key ->> 'name', v_entry.zone, 'Zona sin identificar'),
          'total', v_zone_total - v_entry.delivery_fee
        ), true);
      end if;
      update public.courier_shifts
      set delivery_fee_total = delivery_fee_total - coalesce(v_entry.delivery_fee, 0),
          assigned_order_count = assigned_order_count - 1,
          orders_without_fee_count = orders_without_fee_count - case when v_entry.delivery_fee is null then 1 else 0 end,
          delivery_zone_totals = v_zone_totals
      where id = v_entry.shift_id;
      update public.courier_shift_orders set cancelled_at = v_closed_at, cancelled_by = auth.uid()
      where route_id = p_route_id and order_id = v_entry.order_id;
      v_refund := v_refund + coalesce(v_entry.delivery_fee, 0);
    end loop;
    update public.orders set status = 'ready' where id = any(v_pending);
    -- Keep the cancelled assignment in the ledger; release the operational link for reassignment.
    delete from public.route_orders where route_id = p_route_id and order_id = any(v_pending);
  end if;

  -- A cancelled trip is closed operationally, with an explicit audited cancellation reason.
  update public.delivery_routes set status = 'completed', closure_kind = v_kind,
    closed_at = v_closed_at, closed_by = auth.uid() where id = p_route_id;
  delete from public.courier_locations where route_id = p_route_id;
  return jsonb_build_object('already_closed', false, 'kind', v_kind, 'affected_orders', v_count, 'refunded_fee', v_refund);
end;
$body$;
revoke all on function public.close_delivery_route(uuid, text, uuid[], boolean) from public, anon;
grant execute on function public.close_delivery_route(uuid, text, uuid[], boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
select to_regprocedure('public.close_delivery_route(uuid,text,uuid[],boolean)') is not null as cierre_y_cancelacion_de_vueltas;
