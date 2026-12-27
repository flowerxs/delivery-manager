set local lock_timeout='4s';
alter table public.delysoft_cashbox_state add column rebuild_after timestamptz;
alter table public.orders add column delysoft_hold_at timestamptz;

create or replace function private.apply_cashbox_event(p_event uuid, p_confirm boolean DEFAULT false, p_token text DEFAULT NULL::text) returns uuid
language plpgsql security definer set search_path='' as $body$ declare e public.delysoft_cashbox_events%rowtype;
begin
 select * into e from public.delysoft_cashbox_events where id=p_event for update;
 if not found then raise exception 'No se encontró el cambio de caja.'; end if;
 if e.status <> 'pending' then return e.closure_id; end if;

 -- A cashbox transition can arrive before a new order capture. Keep dispatch and history.
 update public.delysoft_cashbox_events
 set status='applied', requires_confirmation=false, applied_at=clock_timestamp(), applied_by=auth.uid()
 where id=e.id;
 update public.delysoft_cashbox_state
 set pending_event=null, revision=revision+1, rebuild_after=coalesce(rebuild_after,e.cutoff_at)
 where local='MISUSHI_MVD';
 update public.delysoft_sync_state set version=null,last_run_at=null where local='MISUSHI_MVD';
 return null;
end; $body$;
create or replace function delivery_internal.observe_delysoft_cashbox(p_state text, p_turn text, p_version text, p_expected_revision bigint) returns jsonb
language plpgsql security definer set search_path='' as $body$ 
declare
 s public.delysoft_cashbox_state%rowtype;
 v_kind text;
 v_event uuid;
 v_latest uuid;
 v_before timestamptz;
 v_changed boolean:=false;
begin
 if auth.uid() is null
 or coalesce(private.current_user_role(),'')
 not in ('admin','operations') then
  raise exception 'Solo el personal puede sincronizar la caja.';
 end if;

 if p_state='sin_datos' and p_turn is null then
  return private.cashbox_response()
  ||jsonb_build_object(
   'available',false,
   'message','PC1 todavía no informó la caja. No se cambió el turno.'
  );
 end if;

 if p_state not in ('abierta','cerrada')
 or p_state is null
 or (
  p_state='abierta'
  and (
   p_turn is null
   or p_turn not in ('mediodia','nocturna')
  )
 )
 or (p_state='cerrada' and p_turn is not null)
 or p_version is null
 or p_version !~ '^[a-f0-9]{64}$' then
  raise exception 'Estado de caja no válido.';
 end if;

 select * into s
 from public.delysoft_cashbox_state
 where local='MISUSHI_MVD'
 for update;

 if s.revision is distinct from p_expected_revision then
  raise exception
   'Otra pantalla ya actualizó la caja. Se volverá a consultar.';
 end if;

 if s.initialized
 and s.source_version=p_version
 and (
  s.state is distinct from p_state
  or s.turn is distinct from p_turn
 ) then
  raise exception
   'Lectura de caja incoherente: cambió el estado sin cambiar la versión.';
 end if;

 if not s.initialized then
  update public.delysoft_cashbox_state
  set initialized=true,
      state=p_state,
      turn=p_turn,
      source_version=p_version,
      revision=revision+1,
      checked_at=clock_timestamp()
  where local='MISUSHI_MVD';

  return private.cashbox_response(true,false);
 end if;

 v_before:=s.checked_at;

 if s.state='abierta'
 and (
  p_state='cerrada'
  or p_turn is distinct from s.turn
 )
 and s.pending_event is null then
  v_kind:=case
   when s.turn='nocturna' then 'day'
   else 'shift'
  end;

  select id into v_latest
  from public.operating_shift_closures
  order by closed_at desc,id desc
  limit 1;

  insert into public.delysoft_cashbox_events(
   cutoff_at,source_version,
   from_state,from_turn,to_state,to_turn,
   kind,expected_closure
  )
  values(
   coalesce(v_before,clock_timestamp()),
   p_version,
   s.state,s.turn,p_state,p_turn,
   v_kind,v_latest
  )
  returning id into v_event;
 end if;

 update public.delysoft_cashbox_state
 set state=p_state,
     turn=p_turn,
     source_version=p_version,
     checked_at=clock_timestamp(),
     revision=revision+1,
     rebuild_after=case when p_state='abierta' and (s.state is distinct from p_state or s.turn is distinct from p_turn)
       then coalesce(s.checked_at,clock_timestamp()) else s.rebuild_after end,
     pending_event=coalesce(pending_event,v_event)
 where local='MISUSHI_MVD';

 v_event:=coalesce(s.pending_event,v_event);

 if v_event is not null then
  perform private.apply_cashbox_event(v_event,false,null);

  v_changed:=exists(
   select 1 from public.delysoft_cashbox_events
   where id=v_event
   and status in ('applied','superseded')
  );
 end if;

 return private.cashbox_response(false,v_changed);
