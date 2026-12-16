import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
import * as address from '../utils/delysoft-address.ts';
const catalog=JSON.parse(await readFile('data/montevideo-streets.json','utf8'));
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const experiment={};new Function('require','exports',compile(await readFile('utils/street-catalog-experiment.ts','utf8')))(()=>address,experiment);
const ide={};new Function('require','exports',compile(await readFile('utils/ide-address.ts','utf8')))(()=>address,ide);
const support={};new Function('require','exports',compile(await readFile('utils/delysoft-address-support.ts','utf8')))(name=>name.endsWith('delysoft-address')?address:name.includes('street-catalog-experiment')?experiment:name.includes('montevideo-streets')?{default:catalog}:ide,support);
const zone={id:'zone',name:'Zone',fee:95};
function provider(label,detail=label,overrides={}){const calls=[];return {calls,call:async(name,args)=>{calls.push({name,args});return name==='buscar_direccion_envios'?{sesion_id:'session',busqueda_id:'search',sugerencias:[{placeId:'place',label}]}:{direccion:{label:detail,latitude:-34.91,longitude:-56.16,approximate:false,quoteable:true,zone,...overrides}};}};}
const noIde=async()=>[];

test('provider decoration is isolated without interpreting apartment, plus-code digits or building names as doors',async()=>{
 for(const [query,label,detail]of [
  ['18 de Julio 2321 /1309','Av. 18 de Julio 2321','Edificio Leyendas, Av. 18 de Julio 2321, 11200 Montevideo, Departamento de Montevideo, Uruguay'],
  ['Sarmiento 2656 apto 801','Av. Sarmiento 2656','3RPW+75Q, Av. Sarmiento 2656, 11300 Montevideo, Departamento de Montevideo, Uruguay'],
  ['Martin C Martinez 1516 apto 104','Dr. Martín C. Martínez 1516','3RXH+QV3, Dr. Martín C. Martínez 1516, 11200 Montevideo, Departamento de Montevideo, Uruguay']
 ]){const p=provider(label,detail);const r=await support.resolveSupportedAddress(query,p.call,{ideLookup:noIde});assert.equal(r.point?.zone.fee,95,query);assert.equal(p.calls.length,2);assert.equal(r.trace.ideQueries.length,0);}
 assert.equal(address.sameDelysoftDoor('18 de Julio 2321','Edificio Leyendas, Av. 18 de Julio 2322, Montevideo'),false);
 assert.equal(support.sameSupportedDoor('Lepanto 1382','Lepanto 1382 1383 /106'),false);
 assert.equal(support.sameSupportedDoor('Pedro Ricaldoni 11400','Pedro Ricaldoni, 11400 Montevideo, Uruguay'),false);
 assert.equal(support.sameSupportedDoor('Avenida Brasil 1234','Rambla Brasil 1234'),false);
 assert.equal(support.sameSupportedDoor('Rambla Republica de Mexico 6451','Hotel Casino Carrasco, Rambla Republica de Mexico 6451, 11500 Montevideo, Departamento de Montevideo, Uruguay'),true);
 assert.equal(address.sameDelysoftDoor('Sarmiento 2656','Edificio 2656, Otra Calle 2656, Montevideo'),false);
 assert.equal(address.sameDelysoftDoor('Sarmiento 2656','3RPW+75Q, Av. Sarmiento 2656, Otra Calle 3, Montevideo'),false);
});

test('readable catalogue titles and initials retain street identity',()=>{
 assert.equal(support.readableCatalogStreet('AV MCAL FRANCISCO SOLANO LOPEZ'),'Avenida Mariscal FRANCISCO SOLANO LOPEZ');
 for(const [a,b]of [['Tamburini 1296','Monseñor Domingo Tamburini 1296'],['Francisco Ross 2731','Agrimensor Francisco Ros 2731']])assert.equal(support.sameSupportedDoor(a,b),true);
 assert.equal(support.sameSupportedDoor('Rambla Republica de Mexico 6451','Rambla Republica de Mexico 6452'),false);
});

