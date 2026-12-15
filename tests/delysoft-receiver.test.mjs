import test from "node:test";
import assert from "node:assert/strict";
import { startDelysoftReceiver } from "../utils/delysoft-receiver.ts";

function receiver(responses, { user="staff", visible=true }={}) {
  let current=0, requests=0, changes=0, status={};
  const timers=new Map();
  const events=new EventTarget();events.addEventListener("operaciones:actualizar",()=>changes++);
  const control=startDelysoftReceiver({
    userId:"staff",getSession:async()=>({user:{id:user},access_token:"test"}),
    fetch:async function(){assert.equal(this,globalThis,"native browser fetch must use the global receiver");requests++;const response=responses[Math.min(current++,responses.length-1)];if(response instanceof Error)throw response;return Response.json(response.body??response,{status:response.status??200});},
    visible:()=>visible,status:update=>{status=update(status);},changed:()=>events.dispatchEvent(new Event("operaciones:actualizar")),
    schedule:(fn,delay)=>{const id=Symbol();timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id),
  });
  return {control,timers,get changes(){return changes;},get requests(){return requests;},get status(){return status;},
    setVisible:value=>{visible=value;},
    async next(){const [id,timer]=timers.entries().next().value;timers.delete(id);timer.fn();await control.refresh();},
  };
}
test("automatic imports refresh screens without a Realtime event or a manual click",async()=>{
  const r=receiver([{enabled:true,version:"one",imported:0},{enabled:true,version:"two",imported:1},{enabled:true,version:"two",imported:0}]);
  try{
    await r.control.refresh();assert.equal(r.changes,1);assert.equal([...r.timers.values()][0].delay,15000);
    await r.next();assert.equal(r.changes,2);assert.equal(r.requests,2);
    await r.next();assert.equal(r.changes,2);assert.equal(r.requests,3);
  }finally{r.control.dispose();}
});
test("a version imported by another tablet refreshes this screen even for a throttled unchanged response",async()=>{
  const r=receiver([{enabled:true,version:"one"},{enabled:true,version:"two",unchanged:true}]);
  try{await r.control.refresh();await r.next();assert.equal(r.changes,2);}finally{r.control.dispose();}
});
test("an address resolved later refreshes its marker even without a new source version",async()=>{
  const r=receiver([{enabled:true,version:"one"},{enabled:true,version:"one",located:1}]);
  try{await r.control.refresh();await r.next();assert.equal(r.changes,2);}finally{r.control.dispose();}
});
test("a different device's later order changes are detected even when the source version stays unchanged",async()=>{
  const r=receiver([{enabled:true,version:"one",dataVersion:"initial"},{enabled:true,version:"one",dataVersion:"geocoded",unchanged:true},{enabled:true,version:"one",dataVersion:"geocoded",unchanged:true}]);
  try{await r.control.refresh();await r.next();assert.equal(r.changes,2);await r.next();assert.equal(r.changes,2);}finally{r.control.dispose();}
});
test("idle periods stay connected, do not reload screens, and keep receiving",async()=>{
  const r=receiver([{enabled:true,version:"one"},{enabled:true,version:"one",unchanged:true,idle:true},{enabled:true,version:"two",imported:1}]);
  try{await r.control.refresh();await r.next();assert.equal(r.changes,1);assert.equal(r.status.error,undefined);assert.equal(r.status.idle,true);await r.next();assert.equal(r.changes,2);}finally{r.control.dispose();}
});
test("temporary source failure retries automatically and recovers",async()=>{
  const r=receiver([{status:503,body:{code:"PC1_STALE",error:"old"}},{enabled:true,version:"new",imported:2}]);
  try{assert.equal(await r.control.refresh(),false);assert.equal(r.changes,0);await r.next();assert.equal(r.changes,1);assert.equal(r.status.error,undefined);}finally{r.control.dispose();}
});
test("a paused receiver checks again so a later activation requires no manual refresh",async()=>{
  const r=receiver([{enabled:false,paused:true,error:"paused"},{enabled:true,version:"new",imported:1}]);
  try{await r.control.refresh();assert.equal([...r.timers.values()][0].delay,60000);await r.next();assert.equal(r.changes,1);}finally{r.control.dispose();}
});
test("dispose cancels future consultations and a different user's session is not sent",async()=>{
  const r=receiver([{enabled:true,version:"one"}],{user:"someone-else"});
  assert.equal(await r.control.refresh(),false);assert.equal(r.requests,0);r.control.dispose();assert.equal(r.timers.size,0);await r.control.refresh();assert.equal(r.requests,0);
});
test("background tabs do not fetch; returning resumes immediately",async()=>{
  const r=receiver([{enabled:true,version:"one"}],{visible:false});
  try{await new Promise(resolve=>setImmediate(resolve));assert.equal(r.requests,0);r.setVisible(true);r.control.resume();await r.control.refresh();assert.equal(r.requests,1);}finally{r.control.dispose();}
});
test("simultaneous manual and automatic consultations share a single request",async()=>{
  const r=receiver([{enabled:true,version:"one"}]);
  try{const first=r.control.refresh();assert.equal(r.control.refresh(),first);await first;assert.equal(r.requests,1);}finally{r.control.dispose();}
});

test("connection time only advances when the server confirms a fresh source consultation", async () => {
  const r = receiver([
    { enabled: true, sourceReadAt: "2026-12-08T17:08:00Z" },
    { enabled: true, unchanged: true },
    { enabled: true, unchanged: true, sourceReadAt: "2026-12-08T17:09:00Z" },
  ]);
  try {
    await r.control.refresh();
    assert.equal(r.status.lastSuccessAt, "2026-12-08T17:08:00Z");
    await r.next();
    assert.equal(r.status.lastSuccessAt, "2026-12-08T17:08:00Z");
    await r.next();
    assert.equal(r.status.lastSuccessAt, "2026-12-08T17:09:00Z");
  } finally { r.control.dispose(); }
});

test('another screen resolving a cashbox notice refreshes operations even without a source-version or order-hash change',async()=>{
 const r=receiver([{enabled:true,version:'same',dataVersion:'same',cashbox:{available:true,state:'cerrada',blocked:true,eventId:'event',eventStatus:'pending'}},{enabled:true,version:'same',dataVersion:'same',cashbox:{available:true,state:'cerrada',blocked:true,eventId:null,eventStatus:null}}]);
 try{await r.control.refresh();assert.equal(r.changes,1);await r.next();assert.equal(r.changes,2);}finally{r.control.dispose();}
});
