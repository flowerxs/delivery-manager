-- Prepared upgrade: no shift is opened and no existing order is assigned by installation.
begin;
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
select exists(select 1 from information_schema.columns where table_schema='public' and table_name='courier_shifts' and column_name='pos_number') as pos_por_turno,
to_regclass('public.delysoft_pos_assignments') is not null as cola_pos_delysoft;
