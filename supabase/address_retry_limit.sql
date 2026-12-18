-- Stop after three automatic attempts for the same order and unchanged address.
-- Existing diagnostic history counts; manual verification remains available.
begin;
create or replace function public.claim_delysoft_location_attempts(p_source_ids bigint[])
returns table(source_id bigint,attempt_id uuid,order_id uuid,order_number bigint,input_address text,order_status text) language plpgsql security definer set search_path='' as $fn$
declare v record;v_attempt uuid;v_now timestamptz:=clock_timestamp();
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal puede ubicar pedidos.';end if;
 if p_source_ids is null or cardinality(p_source_ids)>3 then raise exception 'Máximo tres direcciones por lote.';end if;
 for v in
  select i.source_id,o.id order_id,o.delysoft_order_number,o.delivery_address,o.status order_status
  from public.delysoft_order_imports i join public.orders o on o.id=i.order_id
  where i.source_id=any(p_source_ids) and i.disposition='imported'
   and (i.location_attempted_at is null or i.location_attempted_at<v_now-interval '2 minutes')
   and o.fulfillment_type='delivery' and o.deleted_at is null and o.status in ('pending','preparing','ready')
   and (o.delivery_latitude is null or o.delivery_longitude is null or o.delivery_fee is null or o.delivery_zone_id is null)

   and (select count(*) from public.delivery_address_attempts a
        where a.order_id=o.id and a.input_address=o.delivery_address)<3
  order by i.source_id for update of i skip locked
 loop
  update public.delysoft_order_imports i set location_attempted_at=v_now where i.source_id=v.source_id;
  update public.delivery_address_attempts a set outcome='interrupted',finished_at=v_now where a.source_id=v.source_id and a.finished_at is null;
  insert into public.delivery_address_attempts(source_id,order_id,order_number,input_address,claimed_by,started_at)
  values(v.source_id,v.order_id,v.delysoft_order_number,v.delivery_address,auth.uid(),v_now) returning id into v_attempt;
  return query select v.source_id,v_attempt,v.order_id,v.delysoft_order_number,v.delivery_address,v.order_status;
 end loop;
end;$fn$;

-- Computed filter keeps exhausted addresses out of the automatic queue, across devices.
create or replace function public.delysoft_location_retry_allowed(public.delysoft_order_imports)
returns boolean language sql stable security definer set search_path='' as $retry$
 select coalesce(private.current_user_role(),'') in ('admin','operations') and exists(
  select 1 from public.orders o where o.id=$1.order_id
  and (select count(*) from public.delivery_address_attempts a
       where a.order_id=o.id and a.input_address=o.delivery_address)<3
 );
$retry$;
revoke all on function public.delysoft_location_retry_allowed(public.delysoft_order_imports) from public,anon;
grant execute on function public.delysoft_location_retry_allowed(public.delysoft_order_imports) to authenticated;

notify pgrst,'reload schema';
commit;
