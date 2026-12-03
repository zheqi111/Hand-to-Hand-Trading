import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {simulate,sessionScore,walkForward,rulesFor,MINUTE} from './public/paper-engine.js';
import {sampleTape} from './public/paper-sample.js';
import {paperRunner} from './paper-runner.mjs';
import {makeFeed} from './paper-feed.mjs';
import {connectQuotes} from './paper-stream.mjs';

const tape=sampleTape();
const firstSession=()=>({...tape,frames:structuredClone(tape.frames.slice(0,390))});
function entryTape() {
  const data=firstSession(), idx=simulate(data).points.findIndex(p=>p.label==='Paper entry');
  assert.ok(idx>0);
  data.frames=data.frames.slice(0,idx+1);
  return data;
}

test('spread trial rechecks the exact fill and monitors two different held contracts through pause and restart',async t=>{
  const data=entryTape(),controlId=simulate(data).position.id,trialId=controlId.slice(0,-8)+'00540000';
  const decision=data.frames.at(-2),fill=data.frames.at(-1);
  for (const frame of [decision,fill]) {
    const q=frame.quotes.find(q=>q.id===controlId);
    Object.assign(q,{ask:2,bid:1.76});
    frame.quotes.push({...q,id:trialId,bid:1.84});
  }
  const tight=()=>simulate(data,{}, {},true,true,{tightSpread:true});
  assert.equal(tight().position.id,trialId);
  fill.quotes.at(-1).bid=1.83;assert.equal(tight().position,null);
  assert.equal(simulate(data).position.id,controlId);fill.quotes.at(-1).bid=1.84;

  const root=await mkdtemp(join(tmpdir(),'hth-spread-'));t.after(()=>rm(root,{recursive:true,force:true}));
  let ts=Date.parse(fill.at),emit,subscribed;
  const feed={configured:()=>({alpaca:true,whales:true}),latestBid:async()=>null,
    collect:async(_s,last)=>({status:'Ready',frames:last?[]:data.frames})};
  const options={now:()=>ts,feed,subscribe:async(ids,cb)=>{subscribed=ids;emit=cb;return ()=>{};}};
  const runner=paperRunner(root,async()=>[],options),id='SPY-2026-11-16';
  try {
    // Version two's wider arm takes the nearer contract. The baseline picks the tighter alternative.
    for (const frame of [decision,fill]) frame.quotes.find(q=>q.id===controlId).bid=1.62;
    await runner.control({enabled:true,symbol:'SPY',rules:{}});await runner.poll();
    assert.deepEqual(subscribed,[controlId,trialId].sort());
    await runner.control({enabled:false});
    ts+=4000;let at=new Date(ts).toISOString();
    emit({id:trialId,time:at,at,bid:1.65,ask:1.72});await runner.quotePoll();
    assert.equal((await runner.session(id)).checkpoint.position,null);
    assert.equal((await runner.session(id)).spreadTrial.position.id,controlId);
    await assert.rejects(runner.control({enabled:true,symbol:'QQQ',rules:{}}),/open position/);
    ts+=4000;at=new Date(ts).toISOString();emit({id:controlId,time:at,at,bid:2.55,ask:2.60});await runner.quotePoll();
    const restored=paperRunner(root,async()=>[],options);
    const card=await restored.spreadResults();
    assert.deepEqual(card.rows.map(r=>[r.policy,r.count,r.wins,r.open]),[['15% current',1,0,0],['20% trial',1,1,0]]);
    assert.equal((await restored.session(id)).quoteEvents.length,2);
  } finally {runner.stop();}
});

