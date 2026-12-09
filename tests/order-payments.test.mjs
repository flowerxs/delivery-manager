import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { detectPaymentMethod, inferredPayments, paymentPayload } from '../utils/order-payments.ts';
import { parseDelysoftDemo } from '../utils/delysoft-demo.ts';
for(const [notes,expected] of [
 ['SOLICITA POS','pos'],['[ENVIAR POS], sin wasabi','pos'],['Pago con tarjeta de débito','pos'],
 ['paga en EFECTIVO','cash'],['Pago con QR','qr'],['Forma de pago: transferencia','transfer'],
 ['PAGO','paid'],['Ya pagado','paid'],['Pago confirmado online','paid']]){
 test('explicit payment: '+notes,()=>assert.equal(detectPaymentMethod(notes),expected));
}
for(const notes of ['',null,'Apartamento 201, llamar','Pago con itau platinum','POS o efectivo','QR / transferencia','no enviar POS','sin efectivo, llevar POS','no está pagado','nota de crédito','Ya pagado con QR']){
 test('unclear payment requires staff: '+notes,()=>assert.equal(detectPaymentMethod(notes),null));
}
test('only orders with a clear instruction skip the question',()=>{
 assert.deepEqual(inferredPayments([{id:'1',delivery_notes:'SOLICITA POS'},{id:'2',delivery_notes:'timbre 4'},{id:'3',delivery_notes:'QR o efectivo'}]),{'1':'pos'});
 assert.throws(()=>paymentPayload(['1','2'],{'1':'pos'}),/cada pedido/);
 assert.deepEqual(paymentPayload(['1','2'],{'1':'pos','2':'paid',other:'cash'}),{'1':'pos','2':'paid'});
 assert.throws(()=>paymentPayload(['1','1'],{'1':'pos'}),/Revisá/);
 assert.throws(()=>paymentPayload(['1'],{'1':'anything'}),/cada pedido/);
});
test('Misushi observations are preserved, absent observations do not erase known notes',async()=>{
 const page=JSON.parse(await readFile('tests/fixtures/delysoft-demo.json','utf8'));
 const source=page.pedidos[0]; source.observaciones='  SOLICITA POS  ';
 assert.equal(parseDelysoftDemo(page).orders[0].notes,'SOLICITA POS');
 delete source.observaciones;
 assert.equal(Object.hasOwn(parseDelysoftDemo(page).orders[0],'notes'),false);
 source.observaciones=null;assert.equal(parseDelysoftDemo(page).orders[0].notes,null);
});
