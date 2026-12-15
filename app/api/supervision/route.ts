import {createClient} from '../../../utils/supabase/server';
import {SUPABASE_JWKS} from '../../../utils/supabase/jwks';
import {summarizeDelysoftAssignments} from "../../../utils/delysoft-assignment-status";
export async function GET(request:Request){
 const headers={'Cache-Control':'private, no-store'};
 const token=request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
 const db=await createClient(token);const {data:auth}=await db.auth.getClaims(token,{jwks:SUPABASE_JWKS});
 if(typeof auth?.claims?.sub!=='string')return Response.json({error:'Iniciá sesión con tu cuenta personal.'},{status:401,headers});
 const {data:allowed,error:permissionError}=await db.rpc('can_view_supervision');
 if(permissionError)return Response.json({error:'La supervisión personal todavía no está habilitada.'},{status:503,headers});
 if(allowed!==true)return Response.json({error:'Esta vista es exclusiva de la cuenta personal de supervisión.'},{status:403,headers});
 // SELECT only: never import, quote, optimize, dispatch, check in/out, close or update.
 const queries=await Promise.all([
  db.from('orders').select('id,order_number,delysoft_order_number,delivery_address,delivery_latitude,delivery_longitude,delivery_fee,status,fulfillment_type,created_at,ready_at,dispatch_assigned_at').is('deleted_at',null).order('created_at',{ascending:true}),
  db.from('profiles').select('id,full_name').eq('role','courier'),
  db.from('courier_shifts').select('id,courier_id,shift_code,started_at,is_available,pos_number,delivery_fee_total,assigned_order_count').is('ended_at',null),
  db.from('delivery_routes').select('id,courier_id,status,created_at,route_orders(order_id,stop_number)').in('status',['assigned','on_route']).order('created_at',{ascending:true}),
  db.from('courier_locations').select('courier_id,route_id,latitude,longitude,updated_at').gt('updated_at',new Date(Date.now()-120000).toISOString()),
  db.from('order_payment_methods').select('order_id,method,pos_number'),
  db.from('delysoft_sync_state').select('enabled,last_run_at,captured_at').eq('local','MISUSHI_MVD').maybeSingle(),
  db.from('delysoft_pos_assignments').select('status,message').in('status',['pending','sending','error'])
 ]);
 if(queries.some(result=>result.error))return Response.json({error:'No se pudieron consultar todos los datos. No se modificó la operación del local.'},{status:503,headers});
 return Response.json({observedAt:new Date().toISOString(),orders:queries[0].data??[],couriers:queries[1].data??[],shifts:queries[2].data??[],routes:queries[3].data??[],locations:queries[4].data??[],payments:queries[5].data??[],source:queries[6].data,assignments:summarizeDelysoftAssignments(queries[7].data??[])},{headers});
}
