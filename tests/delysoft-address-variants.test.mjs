import test from "node:test";
import assert from "node:assert/strict";
import { delysoftAddressParts, locateDelysoftAddress, sameDelysoftDoor } from "../utils/delysoft-address.ts";

const point = { latitude: -34.91, longitude: -56.16, approximate: false, quoteable: true, zone: { id: "z", name: "Test", fee: 95 } };
const misushiAliases = [
  ["18", "Avenida 18 de Julio"], ["18 julio", "Avenida 18 de Julio"], ["18 de julio", "Avenida 18 de Julio"],
  ["8", "Avenida 8 de Octubre"], ["8 octubre", "Avenida 8 de Octubre"], ["8 de octubre", "Avenida 8 de Octubre"],
  ["la herrera", "Avenida Luis Alberto de Herrera"], ["L.A.   Herrera", "Avenida Luis Alberto de Herrera"],
  ["l a de herrera", "Avenida Luis Alberto de Herrera"], ["luis alberto herrera", "Avenida Luis Alberto de Herrera"],
  ["luis alberto de herrera", "Avenida Luis Alberto de Herrera"],
  ["Propios", "Bulevar José Batlle y Ordóñez"], ["Batlle Ordóñez", "Bulevar José Batlle y Ordóñez"],
  ["batlle y ordonez", "Bulevar José Batlle y Ordóñez"], ["bvar artigas", "Bulevar General Artigas"],
  ["bulevar artigas", "Bulevar General Artigas"], ["av italia", "Avenida Italia"],
  ["av rivera", "Avenida General Fructuoso Rivera"], ["av brasil", "Avenida Brasil"],
  ["AV. MILLÁN", "Avenida Millán"], ["av agraciada", "Avenida Agraciada"], ["av garzon", "Avenida Eugenio Garzón"],
  ["ECHEVERRIANZA", "Echevarriarza"],
  ["pedro berro", "Pedro F. Berro"],
];
for (const [alias, canonical] of misushiAliases) {
  test(`Misushi alias ${alias} searches and quotes the same precise door`, async () => {
    const mock = service([`${canonical} 1234, Montevideo`], { ...point, label: `${canonical} 1234, Montevideo` });
    assert.ok(await locateDelysoftAddress(`${alias} 1234 apt102`, mock.call));
    assert.equal(mock.calls[0].args.direccion, `${canonical} 1234, Montevideo`);
    const wrongDoor = service([`${canonical} 1235, Montevideo`]);
    assert.equal(await locateDelysoftAddress(`${alias} 1234`, wrongDoor.call), null);
    assert.equal(wrongDoor.calls.length, 1);
  });
}
test("Misushi aliases never replace part of a different street or split names containing y", async () => {
  for (const name of ["Camino Propios del Norte", "Julio Herrera y Obes", "Otra Echeverrianza"]) {
    assert.equal(delysoftAddressParts(`${name} 1234 /102`)?.query, `${name} 1234, Montevideo`);
  }
  assert.equal(await locateDelysoftAddress("Propios 1234 bis", service(["Bulevar José Batlle y Ordóñez 1234"]).call), null);
  assert.ok(await locateDelysoftAddress("Propios 1234", service(["Bulevar José Batlle y Ordóñez 1234", "José Batlle y Ordóñez 1234"]).call));
  assert.equal(await locateDelysoftAddress("Propios", service(["Bulevar José Batlle y Ordóñez 1234"]).call), null);
});
function service(labels, details = point) {
  const calls=[];
  return { calls, call:async(name,args)=>{
    calls.push({name,args});
    return name==="buscar_direccion_envios" ? {sesion_id:"s",busqueda_id:"b",sugerencias:labels.map((label,i)=>({placeId:`p${i}`,label}))} : {direccion:details};
  }};
}

