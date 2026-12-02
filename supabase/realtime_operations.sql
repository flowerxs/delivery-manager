-- Enable live events for operational screens. Safe to run again.
begin;
do $realtime$
declare
  v_table text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'No existe la publicación supabase_realtime. Habilitá Realtime en el proyecto de Supabase.';
  end if;
  foreach v_table in array array['orders', 'delivery_routes', 'route_orders', 'courier_shifts', 'courier_shift_orders', 'profiles', 'courier_locations', 'operating_shift_closures'] loop
    if to_regclass('public.' || v_table) is not null and not exists (
      select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end;
$realtime$;
commit;
