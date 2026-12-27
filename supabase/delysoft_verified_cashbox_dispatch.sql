set local lock_timeout='4s';
alter table public.orders add column delysoft_cashbox_review boolean not null default false,
 add constraint delysoft_review_stays_out_of_dispatch check (not delysoft_cashbox_review or deleted_at is not null);
alter table public.delysoft_order_imports add column dispatched_at timestamptz;

create function private.record_delysoft_departure() returns trigger
language plpgsql security definer set search_path='' as $depart$
declare source_order uuid;
begin
 if tg_op='DELETE' then
   if old.status not in ('on_route','delivered') then return old; end if;
   source_order:=old.id;
 else
   if new.status not in ('on_route','delivered') then return new; end if;
   source_order:=new.id;
 end if;
 update public.delysoft_order_imports set dispatched_at=clock_timestamp()
 where order_id=source_order and dispatched_at is null;
 if tg_op='DELETE' then return old; end if;
 return new;
end;
$depart$;
revoke all on function private.record_delysoft_departure() from public,anon,authenticated;
create trigger record_delysoft_departure_update after update of status on public.orders
 for each row when (old.status is distinct from new.status) execute function private.record_delysoft_departure();
create trigger record_delysoft_departure_delete before delete on public.orders
 for each row execute function private.record_delysoft_departure();

create function private.record_delysoft_route_departure() returns trigger
language plpgsql security definer set search_path='' as $route$
begin
 update public.delysoft_order_imports i set dispatched_at=clock_timestamp()
 from public.route_orders ro where ro.route_id=new.id and ro.order_id=i.order_id
   and i.dispatched_at is null;
 return new;
end;
$route$;
revoke all on function private.record_delysoft_route_departure() from public,anon,authenticated;
create trigger record_delysoft_route_departure after update of status on public.delivery_routes
 for each row when (old.status is distinct from new.status and new.status in ('on_route','completed'))
 execute function private.record_delysoft_route_departure();

update public.delysoft_order_imports i set dispatched_at=clock_timestamp()
where exists(select 1 from public.orders o where i.order_id=o.id and o.status in ('on_route','delivered'))
   or exists(select 1 from public.route_orders ro join public.delivery_routes r on r.id=ro.route_id
     where ro.order_id=i.order_id and r.status in ('on_route','completed'));

create or replace function delivery_internal.reconcile_delysoft_cashbox_orders(p_orders jsonb, p_version text, p_captured_at timestamp with time zone, p_expected_closure uuid, p_turn text, p_metadata_complete boolean)
returns jsonb language plpgsql security definer set search_path='' as $sync$



declare
  box public.delysoft_cashbox_state%rowtype;
  result jsonb;
  importable jsonb;
  rebuild boolean;
  hidden integer;
  restored integer;
  mark_time timestamptz := clock_timestamp();
