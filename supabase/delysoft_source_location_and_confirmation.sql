set local lock_timeout = '3s';
alter table public.orders
  add column delysoft_address_pending boolean not null default false,
  add column delysoft_point jsonb,
  add column delysoft_location_snapshot jsonb;

create function private.guard_delysoft_address() returns trigger
language plpgsql set search_path='' as $guard$
begin
  if old.delysoft_address_pending and new.status is distinct from old.status
     and new.status in ('assigned','on_route','delivered') then
    raise exception 'Confirmá la dirección dudosa de Delysoft antes de asignar la vuelta.';
  end if;
  if old.delysoft_address_pending and new.delivery_latitude is not null
     and new.delivery_longitude is not null and new.delivery_zone_id is not null
     and new.delivery_fee is not null then
    new.delysoft_address_pending := false;
  end if;
  return new;
end;
$guard$;
create trigger guard_delysoft_address before update on public.orders
  for each row execute function private.guard_delysoft_address();

create or replace function delivery_internal.import_delysoft_orders(
 p_orders jsonb,p_version text,p_captured_at timestamptz,p_expected_closure uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $import$

declare
 s public.delysoft_cashbox_state%rowtype;
 imported jsonb;
 normalized jsonb;
begin
 if auth.uid() is null
 or coalesce(private.current_user_role(),'')
 not in ('admin','operations') then
  raise exception 'Solo el personal puede importar pedidos.';
 end if;

 select * into s
 from public.delysoft_cashbox_state
 where local='MISUSHI_MVD'
 for share;

 if s.initialized
 and (
  s.state='cerrada'
  or s.pending_event is not null
 ) then
  raise exception
   'Recepción en pausa hasta resolver el cierre de caja. Los pedidos se conservan en Delysoft.';
 end if;

 select coalesce(jsonb_agg(
   case when nullif(trim(row->>'doubtfulAddress'),'') is not null
        and row->>'address' = 'Sin dirección'
     then row || jsonb_build_object('address', left(trim(row->>'doubtfulAddress'),180))
     else row end order by ordinal
 ),'[]'::jsonb) into normalized
 from jsonb_array_elements(p_orders) with ordinality as entry(row,ordinal);

 imported := private.import_delysoft_orders_before_cashbox(
   normalized,p_version,p_captured_at,p_expected_closure
 );

 with source as (
   select row->>'id' as id, row->>'revision' as revision, row->>'address' as address,
     case when nullif(trim(row->>'doubtfulAddress'),'') is not null
       then jsonb_build_object('doubtful',true,'address',row->>'address')
       when row->'sourcePoint'->>'origin'='delysoft_web'
         and jsonb_typeof(row->'sourcePoint'->'latitude')='number'
         and jsonb_typeof(row->'sourcePoint'->'longitude')='number'
       then case when (row->'sourcePoint'->>'latitude')::numeric between -35.1 and -34.5
          and (row->'sourcePoint'->>'longitude')::numeric between -56.6 and -55.7
         then row->'sourcePoint' end
     end as location
   from jsonb_array_elements(normalized) row
 )
 update public.orders o
 set delysoft_location_snapshot=src.location,
     delysoft_address_pending=coalesce(src.location->>'doubtful'='true',false),
     delysoft_point=case when src.location ? 'latitude' then src.location end,
     delivery_latitude=(src.location->>'latitude')::double precision,
     delivery_longitude=(src.location->>'longitude')::double precision,
     delivery_zone_id=null, delivery_fee=null, zone='Pendiente'
 from source src join public.delysoft_order_imports i
   on i.source_id::text=src.id and i.revision::text=src.revision
 where o.id=i.order_id and i.disposition='imported'
   and o.delivery_address=src.address and o.deleted_at is null
   and o.fulfillment_type='delivery' and o.status in ('pending','preparing','ready')
   and p_version=(select version from public.delysoft_sync_state where local='MISUSHI_MVD')
   and o.delysoft_location_snapshot is distinct from src.location;
 return imported;
end;

$import$;
notify pgrst,'reload schema';
