import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeStock,signalDesk} from './signal-desk.mjs';
import {universe} from './public/agent-desk.js';

const start=Date.parse('2026-12-23T14:30:00Z'),end=start+15*60000;
const bars=[100,100.1,100.03,100.07,100.14,100.06,100.12,100.07,100.2,100.13,100.18,100.22,100.14,100.21,100.34]
  .map((c,i)=>({t:new Date(start+i*60000).toISOString(),o:c,h:c+.05,l:c-.05,c,vw:c,v:i===14?150:100}));
const setup=rows=>analyzeStock('SPY',rows,start,end);
const env={APCA_API_KEY_ID:'fixture',APCA_API_SECRET_KEY:'fixture'};
const paid={subscription:'active',tier:'full'};
function fixture(options={}) {
  let count=0,t=options.t??end+3000;
  const request=async url=>{
    count++;
    if (options.error) throw Error('No service');
    const days=options.holiday?[]:[{date:'2026-12-23',open:'09:30',close:options.close??'16:00'}];
    const response=url.includes('/calendar')?days:{bars:Object.fromEntries((options.symbols||universe).map(s=>[s,bars]))};
    return {ok:true,json:async()=>response};
  };
  return {get count(){return count;},advance(){t+=60000;},...signalDesk({env:{...env,MEMBER_SIGNALS_APPROVED:options.approved?'1':'0'},request,now:()=>t})};
}
test('breakout requires volume, price and momentum in the completed window',()=>{
  const row=setup(bars);
  assert.equal(row.action,'Watch long');
  assert.ok(row.stop<row.trigger && row.trigger<row.target);
  assert.equal(setup(bars.map(b=>({...b,v:100}))).action,'Wait');
  assert.deepEqual(setup([...bars,{t:new Date(end).toISOString(),c:0}]),row);
});
test('missing, duplicate, malformed and gapped bars cannot qualify',()=>{
  for (const broken of [bars.slice(0,-1),[...bars,bars[0]],bars.map((b,i)=>i===7?{...b,l:-1}:b),bars.filter((b,i)=>i!==6)]) {
    assert.ok(!setup(broken).trigger);
  }
});
test('private scan never leaks trade ideas to visitors or unapproved members',async()=>{
  const desk=fixture();
  const [guest,member,admin]=await Promise.all([desk.view(null),desk.view(paid),desk.view({role:'admin'})]);
  assert.equal(guest.rows,undefined);assert.equal(member.rows,undefined);
  assert.equal(admin.rows.length,6);assert.equal(desk.count,2);
  assert.equal(await desk.ready(),false);
});
test('only approved full membership can see current ideas and stale ideas expire',async()=>{
  const desk=fixture({approved:true});
  for (const u of [null,{...paid,tier:'long_term'},{...paid,subscription:'inactive'}]) assert.equal((await desk.view(u)).rows,undefined);
  const now=await desk.view(paid);
  assert.equal(now.status,'current');assert.equal(now.rows[0].action,'Watch long');
  assert.equal(await desk.ready(),true);
  desk.advance();
  const old=await desk.view(paid);
  assert.equal(old.status,'stale');assert.equal(old.rows,undefined);
  assert.equal(await desk.ready(),false);
});
test('session checks cover holidays, early closes, missing credentials and provider outages',async()=>{
  for(const opts of [{holiday:true},{close:'13:00',t:Date.parse('2026-12-23T18:00:00Z')}]) {
    const desk=fixture(opts);assert.equal((await desk.view(paid)).status,'closed');assert.equal(desk.count,1);
  }
  assert.equal((await fixture({error:true}).view(paid)).status,'offline');
  assert.equal((await signalDesk({env:{},request:async()=>{throw Error();}}).view(paid)).status,'offline');
  const partial=await fixture({symbols:['SPY'],approved:true}).view(paid);
  assert.equal(partial.status,'partial');assert.equal(partial.rows[1].action,'No signal');
});
