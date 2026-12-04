-- Run once in the Supabase SQL Editor before using the Cadetes section.

alter table public.orders
  add column if not exists delivery_fee numeric(10, 2);

alter table public.orders
  add column if not exists delivery_zone_id text;

do $fee_constraint$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.orders'::regclass
      and conname = 'orders_delivery_fee_nonnegative_check'
  ) then
    alter table public.orders
      add constraint orders_delivery_fee_nonnegative_check
      check (delivery_fee is null or delivery_fee >= 0);
  end if;
end
$fee_constraint$;

comment on column public.orders.delivery_fee is
  'Shipping fee quoted by Misushi, in Uruguayan pesos.';

comment on column public.orders.delivery_zone_id is
  'Zone identifier returned by Misushi when quoting the delivery address.';

create table if not exists public.courier_shifts (
  id uuid primary key default gen_random_uuid(),
  courier_id uuid not null references public.profiles(id) on delete cascade,
  shift_code text not null check (shift_code in ('11:30-15:30', '15:00-23:00', '19:30-00:00')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  delivery_fee_total numeric(10, 2) not null default 0 check (delivery_fee_total >= 0),
  delivery_zone_totals jsonb not null default '{}'::jsonb,
  assigned_order_count integer not null default 0 check (assigned_order_count >= 0),
  orders_without_fee_count integer not null default 0 check (orders_without_fee_count >= 0),
  started_by uuid references public.profiles(id),
  ended_by uuid references public.profiles(id)
);

create unique index if not exists courier_shifts_one_open_per_courier
  on public.courier_shifts (courier_id)
  where ended_at is null;

alter table public.courier_shifts enable row level security;
alter table public.courier_shifts
  add column if not exists delivery_zone_totals jsonb not null default '{}'::jsonb;

with zone_totals as (
  select
    s.id as shift_id,
    case
      when nullif(o.delivery_zone_id, '') is not null then 'id:' || o.delivery_zone_id
      else 'name:' || lower(coalesce(nullif(btrim(o.zone), ''), 'sin zona'))
    end as zone_key,
    coalesce(nullif(btrim(o.zone), ''), 'Zona sin identificar') as zone_name,
    sum(o.delivery_fee) as fee
  from public.courier_shifts as s
  join public.delivery_routes as r
    on r.courier_id = s.courier_id
   and r.created_at >= s.started_at
   and r.created_at <= coalesce(s.ended_at, now())
  join public.route_orders as ro on ro.route_id = r.id
  join public.orders as o on o.id = ro.order_id
  where o.delivery_fee is not null
  group by s.id, 2, 3
), shift_totals as (
  select
    shift_id,
    jsonb_object_agg(zone_key, jsonb_build_object('name', zone_name, 'total', fee)) as totals
  from zone_totals
  group by shift_id
)
update public.courier_shifts as s
set delivery_zone_totals = t.totals
from shift_totals as t
where t.shift_id = s.id;
revoke all on public.courier_shifts from public, anon;
grant select, insert, update on public.courier_shifts to authenticated;

drop policy if exists courier_shifts_operations_manage on public.courier_shifts;
create policy courier_shifts_operations_manage
on public.courier_shifts for all to authenticated
using ((select private.current_user_role()) in ('admin', 'operations'))
with check ((select private.current_user_role()) in ('admin', 'operations'));

drop policy if exists courier_shifts_select_own on public.courier_shifts;
create policy courier_shifts_select_own
on public.courier_shifts for select to authenticated
using (courier_id = (select auth.uid()));

create or replace function public.begin_courier_shift(
  p_courier_id uuid,
  p_shift_code text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_shift_id uuid;
begin
  if auth.uid() is null
     or private.current_user_role() not in ('admin', 'operations') then
    raise exception 'Solo operaciones puede iniciar turnos.';
  end if;

  if p_shift_code not in ('11:30-15:30', '15:00-23:00', '19:30-00:00') then
    raise exception 'Elegí uno de los turnos disponibles.';
  end if;

  if not exists (
    select 1 from public.profiles as p
    where p.id = p_courier_id and p.role = 'courier'
  ) then
    raise exception 'El cadete elegido no existe.';
  end if;

  if exists (
    select 1 from public.courier_shifts as s
    where s.courier_id = p_courier_id and s.ended_at is null
  ) then
    raise exception 'El cadete ya tiene un turno abierto.';
  end if;

  insert into public.courier_shifts (
    courier_id,
    shift_code,
    started_by,
    delivery_fee_total,
    delivery_zone_totals,
    assigned_order_count,
    orders_without_fee_count
  )
  select
    p_courier_id,
    p_shift_code,
    auth.uid(),
    totals.fee,
    coalesce((
      select jsonb_object_agg(
        zones.zone_key,
        jsonb_build_object('name', zones.zone_name, 'total', zones.fee)
      )
      from (
        select
          case
            when nullif(o.delivery_zone_id, '') is not null then 'id:' || o.delivery_zone_id
            else 'name:' || lower(coalesce(nullif(btrim(o.zone), ''), 'sin zona'))
          end as zone_key,
          coalesce(nullif(btrim(o.zone), ''), 'Zona sin identificar') as zone_name,
          sum(coalesce(o.delivery_fee, 0)) as fee
        from public.delivery_routes as route
        join public.route_orders as route_order on route_order.route_id = route.id
        join public.orders as o on o.id = route_order.order_id
        where route.courier_id = p_courier_id
          and route.status in ('assigned', 'on_route')
          and o.delivery_fee is not null
        group by 1, 2
      ) as zones
    ), '{}'::jsonb),
    totals.order_count,
    totals.unpriced_count
  from (
    select
      coalesce(sum(o.delivery_fee), 0) as fee,
      count(ro.order_id)::integer as order_count,
      count(ro.order_id) filter (where o.delivery_fee is null)::integer as unpriced_count
    from public.delivery_routes as r
    left join public.route_orders as ro on ro.route_id = r.id
    left join public.orders as o on o.id = ro.order_id
    where r.courier_id = p_courier_id and r.status in ('assigned', 'on_route')
  ) as totals
  returning id into v_shift_id;

  return v_shift_id;
end
$function$;

create or replace function public.end_courier_shift(p_shift_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_courier_id uuid;
begin
  if auth.uid() is null
     or private.current_user_role() not in ('admin', 'operations') then
    raise exception 'Solo operaciones puede cerrar turnos.';
  end if;

  select s.courier_id into v_courier_id
  from public.courier_shifts as s
  where s.id = p_shift_id and s.ended_at is null
  for update;

  if v_courier_id is null then
    raise exception 'El turno ya está cerrado o no existe.';
  end if;

  if exists (
    select 1 from public.delivery_routes as r
    where r.courier_id = v_courier_id and r.status in ('assigned', 'on_route')
  ) then
    raise exception 'Finalizá las vueltas activas antes de cerrar el turno.';
  end if;

  update public.courier_shifts
  set ended_at = now(), ended_by = auth.uid()
  where id = p_shift_id;
end
$function$;

create or replace function public.add_order_to_courier_shift()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_courier_id uuid;
  v_delivery_fee numeric(10, 2);
  v_delivery_zone_id text;
  v_zone_name text;
  v_zone_key text;
begin
  select r.courier_id, o.delivery_fee, o.delivery_zone_id, o.zone
  into v_courier_id, v_delivery_fee, v_delivery_zone_id, v_zone_name
  from public.delivery_routes as r
  join public.orders as o on o.id = new.order_id
  where r.id = new.route_id;

  if v_courier_id is null then
    raise exception 'No se pudo identificar el cadete del pedido.';
  end if;

  v_zone_key := case
    when nullif(v_delivery_zone_id, '') is not null then 'id:' || v_delivery_zone_id
    else 'name:' || lower(coalesce(nullif(btrim(v_zone_name), ''), 'sin zona'))
  end;

  update public.courier_shifts as s
  set delivery_fee_total = s.delivery_fee_total + coalesce(v_delivery_fee, 0),
      assigned_order_count = s.assigned_order_count + 1,
      orders_without_fee_count = s.orders_without_fee_count + case when v_delivery_fee is null then 1 else 0 end,
      delivery_zone_totals = case
        when v_delivery_fee is null then s.delivery_zone_totals
        else jsonb_set(
          s.delivery_zone_totals,
          array[v_zone_key],
          jsonb_build_object(
            'name', coalesce(nullif(btrim(v_zone_name), ''), 'Zona sin identificar'),
            'total', coalesce((s.delivery_zone_totals -> v_zone_key ->> 'total')::numeric, 0) + v_delivery_fee
          ),
          true
        )
      end
  where s.courier_id = v_courier_id and s.ended_at is null;

  if not found then
    raise exception 'Iniciá el turno del cadete antes de asignarle pedidos.';
  end if;

  return new;
end
$function$;

revoke all on function public.begin_courier_shift(uuid, text) from public, anon;
grant execute on function public.begin_courier_shift(uuid, text) to authenticated;
revoke all on function public.end_courier_shift(uuid) from public, anon;
grant execute on function public.end_courier_shift(uuid) to authenticated;
revoke all on function public.add_order_to_courier_shift() from public, anon, authenticated;

drop trigger if exists route_orders_add_to_courier_shift on public.route_orders;
create trigger route_orders_add_to_courier_shift
after insert on public.route_orders
for each row execute function public.add_order_to_courier_shift();

-- Keep assignment available from the app after a courier shift has started.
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