for(const suffix of ["/102","/ 102"," / apt 102","apt102","apt.102","apt. 102","apto102","apto 102","apto:102","apartamento 102","apart. 102","ap. 102","depto102","dpto. 102","unidad 102","- apt102","piso 1 apt 102","piso1","apto al fondo","torre A apt102","(apto102)",". apt102","apartment102","departamento102","dto. 102","unit102","#102"]){
  test(`apartment ${suffix} does not change the door or require manual verification`,async()=>{
    const raw=`[Entrega] Gabriel Pereira 3121 ${suffix}, entre A y B`;
    const mock=service(["Gabriel Pereira 3121, 11300 Montevideo, Uruguay"]);
    assert.equal((await locateDelysoftAddress(raw,mock.call))?.zone.fee,95);
    assert.equal(mock.calls[0].args.direccion,"Gabriel Pereira 3121, Montevideo");
  });
}
for(const door of ["3121bis","3121 BIS","3121-bis","3121 bis.","3121 (BIS)"]){
  test(`BIS variant ${door} is preserved when searching and quoting`,async()=>{
    const mock=service(["Gabriel Pereira 3121 BIS, Montevideo"],{...point,label:"Gabriel Pereira 3121 bis, Montevideo"});
    assert.ok(await locateDelysoftAddress(`Gabriel Pereira ${door} / 102`,mock.call));
    assert.equal(mock.calls[0].args.direccion,"Gabriel Pereira 3121 bis, Montevideo");
  });
}
test("ordinary and BIS doors cannot replace each other, including in place details",async()=>{
  for(const [ticket,label] of [["Gabriel Pereira 3121 bis","Gabriel Pereira 3121"],["Gabriel Pereira 3121","Gabriel Pereira 3121 bis"]]){
    const mock=service([label]);assert.equal(await locateDelysoftAddress(ticket,mock.call),null);assert.equal(mock.calls.length,1);
  }
  const mock=service(["Gabriel Pereira 3121 bis"],{...point,label:"Gabriel Pereira 3121"});
  assert.equal(await locateDelysoftAddress("Gabriel Pereira 3121 bis apt102",mock.call),null);
});

test("shortened street names prefer a precise covered full name at the exact door",async()=>{
  for(const [ticket,label] of [["Paullier 1234/102","Doctor Juan Paullier 1234"],["Benito Blanco 1177 apt102","Juan Benito Blanco 1177"],["Gutiérrez Ruiz 1277 /901","Héctor Gutiérrez Ruiz 1277"]]){
    assert.ok(await locateDelysoftAddress(ticket,service([label]).call),ticket);
  }
  assert.ok(await locateDelysoftAddress("Paullier 1234",service(["Doctor Juan Paullier 1234","Otra Paullier 1234"]).call));
  assert.equal(await locateDelysoftAddress("Octubre 1234",service(["8 de Octubre 1234"]).call),null);
  assert.equal(await locateDelysoftAddress("Paullier 1234",service(["Doctor Juan Paullier 1235"]).call),null);
});

