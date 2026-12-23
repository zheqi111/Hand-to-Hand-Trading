import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {sampleTape} from './public/paper-sample.js';
import {simulate,MINUTE} from './public/paper-engine.js';
import {snapshot,universe,regime,plan,rank,trials,review,inWindow,checkEvent} from './public/agent-desk.js';
import {paperRunner} from './paper-runner.mjs';

const tape=sampleTape(),run=simulate(tape),row=snapshot(tape,run,14);
const settings={balance:10000,dailyLoss:300,tolerance:1,slip:2};
const release='2026-11-16T09:45';
test('six synchronized tapes retain the guided examples and rank only current quotes',()=>{
  assert.equal(run.summary.count,29);
  assert.equal(simulate(tape,{target:100}).summary.count,0);
  const rows=universe.map(symbol=>{
    const data=sampleTape(symbol);return snapshot(data,simulate(data),14);
  });
  const ranked=rank(rows,settings);
  assert.equal(ranked.count,6);
  assert.equal(ranked.list[0].status,'Confirmed');
  assert.equal(rank(rows,settings,release).list.every(r=>r.status==='Paused'),true);
  assert.equal(rank(rows,settings,'',Date.parse(row.p.observedAt)+2*MINUTE).count,0);
  const missing=rank([{...row,quote:null}],settings).list[0];
  assert.equal(missing.risk.quantity,0);assert.notEqual(missing.status,'Confirmed');
  assert.equal(rank([{...row,quote:{...row.quote,bid:0.01}}],settings).list[0].risk.quantity,0);
});
test('risk accounts for fees, cash, personal limit, slippage, daily room and existing positions',()=>{
  const base=plan(row,settings);
  assert.equal(base.quantity,1);assert.equal(base.loss,68.4);
  assert.equal(plan(row,{...settings,slip:12}).loss,78.4);
  assert.equal(plan(row,{...settings,dailyLoss:5}).quantity,0);
  assert.equal(plan(row,{...settings,balance:400,tolerance:50}).quantity,0);
  assert.equal(plan(row,{...settings,tolerance:0.5}).quantity,0);
  assert.equal(plan(row,{...settings,tolerance:NaN}).invalid,true);
  assert.equal(plan(snapshot(tape,run,15),settings).quantity,0);
  const losing={...row,p:{...row.p,desk:{...row.p.desk,dailyPnl:-290}}};
  assert.equal(plan(losing,settings).remaining,10);
  assert.equal(plan(losing,settings).quantity,0);
});
test('conditions respond to volatility, conflicting trends and Eastern release windows',()=>{
  const p=row.p;
  assert.equal(regime(p),'Bullish');
  assert.equal(regime({...p,desk:{...p.desk,range:0.01}}),'High volatility');
  assert.equal(regime({...p,rsi:30}),'Conflicting');
  assert.equal(regime({...p,trendEfficiency:0.1}),'Sideways');
  assert.equal(regime(p,release),'Event pause');
  assert.equal(inWindow('2026-11-16T15:00:00Z',release),true);
  assert.equal(inWindow('2026-11-16T15:01:00Z',release),false);
  assert.throws(()=>checkEvent('2026-02-30T12:00'));
});
test('daily review excludes future fills and trials never mutate the baseline',()=>{
  const before=structuredClone(run.model);
  const runs=trials(tape,run,{},release);
  assert.deepEqual(run.model,before);
  assert.ok(runs.filtered.trades.every(t=>!inWindow(t.entrySeenAt,release)));
  const early=review(run,runs,'2026-11-16',Date.parse(row.p.observedAt));
  assert.equal(early.count,0);assert.equal(early.last,undefined);
  assert.ok(early.policies.every(r=>r.count===0));
  const final=review(run,runs,'2026-11-18');
  assert.equal(final.policies[0].count,10);assert.equal(final.policies[2].name,'20% stop');
  assert.equal(final.learning.key,final.last.key);
  assert.ok(final.recent<final.previous);
});
function call(worker,path,body) {
  const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);
  req.method=body?'POST':'GET';req.headers={'content-type':'application/json'};
  return worker.route(req,new URL('/api/paper/'+path,'http://localhost'),(status,data)=>({status,data}));
}
test('scanner coalesces requests, isolates feed failures and persists manual worker pauses',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hth-scan-'));
  let count=0;
  const feed={configured:()=>({alpaca:true,whales:true}),async collect(symbol){
    count++;
    if(symbol==='AMD') throw Error('provider unavailable');
    return {frames:sampleTape(symbol).frames.slice(0,17),status:'OK'};
  }};
  const now=()=>Date.parse(tape.frames[16].at);
  const worker=paperRunner(root,async()=>[],{feed,now});
  try {
    const [a,b]=await Promise.all([call(worker,'scanner'),call(worker,'scanner')]);
    assert.equal(count,6);assert.deepEqual(a,b);
    assert.equal(a.data.rows.filter(r=>r.p).length,5);
    assert.equal(a.data.rows.find(r=>r.symbol==='AMD').status,'Feed unavailable');
    assert.equal((await call(worker,'event',{event:'bad'})).status,400);
    await call(worker,'event',{event:release});
    await worker.control({enabled:true,symbol:'SPY'});
    await worker.poll();
    const saved=await worker.session('SPY-2026-11-16');
    assert.ok(saved.frames.every(f=>f.entriesPaused));
    assert.ok(!saved.checkpoint.position && !saved.checkpoint.pending);
    const restored=paperRunner(root,async()=>[],{feed,now});
    assert.equal((await restored.info()).config.event,release);
    restored.stop();
  }finally{worker.stop();await rm(root,{recursive:true,force:true});}
});
