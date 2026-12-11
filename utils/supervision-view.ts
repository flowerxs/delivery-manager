export type SupervisionOrder={id:string;order_number:number;delysoft_order_number?:number|null;delivery_address:string;delivery_latitude:number|null;delivery_longitude:number|null;delivery_fee:number|null;status:string;fulfillment_type:string;created_at:string;ready_at?:string|null;dispatch_assigned_at?:string|null};
export type SupervisionRoute={id:string;courier_id:string;status:string;created_at:string;route_orders:{order_id:string;stop_number:number}[]};
export type SupervisionSnapshot={
 observedAt:string;orders:SupervisionOrder[];couriers:{id:string;full_name:string|null}[];
 shifts:{id:string;courier_id:string;shift_code:string;started_at:string;is_available:boolean;pos_number:number|null;delivery_fee_total:number|string;assigned_order_count:number}[];
 routes:SupervisionRoute[];locations:{courier_id:string;route_id:string;latitude:number;longitude:number;updated_at:string}[];
 payments:{order_id:string;method:string;pos_number:number|null}[];
 source:{enabled:boolean;last_run_at:string|null;captured_at:string|null}|null;
 assignments:{pending:number;errors:number};
};
export function supervisionOrderNumber(order:SupervisionOrder){return order.delysoft_order_number??order.order_number;}
export function supervisionStatus(status:string){return ({pending:'Cocina',preparing:'Cocina',ready:'Listo',assigned:'En el local',on_route:'En reparto',delivered:'Entregado',completed:'Finalizada',cancelled:'Cancelada'} as Record<string,string>)[status]??status;}
const COLORS=['#3168CC','#16816B','#A64BA0','#AC6B15','#6550B9','#C24569'];
export function supervisionRouteColor(id:string){let hash=0;for(const char of id)hash=(hash*31+char.charCodeAt(0))>>>0;return COLORS[hash%COLORS.length];}
export function supervisionPoints(data:SupervisionSnapshot,now=Date.now()){
 const orders=data.orders.filter(o=>o.status!=='delivered'&&o.fulfillment_type==='delivery'&&Number.isFinite(o.delivery_latitude)&&Number.isFinite(o.delivery_longitude)).map(order=>{
  const route=data.routes.find(r=>r.route_orders.some(stop=>stop.order_id===order.id));const courier=data.couriers.find(c=>c.id===route?.courier_id);
  return {id:order.id,lat:order.delivery_latitude!,lng:order.delivery_longitude!,titulo:'#'+supervisionOrderNumber(order)+' · '+supervisionStatus(order.status),detalle:order.delivery_address+(courier?' · '+courier.full_name:''),numeroPedido:supervisionOrderNumber(order),soloVista:true,color:route?supervisionRouteColor(route.id):order.status==='ready'?'#DD5F36':'#8A57BD'};
 });
 const positions=data.locations.filter(p=>Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&now-Date.parse(p.updated_at)<120000&&now-Date.parse(p.updated_at)>=0&&data.routes.some(r=>r.id===p.route_id&&r.courier_id===p.courier_id&&r.status==='on_route')).map(position=>({id:'courier:'+position.courier_id,lat:position.latitude,lng:position.longitude,titulo:data.couriers.find(c=>c.id===position.courier_id)?.full_name??'Cadete',detalle:'Ubicación compartida · '+supervisionStatus('on_route'),soloVista:true,color:supervisionRouteColor(position.route_id)}));
 return [...orders,...positions];
}

export type DispatchTiming={kind:'waiting'|'assigned'|'unknown'|'not_ready';milliseconds:number|null;readyAt:string|null;assignedAt:string|null};
/** The observation timestamp freezes waits on a stale snapshot; no browser clock or created_at estimate. */
export function supervisionDispatchTiming(order:SupervisionOrder,observedAt:string):DispatchTiming{
 const empty={milliseconds:null,readyAt:null,assignedAt:null};
 if(order.fulfillment_type!=='delivery'||['pending','preparing','cancelled'].includes(order.status))return {kind:'not_ready',...empty};
 const ready=Date.parse(order.ready_at??''),now=Date.parse(observedAt);
 if(!Number.isFinite(ready)||!Number.isFinite(now)||ready>now)return {kind:'unknown',...empty};
 if(order.status==='ready')return {kind:'waiting',milliseconds:now-ready,readyAt:order.ready_at!,assignedAt:null};
 const assigned=Date.parse(order.dispatch_assigned_at??'');
 if(!Number.isFinite(assigned)||assigned<ready||assigned>now)return {kind:'unknown',...empty};
 return {kind:'assigned',milliseconds:assigned-ready,readyAt:order.ready_at!,assignedAt:order.dispatch_assigned_at!};
}
export function supervisionDispatchSummary(orders:SupervisionOrder[],observedAt:string){
 const timings=orders.map(order=>supervisionDispatchTiming(order,observedAt));
 const assigned=timings.filter(t=>t.kind==='assigned').map(t=>t.milliseconds!);
 const waiting=timings.filter(t=>t.kind==='waiting').map(t=>t.milliseconds!);
 return {assignedCount:assigned.length,averageMilliseconds:assigned.length?assigned.reduce((sum,n)=>sum+n,0)/assigned.length:null,longestWaitMilliseconds:waiting.length?Math.max(...waiting):null,waitingCount:waiting.length};
}
export function formatDispatchWait(milliseconds:number|null){
 if(milliseconds===null||!Number.isFinite(milliseconds)||milliseconds<0)return 'Sin registro';
 const minutes=Math.floor(milliseconds/60000);
 if(minutes<1)return 'Menos de 1 min';
 return minutes<60?minutes+' min':Math.floor(minutes/60)+' h '+String(minutes%60).padStart(2,'0')+' min';
}
