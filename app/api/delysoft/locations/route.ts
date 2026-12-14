import {createClient} from "../../../../utils/supabase/server";
import {SUPABASE_JWKS} from "../../../../utils/supabase/jwks";
import {callMisushiTool} from "../../../../utils/misushi-mcp";
import {resolveRememberedDelysoftAddress} from "../../../../utils/delysoft-address-memory";
import {processDelysoftLocations} from "../../../../utils/delysoft-location-queue";
export const maxDuration=60;
export async function POST(request:Request){
 const headers={"Cache-Control":"no-store"};
 const token=request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
 const db=await createClient(token);const {data:auth}=await db.auth.getClaims(token,{jwks:SUPABASE_JWKS});
 const id=auth?.claims?.sub;if(typeof id!=="string")return Response.json({error:"Iniciá sesión."},{status:401,headers});
 const {data:profile,error}=await db.from("profiles").select("role").eq("id",id).maybeSingle();
 if(error||!["admin","operations"].includes(profile?.role??""))return Response.json({error:"Solo el personal puede ubicar pedidos."},{status:403,headers});
 if(process.env.NODE_ENV==="development"&&process.env.NEXT_PUBLIC_LOCAL_SANDBOX==="1")return Response.json({located:0,pending:0,hasMore:false,unresolvedNumbers:[],failed:0,sandbox:true},{headers});
 try{
  const budget=AbortSignal.timeout(45000);
  const support=await import("../../../../utils/delysoft-address-support");
  return Response.json(await processDelysoftLocations(db,(name,args)=>callMisushiTool(name,args,budget),async(address,call)=>(await resolveRememberedDelysoftAddress(db,address,call,support?async(value,provider)=>support.locateSupportedAddress(value,provider,{signal:budget}):undefined)).point),{headers});
 }catch{console.warn("[delysoft-location] queue unavailable");return Response.json({error:"No se pudieron completar las ubicaciones. Los pedidos se conservan y se volverá a intentar."},{status:503,headers});}
}