begin
  if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then
    raise exception 'Solo el personal puede sincronizar los pedidos.';
  end if;
  select * into strict box from public.delysoft_cashbox_state where local='MISUSHI_MVD' for update;
  if box.state <> 'abierta' or box.pending_event is not null
     or box.turn is distinct from p_turn or box.source_version is distinct from p_version then
    raise exception 'La caja cambió durante la lectura. Volvé a sincronizar.';
  end if;
  if jsonb_typeof(p_orders) is distinct from 'array' or jsonb_array_length(p_orders)>1000
     or p_captured_at is null or p_captured_at<clock_timestamp()-interval '15 minutes'
     or p_captured_at>clock_timestamp()+interval '5 minutes'
     or p_captured_at<=box.rebuild_after then
    return jsonb_build_object('awaitingOrders',true);
  end if;
  lock table public.orders in share row exclusive mode;
  -- A deliberate removal follows the original Delysoft ID through caja changes.
  -- Orders in ESPERA have no local removal and stay eligible for reentry.
  select coalesce(jsonb_agg(p order by ordinal),'[]'::jsonb) into p_orders
  from jsonb_array_elements(p_orders) with ordinality as incoming(p,ordinal)
  where not exists (
    select 1 from public.order_local_overrides h
    where h.handling='deleted' and h.source_id::text=p->>'id'
  ) and not exists (
    select 1 from public.delysoft_order_imports i
    where i.source_id::text=p->>'id' and i.dispatched_at is not null
  );
  if exists(select 1 from public.delysoft_sync_state where local='MISUSHI_MVD' and captured_at>p_captured_at) then
    return jsonb_build_object('awaitingOrders',true);
  end if;
  select coalesce(jsonb_agg(
    case when p->>'cashboxOrderState'='active' and (p->>'cashboxOrderId') ~ '^[1-9][0-9]{0,15}$' then p
         when p->>'cashboxOrderState'='holding' then p
         else p || '{"cashboxOrderState":"review"}'::jsonb end
    order by ordinal),'[]'::jsonb) into p_orders
  from jsonb_array_elements(p_orders) with ordinality incoming(p,ordinal);
  rebuild := box.rebuild_after is not null and coalesce(p_metadata_complete,false);

  update public.orders o
  set deleted_at=mark_time,delysoft_hold_at=mark_time,delysoft_cashbox_review=i.dispatched_at is null and not rebuild
  from public.delysoft_order_imports i
  where i.order_id=o.id and o.deleted_at is null and o.status in ('pending','preparing','ready')
    and not exists(select 1 from public.route_orders r where r.order_id=o.id)
    and (i.dispatched_at is not null or (box.rebuild_after is not null
     and not exists(select 1 from jsonb_array_elements(p_orders) p where p->>'id'=i.source_id::text)));
  get diagnostics hidden=row_count;

  update public.orders o set deleted_at=null,delysoft_hold_at=null,delysoft_cashbox_review=false
  from public.delysoft_order_imports i
  where i.order_id=o.id and o.delysoft_hold_at is not null and o.deleted_at=o.delysoft_hold_at
    and o.status in ('pending','preparing','ready')
    and not exists(select 1 from public.order_local_overrides h where h.source_id=i.source_id and h.handling='deleted')
    and exists(select 1 from jsonb_array_elements(p_orders) p where p->>'id'=i.source_id::text
      and p->>'cashboxOrderState'='active' and (p->>'revision')::int >= i.revision);
  get diagnostics restored=row_count;

  -- Delysoft can renumber a reentered ticket without bumping its revision.
  update public.orders o set delysoft_order_number=(p->>'number')::bigint
  from public.delysoft_order_imports i join jsonb_array_elements(p_orders) p
    on p->>'id'=i.source_id::text
  where o.id=i.order_id and o.deleted_at is null and o.status in ('pending','preparing','ready')
    and p->>'cashboxOrderState'='active' and (p->>'revision')::int=i.revision
    and o.delysoft_order_number is distinct from (p->>'number')::bigint;

  select coalesce(jsonb_agg(p order by ordinal),'[]'::jsonb) into importable
  from jsonb_array_elements(p_orders) with ordinality rows(p,ordinal)
  where p->>'cashboxOrderState' is distinct from 'holding';

  result := delivery_internal.import_delysoft_orders(importable,p_version,p_captured_at,p_expected_closure);
  -- Keep unverified orders visible in the review list and out of dispatch.
  update public.orders o
  set deleted_at=coalesce(o.deleted_at,mark_time), delysoft_hold_at=coalesce(o.delysoft_hold_at,mark_time),
      delysoft_cashbox_review=p->>'cashboxOrderState'='review'
  from public.delysoft_order_imports i join jsonb_array_elements(p_orders) p on p->>'id'=i.source_id::text
  where o.id=i.order_id and i.revision <= (p->>'revision')::integer
    and (o.deleted_at is null or o.deleted_at=o.delysoft_hold_at)
    and o.status in ('pending','preparing','ready')
    and p->>'cashboxOrderState' in ('holding','review')
    and not exists(select 1 from public.route_orders r where r.order_id=o.id);

  -- Record confirmation only from Delysoft's explicit state and the current cashbox.
  update public.delysoft_order_imports i
  set reentered_at=p_captured_at, reentered_cashbox_id=(p->>'cashboxOrderId')::bigint
  from jsonb_array_elements(importable) p
  where i.source_id::text=p->>'id'
    and i.revision=(p->>'revision')::integer and i.order_id is not null
    and p->>'cashboxOrderState'='active' and p->>'cashboxReentered'='true'
    and p->>'cashboxOrderId' ~ '^[1-9][0-9]{0,15}$'
    and i.reentered_cashbox_id is distinct from (p->>'cashboxOrderId')::bigint;

  if rebuild then
    update public.delysoft_cashbox_state set rebuild_after=null where local='MISUSHI_MVD';
  end if;
  return result || jsonb_build_object('held',hidden,'restored',restored,'awaitingOrders',box.rebuild_after is not null and not rebuild);
end;

$sync$;

update public.delysoft_cashbox_state c set rebuild_after=coalesce(
 c.rebuild_after,(select s.captured_at-interval '1 millisecond' from public.delysoft_sync_state s where s.local=c.local))
 where c.local='MISUSHI_MVD' and c.initialized;
notify pgrst,'reload schema';