test("autocomplete and place details may use different abbreviations of the same street",async()=>{
  assert.ok(await locateDelysoftAddress("Paullier 1234 apt102",service(["Dr. J. Paullier 1234"],{...point,label:"Doctor Juan Paullier 1234"}).call));
  assert.equal(await locateDelysoftAddress("Paullier 1234 apt102",service(["Dr. J. Paullier 1234"],{...point,label:"Otra Calle 1234"}).call),null);
});
test("ambiguous or missing door numbers are never guessed or replaced by the apartment",async()=>{
  for(const raw of ["Canelones 2370, puerta 2380","Canelones sin número apt102","Canelones s/n /102","Canelones apt102","Gabriel Pereira","Canelones 0 /102"]){
    assert.equal(delysoftAddressParts(raw),null,raw);
    const mock=service(["Canelones 2370"]);assert.equal(await locateDelysoftAddress(raw,mock.call),null,raw);assert.equal(mock.calls.length,0,raw);
  }
});
test("numeric streets, door prefixes and attached door digits are parsed correctly",()=>{
  for(const raw of ["Gabriel Pereira nº3121 apt102","Gabriel Pereira N° 3121 /102","Gabriel Pereira número 3121 / 102","Gabriel Pereira3121 apt102"]){
    assert.equal(delysoftAddressParts(raw)?.query,"Gabriel Pereira 3121, Montevideo",raw);
  }
  assert.equal(delysoftAddressParts("Av. 18 de Julio 1000 /102")?.number,"1000");
  assert.equal(delysoftAddressParts("Calle 12 123 / 102")?.number,"123");
});
test("street abbreviations and a unique small typing correction match the same door",async()=>{
  for(const [ticket,label] of [
    ["Avda. Gral. Artigas 434 apt102","Bulevar General Artigas 434"],
    ["Cno Carrasco 1234/102","Camino Carrasco 1234"],
    ["Rbla. Rep. del Perú 1234 apt102","Rambla República del Perú 1234"],
    ["Rbla. Rep. Perú 1234 apt102","Rambla República del Perú 1234"],
    ["J. Benito Blanco 1177 /501","Juan Benito Blanco 1177"],
    ["Gabriel Pereyra 3121 apt102","Gabriel Pereira 3121"],
    ["José Battle y Ordóñez 1234/102","José Batlle y Ordóñez 1234"],
  ]){
    assert.ok(await locateDelysoftAddress(ticket,service([label]).call),`${ticket} → ${label}`);
  }
});
test("close street names or initials use provider rank but never another door or numeric street",async()=>{
  for(const labels of [
    ["Gabriel Pereira 3121","Gabriel Perayra 3121"],
    ["Juan Benito Blanco 1177","José Benito Blanco 1177"],
    ["Gabriel Pereira 3122"],
    ["19 de Julio 1000"],
  ]){
    const ticket=labels[0].startsWith("Juan")?"J. Benito Blanco 1177":labels[0].startsWith("19")?"18 de Julio 1000":"Gabriel Pereyra 3121";
    const mock=service(labels);
    const result=await locateDelysoftAddress(ticket,mock.call);
    if (labels.length > 1) { assert.ok(result); assert.equal(mock.calls.length,2); assert.equal(mock.calls[1].args.lugar_id,"p0"); }
    else { assert.equal(result,null);assert.equal(mock.calls.length,1); }
  }
});

test("repeated suggestions for the same place are not false ambiguity; changed details are rejected",async()=>{
  let quotes=0;
  const call=async(name)=>name==="buscar_direccion_envios" ? {sesion_id:"s",busqueda_id:"b",sugerencias:[{placeId:"same",label:"Gabriel Pereira 3121"},{placeId:"same",label:"Gabriel Pereira 3121, Montevideo"}]} : (quotes++,{direccion:{...point,label:"Gabriel Pereira 3121, Montevideo"}});
  assert.ok(await locateDelysoftAddress("Gabriel Pereira 3121 apt102",call));assert.equal(quotes,1);
  assert.equal(await locateDelysoftAddress("Gabriel Pereira 3121",service(["Gabriel Pereira 3121"],{...point,label:"Gabriel Pereira 3122"}).call),null);
});

test("Ghandi ticket matches the official Gandhi address without changing the door", async () => {
  const ticket = "Rambla Ghandi 183 / 1201, esq. Parva domus";
  const official = "Rambla Gandhi 183, Montevideo Departamento de Montevideo, Uruguay";
  const mock = service([official], { ...point, label: official });
  assert.ok(await locateDelysoftAddress(ticket, mock.call));
  assert.equal(mock.calls[0].args.direccion, "Rambla Gandhi 183, Montevideo");
  assert.equal(delysoftAddressParts("Rbla. Ghandi 183")?.query, "Rambla Gandhi 183, Montevideo");
  assert.equal(delysoftAddressParts("Otra Ghandi 183")?.query, "Otra Ghandi 183, Montevideo");
  for (const wrong of ["Rambla Gandhi 184, Montevideo", "Rambla Gandhi 183 bis, Montevideo"]) {
    assert.equal(await locateDelysoftAddress(ticket, service([wrong]).call), null);
    assert.equal(await locateDelysoftAddress(ticket, service([official], { ...point, label: wrong }).call), null);
  }
  assert.equal(await locateDelysoftAddress(ticket, service([official], { ...point, approximate: true }).call), null);
});

