import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { createRequire } from "node:module";
import * as paymentModule from "../utils/order-payments.ts";
const require = createRequire(import.meta.url);
const sandboxModule = {};
const sandboxCode = ts.transpileModule(await readFile(new URL("../utils/local-sandbox-store.ts", import.meta.url), "utf8"), {
 compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
new Function("require", "exports", sandboxCode)(name => name === "./order-payments" ? paymentModule : require(name), sandboxModule);
const { applySandboxRequest } = sandboxModule;
import { localSandboxFetch } from "../utils/local-sandbox-fetch.ts";

function fixture() {
  return { tables: {
    orders: [1,2,3].map(n=>({id:`o${n}`,order_number:n,status:"ready",fulfillment_type:"delivery",deleted_at:null,delivery_latitude:-34.9,delivery_longitude:-56.16,delivery_fee:95,zone:"Zona"})),
    profiles:[{id:"c",role:"courier"}],courier_shifts:[{id:"s",courier_id:"c",is_available:true,pos_number:2,ended_at:null,delivery_fee_total:0}],
    delivery_routes:[],route_orders:[],courier_shift_orders:[],courier_locations:[],
  }};
}
const rpc=(state,name,args)=>applySandboxRequest(state,{path:`rpc/${name}`,query:"",method:"POST",body:args},"staff");

test("local assignment and cancellation update only the fixture and refund pending fees",async()=>{
  const state=fixture();const routeId=await (rpc(state,"assign_delivery_route",{p_courier_id:"c",p_order_ids:["o1","o2","o3"]})).json();
  assert.ok(state.tables.orders.every(o=>o.status==="assigned"));assert.equal(state.tables.courier_shifts[0].delivery_fee_total,285);
  rpc(state,"close_delivery_route",{p_route_id:routeId,p_action:"cancel",p_expected_order_ids:["o1","o2","o3"]});
  assert.ok(state.tables.orders.every(o=>o.status==="ready"));assert.equal(state.tables.courier_shifts[0].delivery_fee_total,0);
  assert.equal(state.tables.route_orders.length,0);
});
test("local completion requires confirmation and retains earned fees",async()=>{
  const state=fixture();const routeId=await rpc(state,"assign_delivery_route",{p_courier_id:"c",p_order_ids:["o1"]}).json();
  const args={p_route_id:routeId,p_action:"complete",p_expected_order_ids:["o1"]};
  assert.throws(()=>rpc(state,"close_delivery_route",args),/Confirmá/);
  rpc(state,"close_delivery_route",{...args,p_confirm_delivered:true});
  assert.equal(state.tables.orders[0].status,"delivered");assert.equal(state.tables.courier_shifts[0].delivery_fee_total,95);
});
test("late state changes and duplicate orders cannot be assigned locally",()=>{
  const state=fixture();state.tables.orders[0].status="preparing";
  assert.throws(()=>rpc(state,"assign_delivery_route",{p_courier_id:"c",p_order_ids:["o1"]}),/cambió/);
  assert.throws(()=>rpc(state,"assign_delivery_route",{p_courier_id:"c",p_order_ids:["o2","o2"]}),/Elegí/);
  assert.equal(state.tables.delivery_routes.length,0);
});
test("unsupported local mutations fail without forwarding to Supabase",()=>{
  const state=fixture();assert.throws(()=>rpc(state,"unknown_remote_function",{}),/No se modificó/);
  assert.throws(()=>applySandboxRequest(state,{path:"profiles",query:"",method:"PATCH",body:{role:"admin"}},"staff"),/solo lectura/);
  assert.throws(()=>applySandboxRequest(state,{path:"unknown_table",query:"",method:"POST",body:{}},"staff"),/no disponible/);
});
test("local queries apply filters and preserve nested trip orders",async()=>{
  const state=fixture();await rpc(state,"assign_delivery_route",{p_courier_id:"c",p_order_ids:["o1"]}).json();
  const list=await applySandboxRequest(state,{path:"orders",query:"?status=eq.ready&deleted_at=is.null",method:"GET",body:null},"staff").json();assert.equal(list.length,2);
  const routes=await applySandboxRequest(state,{path:"delivery_routes",query:"?status=in.(assigned,on_route)",method:"GET",body:null},"staff").json();assert.equal(routes[0].route_orders[0].orders.id,"o1");
});
test("transport sends REST writes exclusively to the local endpoint, while auth stays on its normal destination",async()=>{
  const previous=process.env.NEXT_PUBLIC_SUPABASE_URL;process.env.NEXT_PUBLIC_SUPABASE_URL="https://project.supabase.co";
  try {
    const calls=[];const fetch=localSandboxFetch(async(input,init)=>{calls.push({input,init});return Response.json([]);},"http://127.0.0.1:3000");
    await fetch("https://project.supabase.co/rest/v1/orders?id=eq.o1",{method:"PATCH",headers:{Authorization:"Bearer test-session"},body:JSON.stringify({status:"ready"})});
    assert.equal(calls[0].input,"http://127.0.0.1:3000/api/local-sandbox");const payload=JSON.parse(calls[0].init.body);assert.equal(payload.method,"PATCH");assert.equal(payload.path,"orders");assert.deepEqual(payload.body,{status:"ready"});
    await fetch("https://project.supabase.co/auth/v1/user",{headers:{Authorization:"Bearer test-session"}});assert.equal(calls[1].input,"https://project.supabase.co/auth/v1/user");
  } finally {if(previous===undefined)delete process.env.NEXT_PUBLIC_SUPABASE_URL;else process.env.NEXT_PUBLIC_SUPABASE_URL=previous;}
});
test("local endpoint is unavailable in production even if its environment flag is set",async()=>{
  const source=await readFile(new URL('../app/api/local-sandbox/route.ts',import.meta.url),'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};new Function("require","exports",code)(()=>({}),exports);
  const previous=process.env.NODE_ENV,flag=process.env.NEXT_PUBLIC_LOCAL_SANDBOX;
  try {process.env.NODE_ENV="production";process.env.NEXT_PUBLIC_LOCAL_SANDBOX="1";const result=await exports.POST(new Request("http://127.0.0.1:3000/api/local-sandbox",{method:"POST"}));assert.equal(result.status,404);}
  finally {if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;if(flag===undefined)delete process.env.NEXT_PUBLIC_LOCAL_SANDBOX;else process.env.NEXT_PUBLIC_LOCAL_SANDBOX=flag;}
});

test("payment choice is required locally and is stored with assignment", async()=>{
 const state=fixture();
 assert.throws(()=>rpc(state,"assign_delivery_route_with_pos",{p_courier_id:"c",p_order_ids:["o1","o2"],p_payment_methods:{o1:"pos"}}),/cada pedido/);
 assert.equal(state.tables.delivery_routes.length,0);
 const routeId=await rpc(state,"assign_delivery_route_with_payment",{p_courier_id:"c",p_order_ids:["o1","o2"],p_payment_methods:{o1:"pos",o2:"paid"}}).json();
 assert.deepEqual(state.tables.order_payment_methods.map(row=>[row.order_id,row.method,row.route_id]),[["o1","pos",routeId],["o2","paid",routeId]]);
 assert.equal(state.tables.courier_shifts[0].delivery_fee_total,190);
});

test("local verified-address memory changes only the fixture and preserves original apartment and earnings",async()=>{
 const state=fixture();state.tables.orders[0].delivery_address='Calle Errada 123 /805';
 const args={p_order_id:'o1',p_expected_address:'Calle Errada 123 /805',p_latitude:-34.91,p_longitude:-56.16,p_zone_id:'z',p_zone_name:'Zone',p_fee:95,p_memory_key:'a'.repeat(64),p_canonical_key:'b'.repeat(64),p_canonical_query:'Calle Correcta 123, Montevideo',p_door:'123'};
 await rpc(state,'locate_delysoft_order_with_memory',args).json();assert.equal(state.tables.orders[0].delivery_address,args.p_expected_address);assert.equal(state.tables.verified_delivery_addresses.length,1);assert.equal(state.tables.courier_shift_orders.length,0);
 assert.throws(()=>rpc(state,'locate_delysoft_order_with_memory',{...args,p_expected_address:'Changed'}),/cambió/);
});
