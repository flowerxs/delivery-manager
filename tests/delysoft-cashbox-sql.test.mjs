import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {randomUUID} from 'node:crypto';import {PGlite} from '@electric-sql/pglite';
for(const variant of ['repository','deployed-multiline','repaired-multiline']){
test('cashbox transitions: '+variant+' preserves history and requires confirmation',async(t)=>{
 const db=await PGlite.create(),staff='00000000-0000-0000-0000-000000000001',courier='00000000-0000-0000-0000-000000000002';
 try{
 await db.exec(`create role authenticated;create role anon;create schema auth;create schema private;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
 create function private.current_user_role() returns text language sql as $$select nullif(current_setting('app.role',true),'')$$;
 create function public.can_view_supervision() returns boolean language sql as $$select false$$;
 create table profiles(id uuid primary key,role text);
 create table orders(id uuid primary key default gen_random_uuid(),order_number bigint generated always as identity unique,customer_name text not null,customer_phone text not null,delivery_address text not null,zone text not null,status text not null,created_at timestamptz default now(),delivery_latitude double precision,delivery_longitude double precision,delivery_fee numeric,delivery_zone_id text);
 create table delivery_routes(id uuid primary key default gen_random_uuid(),courier_id uuid,status text);
 create table route_orders(route_id uuid,order_id uuid references orders(id),stop_number int);
 create table courier_locations(route_id uuid);
 create table courier_shift_orders(order_id uuid,order_number bigint);
 create table courier_shifts(id uuid primary key default gen_random_uuid(),courier_id uuid,ended_at timestamptz,ended_by uuid,is_available boolean default false,delivery_fee_total numeric default 0,assigned_order_count int default 0);
 insert into profiles values('${staff}','operations'),('${courier}','courier');
 select set_config('app.uid','${staff}',false),set_config('app.role','operations',false);`);
 for(const file of ['close_operating_shift.sql','delysoft_live_import.sql','order_handling.sql'])await db.exec(await readFile(new URL('../supabase/'+file,import.meta.url),'utf8'));
 if(variant!=='repository')await db.exec(await readFile(new URL('./fixtures/delysoft-importer-multiline.sql',import.meta.url),'utf8'));
 if(variant==='repaired-multiline'){
  const before=(await db.query("select pg_get_functiondef('public.import_delysoft_orders(jsonb,text,timestamptz,uuid)'::regprocedure) code")).rows[0].code;
  await db.exec(await readFile(new URL('../supabase/delysoft_cashbox_compatibility.sql',import.meta.url),'utf8'));
  const after=(await db.query("select pg_get_functiondef('public.import_delysoft_orders(jsonb,text,timestamptz,uuid)'::regprocedure) code")).rows[0].code;
  const clause=/select\s+id\s*,\s*closed_at\s+into\s+v_last_closure\s*,\s*v_closed_at\s+from\s+public\.operating_shift_closures\s+order\s+by\s+closed_at\s+desc\s*,\s*id\s+desc\s+limit\s+1\s*;/gi;
  assert.equal(after,before.replace(clause,'select id, closed_at into v_last_closure, v_closed_at from public.operating_shift_closures order by closed_at desc, id desc limit 1;'),'the repair must preserve every other line of the installed importer');
 }
 const migration=await readFile(new URL('../supabase/delysoft_cashbox_sync.sql',import.meta.url),'utf8');await db.exec(migration);await db.exec(migration);
 await db.exec(`update delysoft_sync_state set enabled=true,delivery_only=true;insert into courier_shifts(courier_id,is_available,delivery_fee_total,assigned_order_count)values('${courier}',true,950,10);insert into orders(customer_name,customer_phone,delivery_address,zone,status)values('Test','','Test Street 123','Zone','ready');insert into courier_shift_orders select id,order_number from orders;`);
 const count=async table=>(await db.query('select count(*)::int n from '+table)).rows[0].n;
 const state=async()=>(await db.query('select * from delysoft_cashbox_state')).rows[0];let version=0;
 const observe=async(box,revision)=>(await db.query('select observe_delysoft_cashbox($1,$2,$3,$4) result',[box[0],box[1],(++version).toString(16).padStart(64,'0'),revision??(await state()).revision])).rows[0].result;
 await t.test('an initially closed box preserves pre-existing activity and never creates a close event',async()=>{
  await db.exec('begin');try{const first=await observe(['cerrada',null]);assert.equal(first.baseline,true);assert.equal(first.blocked,true);assert.equal(await count('orders'),1);assert.equal(await count('operating_shift_closures'),0);assert.equal(await count('delysoft_cashbox_events'),0);}finally{await db.exec('rollback');}
 });
 await t.test('first reading never clears activity and sin_datos never closes a turn',async()=>{
  const first=await observe(['abierta','mediodia']);assert.equal(first.baseline,true);assert.equal(await count('orders'),1);assert.equal(await count('operating_shift_closures'),0);
  const before=await state();await observe(['sin_datos',null]);assert.equal((await state()).state,before.state);assert.equal(await count('orders'),1);
 });
 let pending;
 await t.test('intermediate close freezes import and records one pending event without deleting anything',async()=>{
  await db.exec("update delysoft_cashbox_state set checked_at=clock_timestamp()-interval '2 minutes'");
  pending=await observe(['cerrada',null]);assert.equal(pending.eventKind,'shift');assert.equal(pending.eventStatus,'pending');assert.equal(pending.summary.pending,1);assert.equal(await count('orders'),1);
  await assert.rejects(db.query("select import_delysoft_orders('[]',$1,clock_timestamp(),null)",['a'.repeat(64)]),/Recepción en pausa/);
  await observe(['cerrada',null]);assert.equal(await count('delysoft_cashbox_events'),1);
 });
 await t.test('stale tablet observations and non-staff cannot create or confirm closures',async()=>{
  await assert.rejects(observe(['abierta','nocturna'],0),/Otra pantalla/);
  for(const role of ['courier','supervisor','']){await db.query("select set_config('app.role',$1,false)",[role]);await assert.rejects(observe(['cerrada',null]),/Solo el personal/);await assert.rejects(db.query('select confirm_delysoft_cashbox($1,$2)',[pending.eventId,pending.summary.token]),/Solo el personal/);}
  await db.exec("select set_config('app.role','operations',false)");
 });
 await t.test('pending close remains pending if the box reopens or the orders become delivered; changed previews cannot be confirmed',async()=>{
  await observe(['abierta','nocturna']);assert.equal(await count('delysoft_cashbox_events'),1);
  await db.exec("update orders set status='delivered'");
  await assert.rejects(db.query('select confirm_delysoft_cashbox($1,$2)',[pending.eventId,pending.summary.token]),/cambiaron/);
  const current=await observe(['abierta','nocturna']);assert.equal(current.eventStatus,'pending');assert.equal(await count('orders'),1);pending=current;
 });
 let firstClosure;
 await t.test('confirmation archives once, preserves shift and accumulated fees, and clears availability',async()=>{
  await db.query('select confirm_delysoft_cashbox($1,$2)',[pending.eventId,pending.summary.token]);firstClosure=(await db.query('select id from operating_shift_closures')).rows[0].id;
  assert.equal(await count('orders'),0);assert.equal(await count('courier_shift_orders'),1);assert.equal(await count('operating_shift_closures'),1);
  const shift=(await db.query('select * from courier_shifts')).rows[0];assert.equal(shift.ended_at,null);assert.equal(shift.is_available,false);assert.equal(Number(shift.delivery_fee_total),950);assert.equal(shift.assigned_order_count,10);
  await assert.rejects(db.query('select confirm_delysoft_cashbox($1,$2)',[pending.eventId,pending.summary.token]),/ya cambió/);await observe(['abierta','nocturna']);assert.equal(await count('operating_shift_closures'),1);
 });
 await t.test('orders created between detecting and confirming a boundary are not dropped by the later confirmation timestamp',async()=>{
  const date=(await db.query(`select to_char((clock_timestamp()-interval '1 minute') at time zone 'America/Montevideo','YYYY-MM-DD"T"HH24:MI:SS') d`)).rows[0].d;
  const order={id:'12345',number:77,revision:1,date,address:'Test Street 123',customer:'Test',phone:'',cancelled:false,returned:false,creditNote:false};
  const result=(await db.query('select import_delysoft_orders($1,$2,clock_timestamp(),$3) result',[JSON.stringify([order]),'f'.repeat(64),firstClosure])).rows[0].result;assert.equal(result.imported,1);
 });
 await t.test('a final nocturnal close ends courier shifts but preserves history; repeating it does not clear twice',async()=>{
  await db.exec("update orders set status='delivered'");const result=await observe(['cerrada',null]);assert.equal(result.blocked,true);assert.equal(result.changed,true);assert.equal(await count('orders'),0);assert.equal(await count('operating_shift_closures'),2);
  const shift=(await db.query('select * from courier_shifts')).rows[0];assert.ok(shift.ended_at);assert.equal(Number(shift.delivery_fee_total),950);assert.equal(await count('courier_shift_orders'),1);
  await observe(['cerrada',null]);assert.equal(await count('operating_shift_closures'),2);await observe(['abierta','mediodia']);assert.equal((await state()).turn,'mediodia');
 });
 await t.test('a manual close while waiting resolves the event without a second archive and forces a fresh import',async()=>{
  await db.exec("insert into orders(customer_name,customer_phone,delivery_address,zone,status)values('Test','','Test Street 321','Zone','ready')");
  const waiting=await observe(['cerrada',null]);assert.equal(waiting.eventStatus,'pending');
  const latest=(await db.query('select id from operating_shift_closures order by closed_at desc,id desc limit 1')).rows[0].id;
  const manual=randomUUID();await db.query('select close_operating_shift($1,$2,true,false)',[manual,latest]);
  await db.exec("update delysoft_sync_state set version=repeat('a',64)");await observe(['cerrada',null]);
  assert.equal(await count('operating_shift_closures'),3);assert.equal((await db.query('select status,closure_id from delysoft_cashbox_events where id=$1',[waiting.eventId])).rows[0].status,'superseded');
  assert.equal((await db.query('select version from delysoft_sync_state')).rows[0].version,null);
 });
 await t.test('direct daypart changes without observing the closed interval still apply the correct closure once',async()=>{
  await observe(['abierta','mediodia']);
  await db.exec("insert into orders(customer_name,customer_phone,delivery_address,zone,status)values('Test','','Test Street 654','Zone','delivered');insert into courier_shifts(courier_id,is_available,delivery_fee_total,assigned_order_count) values('00000000-0000-0000-0000-000000000002',true,50,1)");
  await observe(['abierta','nocturna']);let shift=(await db.query('select * from courier_shifts where ended_at is null')).rows[0];assert.ok(shift);assert.equal(shift.is_available,false);assert.equal(Number(shift.delivery_fee_total),50);
  await observe(['abierta','mediodia']);assert.equal((await db.query('select count(*)::int n from courier_shifts where ended_at is null')).rows[0].n,0);assert.equal(await count('operating_shift_closures'),5);
  const current=await state();await assert.rejects(db.query('select observe_delysoft_cashbox($1,$2,$3,$4)',['cerrada',null,current.source_version,current.revision]),/incoherente/);
 });
 await t.test('RLS is enabled and no direct mutation privilege is granted to browser roles',async()=>{
  const rows=(await db.query("select relname,relrowsecurity from pg_class where relname in ('delysoft_cashbox_state','delysoft_cashbox_events')")).rows;assert.equal(rows.length,2);assert.ok(rows.every(r=>r.relrowsecurity));
  assert.equal((await db.query("select has_table_privilege('authenticated','public.delysoft_cashbox_state','UPDATE') allowed")).rows[0].allowed,false);
 });
 }finally{await db.close();}
});

}