test("the ticket corner helps find the exact door without searching for the apartment", async () => {
  const ticket = "Rambla Ghandi 183 / 1201, esq. Parva domus";
  const queries = [];
  function provider(label) {
    return async (name, args) => {
      if (name === "cotizar_direccion_envios") return { direccion: { ...point, label } };
      queries.push(args.direccion);
      return {
        sesion_id: "s", busqueda_id: "b",
        sugerencias: args.direccion.includes("esquina") ? [{ placeId: "p", label }] : [],
      };
    };
  }
  assert.ok(await locateDelysoftAddress(ticket, provider("Rambla Gandhi 183, Montevideo")));
  assert.deepEqual(queries, [
    "Rambla Gandhi 183, Montevideo",
    "Rambla Gandhi 183, esquina Parva domus, Montevideo",
  ]);
  assert.equal(await locateDelysoftAddress(ticket, provider("Rambla Gandhi 184, Montevideo")), null);
  assert.equal(await locateDelysoftAddress(ticket, provider("Parva Domus 183, Montevideo")), null);
});

test("a duplicated Lepanto door is normalized without using the apartment as a door", async () => {
  const ticket = "Lepanto 1382 1382 / 106, esq. Rivera";
  const verified = "Lepanto 1382, Montevideo, Uruguay";
  assert.deepEqual(delysoftAddressParts(ticket), { street: "lepanto", number: "1382", query: "Lepanto 1382, Montevideo" });
  const mock = service([verified], { ...point, label: verified });
  assert.ok(await locateDelysoftAddress(ticket, mock.call));
  assert.equal(mock.calls[0].args.direccion, "Lepanto 1382, Montevideo");
  for (const raw of ["Lepanto 1382 1382 bis / 106", "Lepanto 1382 1382 1382 / 106"]) {
    assert.equal(delysoftAddressParts(raw), null, raw);
  }
  assert.equal(await locateDelysoftAddress(ticket, service(["Lepanto 106, Montevideo"]).call), null);
});

test("first door wins over a loose extra number and a unique small street typo can resolve", async () => {
  for (const ticket of ["Lepamto 1382 1383 / 106, esq. Rivera", "Lepamto 1382, 1383 / 106"]) {
    const match = service(["Lepanto 1382, Montevideo"], { ...point, label: "Lepanto 1382, Montevideo" });
    assert.ok(await locateDelysoftAddress(ticket, match.call));
    assert.equal(match.calls[0].args.direccion, "Lepamto 1382, Montevideo");
    assert.equal(await locateDelysoftAddress(ticket, service(["Lepanto 1383"]).call), null);
    assert.equal(await locateDelysoftAddress(ticket, service(["Lepanto 1382", "Leramto 1382"]).call), null);
    assert.equal(await locateDelysoftAddress(ticket, service(["Lepanto 1382 1383 / 106"]).call), null);
  }
});

test("21 de Septiembre and 21 de Setiembre identify the same street and preserve door, BIS and apartment",async()=>{
 for(const spelling of ['21 de Septiembre','21 Septiembre','21 de Setiembre','21 Setiembre']){
  const ticket=spelling+' 3015, apto. 805, entre Roque Graseras y Benito Blanco';
  const match=service(['21 de Setiembre 3015'],{...point,label:'21 de Setiembre 3015'});
  assert.ok(await locateDelysoftAddress(ticket,match.call));assert.equal(match.calls[0].args.direccion,'21 de Setiembre 3015, Montevideo');
  assert.equal(await locateDelysoftAddress(ticket,service(['21 de Setiembre 3016']).call),null);
  assert.equal(await locateDelysoftAddress(spelling+' 3015 bis /805',service(['21 de Setiembre 3015']).call),null);
 }
 assert.equal(delysoftAddressParts('Otra Septiembre 3015').query,'Otra Septiembre 3015, Montevideo');
});

