begin;
-- Add the role without removing any existing role. Enum changes must commit before use.
do $role_type$
declare v_schema text;v_type text;v_kind "char";
begin
 select n.nspname,t.typname,t.typtype into v_schema,v_type,v_kind
 from pg_attribute a join pg_type t on t.oid=a.atttypid join pg_namespace n on n.oid=t.typnamespace
 where a.attrelid='public.profiles'::regclass and a.attname='role' and not a.attisdropped;
 if v_kind='e' then execute format('alter type %I.%I add value if not exists %L',v_schema,v_type,'supervisor');
 elsif v_type not in ('text','varchar','bpchar') then raise exception 'El tipo de profiles.role requiere una revisión antes de habilitar supervisión.';
 end if;
end;$role_type$;
commit;

begin;
-- Extend only checks that concern the role column alone; preserve their previous expression.
do $role_checks$
declare v_role smallint;v_check record;
begin
 select attnum into v_role from pg_attribute where attrelid='public.profiles'::regclass and attname='role';
 for v_check in select conname,pg_get_expr(conbin,conrelid) expression from pg_constraint where conrelid='public.profiles'::regclass and contype='c' and conkey=array[v_role]::smallint[] loop
  if position('supervisor' in v_check.expression)=0 then
   execute format('alter table public.profiles drop constraint %I',v_check.conname);
   execute format('alter table public.profiles add constraint %I check (role::text=%L or (%s))',v_check.conname,'supervisor',v_check.expression);
  end if;
 end loop;
end;$role_checks$;
create table if not exists private.supervision_owner(
 singleton boolean primary key default true check(singleton),
 user_id uuid not null unique references auth.users(id) on delete cascade
);
alter table private.supervision_owner enable row level security;
revoke all on private.supervision_owner from public,anon,authenticated;
create or replace function private.is_supervision_user()
returns boolean language sql stable security definer set search_path='' as $fn$
 select exists(select 1 from private.supervision_owner where user_id=(select auth.uid()));
$fn$;
revoke all on function private.is_supervision_user() from public,anon;
grant execute on function private.is_supervision_user() to authenticated;
create or replace function public.can_view_supervision()
returns boolean language sql stable security definer set search_path='' as $fn$
 select private.is_supervision_user() and exists(select 1 from public.profiles where id=(select auth.uid()) and role::text='supervisor');
$fn$;
revoke all on function public.can_view_supervision() from public,anon;
grant execute on function public.can_view_supervision() to authenticated;
create or replace function private.reject_supervision_mutation()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
 if private.is_supervision_user() then raise exception 'La cuenta de supervisión es de solo lectura.' using errcode='42501';end if;
 if tg_op='DELETE' then return old;elsif tg_op='TRUNCATE' then return null;else return new;end if;
end;$fn$;
revoke all on function private.reject_supervision_mutation() from public,anon,authenticated;
-- Restrictive policies also protect against accidentally broad existing policies.
-- Triggers protect even calls through SECURITY DEFINER operational RPCs.
do $policies$
declare v_table text;v_select text;
begin
 foreach v_table in array array['profiles','orders','delivery_routes','route_orders','courier_shifts','courier_locations','courier_shift_orders','order_payment_methods','operating_shift_closures','delysoft_sync_state','delysoft_order_imports','delysoft_pos_assignments','order_local_overrides','verified_delivery_addresses'] loop
  if to_regclass('public.'||v_table) is null then continue;end if;
  execute format('alter table public.%I enable row level security',v_table);
  execute format('grant select on public.%I to authenticated',v_table);
  execute format('revoke truncate on public.%I from authenticated',v_table);
  foreach v_select in array array['supervision_read','supervision_no_insert','supervision_no_update','supervision_no_delete'] loop
   execute format('drop policy if exists %I on public.%I',v_select,v_table);
  end loop;
  v_select:='(select public.can_view_supervision())';
  if v_table='courier_locations' then
   v_select:=v_select||' and updated_at > now()-interval ''2 minutes'' and exists(select 1 from public.delivery_routes r where r.id=courier_locations.route_id and r.status=''on_route'')';
  end if;
  execute format('create policy supervision_read on public.%I for select to authenticated using (%s)',v_table,v_select);
  execute format('create policy supervision_no_insert on public.%I as restrictive for insert to authenticated with check (not (select private.is_supervision_user()))',v_table);
  execute format('create policy supervision_no_update on public.%I as restrictive for update to authenticated using (not (select private.is_supervision_user())) with check (not (select private.is_supervision_user()))',v_table);
  execute format('create policy supervision_no_delete on public.%I as restrictive for delete to authenticated using (not (select private.is_supervision_user()))',v_table);
  execute format('drop trigger if exists reject_supervision_mutation on public.%I',v_table);
  execute format('create trigger reject_supervision_mutation before insert or update or delete on public.%I for each row execute function private.reject_supervision_mutation()',v_table);
  execute format('drop trigger if exists reject_supervision_truncate on public.%I',v_table);
  execute format('create trigger reject_supervision_truncate before truncate on public.%I for each statement execute function private.reject_supervision_mutation()',v_table);
 end loop;
end;$policies$;
-- Bind exactly one account, created privately in Supabase Authentication first.
do $owner$
declare v_user uuid;v_existing uuid;v_count integer;
begin
 select count(*),min(id::text)::uuid into v_count,v_user from auth.users where lower(email)='georgi@delivery-manager.invalid';
 if v_count<>1 then raise exception 'Primero creá el usuario personal georgi@delivery-manager.invalid en Authentication de Supabase.';end if;
 select user_id into v_existing from private.supervision_owner where singleton;
 if v_existing is not null and v_existing<>v_user then raise exception 'La supervisión ya pertenece a otra cuenta; no se cambió su titular.';end if;
 if exists(select 1 from public.courier_shifts where courier_id=v_user and ended_at is null)
 or exists(select 1 from public.delivery_routes where courier_id=v_user and status in ('assigned','on_route')) then raise exception 'Esta cuenta tiene actividad de cadete. Usá una cuenta personal nueva.';end if;
 if v_existing is null then
  insert into public.profiles(id,full_name,role) values(v_user,'Georgi','supervisor')
  on conflict(id) do update set role='supervisor';
  insert into private.supervision_owner(singleton,user_id) values(true,v_user);
 end if;
end;$owner$;
-- Publish observation events without running operational jobs from the observer.
do $events$
declare v_table text;
begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') then
  foreach v_table in array array['orders','delivery_routes','route_orders','courier_shifts','profiles','courier_locations','order_payment_methods','delysoft_sync_state','delysoft_pos_assignments'] loop
   if to_regclass('public.'||v_table) is not null and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=v_table) then
    execute format('alter publication supabase_realtime add table public.%I',v_table);
   end if;
  end loop;
 end if;
end;$events$;
notify pgrst,'reload schema';
commit;
select exists(select 1 from private.supervision_owner) as cuenta_personal_vinculada,
to_regprocedure('public.can_view_supervision()') is not null as supervision_habilitada;
