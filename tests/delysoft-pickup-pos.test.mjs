import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {isDelysoftPickup,parseDelysoftDemo} from '../utils/delysoft-demo.ts';
const cases=[
 ['Gabriel Pereira 3121','retiro',null,true],['Take away',null,null,true],['TAKE-AWAY',null,null,true],
 ['MYS',null,null,true],['LLEVAR',null,null,true],['RETIRA',null,null,true],
 ['Gabriel Pereira 3121','envio','MYS - sin wasabi',true],['Gabriel Pereira 3121',null,'llevar',true],
 ['Gabriel Pereira 3121',null,'[LLEVAR]',true],['Gabriel Pereira 3121',null,'Cliente retira a las 21',true],
 ['Gabriel Pereira 3121',null,'para llevar',true],['Gabriel Pereira 3121',null,'take away',true],
 ['Calle Retiro 123',null,null,false],['Gabriel Pereira 3121','envio','Llevar POS',false],
 ['Gabriel Pereira 3121',null,'Retirar el POS',false],['Gabriel Pereira 3121',null,'ENVIAR POS',false],
 ['Gabriel Pereira 3121',null,'No retira, enviar POS',false],['Mysotis 123',null,null,false],
 ['Gabriel Pereira 3121','envio',null,false],['Sin dirección','sin_clasificar',null,false]
];
test('TypeScript and SQL agree on pickup markers without excluding POS deliveries or street names',async()=>{
 const db=await PGlite.create();try{
  await db.exec('create role anon;create role authenticated;');
  const sql=await readFile('supabase/delysoft_live_import.sql','utf8');
  await db.exec(sql.slice(sql.indexOf('create or replace function public.delysoft_is_pickup('),sql.indexOf('create or replace function public.import_delysoft_orders(')));
  for(const [address,modality,notes,expected] of cases){
   assert.equal(isDelysoftPickup(address,modality,notes),expected,JSON.stringify([address,modality,notes]));
   assert.equal((await db.query('select delysoft_is_pickup($1,$2,$3) v',[address,modality,notes])).rows[0].v,expected,'SQL '+JSON.stringify([address,modality,notes]));
  }
 }finally{await db.close();}
});
test('source parsing preserves explicit modality and the Delysoft destination identity',async()=>{
 const raw=JSON.parse(await readFile('tests/fixtures/delysoft-demo.json','utf8'));
 raw.pedidos[0].modalidad_entrega='retiro';raw.pedidos[0].cadete_id_delysoft=104;
 const order=parseDelysoftDemo(raw).orders[0];assert.equal(order.modality,'retiro');assert.equal(order.sourceCourierId,104);
});
