import test from 'node:test';import assert from 'node:assert/strict';import {summarizeDelysoftAssignments,isManualDelysoftCorrection} from '../utils/delysoft-assignment-status.ts';
test('manual corrections are counted separately from pending jobs and genuine failures',()=>{
 const rows=[{status:'pending'},{status:'sending'},{status:'confirmed'},{status:'error',message:'Corrección manual en Delysoft: POS4.'},{status:'error',message:'Delysoft informa un cambio en el pedido: figura en POS7'},{status:'error',message:'Delysoft reemplazó el comprobante del mismo pedido. Falta confirmar.'},{status:'error',message:'No se pudo conectar.'}];
 assert.deepEqual(summarizeDelysoftAssignments(rows),{pending:2,errors:2,manualChanges:2});assert.equal(isManualDelysoftCorrection(null),false);
});
