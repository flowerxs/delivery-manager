-- Current courier location only. Rows are deleted when sharing stops or the route ends.
create table if not exists public.courier_locations (
  courier_id uuid primary key references public.profiles(id) on delete cascade,
  route_id uuid not null references public.delivery_routes(id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_meters double precision,
  heading_degrees double precision,
  speed_meters_per_second double precision,
  updated_at timestamptz not null default now()
);

alter table public.courier_locations enable row level security;

revoke all on public.courier_locations from public, anon;
grant select, insert, update, delete on public.courier_locations to authenticated;

drop policy if exists courier_locations_select_own on public.courier_locations;
create policy courier_locations_select_own
on public.courier_locations for select to authenticated
using (courier_id = (select auth.uid()));

drop policy if exists courier_locations_select_operations on public.courier_locations;
create policy courier_locations_select_operations
on public.courier_locations for select to authenticated
using (
  (select private.current_user_role()) in ('admin', 'operations')
  and exists (
    select 1
    from public.delivery_routes as r
    where r.id = courier_locations.route_id
      and r.status = 'on_route'
  )
  and updated_at > now() - interval '2 minutes'
);

drop policy if exists courier_locations_insert_own_active_route on public.courier_locations;
create policy courier_locations_insert_own_active_route
on public.courier_locations for insert to authenticated
with check (
  courier_id = (select auth.uid())
  and (select private.current_user_role()) = 'courier'
  and exists (
    select 1
    from public.delivery_routes as r
    where r.id = courier_locations.route_id
      and r.courier_id = (select auth.uid())
      and r.status = 'on_route'
  )
);

drop policy if exists courier_locations_update_own_active_route on public.courier_locations;
create policy courier_locations_update_own_active_route
on public.courier_locations for update to authenticated
using (
  courier_id = (select auth.uid())
  and (select private.current_user_role()) = 'courier'
)
with check (
  courier_id = (select auth.uid())
  and (select private.current_user_role()) = 'courier'
  and exists (
    select 1
    from public.delivery_routes as r
    where r.id = courier_locations.route_id
      and r.courier_id = (select auth.uid())
      and r.status = 'on_route'
  )
);

drop policy if exists courier_locations_delete_own on public.courier_locations;
create policy courier_locations_delete_own
on public.courier_locations for delete to authenticated
using (courier_id = (select auth.uid()));