test('large premium targets require contract-specific evidence at decision and fill while ordinary exits retain their target',()=>{
  const data=firstSession();
  data.frames=data.frames.slice(0,37);
  for (const [i,f] of data.frames.entries()) {
    const close=510+i/10;
    Object.assign(f.bar,{open:close-0.05,high:close,low:close-0.05,close,vwap:close,volume:i>=35?180:100});
    f.pool.level=close-0.20;f.entriesPaused=i<35;
    const q=f.quotes.find(q=>q.id.includes('C'));f.quotes=[q];
    q.bid=[1.70,1.75,1.80,1.85][i-33]??4.30;q.ask=i>=33?2:4.40;
  }
  const run=target=>simulate(data,{target});
  const reviewed=run(100).position;
  assert.equal(reviewed.review.pct,100);assert.equal(reviewed.review.thresholdBid,4);
  assert.ok(reviewed.review.samples>=20);assert.equal(reviewed.targetBid,4);
  assert.equal(run(25).position.review.pct,100);assert.equal(run(25).position.targetBid,2.5);
  data.frames.at(-1).quotes[0].ask=2.18;data.frames.at(-1).quotes[0].bid=1.95;
  assert.equal(run(100).position,null);assert.match(run(100).cancellations.at(-1).reason,/evidence/);
  for (const f of data.frames.slice(0,33)){f.quotes[0].ask=3.5;f.quotes[0].bid=3.4;}
  assert.equal(run(50).position.review.pct,50);assert.equal(run(100).position,null);
  for (const f of data.frames.slice(0,33)) f.quotes[0].id=f.quotes[0].id.slice(0,-8)+'00540000';
  assert.equal(run(50).position,null);assert.equal(run(25).position.review,null);
  const original=simulate(data,{target:100},{},true,true,{continueRecorded:true});
  assert.equal(original.position.id,reviewed.id);
  assert.equal(original.position.review,undefined);
});