end;
 $body$;
create or replace function private.import_delysoft_orders_before_cashbox(p_orders jsonb, p_version text, p_captured_at timestamp with time zone, p_expected_closure uuid DEFAULT NULL::uuid) returns jsonb
language plpgsql security definer set search_path='' as $body$ 
declare
  v_record jsonb;
  v_old public.delysoft_order_imports%rowtype;
  v_order public.orders%rowtype;
  v_id bigint;
  v_revision integer;
  v_date timestamp;
  v_address text;
  v_marker text;
  v_pickup boolean;
  v_pya boolean;
  v_non_delivery boolean;
  v_cancelled boolean;
  v_last_closure uuid;
  v_closed_at timestamptz;
  v_new_id uuid;
  v_imported integer := 0;
  v_updated integer := 0;
  v_excluded integer := 0;
  v_review integer := 0;
begin
  if auth.uid() is null
     or coalesce(private.current_user_role(),'') not in ('admin','operations')
  then
    raise exception 'Solo el personal del local puede importar pedidos.';
  end if;

  if not exists(
    select 1
    from public.delysoft_sync_state
    where local='MISUSHI_MVD'
      and enabled
      and delivery_only
  ) then
    raise exception 'La importación de Delysoft todavía no está activada.';
  end if;

  if jsonb_typeof(p_orders) is distinct from 'array'
     or jsonb_array_length(p_orders)>1000
     or p_version is null
     or p_version !~ '^[a-f0-9]{64}$'
     or p_captured_at is null
     or p_captured_at>clock_timestamp()+interval '5 minutes'
     or p_captured_at<clock_timestamp()-interval '15 minutes'
  then
    raise exception 'La lectura de PC1 no está actualizada o no es válida.';
  end if;

  lock table public.orders in share row exclusive mode;
  perform pg_advisory_xact_lock(74651922);

  select c.id,coalesce((select e.cutoff_at from public.delysoft_cashbox_events e where e.closure_id=c.id),c.closed_at) into v_last_closure,v_closed_at from public.operating_shift_closures c order by c.closed_at desc,c.id desc limit 1;

  if v_last_closure is distinct from p_expected_closure then
    raise exception 'El turno se cerró durante la lectura. Se reintentará para el nuevo turno.';
  end if;

  if exists(
    select 1
    from public.delysoft_sync_state
    where local='MISUSHI_MVD'
      and captured_at>p_captured_at
  ) then
    return jsonb_build_object(
      'imported',0,'updated',0,'excluded',0,'review',0
    );
  end if;

  for v_record in select value from jsonb_array_elements(p_orders)
  loop
    v_id := (v_record->>'id')::bigint;
    v_revision := (v_record->>'revision')::integer;
    v_date := (v_record->>'date')::timestamp;
    v_address := btrim(v_record->>'address');

    if v_id is null
       or v_id<1
       or v_revision is null
       or v_revision<1
       or v_date is null
       or v_address is null
       or length(v_address)>500
       or length(v_record->>'customer')>200
       or length(v_record->>'phone')>80
       or (v_record->>'number')::bigint<1
    then
      raise exception 'Datos del pedido no válidos.';
    end if;

    if (v_date::date<>(clock_timestamp() at time zone 'America/Montevideo')::date
        and not (coalesce(v_record->>'cashboxOrderState'='active',false)
                 and coalesce(v_record->>'cashboxReentered'='true',false)))
       or v_date>(clock_timestamp() at time zone 'America/Montevideo')+interval '5 minutes'
    then
      continue;
    end if;

    if exists(
      select 1
      from public.order_local_overrides h
      where h.source_id=v_id
        and (
          h.handling='deleted'
          or not exists(
            select 1 from public.orders o where o.id=h.order_id
          )
        )
    ) then
      continue;
    end if;

    v_pya :=
      upper(translate(v_address,'áéíóúÁÉÍÓÚ','aeiouAEIOU'))
      ~ '\mCADETERIA[[:space:]:–—-]+PYA\M|\mPEDIDOS[[:space:]_-]*YA\M';

    v_marker := upper(translate(v_address,'áéíóúÁÉÍÓÚ','aeiouAEIOU'));
    v_marker := regexp_replace(v_marker,'^\s*\[ENTREGA\]\s*','');
    v_marker := btrim(v_marker,E' \t\r\n–—-');

    v_pickup := public.delysoft_is_pickup(
      v_address,
      v_record->>'modality',
      v_record->>'notes'
    );

    v_non_delivery :=
      v_pickup
      or v_marker in ('','SIN DIRECCION')
      or v_marker ~ '^(RETIRA( EN EL LOCAL)?|RETIRO( EN EL LOCAL)?|MOSTRADOR|MESA(\s+(NRO\.?\s*)?[0-9]+)?)$';

    v_cancelled :=
      coalesce((v_record->>'cancelled')::boolean,false)
      or coalesce((v_record->>'returned')::boolean,false)
      or coalesce((v_record->>'creditNote')::boolean,false);

    select *
    into v_old
    from public.delysoft_order_imports
    where source_id=v_id;

    if v_old.order_id is not null
       and v_old.revision=v_revision
       and v_record ? 'notes'
    then
      update public.orders
      set delivery_notes=nullif(btrim(left(v_record->>'notes',4000)),'')
      where id=v_old.order_id
        and delivery_notes is distinct from
          nullif(btrim(left(v_record->>'notes',4000)),'');
    end if;

    if v_old.source_id is not null
       and (
         v_old.revision>v_revision
         or (
           v_old.revision=v_revision
           and v_old.disposition<>'review'
           and not (v_old.order_id is null and coalesce(v_record->>'cashboxReentered'='true' and v_record->>'cashboxOrderState'='active',false))
           and not(
             v_pickup
             and v_old.order_id is not null
             and v_old.disposition='imported'
           )
           and not(
             v_old.disposition='excluded_non_delivery'
             and v_old.awaiting_delivery_address
             and (
               v_marker not in ('','SIN DIRECCION')
               or v_cancelled
             )
           )
         )
       )
    then
      continue;
    end if;

    if v_old.source_id is not null
       and v_old.order_id is null
       and v_old.disposition in ('imported','closed','review')
       and not coalesce(v_record->>'cashboxReentered'='true' and v_record->>'cashboxOrderState'='active',false)

    then
      update public.delysoft_order_imports
      set revision=v_revision,
          disposition='closed',
          updated_at=clock_timestamp()
      where source_id=v_id;

      continue;
    end if;

    if v_closed_at is not null
       and not coalesce(v_record->>'cashboxOrderState'='active',false)
       and v_date<=(v_closed_at at time zone 'America/Montevideo')
    then
      continue;
    end if;

    select *
    into v_order
    from public.orders
    where id=v_old.order_id
    for update;

    if v_pya or v_non_delivery or v_cancelled then
      if v_order.id is not null
         and (
           v_order.status in ('assigned','on_route','delivered')
           or exists(
             select 1 from public.route_orders where order_id=v_order.id
           )
         )
      then
        v_review := v_review+1;

        update public.delysoft_order_imports
        set revision=v_revision,
            disposition='review',
            updated_at=clock_timestamp()
        where source_id=v_id;

        continue;
      end if;

      if v_order.id is not null then
        delete from public.orders where id=v_order.id;
      end if;

      insert into public.delysoft_order_imports(
        source_id,revision,source_date,disposition,awaiting_delivery_address
      )
      values(
        v_id,
        v_revision,
        v_date,
        case
          when v_pya then 'excluded_pya'
          when v_non_delivery then 'excluded_non_delivery'
          else 'cancelled'
        end,
        not v_pya
          and not v_cancelled
          and not v_pickup
          and v_marker in ('','SIN DIRECCION')
      )
      on conflict(source_id) do update
      set revision=excluded.revision,
          order_id=null,
          disposition=excluded.disposition,
          awaiting_delivery_address=excluded.awaiting_delivery_address,
          updated_at=clock_timestamp();

      v_excluded := v_excluded+1;
      continue;
    end if;

    if v_order.id is not null then
      if v_order.status in ('assigned','on_route','delivered')
         or exists(
           select 1 from public.route_orders where order_id=v_order.id
         )
      then
        v_review := v_review+1;

        update public.delysoft_order_imports
        set revision=v_revision,
            disposition='review',
            updated_at=clock_timestamp()
        where source_id=v_id;

        continue;
      end if;

      update public.orders
      set
        delysoft_order_number=(v_record->>'number')::bigint,
        delivery_notes=case
          when v_record ? 'notes'
            then nullif(btrim(left(v_record->>'notes',4000)),'')
          else delivery_notes
        end,
        customer_name=coalesce(
          nullif(v_record->>'customer',''),'Cliente Delysoft'
        ),
        customer_phone=coalesce(v_record->>'phone',''),
        delivery_address=v_address,
        delivery_latitude=case
          when delivery_address=v_address then delivery_latitude
          else null
        end,
        delivery_longitude=case
          when delivery_address=v_address then delivery_longitude
          else null
        end,
        delivery_zone_id=case
          when delivery_address=v_address then delivery_zone_id
          else null
        end,
        delivery_fee=case
          when delivery_address=v_address then delivery_fee
          else null
        end,
        zone=case
          when delivery_address=v_address then zone
          else 'Verificar dirección'
        end
      where id=v_order.id;

      update public.delysoft_order_imports
      set revision=v_revision,
          disposition='imported',
          awaiting_delivery_address=false,
          updated_at=clock_timestamp()
      where source_id=v_id;

      v_updated := v_updated+1;
    else
      insert into public.orders(
        delysoft_order_number,
        customer_name,
        customer_phone,
        delivery_address,
        zone,
        status,
        created_at,
        delivery_notes
      )
      values(
        (v_record->>'number')::bigint,
        coalesce(nullif(v_record->>'customer',''),'Cliente Delysoft'),
        coalesce(v_record->>'phone',''),
        v_address,
        'Verificar dirección',
        'preparing',
        v_date at time zone 'America/Montevideo',
        nullif(btrim(left(v_record->>'notes',4000)),'')
      )
      returning id into v_new_id;

      insert into public.delysoft_order_imports(
        source_id,revision,source_date,order_id,disposition
      )
      values(v_id,v_revision,v_date,v_new_id,'imported')
      on conflict(source_id) do update
      set revision=excluded.revision,
          order_id=excluded.order_id,
          disposition='imported',
          awaiting_delivery_address=false,
          updated_at=clock_timestamp();

      v_imported := v_imported+1;
    end if;
  end loop;

  update public.delysoft_sync_state
  set version=p_version,
      captured_at=p_captured_at,
      last_run_at=clock_timestamp()
  where local='MISUSHI_MVD';

  return jsonb_build_object(
    'imported',v_imported,
    'updated',v_updated,
    'excluded',v_excluded,
    'review',v_review
  );
