/** Retain the original queue outcome as audit; operator corrections are not transport failures. */
export function isManualDelysoftCorrection(message:unknown){
 return typeof message==='string'&&(message.startsWith('Corrección manual en Delysoft:')||message.startsWith('Delysoft informa un cambio en el pedido:'));
}
export function summarizeDelysoftAssignments(rows:{status:string;message?:string|null}[]){
 return {pending:rows.filter(r=>r.status==='pending'||r.status==='sending').length,errors:rows.filter(r=>r.status==='error'&&!isManualDelysoftCorrection(r.message)).length,manualChanges:rows.filter(r=>r.status==='error'&&isManualDelysoftCorrection(r.message)).length};
}
