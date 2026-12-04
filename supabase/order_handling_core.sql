-- Installs local pickup / recoverable deletion. Does not modify existing orders.
begin;
alter table public.orders add column if not exists fulfillment_type text not null default 'delivery'
  check(fulfillment_type in ('delivery','pickup'));
alter table public.orders add column if not exists deleted_at timestamptz;
create table if not exists public.order_local_overrides (
  order_id uuid primary key, source_id bigint unique,
  handling text not null check(handling in ('pickup','deleted')),
  changed_by uuid not null, changed_at timestamptz not null default clock_timestamp()
);
alter table public.order_local_overrides enable row level security;
revoke all on public.order_local_overrides from public, anon, authenticated;
grant select on public.order_local_overrides to authenticated;
drop policy if exists operations_read_order_overrides on public.order_local_overrides;
create policy operations_read_order_overrides on public.order_local_overrides for select to authenticated
using ((select private.current_user_role()) in ('admin','operations'));

create table if not exists public.order_local_action_log (
  id uuid primary key default gen_random_uuid(), order_id uuid not null,
  action text not null check(action in ('pickup','delivery','delete','restore')),
  before_data jsonb not null, after_data jsonb not null,
  changed_by uuid not null, changed_at timestamptz not null default clock_timestamp()
);
alter table public.order_local_action_log enable row level security;
revoke all on public.order_local_action_log from public, anon, authenticated;
grant select on public.order_local_action_log to authenticated;
drop policy if exists operations_read_order_action_log on public.order_local_action_log;
create policy operations_read_order_action_log on public.order_local_action_log for select to authenticated
using ((select private.current_user_role()) in ('admin','operations'));

create or replace function public.manage_local_order(p_order_id uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare v_order public.orders%rowtype; v_after public.orders%rowtype; v_source bigint; v_handling text;
begin
  if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then
    raise exception 'Solo el personal del local puede gestionar pedidos.';
  end if;
  if p_action is null or p_action not in ('pickup','delivery','delete','restore') then
    raise exception 'La acción elegida no es válida.';
  end if;
  -- Matches import and store closure lock order; cannot race assignment/import.
  lock table public.orders in share row exclusive mode;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found then raise exception 'El pedido ya no está en el turno actual. Actualizá la pantalla.'; end if;
  if v_order.status in ('assigned','on_route','delivered') or exists(select 1 from public.route_orders where order_id=p_order_id) then
    raise exception 'El pedido tiene una vuelta o una entrega registrada. Cancelá la vuelta si corresponde antes de cambiarlo; sus cobros se conservan.';
  end if;
  if (p_action='delete' and v_order.deleted_at is not null)
    or (p_action='restore' and v_order.deleted_at is null)
    or (p_action='pickup' and v_order.fulfillment_type='pickup' and v_order.deleted_at is null)
    or (p_action='delivery' and v_order.fulfillment_type='delivery' and v_order.deleted_at is null) then
    return jsonb_build_object('already_applied',true);
  end if;
  if v_order.deleted_at is not null and p_action<>'restore' then
    raise exception 'Restaurá primero el pedido eliminado.';
  end if;
  select source_id into v_source from public.delysoft_order_imports where order_id=p_order_id;
  update public.orders set
    fulfillment_type=case when p_action='pickup' then 'pickup' when p_action='delivery' then 'delivery' else fulfillment_type end,
    deleted_at=case when p_action='delete' then clock_timestamp() when p_action='restore' then null else deleted_at end
  where id=p_order_id returning * into v_after;
  v_handling:=case when v_after.deleted_at is not null then 'deleted' when v_after.fulfillment_type='pickup' then 'pickup' else null end;
  if v_handling is not null then
    insert into public.order_local_overrides(order_id,source_id,handling,changed_by)
    values(p_order_id,v_source,v_handling,auth.uid())
    on conflict(order_id) do update set source_id=excluded.source_id,handling=excluded.handling,changed_by=excluded.changed_by,changed_at=clock_timestamp();
  else
    delete from public.order_local_overrides where order_id=p_order_id;
    -- Obtain the latest source revision when the local decision is reversed.
    if v_source is not null then update public.delysoft_sync_state set version=null,last_run_at=null where local='MISUSHI_MVD'; end if;
  end if;
  insert into public.order_local_action_log(order_id,action,before_data,after_data,changed_by)
  values(p_order_id,p_action,to_jsonb(v_order),to_jsonb(v_after),auth.uid());
  return jsonb_build_object('action',p_action,'fulfillment_type',v_after.fulfillment_type,'deleted',v_after.deleted_at is not null);
end;
$function$;
revoke all on function public.manage_local_order(uuid,text) from public,anon;
grant execute on function public.manage_local_order(uuid,text) to authenticated;

create or replace function public.require_dispatchable_order()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
  perform 1 from public.orders where id=new.order_id and fulfillment_type='delivery' and deleted_at is null and status='ready' for update;
  if not found then raise exception 'El pedido fue eliminado o retira en el local. No puede asignarse a un cadete.'; end if;
  return new;
end;
$function$;
revoke all on function public.require_dispatchable_order() from public,anon,authenticated;
drop trigger if exists require_dispatchable_order on public.route_orders;
create trigger require_dispatchable_order before insert or update of order_id on public.route_orders
for each row execute function public.require_dispatchable_order();
commit;
