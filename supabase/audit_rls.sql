-- Read-only audit: run this in the Supabase SQL Editor and share the results.

-- 1. Confirm RLS is enabled for the tables that contain operational data.
select
  n.nspname as schema_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as force_rls
from pg_class as c
join pg_namespace as n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = any (array[
    'profiles',
    'orders',
    'delivery_routes',
    'route_orders',
    'courier_shifts',
    'courier_locations'
  ])
  and c.relkind in ('r', 'p')
order by c.relname;

-- 2. List the active RLS policies for those tables.
select
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual as using_expression,
  with_check as with_check_expression
from pg_policies
where schemaname = 'public'
  and tablename = any (array[
    'profiles',
    'orders',
    'delivery_routes',
    'route_orders',
    'courier_shifts',
    'courier_locations'
  ])
order by tablename, policyname;

-- 3. Show the role lookup function used by several policies.
select pg_get_functiondef(p.oid) as function_definition
from pg_proc as p
join pg_namespace as n on n.oid = p.pronamespace
where n.nspname = 'private'
  and p.proname = 'current_user_role';
