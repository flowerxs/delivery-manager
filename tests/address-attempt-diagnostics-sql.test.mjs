import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
const sql=await readFile('supabase/address_attempt_diagnostics.sql','utf8');const actor='00000000-0000-0000-0000-000000000001';const owner='00000000-0000-0000-0000-000000000002';
test('atomic claims share the cooldown across screens, retain the claimed text and restrict diagnostics to authorized readers',async()=>{
 const db=await PGlite.create();try{
 await db.exec(`create role anon;create role authenticated;create schema private;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.actor',true),'')::uuid$$;
 create function private.current_user_role() returns text language sql stable as $$select current_setting('app.role',true)$$;
 create function public.can_view_supervision() returns boolean language sql stable as $$select current_setting('app.role',true)='supervisor' and auth.uid()='${owner}'::uuid$$;
 grant usage on schema private,auth to authenticated;
 create table orders(id uuid primary key,delysoft_order_number bigint,delivery_address text,status text,fulfillment_type text default 'delivery',deleted_at timestamptz,delivery_latitude float,delivery_longitude float,delivery_fee numeric,delivery_zone_id text);
 create table delysoft_order_imports(source_id bigint primary key,order_id uuid references orders(id) on delete set null,disposition text,location_attempted_at timestamptz);
 insert into orders(id,delysoft_order_number,delivery_address,status) values('${actor}',1,'Test Street 123 /102','ready'),('${owner}',2,'Other Street 456','assigned');
 insert into delysoft_order_imports values(1,'${actor}','imported',null),(2,'${owner}','imported',null);`);
 await db.exec(sql);await db.exec(sql);await db.exec(await readFile('supabase/address_retry_limit.sql','utf8'));await db.exec(`set app.actor='${actor}';set app.role='operations';set role authenticated`);
 const [one,two]=await Promise.all([db.query('select * from claim_delysoft_location_attempts(array[1,2]::bigint[])'),db.query('select * from claim_delysoft_location_attempts(array[1,2]::bigint[])')]);const claims=[...one.rows,...two.rows];assert.equal(claims.length,1);assert.equal(claims[0].source_id,1);assert.equal(claims[0].input_address,'Test Street 123 /102');const attempt=claims[0].attempt_id;
 assert.equal((await db.query('select * from claim_delysoft_location_attempts(array[1]::bigint[])')).rows.length,0);
 const trace={parsedQuery:'Test Street 123, Montevideo',searches:[{query:'Test Street 123, Montevideo'}],quotes:[],phase:'lookup',unwanted_secret:'must-not-be-stored'};
 await db.query("select record_delivery_address_attempt($1,'no_match',$2::jsonb)",[attempt,JSON.stringify(trace)]);const row=(await db.query('select * from delivery_address_attempts')).rows[0];assert.equal(row.outcome,'no_match');assert.equal(row.trace.unwanted_secret,undefined);assert.ok(row.finished_at);
 await assert.rejects(db.exec('delete from delivery_address_attempts'),/permission denied/);
 await db.exec(`set app.actor='${owner}';set app.role='supervisor'`);assert.equal((await db.query('select * from delivery_address_attempts')).rows.length,1);await assert.rejects(db.query('select * from claim_delysoft_location_attempts(array[1]::bigint[])'),/Solo el personal/);await assert.rejects(db.query("select record_delivery_address_attempt($1,'located',$2::jsonb)",[attempt,JSON.stringify(trace)]),/Solo el personal/);
 await db.exec("set app.role='courier'");assert.equal((await db.query('select * from delivery_address_attempts')).rows.length,0);
 await db.exec('reset role');await db.exec(`set app.actor='${actor}';set app.role='operations';update delysoft_order_imports set location_attempted_at=clock_timestamp()-interval '3 minutes' where source_id=1;update orders set delivery_address='Test Street 125 /203' where id='${actor}';`);
 const retry=(await db.query('select * from claim_delysoft_location_attempts(array[1]::bigint[])')).rows[0];assert.equal(retry.input_address,'Test Street 125 /203','claims always return the current text rather than a stale earlier selection');assert.notEqual(retry.attempt_id,attempt);
 // A new text gets its own budget; all attempts (including interrupted/provider failures) consume it.
 for(let n=0;n<2;n++){
  await db.exec("update delysoft_order_imports set location_attempted_at=clock_timestamp()-interval '3 minutes' where source_id=1");
  assert.equal((await db.query('select * from claim_delysoft_location_attempts(array[1]::bigint[])')).rows.length,1);
 }
 await db.exec("update delysoft_order_imports set location_attempted_at=clock_timestamp()-interval '3 minutes' where source_id=1");
 assert.equal((await db.query('select * from claim_delysoft_location_attempts(array[1]::bigint[])')).rows.length,0,'fourth attempt is blocked');
 assert.equal((await db.query('select delysoft_location_retry_allowed(i) allowed from delysoft_order_imports i where source_id=1')).rows[0].allowed,false);
 await db.exec('delete from orders');assert.equal((await db.query('select count(*)::int n from delivery_address_attempts')).rows[0].n,4,'closing the shift does not erase diagnostic history');
 assert.equal((await db.query("select has_function_privilege('anon','claim_delysoft_location_attempts(bigint[])','execute') allowed")).rows[0].allowed,false);
 }finally{await db.close();}
});
