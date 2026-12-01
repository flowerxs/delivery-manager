-- Exact delivery points are captured from the selected Misushi / Google Places result.
alter table public.orders
  add column if not exists delivery_latitude double precision,
  add column if not exists delivery_longitude double precision;

do $migration$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.orders'::regclass
      and conname = 'orders_delivery_coordinates_valid_check'
  ) then
    alter table public.orders
      add constraint orders_delivery_coordinates_valid_check
      check (
        (delivery_latitude is null and delivery_longitude is null)
        or (
          delivery_latitude is not null
          and delivery_longitude is not null
          and delivery_latitude between -90 and 90
          and delivery_longitude between -180 and 180
        )
      );
  end if;
end
$migration$;