end;
 $body$;
create or replace function delivery_internal.close_operating_shift(p_request_id uuid, p_expected_last_closure uuid DEFAULT NULL::uuid, p_confirm_pending boolean DEFAULT false, p_close_day boolean DEFAULT false) returns uuid
language plpgsql security definer set search_path='' as $body$ 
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
  select coalesce(array_agg(id), '{}'::uuid[]) into v_order_ids from public.orders o
  where not (
    o.status in ('pending','preparing','ready')
    and exists(select 1 from public.delysoft_order_imports i where i.order_id=o.id)
    and not exists(select 1 from public.route_orders r where r.order_id=o.id)
  );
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
 $body$;
create function delivery_internal.reconcile_delysoft_cashbox_orders(
 p_orders jsonb,p_version text,p_captured_at timestamptz,p_expected_closure uuid,
 p_turn text,p_metadata_complete boolean
) returns jsonb language plpgsql security definer set search_path='' as $sync$
declare
  box public.delysoft_cashbox_state%rowtype;
  result jsonb;
  importable jsonb;
  rebuild boolean;
  hidden integer;
  restored integer;
  mark_time timestamptz := clock_timestamp();
begin
  if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then
    raise exception 'Solo el personal puede sincronizar los pedidos.';
  end if;
  select * into strict box from public.delysoft_cashbox_state where local='MISUSHI_MVD' for update;
  if box.state <> 'abierta' or box.pending_event is not null
     or box.turn is distinct from p_turn or box.source_version is distinct from p_version then
    raise exception 'La caja cambió durante la lectura. Volvé a sincronizar.';
  end if;
  if jsonb_typeof(p_orders) is distinct from 'array' or jsonb_array_length(p_orders)>1000
     or p_captured_at is null or p_captured_at<clock_timestamp()-interval '15 minutes'
     or p_captured_at>clock_timestamp()+interval '5 minutes'
     or p_captured_at<=box.rebuild_after then
    return jsonb_build_object('awaitingOrders',true);
  end if;
  lock table public.orders in share row exclusive mode;
  if exists(select 1 from public.delysoft_sync_state where local='MISUSHI_MVD' and captured_at>p_captured_at) then
    return jsonb_build_object('awaitingOrders',true);
  end if;
  rebuild := box.rebuild_after is not null and coalesce(p_metadata_complete,false);

  update public.orders o
  set deleted_at=mark_time,delysoft_hold_at=mark_time
  from public.delysoft_order_imports i
  where i.order_id=o.id and o.deleted_at is null and o.status in ('pending','preparing','ready')
    and not exists(select 1 from public.route_orders r where r.order_id=o.id)
    and (exists(select 1 from jsonb_array_elements(p_orders) p where p->>'id'=i.source_id::text
         and p->>'cashboxOrderState'='holding' and (p->>'revision')::int >= i.revision)
         or (rebuild and not exists(select 1 from jsonb_array_elements(p_orders) p where p->>'id'=i.source_id::text)));
  get diagnostics hidden=row_count;

  update public.orders o set deleted_at=null,delysoft_hold_at=null
  from public.delysoft_order_imports i
  where i.order_id=o.id and o.delysoft_hold_at is not null and o.deleted_at=o.delysoft_hold_at
    and o.status in ('pending','preparing','ready')
    and not exists(select 1 from public.order_local_overrides h where h.source_id=i.source_id and h.handling='deleted')
    and exists(select 1 from jsonb_array_elements(p_orders) p where p->>'id'=i.source_id::text
      and p->>'cashboxOrderState'='active' and (p->>'revision')::int >= i.revision);
  get diagnostics restored=row_count;

  -- Delysoft can renumber a reentered ticket without bumping its revision.
  update public.orders o set delysoft_order_number=(p->>'number')::bigint
  from public.delysoft_order_imports i join jsonb_array_elements(p_orders) p
    on p->>'id'=i.source_id::text
  where o.id=i.order_id and o.deleted_at is null and o.status in ('pending','preparing','ready')
    and p->>'cashboxOrderState'='active' and (p->>'revision')::int=i.revision
    and o.delysoft_order_number is distinct from (p->>'number')::bigint;

  select coalesce(jsonb_agg(p order by ordinal),'[]'::jsonb) into importable
  from jsonb_array_elements(p_orders) with ordinality rows(p,ordinal)
  where p->>'cashboxOrderState' is distinct from 'holding';

  result := delivery_internal.import_delysoft_orders(importable,p_version,p_captured_at,p_expected_closure);
  if rebuild then
    update public.delysoft_cashbox_state set rebuild_after=null where local='MISUSHI_MVD';
  end if;
  return result || jsonb_build_object('held',hidden,'restored',restored,'awaitingOrders',box.rebuild_after is not null and not rebuild);
