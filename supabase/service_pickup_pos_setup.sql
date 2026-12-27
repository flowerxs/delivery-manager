-- Retiros y asignaciones por pago. No importa ni asigna pedidos durante la instalación.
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
create or replace function public.check_in_courier_from_store(
  p_courier_id uuid,
  p_shift_code text
) returns uuid language plpgsql security definer set search_path = '' as $function$
declare
  v_shift public.courier_shifts%rowtype;
  v_has_route boolean;
begin
  if auth.uid() is null or coalesce(private.current_user_role(), '') not in ('admin','operations') then
    raise exception 'Solo el personal del local puede iniciar turnos de cadetes.';
  end if;
  if p_shift_code is null or p_shift_code not in ('11:30-15:30','15:00-23:00','19:30-00:00') then
    raise exception 'Elegí un turno válido.';
  end if;
  -- Same per-courier serialization as the courier's own check-in action.
  perform 1 from public.profiles where id=p_courier_id and role='courier' for update;
  if not found then raise exception 'El cadete elegido no existe.'; end if;
  -- Read routes before locking shifts, matching the store closure's table order.
  select exists(select 1 from public.delivery_routes where courier_id=p_courier_id and status in ('assigned','on_route')) into v_has_route;
  select * into v_shift from public.courier_shifts where courier_id=p_courier_id and ended_at is null for update;
  if found then
    if v_shift.shift_code <> p_shift_code then
      raise exception 'El cadete ya tiene otro horario abierto. Finalizá ese turno antes de cambiarlo.';
    end if;
    -- Returning after an operating-shift closure keeps ALL existing totals/history.
    update public.courier_shifts set is_available=true where id=v_shift.id;
    return v_shift.id;
  end if;
  if v_has_route then
    raise exception 'El cadete tiene una vuelta activa sin turno. Revisá esa vuelta antes de iniciar uno nuevo.';
  end if;
  insert into public.courier_shifts(courier_id,shift_code,started_by,is_available)
  values(p_courier_id,p_shift_code,auth.uid(),true) returning id into v_shift.id;
  return v_shift.id;
end;
$function$;
revoke all on function public.check_in_courier_from_store(uuid,text) from public, anon;
grant execute on function public.check_in_courier_from_store(uuid,text) to authenticated;
alter table public.courier_shifts add column if not exists pos_number integer check(pos_number between 1 and 99);
alter table public.order_payment_methods add column if not exists pos_number integer check(pos_number between 1 and 99);
alter table public.profiles add column if not exists delysoft_courier_id integer check(delysoft_courier_id between 1 and 32767);
create unique index if not exists one_profile_per_delysoft_courier on public.profiles(delysoft_courier_id) where delysoft_courier_id is not null;
create or replace function private.guard_delysoft_courier_link() returns trigger language plpgsql security definer set search_path='' as $guard$
begin
 if new.delysoft_courier_id is distinct from (case when tg_op='INSERT' then null else old.delysoft_courier_id end)
 and coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal puede vincular cadetes con Delysoft.';end if;
 return new;
end;$guard$;
revoke all on function private.guard_delysoft_courier_link() from public,anon,authenticated;
drop trigger if exists guard_delysoft_courier_link on public.profiles;
create trigger guard_delysoft_courier_link before insert or update on public.profiles for each row execute function private.guard_delysoft_courier_link();
create or replace function public.link_courier_delysoft(p_courier_id uuid,p_expected_id integer,p_delysoft_courier_id integer)
returns void language plpgsql security definer set search_path='' as $fn$
declare v_old integer;
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal puede vincular cadetes.';end if;
 if p_delysoft_courier_id is not null and p_delysoft_courier_id not between 1 and 32767 then raise exception 'Elegí un cadete válido de Delysoft.';end if;
 select delysoft_courier_id into v_old from public.profiles where id=p_courier_id and role='courier' for update;
 if not found then raise exception 'El cadete no existe.';end if;
 if v_old is distinct from p_expected_id then raise exception 'La vinculación cambió. Actualizá antes de guardar.';end if;
 update public.profiles set delysoft_courier_id=p_delysoft_courier_id where id=p_courier_id;
exception when unique_violation then raise exception 'Ese nombre de Delysoft ya está vinculado a otro cadete.';
end;$fn$;
revoke all on function public.link_courier_delysoft(uuid,integer,integer) from public,anon;
grant execute on function public.link_courier_delysoft(uuid,integer,integer) to authenticated;
create unique index if not exists one_available_courier_per_pos on public.courier_shifts(pos_number) where ended_at is null and is_available and pos_number is not null;
create or replace function private.guard_courier_pos() returns trigger language plpgsql security definer set search_path='' as $guard$
begin
 if new.pos_number is distinct from (case when tg_op='INSERT' then null else old.pos_number end)
 and coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal puede elegir el POS.';end if;
 return new;
