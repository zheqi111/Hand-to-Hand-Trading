import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {simulate,validateTape,MINUTE,rulesFor,marketTime,walkForward} from './public/paper-engine.js';
import {sampleTape} from './public/paper-sample.js';
import {makeFeed,poolLevel} from './paper-feed.mjs';
import {paperRunner} from './paper-runner.mjs';
import {createServer} from './server.mjs';

const tape = sampleTape();
const small = (n,start=0)=>({...tape,frames:structuredClone(tape.frames.slice(start,start+n))});
test('website serves replay assets and protects forward sessions and controls by administrator role',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hth-paper-http-'));
  const app=createServer(pathToFileURL(root+'/'));
  function call(path,body,cookie) {
    const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);
    Object.assign(req,{url:path,method:body?'POST':'GET',socket:{remoteAddress:'127.0.0.1'},
      headers:{host:'localhost','content-type':'application/json',cookie}});
    return new Promise(resolve=>{
      let status=200;const headers=new Headers();
      const res={setHeader:(k,v)=>headers.set(k,v),writeHead:(s,h={})=>{status=s;for(const [k,v] of Object.entries(h))headers.set(k,v);},
        end:content=>resolve(new Response(content,{status,headers}))};
      app.emit('request',req,res);
    });
  }
  try{
    const page=await call('/agent-lab');assert.equal(page.status,200);
    for(const [,url] of (await page.text()).matchAll(/(?:src|href)="(\/paper-[^"]+)"/g))assert.equal((await call(url)).status,200);
    assert.match(await (await call('/')).text(),/href="\/agent-lab"/);
    assert.equal((await call('/api/paper')).status,401);
    const member=await call('/api/account/register',{email:'member@sample.org',password:'test-password-1234'});
    const memberCookie=member.headers.get('set-cookie').split(';')[0];
    for(const path of ['/api/paper','/api/paper/session?id=SPY-2026-11-16','/api/paper/control'])assert.equal((await call(path,null,memberCookie)).status,403);
    const setupCode=await readFile(join(root,'accounts/setup-code.txt'),'utf8');
    const admin=await call('/api/account/setup',{email:'admin@sample.org',password:'test-password-1234',setupCode});
    const cookie=admin.headers.get('set-cookie').split(';')[0];
    const info=await (await call('/api/paper',null,cookie)).json();assert.equal(info.config.enabled,false);
    assert.equal((await call('/api/paper/control',{enabled:false},cookie)).status,200);
    assert.equal((await call('/api/paper/session?id=invalid',null,cookie)).status,400);
  }finally{await rm(root,{recursive:true,force:true});}
});
test('replay learns once per closed fill and a future session cannot change earlier trades',()=>{
  const prefix=simulate(small(390)),full=simulate(tape);
  assert.deepEqual(full.points.slice(0,390),prefix.points);
  assert.deepEqual(full.trades.slice(0,prefix.trades.length),prefix.trades);
  assert.deepEqual(full.days.map(d=>d.opening),['Aligned','Switched','Aligned']);
  assert.ok(full.trades.some(t=>t.strategy==='Pullback'));
  assert.equal(Object.values(full.model).reduce((n,s)=>n+s.count,0),full.trades.length);
  const next=small(390,390),continued=simulate(next,{},prefix.model);
  assert.deepEqual(continued.trades,full.trades.filter(t=>marketTime(Date.parse(t.exitTime)).day===full.days[1].day));
  assert.ok(full.trades.every(t=>t.decided<Date.parse(t.entryTime) && Date.parse(t.entrySeenAt)<Date.parse(t.exitTime)));
});
test('Wilder RSI, volume-weighted session VWAP and DST-aware opening clock',()=>{
  const v=small(16);
  v.frames.forEach((f,i)=>{const open=100+i;f.bar={...f.bar,open,low:open,high:open+1,close:open+1,volume:i+1,vwap:open+0.5};});
  const r=simulate(v);
  assert.equal(r.points[13].rsi,null);assert.equal(r.points[14].rsi,100);
  assert.equal(r.points[1].vwap,(100.5+2*101.5)/3);
  assert.equal(marketTime(Date.parse('2026-07-06T13:30:00Z')).minute,570);
  assert.equal(marketTime(Date.parse('2026-12-01T14:30:00Z')).minute,570);
});
test('walk-forward weights stay frozen during the evaluation day',()=>{
  const reference=simulate(small(390));
  const rows=walkForward(tape,rulesFor());
  assert.equal(rows[0].trained,false);assert.equal(rows[1].prior,reference.trades.length);
  const frozen=simulate(small(390,390),{},reference.model,true,false);
  assert.deepEqual(frozen.model,reference.model);assert.deepEqual(frozen.summary,rows[1].frozen);
  assert.deepEqual(walkForward(small(780),rulesFor()),rows.slice(0,2));
});
test('missing, stale, out-of-order and future evidence cannot cause paper entries',()=>{
  const v=small(90);
  for(const f of v.frames)f.gex=null;
  assert.equal(simulate(v).trades.length,0);
  for(const f of v.frames)f.gex={net:42,time:new Date(Date.parse(f.at)-30*MINUTE).toISOString()};
  assert.equal(simulate(v).trades.length,0);
  v.frames[1].pool.time=v.frames[2].at;
  assert.throws(()=>validateTape(v),/future pool/);
  const u=small(2);u.frames.reverse();assert.throws(()=>validateTape(u),/ordered/);
  assert.throws(()=>rulesFor({stop:30}));assert.throws(()=>rulesFor({target:0}));
});
test('a stop uses the next available bid on the held contract, including gaps and fees',()=>{
  for(const stop of [15,20]){
    const v=small(130),r=simulate(v,{stop});const idx=r.points.findIndex(p=>p.label==='Paper entry');
    assert.ok(idx>0);const prefix=simulate({...v,frames:v.frames.slice(0,idx+1)},{stop});const pos=prefix.position;
    const frame=v.frames[idx+1];
    frame.pool=null;frame.gex=null;
    frame.quotes=frame.quotes.filter(q=>q.id!==pos.id);
    const miss=simulate({...v,frames:v.frames.slice(0,idx+2)},{stop});assert.equal(miss.position.id,pos.id);
    const next=v.frames[idx+2],q=next.quotes.find(q=>q.id===pos.id);
    q.bid=Math.floor(pos.entry*(1-stop/100-0.10)*100)/100;q.ask=q.bid+0.04;
    next.pool=null;const done=simulate({...v,frames:v.frames.slice(0,idx+3)},{stop});
    const t=done.trades.at(-1);assert.equal(t.reason,'Stop loss');assert.equal(t.exit,q.bid);
    assert.equal(t.pnl,Math.round(((q.bid-pos.entry)*100-1.30)*100)/100);assert.ok(t.returnPct < -stop);
  }
});
test('a missing opening candle is disclosed and gaps never synthesize entries',()=>{
  const v=small(100);v.frames.splice(4,1);const r=simulate(v);
  assert.equal(r.days[0].opening,'Incomplete');assert.ok(r.days[0].partial);assert.equal(r.trades.length,0);
});
test('the forward adapter warms older candles without backdating options, filters prints and respects the calendar',async()=>{
  const f=tape.frames[31],now=Date.parse(f.at),id=f.quotes[0].id,dates=tape.frames.slice(0,32);
  const print={ticker:'SPY',executed_at:f.at,price:'518.25',size:100,tracking_id:9};
  const calls=[];
  const request=async url=>{
    calls.push(url);
    let data;
    if(url.pathname==='/v2/calendar') data=[{date:'2026-11-16',open:'09:30',close:'13:00'}];
    else if(url.pathname==='/v2/stocks/bars') data={bars:{SPY:dates.map(({bar:b})=>({t:b.time,o:b.open,h:b.high,l:b.low,c:b.close,v:b.volume,vw:b.vwap}))}};
    else if(url.pathname.includes('/snapshots/'))data={snapshots:{[id]:{latestQuote:{t:f.at,bp:2,ap:2.05}}}};
    else if(url.pathname.includes('/darkpool/'))data={data:[print,{...print,price:900,canceled:true}]};
    else data={data:[{time:f.at,gamma_per_one_percent_move_oi:'-123'}]};
    return {ok:true,json:async()=>data};
  };
  const env={APCA_API_KEY_ID:'x',APCA_API_SECRET_KEY:'y',UW_API_TOKEN:'z'};
  let clock=now;
  const feed=makeFeed({request,env,now:()=>clock});
  const out=await feed.collect('SPY',null,null,async()=>[]);
  assert.equal(out.frames.length,32);assert.equal(out.frames[0].quotes.length,0);assert.equal(out.frames[0].gex,undefined);
  const last=out.frames.at(-1);assert.equal(last.gex.net,-123);assert.equal(last.pool.level,518.25);assert.equal(last.closeMinute,780);
  assert.ok(calls.some(u=>u.searchParams.get('feed')==='opra'));assert.ok(calls.some(u=>u.searchParams.get('feed')==='sip'));
  validateTape({...tape,frames:out.frames});
  clock=Date.parse('2026-11-16T18:01:00Z');
  assert.equal((await feed.collect('SPY',null,null,async()=>[])).status,'Market closed');
  assert.equal(poolLevel([{...print,trf_executed_at:new Date(now+1).toISOString()}],'SPY',now),null);
});
test('server persists forward data, resumes across restart and isolates replay learning',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hth-paper-'));
  try{
    let chunk=small(390).frames,now=Date.parse(chunk.at(-1).at);
    const feed={configured:()=>({alpaca:true,whales:true}),collect:async(_s,last)=>({status:'Connected',frames:chunk.filter(f=>!last || Date.parse(f.bar.time)>Date.parse(last))})};
    const make=()=>paperRunner(root,async()=>[],{feed,now:()=>now});
    const runner=make();await runner.control({enabled:true,symbol:'SPY',rules:rulesFor()});
    await Promise.all([runner.poll(),runner.poll()]);
    const first=await runner.session('SPY-2026-11-16');assert.equal(first.frames.length,390);
    const recovered=make();assert.equal((await recovered.info()).config.enabled,true);
    await assert.rejects(recovered.control({enabled:true,symbol:'SPY',rules:{stop:20}}),/original rules/);
    chunk=small(390,390).frames;now=Date.parse(chunk.at(-1).at);await recovered.poll();
    const second=await recovered.session('SPY-2026-11-17');assert.deepEqual(second.seed,simulate(first).model);
    await recovered.control({enabled:false});assert.equal((await make().info()).config.enabled,false);
    assert.deepEqual(Object.keys(simulate(small(3)).model),[]);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('a dated SPY run warms real indicators, honors manual controls and ends with its session',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hth-dated-iex-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const day='2026-11-16', opening=Date.parse(day+'T14:30:00Z');
  let clock=opening-MINUTE, whales=false;
  const captures=[], readings=[];
  const feed={
    configured:()=>({alpaca:true,whales}),
    collect:async(symbol,last)=>{
      captures.push(symbol);
      const frames=tape.frames.slice(0,18).filter(f=>Date.parse(f.at)<=clock && (!last || Date.parse(f.bar.time)>Date.parse(last)));
      return {status:'Connected',frames:frames.map(f=>({bar:f.bar,at:f.at,quotes:[]}))};
    }
  };
  const make=()=>paperRunner(root,async()=>[],{feed,spyIexDate:day,now:()=>clock,
    log:line=>readings.push(JSON.parse(line.slice('SPY IEX indicator check '.length)))});
  const runner=make();
  await runner.poll();assert.equal(captures.length,0);
  clock=opening;assert.equal((await runner.info()).config.enabled,true);
  whales=true;await runner.poll();assert.equal(captures.length,0);whales=false;
  clock=Date.parse(tape.frames[14].at);await runner.poll();
  clock=Date.parse(tape.frames[15].at);await runner.poll();
  assert.deepEqual(captures,['SPY','SPY']);assert.equal(readings.length,2);
  const archive=await runner.session('SPY-iex-'+day);
  const points=simulate(archive).points.slice(-2);
  for (const [i,point] of points.entries()) {
    assert.ok(Number.isFinite(readings[i].rsi14) && readings[i].sessionVwap>0);
    assert.equal(readings[i].candle,point.time);assert.equal(readings[i].rsi14,point.rsi);
    assert.equal(readings[i].sessionVwap,point.vwap);
  }
  clock=opening+390*MINUTE;
  await runner.poll();assert.equal((await runner.info()).config.enabled,false);
  clock=opening+24*60*MINUTE;
  await runner.poll();assert.equal(captures.length,2);
  clock=Date.parse(tape.frames[16].at);
  await runner.control({enabled:false});await make().poll();assert.equal(captures.length,2);
  await runner.control({enabled:true,symbol:'QQQ'});assert.equal((await make().info()).config.symbol,'QQQ');
});

test('Alpaca Basic records IEX indicators and fresh reviewed GEX without calling paid feeds',async()=>{
  const bars=tape.frames.slice(0,50).map(({bar})=>({t:bar.time,o:bar.open,h:bar.high,l:bar.low,c:bar.close,v:bar.volume,vw:bar.vwap}));
  const now=Date.parse(tape.frames[49].at), time=new Date(now).toISOString(), calls=[];
  const feed=makeFeed({env:{APCA_API_KEY_ID:'paper',APCA_API_SECRET_KEY:'test'},now:()=>now,
    request:async url=>{
      calls.push(url);
      if (url.pathname==='/v2/calendar') return Response.json([{date:'2026-11-16',open:'09:30',close:'16:00'}]);
      assert.equal(url.hostname,'data.alpaca.markets');assert.equal(url.pathname,'/v2/stocks/bars');
      assert.equal(url.searchParams.get('feed'),'iex');return Response.json({bars:{SPY:bars}});
    }});
  const snapshot={symbol:'SPY',asOf:time,savedAt:time,source:'Admin table',rows:[{strike:520,gex:-400}]};
  const root=await mkdtemp(join(tmpdir(),'hth-iex-'));
  const runner=paperRunner(root,async()=>[snapshot],{feed,now:()=>now});
  try {
    await runner.control({enabled:true,symbol:'SPY',rules:{}});
    await runner.poll();
    const info=await runner.info(), archive=await runner.session(info.currentSession);
    assert.equal(info.currentSession,'SPY-iex-2026-11-16');
    assert.deepEqual(info.sessions,[info.currentSession]);
    assert.equal(archive.dataMode,'iex');assert.equal(archive.frames.length,50);
    assert.deepEqual(calls.map(u=>u.pathname),['/v2/calendar','/v2/stocks/bars']);
    assert.equal(archive.frames[0].gex,undefined);
    assert.deepEqual(archive.frames.at(-1).gex,{time,net:-400,source:'Admin table'});
    assert.ok(archive.frames.every(f=>!f.pool && !f.quotes.length));
    const output=simulate(archive);
    assert.ok(Number.isFinite(output.points.at(-1).rsi) && output.points.at(-1).vwap>0);
    assert.equal(output.trades.length,0);assert.equal(output.position,null);
    assert.deepEqual((await runner.scorecard()).rows,[]);assert.deepEqual((await runner.spreadResults()).rows,[]);
    const invalid=[{...snapshot,symbol:'QQQ'},{...snapshot,asOf:new Date(now-30*MINUTE).toISOString()},
      {...snapshot,savedAt:new Date(now+1000).toISOString()}];
    const stale=await feed.collect('SPY',null,null,async()=>invalid);
    assert.equal(stale.frames.at(-1).gex,null);
    assert.match(stale.status,/Awaiting a reviewed/);
    await runner.control({enabled:false});assert.equal((await runner.info()).config.enabled,false);
  } finally {runner.stop();await rm(root,{recursive:true,force:true});}
});