test('verified Carlos Maggiolo shorthand matches official middle-name abbreviation while retaining door, apartment and BIS protections',async()=>{
 const official='Ing. Carlos Ma. Maggiolo 605, 11300 Montevideo, Departamento de Montevideo, Uruguay';
 for(const ticket of ['carlos Maggiolo 605, Montevideo','Ing Carlos Maggiolo 605 / 102','Ingeniero Carlos Maggiolo 605 apt102']){
  assert.equal(delysoftAddressParts(ticket)?.query,'Ingeniero Carlos Ma. Maggiolo 605, Montevideo');assert.equal(sameDelysoftDoor(ticket,official),true);
  const mock=service(['Ingeniero Carlos Ma. Maggiolo 605'],{...point,label:official});assert.ok(await locateDelysoftAddress(ticket,mock.call));
  for(const wrong of ['Ingeniero Carlos Ma. Maggiolo 606','Ingeniero Carlos Ma. Maggiolo 605 bis','Carlos Maeso 605','Juan Ma. Maggiolo 605'])assert.equal(sameDelysoftDoor(ticket,wrong),false,wrong);
 }
 assert.equal(sameDelysoftDoor('Carlos Maggiolo 605 bis',official),false);
 assert.equal(sameDelysoftDoor('Juan Gomez 605','Juan Carlos Gomez 605'),false,'never drop arbitrary middle names globally');
 assert.equal(await locateDelysoftAddress('Carlos Maggiolo 605',service([official],{...point,label:official,approximate:true}).call),null);
 assert.equal(await locateDelysoftAddress('Carlos Maggiolo 605',service([official],{...point,label:official,zone:null}).call),null);
});

test('verified Francisco Vidal and Montecaseros variants normalize without fuzzy middle-name guessing or changing doors',async()=>{
 for(const [ticket,official]of [['Francisco Vidal 759 /403','Francisco A. Vidal 759'],['Calle Francisco Vidal 759 apt403','Francisco A. Vidal 759'],['Montecaseros 2591','Monte Caseros 2591'],['Calle Montecaseros 2591','Monte Caseros 2591']]){
  assert.equal(sameDelysoftDoor(ticket,official),true);assert.ok(await locateDelysoftAddress(ticket,service([official],{...point,label:official}).call));assert.equal(sameDelysoftDoor(ticket,official+' bis'),false);
 }
 assert.equal(sameDelysoftDoor('Francisco Vidal 759','Francisco C. Vidal 759'),false);
 assert.equal(sameDelysoftDoor('Montecaseros 2591','Monte Caseros 2592'),false);
});

test('the exact Delysoft ticket for Carlos Maria Maggiolo searches the official Ma spelling and retains the apartment outside the query',async()=>{
 const raw='Ingeniero Carlos María Maggiolo 605, apto. 2, entre Ibiray y José H Figueira';
 const official='Ing. Carlos Ma. Maggiolo 605, 11300 Montevideo, Departamento de Montevideo, Uruguay';
 for(const ticket of [raw,'Ing. Carlos Maria Maggiolo 605 /2','Carlos María Maggiolo 605 apt2']){
  assert.equal(delysoftAddressParts(ticket)?.query,'Ingeniero Carlos Ma. Maggiolo 605, Montevideo');
  assert.equal(sameDelysoftDoor(ticket,official),true);const mock=service(['Ingeniero Carlos Ma. Maggiolo 605'],{...point,label:official});assert.ok(await locateDelysoftAddress(ticket,mock.call));assert.equal(mock.calls[0].args.direccion,'Ingeniero Carlos Ma. Maggiolo 605, Montevideo');assert.equal(mock.calls.length,2);
  for(const wrong of ['Ingeniero Carlos A. Arocena 605','Ingeniero Carlos María Morales 605','Av Sarmiento Y Ing Carlos Maria Maggiolo','Ingeniero Carlos Ma. Maggiolo 606','Ingeniero Carlos Ma. Maggiolo 605 bis'])assert.equal(sameDelysoftDoor(ticket,wrong),false,wrong);
 }
 assert.equal(sameDelysoftDoor('Ingeniero Carlos María Maggiolo 605 bis',official),false);
});