end;
$sync$;
revoke all on function delivery_internal.reconcile_delysoft_cashbox_orders(jsonb,text,timestamptz,uuid,text,boolean) from public,anon;
grant execute on function delivery_internal.reconcile_delysoft_cashbox_orders(jsonb,text,timestamptz,uuid,text,boolean) to authenticated,service_role;
create function public.reconcile_delysoft_cashbox_orders(
 p_orders jsonb,p_version text,p_captured_at timestamptz,p_expected_closure uuid,
 p_turn text,p_metadata_complete boolean
) returns jsonb language sql security invoker set search_path='' as $rpc$
 select delivery_internal.reconcile_delysoft_cashbox_orders($1,$2,$3,$4,$5,$6)
$rpc$;
revoke all on function public.reconcile_delysoft_cashbox_orders(jsonb,text,timestamptz,uuid,text,boolean) from public,anon;
grant execute on function public.reconcile_delysoft_cashbox_orders(jsonb,text,timestamptz,uuid,text,boolean) to authenticated,service_role;
create function private.prevent_dispatch_of_held_delysoft_order() returns trigger
language plpgsql set search_path='' as $hold$
begin
 if old.delysoft_hold_at is not null and new.status is distinct from old.status
    and new.status in ('assigned','on_route','delivered') then
   raise exception 'El pedido está en espera en Delysoft. Debe reingresar a la caja vigente antes de asignarlo.';
 end if;
 return new;
end;
$hold$;
create trigger prevent_dispatch_of_held_delysoft_order before update on public.orders
 for each row execute function private.prevent_dispatch_of_held_delysoft_order();

update public.delysoft_cashbox_state c set rebuild_after=coalesce(
 (select s.captured_at from public.delysoft_sync_state s where s.local=c.local),clock_timestamp())
 where c.local='MISUSHI_MVD' and c.initialized;
notify pgrst,'reload schema';
