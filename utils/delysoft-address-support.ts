import {cleanProviderAddressLabel,delysoftAddressParts,delysoftAddressContext,withDelysoftAddressContext} from './delysoft-address';
import {createStreetCatalogNormalizer} from './street-catalog-experiment';
import catalog from '../data/montevideo-streets.json';
import {lookupIdeAddress,type IdeAddress} from './ide-address';

type Call=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
type Point={latitude:number;longitude:number;zone:{id:string;name:string;fee:number}};
export type AddressSupportTrace={queries:string[];ideQueries:string[];reason:string;ideExact:boolean};
type Options={signal?:AbortSignal;ideLookup?:(query:string,signal?:AbortSignal)=>Promise<IdeAddress[]>};
const matcher=createStreetCatalogNormalizer(catalog.streets);
const key=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const prefix:Record<string,string>={av:'Avenida',avda:'Avenida',bv:'Bulevar',bvar:'Bulevar',rbla:'Rambla',cno:'Camino',pje:'Pasaje',psje:'Pasaje',pl:'Plaza',pte:'Presidente',gral:'General',dr:'Doctor',ing:'Ingeniero',cnel:'Coronel',prof:'Profesor',mcal:'Mariscal',mons:'Monseñor',agrim:'Agrimensor',arq:'Arquitecto',tte:'Teniente'};
export function readableCatalogStreet(value:string){
 let leading=true;return value.split(/\s+/).map(word=>{const found=leading?prefix[word.toLowerCase().replace(/\./g,'')]:undefined;if(found)return found;leading=false;return word;}).join(' ');
}
const roadKinds:Record<string,string>={av:'avenida',avda:'avenida',avenida:'avenida',bv:'bulevar',bvar:'bulevar',blv:'bulevar',blvd:'bulevar',bulevar:'bulevar',rbla:'rambla',rambla:'rambla',cno:'camino',camino:'camino',pje:'pasaje',psje:'pasaje',pasaje:'pasaje',pl:'plaza',pza:'plaza',plaza:'plaza'};
function roadKind(query:string){return roadKinds[key(query).replace(/^(?:calle|c) /,'').split(' ')[0]]??null;}
function sameIdentity(query:string,label:string){
 const requested=delysoftAddressContext(query).municipality,returned=delysoftAddressContext(label).municipality;
 if(requested&&returned&&requested!==returned)return false;
 const expected=delysoftAddressParts(query),actualParts=delysoftAddressParts(label,false);
 if(!expected||!actualParts||expected.number!==actualParts.number)return false;
 const leftKind=roadKind(expected.query),rightKind=roadKind(actualParts.query);
 if(leftKind&&rightKind&&leftKind!==rightKind)return false;
 const source=matcher.normalize(query),actual=matcher.normalize(cleanProviderAddressLabel(label));
 if(source.status==='matched'&&actual.status==='matched')return source.street?.id===actual.street?.id;
 // Exact aliases are allowed; a fuzzy catalogue candidate alone cannot bypass strict provider parsing.
 return expected.street===actualParts.street;
}
export function sameSupportedDoor(query:string,label:string){return sameIdentity(query,label);}
function meters(a:Point,b:IdeAddress){const r=(n:number)=>n*Math.PI/180,x=r(b.latitude-a.latitude),y=r(b.longitude-a.longitude);return 12742000*Math.asin(Math.sqrt(Math.sin(x/2)**2+Math.cos(r(a.latitude))*Math.cos(r(b.latitude))*Math.sin(y/2)**2));}

