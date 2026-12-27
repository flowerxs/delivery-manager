-- Approved execution required. One transaction; installation does not assign orders.
begin;
alter table public.orders add column if not exists delivery_notes text;
alter table public.delysoft_order_imports add column if not exists awaiting_delivery_address boolean not null default false;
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
create table if not exists public.order_payment_methods (
  order_id uuid primary key references public.orders(id) on delete cascade,
  route_id uuid not null references public.delivery_routes(id) on delete cascade,
  method text not null check (method in ('pos','cash','qr','transfer','paid')),
  assigned_by uuid not null,
  assigned_at timestamptz not null default clock_timestamp()
);
alter table public.order_payment_methods enable row level security;
revoke all on public.order_payment_methods from public, anon, authenticated;
grant select, insert, update on public.order_payment_methods to authenticated;
drop policy if exists staff_read_order_payments on public.order_payment_methods;
create policy staff_read_order_payments on public.order_payment_methods for select to authenticated
using ((select private.current_user_role()) in ('admin','operations'));
drop policy if exists courier_read_own_order_payments on public.order_payment_methods;
create policy courier_read_own_order_payments on public.order_payment_methods for select to authenticated
using ((select private.current_user_role())='courier' and exists (
  select 1 from public.delivery_routes r join public.route_orders ro on ro.route_id=r.id
  where r.id=order_payment_methods.route_id and ro.order_id=order_payment_methods.order_id and r.courier_id=(select auth.uid())
));
drop policy if exists staff_insert_order_payments on public.order_payment_methods;
create policy staff_insert_order_payments on public.order_payment_methods for insert to authenticated
with check ((select private.current_user_role()) in ('admin','operations') and assigned_by=(select auth.uid()) and exists (
  select 1 from public.delivery_routes r join public.route_orders ro on ro.route_id=r.id
  where r.id=order_payment_methods.route_id and ro.order_id=order_payment_methods.order_id and r.status='assigned'
));
drop policy if exists staff_update_order_payments on public.order_payment_methods;
create policy staff_update_order_payments on public.order_payment_methods for update to authenticated
using ((select private.current_user_role()) in ('admin','operations'))
with check ((select private.current_user_role()) in ('admin','operations') and assigned_by=(select auth.uid()) and exists (
  select 1 from public.delivery_routes r join public.route_orders ro on ro.route_id=r.id
  where r.id=order_payment_methods.route_id and ro.order_id=order_payment_methods.order_id and r.status='assigned'
));
create or replace function public.assign_delivery_route_with_payment(p_courier_id uuid,p_order_ids uuid[],p_payment_methods jsonb)
returns uuid language plpgsql security invoker set search_path='' as $function$
declare v_route_id uuid; v_count integer;
begin
  if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then
    raise exception 'Solo el personal del local puede asignar pagos.';
  end if;
  if p_order_ids is null or cardinality(p_order_ids)=0 or array_position(p_order_ids,null) is not null then
    raise exception 'Seleccioná los pedidos para asignar.';
  end if;
  if jsonb_typeof(p_payment_methods) is distinct from 'object' then
    raise exception 'Elegí una opción de pago para cada pedido.';
  end if;
  select count(*) into v_count from jsonb_object_keys(p_payment_methods);
  if v_count<>cardinality(p_order_ids) or exists (
    select 1 from jsonb_each(p_payment_methods) item
    where not (item.key=any(array(select id::text from unnest(p_order_ids) id)))
      or jsonb_typeof(item.value)<>'string' or (item.value#>>'{}') not in ('pos','cash','qr','transfer','paid')
  ) then raise exception 'Elegí una opción de pago válida para cada pedido.'; end if;
  -- The original assignment owns shift/route/order locks and financial triggers.
  v_route_id:=public.assign_delivery_route(p_courier_id,p_order_ids);
  insert into public.order_payment_methods(order_id,route_id,method,assigned_by)
  select id,v_route_id,p_payment_methods->>id::text,auth.uid() from unnest(p_order_ids) id
  on conflict(order_id) do update set route_id=excluded.route_id,method=excluded.method,
    assigned_by=excluded.assigned_by,assigned_at=clock_timestamp();
  return v_route_id;
end;
$function$;
revoke all on function public.assign_delivery_route_with_payment(uuid,uuid[],jsonb) from public,anon;
grant execute on function public.assign_delivery_route_with_payment(uuid,uuid[],jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
select exists(select 1 from information_schema.columns where table_schema='public' and table_name='orders' and column_name='delivery_notes') as observaciones,
exists(select 1 from information_schema.columns where table_schema='public' and table_name='delysoft_order_imports' and column_name='awaiting_delivery_address') as reintento_direccion,
to_regprocedure('public.assign_delivery_route_with_payment(uuid,uuid[],jsonb)') is not null as asignacion_con_pago;
