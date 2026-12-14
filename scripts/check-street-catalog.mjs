import {readFile,writeFile,mkdir} from 'node:fs/promises';
import ts from 'typescript';
globalThis.fetch=()=>{throw new Error('El control del catálogo es offline.');};
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const address={};new Function('exports',compile(await readFile('utils/delysoft-address.ts','utf8')))(address);
const experiment={};new Function('require','exports',compile(await readFile('utils/street-catalog-experiment.ts','utf8')))(()=>address,experiment);
const catalog=JSON.parse(await readFile('data/montevideo-streets.json','utf8'));
const matcher=experiment.createStreetCatalogNormalizer(catalog.streets),start=performance.now(),counts={},wrong=[];
for(const street of catalog.streets){
 const result=matcher.normalize(street.name+' 1000 /102');
 counts[result.status]=(counts[result.status]??0)+1;
 if(result.status==='matched'&&result.street.id!==street.id)wrong.push({expected:street,actual:result});
}
const report={streets:catalog.streets.length,counts,wrong,elapsedMs:Math.round(performance.now()-start),limits:'Synthetic consistency check only; not independent accuracy or door validation.'};
await mkdir('.codex',{recursive:true});await writeFile('.codex/catalog-self-check.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({streets:report.streets,counts,wrongAccepted:wrong.length,elapsedMs:report.elapsedMs}));
if(wrong.length)process.exitCode=1;
