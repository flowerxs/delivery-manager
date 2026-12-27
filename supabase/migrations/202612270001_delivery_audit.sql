set local lock_timeout='2s';
alter table public.courier_locations add column tracking_session uuid;

-- Combine equivalent permissive policies only. Restrictive policies stay independent.
do $merge$
declare p record; n text; total int:=0;
begin
 for p in select tablename,cmd,array_agg(policyname) names,
 string_agg('('||coalesce(qual,'true')||')',' OR ') predicates,
 string_agg('('||coalesce(with_check,qual,'true')||')',' OR ') checks
 from pg_policies where schemaname='public' and permissive='PERMISSIVE'
 and roles='{authenticated}' and cmd in ('SELECT','UPDATE')
 group by tablename,cmd having count(*)>1
 loop
   total:=total+1;
   execute format('create policy %I on public.%I for %s to authenticated using (%s)%s',
    'staff_combined_'||lower(p.cmd),p.tablename,p.cmd,p.predicates,
    case when p.cmd='UPDATE' then ' with check ('||p.checks||')' else '' end);
   foreach n in array p.names loop
     execute format('drop policy %I on public.%I',n,p.tablename);
   end loop;
 end loop;
 if total<>16 then raise exception 'Unexpected policy set'; end if;
end $merge$;

-- Keep the original public signatures, OIDs and ACLs. Privileged bodies stay outside the API.
create schema delivery_internal;
revoke all on schema delivery_internal from public, anon;
grant usage on schema delivery_internal to authenticated, service_role;
do $rpc$
declare f record; body text; args text; total int:=0;
begin
 for f in select *, pg_get_functiondef(oid) def,pg_get_function_arguments(oid) params,
 pg_get_function_result(oid) result,oidvectortypes(proargtypes) types
 from pg_proc where pronamespace='public'::regnamespace and prosecdef
 and proname in ('begin_courier_shift', 'can_view_supervision', 'check_in_courier', 'check_in_courier_from_store', 'check_in_courier_with_pos', 'check_out_courier', 'claim_delysoft_location_attempts', 'close_delivery_route', 'close_operating_shift', 'confirm_delysoft_cashbox', 'delysoft_location_retry_allowed', 'end_courier_shift', 'get_delysoft_cashbox_status', 'import_delysoft_orders', 'link_courier_delysoft', 'locate_delysoft_order', 'locate_delysoft_order_with_memory', 'manage_local_order', 'mark_delysoft_location_attempts', 'observe_delysoft_cashbox', 'prepare_delysoft_pos_assignment', 'record_delivery_address_attempt', 'record_delysoft_pos_status', 'update_courier_display_name')
 loop
   total:=total+1;
   if f.proowner<>current_user::regrole or f.proconfig is distinct from array['search_path=""'] then raise exception 'Check owner/path %',f.proname; end if;
   body:=replace(f.def,'CREATE OR REPLACE FUNCTION public.'||f.proname||'(', 'CREATE FUNCTION delivery_internal.'||f.proname||'(');
   if body=f.def then raise exception 'Unrecognized definition'; end if;
   if f.proname in ('begin_courier_shift','end_courier_shift') then
     body:=replace(body,'private.current_user_role() not in', 'coalesce(private.current_user_role(), '''') not in');
   end if;
   execute body;
   execute format('revoke all on function delivery_internal.%I(%s) from public,anon,authenticated,service_role',f.proname,f.types);
   execute format('grant execute on function delivery_internal.%I(%s) to authenticated,service_role',f.proname,f.types);
   select coalesce(string_agg('$'||i,', ' order by i),'') into args from generate_series(1,f.pronargs) i;
   execute format('create or replace function public.%I(%s) returns %s language sql %s security invoker set search_path = '''' as %L',
    f.proname,f.params,f.result,case when f.provolatile='s' then 'stable' else 'volatile' end,
    format('select %s delivery_internal.%I(%s)',case when f.proretset then '* from' else '' end,f.proname,args));
 end loop;
 if total<>24 then raise exception 'Unexpected RPC set'; end if;
end $rpc$;
notify pgrst, 'reload schema';
do $check$
begin
 if (select count(*) from pg_proc where pronamespace='delivery_internal'::regnamespace and prosecdef and not has_function_privilege('anon',oid,'execute') and has_function_privilege('authenticated',oid,'execute'))<>24 then raise exception 'Invalid grants'; end if;
 if (select count(*) from pg_policies where schemaname='public' and policyname like 'staff_combined_%')<>16 then raise exception 'Invalid policies'; end if;
end $check$;

set local lock_timeout='2s';
do $shift$
declare prev text;
begin
 select qual into strict prev from pg_policies where schemaname='public' and tablename='courier_shifts' and policyname='staff_combined_select';
 execute format('alter policy staff_combined_select on public.courier_shifts using ((%s) OR (%s))',prev, (select qual from pg_policies where schemaname='public' and tablename='courier_shifts' and policyname='courier_shifts_operations_manage'));
end $shift$;
create policy operations_insert on public.courier_shifts for insert to authenticated with check ((( SELECT private.current_user_role() AS current_user_role) = ANY (ARRAY['admin'::text, 'operations'::text])));
create policy operations_update on public.courier_shifts for update to authenticated using ((( SELECT private.current_user_role() AS current_user_role) = ANY (ARRAY['admin'::text, 'operations'::text]))) with check ((( SELECT private.current_user_role() AS current_user_role) = ANY (ARRAY['admin'::text, 'operations'::text])));
create policy operations_delete on public.courier_shifts for delete to authenticated using ((( SELECT private.current_user_role() AS current_user_role) = ANY (ARRAY['admin'::text, 'operations'::text])));
drop policy courier_shifts_operations_manage on public.courier_shifts;
