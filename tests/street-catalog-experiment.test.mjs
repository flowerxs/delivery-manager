import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import ts from 'typescript';import * as address from '../utils/delysoft-address.ts';
const mod={};new Function('require','exports',ts.transpileModule(await readFile('utils/street-catalog-experiment.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(()=>address,mod);
const data=JSON.parse(await readFile('data/montevideo-streets.json','utf8'));const matcher=mod.createStreetCatalogNormalizer(data.streets);
test('official catalogue is scoped to Montevideo, includes provenance and makes no door or coverage claim',()=>{
 assert.equal(matcher.size,5618);assert.match(data.sha256,/^[a-f0-9]{64}$/);assert.ok(data.streets.every(s=>s.department===1));const result=matcher.normalize('Carlos María Maggiolo 1000 /102');assert.equal(result.status,'matched');assert.equal(result.street.id,'4125');assert.equal(result.door,'1000');assert.equal(result.doorVerified,false);assert.equal(result.coverageVerified,false);assert.equal(result.suggestedQueries[0],'Ingeniero Carlos Ma. Maggiolo 1000, Montevideo');
 const foreign=mod.createStreetCatalogNormalizer([{id:'foreign',name:'Foreign Street',department:3,locality:'1'}]);assert.equal(foreign.normalize('Foreign Street 1000').status,'unmatched');
});
test('abbreviations, missing initials and joined words retain official street identity without changing apartment, door or BIS',()=>{
 for(const [raw,id]of [['Francisco Vidal 1000 apt102','7251'],['Montecaseros 1000 /102','4536'],['Profesor Carlos Bacigalupi 1000, apto. 4, esq.','729'],['Gabriel Pereira 1000','5367']]){const r=matcher.normalize(raw);assert.equal(r.status,'matched',raw);assert.equal(r.street.id,id,raw);assert.equal(r.door,'1000');}
 assert.equal(matcher.sameCatalogDoor('Carlos María Maggiolo 1000 bis /2','Ing. Carlos Ma. Maggiolo 1000'),false);
 assert.equal(matcher.sameCatalogDoor('Carlos María Maggiolo 1000','Ing. Carlos Ma. Maggiolo 1001'),false);
 assert.equal(matcher.sameCatalogDoor('Carlos María Maggiolo 1000','Ingeniero Carlos María Morales 1000'),false);
});
test('nearby surnames and abbreviated initials stay ambiguous; isolated catalogue initials are not full street names',()=>{
 assert.equal(matcher.normalize('Ricaldoni 1000').status,'ambiguous');assert.equal(matcher.normalize('Gestido 1000').status,'ambiguous');
 const ambiguous=mod.createStreetCatalogNormalizer([{id:'one',name:'JUAN BENITO BLANCO',department:1,locality:'20'},{id:'two',name:'JOSE BENITO BLANCO',department:1,locality:'20'}]);assert.equal(ambiguous.normalize('J. Benito Blanco 1000').status,'ambiguous');
 for(const raw of ['Canelones 1000','Avenida Brasil 1000']){const r=matcher.normalize(raw);assert.equal(r.status,'matched',raw);assert.equal(r.candidates.some(c=>/CIRC INT/.test(c.name)),false);}
});
test('bounded typo corrections need an exact anchor; compound uncertainty is presented for review',()=>{
 const typo=matcher.normalize('Greogrio Suarez 1000');assert.equal(typo.status,'matched');assert.match(typo.street.name,/GREGORIO SUAREZ/);assert.equal(typo.street.reason,'one_typo_with_anchor');
 const compound=matcher.normalize('Gabriel Pereyra 1000');assert.notEqual(compound.status,'matched');assert.ok(compound.candidates.some(c=>c.id==='5367'));
 const surname=matcher.normalize('Lepamto 1000');assert.equal(surname.status,'review');assert.ok(surname.candidates.some(c=>c.id==='3909'));
});
test('numeric street names, different street types, missing doors and landmarks cannot silently become other addresses',()=>{
 assert.equal(matcher.sameCatalogDoor('18 de Julio 1000','19 de Julio 1000'),false);
 const types=mod.createStreetCatalogNormalizer([{id:'av',name:'AV TEST LONGNAME',department:1,locality:'20'},{id:'rbla',name:'RBLA TEST LONGNAME',department:1,locality:'20'}]);assert.equal(types.normalize('Av Test Longname 1000').street.id,'av');assert.equal(types.sameCatalogDoor('Av Test Longname 1000','Rambla Test Longname 1000'),false);
 for(const raw of ['Hotel Montevideo, recepción','Test Street s/n','Montevideo Figueira /2266'])assert.equal(matcher.normalize(raw).status,'invalid',raw);
});

test('numbered official street names cannot be silently converted to another street with the number as a door',()=>{
 for(const raw of ['OFICIAL 1 1000 /102','OFICIAL 2 /102','CIRC INT PSJE 502 1000','SBRE DE PASO 6535 1000']){const r=matcher.normalize(raw);assert.notEqual(r.status,'matched',raw);assert.equal(r.door,null);assert.equal(r.suggestedQueries.length,0);assert.ok(r.warnings.length);}
 const letter=mod.createStreetCatalogNormalizer([{id:'letter',name:'CIRC INT SDA P',department:1,locality:'20'}]);assert.equal(letter.normalize('Circ Int Psje 1000').status,'unmatched');
});

test('a typo in a shortened compound family name is a tentative candidate, never an automatically verified street',()=>{
 for(const query of ['Ana Monterrozo 2031 /502, esq. Salterain','Ana Monterroso 2031']){const r=matcher.normalize(query);assert.notEqual(r.status,'matched');assert.equal(r.street,null);assert.equal(r.door,'2031');assert.ok(r.candidates.some(c=>c.id==='4551'&&c.reason==='shortened_family_name'));}
 assert.equal(matcher.sameCatalogDoor('Ana Monterrozo 2031','Ana Monterroso de Lavalleja 2031'),false);
 const ambiguous=mod.createStreetCatalogNormalizer([{id:'one',name:'ANA MONTERROSO DE LAVALLEJA',department:1,locality:'20'},{id:'two',name:'ANA MONTERROSO DE RIVERA',department:1,locality:'20'}]);assert.equal(ambiguous.normalize('Ana Monterrozo 2031').status,'ambiguous');
});
