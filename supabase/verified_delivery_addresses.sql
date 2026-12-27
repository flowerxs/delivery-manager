-- Prepared upgrade. Does not change existing orders, prices or routes.
begin;
create table if not exists public.verified_delivery_addresses(
 memory_key text primary key check(memory_key ~ '^[a-f0-9]{64}$'),
 canonical_key text not null check(canonical_key ~ '^[a-f0-9]{64}$'),
 canonical_query text not null check(length(canonical_query) between 3 and 180),
 door text not null check(door ~ '^[1-9][0-9]{0,4}( bis)?$'),
 conflicted boolean not null default false,
 verified_by uuid not null,
 verified_at timestamptz not null default clock_timestamp()
);
alter table public.verified_delivery_addresses enable row level security;
revoke all on public.verified_delivery_addresses from public,anon,authenticated;
grant select on public.verified_delivery_addresses to authenticated;
drop policy if exists staff_read_verified_addresses on public.verified_delivery_addresses;
create policy staff_read_verified_addresses on public.verified_delivery_addresses for select to authenticated using((select private.current_user_role()) in ('admin','operations'));
create or replace function public.locate_delysoft_order_with_memory(
 p_order_id uuid,p_expected_address text,p_latitude double precision,p_longitude double precision,
 p_zone_id text,p_zone_name text,p_fee numeric,
 p_memory_key text default null,p_canonical_key text default null,p_canonical_query text default null,p_door text default null
) returns void language plpgsql security definer set search_path='' as $fn$
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal puede confirmar direcciones.';end if;
 if p_memory_key is not null and (
  p_memory_key !~ '^[a-f0-9]{64}$' or p_canonical_key is null or p_canonical_key !~ '^[a-f0-9]{64}$'
  or p_door is null or p_door !~ '^[1-9][0-9]{0,4}( bis)?$'
  or p_canonical_query is null or length(p_canonical_query) not between 3 and 180
  or right(p_canonical_query,length(' '||p_door||', Montevideo')) <> ' '||p_door||', Montevideo'
 ) then raise exception 'La corrección de dirección no es válida.';end if;
 -- Use the same table/row lock order as assignment and store closure.
 lock table public.orders in row exclusive mode;
 perform 1 from public.orders where id=p_order_id and fulfillment_type='delivery' and deleted_at is null for update;
 if not found then raise exception 'El pedido cambió o ya no es para reparto.';end if;
 -- Preserve the existing original-address comparison, status and fee guards.
 perform public.locate_delysoft_order(p_order_id,p_expected_address,p_latitude,p_longitude,p_zone_id,p_zone_name,p_fee);
 if p_memory_key is not null then
  insert into public.verified_delivery_addresses(memory_key,canonical_key,canonical_query,door,verified_by)
  values(p_memory_key,p_canonical_key,p_canonical_query,p_door,auth.uid())
  on conflict(memory_key) do update set
   conflicted=public.verified_delivery_addresses.conflicted or public.verified_delivery_addresses.canonical_key<>excluded.canonical_key,
   canonical_query=case when public.verified_delivery_addresses.canonical_key=excluded.canonical_key then excluded.canonical_query else public.verified_delivery_addresses.canonical_query end,
   verified_by=auth.uid(),verified_at=clock_timestamp();
 end if;
end;$fn$;
revoke all on function public.locate_delysoft_order_with_memory(uuid,text,double precision,double precision,text,text,numeric,text,text,text,text) from public,anon;
grant execute on function public.locate_delysoft_order_with_memory(uuid,text,double precision,double precision,text,text,numeric,text,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
select to_regclass('public.verified_delivery_addresses') is not null as memoria_direcciones,
to_regprocedure('public.locate_delysoft_order_with_memory(uuid,text,double precision,double precision,text,text,numeric,text,text,text,text)') is not null as guardar_y_recordar;
