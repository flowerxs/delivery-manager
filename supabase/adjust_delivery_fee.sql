-- Prepared migration: approval is required before applying to the shared database.
-- Installation does not change any fee. This RPC needs a verified corrected shipping amount;
-- the current Delysoft MCP does NOT provide that field. Never substitute the order total.
begin;
alter table public.courier_shift_orders add column if not exists cancelled_at timestamptz;
alter table public.courier_shift_orders add column if not exists delivery_zone_key text;

create table if not exists public.delivery_fee_adjustments (
  request_id uuid primary key,
  order_id uuid not null,
  shift_id uuid,
  courier_id uuid,
  old_fee numeric(10,2),
  new_fee numeric(10,2) not null,
  delta numeric(10,2) not null,
  old_zone text,
  new_zone text,
  request jsonb not null,
  result jsonb not null,
  adjusted_by uuid not null,
  adjusted_at timestamptz not null default clock_timestamp()
);
alter table public.delivery_fee_adjustments enable row level security;
revoke all on public.delivery_fee_adjustments from public, anon, authenticated;
grant select on public.delivery_fee_adjustments to authenticated;
drop policy if exists operations_read_fee_adjustments on public.delivery_fee_adjustments;
create policy operations_read_fee_adjustments on public.delivery_fee_adjustments
for select to authenticated using ((select private.current_user_role()) in ('admin','operations'));

create or replace function public.adjust_delivery_fee(
  p_request_id uuid, p_order_id uuid, p_expected_fee numeric, p_new_fee numeric,
  p_new_zone_id text default null, p_new_zone text default null
) returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  v_order public.orders%rowtype;
  v_history public.courier_shift_orders%rowtype;
  v_shift public.courier_shifts%rowtype;
  v_previous public.delivery_fee_adjustments%rowtype;
  v_request jsonb; v_result jsonb;
  v_shift_ids uuid[]; v_route_ids uuid[];
  v_members text[]; v_current_members text[];
  v_new_zone text; v_new_zone_id text; v_old_key text; v_new_key text;
  v_totals jsonb; v_old_total numeric; v_delta numeric;