end;$guard$;
revoke all on function private.guard_courier_pos() from public,anon,authenticated;
drop trigger if exists guard_courier_pos on public.courier_shifts;
create trigger guard_courier_pos before insert or update on public.courier_shifts for each row execute function private.guard_courier_pos();
create or replace function public.check_in_courier_with_pos(p_courier_id uuid,p_shift_code text,p_pos_number integer default null)
returns uuid language plpgsql security definer set search_path='' as $fn$
declare v_id uuid;v_old_pos integer;
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal del local puede elegir el POS.'; end if;
 if p_pos_number is not null and p_pos_number not between 1 and 99 then raise exception 'Elegí un número de POS válido.'; end if;
 if p_pos_number is not null then
  perform pg_advisory_xact_lock(76442,p_pos_number);
  if exists(select 1 from public.courier_shifts where ended_at is null and is_available and courier_id<>p_courier_id and pos_number=p_pos_number) then raise exception 'Ese POS ya lo tiene otro cadete activo.';end if;
 end if;
 v_id:=public.check_in_courier_from_store(p_courier_id,p_shift_code);
 select pos_number into v_old_pos from public.courier_shifts where id=v_id;
 if v_old_pos is distinct from p_pos_number and exists(select 1 from public.delivery_routes where courier_id=p_courier_id and status in ('assigned','on_route')) then raise exception 'Terminá la vuelta antes de cambiar el POS.';end if;
 update public.courier_shifts set pos_number=p_pos_number where id=v_id;
 return v_id;
end;$fn$;
revoke all on function public.check_in_courier_with_pos(uuid,text,integer) from public,anon;
grant execute on function public.check_in_courier_with_pos(uuid,text,integer) to authenticated;
create table if not exists public.delysoft_pos_assignments(
 id uuid primary key default gen_random_uuid(),order_id uuid not null references public.orders(id) on delete cascade,
 route_id uuid not null references public.delivery_routes(id) on delete cascade,courier_id uuid not null,
 source_id bigint not null,source_revision integer not null,pos_number integer not null,
 status text not null default 'pending' check(status in ('pending','sending','confirmed','error','cancelled')),
 payload jsonb,target_id integer,message text,attempted_at timestamptz,created_at timestamptz not null default clock_timestamp(),
 unique(order_id,route_id)
);
-- Preserve already queued POS requests and their UUIDs during an upgrade.
alter table public.delysoft_pos_assignments alter column pos_number drop not null;
alter table public.delysoft_pos_assignments add column if not exists method text not null default 'pos' check(method in ('pos','cash','qr','transfer','paid'));
alter table public.delysoft_pos_assignments add column if not exists destination_courier_id integer;
alter table public.delysoft_pos_assignments enable row level security;
revoke all on public.delysoft_pos_assignments from public,anon,authenticated;
grant select on public.delysoft_pos_assignments to authenticated;
drop policy if exists staff_read_pos_assignments on public.delysoft_pos_assignments;
create policy staff_read_pos_assignments on public.delysoft_pos_assignments for select to authenticated using((select private.current_user_role()) in ('admin','operations'));
create or replace function private.snapshot_order_pos() returns trigger language plpgsql security definer set search_path='' as $fn$
declare v_pos integer;v_courier uuid;
begin
 if new.method<>'pos' then new.pos_number:=null;return new;end if;
 select courier_id into v_courier from public.delivery_routes where id=new.route_id;
 select pos_number into v_pos from public.courier_shifts where courier_id=v_courier and ended_at is null and is_available;
 -- Keep the currently published client compatible during the SQL-first rollout.
 -- The new RPC below requires a POS; legacy assignments do not enqueue an unknown terminal.
 new.pos_number:=v_pos;return new;
end;$fn$;
create or replace function private.queue_order_pos() returns trigger language plpgsql security definer set search_path='' as $fn$
declare v_person integer;
begin
 select p.delysoft_courier_id into v_person from public.profiles p join public.delivery_routes r on r.courier_id=p.id where r.id=new.route_id;
 -- Legacy clients remain usable during SQL-first installation. The new RPC checks missing configuration.
 if (new.method='pos' and new.pos_number is null) or (new.method in ('cash','paid') and v_person is null) then return new;end if;
 insert into public.delysoft_pos_assignments(order_id,route_id,courier_id,source_id,source_revision,pos_number,method,destination_courier_id)
 select new.order_id,new.route_id,r.courier_id,i.source_id,i.revision,new.pos_number,new.method,
 case when new.method in ('cash','paid') then v_person else null end
 from public.delysoft_order_imports i join public.delivery_routes r on r.id=new.route_id
 where i.order_id=new.order_id on conflict(order_id,route_id) do nothing;
 return new;
