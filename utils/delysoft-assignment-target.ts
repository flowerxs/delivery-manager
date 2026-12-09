export type DelysoftDestination = {id:number;nombre:string};
export type DelysoftPaymentDestination = {method:string;pos_number:number|null;destination_courier_id:number|null};
const normalize=(name:string)=>name.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase().replace(/\s+/g,"");
/** Technical/payment destinations must never stand in for a person collecting cash. */
export function isDelysoftCourier(target:DelysoftDestination){
 return Number.isInteger(target.id)&&target.id>0&&target.id<=32767&&typeof target.nombre==="string"&&Boolean(target.nombre.trim())
  && !/^(?:POS[0-9]+|PLOCAL|QR|TRANSFERENCIA|PEDIDOSYA|PYAEF|PYA|NOTADECREDITO|PAGO|PAGADO|EFECTIVO)$/.test(normalize(target.nombre));
}
export function resolveDelysoftDestination(job:DelysoftPaymentDestination,targets:readonly DelysoftDestination[]){
 let matches:DelysoftDestination[];
 if(job.method==="cash"||job.method==="paid")matches=targets.filter(t=>t.id===job.destination_courier_id&&isDelysoftCourier(t));
 else {
  const name=job.method==="pos"&&Number.isInteger(job.pos_number)&&Number(job.pos_number)>0?"POS"+job.pos_number:job.method==="qr"?"QR":job.method==="transfer"?"TRANSFERENCIA":null;
  matches=name?targets.filter(t=>normalize(t.nombre)===name):[];
 }
 return matches.length===1&&Number.isInteger(matches[0].id)&&matches[0].id>0&&matches[0].id<=32767?matches[0]:null;
}
