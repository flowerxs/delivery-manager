import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import ts from 'typescript';
const code=ts.transpileModule(await readFile('app/components/DelysoftCashboxNotice.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
// Use the real JSX runtime; only the external source snapshot is controlled.
const runtime=await import('react/jsx-runtime');function markup(box){const mod={};new Function('require','exports',code)(name=>name==='react'?{...React,useSyncExternalStore:()=>box}:name==='react/jsx-runtime'?runtime:name.includes('supabase/client')?{createClient:()=>{throw Error('Rendering may not close a turn');}}:{},mod);return renderToStaticMarkup(React.createElement(mod.default));}
test('pending cashbox notice renders an explicit unchecked confirmation and a native service-safe dialog',()=>{
 const html=markup({available:true,state:'cerrada',eventStatus:'pending',eventKind:'day',eventId:'fixture',summary:{kitchen:2,pending:3,routes:1,token:'a'.repeat(32)}});
 assert.match(html,/Revisar cierre/);assert.match(html,/<dialog/);assert.match(html,/2 en cocina/);assert.match(html,/3 sin entregar/);assert.match(html,/type="checkbox"/);assert.doesNotMatch(html,/type="checkbox"[^>]*checked/);assert.match(html,/disabled=""[^>]*>Confirmar cierre/);
});
test('a normal opening never offers an automatic destructive confirmation',()=>{const html=markup({available:true,state:'abierta',turn:'mediodia'});assert.match(html,/Caja mediodía abierta/);assert.doesNotMatch(html,/Revisar cierre/);});
