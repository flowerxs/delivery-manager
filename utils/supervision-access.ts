export function isSupervisionPath(pathname:string){return pathname==='/supervision'||pathname.startsWith('/supervision/');}
export function mayRunOperationalWorkers(role:string|null,pathname:string){return !isSupervisionPath(pathname)&&['admin','operations'].includes(role??'');}
export const SUPERVISION_TABLES=['orders','delivery_routes','route_orders','courier_shifts','profiles','courier_locations','order_payment_methods','delysoft_sync_state','delysoft_pos_assignments'];
