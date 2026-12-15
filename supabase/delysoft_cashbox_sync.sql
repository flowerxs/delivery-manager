-- Apply AFTER the existing import/close-turn migrations. Prepared only; do not apply to production without approval.
begin;
create table if not exists public.delysoft_cashbox_state(
 local text primary key check(local='MISUSHI_MVD'),
 state text not null default 'sin_datos' check(state in ('abierta','cerrada','sin_datos')),
 turn text check(turn in ('mediodia','nocturna')),
 initialized boolean not null default false,
 source_version text, revision bigint not null default 0,
 checked_at timestamptz, pending_event uuid,
 check((state='abierta' and turn is not null) or (state<>'abierta' and turn is null))
);
insert into public.delysoft_cashbox_state(local) values('MISUSHI_MVD') on conflict do nothing;
create table if not exists public.delysoft_cashbox_events(
 id uuid primary key default gen_random_uuid(),
 detected_at timestamptz not null default clock_timestamp(),cutoff_at timestamptz not null,
 source_version text not null,from_state text not null,from_turn text,to_state text not null,to_turn text,
 kind text not null check(kind in ('shift','day')),
 status text not null default 'pending' check(status in ('pending','applied','superseded')),
 requires_confirmation boolean not null default false,
 expected_closure uuid,closure_id uuid unique,applied_at timestamptz,applied_by uuid
);
alter table public.delysoft_cashbox_state enable row level security;
alter table public.delysoft_cashbox_events enable row level security;
revoke all on public.delysoft_cashbox_state,public.delysoft_cashbox_events from public,anon,authenticated;
grant select on public.delysoft_cashbox_state,public.delysoft_cashbox_events to authenticated;
drop policy if exists staff_read_cashbox_state on public.delysoft_cashbox_state;
create policy staff_read_cashbox_state on public.delysoft_cashbox_state for select to authenticated
 using((select private.current_user_role()) in ('admin','operations') or (select public.can_view_supervision()));
drop policy if exists staff_read_cashbox_events on public.delysoft_cashbox_events;
create policy staff_read_cashbox_events on public.delysoft_cashbox_events for select to authenticated
 using((select private.current_user_role()) in ('admin','operations') or (select public.can_view_supervision()));

create or replace function private.cashbox_activity() returns jsonb language sql set search_path='' as $fn$
 select jsonb_build_object(
 'orders',(select count(*) from public.orders where deleted_at is null),
 'kitchen',(select count(*) from public.orders where deleted_at is null and status in ('pending','preparing')),
 'pending',(select count(*) from public.orders where deleted_at is null and status<>'delivered'),
 'routes',(select count(*) from public.delivery_routes where status in ('assigned','on_route')),
 'token',md5(jsonb_build_object(
  'orders',(select coalesce(jsonb_agg(jsonb_build_array(id,status,deleted_at) order by id),'[]'::jsonb) from public.orders),
  'routes',(select coalesce(jsonb_agg(jsonb_build_array(id,status,courier_id) order by id),'[]'::jsonb) from public.delivery_routes),
  'shifts',(select coalesce(jsonb_agg(jsonb_build_array(id,is_available,delivery_fee_total,assigned_order_count) order by id),'[]'::jsonb) from public.courier_shifts where ended_at is null)
 )::text));
$fn$;
create or replace function private.cashbox_response(p_baseline boolean default false,p_changed boolean default false)
returns jsonb language sql set search_path='' as $fn$
 select jsonb_build_object('available',true,'state',s.state,'turn',s.turn,'baseline',p_baseline,'changed',p_changed,
 'blocked',s.state='cerrada' or s.pending_event is not null,'eventId',e.id,'eventKind',e.kind,'eventStatus',e.status,
 'closureId',e.closure_id,'summary',case when e.status='pending' then private.cashbox_activity() else null end)
 from public.delysoft_cashbox_state s left join public.delysoft_cashbox_events e on e.id=s.pending_event where s.local='MISUSHI_MVD';
