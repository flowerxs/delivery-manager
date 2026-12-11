begin;
create schema if not exists private;
alter table public.orders add column if not exists ready_at timestamptz;
alter table public.orders add column if not exists dispatch_assigned_at timestamptz;
create or replace function private.stamp_order_dispatch_times()
returns trigger language plpgsql set search_path='' as $fn$
begin
 if tg_op='INSERT' then
  new.ready_at:=case when new.status='ready' then clock_timestamp() else null end;
  new.dispatch_assigned_at:=case when new.status='assigned' then clock_timestamp() else null end;
 else
  -- Only a real status transition may set these timestamps; clients cannot backdate them.
  new.ready_at:=old.ready_at;
  new.dispatch_assigned_at:=old.dispatch_assigned_at;
  if new.status is distinct from old.status then
   if new.status='ready' then
    new.ready_at:=clock_timestamp();
    new.dispatch_assigned_at:=null;
   elsif new.status in ('pending','preparing') then
    new.ready_at:=null;
    new.dispatch_assigned_at:=null;
   elsif new.status='assigned' then
    new.dispatch_assigned_at:=clock_timestamp();
   end if;
  end if;
 end if;
 return new;
end;$fn$;
revoke all on function private.stamp_order_dispatch_times() from public,anon,authenticated;
drop trigger if exists stamp_order_dispatch_times on public.orders;
create trigger stamp_order_dispatch_times before insert or update on public.orders
for each row execute function private.stamp_order_dispatch_times();
comment on column public.orders.ready_at is 'Server time of the current ready cycle. Never backfilled from order creation.';
comment on column public.orders.dispatch_assigned_at is 'Server time of assignment in the current ready cycle. This is not the courier departure time.';
notify pgrst,'reload schema';
commit;
select exists(select 1 from pg_trigger where tgrelid='public.orders'::regclass and tgname='stamp_order_dispatch_times' and not tgisinternal and tgenabled='O') as medir_listo_hasta_asignacion;
