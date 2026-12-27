-- PREPARED ONLY. Shared database: obtain approval for this migration before applying.
-- No existing orders are removed by installation. Import remains disabled by default.
begin;

alter table public.orders add column if not exists delysoft_order_number bigint;
alter table public.orders add column if not exists delivery_notes text;

-- Survives operating-shift cleanup: a removed order must not come back from the next snapshot.
create table if not exists public.delysoft_order_imports (
  source_id bigint primary key,
  revision integer not null check (revision > 0),
  source_date timestamp not null,
  order_id uuid references public.orders(id) on delete set null,
  disposition text not null check (disposition in ('imported', 'excluded_pya', 'excluded_non_delivery', 'cancelled', 'review', 'closed')),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.delysoft_order_imports add column if not exists location_attempted_at timestamptz;
-- Existing exclusions stay closed to automatic retry; only future missing-address reads opt in.
alter table public.delysoft_order_imports add column if not exists awaiting_delivery_address boolean not null default false;
alter table public.delysoft_order_imports drop constraint if exists delysoft_order_imports_disposition_check;
alter table public.delysoft_order_imports add constraint delysoft_order_imports_disposition_check
  check (disposition in ('imported', 'excluded_pya', 'excluded_non_delivery', 'cancelled', 'review', 'closed'));
create table if not exists public.delysoft_sync_state (
  local text primary key check (local = 'MISUSHI_MVD'),
  enabled boolean not null default false,
  version text,
  captured_at timestamptz,
  last_run_at timestamptz
);
insert into public.delysoft_sync_state(local) values ('MISUSHI_MVD') on conflict do nothing;
-- Upgrades from the original importer remain paused until the old mistaken records are reviewed.
alter table public.delysoft_sync_state add column if not exists delivery_only boolean not null default false;
alter table public.delysoft_order_imports enable row level security;
alter table public.delysoft_sync_state enable row level security;
revoke all on public.delysoft_order_imports, public.delysoft_sync_state from public, anon, authenticated;
grant select on public.delysoft_order_imports, public.delysoft_sync_state to authenticated;

-- Local decisions survive source revisions and operating-shift cleanup.
create table if not exists public.order_local_overrides (
  order_id uuid primary key,
  source_id bigint unique,
  handling text not null check (handling in ('pickup','deleted')),
  changed_by uuid not null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table public.order_local_overrides enable row level security;
revoke all on public.order_local_overrides from public, anon, authenticated;
grant select on public.order_local_overrides to authenticated;
drop policy if exists operations_read_order_overrides on public.order_local_overrides;
create policy operations_read_order_overrides on public.order_local_overrides for select to authenticated
using ((select private.current_user_role()) in ('admin','operations'));
drop policy if exists operations_read_delysoft_imports on public.delysoft_order_imports;
create policy operations_read_delysoft_imports on public.delysoft_order_imports for select to authenticated
using ((select private.current_user_role()) in ('admin', 'operations'));
drop policy if exists operations_read_delysoft_state on public.delysoft_sync_state;
create policy operations_read_delysoft_state on public.delysoft_sync_state for select to authenticated
using ((select private.current_user_role()) in ('admin', 'operations'));

create or replace function public.delysoft_is_pickup(p_address text,p_modality text,p_notes text)
returns boolean language sql immutable set search_path='' as $pickup$
 with normalized as (select
 upper(translate(coalesce(p_address,''),'áéíóúÁÉÍÓÚ','aeiouAEIOU')) address,
 upper(translate(coalesce(p_notes,''),'áéíóúÁÉÍÓÚ','aeiouAEIOU')) notes,
 upper(btrim(coalesce(p_modality,''))) modality),
 markers as (select *,btrim(regexp_replace(address,'^\s*\[ENTREGA\]\s*',''),E' \t\r\n–—-') marker from normalized)
 select modality ~ '^(RETIRO|RETIRA|PICKUP|TAKE[[:space:]-]*AWAY|PARA LLEVAR|LLEVAR|MYS|MESA|MOSTRADOR)$'
 or marker ~ '^(LLEVAR|MOSTRADOR|MESA(\s+(NRO\.?\s*)?[0-9]+)?)$'
 or regexp_replace(notes,'\mNO\s+(RETIRA|RETIRAR|RETIRO)\M','','g')
 ~ '\m(TAKE[[:space:]-]*AWAY|MYS|PARA\s+LLEVAR|RETIRA(R)?(?!\s+(EL\s+)?POS\M)|RETIRO(\s+EN\s+EL\s+LOCAL)?)\M'
 or exists(select 1 from regexp_split_to_table(translate(notes,'[]',';;'),E'[;,\n]') part where btrim(part)='LLEVAR')
 or marker ~ '\m(TAKE[[:space:]-]*AWAY|MYS|PARA\s+LLEVAR)\M'
 or marker ~ '^(RETIRA(R)?(\s+EN\s+EL\s+LOCAL)?|RETIRO(\s+EN\s+EL\s+LOCAL)?)$'
 from markers;
$pickup$;
revoke all on function public.delysoft_is_pickup(text,text,text) from public,anon;
grant execute on function public.delysoft_is_pickup(text,text,text) to authenticated;

create or replace function public.import_delysoft_orders(
  p_orders jsonb, p_version text, p_captured_at timestamptz, p_expected_closure uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  v_record jsonb; v_old public.delysoft_order_imports%rowtype; v_order public.orders%rowtype;
  v_id bigint; v_revision integer; v_date timestamp; v_address text; v_marker text; v_pickup boolean; v_pya boolean; v_non_delivery boolean; v_cancelled boolean;
  v_last_closure uuid; v_closed_at timestamptz; v_new_id uuid;
  v_imported integer := 0; v_updated integer := 0; v_excluded integer := 0; v_review integer := 0;
begin
  if auth.uid() is null or coalesce(private.current_user_role(), '') not in ('admin', 'operations') then
    raise exception 'Solo el personal del local puede importar pedidos.';
  end if;
  if not exists (select 1 from public.delysoft_sync_state where local = 'MISUSHI_MVD' and enabled and delivery_only) then
    raise exception 'La importación de Delysoft todavía no está activada.';
  end if;
  if jsonb_typeof(p_orders) is distinct from 'array' or jsonb_array_length(p_orders) > 1000
     or p_version is null or p_version !~ '^[a-f0-9]{64}$'
     or p_captured_at is null or p_captured_at > clock_timestamp() + interval '5 minutes'
     or p_captured_at < clock_timestamp() - interval '15 minutes' then
    raise exception 'La lectura de PC1 no está actualizada o no es válida.';
  end if;
  -- Same lock order as close_operating_shift. Also serializes concurrent imports from tablets/tabs.
  lock table public.orders in share row exclusive mode;
  perform pg_advisory_xact_lock(74651922);
  select id, closed_at into v_last_closure, v_closed_at from public.operating_shift_closures order by closed_at desc, id desc limit 1;
  if v_last_closure is distinct from p_expected_closure then
    raise exception 'El turno se cerró durante la lectura. Se reintentará para el nuevo turno.';
  end if;
  if exists (select 1 from public.delysoft_sync_state where local='MISUSHI_MVD' and captured_at > p_captured_at) then
    return jsonb_build_object('imported',0,'updated',0,'excluded',0,'review',0);
  end if;

  for v_record in select value from jsonb_array_elements(p_orders) loop
    v_id := (v_record->>'id')::bigint; v_revision := (v_record->>'revision')::integer;
    v_date := (v_record->>'date')::timestamp; v_address := btrim(v_record->>'address');
    if v_id is null or v_id < 1 or v_revision is null or v_revision < 1 or v_date is null
       or v_address is null or length(v_address) > 500 or length(v_record->>'customer') > 200
       or length(v_record->>'phone') > 80 or (v_record->>'number')::bigint < 1 then
      raise exception 'Datos del pedido no válidos.';
    end if;
    -- Delysoft sends local wall time without an offset. Never reload yesterday's orders.
    if v_date::date <> (clock_timestamp() at time zone 'America/Montevideo')::date
       or v_date > (clock_timestamp() at time zone 'America/Montevideo') + interval '5 minutes' then continue; end if;
    if exists(select 1 from public.order_local_overrides h where h.source_id=v_id
      and (h.handling='deleted' or not exists(select 1 from public.orders o where o.id=h.order_id))) then continue; end if;
    -- Repeat the exclusion in SQL; it cannot depend solely on client/server filtering.
    v_pya := upper(translate(v_address,'áéíóúÁÉÍÓÚ','aeiouAEIOU')) ~ '\mCADETERIA[[:space:]:–—-]+PYA\M|\mPEDIDOS[[:space:]_-]*YA\M';
    v_marker := upper(translate(v_address,'áéíóúÁÉÍÓÚ','aeiouAEIOU'));
    v_marker := regexp_replace(v_marker, '^\s*\[ENTREGA\]\s*', '');
    v_marker := btrim(v_marker, E' \t\r\n–—-');
    v_pickup := public.delysoft_is_pickup(v_address,v_record->>'modality',v_record->>'notes');
    v_non_delivery := v_pickup or v_marker in ('','SIN DIRECCION')
      or v_marker ~ '^(RETIRA( EN EL LOCAL)?|RETIRO( EN EL LOCAL)?|MOSTRADOR|MESA(\s+(NRO\.?\s*)?[0-9]+)?)$';
    v_cancelled := coalesce((v_record->>'cancelled')::boolean,false)
      or coalesce((v_record->>'returned')::boolean,false) or coalesce((v_record->>'creditNote')::boolean,false);
    select * into v_old from public.delysoft_order_imports where source_id = v_id;
    -- Observations can be enriched without changing the ticket revision.
    -- Keep this metadata-only refresh separate from assignment and delivery fees.
    if v_old.order_id is not null and v_old.revision=v_revision and v_record ? 'notes' then
      update public.orders set delivery_notes=nullif(btrim(left(v_record->>'notes',4000)),'')
      where id=v_old.order_id and delivery_notes is distinct from nullif(btrim(left(v_record->>'notes',4000)),'');
    end if;
    if v_old.source_id is not null and (v_old.revision > v_revision or (v_old.revision = v_revision
      and v_old.disposition <> 'review'
      and not (v_pickup and v_old.order_id is not null and v_old.disposition='imported')
      and not (v_old.disposition='excluded_non_delivery' and v_old.awaiting_delivery_address
        and (v_marker not in ('','SIN DIRECCION') or v_cancelled)))) then continue; end if;
    if v_old.source_id is not null and v_old.order_id is null and v_old.disposition in ('imported','closed','review') then
      update public.delysoft_order_imports set revision=v_revision, disposition='closed', updated_at=clock_timestamp() where source_id=v_id;
      continue;
    end if;
    if v_closed_at is not null and v_date <= (v_closed_at at time zone 'America/Montevideo') then continue; end if;
    select * into v_order from public.orders where id = v_old.order_id for update;

    if v_pya or v_non_delivery or v_cancelled then
      if v_order.id is not null and (v_order.status in ('assigned','on_route','delivered') or exists(select 1 from public.route_orders where order_id=v_order.id)) then
        v_review := v_review + 1;
        update public.delysoft_order_imports set revision=v_revision,disposition='review',updated_at=clock_timestamp() where source_id=v_id;
        continue; -- Staff must cancel the trip first; never silently change courier earnings.
      end if;
      if v_order.id is not null then delete from public.orders where id=v_order.id; end if;
      insert into public.delysoft_order_imports(source_id,revision,source_date,disposition,awaiting_delivery_address)
      values(v_id,v_revision,v_date,case when v_pya then 'excluded_pya' when v_non_delivery then 'excluded_non_delivery' else 'cancelled' end,
        not v_pya and not v_cancelled and not v_pickup and v_marker in ('','SIN DIRECCION'))
      on conflict(source_id) do update set revision=excluded.revision,order_id=null,disposition=excluded.disposition,
        awaiting_delivery_address=excluded.awaiting_delivery_address,updated_at=clock_timestamp();
      v_excluded := v_excluded + 1;
      continue;
    end if;

    if v_order.id is not null then
      if v_order.status in ('assigned','on_route','delivered') or exists(select 1 from public.route_orders where order_id=v_order.id) then
        v_review := v_review + 1;
        update public.delysoft_order_imports set revision=v_revision,disposition='review',updated_at=clock_timestamp() where source_id=v_id;
        continue;
      end if;
      update public.orders set
        delysoft_order_number=(v_record->>'number')::bigint,
        delivery_notes=case when v_record ? 'notes' then nullif(btrim(left(v_record->>'notes',4000)),'') else delivery_notes end,
        customer_name=coalesce(nullif(v_record->>'customer',''),'Cliente Delysoft'), customer_phone=coalesce(v_record->>'phone',''),
        delivery_address=v_address,
        delivery_latitude=case when delivery_address=v_address then delivery_latitude else null end,
        delivery_longitude=case when delivery_address=v_address then delivery_longitude else null end,
        delivery_zone_id=case when delivery_address=v_address then delivery_zone_id else null end,
        delivery_fee=case when delivery_address=v_address then delivery_fee else null end,
        zone=case when delivery_address=v_address then zone else 'Verificar dirección' end
      where id=v_order.id;
      update public.delysoft_order_imports set revision=v_revision,disposition='imported',awaiting_delivery_address=false,updated_at=clock_timestamp() where source_id=v_id;
      v_updated := v_updated + 1;
    else
      insert into public.orders(delysoft_order_number,customer_name,customer_phone,delivery_address,zone,status,created_at,delivery_notes)
      values((v_record->>'number')::bigint,coalesce(nullif(v_record->>'customer',''),'Cliente Delysoft'),coalesce(v_record->>'phone',''),v_address,'Verificar dirección','preparing',v_date at time zone 'America/Montevideo',nullif(btrim(left(v_record->>'notes',4000)),''))
      returning id into v_new_id;
      insert into public.delysoft_order_imports(source_id,revision,source_date,order_id,disposition)
      values(v_id,v_revision,v_date,v_new_id,'imported')
      on conflict(source_id) do update set revision=excluded.revision,order_id=excluded.order_id,disposition='imported',awaiting_delivery_address=false,updated_at=clock_timestamp();
      v_imported := v_imported + 1;
    end if;
  end loop;
  update public.delysoft_sync_state set version=p_version,captured_at=p_captured_at,last_run_at=clock_timestamp() where local='MISUSHI_MVD';
  return jsonb_build_object('imported',v_imported,'updated',v_updated,'excluded',v_excluded,'review',v_review);
end;
$function$;
revoke all on function public.import_delysoft_orders(jsonb,text,timestamptz,uuid) from public, anon;
grant execute on function public.import_delysoft_orders(jsonb,text,timestamptz,uuid) to authenticated;

-- Snapshot the ticket's display number without changing its unique internal sequence.
create or replace function public.delysoft_history_number() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  select coalesce(o.delysoft_order_number,o.order_number) into new.order_number from public.orders o where o.id=new.order_id;
  return new;
end;
$function$;
revoke all on function public.delysoft_history_number() from public, anon, authenticated;
drop trigger if exists delysoft_history_number on public.courier_shift_orders;
create trigger delysoft_history_number before insert on public.courier_shift_orders for each row execute function public.delysoft_history_number();

create or replace function public.locate_delysoft_order(
  p_order_id uuid, p_expected_address text, p_latitude double precision, p_longitude double precision,
  p_zone_id text, p_zone_name text, p_fee numeric
) returns void language plpgsql security definer set search_path='' as $function$
begin
  if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal del local puede verificar la dirección.'; end if;
  if p_latitude is null or not (p_latitude between -35.1 and -34.5)
     or p_longitude is null or not (p_longitude between -56.6 and -55.7)
     or coalesce(length(p_zone_id),0) not between 1 and 100 or coalesce(length(p_zone_name),0) not between 1 and 150
     or p_fee is null or not (p_fee between 0 and 10000) then raise exception 'La ubicación o tarifa no es válida para Montevideo.'; end if;
  -- Same order lock as assignment; no fee can change after the courier receives the order.
  lock table public.orders in row exclusive mode;
  perform 1 from public.orders where id=p_order_id for update;
  if exists(select 1 from public.route_orders where order_id=p_order_id) then raise exception 'El pedido ya tiene una vuelta asignada.'; end if;
  update public.orders set delivery_latitude=p_latitude,delivery_longitude=p_longitude,
    delivery_zone_id=p_zone_id,zone=p_zone_name,delivery_fee=p_fee
  where id=p_order_id and delivery_address=p_expected_address and status in ('pending','preparing','ready')
    and exists(select 1 from public.delysoft_order_imports where order_id=p_order_id and disposition='imported');
  if not found then raise exception 'El pedido cambió o ya tiene una vuelta. Actualizá e intentá nuevamente.'; end if;
end;
$function$;
revoke all on function public.locate_delysoft_order(uuid,text,double precision,double precision,text,text,numeric) from public, anon;
grant execute on function public.locate_delysoft_order(uuid,text,double precision,double precision,text,text,numeric) to authenticated;

create or replace function public.mark_delysoft_location_attempts(p_source_ids bigint[])
returns void language plpgsql security definer set search_path='' as $function$
begin
  if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal del local puede verificar direcciones.'; end if;
  if coalesce(cardinality(p_source_ids),0) > 3 then raise exception 'Demasiadas direcciones en una consulta.'; end if;
  update public.delysoft_order_imports set location_attempted_at=clock_timestamp()
  where source_id=any(p_source_ids) and disposition='imported';
end;
$function$;
revoke all on function public.mark_delysoft_location_attempts(bigint[]) from public, anon;
grant execute on function public.mark_delysoft_location_attempts(bigint[]) to authenticated;
commit;

select exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='import_delysoft_orders') as conexion_delysoft_preparada,
  (select enabled from public.delysoft_sync_state where local='MISUSHI_MVD') as importacion_activada;
-- New installations only, AFTER approval: update public.delysoft_sync_state set enabled=true,delivery_only=true where local='MISUSHI_MVD';
-- Upgrade of the initial importer: use the reviewed delysoft_delivery_only.sql bundle to back up and remove mistaken non-delivery records before resuming.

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