$fn$;
create or replace function private.apply_cashbox_event(p_event uuid,p_confirm boolean default false,p_token text default null)
returns uuid language plpgsql security definer set search_path='' as $fn$
declare e public.delysoft_cashbox_events%rowtype;v_latest uuid;v_day boolean;v_activity jsonb;v_id uuid;
begin
 -- Caller has locked the cashbox row. Same operational lock order as the established close RPC.
 lock table public.orders,public.delivery_routes,public.route_orders,public.courier_locations,public.courier_shifts in exclusive mode;
 select * into e from public.delysoft_cashbox_events where id=p_event for update;
 if not found then raise exception 'No se encontró el cierre de caja.';end if;
 if e.status<>'pending' then return e.closure_id;end if;
 select id,is_day_close into v_latest,v_day from public.operating_shift_closures order by closed_at desc,id desc limit 1;
 if v_latest is distinct from e.expected_closure and (e.kind='shift' or coalesce(v_day,false)) then
  update public.delysoft_cashbox_events set status='superseded',closure_id=v_latest,applied_at=clock_timestamp(),applied_by=auth.uid() where id=e.id;
  update public.delysoft_cashbox_state set pending_event=null,revision=revision+1 where local='MISUSHI_MVD';
  update public.delysoft_sync_state set version=null,last_run_at=null where local='MISUSHI_MVD';
  return null;
 end if;
 v_activity:=private.cashbox_activity();
 if p_confirm and p_token is distinct from v_activity->>'token' then raise exception 'Los pedidos o cadetes cambiaron. Revisá otra vez el resumen antes de cerrar.';end if;
 if not p_confirm and (e.requires_confirmation or (v_activity->>'pending')::integer>0 or (v_activity->>'routes')::integer>0) then
  update public.delysoft_cashbox_events set requires_confirmation=true where id=e.id;return null;end if;
 if exists(select 1 from public.orders) or exists(select 1 from public.delivery_routes)
 or exists(select 1 from public.courier_shifts where ended_at is null and (is_available or e.kind='day')) then
  v_id:=public.close_operating_shift(e.id,v_latest,p_confirm,e.kind='day');
 end if;
 update public.delysoft_cashbox_events set status='applied',closure_id=v_id,applied_at=clock_timestamp(),applied_by=auth.uid() where id=e.id;
 update public.delysoft_cashbox_state set pending_event=null,revision=revision+1 where local='MISUSHI_MVD';
 -- Opening must download a full snapshot after the archive, even if another tablet saw the version first.
 update public.delysoft_sync_state set version=null,last_run_at=null where local='MISUSHI_MVD';
 return v_id;
end;$fn$;

