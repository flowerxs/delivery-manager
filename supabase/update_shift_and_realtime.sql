-- Actualizacion completa de turnos y sincronizacion - 2026-12-02
-- Ejecutar TODO el archivo en Supabase > SQL Editor, con el rol postgres.
-- Requiere las tablas y funciones originales del proyecto ya instaladas.
-- No ejecuta un cierre ni borra pedidos: instala las funciones y conserva los datos.
-- Fuentes: courier_availability.sql, close_operating_shift.sql, realtime_operations.sql.
begin;

-- Archivo: supabase/courier_availability.sql
-- Run after courier_shifts.sql and BEFORE the updated close_operating_shift.sql.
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

-- Archivo: supabase/close_operating_shift.sql
-- Apply in Supabase SQL Editor before using the store-wide Close Shift button.
alter table public.courier_shifts add column if not exists is_available boolean not null default false;

create table if not exists public.operating_shift_closures (
  id uuid primary key default gen_random_uuid(),
  closed_at timestamptz not null default now(),
  closed_by uuid not null references public.profiles(id),
  order_count integer not null,
  kitchen_count integer not null,
  undelivered_count integer not null,
  active_route_count integer not null,
  archive jsonb not null
);
alter table public.operating_shift_closures add column if not exists is_day_close boolean not null default false;
alter table public.operating_shift_closures enable row level security;
revoke all on public.operating_shift_closures from public, anon, authenticated;
grant select on public.operating_shift_closures to authenticated;
drop policy if exists operations_read_closures on public.operating_shift_closures;
create policy operations_read_closures on public.operating_shift_closures
for select to authenticated
using ((select private.current_user_role()) in ('admin', 'operations'));

-- Remove the previous signature so PostgREST never resolves an old overload.
drop function if exists public.close_operating_shift(uuid, uuid, boolean);
create or replace function public.close_operating_shift(
  p_request_id uuid,
  p_expected_last_closure uuid default null,
  p_confirm_pending boolean default false,
  p_close_day boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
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
  into v_count, v_kitchen, v_pending from public.orders;
  select count(*) into v_routes from public.delivery_routes where status in ('assigned', 'on_route');

  if (v_pending > 0 or v_routes > 0) and not p_confirm_pending then
    raise exception 'Quedan pedidos o vueltas pendientes. Revisá el aviso y confirmá el cierre de todas formas.';
  end if;
  if v_count = 0 and not exists (select 1 from public.delivery_routes)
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
  select coalesce(array_agg(id), '{}'::uuid[]) into v_order_ids from public.orders;
  select coalesce(array_agg(id), '{}'::uuid[]) into v_route_ids from public.delivery_routes;
  delete from public.courier_locations where route_id = any(v_route_ids);
  delete from public.route_orders where route_id = any(v_route_ids);
  delete from public.delivery_routes where id = any(v_route_ids);
  delete from public.orders where id = any(v_order_ids);
  if p_close_day then
    -- Preserve the archived history; tomorrow starts with new working shifts.
    update public.courier_shifts set is_available = false, ended_at = v_closed_at, ended_by = auth.uid()
    where ended_at is null;
  else
    update public.courier_shifts set is_available = false where ended_at is null;
  end if;
  return v_id;
end;
$function$;

revoke all on function public.close_operating_shift(uuid, uuid, boolean, boolean) from public, anon;
grant execute on function public.close_operating_shift(uuid, uuid, boolean, boolean) to authenticated;

-- Archivo: supabase/realtime_operations.sql
-- Enable live events for operational screens. Safe to run again.
do $realtime$
declare
  v_table text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'No existe la publicación supabase_realtime. Habilitá Realtime en el proyecto de Supabase.';
  end if;
  foreach v_table in array array['orders', 'delivery_routes', 'route_orders', 'courier_shifts', 'courier_shift_orders', 'profiles', 'courier_locations', 'operating_shift_closures'] loop
    if to_regclass('public.' || v_table) is not null and not exists (
      select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end;
$realtime$;

commit;

-- Comprobacion final: las cuatro columnas deben mostrar true.
select
  to_regclass('public.courier_shift_orders') is not null as historial_cadetes,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'courier_shifts' and column_name = 'is_available') as disponibilidad_cadetes,
  to_regprocedure('public.close_operating_shift(uuid,uuid,boolean,boolean)') is not null as cierre_turno_y_jornada,
  (select count(*) = 8 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('orders','delivery_routes','route_orders','courier_shifts','courier_shift_orders','profiles','courier_locations','operating_shift_closures')) as eventos_en_todas_las_tablas;
