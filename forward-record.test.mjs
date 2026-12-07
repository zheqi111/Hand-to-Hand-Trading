import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {paperRunner} from './paper-runner.mjs';
import {sampleTape} from './public/paper-sample.js';
import {simulate} from './public/paper-engine.js';
import {openingStudy} from './public/opening-study.js';
import {forwardRecord,memberSession} from './forward-record.mjs';

function fixture(day=0,count=60) {
  const tape=sampleTape();
  tape.frames=tape.frames.slice(day*390,day*390+count);
  for(const f of tape.frames) f.receivedAt=f.at;
  return tape;
}
function study(tape) {
  const r=simulate(tape);
  return openingStudy(tape.frames,r.points,r.days[0],true);
}
test('SPY saves unchanged and switched calls and scores only the elapsed matched windows',()=>{
  const first=study(fixture(1,5)),atTen=study(fixture(1,30)),final=study(fixture(1));
  assert.deepEqual(first.initial,final.initial);assert.equal(first.decision,null);
  assert.deepEqual(atTen.decision,final.decision);
  assert.equal(final.decision.action,'Switched');assert.equal(atTen.outcomes[0].state,'Pending');
  assert.deepEqual(study(fixture(1,45)).outcomes[0],final.outcomes[0]);
  assert.equal(final.outcomes[0].reviewed.state,'No trigger');assert.equal(final.outcomes[0].reviewed.change,0);
  assert.equal(final.outcomes[1].original.direction,1);assert.ok(final.outcomes[1].difference<0);
  assert.equal(study(fixture()).outcomes[1].difference,0);
});
test('late opening backfills, a missing minute and legacy arrival times cannot create a paired forward win',()=>{
  const tape=fixture();
  tape.frames.slice(0,30).forEach(f=>{f.receivedAt=tape.frames[29].at;});
  assert.equal(study(tape).initial,null);
  assert.equal(study(tape).outcomes[0].state,'Missing data');
  const gap=fixture();gap.frames.splice(43,1);assert.equal(study(gap).outcomes[0].state,'Missing data');
  const legacy=fixture();legacy.frames.forEach(f=>delete f.receivedAt);
  const session=memberSession('SPY-iex-2026-11-16',legacy);
  assert.equal(session.opening.source,'Historical reconstruction');
  assert.equal(forwardRecord([session]).summary.opening[0].days,0);
  const s=memberSession('SPY-iex-2026-11-16',fixture());
  assert.equal(forwardRecord([s,{...s,feed:'Options paper'}]).summary.opening[0].days,1);
});
test('stock-only tapes need no paid feeds, and missing historical endpoints remain visible',()=>{
  const tape=fixture(0,30);
  for (const f of tape.frames) {f.gex=null;f.pool=null;f.quotes=[];}
  const s=memberSession('SPY-iex-2026-11-16',tape),archive=forwardRecord([s],Date.UTC(2026,11,1));
  assert.equal(s.options,null);assert.equal(s.opening.decision.action,'Aligned');assert.equal(s.available,30);
  assert.equal(archive.sessions[0].opening.outcomes[0].state,'Missing data');
  assert.equal(archive.summary.average,null);
});
test('the four opening alternatives isolate each switch and GEX rejects missing observations',()=>{
  const tape=fixture(1);
  const r=simulate(tape);
  for(const [i,p] of r.points.entries()){
    p.stockSetups={Breakout:i===30?-1:1,Pullback:i===31?-1:1};
    p.gex=null;
  }
  const row=openingStudy(tape.frames,r.points,r.days[0],true).outcomes[0];
  assert.equal(row.original.direction,1);assert.equal(row.directionOnly.direction,-1);
  assert.equal(row.styleOnly.direction,1);assert.equal(row.reviewed.direction,-1);
  assert.notEqual(row.directionOnly.at,row.reviewed.at);
  assert.equal(row.withGex.state,'No trigger');assert.equal(row.gexMissingMinutes,15);
  r.points[31].gex=-1;
  assert.deepEqual(openingStudy(tape.frames,r.points,r.days[0],true).outcomes[0].withGex,row.reviewed);
});
test('the stock worker persists the opening call and continues the paired test across a restart',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hth-spy-worker-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const tape=fixture(1),id='SPY-iex-2026-11-17';
  for (const f of tape.frames) { f.gex=null;f.pool=null;f.quotes=[]; }
  let boundary=5;
  const feed={configured:()=>({alpaca:true,whales:false}),collect:async(symbol,lastBar)=>{
    const start=lastBar?tape.frames.findIndex(f=>f.bar.time===lastBar)+1:0;
    return {status:'Recorded',frames:tape.frames.slice(start,boundary)};
  }};
  const make=()=>paperRunner(root,async()=>[],{feed,now:()=>Date.parse(tape.frames[boundary-1].at)});
  let runner=make();
  await runner.control({enabled:true,symbol:'SPY'});await runner.poll();
  const initial=(await runner.session(id)).openingStudy.initial;
  assert.equal(initial.direction,'Up');runner.stop();
  runner=make();boundary=30;await runner.poll();
  assert.equal((await runner.session(id)).openingStudy.decision.action,'Switched');
  boundary=60;await runner.poll();
  const saved=await runner.session(id);
  assert.deepEqual(saved.openingStudy.initial,initial);
  const record=await runner.memberRecord();
  assert.equal(record.summary.opening[1].days,1);
  assert.equal(record.sessions[0].options,null);
  runner.stop();
});
test('member alert checkpoints use the first subsequent exact-contract ask and respect expiry',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hth-alert-quotes-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const received=Date.parse('2026-11-17T15:10:00Z'),stamp=ms=>new Date(received+ms).toISOString();
  const runner=paperRunner(root,async()=>[],{now:()=>received+240000});
  const contract='SPY261120C00520000',e={id:'event',contract,publishedAt:stamp(-1000),expiresAt:stamp(150000)};
  await mkdir(join(root,'paper'),{recursive:true});
  const quote=(delay,id)=>({id,time:stamp(delay),at:stamp(delay),ask:2,bid:1.95});
  await writeFile(join(root,'paper','SPY-2026-11-17.json'),JSON.stringify({quoteEvents:[quote(30000,'other'),quote(31000,contract)],frames:[]}));
  const rows=await runner.alertTiming([e],[{eventId:'event',acceptedAt:stamp(0)}]);
  assert.equal(rows[0].quoteAt,stamp(31000));assert.equal(rows[0].ask,2);
  assert.equal(rows[1].state,'No usable quote');assert.equal(rows[2].state,'Plan closed or expired');
});
test('premium touches require fresh matching bids while held, stops and unresolved trades keep distinct denominators',()=>{
  const tape=fixture(0,65);
  const f=tape.frames,contract=f[30].quotes[0].id;
  for (const frame of f) frame.quotes=[];
  const trade={id:contract,strategy:'Breakout',entry:2,stopBid:1.7,entrySeenAt:f[30].at,decided:Date.parse(f[29].at),
    exit:1.6,exitSeenAt:f[33].at,pnl:-41.30,reason:'Stop loss'};
  tape.checkpoint={trades:[trade],summary:{net:-41.3,drawdown:45}};
  f[31].quotes=[{id:contract,time:f[31].at,bid:3.1,ask:3.2}];
  f[33].quotes=[{id:contract,time:f[33].at,bid:1.6,ask:1.7}];
  f[34].quotes=[{id:contract,time:f[34].at,bid:4.5,ask:4.6}];
  const row=memberSession('SPY-2026-11-16',tape);
  assert.deepEqual(row.options.trades[0].premium,{50:'Hit',100:'Stopped first'});
  assert.equal(row.options.trades[0].atSignal.time,f[29].at);
  const totals=forwardRecord([row]).summary;
  assert.equal(totals.average,-41.3);assert.equal(totals.closedDrawdown,41.3);
  f[33].quotes=[];trade.exitSeenAt=f[32].at;trade.reason='Trend exit';
  assert.equal(memberSession('SPY-2026-11-16',tape).options.trades[0].premium[100],'Unresolved');
});