create or replace function public.observe_delysoft_cashbox(p_state text,p_turn text,p_version text,p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare s public.delysoft_cashbox_state%rowtype;v_kind text;v_event uuid;v_latest uuid;v_before timestamptz;v_changed boolean:=false;
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal puede sincronizar la caja.';end if;
 if p_state='sin_datos' and p_turn is null then return private.cashbox_response()||jsonb_build_object('available',false,'message','PC1 todavía no informó la caja. No se cambió el turno.');end if;
 if p_state not in ('abierta','cerrada') or p_state is null or (p_state='abierta' and (p_turn is null or p_turn not in ('mediodia','nocturna')))
 or (p_state='cerrada' and p_turn is not null) or p_version is null or p_version !~ '^[a-f0-9]{64}$' then raise exception 'Estado de caja no válido.';end if;
 select * into s from public.delysoft_cashbox_state where local='MISUSHI_MVD' for update;
 if s.revision is distinct from p_expected_revision then raise exception 'Otra pantalla ya actualizó la caja. Se volverá a consultar.';end if;
 if s.initialized and s.source_version=p_version and (s.state is distinct from p_state or s.turn is distinct from p_turn) then raise exception 'Lectura de caja incoherente: cambió el estado sin cambiar la versión.';end if;
 if not s.initialized then
  update public.delysoft_cashbox_state set initialized=true,state=p_state,turn=p_turn,source_version=p_version,revision=revision+1,checked_at=clock_timestamp() where local='MISUSHI_MVD';
  return private.cashbox_response(true,false); -- Never close or clear anything on the first reading.
 end if;
 v_before:=s.checked_at;
 if s.state='abierta' and (p_state='cerrada' or p_turn is distinct from s.turn) and s.pending_event is null then
  v_kind:=case when s.turn='nocturna' then 'day' else 'shift' end;
  select id into v_latest from public.operating_shift_closures order by closed_at desc,id desc limit 1;
  insert into public.delysoft_cashbox_events(cutoff_at,source_version,from_state,from_turn,to_state,to_turn,kind,expected_closure)
  values(coalesce(v_before,clock_timestamp()),p_version,s.state,s.turn,p_state,p_turn,v_kind,v_latest) returning id into v_event;
 end if;
 update public.delysoft_cashbox_state set state=p_state,turn=p_turn,source_version=p_version,checked_at=clock_timestamp(),revision=revision+1,
 pending_event=coalesce(pending_event,v_event) where local='MISUSHI_MVD';
 v_event:=coalesce(s.pending_event,v_event);
 if v_event is not null then
  perform private.apply_cashbox_event(v_event,false,null);
  v_changed:=exists(select 1 from public.delysoft_cashbox_events where id=v_event and status in ('applied','superseded'));
 end if;
 return private.cashbox_response(false,v_changed);
end;$fn$;

create or replace function public.confirm_delysoft_cashbox(p_event_id uuid,p_activity_token text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare s public.delysoft_cashbox_state%rowtype;
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal puede confirmar el cierre.';end if;
 select * into s from public.delysoft_cashbox_state where local='MISUSHI_MVD' for update;
 if s.pending_event is distinct from p_event_id or p_event_id is null then raise exception 'Este cierre ya cambió. Actualizá el resumen.';end if;
 if s.checked_at is null or s.checked_at<clock_timestamp()-interval '30 seconds' then raise exception 'Falta una consulta reciente de la caja. Reintentá.';end if;
 perform private.apply_cashbox_event(p_event_id,true,p_activity_token);
 return private.cashbox_response(false,true);
end;$fn$;
revoke all on function private.cashbox_activity(),private.cashbox_response(boolean,boolean),private.apply_cashbox_event(uuid,boolean,text) from public,anon,authenticated;
revoke all on function public.observe_delysoft_cashbox(text,text,text,bigint),public.confirm_delysoft_cashbox(uuid,text) from public,anon;
grant execute on function public.observe_delysoft_cashbox(text,text,text,bigint),public.confirm_delysoft_cashbox(uuid,text) to authenticated;

create or replace function public.get_delysoft_cashbox_status() returns jsonb language plpgsql security definer set search_path='' as $fn$
begin
 if auth.uid() is null or (coalesce(private.current_user_role(),'') not in ('admin','operations') and not coalesce(public.can_view_supervision(),false)) then raise exception 'No autorizado.';end if;
 return private.cashbox_response();
end;$fn$;
revoke all on function public.get_delysoft_cashbox_status() from public,anon;
grant execute on function public.get_delysoft_cashbox_status() to authenticated;

-- Preserve the installed importer, including any previous fixes; add one shared gate around it.
do $migration$
declare definition text;matches integer;old_pattern text:='select[[:space:]]+id[[:space:]]*,[[:space:]]*closed_at[[:space:]]+into[[:space:]]+v_last_closure[[:space:]]*,[[:space:]]*v_closed_at[[:space:]]+from[[:space:]]+public[.]operating_shift_closures[[:space:]]+order[[:space:]]+by[[:space:]]+closed_at[[:space:]]+desc[[:space:]]*,[[:space:]]*id[[:space:]]+desc[[:space:]]+limit[[:space:]]+1[[:space:]]*;';
 new_select text:='select c.id,coalesce((select e.cutoff_at from public.delysoft_cashbox_events e where e.closure_id=c.id),c.closed_at) into v_last_closure,v_closed_at from public.operating_shift_closures c order by c.closed_at desc,c.id desc limit 1;';
begin
 if to_regprocedure('private.import_delysoft_orders_before_cashbox(jsonb,text,timestamp with time zone,uuid)') is null then
  alter function public.import_delysoft_orders(jsonb,text,timestamptz,uuid) set schema private;
  alter function private.import_delysoft_orders(jsonb,text,timestamptz,uuid) rename to import_delysoft_orders_before_cashbox;
 end if;
 definition:=pg_get_functiondef('private.import_delysoft_orders_before_cashbox(jsonb,text,timestamp with time zone,uuid)'::regprocedure);
 select count(*) into matches from regexp_matches(definition,old_pattern,'gi');
 if matches=1 then execute regexp_replace(definition,old_pattern,new_select,'i');
 elsif matches>1 then raise exception 'Hay más de un filtro de cierre: revisá el importador antes de continuar.';
 elsif position(new_select in definition)=0 then raise exception 'El importador cambió: revisá su filtro de cierre antes de instalar esta actualización.';end if;
end;$migration$;
revoke all on function private.import_delysoft_orders_before_cashbox(jsonb,text,timestamptz,uuid) from public,anon,authenticated;
create or replace function public.import_delysoft_orders(p_orders jsonb,p_version text,p_captured_at timestamptz,p_expected_closure uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare s public.delysoft_cashbox_state%rowtype;
begin
 if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then raise exception 'Solo el personal puede importar pedidos.';end if;
 select * into s from public.delysoft_cashbox_state where local='MISUSHI_MVD' for share;
 if s.initialized and (s.state='cerrada' or s.pending_event is not null) then raise exception 'Recepción en pausa hasta resolver el cierre de caja. Los pedidos se conservan en Delysoft.';end if;
 return private.import_delysoft_orders_before_cashbox(p_orders,p_version,p_captured_at,p_expected_closure);
end;$fn$;
revoke all on function public.import_delysoft_orders(jsonb,text,timestamptz,uuid) from public,anon;
grant execute on function public.import_delysoft_orders(jsonb,text,timestamptz,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
select to_regprocedure('public.observe_delysoft_cashbox(text,text,text,bigint)') is not null as sincronizacion_caja,
 to_regprocedure('public.confirm_delysoft_cashbox(uuid,text)') is not null as confirmacion_pendientes;
