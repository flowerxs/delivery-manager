import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import ts from 'typescript';
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const helpers={};new Function('exports',compile(await readFile('utils/app-version.ts','utf8')))(helpers);
const {VersionCandidate,mayApplyVersionUpdate,observeOperationalRequests,isOperationalMutation}=helpers;
const old='old-build-123',next='new-build-456';
test('new deployments require two consistent fresh readings; failures, invalid responses, rollbacks and stale candidates cannot force reloads',()=>{
 const v=new VersionCandidate(old);v.observe(next,0);assert.equal(v.ready(30000),null);v.observe(next,30000);assert.equal(v.ready(30000),next);assert.equal(v.ready(91000),null);v.clear();assert.equal(v.ready(31000),null);v.observe(next,32000);v.observe('other-build-789',63000);assert.equal(v.ready(63000),null);v.observe(old,64000);assert.equal(v.ready(64000),null);v.observe('<invalid>',65000);assert.equal(v.ready(65000),null);
});
test('reloads wait for idle visible online screens, finished requests and no drafts, modal or pointer operations',()=>{
 const safe={visible:true,online:true,pendingRequests:0,lastRequestFinished:0,lastInteraction:0,pointerDown:false,blocked:false,dirty:false};assert.equal(mayApplyVersionUpdate(safe,30000),true);
 for(const [key,value]of Object.entries({visible:false,online:false,pendingRequests:1,lastRequestFinished:29000,lastInteraction:29000,pointerDown:true,blocked:true,dirty:true}))assert.equal(mayApplyVersionUpdate({...safe,[key]:value},30000),false,key);
});
test('request observation preserves arguments and response/error identity and cannot hide pending writes',async()=>{
 const origin='https://app.example',supabase='https://example.supabase.co';
 assert.equal(isOperationalMutation('/api/app-version',undefined,origin,supabase),false);assert.equal(isOperationalMutation('/api/rutas/optimizar',{method:'POST'},origin,supabase),true);assert.equal(isOperationalMutation(new Request(supabase+'/rest/v1/orders',{method:'PATCH'}),undefined,origin,supabase),true);assert.equal(isOperationalMutation('https://tiles.example/map',{method:'POST'},origin,supabase),false);
 let resolve;const args=[],response=new Response('saved'),promise=new Promise(r=>resolve=r);let clock=0;
 const host={location:{origin},fetch(...input){args.push(input);return promise;}};const original=host.fetch,watch=observeOperationalRequests(host,supabase,()=>clock);const init={method:'POST',body:'not inspected'};const pending=host.fetch('/api/assign',init);assert.equal(watch.state().pendingRequests,1);assert.equal(args[0][1],init);clock=200;resolve(response);assert.equal(await pending,response);assert.deepEqual(watch.state(),{pendingRequests:0,lastRequestFinished:200});watch.restore();assert.equal(host.fetch,original);
 const failure=new Error('network failure'),failing={location:{origin},fetch:async()=>{throw failure;}};const observed=observeOperationalRequests(failing,supabase);await assert.rejects(failing.fetch('/api/assign',init),e=>e===failure);assert.equal(observed.state().pendingRequests,0);observed.restore();
});
test('a version change waits for real write completion and a draft to clear, then reloads once and resumes service view',async()=>{
 const keys=['window','document','navigator','sessionStorage','HTMLInputElement','HTMLSelectElement','HTMLTextAreaElement','fetch','setInterval','clearInterval'];const originals=new Map(keys.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));const env={...process.env};const originalNow=Date.now;let clock=0,cleanup;
 try{
  Date.now=()=>clock;process.env.NODE_ENV='production';process.env.NEXT_PUBLIC_APP_VERSION=old;process.env.NEXT_PUBLIC_SUPABASE_URL='https://example.supabase.co';
  const intervals=[],listeners=new Map(),storage=new Map();let reloads=0,resolveWrite;
  class Input{value='';defaultValue='';type='text';form={};isConnected=true;}
  class Select extends Input{}class Textarea extends Input{}
  const doc={visibilityState:'visible',activeElement:null,querySelector:s=>s==='.service-mode.is-active'?{}:null,addEventListener:(n,f)=>listeners.set(n,f),removeEventListener:(n)=>listeners.delete(n)};
  const fetcher=async(input)=>String(input)==='/api/app-version'?Response.json({version:next}):new Promise(r=>{resolveWrite=r;});
  const win={location:{origin:'https://app.example',pathname:'/',reload:()=>reloads++},fetch:fetcher,addEventListener(){},removeEventListener(){}};
  for(const [k,v]of Object.entries({window:win,document:doc,navigator:{onLine:true},sessionStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},HTMLInputElement:Input,HTMLSelectElement:Select,HTMLTextAreaElement:Textarea,fetch:(...a)=>win.fetch(...a),setInterval:f=>(intervals.push(f),intervals.length),clearInterval(){}}))Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true});
  let effect;const component={};new Function('require','exports',compile(await readFile('app/components/AppVersionUpdate.tsx','utf8')))(name=>name==='react'?{useState:()=>[false,()=>{}],useEffect:f=>{effect=f;}}:name==='react/jsx-runtime'?{jsx:()=>null}:helpers,component);
  component.default();cleanup=effect();const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};await flush();clock=30000;await intervals[0]();await flush();
  const draft=new Input();listeners.get('focusin')({target:draft});draft.value='unsaved order';listeners.get('input')({target:draft});clock=46000;intervals[1]();assert.equal(reloads,0,'do not discard a draft');draft.value='';
  const write=win.fetch('/api/assign',{method:'POST'});intervals[1]();assert.equal(reloads,0,'do not reload during assignment');resolveWrite(new Response('ok'));await write;intervals[1]();assert.equal(reloads,0,'allow response processing to finish');clock=49000;intervals[1]();assert.equal(reloads,1);assert.equal(storage.get(helpers.SERVICE_RESUME_KEY),'/');assert.equal(storage.get(helpers.VERSION_RELOAD_KEY),next);intervals[1]();assert.equal(reloads,1);cleanup();cleanup=null;assert.equal(win.fetch,fetcher);
 }finally{cleanup?.();Date.now=originalNow;for(const k of keys){const old=originals.get(k);if(old)Object.defineProperty(globalThis,k,old);else delete globalThis[k];}for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});
