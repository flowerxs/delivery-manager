-- Run after courier_shifts.sql and BEFORE the updated close_operating_shift.sql.
begin;
alter table public.courier_shifts add column if not exists is_available boolean not null default false;

-- Immutable per-assignment snapshots survive cleanup of the operational orders.
create table if not exists public.courier_shift_orders (
  route_id uuid not null,
  order_id uuid not null,
  shift_id uuid not null references public.courier_shifts(id),
  courier_id uuid not null references public.profiles(id),
  order_number bigint not null,
  delivery_address text not null,
  delivery_fee numeric(10,2),
  zone text,
  assigned_at timestamptz not null,
  primary key (route_id, order_id)
);
alter table public.courier_shift_orders add column if not exists delivery_zone_key text;

alter table public.courier_shift_orders enable row level security;
revoke all on public.courier_shift_orders from public, anon, authenticated;
grant select on public.courier_shift_orders to authenticated;
drop policy if exists read_courier_shift_orders on public.courier_shift_orders;
create policy read_courier_shift_orders on public.courier_shift_orders for select to authenticated
using (courier_id = (select auth.uid()) or (select private.current_user_role()) in ('admin', 'operations'));

insert into public.courier_shift_orders
  (route_id, order_id, shift_id, courier_id, order_number, delivery_address, delivery_fee, zone, assigned_at)
select r.id, o.id, s.id, r.courier_id, o.order_number, o.delivery_address, o.delivery_fee, o.zone, r.created_at
from public.route_orders ro
join public.delivery_routes r on r.id = ro.route_id
join public.orders o on o.id = ro.order_id
join public.courier_shifts s on s.courier_id = r.courier_id
  and r.created_at >= s.started_at and (s.ended_at is null or r.created_at <= s.ended_at)
on conflict (route_id, order_id) do nothing;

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
drop trigger if exists record_courier_shift_order on public.route_orders;
create trigger record_courier_shift_order after insert on public.route_orders
for each row execute function public.record_courier_shift_order();

create or replace function public.check_in_courier(p_shift_code text)
returns uuid language plpgsql security definer set search_path = '' as $body$
declare v_shift public.courier_shifts%rowtype;
begin
  if auth.uid() is null or coalesce(private.current_user_role(), '') <> 'courier' then
    raise exception 'Solo el cadete puede marcar su disponibilidad.';
  end if;
  if p_shift_code is null or p_shift_code not in ('11:30-15:30','15:00-23:00','19:30-00:00') then
    raise exception 'Elegí un turno válido.';
  end if;
  perform 1 from public.profiles where id = auth.uid() for update;
  select * into v_shift from public.courier_shifts where courier_id = auth.uid() and ended_at is null for update;
  if found then
    if v_shift.shift_code <> p_shift_code then
      raise exception 'Tenés otro turno abierto. Pedí al local que lo finalice antes de cambiar tu horario.';
    end if;
    update public.courier_shifts set is_available = true where id = v_shift.id;
    return v_shift.id;
  end if;
  insert into public.courier_shifts (courier_id, shift_code, started_by, is_available)
  values (auth.uid(), p_shift_code, auth.uid(), true) returning id into v_shift.id;
  return v_shift.id;
end;
$body$;
revoke all on function public.check_in_courier(text) from public, anon;
grant execute on function public.check_in_courier(text) to authenticated;

create or replace function public.check_out_courier()
returns void language plpgsql security definer set search_path = '' as $body$
begin
  if auth.uid() is null or coalesce(private.current_user_role(), '') <> 'courier' then
    raise exception 'Solo el cadete puede cambiar su disponibilidad.';
  end if;
  update public.courier_shifts set is_available = false where courier_id = auth.uid() and ended_at is null;
end;
$body$;
revoke all on function public.check_out_courier() from public, anon;
grant execute on function public.check_out_courier() to authenticated;

create or replace function public.require_available_courier()
returns trigger language plpgsql security definer set search_path = '' as $body$
begin
  perform 1 from public.courier_shifts where courier_id = new.courier_id and ended_at is null and is_available for update;
  if not found then raise exception 'El cadete debe ingresar y marcarse disponible antes de recibir una vuelta.'; end if;
  return new;
end;
$body$;
revoke all on function public.require_available_courier() from public, anon, authenticated;
drop trigger if exists require_available_courier on public.delivery_routes;
create trigger require_available_courier before insert on public.delivery_routes
for each row execute function public.require_available_courier();
commit;