test('a unique tentative spelling needs exact IDE corroboration and a nearby precise fresh Misushi quote',async()=>{
 const exact={query:'Gabriel A Pereira 3346, Montevideo',street:'GABRIEL A PEREIRA',door:'3346',latitude:-34.91,longitude:-56.16,id:'ide-specific-id'};
 const p=provider('Gabriel A Pereira 3346');const r=await support.resolveSupportedAddress('Gabriel Pereyra 3346 /2',p.call,{ideLookup:async()=>[exact]});assert.equal(r.point?.zone.fee,95);assert.equal(r.trace.ideExact,true);
 const wrong=provider('Gabriel A Pereira 3346');assert.equal((await support.resolveSupportedAddress('Gabriel Pereyra 3346',wrong.call,{ideLookup:async()=>[{...exact,query:'Gabriel A Pereira 3347',door:'3347'}]})).point,null);assert.equal(wrong.calls.length,0);
 const far=provider('Gabriel A Pereira 3346');const conflict=await support.resolveSupportedAddress('Gabriel Pereyra 3346',far.call,{ideLookup:async()=>[{...exact,latitude:-34.8}]});assert.equal(conflict.point,null);assert.equal(conflict.trace.reason,'providers_disagree');
});

test('IDE coordinates never substitute a missing quote, failed coverage, another door or a removed BIS',async()=>{
 for(const overrides of [{zone:null},{approximate:true},{quoteable:false},{latitude:NaN},{zone:{...zone,fee:-1}}]){const p=provider('Gabriel Pereira 3121','Gabriel Pereira 3121',overrides);assert.equal((await support.resolveSupportedAddress('Gabriel Pereira 3121',p.call,{ideLookup:noIde})).point,null);}
 const bis=provider('Gabriel Pereira 3121');const r=await support.resolveSupportedAddress('Gabriel Pereira 3121 bis /2',bis.call,{ideLookup:async()=>[{query:'Gabriel Pereira 3121',door:'3121',latitude:-34.91,longitude:-56.16}]});assert.equal(r.point,null);assert.equal(bis.calls.filter(x=>x.name==='cotizar_direccion_envios').length,0);
 const wrong=provider('Gabriel Pereira 3121','Gabriel Pereira 3122');assert.equal((await support.resolveSupportedAddress('Gabriel Pereira 3121',wrong.call,{ideLookup:noIde})).point,null);
});

test('bounded attempts deduplicate equivalent queries; a second resolution obtains a fresh fee',async()=>{
 const fail=provider('Gabriel Pereira 3122');const r=await support.resolveSupportedAddress('Gabriel Pereira 3121',fail.call,{ideLookup:noIde});assert.ok(r.trace.queries.length<=3);assert.equal(new Set(r.trace.queries.map(x=>x.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase())).size,r.trace.queries.length);
 let fee=95;const p=provider('Gabriel Pereira 3121');const call=async(name,args)=>{const value=await p.call(name,args);if(value.direccion)value.direccion.zone={...zone,fee};return value;};assert.equal((await support.resolveSupportedAddress('Gabriel Pereira 3121',call,{ideLookup:noIde})).point.zone.fee,95);fee=120;assert.equal((await support.resolveSupportedAddress('Gabriel Pereira 3121',call,{ideLookup:noIde})).point.zone.fee,120);
});

test('ambiguous streets and missing doors do not silently select the first provider suggestion',async()=>{
 const p=provider('Pedro Ricaldoni 1838');for(const query of ['Ricaldoni 1838','Sin numero','OFICIAL 1 1000'])assert.equal((await support.resolveSupportedAddress(query,p.call,{ideLookup:noIde})).point,null);assert.equal(p.calls.length,0);
});

const ideRow={id:'official',idCalle:99,departamento:'Montevideo',localidad:'Montevideo',nomVia:'GABRIEL A PEREIRA',portalNumber:3346,letra:null,address:'GABRIEL A PEREIRA 3346',lat:-34.91,lng:-56.16,state:1,type:'CALLEyPORTAL'};
test('IDE accepts exact typed portals, distinguishes its own IDs, and caches only the geocoding data',async()=>{
 const calls=[];const lookup=ide.createIdeAddressLookup(async(url,options)=>{calls.push({url:String(url),options});return Response.json([ideRow]);});const result=await lookup('Gabriel Pereira 3346 /102');assert.equal(result[0].door,'3346');assert.equal(result[0].id,'official');assert.equal(result[0].zone,undefined);await lookup('Gabriel Pereira 3346 /999');assert.equal(calls.length,1);assert.equal(calls[0].options.method,undefined);assert.equal(new URL(calls[0].url).hostname,'direcciones.ide.uy');
});
test('IDE approximate, nearby, missing-BIS, foreign department and centroid results are rejected',async()=>{
 for(const row of [{...ideRow,address:'GABRIEL A PEREIRA 3347'},{...ideRow,state:2,stateMsg:'Aproximado'},{...ideRow,portalNumber:3347},{...ideRow,departamento:'Canelones'},{...ideRow,type:'CALLE'},{...ideRow,lat:0}]){const lookup=ide.createIdeAddressLookup(async()=>Response.json([row]));assert.deepEqual(await lookup('Gabriel Pereira 3346'),[]);}
 const lookup=ide.createIdeAddressLookup(async()=>Response.json([ideRow]));assert.deepEqual(await lookup('Gabriel Pereira 3346 bis'),[]);
});


