set local lock_timeout='4s';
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
  );
  if exists(select 1 from public.delysoft_sync_state where local='MISUSHI_MVD' and captured_at>p_captured_at) then
    return jsonb_build_object('awaitingOrders',true);
  end if;
  rebuild := box.rebuild_after is not null and coalesce(p_metadata_complete,false);

  update public.orders o
  set deleted_at=mark_time,delysoft_hold_at=mark_time
  from public.delysoft_order_imports i
  where i.order_id=o.id and o.deleted_at is null and o.status in ('pending','preparing','ready')
    and not exists(select 1 from public.route_orders r where r.order_id=o.id)
    and (exists(select 1 from jsonb_array_elements(p_orders) p where p->>'id'=i.source_id::text
         and p->>'cashboxOrderState'='holding' and (p->>'revision')::int >= i.revision)
         or (rebuild and not exists(select 1 from jsonb_array_elements(p_orders) p where p->>'id'=i.source_id::text)));
  get diagnostics hidden=row_count;

  update public.orders o set deleted_at=null,delysoft_hold_at=null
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