test('20% spread cap is inclusive and rechecked before entry, and archived 8% sessions keep their own challenger',async t=>{
  const data=entryTape(), q=simulate(data).position.id;
  for (const f of data.frames.slice(-2)) {const quote=f.quotes.find(item=>item.id===q);quote.ask=2;quote.bid=1.60;}
  const wide=()=>simulate(data,{}, {},true,true,{spreadCap:0.20});
  assert.equal(wide().position.id,q);assert.equal(simulate(data).position,null);
  data.frames.at(-1).quotes.find(item=>item.id===q).bid=1.59;
  assert.equal(wide().position,null);assert.match(wide().cancellations.at(-1).reason,/eligible next quote/);
  const root=await mkdtemp(join(tmpdir(),'hth-old-trial-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'paper');await mkdir(dir);
  const run=simulate(data);const archive={...data,rules:run.rules,engineVersion:2,spreadTrialVersion:1,
    checkpoint:{position:null,summary:run.summary},spreadTrial:{position:null,summary:run.summary}};
  await writeFile(join(dir,'SPY-2026-11-16.json'),JSON.stringify(archive));
  const rows=(await paperRunner(root,async()=>[]).spreadResults()).rows;
  assert.deepEqual(rows.map(r=>[r.challenger,r.policy]),[['8%','15% current'],['8%','8% trial']]);
});

test('fills recheck RSI, learned threshold and GEX and explain cancellations',()=>{
  const d=entryTape(), last=d.frames.at(-1), prev=d.frames.at(-2);
  const pending=simulate({...d,frames:d.frames.slice(0,-1)}).pending;
  assert.ok(pending);
  const change=structuredClone(d); change.frames.at(-1).gex.net*=-1;
  const rejected=simulate(change);
  assert.equal(rejected.position,null);
  assert.match(rejected.cancellations.at(-1).reason,/GEX regime|threshold/);
  const weak=structuredClone(d);
  const b=weak.frames.at(-1).bar;
  b.close=prev.bar.close-pending.side*2;
  b.high=Math.max(b.high,b.close);b.low=Math.min(b.low,b.close);
  assert.equal(simulate(weak).position,null);
  assert.ok(simulate(weak).cancellations.at(-1).reason);
  assert.ok(simulate(d).position.score>=simulate(d).position.threshold);
  last.entriesPaused=true;
  assert.match(simulate(d).cancellations.at(-1).reason,/paused/);
});

test('repairs rebuild indicators only when observed and intraday gaps can recover without a repair',()=>{
  const original=firstSession(), data=firstSession();
  const removed=data.frames.splice(60,1)[0].bar;
  const partial=simulate(data);
  assert.ok(partial.days[0].gaps[0].resumed);
  assert.equal(partial.points[74].anchor,'VWAP since gap');
  data.frames[84].repairs=[removed];
  const fixed=simulate(data), actual=simulate(original);
  assert.deepEqual(fixed.points.slice(0,84),partial.points.slice(0,84));
  assert.equal(fixed.points[84].vwap,actual.points[85].vwap);
  assert.equal(fixed.points[84].rsi,actual.points[85].rsi);
  assert.equal(fixed.days[0].missingFrom,null);
});

test('opening thesis is frozen at 09:35 and chop stands aside; replay has a keep-original comparison',()=>{
  const data=firstSession(), first=simulate({...data,frames:data.frames.slice(0,5)});
  const opening=simulate(data).days[0];
  assert.deepEqual(first.days[0].thesis,opening.thesis);
  const learned=simulate({...data,openingSeed:{Up:{count:6,aligned:1}}});
  assert.equal(learned.days[0].thesis.style,'Pullback');
  for (let i=17;i<30;i++){
    const b=data.frames[i].bar;
    b.open=520;b.close=520+(i%2?0.1:-0.1);b.low=519.8;b.high=520.2;b.vwap=520;
  }
  const r=simulate(data);
  assert.equal(r.days[0].opening,'Stand aside');
  assert.equal(r.points.slice(30).some(p=>p.label==='Paper entry'),false);
  const rows=walkForward(data,rulesFor());
  assert.deepEqual(rows[0].keepOpening,simulate(data,{}, {},true,false,{keepOpening:true}).summary);
});

test('intraminute stop, cash limits and daily lock use the observed bid even without a new candle',()=>{
  const d=entryTape(), pos=simulate(d).position;
  const at=new Date(Date.parse(pos.entrySeenAt)+3000).toISOString();
  d.quoteEvents=[{at,time:at,id:pos.id,bid:pos.entry*0.70,ask:pos.entry}];
  const r=simulate(d,{dailyLoss:80});
  assert.equal(r.position,null);
  assert.equal(r.trades.at(-1).reason,'Stop loss');
  assert.equal(r.trades.at(-1).exitSeenAt,at);
  assert.equal(r.account.locked,true);
  assert.equal(r.account.cash,10000+r.summary.net);
  assert.equal(simulate(firstSession(),{balance:30,dailyLoss:20}).summary.count,0);
  const later=simulate({...firstSession(),quoteEvents:d.quoteEvents},{dailyLoss:80});
  assert.equal(later.summary.count,1);
  const next=simulate({...tape,quoteEvents:d.quoteEvents},{dailyLoss:80});
  assert.ok(next.trades.some(t=>t.entrySeenAt.slice(0,10)>at.slice(0,10)));
});

test('scorecard reconciles group totals, unpaid positions and identical observation sets',()=>{
  const d=entryTape(), p=simulate(d).position;
  const at=new Date(Date.parse(p.entrySeenAt)+4000).toISOString();
  d.quoteEvents=[{id:p.id,time:at,at,bid:p.entry/2,ask:p.entry}];
  const rows=sessionScore(d);
  for(const row of rows.filter(r=>r.dimension==='Session')) assert.equal(row.open,1);
  for(const policy of ['Adaptive','Fixed']){
    const rows=sessionScore(firstSession()).filter(r=>r.policy===policy);
    const total=rows.find(r=>r.dimension==='Session');
    for(const type of ['Setup','Entry time ET','GEX']){
      const group=rows.filter(r=>r.dimension===type);
      assert.equal(group.reduce((n,r)=>n+r.count,0),total.count);
      assert.ok(Math.abs(group.reduce((n,r)=>n+r.net,0)-total.net)<0.001);
    }
  }
  const old=entryTape(), held=simulate(old).position;
  const later=structuredClone(tape.frames[old.frames.length+1]);
  later.quotes=[];old.frames.push(later);
  assert.equal(sessionScore(old).find(r=>r.dimension==='Session').unpriced,1);
  assert.ok(held);
});

test('paused worker exits on a streamed bid, survives restart and exports the recorded scorecard',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hth-stream-'));
  const data=entryTape();
  let ts=Date.parse(data.frames.at(-1).at),emit;
  const feed={configured:()=>({alpaca:true,whales:true}),latestBid:async()=>null,
    collect:async(_s,last)=>({status:'Connected',frames:last?[]:data.frames})};
  const options={feed,now:()=>ts,subscribe:async(_id,onQuote)=>{emit=onQuote;return ()=>{};}};
  const id='SPY-2026-11-16',runner=paperRunner(root,async()=>[],options);
  try {
    await runner.control({enabled:true,symbol:'SPY',rules:{}});
    await runner.poll();
    const held=(await runner.session(id)).checkpoint.position;
    await runner.control({enabled:false});
    await assert.rejects(runner.control({enabled:true,symbol:'QQQ',rules:{}}),/open position/);
    ts+=4000;const at=new Date(ts).toISOString();
    emit({id:held.id,time:at,at,bid:held.entry/2,ask:held.entry});
    await runner.quotePoll();
    const archived=await runner.session(id);
    assert.equal(archived.checkpoint.position,null);
    assert.equal(archived.quoteEvents.length,1);
    const restored=paperRunner(root,async()=>[],options);
    assert.equal((await restored.session(id)).checkpoint.trades.at(-1).exitSeenAt,at);
    assert.equal((await restored.info()).config.enabled,false);
    assert.ok((await restored.scorecard()).rows.every(r=>r.symbol==='SPY'));
  } finally {runner.stop();await rm(root,{recursive:true,force:true});}
});

test('the provider backfills a historical hole without creating historical quotes',async()=>{
  const data=firstSession(), missed=data.frames[60], latest=data.frames[75];
  const urls=[];
  const request=async u=>{
    urls.push(u);
    const rows=data.frames.slice(60,76).map(({bar:b})=>({t:b.time,o:b.open,h:b.high,l:b.low,c:b.close,v:b.volume,vw:b.vwap}));
    const response=u.pathname.includes('calendar')?[{date:'2026-11-16',open:'09:30',close:'16:00'}]:
      u.pathname.includes('/bars')?{bars:{SPY:rows}}:{data:[]};
    return {ok:true,json:async()=>response};
  };
  const feed=makeFeed({env:{},now:()=>Date.parse(latest.at),request});
  const result=await feed.collect('SPY',data.frames[74].bar.time,null,async()=>[],Date.parse(missed.bar.time));
  assert.equal(result.frames.length,1);
  assert.equal(result.frames[0].repairs[0].time,missed.bar.time);
  assert.equal(result.frames[0].at,latest.at);
  assert.equal(urls.find(u=>u.pathname.includes('/bars')).searchParams.get('start'),missed.bar.time);
});

test('a prior-version open position retains its original fill and can close after upgrade',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hth-upgrade-'));
  const d=entryTape(), original=simulate(d);const held={...original.position,entry:3.21,stopBid:2.7285,targetBid:4.0125};
  const id='SPY-2026-11-16';
  const dir=join(root,'paper');
  const legacy={...d,engineVersion:1,rules:{stop:15,target:25,fee:0.65},seed:{},
    checkpoint:{...original,position:held}};
  let ts=Date.parse(d.frames.at(-1).at);
  const feed={configured:()=>({alpaca:true,whales:true}),collect:async()=>({frames:[],status:'Waiting'}),
    latestBid:async()=>({id:held.id,at:new Date(ts).toISOString(),time:new Date(ts).toISOString(),bid:2,ask:2.05})};
  await mkdir(dir,{recursive:true});await writeFile(join(dir,id+'.json'),JSON.stringify(legacy));
  const runner=paperRunner(root,async()=>[],{now:()=>ts,feed,subscribe:async()=>()=>{}});
  try{
    await runner.poll();
    let archive=await runner.session(id);assert.equal(archive.engineVersion,2);assert.equal(archive.checkpoint.position.entry,3.21);
    ts+=7000;await runner.quotePoll();
    archive=await runner.session(id);assert.equal(archive.checkpoint.position,null);
    assert.equal(archive.checkpoint.trades.at(-1).entry,3.21);assert.equal(archive.checkpoint.trades.at(-1).exit,2);
  }finally{runner.stop();await rm(root,{recursive:true,force:true});}
});

