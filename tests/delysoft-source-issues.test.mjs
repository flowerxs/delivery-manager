import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import ts from "typescript";
import {isDelysoftPickup} from "../utils/delysoft-demo.ts";
const exports={};new Function("require","exports",ts.transpileModule(await readFile("utils/delysoft-source-issues.ts","utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(()=>({isDelysoftPickup}),exports);
const {missingDeliveryAddresses}=exports;
const menteo={id:"test-web-order",number:50,address:"Sin dirección",customer:"Example",phone:"090000000",cancelled:false,returned:false,creditNote:false};
test("the missing-address Menteo case is flagged for confirmation instead of silently disappearing",()=>{
  assert.deepEqual(missingDeliveryAddresses([menteo]).map(o=>o.number),[50]);
});
test("a valid Menteo delivery and explicit tables, pickups or PYA markers are not ambiguous missing data",()=>{
  for(const address of ["Calle Javier de Viana 965 /201/7","MESA 3","RETIRA EN EL LOCAL","[Entrega] – CADETERÍA PYA –"]){assert.equal(missingDeliveryAddresses([{...menteo,address}]).length,0);}
});
test("no contact or a cancellation never becomes a proposed delivery based on a missing address",()=>{
  for(const patch of [{phone:null},{customer:null},{cancelled:true},{returned:true},{creditNote:true}])assert.equal(missingDeliveryAddresses([{...menteo,...patch}]).length,0);
});
