export type DelysoftCashbox={state:'abierta'|'cerrada'|'sin_datos';turn:'mediodia'|'nocturna'|null};
export type CashboxSummary={orders:number;kitchen:number;pending:number;routes:number;token:string};
export type CashboxStatus={available:boolean;retry?:boolean;state?:DelysoftCashbox['state'];turn?:DelysoftCashbox['turn'];blocked?:boolean;baseline?:boolean;changed?:boolean;eventId?:string|null;eventKind?:'shift'|'day'|null;eventStatus?:'pending'|'applied'|'superseded'|null;closureId?:string|null;summary?:CashboxSummary;message?:string};
/** The source has no event timestamp or business-day identifier. Never infer a close from the order capture age. */
export function parseDelysoftCashbox(value:unknown):DelysoftCashbox|undefined{
 if(!value||typeof value!=='object'||Array.isArray(value))return;
 const box=value as Record<string,unknown>;
 if(box.estado==='abierta'&&(box.turno==='mediodia'||box.turno==='nocturna'))return {state:box.estado,turn:box.turno};
 if((box.estado==='cerrada'||box.estado==='sin_datos')&&box.turno===null)return {state:box.estado,turn:null};
}
