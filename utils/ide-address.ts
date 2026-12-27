import {delysoftAddressParts} from './delysoft-address';

export type IdeAddress = {query:string;street:string;door:string;latitude:number;longitude:number;id:string};
type Fetcher=typeof fetch;
const inMontevideo=(lat:unknown,lng:unknown)=>typeof lat==='number'&&Number.isFinite(lat)&&lat>=-35.1&&lat<=-34.5&&typeof lng==='number'&&Number.isFinite(lng)&&lng>=-56.6&&lng<=-55.7;

/** Public read-only IDE lookup. Never turns a nearby portal or a missing BIS into an exact door. */
export function createIdeAddressLookup(fetcher:Fetcher=fetch){
 const cache=new Map<string,{until:number;value:IdeAddress[]}>();
 const running=new Map<string,Promise<IdeAddress[]>>();
 async function lookup(query:string,signal?:AbortSignal):Promise<IdeAddress[]>{
  const expected=delysoftAddressParts(query);if(!expected)return [];
  const key=expected.query.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const cached=cache.get(key);if(cached&&cached.until>Date.now())return cached.value;
  // Request-bound cancellation is kept separate from concurrent callers.
  if(!signal&&running.has(key))return running.get(key)!;
  const work=(async()=>{
   const budget=AbortSignal.timeout(7000),combined=signal?AbortSignal.any([signal,budget]):budget;
   async function request(path:string,params:Record<string,string>){
    const url=new URL('https://direcciones.ide.uy/api/v1/geocode/'+path);
    for(const [name,value]of Object.entries(params))url.searchParams.set(name,value);
    const response=await fetcher(url,{headers:{Accept:'application/json'},signal:combined,cache:'no-store'});
    if(!response.ok)throw new Error('IDE no pudo confirmar la dirección.');
    const data:unknown=await response.json();if(!Array.isArray(data)||data.length>100)throw new Error('Respuesta de IDE no válida.');
    return data as Record<string,unknown>[];
   }
   let rows=await request('direcUnica',{q:expected.query,limit:'5'});
   // A separate letter field may identify BIS; its absence is never inferred as BIS.
   if(expected.number.endsWith(' bis')){
    const ids=[...new Set(rows.filter(r=>Number(r.portalNumber)===Number(expected.number.split(' ')[0])&&Number.isInteger(r.idCalle)).map(r=>String(r.idCalle)))].slice(0,1);
    for(const id of ids)rows=rows.concat(await request('find',{type:'calle',idcalle:id,portal:expected.number.split(' ')[0],letra:'bis',departamento:'Montevideo',localidad:'Montevideo'}));
   }
   const points:IdeAddress[]=[];
   for(const row of rows){
    if(row.state!==1||row.type!=='CALLEyPORTAL'||typeof row.nomVia!=='string'||!inMontevideo(row.lat,row.lng))continue;
    if(String(row.departamento??'').toLowerCase()!=='montevideo')continue;
    const portal=row.portalNumber;if(typeof portal!=='number'||!Number.isInteger(portal)||portal<=0)continue;
    const letter=typeof row.letra==='string'?row.letra.trim().toLowerCase():'';
    if(letter&&letter!=='bis')continue;
    const label=typeof row.address==='string'?delysoftAddressParts(row.address,false):null;
    const door=String(portal)+(letter==='bis'||label?.number===portal+' bis'?' bis':'');
    if(label&&Number(label.number.split(' ')[0])!==portal)continue;
    if(door!==expected.number)continue;
    const parts=delysoftAddressParts(row.nomVia+' '+door);if(!parts)continue;
    points.push({query:parts.query,street:row.nomVia,door,latitude:row.lat as number,longitude:row.lng as number,id:String(row.id??row.idCalle??'')});
   }
   const value=[...new Map(points.map(p=>[p.query+'|'+p.latitude+'|'+p.longitude,p])).values()];
   if(cache.size>=300)cache.delete(cache.keys().next().value!);
   cache.set(key,{until:Date.now()+(value.length?600000:30000),value});return value;
  })();
  if(!signal)running.set(key,work);
  try{return await work;}finally{if(running.get(key)===work)running.delete(key);}
 }
 return lookup;
}
export const lookupIdeAddress=createIdeAddressLookup();