begin
  if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then
    raise exception 'Solo el personal del local puede corregir un envío.';
  end if;
  if p_request_id is null or p_order_id is null or p_new_fee is null
     or not (p_new_fee between 0 and 10000) or p_new_fee <> round(p_new_fee,2)
     or (p_expected_fee is not null and (not (p_expected_fee between 0 and 10000) or p_expected_fee <> round(p_expected_fee,2)))
     or length(p_new_zone_id)>100 or length(p_new_zone)>150
     or (p_new_zone_id is not null and coalesce(length(btrim(p_new_zone)),0)=0)
     or (p_new_zone is not null and length(btrim(p_new_zone))=0) then
    raise exception 'El importe o la zona del envío no son válidos.';
  end if;
  v_request := jsonb_build_object('order',p_order_id,'expected',p_expected_fee,'fee',p_new_fee,
    'zone_id',nullif(btrim(p_new_zone_id),''),'zone',nullif(btrim(p_new_zone),''));
  perform pg_advisory_xact_lock(74651923,hashtext(p_request_id::text));
  select * into v_previous from public.delivery_fee_adjustments where request_id=p_request_id;
  if found then
    if v_previous.request is distinct from v_request then raise exception 'La solicitud ya se usó para otra corrección.'; end if;
    return v_previous.result || jsonb_build_object('already_applied',true);
  end if;

  -- Reserve the orders table BEFORE shift locks so a store-wide closure cannot
  -- acquire its exclusive order lock and wait for a shift held by this operation.
  lock table public.orders in row exclusive mode;
  select coalesce(array_agg(h.shift_id),'{}'::uuid[]),coalesce(array_agg(h.route_id),'{}'::uuid[]),
    coalesce(array_agg(h.route_id::text || '/' || h.shift_id::text order by h.route_id,h.shift_id),'{}'::text[])
  into v_shift_ids,v_route_ids,v_members
  from public.courier_shift_orders h where h.order_id=p_order_id and h.cancelled_at is null;
  perform s.id from public.courier_shifts s where s.id=any(v_shift_ids) order by s.id for update;
  perform r.id from public.delivery_routes r where r.id=any(v_route_ids) order by r.id for update;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found then raise exception 'El pedido ya no está en el turno operativo.'; end if;
  select coalesce(array_agg(h.route_id::text || '/' || h.shift_id::text order by h.route_id,h.shift_id),'{}'::text[])
  into v_current_members from public.courier_shift_orders h where h.order_id=p_order_id and h.cancelled_at is null;
  if v_members is distinct from v_current_members then raise exception 'La asignación cambió. Actualizá el pedido y reintentá.'; end if;
  if v_order.delivery_fee is distinct from p_expected_fee then raise exception 'El precio del envío cambió. Actualizá el pedido antes de corregirlo.'; end if;
  if cardinality(v_members)>1 then raise exception 'El pedido tiene más de un cobro activo. Revisá su historial.'; end if;
  if (v_order.status in ('assigned','on_route','delivered')) is distinct from (cardinality(v_members)=1) then
    raise exception 'La asignación y el historial no coinciden. No se modificó el envío.';
  end if;

  v_new_zone := coalesce(btrim(p_new_zone),v_order.zone);
  v_new_zone_id := case when p_new_zone is not null then nullif(btrim(p_new_zone_id),'') else v_order.delivery_zone_id end;
  v_new_key := case when nullif(v_new_zone_id,'') is not null then 'id:' || v_new_zone_id
    else 'name:' || lower(coalesce(nullif(btrim(v_new_zone),''),'sin zona')) end;
  v_delta := p_new_fee-coalesce(v_order.delivery_fee,0);

  if cardinality(v_members)=1 then
    select * into v_history from public.courier_shift_orders where order_id=p_order_id and cancelled_at is null for update;
    select * into v_shift from public.courier_shifts where id=v_history.shift_id;
    if not found or v_shift.ended_at is not null then raise exception 'El turno del cadete está cerrado. No se modificó su liquidación.'; end if;
    if v_history.courier_id is distinct from v_shift.courier_id or not exists(
      select 1 from public.route_orders ro join public.delivery_routes r on r.id=ro.route_id
      where ro.order_id=p_order_id and ro.route_id=v_history.route_id and r.courier_id=v_shift.courier_id
    ) then raise exception 'El historial no coincide con la vuelta del cadete.'; end if;
    if v_history.delivery_fee is distinct from v_order.delivery_fee or v_shift.assigned_order_count<1
      or v_shift.delivery_fee_total<coalesce(v_history.delivery_fee,0)
      or (v_history.delivery_fee is null and v_shift.orders_without_fee_count<1) then
      raise exception 'Los acumulados no coinciden con el pedido. No se modificó el envío.';
    end if;
    v_totals := v_shift.delivery_zone_totals;
    if v_history.delivery_fee is not null then
      v_old_key := coalesce(v_history.delivery_zone_key,case when nullif(v_order.delivery_zone_id,'') is not null then 'id:' || v_order.delivery_zone_id
        else 'name:' || lower(coalesce(nullif(btrim(v_history.zone),''),'sin zona')) end);
      v_old_total := coalesce((v_totals->v_old_key->>'total')::numeric,0);
      if v_old_total<v_history.delivery_fee then raise exception 'El acumulado de la zona no coincide. No se modificó el envío.'; end if;
      v_totals := jsonb_set(v_totals,array[v_old_key],jsonb_build_object('name',coalesce(v_totals->v_old_key->>'name',v_history.zone,'Zona sin identificar'),'total',v_old_total-v_history.delivery_fee),true);
    end if;
    v_totals := jsonb_set(v_totals,array[v_new_key],jsonb_build_object('name',coalesce(nullif(v_new_zone,''),'Zona sin identificar'),
      'total',coalesce((v_totals->v_new_key->>'total')::numeric,0)+p_new_fee),true);
    update public.courier_shifts set delivery_fee_total=delivery_fee_total+v_delta,
      orders_without_fee_count=orders_without_fee_count-case when v_history.delivery_fee is null then 1 else 0 end,
      delivery_zone_totals=v_totals where id=v_shift.id;
    update public.courier_shift_orders set delivery_fee=p_new_fee,zone=v_new_zone,delivery_zone_key=v_new_key
    where route_id=v_history.route_id and order_id=p_order_id;
  end if;

  update public.orders set delivery_fee=p_new_fee,zone=v_new_zone,delivery_zone_id=v_new_zone_id where id=p_order_id;
  v_result := jsonb_build_object('order_id',p_order_id,'fee',p_new_fee,'delta',v_delta,'shift_id',v_shift.id,'already_applied',false);
  insert into public.delivery_fee_adjustments(request_id,order_id,shift_id,courier_id,old_fee,new_fee,delta,old_zone,new_zone,request,result,adjusted_by)
  values(p_request_id,p_order_id,v_shift.id,v_shift.courier_id,v_order.delivery_fee,p_new_fee,v_delta,v_order.zone,v_new_zone,v_request,v_result,auth.uid());
  return v_result;
end;
$function$;
revoke all on function public.adjust_delivery_fee(uuid,uuid,numeric,numeric,text,text) from public,anon;
grant execute on function public.adjust_delivery_fee(uuid,uuid,numeric,numeric,text,text) to authenticated;
commit;
select exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='adjust_delivery_fee') as ajuste_envios_asignados_preparado;
