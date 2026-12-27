-- Apply only after approval. Installation does not assign or modify existing orders.
begin;
create table if not exists public.order_payment_methods (
  order_id uuid primary key references public.orders(id) on delete cascade,
  route_id uuid not null references public.delivery_routes(id) on delete cascade,
  method text not null check (method in ('pos','cash','qr','transfer','paid')),
  assigned_by uuid not null,
  assigned_at timestamptz not null default clock_timestamp()
);
alter table public.order_payment_methods enable row level security;
revoke all on public.order_payment_methods from public, anon, authenticated;
grant select, insert, update on public.order_payment_methods to authenticated;
drop policy if exists staff_read_order_payments on public.order_payment_methods;
create policy staff_read_order_payments on public.order_payment_methods for select to authenticated
using ((select private.current_user_role()) in ('admin','operations'));
drop policy if exists courier_read_own_order_payments on public.order_payment_methods;
create policy courier_read_own_order_payments on public.order_payment_methods for select to authenticated
using ((select private.current_user_role())='courier' and exists (
  select 1 from public.delivery_routes r join public.route_orders ro on ro.route_id=r.id
  where r.id=order_payment_methods.route_id and ro.order_id=order_payment_methods.order_id and r.courier_id=(select auth.uid())
));
drop policy if exists staff_insert_order_payments on public.order_payment_methods;
create policy staff_insert_order_payments on public.order_payment_methods for insert to authenticated
with check ((select private.current_user_role()) in ('admin','operations') and assigned_by=(select auth.uid()) and exists (
  select 1 from public.delivery_routes r join public.route_orders ro on ro.route_id=r.id
  where r.id=order_payment_methods.route_id and ro.order_id=order_payment_methods.order_id and r.status='assigned'
));
drop policy if exists staff_update_order_payments on public.order_payment_methods;
create policy staff_update_order_payments on public.order_payment_methods for update to authenticated
using ((select private.current_user_role()) in ('admin','operations'))
with check ((select private.current_user_role()) in ('admin','operations') and assigned_by=(select auth.uid()) and exists (
  select 1 from public.delivery_routes r join public.route_orders ro on ro.route_id=r.id
  where r.id=order_payment_methods.route_id and ro.order_id=order_payment_methods.order_id and r.status='assigned'
));
create or replace function public.assign_delivery_route_with_payment(p_courier_id uuid,p_order_ids uuid[],p_payment_methods jsonb)
returns uuid language plpgsql security invoker set search_path='' as $function$
declare v_route_id uuid; v_count integer;
begin
  if auth.uid() is null or coalesce(private.current_user_role(),'') not in ('admin','operations') then
    raise exception 'Solo el personal del local puede asignar pagos.';
  end if;
  if p_order_ids is null or cardinality(p_order_ids)=0 or array_position(p_order_ids,null) is not null then
    raise exception 'Seleccioná los pedidos para asignar.';
  end if;
  if jsonb_typeof(p_payment_methods) is distinct from 'object' then
    raise exception 'Elegí una opción de pago para cada pedido.';
  end if;
  select count(*) into v_count from jsonb_object_keys(p_payment_methods);
  if v_count<>cardinality(p_order_ids) or exists (
    select 1 from jsonb_each(p_payment_methods) item
    where not (item.key=any(array(select id::text from unnest(p_order_ids) id)))
      or jsonb_typeof(item.value)<>'string' or (item.value#>>'{}') not in ('pos','cash','qr','transfer','paid')
  ) then raise exception 'Elegí una opción de pago válida para cada pedido.'; end if;
  -- The original assignment owns shift/route/order locks and financial triggers.
  v_route_id:=public.assign_delivery_route(p_courier_id,p_order_ids);
  insert into public.order_payment_methods(order_id,route_id,method,assigned_by)
  select id,v_route_id,p_payment_methods->>id::text,auth.uid() from unnest(p_order_ids) id
  on conflict(order_id) do update set route_id=excluded.route_id,method=excluded.method,
    assigned_by=excluded.assigned_by,assigned_at=clock_timestamp();
  return v_route_id;
end;
$function$;
revoke all on function public.assign_delivery_route_with_payment(uuid,uuid[],jsonb) from public,anon;
grant execute on function public.assign_delivery_route_with_payment(uuid,uuid[],jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
select to_regprocedure('public.assign_delivery_route_with_payment(uuid,uuid[],jsonb)') is not null as asignacion_con_pago;
