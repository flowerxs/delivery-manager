-- Ejecutar completo DESPUÉS de delysoft_live_import.sql y close_operating_shift.sql.
-- Agrega acciones; no elimina ni cambia el tipo de ningún pedido al instalar.
-- Bundle: order_handling_core.sql + importador canónico + cierre con exclusión de eliminados.
begin;
-- Installs local pickup / recoverable deletion. Does not modify existing orders.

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


create or replace function public.import_delysoft_orders(
  p_orders jsonb, p_version text, p_captured_at timestamptz, p_expected_closure uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  v_record jsonb; v_old public.delysoft_order_imports%rowtype; v_order public.orders%rowtype;
  v_id bigint; v_revision integer; v_date timestamp; v_address text; v_marker text; v_pya boolean; v_non_delivery boolean; v_cancelled boolean;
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
    select * into v_old from public.delysoft_order_imports where source_id = v_id;
    if found and (v_old.revision > v_revision or (v_old.revision = v_revision and v_old.disposition <> 'review')) then continue; end if;
    if v_old.source_id is not null and v_old.order_id is null and v_old.disposition in ('imported','closed','review') then
      update public.delysoft_order_imports set revision=v_revision, disposition='closed', updated_at=clock_timestamp() where source_id=v_id;
      continue;
    end if;
    if v_closed_at is not null and v_date <= (v_closed_at at time zone 'America/Montevideo') then continue; end if;
    -- Repeat the exclusion in SQL; it cannot depend solely on client/server filtering.
    v_pya := upper(translate(v_address,'áéíóúÁÉÍÓÚ','aeiouAEIOU')) ~ '\mCADETERIA[[:space:]:–—-]+PYA\M|\mPEDIDOS[[:space:]_-]*YA\M';
    v_marker := upper(translate(v_address,'áéíóúÁÉÍÓÚ','aeiouAEIOU'));
    v_marker := regexp_replace(v_marker, '^\s*\[ENTREGA\]\s*', '');
    v_marker := btrim(v_marker, E' \t\r\n–—-');
    v_non_delivery := v_marker in ('','SIN DIRECCION')
      or v_marker ~ '^(RETIRA( EN EL LOCAL)?|RETIRO( EN EL LOCAL)?|MOSTRADOR|MESA(\s+(NRO\.?\s*)?[0-9]+)?)$';
    v_cancelled := coalesce((v_record->>'cancelled')::boolean,false)
      or coalesce((v_record->>'returned')::boolean,false) or coalesce((v_record->>'creditNote')::boolean,false);
    select * into v_order from public.orders where id = v_old.order_id for update;

    if v_pya or v_non_delivery or v_cancelled then
      if v_order.id is not null and (v_order.status in ('assigned','on_route','delivered') or exists(select 1 from public.route_orders where order_id=v_order.id)) then
        v_review := v_review + 1;
        update public.delysoft_order_imports set revision=v_revision,disposition='review',updated_at=clock_timestamp() where source_id=v_id;
        continue; -- Staff must cancel the trip first; never silently change courier earnings.
      end if;
      if v_order.id is not null then delete from public.orders where id=v_order.id; end if;
      insert into public.delysoft_order_imports(source_id,revision,source_date,disposition)
      values(v_id,v_revision,v_date,case when v_pya then 'excluded_pya' when v_non_delivery then 'excluded_non_delivery' else 'cancelled' end)
      on conflict(source_id) do update set revision=excluded.revision,order_id=null,disposition=excluded.disposition,updated_at=clock_timestamp();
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
        customer_name=coalesce(nullif(v_record->>'customer',''),'Cliente Delysoft'), customer_phone=coalesce(v_record->>'phone',''),
        delivery_address=v_address,
        delivery_latitude=case when delivery_address=v_address then delivery_latitude else null end,
        delivery_longitude=case when delivery_address=v_address then delivery_longitude else null end,
        delivery_zone_id=case when delivery_address=v_address then delivery_zone_id else null end,
        delivery_fee=case when delivery_address=v_address then delivery_fee else null end,
        zone=case when delivery_address=v_address then zone else 'Verificar dirección' end
      where id=v_order.id;
      update public.delysoft_order_imports set revision=v_revision,disposition='imported',updated_at=clock_timestamp() where source_id=v_id;
      v_updated := v_updated + 1;
    else
      insert into public.orders(delysoft_order_number,customer_name,customer_phone,delivery_address,zone,status,created_at)
      values((v_record->>'number')::bigint,coalesce(nullif(v_record->>'customer',''),'Cliente Delysoft'),coalesce(v_record->>'phone',''),v_address,'Verificar dirección','preparing',v_date at time zone 'America/Montevideo')
      returning id into v_new_id;
      insert into public.delysoft_order_imports(source_id,revision,source_date,order_id,disposition)
      values(v_id,v_revision,v_date,v_new_id,'imported')
      on conflict(source_id) do update set revision=excluded.revision,order_id=excluded.order_id,disposition='imported',updated_at=clock_timestamp();
      v_imported := v_imported + 1;
    end if;
  end loop;
  update public.delysoft_sync_state set version=p_version,captured_at=p_captured_at,last_run_at=clock_timestamp() where local='MISUSHI_MVD';
  return jsonb_build_object('imported',v_imported,'updated',v_updated,'excluded',v_excluded,'review',v_review);
end;
$function$;
create or replace function public.close_operating_shift(
  p_request_id uuid,
  p_expected_last_closure uuid default null,
  p_confirm_pending boolean default false,
  p_close_day boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
  v_closed_at timestamptz := clock_timestamp();
  v_count integer;
  v_kitchen integer;
  v_pending integer;
  v_routes integer;
  v_latest uuid;
  v_order_ids uuid[];
  v_route_ids uuid[];
begin
  if auth.uid() is null or coalesce(private.current_user_role(), '') not in ('admin', 'operations') then
    raise exception 'Solo el personal del local puede cerrar el turno.';
  end if;
  if to_regclass('public.courier_shift_orders') is null then
    raise exception 'Aplicá courier_availability.sql antes de cerrar para conservar los pedidos de cada cadete.';
  end if;

  -- Freeze operational writes while the archive and cleanup commit together.
  -- Any concurrent insert waits and then belongs to the new operating turn.
  lock table public.orders, public.delivery_routes, public.route_orders,
    public.courier_locations, public.courier_shifts in exclusive mode;
  v_closed_at := clock_timestamp();
  if p_request_id is null then raise exception 'Falta identificar la solicitud de cierre.'; end if;
  if exists (select 1 from public.operating_shift_closures where id = p_request_id) then
    return p_request_id;
  end if;
  select id into v_latest from public.operating_shift_closures order by closed_at desc, id desc limit 1;
  if v_latest is distinct from p_expected_last_closure then
    raise exception 'Otra persona ya cerró el turno. Volvé a consultar el resumen antes de continuar.';
  end if;

  select count(*), count(*) filter (where status in ('pending', 'preparing')),
    count(*) filter (where status <> 'delivered')
  into v_count, v_kitchen, v_pending from public.orders where deleted_at is null;
  select count(*) into v_routes from public.delivery_routes where status in ('assigned', 'on_route');

  if (v_pending > 0 or v_routes > 0) and not p_confirm_pending then
    raise exception 'Quedan pedidos o vueltas pendientes. Revisá el aviso y confirmá el cierre de todas formas.';
  end if;
  if v_count = 0 and not exists (select 1 from public.orders) and not exists (select 1 from public.delivery_routes)
     and not exists (select 1 from public.courier_shifts where ended_at is null and (is_available or p_close_day)) then
    raise exception 'El turno ya está vacío. No hay nada para cerrar.';
  end if;

  insert into public.operating_shift_closures
    (id, closed_at, closed_by, order_count, kitchen_count, undelivered_count, active_route_count, is_day_close, archive)
  values (p_request_id, v_closed_at, auth.uid(), v_count, v_kitchen, v_pending, v_routes, p_close_day,
    jsonb_build_object(
      'orders', (select coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb) from public.orders o),
      'delivery_routes', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.delivery_routes r),
      'route_orders', (select coalesce(jsonb_agg(to_jsonb(ro)), '[]'::jsonb) from public.route_orders ro),
      'courier_shifts', (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from public.courier_shifts s where ended_at is null)
    )) returning id into v_id;

  -- Scope cleanup to the exact records archived above. New writes remain
  -- blocked by the table locks until this transaction has committed.
  select coalesce(array_agg(id), '{}'::uuid[]) into v_order_ids from public.orders;
  select coalesce(array_agg(id), '{}'::uuid[]) into v_route_ids from public.delivery_routes;
  delete from public.courier_locations where route_id = any(v_route_ids);
  delete from public.route_orders where route_id = any(v_route_ids);
  delete from public.delivery_routes where id = any(v_route_ids);
  delete from public.orders where id = any(v_order_ids);
  if p_close_day then
    -- Preserve the archived history; tomorrow starts with new working shifts.
    update public.courier_shifts set is_available = false, ended_at = v_closed_at, ended_by = auth.uid()
    where ended_at is null;
  else
    update public.courier_shifts set is_available = false where ended_at is null;
  end if;
  return v_id;
end;
$function$;
commit;
select to_regprocedure('public.manage_local_order(uuid,text)') is not null as gestionar_pedidos;
