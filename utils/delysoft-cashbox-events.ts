import type {CashboxStatus} from './delysoft-cashbox';
let current:CashboxStatus|null=null;const listeners=new Set<()=>void>();
export function publishCashboxStatus(value:CashboxStatus|null){current=value;listeners.forEach(listener=>listener());}
export function subscribeCashboxStatus(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener);};}
export const getCashboxStatus=()=>current;
export const getServerCashboxStatus=()=>null;
