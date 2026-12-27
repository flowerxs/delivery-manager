-- Apply in Supabase SQL Editor before using the store-wide Close Shift button.
begin;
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
commit;
