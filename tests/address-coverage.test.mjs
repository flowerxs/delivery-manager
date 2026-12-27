import test from "node:test";
import assert from "node:assert/strict";
import { locateDelysoftAddress } from "../utils/delysoft-address.ts";

const valid = { latitude: -34.91, longitude: -56.16, approximate: false, quoteable: true, zone: { id: "z", name: "Zona", fee: 95 } };
function provider(suggestions, points) {
  const quoted = [];
  return { quoted, call: async (name, args) => {
    if (name === "buscar_direccion_envios") return { sesion_id: "s", busqueda_id: "b", sugerencias: suggestions };
    quoted.push(args.lugar_id);
    return { direccion: points[args.lugar_id] };
  } };
}
test("skips the top match outside coverage and selects the next precise covered door", async () => {
  const p=provider([{placeId:"out",label:"Gabriel Pereira 3121"},{placeId:"in",label:"Gabriel Pereira 3121"}],{out:{...valid,quoteable:false,zone:null},in:valid});
  assert.equal((await locateDelysoftAddress("Gabriel Pereira 3121 /102",p.call))?.zone.fee,95);
  assert.deepEqual(p.quoted,["out","in"]);
});
test("exact street outranks a fuzzy match even when the provider listed it second", async () => {
  const p=provider([{placeId:"fuzzy",label:"Gabriel Pereyra 3121"},{placeId:"exact",label:"Gabriel Pereira 3121"}],{fuzzy:valid,exact:valid});
  assert.ok(await locateDelysoftAddress("Gabriel Pereira 3121 apt102",p.call));
  assert.deepEqual(p.quoted,["exact"]);
});
test("equally likely covered candidates use provider rank deterministically", async () => {
  const p=provider([{placeId:"first",label:"Juan Benito Blanco 1177"},{placeId:"second",label:"José Benito Blanco 1177"}],{first:valid,second:{...valid,zone:{id:"b",name:"Otra",fee:65}}});
  assert.equal((await locateDelysoftAddress("J. Benito Blanco 1177",p.call))?.zone.id,"z");
  assert.deepEqual(p.quoted,["first"]);
});
test("wrong detail door, approximate locations and outside-Montevideo points cannot win", async () => {
  const suggestions=["changed","approx","far","valid"].map(placeId=>({placeId,label:"Gabriel Pereira 3121 bis"}));
  const p=provider(suggestions,{changed:{...valid,label:"Gabriel Pereira 3121"},approx:{...valid,approximate:true},far:{...valid,latitude:-33},valid:{...valid,label:"Gabriel Pereira 3121 bis"}});
  assert.ok(await locateDelysoftAddress("Gabriel Pereira 3121 bis /102",p.call));
  assert.deepEqual(p.quoted,["changed","approx","far","valid"]);
});
test("no valid covered candidate stays unresolved; quote work is bounded", async () => {
  const suggestions=Array.from({length:10},(_,i)=>({placeId:String(i),label:"Gabriel Pereira 3121"}));
  const p=provider(suggestions,Object.fromEntries(suggestions.map(s=>[s.placeId,{...valid,zone:null}])));
  assert.equal(await locateDelysoftAddress("Gabriel Pereira 3121",p.call),null);
  assert.equal(p.quoted.length,5);
});
