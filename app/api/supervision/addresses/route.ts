import {createClient} from '../../../../utils/supabase/server';
import {SUPABASE_JWKS} from '../../../../utils/supabase/jwks';
export async function GET(request:Request){
 const headers={'Cache-Control':'private, no-store'};
 const token=request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];const db=await createClient(token);
 const {data:auth}=await db.auth.getClaims(token,{jwks:SUPABASE_JWKS});
 if(typeof auth?.claims?.sub!=='string')return Response.json({error:'Iniciá sesión con tu cuenta personal.'},{status:401,headers});
 const permission=await db.rpc('can_view_supervision');
 if(permission.error)return Response.json({error:'No se pudo comprobar el acceso personal.'},{status:503,headers});
 if(permission.data!==true)return Response.json({error:'Este diagnóstico es exclusivo de Supervisión.'},{status:403,headers});
 const result=await db.from('delivery_address_attempts').select('id,order_number,source_id,input_address,started_at,finished_at,outcome,trace').order('started_at',{ascending:false}).limit(30);
 if(result.error)return Response.json({error:['42P01','PGRST205'].includes(result.error.code)?'Falta activar el registro de diagnóstico en Supabase.':'No se pudo consultar el diagnóstico.'},{status:503,headers});
 return Response.json({attempts:result.data??[],observedAt:new Date().toISOString()},{headers});
}
