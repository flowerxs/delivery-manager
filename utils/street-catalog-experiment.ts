import {delysoftAddressParts} from './delysoft-address';
export type OfficialStreet={id:string;name:string;department:number;locality:string};
type Name={tokens:string[];kind:string|null;title:string|null;key:string;compact:string};
export type StreetCandidate={id:string;name:string;score:number;reason:string};
export type CatalogAddressResult={status:'matched'|'review'|'ambiguous'|'unmatched'|'invalid';door:string|null;baselineQuery:string|null;street:StreetCandidate|null;candidates:StreetCandidate[];suggestedQueries:string[];doorVerified:false;coverageVerified:false;warnings:string[]};
const kinds:Record<string,string>={av:'avenida',avda:'avenida',avd:'avenida',avenida:'avenida',blv:'bulevar',bv:'bulevar',bvar:'bulevar',bvr:'bulevar',blvr:'bulevar',blvd:'bulevar',bulevar:'bulevar',boulevard:'bulevar',cno:'camino',cmno:'camino',camino:'camino',rbla:'rambla',rambla:'rambla',pje:'pasaje',psje:'pasaje',pasaje:'pasaje',ruta:'ruta',pl:'plaza',pza:'plaza',plaza:'plaza'};
const titles:Record<string,string>={mons:'monseñor',monsenor:'monseñor',prof:'profesor',profesor:'profesor',profesora:'profesor',mcal:'mariscal',mariscal:'mariscal',almte:'almirante',almirante:'almirante',pdre:'padre',padre:'padre',dr:'doctor',dra:'doctor',doctor:'doctor',doctora:'doctor',ing:'ingeniero',ingeniero:'ingeniero',arq:'arquitecto',arquitecto:'arquitecto',agr:'agrimensor',agrim:'agrimensor',agrimensor:'agrimensor',gral:'general',general:'general',cnel:'coronel',coronel:'coronel',pte:'presidente',pdte:'presidente',presidente:'presidente',cap:'capitan',capitan:'capitan',tte:'teniente',teniente:'teniente',brig:'brigadier',brigadier:'brigadier'};
const words:Record<string,string>={fco:'francisco',frco:'francisco',rep:'republica',repca:'republica',sta:'santa',sto:'santo'};
function name(value:string):Name{
 const tokens=value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().split(/\s+/);let kind:string|null=null,title:string|null=null;
 while(tokens.length){const t=tokens[0];if(t==='calle'||t==='c'){tokens.shift();continue;}if(kinds[t]){kind=kinds[t];tokens.shift();continue;}if(titles[t]){title=titles[t];tokens.shift();continue;}break;}
 const normalized=tokens.filter(t=>t&&t!=='de'&&t!=='del').map(t=>words[t]??t);return {tokens:normalized,kind,title,key:normalized.join(' '),compact:normalized.join('')};
}
function abbreviated(a:string,b:string){
 if(a===b)return true;
 if(/^[a-z]$/.test(a)&&/^[a-z]+$/.test(b)&&b.startsWith(a))return true;
 if(/^[a-z]$/.test(b)&&/^[a-z]+$/.test(a)&&a.startsWith(b))return true;
 return (a==='ma'&&b.startsWith('ma')&&b.length>2)||(b==='ma'&&a.startsWith('ma')&&a.length>2);
}
function oneEdit(a:string,b:string){
 if(/\d/.test(a+b)||Math.abs(a.length-b.length)>1)return false;
 if(Math.min(a.length,b.length)<5){if(Math.min(a.length,b.length)<3||a.length===b.length)return false;const [s,l]=a.length<b.length?[a,b]:[b,a];return [...l].some((c,i)=>c===l[i+1]&&l.slice(0,i)+l.slice(i+1)===s);}
 let i=0;while(i<a.length&&i<b.length&&a[i]===b[i])i++;
 if(a.length===b.length)return a.slice(i+1)===b.slice(i+1)||(a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2));
 return a.length>b.length?a.slice(i+1)===b.slice(i):a.slice(i)===b.slice(i+1);
}
function score(input:Name,official:Name):{score:number;reason:string}|null{
 if(!input.tokens.length||!official.tokens.length)return null;
 if(input.kind&&official.kind&&input.kind!==official.kind)return null;
 if(input.title&&official.title&&input.title!==official.title)return null;
 const digits=(n:Name)=>n.tokens.filter(t=>/\d/.test(t)).join(' ');if(digits(input)!==digits(official))return null;
 if(input.key===official.key)return !input.kind&&official.kind?{score:.96,reason:'omitted_road_kind'}:{score:1,reason:'exact_name'};
 if(input.compact===official.compact&&input.compact.length>=8)return {score:.98,reason:'word_spacing'};
 const a=input.tokens,b=official.tokens;
 // A shortened given-name + surname may omit the remaining family name.
 // Keep this tentative: the resolver requires an exact IDE portal and a matching fresh quote.
 if(a.length>=2&&b.length>a.length&&b.length-a.length<=2&&a[0]===b[0]&&a[0].length>=3
  &&a.every(word=>/^[a-z]+$/.test(word))&&b.every(word=>/^[a-z]+$/.test(word))){
  let edits=0;const prefixMatch=a.every((word,index)=>word===b[index]||(index===a.length-1&&word.length>=6&&oneEdit(word,b[index])&&++edits<=1));
  if(prefixMatch)return {score:edits?.87:.90,reason:'shortened_family_name'};
 }
 if(a.at(-1)!==b.at(-1)&&!oneEdit(a.at(-1)!,b.at(-1)!))return null;


 if(a.length>b.length){const reverse=score(official,input);return reverse?{score:.89,reason:'catalog_short_name'}:null;}
 if(b.length-a.length>2)return null;
 let best:{gaps:number;abbreviations:number;edits:number;anchors:number}|null=null;
 function align(i:number,j:number,gaps:number,abbr:number,edits:number,anchors:number){
  if(gaps>2||edits>1)return;
  if(i===a.length){if(j===b.length&&(!best||gaps+edits<best.gaps+best.edits))best={gaps,abbreviations:abbr,edits,anchors};return;}
  if(j>=b.length)return;
  if(a[i]===b[j])align(i+1,j+1,gaps,abbr,edits,anchors+(a[i].length>=4&&!/\d/.test(a[i])?1:0));
  else if(i<a.length-1&&j<b.length-1&&abbreviated(a[i],b[j]))align(i+1,j+1,gaps,abbr+1,edits,anchors);
  else if(((i===a.length-1&&j===b.length-1)||(a[i].length>=6&&b[j].length>=6&&a.at(-1)===b.at(-1)&&a.at(-1)!.length>=5))&&oneEdit(a[i],b[j]))align(i+1,j+1,gaps,abbr,edits+1,anchors);
  // Only omitted leading/middle names, never omitted digits or a different final surname.
  if(j<b.length-1&&!/\d/.test(b[j])&&b[j]!=='y')align(i,j+1,gaps+1,abbr,edits,anchors);
 }
 align(0,0,0,0,0,0);
 const match=best as {gaps:number;abbreviations:number;edits:number;anchors:number}|null;if(!match)return null;
 if(match.edits){if(match.gaps||match.abbreviations)return {score:.87,reason:'multiple_uncertainties'};if(match.anchors>=1)return {score:.93,reason:'one_typo_with_anchor'};if(a.length===1&&a[0].length>=7)return {score:.90,reason:'one_word_typo'};return null;}
 if(match.gaps){if(match.anchors===0)return null;if(a.length===1&&(a[0].length<4||(input.title&&input.title!==official.title)))return null;return {score:a.length===1?(a[0].length>=6?.92:.89):.94,reason:'omitted_names'};}
 return match.anchors>0?{score:.965,reason:'initials_or_abbreviation'}:null;
}
export function createStreetCatalogNormalizer(streets:readonly OfficialStreet[]){
 const entries=streets.filter(s=>s.department===1).map(street=>({street,parsed:name(street.name)}));
 const numericNames=new Map<string,typeof entries>();
 for(const entry of entries)if(entry.parsed.tokens.some(token=>/\d/.test(token))){const found=numericNames.get(entry.parsed.key)??[];found.push(entry);numericNames.set(entry.parsed.key,found);}
 function normalize(address:string):CatalogAddressResult{
  const base={doorVerified:false as const,coverageVerified:false as const,warnings:[] as string[]};const parts=delysoftAddressParts(address);
  if(!parts)return {...base,status:'invalid',door:null,baselineQuery:null,street:null,candidates:[],suggestedQueries:[]};
  const suffix=' '+parts.number+', Montevideo';const input=name(parts.query.slice(0,-suffix.length));
  // A numbered street can otherwise be misread as its unnumbered name plus a door.
  // Hold this ambiguity instead of silently changing either the street ID or door.
  const numericConflicts:StreetCandidate[]=[];
  for(const match of address.matchAll(/\d{1,5}(?!\d)/g)){
   const end=match.index!+match[0].length,tail=address.slice(end);
   if(!/^(?:\s+\d|\s*[/,;]|\s*$|\s+(?:apto?|apt|apartamento|piso|entre|esq)\b)/i.test(tail))continue;
   const prefix=name(address.slice(0,end));
   if(prefix.key===input.key)continue;
   for(const entry of numericNames.get(prefix.key)??[]){
    if(prefix.kind&&entry.parsed.kind&&prefix.kind!==entry.parsed.kind)continue;
    numericConflicts.push({id:entry.street.id,name:entry.street.name,score:.99,reason:'numeric_street_or_door'});
   }
  }
  if(numericConflicts.length)return {...base,status:'review',door:null,baselineQuery:parts.query,street:null,candidates:[...new Map(numericConflicts.map(c=>[c.id,c])).values()].slice(0,5),suggestedQueries:[],warnings:['El número podría pertenecer al nombre de la calle; no se eligió una puerta automáticamente.']};
  const candidates:StreetCandidate[]=entries.flatMap(({street,parsed})=>{const result=score(input,parsed);return result?[{id:street.id,name:street.name,...result}]:[];}).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
  const top=candidates[0],second=candidates[1];let status:CatalogAddressResult['status']='unmatched';
  if(top){const margin=input.tokens.length===1&&top.reason!=='exact_name'?.12:.06;status=second&&top.score-second.score<margin?'ambiguous':top.score>=.92?'matched':'review';}
  const selected=status==='matched'?top:null;
  const canonical=selected?delysoftAddressParts(selected.name+' '+parts.number)?.query:null;
  const priority=top?.reason==='one_typo_with_anchor'||top?.reason==='word_spacing'?[canonical,parts.query]:[parts.query,canonical];
  // These are proposed search texts, never verified doors, points or shipping quotes.
  const suggestedQueries=status==='matched'?[...new Set(priority.filter((q):q is string=>Boolean(q)))].slice(0,2):[parts.query];
  return {...base,status,door:parts.number,baselineQuery:parts.query,street:selected??null,candidates:candidates.slice(0,5),suggestedQueries};
 }
 function sameCatalogDoor(query:string,label:string){
  const a=normalize(query),b=normalize(label);return a.status==='matched'&&b.status==='matched'&&a.door===b.door&&a.street?.id===b.street?.id;
 }
 return {normalize,sameCatalogDoor,size:entries.length};
}
