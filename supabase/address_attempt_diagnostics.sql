begin;
create table if not exists public.delivery_address_attempts(
 id uuid primary key default gen_random_uuid(),source_id bigint not null,order_id uuid not null,order_number bigint not null,
 input_address text not null,started_at timestamptz not null default clock_timestamp(),finished_at timestamptz,
 claimed_by uuid not null,outcome text not null default 'processing'
 check(outcome in ('processing','located','no_match','provider_error','save_rejected','interrupted')),
 trace jsonb not null default '{}'::jsonb
);
create index if not exists delivery_address_attempts_recent on public.delivery_address_attempts(started_at desc);
create index if not exists delivery_address_attempts_source on public.delivery_address_attempts(source_id,started_at desc);
alter table public.delivery_address_attempts enable row level security;
revoke all on public.delivery_address_attempts from public,anon,authenticated;
grant select on public.delivery_address_attempts to authenticated;
drop policy if exists read_delivery_address_attempts on public.delivery_address_attempts;
create policy read_delivery_address_attempts on public.delivery_address_attempts for select to authenticated
using((select private.current_user_role()) in ('admin','operations') or (select public.can_view_supervision()));
-- Claim and timestamp eligible work in ONE statement/transaction, shared by all screens.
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
create or replace function public.record_delivery_address_attempt(p_id uuid,p_outcome text,p_trace jsonb)
returns void language plpgsql security definer set search_path='' as $fn$
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal puede registrar intentos.';end if;
 if p_outcome not in ('located','no_match','provider_error','save_rejected') or p_trace is null
 or jsonb_typeof(p_trace)<>'object' or octet_length(p_trace::text)>32768
 or jsonb_typeof(p_trace->'searches') is distinct from 'array' or jsonb_typeof(p_trace->'quotes') is distinct from 'array'
 then raise exception 'Diagnóstico inválido.';end if;
 update public.delivery_address_attempts set outcome=p_outcome,finished_at=clock_timestamp(),
 trace=jsonb_build_object('parsedQuery',p_trace->'parsedQuery','searches',p_trace->'searches','quotes',p_trace->'quotes','phase',p_trace->'phase','error',p_trace->'error')
 where id=p_id and claimed_by=auth.uid() and finished_at is null;
end;$fn$;
revoke all on function public.claim_delysoft_location_attempts(bigint[]),public.record_delivery_address_attempt(uuid,text,jsonb) from public,anon;
grant execute on function public.claim_delysoft_location_attempts(bigint[]),public.record_delivery_address_attempt(uuid,text,jsonb) to authenticated;
do $events$
begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='delivery_address_attempts') then
  alter publication supabase_realtime add table public.delivery_address_attempts;
 end if;
end;$events$;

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
select to_regprocedure('public.claim_delysoft_location_attempts(bigint[])') is not null as bloqueo_entre_pantallas,
to_regclass('public.delivery_address_attempts') is not null as diagnostico_direcciones;
