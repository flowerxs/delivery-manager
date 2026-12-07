begin;

create table if not exists public.delysoft_sync_events (
  id bigint generated always as identity primary key,
  attempted_at timestamptz not null default clock_timestamp(),
  captured_at timestamptz,
  outcome text not null check (outcome in ('ok', 'sin_cambios', 'pc1_atrasada', 'reloj_pc1', 'error_fuente', 'error_base')),
  imported integer not null check (imported >= 0),
  located integer not null check (located >= 0)
);

create index if not exists delysoft_sync_events_attempt_idx on public.delysoft_sync_events (attempted_at desc);
alter table public.delysoft_sync_events enable row level security;
revoke all on public.delysoft_sync_events from public, anon, authenticated;
grant select on public.delysoft_sync_events to authenticated;

drop policy if exists operations_read_delysoft_sync_events on public.delysoft_sync_events;
create policy operations_read_delysoft_sync_events on public.delysoft_sync_events for select to authenticated
  using (coalesce(private.current_user_role(), '') in ('admin', 'operations'));

create or replace function public.record_delysoft_sync_event(
  p_outcome text, p_captured_at timestamptz, p_imported integer, p_located integer
) returns void language plpgsql security definer set search_path = '' as $function$
begin
  if auth.uid() is null or coalesce(private.current_user_role(), '') not in ('admin', 'operations') then
    raise exception 'Permiso insuficiente.' using errcode = '42501';
  end if;

  insert into public.delysoft_sync_events (captured_at, outcome, imported, located)
  values (p_captured_at, p_outcome, p_imported, p_located);
end;
$function$;

revoke all on function public.record_delysoft_sync_event(text, timestamptz, integer, integer) from public, anon;
grant execute on function public.record_delysoft_sync_event(text, timestamptz, integer, integer) to authenticated;

commit;