test('OPRA stream authenticates, subscribes to one contract and filters stale updates',async()=>{
  let socket;
  class MockSocket extends EventEmitter {
    constructor(url,opts){super();socket=this;this.sent=[];assert.match(url,/opra$/);assert.equal(opts.headers['Content-Type'],'application/msgpack');}
    send(data){this.sent.push(data);}
    terminate(){}
  }
  const now=Date.parse(tape.frames[0].at),id=tape.frames[0].quotes[0].id,updates=[];
  const modules=[{default:MockSocket},{encode:x=>x,decode:x=>x}];
  const close=await connectQuotes(id,e=>updates.push(e),()=>{}, {modules,env:{APCA_API_KEY_ID:'test',APCA_API_SECRET_KEY:'test'},now:()=>now});
  socket.emit('open');socket.emit('message',[{T:'success',msg:'authenticated'}]);
  assert.deepEqual(socket.sent.map(m=>m.action),['auth','subscribe']);
  assert.deepEqual(socket.sent[1].quotes,[id]);
  for(const age of [100,2*MINUTE]) socket.emit('message',[{T:'q',S:id,bp:1,ap:1.05,t:new Date(now-age)}]);
  assert.equal(updates.length,1);close();
});

test('selection and fill both reserve room for stop loss and fees, including other-symbol losses',()=>{
  const d=entryTape(), before=d.frames.at(-2), fill=d.frames.at(-1);
  const {id}=simulate(d).position;
  const cheaper=id.slice(0,-8)+'00540000';
  for (const f of [before,fill]) {
    const q=f.quotes.find(q=>q.id===id);
    f.quotes.push({...q,id:cheaper,ask:1,bid:0.99});
  }
  const rules={dailyLoss:20}, r=simulate(d,rules);
  assert.equal(r.position.id,cheaper);assert.equal(r.position.plannedLoss,16.3);
  assert.equal(r.position.riskBudget,20);
  fill.account={capital:9995,dayNet:-5,locked:false};
  const canceled=simulate(d,rules);assert.equal(canceled.position,null);
  assert.match(canceled.cancellations.at(-1).reason,/daily loss budget/);
  delete fill.account;fill.quotes.find(q=>q.id===cheaper).ask=1.4;fill.quotes.find(q=>q.id===cheaper).bid=1.39;
  assert.match(simulate(d,rules).cancellations.at(-1).reason,/loss budget/);
});

test('continued journals retain historical fills and apply the new guard to newly collected frames',()=>{
  const d=entryTape(), rules={dailyLoss:20};
  const recorded=()=>simulate(d,rules,{},true,true,{continueRecorded:true});
  assert.ok(recorded().position);assert.equal(simulate(d,rules).position,null);
  d.frames.at(-1).entryRiskChecked=true;
  assert.equal(recorded().position,null);assert.match(recorded().cancellations.at(-1).reason,/loss budget/);
});
