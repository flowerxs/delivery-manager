import test from "node:test";
import assert from "node:assert/strict";
import { markKitchenOrderReady } from "../utils/kitchen-order.ts";

function database(row, beforeCommit = () => {}) {
  const predicates=[];
  const query={
    update(value){this.value=value;return this;},
    eq(key,value){predicates.push(r=>r[key]===value);return this;},
    in(key,values){predicates.push(r=>values.includes(r[key]));return this;},
    is(key,value){predicates.push(r=>r[key]===value);return this;},
    select(){return this;},
    async maybeSingle(){beforeCommit();if(!predicates.every(p=>p(row)))return {data:null,error:null};Object.assign(row,this.value);return {data:{id:row.id},error:null};},
  };
  return {from(table){assert.equal(table,"orders");return query;}};
}
for(const status of ["pending","preparing"]){
  test(`a ${status} delivery dropped on the map becomes ready`,async()=>{
    const row={id:"a",status,fulfillment_type:"delivery",deleted_at:null};
    await markKitchenOrderReady(database(row),"a");assert.equal(row.status,"ready");
  });
}
for(const patch of [{status:"assigned"},{status:"on_route"},{status:"delivered"},{status:"ready"},{fulfillment_type:"pickup"},{deleted_at:"2026-12-05"},{id:"another"}]){
  test(`drop does not overwrite changed order ${JSON.stringify(patch)}`,async()=>{
    const row={id:"a",status:"preparing",fulfillment_type:"delivery",deleted_at:null};
    await assert.rejects(markKitchenOrderReady(database(row,()=>Object.assign(row,patch)),"a"),/cambió/);
    assert.deepEqual(row,{id:"a",status:"preparing",fulfillment_type:"delivery",deleted_at:null,...patch});
  });
}
