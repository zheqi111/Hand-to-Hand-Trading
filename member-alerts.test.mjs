import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {basketMessage,memberAlerts} from './member-alerts.mjs';

test('opt-in, email confirmation, entitlement checks and durable deduplication survive a restart',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hth-alert-test-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const user={role:'customer',subscription:'active',tier:'full',email:'alerts@example.test'};
  let now=Date.UTC(2026,10,16),tier='full',fail=false;
  const events=[],sent=[];
  const config={mailKey:'fixture',mailFrom:'test@example.test',origin:'https://example.test'};
  const options={recipient:async()=>({...user,tier}),now:()=>now,events:async()=>events,fetcher:async(url,req)=>{
    if(fail) return {ok:false};sent.push(JSON.parse(req.body));return {ok:true};
  }};
  let alerts=memberAlerts(root,config,options);
  const settings=(body,principal=user)=>{
    const req=Readable.from([JSON.stringify(body)]);
    req.method='POST';req.headers={'content-type':'application/json'};
    return alerts.route(req,{},principal,(status,value)=>({status,value}));
  };
  const prefs={spy:true,basket:true,budget:'1000',reserve:'100'};
  assert.equal((await settings(prefs,null)).status,401);
  await assert.rejects(settings(prefs,{...user,tier:'long_term'}),/membership/);
  assert.equal((await settings(prefs)).value.verified,false);
  const addEvent=id=>events.push({id,topic:'spy',at:new Date(++now).toISOString(),status:'Entry confirmed',title:'Test plan',detail:'Reviewed'});
  addEvent('old');await alerts.tick();assert.equal(sent.length,1);
  const token=sent[0].text.split('#alert-confirm=')[1];now++;
  assert.equal((await settings({confirm:token})).value.verified,true);
  addEvent('new');fail=true;await alerts.tick();assert.equal(sent.length,1);
  fail=false;await alerts.tick();assert.equal(sent.length,2);
  alerts=memberAlerts(root,config,options);await alerts.tick();assert.equal(sent.length,2);
  tier='long_term';addEvent('restricted');await alerts.tick();assert.equal(sent.length,2);
  await settings({...prefs,spy:false,basket:false});addEvent('off');await alerts.tick();assert.equal(sent.length,2);
});
test('basket changes show eligibility, changed thesis and exact budget and reserve allocations',()=>{
  const stock=(symbol,thesis)=>({symbol,thesis,direction:'Higher',asOf:'2026-11-15',
    issuerEvidence:{symbol,published:'2026-11-10',fact:'Reported results',refs:[1]},sources:[{id:1}]});
  const before={stocks:[stock('A','Old thesis'),stock('B','Removed thesis')]};
  const after={stocks:[stock('A','New thesis'),stock('C','Added thesis'),stock('D','Third thesis')]};
  const message=basketMessage({before,after,months:6},100000,10000);
  assert.match(message,/Retained A.*\$450.00.*\$300.00/);assert.match(message,/Removed B/);
  assert.match(message,/Added C/);assert.match(message,/Previous thesis: Old thesis/);
  assert.match(message,/Reviewed thesis: New thesis/);assert.match(message,/Cash.*\$100.00.*\$100.00/);
});