/** Bounded address resolution. Only a fresh, precise Misushi quote supplies coordinates, zone and fee. */
export async function resolveSupportedAddress(address:string,call:Call,options:Options={}){
 const trace:AddressSupportTrace={queries:[],ideQueries:[],reason:'invalid_address',ideExact:false};
 const expected=delysoftAddressParts(address),normalized=matcher.normalize(address);
 if(!expected||!normalized.door)return {point:null,trace};
 // Ambiguous catalogue names need one exact independent portal, never the first suggestion.
 const pending=new Map<string,Promise<unknown>>();let quoteCount=0;
 const once:Call=(name,args)=>{const k=name+JSON.stringify(args);if(!pending.has(k))pending.set(k,call(name,args));return pending.get(k)!;};
 const uniqueReview=normalized.status==='review'&&normalized.candidates.length===1?normalized.candidates[0]:null;
 const selected=normalized.street??uniqueReview;
 let sourceId=selected?.id;
 const rawCatalog=selected?delysoftAddressParts(selected.name+' '+expected.number)?.query:null;
 const official=selected?readableCatalogStreet(selected.name):null;
 const readable=official?delysoftAddressParts(official+' '+expected.number)?.query:null;
 const shortened=official?.replace(/(?<=\s)[A-Z](?=\s+[A-ZÁÉÍÓÚÑ])/g,'').replace(/\s+/g,' ');
 const simple=shortened?delysoftAddressParts(shortened+' '+expected.number)?.query:null;
 const validSimple=simple&&selected&&matcher.normalize(simple).street?.id===selected.id?simple:null;
 const proposals=[withDelysoftAddressContext(expected.query,address),expected.query,readable,validSimple].filter((q):q is string=>!!q);
 const queries=[...new Map(proposals.map(q=>[key(q),q])).values()];
 let ide:IdeAddress[]=[];let requireIde=normalized.status!=='matched';
 async function askIde(query:string){
  if(trace.ideQueries.length>=2||options.signal?.aborted)return;
  trace.ideQueries.push(query);
  try{ide=ide.concat(await (options.ideLookup??lookupIdeAddress)(query,options.signal));trace.ideExact=ide.length>0;}catch{trace.reason='ide_unavailable';}
 }
 if(requireIde){
  if(!uniqueReview&&normalized.status!=='ambiguous'){trace.reason='unconfirmed_street';return {point:null,trace};}
  await askIde(readable??expected.query);
  ide=ide.filter(p=>p.door===expected.number&&(normalized.status==='ambiguous'
   ?normalized.candidates.some(candidate=>matcher.normalize(p.query).street?.id===candidate.id)
   :sameIdentity(readable??expected.query,p.query)));
  if(ide.length!==1){trace.reason=normalized.status==='ambiguous'?'ambiguous_street':'ide_not_exact';return {point:null,trace};}
  if(normalized.status==='ambiguous')sourceId=matcher.normalize(ide[0].query).street?.id;
 }
 async function tryQuery(query:string):Promise<Point|null>{
  query=withDelysoftAddressContext(query,address,false);
  if(trace.queries.some(q=>key(q)===key(query))||trace.queries.length>=3||quoteCount>=5||options.signal?.aborted)return null;
  trace.queries.push(query);
  try{
   const search=await once('buscar_direccion_envios',{local:'MISUSHI_MVD',direccion:query}) as {sesion_id?:string;busqueda_id?:string;sugerencias?:{label:string;placeId:string}[]};
   if(!search.sesion_id||!search.busqueda_id||!Array.isArray(search.sugerencias)){trace.reason='provider_invalid_response';return null;}
   const candidates=[...new Map(search.sugerencias.filter(s=>typeof s.label==='string'&&typeof s.placeId==='string'&&sameIdentity(query,s.label)).map(s=>[s.placeId,s])).values()];
   trace.reason='missing_exact_door';
   for(const candidate of candidates.slice(0,2)){
    if(quoteCount++>=5)break;
    const result=await once('cotizar_direccion_envios',{local:'MISUSHI_MVD',sesion_id:search.sesion_id,busqueda_id:search.busqueda_id,lugar_id:candidate.placeId}) as {direccion?:{label?:string;latitude?:number;longitude?:number;approximate?:boolean;quoteable?:boolean;zone?:Point['zone']|null}};
    const p=result?.direccion;
    if(!p||typeof p.label!=='string'||!sameIdentity(query,p.label)||!sameIdentity(candidate.label,p.label)){trace.reason='unconfirmed_provider_detail';continue;}
    if(p.approximate!==false){trace.reason='approximate';continue;}
    if(p.quoteable!==true||!p.zone){trace.reason='outside_coverage';continue;}
    if(typeof p.latitude!=='number'||p.latitude< -35.1||p.latitude> -34.5||typeof p.longitude!=='number'||p.longitude< -56.6||p.longitude> -55.7||!Number.isFinite(p.latitude)||!Number.isFinite(p.longitude)||typeof p.zone.id!=='string'||typeof p.zone.name!=='string'||!Number.isFinite(p.zone.fee)||p.zone.fee<0||p.zone.fee>10000){trace.reason='invalid_quote';continue;}
    const point={latitude:p.latitude,longitude:p.longitude,zone:p.zone};
    if(requireIde&&!ide.some(i=>sameIdentity(readable??query,i.query)&&meters(point,i)<=80)){trace.reason='providers_disagree';continue;}
    if(sourceId&&matcher.normalize(cleanProviderAddressLabel(p.label)).status==='matched'&&matcher.normalize(cleanProviderAddressLabel(p.label)).street?.id!==sourceId){trace.reason='street_changed';continue;}
    trace.reason='resolved';return point;
   }
  }catch{trace.reason='provider_unavailable';}
  return null;
 }
 const failures=new Set<string>();
 async function attempt(query:string){const point=await tryQuery(query);if(!point)failures.add(trace.reason);return point;}
 // Prefer a readable official name for a review corroborated independently by IDE.
 const initial=requireIde?[withDelysoftAddressContext(readable??ide[0].query,address),readable??ide[0].query,validSimple].filter((q):q is string=>!!q):queries.slice(0,2);
 for(const q of initial){const point=await attempt(q);if(point)return {point,trace};}
 if(!ide.length)await askIde(readable??expected.query);
 const safeIde=ide.filter(p=>(!sourceId||matcher.normalize(p.query).street?.id===sourceId)&&p.door===expected.number);
 if(safeIde.length===1){requireIde=true;const point=await attempt(safeIde[0].query);if(point)return {point,trace};}
 const remaining=[...queries,validSimple,...(uniqueReview?[expected.query]:[]),rawCatalog,expected.query+', Uruguay'].find(q=>q&&!trace.queries.some(sent=>key(sent)===key(q)));
 if(remaining){const point=await attempt(remaining);if(point)return {point,trace};}
 const important=['providers_disagree','outside_coverage','approximate','unconfirmed_provider_detail'].find(reason=>failures.has(reason));
 if(important)trace.reason=important;
 if(safeIde.length&&trace.reason!=='outside_coverage'&&trace.reason!=='providers_disagree')trace.reason='ide_only_no_shipping_quote';
 return {point:null,trace};
}
export async function locateSupportedAddress(address:string,call:Call,options:Options={}){return (await resolveSupportedAddress(address,call,options)).point;}
