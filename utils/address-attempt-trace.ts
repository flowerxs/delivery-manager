import {delysoftAddressParts,sameDelysoftDoor} from './delysoft-address';
type Call=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
type Search={query:string;suggestions?:{label:string;sameDoor:boolean}[];error?:string};
type Quote={label?:string;precise?:boolean;covered?:boolean;quoteable?:boolean;sameDoor?:boolean;zone?:string;fee?:number;error?:string};
export type AddressAttemptTrace={parsedQuery:string|null;searches:Search[];quotes:Quote[];phase:string;error?:string};
export function createAddressAttemptTrace(address:string,provider:Call){
 const trace:AddressAttemptTrace={parsedQuery:delysoftAddressParts(address)?.query??null,searches:[],quotes:[],phase:'lookup'};
 const call:Call=async(name,args)=>{
  const search=name==='buscar_direccion_envios'?{query:String(args.direccion??'').slice(0,240)} as Search:null;
  const quote=name==='cotizar_direccion_envios'?{} as Quote:null;
  if(search)trace.searches.push(search);if(quote)trace.quotes.push(quote);
  try{
   const result=await provider(name,args);
   if(search){const data=result as {sugerencias?:{label?:unknown}[]};search.suggestions=Array.isArray(data?.sugerencias)?data.sugerencias.slice(0,5).flatMap(item=>typeof item?.label==='string'?[{label:item.label.slice(0,500),sameDoor:sameDelysoftDoor(search.query,item.label)}]:[]):[];}
   if(quote){const point=(result as {direccion?:Record<string,unknown>})?.direccion;quote.label=typeof point?.label==='string'?point.label.slice(0,500):undefined;quote.precise=point?.approximate===false;quote.quoteable=point?.quoteable===true;quote.covered=Boolean(point?.zone);quote.sameDoor=typeof point?.label==='string'&&sameDelysoftDoor(trace.searches.at(-1)?.query??address,point.label);const zone=point?.zone as {name?:unknown;fee?:unknown}|undefined;if(typeof zone?.name==='string')quote.zone=zone.name.slice(0,160);if(typeof zone?.fee==='number'&&Number.isFinite(zone.fee))quote.fee=zone.fee;}
   return result;
  }catch(error){const message=error instanceof Error?error.message.slice(0,240):'No se pudo consultar el proveedor.';if(search)search.error=message;if(quote)quote.error=message;throw error;}
 };
 return {trace,call};
}
