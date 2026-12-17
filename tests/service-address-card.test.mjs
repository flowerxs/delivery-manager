import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import ts from 'typescript';import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
const require=createRequire(import.meta.url),cache=new Map();function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file);const mod={exports:{}};cache.set(file,mod.exports);const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;new Function('require','module','exports',code)(name=>name.includes('supabase/client')?{createClient:()=>{throw Error('Rendering must not write orders');}}:name.startsWith('.')?load(path.resolve(path.dirname(file),name)+(fs.existsSync(path.resolve(path.dirname(file),name)+'.tsx')?'.tsx':'.ts')):require(name),mod,mod.exports);return mod.exports;}
const Cocina=load('app/components/CocinaMapa.tsx').default;
test('service card exposes verification between order identity and address without nesting it in the ready button',()=>{
 const order={id:'fixture-order',order_number:11,customer_name:'Cliente de prueba',delivery_address:'Dirección de prueba 123',delivery_latitude:null,delivery_longitude:null};
 const html=renderToStaticMarkup(React.createElement(Cocina,{servicio:true,pedidos:[order],sugerencias:[],calculando:false,errorCalculo:'',onCalcular(){},onListo:async()=>{}}));
 const header=html.indexOf('service-order-heading'),verify=html.indexOf('aria-label="Verificar dirección del pedido 11"'),address=html.indexOf('class="service-order-address"');assert.ok(header<verify&&verify<address);
 assert.doesNotMatch(html,/<input[^>]*autofocus/i);assert.match(html,/enterKeyHint="search"|enterkeyhint="search"/i);assert.match(html,/address-verification-body/);
 assert.match(html,/<dialog[^>]*class="service-address-dialog/);assert.match(html,/aria-label="Marcar listo el pedido 11/);
 let depth=0;for(const tag of html.matchAll(/<\/?button\b[^>]*>/g)){depth+=tag[0].startsWith('</')?-1:1;assert.ok(depth>=0&&depth<=1,'buttons must be independent controls');}assert.equal(depth,0);
});

test('a located service order hides verification while retaining its address, ready action and order options',()=>{
 const order={id:'located-order',order_number:12,customer_name:'Cliente de prueba',delivery_address:'Dirección de prueba 456',delivery_latitude:-34.91,delivery_longitude:-56.16};
 const html=renderToStaticMarkup(React.createElement(Cocina,{servicio:true,pedidos:[order],sugerencias:[],calculando:false,errorCalculo:'',onCalcular(){},onListo:async()=>{}}));
 assert.doesNotMatch(html,/Verificar dirección/);assert.match(html,/Dirección de prueba 456/);assert.match(html,/Marcar listo el pedido 12/);assert.match(html,/Opciones del pedido 12/);assert.match(html,/kitchen-service-card is-located/);
});
test('verification remains visible if either map coordinate is missing',()=>{
 for(const [latitude,longitude]of [[null,-56.16],[-34.91,null]]){
 const order={id:'incomplete',order_number:13,customer_name:'Cliente',delivery_address:'Dirección de prueba 789',delivery_latitude:latitude,delivery_longitude:longitude};
 const html=renderToStaticMarkup(React.createElement(Cocina,{servicio:true,pedidos:[order],sugerencias:[],calculando:false,errorCalculo:'',onCalcular(){},onListo:async()=>{}}));assert.match(html,/Verificar dirección del pedido 13/);
 }
});

const AssignCard=load('app/components/AsignarPedidoTarjeta.tsx').default;
test('ready-card assignment offers free couriers and couriers still loading, without changing orders during rendering',()=>{
 const html=renderToStaticMarkup(React.createElement(AssignCard,{number:24,cadetes:[{id:'free',full_name:'Libre'},{id:'loading',full_name:'En local',vuelta:{id:'route',cantidad:2}}],disabled:false,onAssign(){throw Error('Must wait for user selection');}}));
 assert.match(html,/Asignar pedido 24 a un cadete/);assert.match(html,/Asignar #024/);assert.match(html,/Libre/);assert.match(html,/Sumar a su vuelta · 2 pedidos/);assert.match(html,/<dialog/);assert.doesNotMatch(html,/<input/);
});
test('ready-card assignment explains an empty courier list and disables assignment while busy',()=>{
 const html=renderToStaticMarkup(React.createElement(AssignCard,{number:25,cadetes:[],disabled:true,onAssign(){}}));
 assert.match(html,/No hay cadetes disponibles en el local/);assert.match(html,/<button[^>]*disabled/);
});