test('a spelling variant with omitted given name requires exact IDE street identity and point agreement before using the original spelling',async()=>{
 const p=provider('C. Cnel. Brandzen 1956');const exact={query:'Coronel Federico Brandsen 1956, Montevideo',street:'CORONEL FEDERICO BRANDSEN',door:'1956',latitude:-34.91,longitude:-56.16,id:'ide'};
 const r=await support.resolveSupportedAddress('Brandzen 1956 apto 205',p.call,{ideLookup:async()=>[exact]});assert.equal(r.point?.zone.fee,95);assert.equal(r.trace.ideExact,true);assert.ok(r.trace.queries.length<=3);
 const far=provider('C. Cnel. Brandzen 1956');assert.equal((await support.resolveSupportedAddress('Brandzen 1956',far.call,{ideLookup:async()=>[{...exact,latitude:-34.8}]})).point,null);
});

test('a venue preceding a precise full address is not mistaken for another street',async()=>{
 const p=provider('Doctor Juan A. Rodriguez 1486','Juan Antoño, Dr. Juan A. Rodriguez 1486, 11200 Montevideo, Departamento de Montevideo, Uruguay');
 const result=await support.resolveSupportedAddress('Juan Antonio Rodríguez 1486, apto. 1202, entre C. Coronel Brandzen y Guayabos',p.call,{ideLookup:noIde});
 assert.equal(result.point?.zone.fee,95);assert.equal(p.calls.filter(x=>x.name==='buscar_direccion_envios').length,1);
 assert.ok(p.calls[0].args.direccion.includes('entre C. Coronel Brandzen y Guayabos'));assert.ok(!p.calls[0].args.direccion.includes('1202'));
 assert.equal(support.sameSupportedDoor('Juan Antonio Rodriguez 1486','Juan Antoño, Dr. Juan A. Rodriguez 1487, Montevideo'),false);
 assert.equal(support.sameSupportedDoor('Juan Antonio Rodriguez 1486','Otra Calle 99, Dr. Juan A. Rodriguez 1486, Montevideo'),false);
});
test('cross streets and an explicit municipality guide lookup without changing the door',async()=>{
 const query='Gabriel Pereira 3121 /102, esq. Libertad, Municipio CH';const p=provider('Gabriel Pereira 3121, Municipio CH, Montevideo');
 const result=await support.resolveSupportedAddress(query,p.call,{ideLookup:noIde});assert.equal(result.point?.zone.fee,95);
 assert.match(p.calls[0].args.direccion,/3121, esquina Libertad, Municipio CH, Montevideo$/);assert.ok(!p.calls[0].args.direccion.includes('102'));
 assert.equal(support.sameSupportedDoor(query,'Gabriel Pereira 3121, Municipio A, Montevideo'),false);
 assert.equal(support.sameSupportedDoor(query,'Gabriel Pereira 3122, Municipio CH, Montevideo'),false);
});

test('a shortened compound street name with one typo resolves only after an exact official portal and precise quote agree',async()=>{
 const raw='Ana Monterrozo 2031, apto. 502, esq. Salterain',exact={query:'Ana Monterroso de Lavalleja 2031, Montevideo',street:'ANA MONTERROSO DE LAVALLEJA',door:'2031',latitude:-34.9011694,longitude:-56.1709888,id:'official'};
 const p=provider('Ana Monterroso de Lavalleja 2031',undefined,{latitude:exact.latitude,longitude:exact.longitude});
 const result=await support.resolveSupportedAddress(raw,p.call,{ideLookup:async()=>[exact]});assert.equal(result.point?.zone.fee,95);assert.equal(result.trace.ideExact,true);assert.ok(p.calls[0].args.direccion.includes('2031'));assert.ok(!p.calls[0].args.direccion.includes('502'));
 for(const ideRows of [[],[{...exact,door:'2032',query:'Ana Monterroso de Lavalleja 2032, Montevideo'}],[{...exact,latitude:-34.8}]]){const q=provider('Ana Monterroso de Lavalleja 2031',undefined,{latitude:exact.latitude,longitude:exact.longitude});assert.equal((await support.resolveSupportedAddress(raw,q.call,{ideLookup:async()=>ideRows})).point,null);}
 const wrong=provider('Ana Monterroso de Lavalleja 2031','Ana Monterroso de Lavalleja 2032');assert.equal((await support.resolveSupportedAddress(raw,wrong.call,{ideLookup:async()=>[exact]})).point,null);
});
