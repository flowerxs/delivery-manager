import {readFile,writeFile,mkdir} from 'node:fs/promises';import {createHash} from 'node:crypto';import ts from 'typescript';
// Deliberately offline: no DB client, credentials, imports, geocoding or mutations.
globalThis.fetch=()=>{throw new Error('Esta evaluación es offline; no se permiten consultas de red.');};
const historyPath=process.argv[2];if(!historyPath)throw new Error('Indicá la muestra histórica local sin contactos.');
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const address={};new Function('exports',compile(await readFile('utils/delysoft-address.ts','utf8')))(address);
const experiment={};new Function('require','exports',compile(await readFile('utils/street-catalog-experiment.ts','utf8')))(()=>address,experiment);
const memory={};new Function('require','exports',compile(await readFile('utils/delysoft-address-memory.ts','utf8')))(name=>name==='node:crypto'?{createHash}:address,memory);
const catalog=JSON.parse(await readFile('data/montevideo-streets.json','utf8')),history=JSON.parse(await readFile(historyPath,'utf8'));
const matcher=experiment.createStreetCatalogNormalizer(catalog.streets);const start=performance.now();
const orders=history.orders.map(order=>({...order,result:matcher.normalize(order.address)}));
const unique=[...new Map(orders.map(o=>[o.address,o])).values()];
function summarize(rows){return rows.reduce((out,o)=>(out[o.result.status]=(out[o.result.status]??0)+1,out),{});}
const reasons=orders.reduce((out,o)=>{const key=o.result.street?.reason??o.result.candidates[0]?.reason??o.result.status;out[key]=(out[key]??0)+1;return out;},{});
const references=[];
for(const order of history.orders){const key=memory.addressMemoryKey(order.address),entry=history.memory.find(m=>!m.conflicted&&m.memory_key===key);if(entry)references.push({address:order.address,canonical:entry.canonical_query,source:'staff_confirmed_memory'});}
for(const trace of history.traces)if(trace.canonical)references.push({address:trace.address,canonical:trace.canonical,source:'precise_covered_provider_trace'});
const referenceChecks=[...new Map(references.map(r=>[r.address+'\n'+r.canonical,r])).values()].map(r=>{const actual=matcher.normalize(r.address),expected=matcher.normalize(r.canonical);let outcome='abstained';if(expected.status!=='matched')outcome='reference_not_identified';else if(actual.status==='matched')outcome=actual.street.id===expected.street.id?'agrees':'disagrees';return {...r,outcome,actual,expected};});
const report={generatedAt:new Date().toISOString(),mode:'offline experiment, NOT integrated into production',catalog:{source:catalog.source,sha256:catalog.sha256,streets:matcher.size},corpus:{closures:history.closures.length,orders:orders.length,distinctAddressStrings:unique.length,from:history.closures.at(-1)?.date,to:history.closures[0]?.date},counts:summarize(orders),distinctCounts:summarize(unique),reasons,previouslyUnlocated:{total:orders.filter(o=>!o.wasLocated).length,counts:summarize(orders.filter(o=>!o.wasLocated))},references:{total:referenceChecks.length,counts:referenceChecks.reduce((out,r)=>(out[r.outcome]=(out[r.outcome]??0)+1,out),{})},elapsedMs:Math.round(performance.now()-start),limits:['Street-name identification only: doors, coordinates and delivery coverage are NOT verified.','Previous located coordinates are NOT treated as ground-truth street names.','Small manually/provider-confirmed reference sample; no general geocoding accuracy claim.','No live provider or Supabase calls.'],referenceChecks,orders};
await mkdir('.codex',{recursive:true});await writeFile('.codex/catalog-normalization-report.json',JSON.stringify(report,null,2));
const statuses={matched:'Calle identificada',review:'Requiere comprobación',ambiguous:'Ambigua',unmatched:'Sin coincidencia',invalid:'Sin calle/puerta interpretable'};
const escape=s=>String(s??'').replace(/\|/g,'/').replace(/[\r\n]/g,' ');
let md='# Prueba local del catálogo de calles\n\nFuera de producción. Evaluación offline de nombres, sin buscar puntos ni cambiar pedidos.\n\n';
md+='Catálogo oficial: '+matcher.size+' nombres de Montevideo. Muestra: '+orders.length+' pedidos de '+history.closures.length+' cierres; '+unique.length+' textos de dirección distintos.\n\n';
md+='| Clasificación | Pedidos | Direcciones distintas |\n|---|---:|---:|\n';for(const key of ['matched','review','ambiguous','unmatched','invalid'])md+='| '+statuses[key]+' | '+(report.counts[key]??0)+' | '+(report.distinctCounts[key]??0)+' |\n';
md+='\n**Estos resultados no significan direcciones geocodificadas.** El catálogo contiene nombres y códigos, no confirma puertas, BIS, puntos ni zonas de envío.\n\nReferencias disponibles: '+referenceChecks.length+'. Resultado: '+JSON.stringify(report.references.counts)+'. La muestra de referencia es insuficiente para afirmar precisión general.\n\n';
md+='## Pedidos con calle pendiente de confirmar\n\n| Pedido | Ingreso | Consulta actual | Clasificación | Candidatos del catálogo |\n|---|---|---|---|---|\n';
for(const o of orders.filter(o=>o.result.status!=='matched'))md+='| #'+escape(o.number)+' | '+escape(o.created_at)+' | '+escape(o.result.baselineQuery??'Sin puerta interpretable')+' | '+statuses[o.result.status]+' | '+escape(o.result.candidates.slice(0,3).map(c=>c.name+' ['+c.id+']').join(' / '))+' |\n';
md+='\n## Casos reconocidos con variación de escritura\n\n| Pedido | Consulta actual | Calle oficial | Motivo | Consultas propuestas |\n|---|---|---|---|---|\n';
for(const o of orders.filter(o=>o.result.status==='matched'&&o.result.street.reason!=='exact_name'))md+='| #'+escape(o.number)+' | '+escape(o.result.baselineQuery)+' | '+escape(o.result.street.name)+' | '+o.result.street.reason+' | '+escape(o.result.suggestedQueries.join(' / '))+' |\n';
await writeFile('.codex/catalog-normalization-report.md',md);
console.log(JSON.stringify({corpus:report.corpus,catalog:report.catalog,counts:report.counts,distinctCounts:report.distinctCounts,reasons:report.reasons,previouslyUnlocated:report.previouslyUnlocated,references:report.references,elapsedMs:report.elapsedMs,examples:orders.filter(o=>o.result.status!=='matched').slice(0,12).map(o=>({number:o.number,query:o.result.baselineQuery,status:o.result.status,candidates:o.result.candidates.slice(0,2)}))}));