end;$fn$;
revoke all on function private.snapshot_order_pos(),private.queue_order_pos() from public,anon,authenticated;
drop trigger if exists snapshot_order_pos on public.order_payment_methods;
create trigger snapshot_order_pos before insert or update on public.order_payment_methods for each row execute function private.snapshot_order_pos();
drop trigger if exists queue_order_pos on public.order_payment_methods;
create trigger queue_order_pos after insert or update on public.order_payment_methods for each row execute function private.queue_order_pos();
-- Persist the exact remote payload BEFORE network I/O; retries reuse the same UUID and preconditions.
create or replace function public.prepare_delysoft_pos_assignment(p_id uuid,p_target integer,p_revision integer,p_current integer)
returns boolean language plpgsql security definer set search_path='' as $fn$
declare v public.delysoft_pos_assignments%rowtype;
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'No autorizado.';end if;
 select * into v from public.delysoft_pos_assignments where id=p_id for update;
 if not found or v.status not in ('pending','sending') then return false;end if;
 if not exists(select 1 from public.delivery_routes r join public.route_orders ro on ro.route_id=r.id join public.order_payment_methods pm on pm.order_id=ro.order_id where r.id=v.route_id and ro.order_id=v.order_id and r.status in ('assigned','on_route') and pm.method=v.method and (v.method<>'pos' or pm.pos_number=v.pos_number)) then
  update public.delysoft_pos_assignments set status='cancelled',message='La vuelta cambió antes del envío.' where id=p_id;return false;
 end if;
 if v.payload is not null then return true;end if;
 if v.method in ('cash','paid') and p_target is distinct from v.destination_courier_id then raise exception 'El destino no coincide con el cadete asignado.';end if;
 if p_target is null or p_target<1 or p_target>32767 or p_revision is distinct from v.source_revision then
  update public.delysoft_pos_assignments set status='error',message='El pedido cambió en Delysoft. Revisá su asignación.' where id=p_id;return false;
 end if;
 update public.delysoft_pos_assignments set status='sending',target_id=p_target,payload=jsonb_build_object('local','MISUSHI_MVD','solicitud_id',id,'cadete_id',p_target,'pedidos',jsonb_build_array(jsonb_build_object('pedido_id',source_id,'revision',p_revision,'cadete_actual',p_current))) where id=p_id;
 return true;
end;$fn$;
create or replace function public.record_delysoft_pos_status(p_id uuid,p_status text,p_message text default null)
returns void language plpgsql security definer set search_path='' as $fn$
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'No autorizado.';end if;
 if p_status not in ('pending','sending','confirmed','error') then raise exception 'Estado inválido.';end if;
 update public.delysoft_pos_assignments set status=p_status,message=left(p_message,200),attempted_at=clock_timestamp() where id=p_id and status in ('pending','sending');
end;$fn$;
revoke all on function public.prepare_delysoft_pos_assignment(uuid,integer,integer,integer),public.record_delysoft_pos_status(uuid,text,text) from public,anon;
grant execute on function public.prepare_delysoft_pos_assignment(uuid,integer,integer,integer),public.record_delysoft_pos_status(uuid,text,text) to authenticated;
create or replace function public.assign_delivery_route_with_delysoft(p_courier_id uuid,p_order_ids uuid[],p_payment_methods jsonb)
returns uuid language plpgsql security invoker set search_path='' as $fn$
declare v_pos integer;
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal puede asignar pagos.';end if;
 if jsonb_typeof(p_payment_methods) is distinct from 'object' then raise exception 'Elegí una opción de pago para cada pedido.';end if;
 select pos_number into v_pos from public.courier_shifts where courier_id=p_courier_id and ended_at is null and is_available for update;
 if v_pos is null and exists(select 1 from jsonb_each_text(p_payment_methods) where value='pos') then raise exception 'Elegí el POS del cadete desde Cadetes antes de asignar un pedido con POS.';end if;
 if exists(select 1 from public.delysoft_order_imports i where i.order_id=any(p_order_ids) and p_payment_methods->>i.order_id::text in ('cash','paid'))
 and not exists(select 1 from public.profiles where id=p_courier_id and delysoft_courier_id is not null) then raise exception 'Vinculá el cadete con su nombre en Delysoft desde Cadetes antes de asignarle EFECTIVO o PAGO.';end if;
 return public.assign_delivery_route_with_payment(p_courier_id,p_order_ids,p_payment_methods);
end;$fn$;
revoke all on function public.assign_delivery_route_with_delysoft(uuid,uuid[],jsonb) from public,anon;
grant execute on function public.assign_delivery_route_with_delysoft(uuid,uuid[],jsonb) to authenticated;
-- Compatibility alias, sharing exactly one assignment implementation.
create or replace function public.assign_delivery_route_with_pos(p_courier_id uuid,p_order_ids uuid[],p_payment_methods jsonb)
returns uuid language sql security invoker set search_path='' as $alias$
 select public.assign_delivery_route_with_delysoft(p_courier_id,p_order_ids,p_payment_methods);
$alias$;
revoke all on function public.assign_delivery_route_with_pos(uuid,uuid[],jsonb) from public,anon;
grant execute on function public.assign_delivery_route_with_pos(uuid,uuid[],jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
select to_regprocedure('public.delysoft_is_pickup(text,text,text)') is not null as excluir_retiros,
to_regprocedure('public.check_in_courier_with_pos(uuid,text,integer)') is not null as pos_por_turno,
to_regprocedure('public.assign_delivery_route_with_delysoft(uuid,uuid[],jsonb)') is not null as asignacion_todos_los_pagos,
to_regprocedure('public.link_courier_delysoft(uuid,integer,integer)') is not null as vincular_cadetes;
