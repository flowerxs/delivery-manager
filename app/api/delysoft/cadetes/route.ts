import {createClient} from "../../../../utils/supabase/server";
import {SUPABASE_JWKS} from "../../../../utils/supabase/jwks";
import {callMisushiTool} from "../../../../utils/misushi-mcp";
import {isDelysoftCourier,type DelysoftDestination} from "../../../../utils/delysoft-assignment-target";
export async function GET(request:Request){
 const headers={"Cache-Control":"no-store"};
 const token=request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
 const db=await createClient(token);const {data:auth}=await db.auth.getClaims(token,{jwks:SUPABASE_JWKS});
 const id=auth?.claims?.sub;if(typeof id!=="string")return Response.json({error:"Iniciá sesión."},{status:401,headers});
 const {data:profile,error}=await db.from("profiles").select("role").eq("id",id).maybeSingle();
 if(error||!["admin","operations"].includes(profile?.role??""))return Response.json({error:"Solo el personal puede vincular cadetes."},{status:403,headers});
 try{
  const list=await callMisushiTool<{local:string;cadetes:DelysoftDestination[]}>("listar_cadetes_delysoft",{local:"MISUSHI_MVD"});
  if(list.local!=="MISUSHI_MVD"||!Array.isArray(list.cadetes))throw new Error("Respuesta no válida.");
  return Response.json({cadetes:list.cadetes.filter(isDelysoftCourier).map(({id,nombre})=>({id,nombre})).sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"))},{headers});
 }catch{return Response.json({error:"No se pudieron consultar los cadetes de Delysoft. Intentá nuevamente."},{status:503,headers});}
}
