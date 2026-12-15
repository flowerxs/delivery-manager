import {createClient} from '../../../../utils/supabase/server';
import {SUPABASE_JWKS} from '../../../../utils/supabase/jwks';
import {callMisushiTool} from '../../../../utils/misushi-mcp';
import {readDelysoftLive} from '../../../../utils/delysoft-live';
import {loadCashboxState,observeCashbox} from '../../../../utils/delysoft-cashbox-server';
export const maxDuration=60;
export async function POST(request:Request){
 const headers={'Cache-Control':'private, no-store'};
 const token=request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
 const db=await createClient(token);const {data:auth}=await db.auth.getClaims(token,{jwks:SUPABASE_JWKS});
 const id=auth?.claims?.sub;if(typeof id!=='string')return Response.json({error:'Iniciá sesión.'},{status:401,headers});
 const {data:profile,error:permissionError}=await db.from('profiles').select('role').eq('id',id).maybeSingle();
 if(permissionError||!['admin','operations'].includes(profile?.role??''))return Response.json({error:'Solo el personal puede confirmar el cierre de caja.'},{status:403,headers});
 if(process.env.NODE_ENV==='development'&&process.env.NEXT_PUBLIC_LOCAL_SANDBOX==='1')return Response.json({error:'La prueba local no cierra la caja real.',sandbox:true},{status:409,headers});
 let body:Record<string,unknown>;try{body=await request.json();}catch{return Response.json({error:'Solicitud no válida.'},{status:400,headers});}
 if(!body||typeof body.eventId!=='string'||! /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(body.eventId)||typeof body.activityToken!=='string'||! /^[a-f0-9]{32}$/.test(body.activityToken))return Response.json({error:'Actualizá el resumen del cierre.'},{status:400,headers});
 try{
  const row=await loadCashboxState(db);if(!row)return Response.json({error:'Falta habilitar la sincronización de caja en Supabase.'},{status:409,headers});
  // No source state, turn or confirmation flag supplied by the browser is trusted.
  const budget=AbortSignal.timeout(45000);const call=<T,>(name:string,args:Record<string,unknown>)=>callMisushiTool<T>(name,args,budget);
  const snapshot=await readDelysoftLive(call,undefined,row.source_version??undefined);
  if(!snapshot.cashbox||snapshot.cashbox.state==='sin_datos')return Response.json({error:'PC1 no confirmó la caja. No se cerró el turno.'},{status:503,headers});
  const cashbox=await observeCashbox(db,snapshot.cashbox,snapshot.version,row);
  if(cashbox.retry||cashbox.eventId!==body.eventId||cashbox.eventStatus!=='pending')return Response.json({error:'Este cierre ya cambió. Actualizá el resumen.',cashbox},{status:409,headers});
  const {data,error}=await db.rpc('confirm_delysoft_cashbox',{p_event_id:body.eventId,p_activity_token:body.activityToken});
  if(error)return Response.json({error:error.message,cashbox},{status:409,headers});
  return Response.json({cashbox:data},{headers});
 }catch{return Response.json({error:'No se pudo confirmar el cierre. Los pedidos se conservan; actualizá y reintentá.'},{status:503,headers});}
}
