-- BEGIN DELYSOFT DELIVERY CLEANUP
-- Run after delysoft_live_import.sql. Only the four verified mistaken imports are corrected.
-- The private archive permits restoration. No actual delivery or courier total is changed.
begin;
create table if not exists private.delysoft_import_corrections (
  source_id bigint primary key,
  archived_at timestamptz not null default clock_timestamp(),
  order_row jsonb not null,
  import_row jsonb not null
);
alter table private.delysoft_import_corrections enable row level security;
revoke all on private.delysoft_import_corrections from public, anon, authenticated;

do $cleanup$
declare
  v_source_ids bigint[] := array[428500,428505,428510,428504]::bigint[];
  v_order_ids uuid[];
begin
  lock table public.orders in share row exclusive mode;
  perform pg_advisory_xact_lock(74651922);
  if exists (
    select 1 from public.delysoft_order_imports i join public.orders o on o.id=i.order_id
    where i.source_id=any(v_source_ids)
      and (o.status not in ('pending','preparing','ready') or exists(select 1 from public.route_orders r where r.order_id=o.id))
  ) then
    raise exception 'Uno de los registros a corregir ya tiene una vuelta o una entrega. No se eliminó ninguno: revisalo antes de continuar.';
  end if;
  insert into private.delysoft_import_corrections(source_id,order_row,import_row)
  select i.source_id,to_jsonb(o),to_jsonb(i)
  from public.delysoft_order_imports i join public.orders o on o.id=i.order_id
  where i.source_id=any(v_source_ids)
  on conflict(source_id) do nothing;

  select coalesce(array_agg(order_id) filter(where order_id is not null),'{}'::uuid[])
  into v_order_ids from public.delysoft_order_imports where source_id=any(v_source_ids);
  delete from public.orders where id=any(v_order_ids);
  update public.delysoft_order_imports set order_id=null,disposition='excluded_non_delivery',updated_at=clock_timestamp()
  where source_id=any(v_source_ids);

  -- Preserve the store's on/off choice. Invalidate the old version so today's deliveries are reread.
  update public.delysoft_sync_state set delivery_only=true,version=null,last_run_at=null
  where local='MISUSHI_MVD';
end;
$cleanup$;
commit;

select
  (select delivery_only from public.delysoft_sync_state where local='MISUSHI_MVD') as solo_entregas,
  (select count(*) from private.delysoft_import_corrections) as registros_corregidos_con_respaldo,
  (select enabled from public.delysoft_sync_state where local='MISUSHI_MVD') as importacion_activada;
