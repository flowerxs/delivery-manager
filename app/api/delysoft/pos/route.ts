import {createClient} from "../../../../utils/supabase/server";
import {SUPABASE_JWKS} from "../../../../utils/supabase/jwks";
import {callMisushiTool} from "../../../../utils/misushi-mcp";
import {readDelysoftLive} from "../../../../utils/delysoft-live";
import {paymentLabel} from "../../../../utils/order-payments";
import {deliverDelysoftPos} from "../../../../utils/delysoft-pos";
import {isManualDelysoftCorrection,summarizeDelysoftAssignments} from "../../../../utils/delysoft-assignment-status";
export const maxDuration=60;
export async function POST(request:Request) {
 const headers={"Cache-Control":"no-store"};
 const token=request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
 const db=await createClient(token);
 const {data:auth}=await db.auth.getClaims(token,{jwks:SUPABASE_JWKS});
 const id=auth?.claims?.sub;
 if(typeof id!=="string")return Response.json({error:"Iniciá sesión."},{status:401,headers});
 const {data:profile,error}=await db.from("profiles").select("role").eq("id",id).maybeSingle();
 if(error||!["admin","operations"].includes(profile?.role??""))return Response.json({error:"Solo el personal puede enviar asignaciones."},{status:403,headers});
 // Local test data must NEVER generate real POS assignments.
 if(process.env.NODE_ENV==="development"&&process.env.NEXT_PUBLIC_LOCAL_SANDBOX==="1")return Response.json({pending:0,errors:0,sandbox:true},{headers});
 try {
  const signal=AbortSignal.timeout(45000);
  const call=<T,>(name:string,args:Record<string,unknown>)=>callMisushiTool<T>(name,args,signal);
  await deliverDelysoftPos(db,call,()=>readDelysoftLive(call));
  const {data:rows,error:queryError}=await db.from("delysoft_pos_assignments").select("status,message").in("status",["pending","sending","error"]);
  if(queryError&&!["42P01","PGRST205"].includes(queryError.code))throw queryError;
  const {data:issues}=await db.from("delysoft_pos_assignments").select("method,pos_number,message,orders(order_number,delysoft_order_number)").eq("status","error").order("created_at",{ascending:false}).limit(3);
  const details=(issues??[]).filter(issue=>!isManualDelysoftCorrection(issue.message)).map(issue=>{const order=Array.isArray(issue.orders)?issue.orders[0]:issue.orders;return (issue.method==="pos"?"POS "+issue.pos_number:paymentLabel(issue.method))+(order?" · Pedido #"+(order.delysoft_order_number??order.order_number):"")+": "+(issue.message??"Revisá la asignación en Delysoft.");});
  return Response.json({issues:details,...summarizeDelysoftAssignments(rows??[])},{headers});
 }catch{return Response.json({error:"Hay asignaciones pendientes de confirmar en Delysoft. Se volverá a intentar."},{status:503,headers});}
}
