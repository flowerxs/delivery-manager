import type {SupabaseClient} from '@supabase/supabase-js';
import type {DelysoftCashbox,CashboxStatus} from './delysoft-cashbox';
export type CashboxRow={revision:number;initialized:boolean;state:string;pending_event:string|null;source_version:string|null;checked_at:string|null;rebuild_after:string|null};
export async function loadCashboxState(db:SupabaseClient):Promise<CashboxRow|null>{
 const {data,error}=await db.from('delysoft_cashbox_state').select('revision,initialized,state,pending_event,source_version,checked_at,rebuild_after').eq('local','MISUSHI_MVD').maybeSingle();
 if(error){if(['42P01','PGRST205'].includes(error.code))return null;throw new Error('No se pudo consultar el estado compartido de caja.');}
 return data;
}
export async function readCashboxStatus(db:SupabaseClient):Promise<CashboxStatus>{
 const {data,error}=await db.rpc('get_delysoft_cashbox_status');if(error)throw new Error('No se pudo consultar el cierre de caja.');return data;
}
export async function observeCashbox(db:SupabaseClient,box:DelysoftCashbox|undefined,version:string,row:CashboxRow|null):Promise<CashboxStatus>{
 if(!row)return {available:false,message:'Vinculación de caja pendiente de activación.'};
 if(!box)return {...await readCashboxStatus(db),available:false,message:'PC1 no informó la caja. No se cambió el turno.'};
 const {data,error}=await db.rpc('observe_delysoft_cashbox',{p_state:box.state,p_turn:box.turn,p_version:version,p_expected_revision:row.revision});
 if(error){if(error.message?.startsWith('Otra pantalla ya actualizó la caja.'))return {...await readCashboxStatus(db),retry:true};throw new Error(error.message||'No se pudo sincronizar la caja. Los pedidos se conservan.');}return data;
}
