import {marketTime, MINUTE, sessionScore, simulate} from './public/paper-engine.js';
import {openingStudy} from './public/opening-study.js';

function premiumOutcomes(trade,bids) {
  const start=Date.parse(trade.entrySeenAt),stop=trade.stopBid, end=Date.parse(trade.exitSeenAt) || Infinity;
  const reached={50:'Unresolved',100:'Unresolved'};
  let last=start;
  for (const q of bids) {
    if (q.at<=start || q.at>end || q.time<=last || q.at-q.time>=MINUTE || q.time>q.at || !(q.bid>0)) continue;
    last=q.time;
    for (const pct of [50,100]) {
      if (reached[pct]!=='Unresolved') continue;
      if (q.bid>=trade.entry*(1+pct/100)-1e-9) reached[pct]='Hit';
      else if (q.bid<=stop+1e-9) reached[pct]='Stopped first';
    }
  }
  return reached;
}

export function memberSession(id,tape,existingRun) {
  const run=existingRun ?? simulate(tape,tape.rules,tape.seed,true,true,{continueRecorded:true});
  const stockOnly=id.includes('-iex-');
  const day=id.slice(-10);
  const quoteMinutes=tape.frames.filter(f=>f.quotes.some(q=>q.bid>0 && Date.parse(f.at)-Date.parse(q.time)<MINUTE)).length;
  const opening=tape.symbol==='SPY' ? tape.openingStudy ?? openingStudy(tape.frames,run.points,run.days[0],true) : null;
  const minutes=new Set(tape.frames.flatMap(f=>[f.bar.time,...(f.repairs??[]).map(b=>b.time)]).map(Date.parse));
  const available=minutes.size,expected=(tape.frames.at(-1).closeMinute??960)-570;
  const result={id,day,symbol:tape.symbol,feed:stockOnly?'IEX stock':'Options paper',available,expected,quoteMinutes,
    opening,status:stockOnly?'Stock observations':'No trade',options:null};
  if (stockOnly) return result;
  const closed=tape.checkpoint?.trades ?? run.trades;
  const position=tape.checkpoint ? tape.checkpoint.position : run.position;
  const tracked=position?[...closed,position]:closed, quotes=new Map(tracked.map(t=>[t.id,[]]));
  const append=(q,at)=>quotes.get(q.id)?.push({bid:q.bid,time:Date.parse(q.time),at:Date.parse(at)});
  for (const e of tape.quoteEvents??[]) append(e,e.at);
  for (const f of tape.frames) for (const q of f.quotes) append(q,f.at);
  for (const list of quotes.values()) list.sort((a,b)=>a.at-b.at || a.time-b.time);
  const evidence=new Map(run.points.map(p=>[Date.parse(p.observedAt),p]));
  const trades=tracked.map(t=>{
    const p=evidence.get(t.decided);
    return {contract:t.id,strategy:t.strategy,entry:t.entry,entryAt:t.entrySeenAt,exit:t.exit??null,
      exitAt:t.exitSeenAt??null,reason:t.reason??'Open',net:t.pnl??null,stop:t.stopBid,
      atSignal:p?{time:p.observedAt,spot:p.close,vwap:p.vwap,rsi:p.rsi,gex:p.gex,pool:p.pool}:null,
      premium:premiumOutcomes(t,quotes.get(t.id))};
  });
  result.status=position?'Open position':closed.length?'Closed trades':run.days[0]?.opening==='Stand aside'?'Stood aside':'No trade';
  const checkpoint=tape.checkpoint?.summary ?? run.summary;
  result.options={trades,count:closed.length,net:checkpoint.net,drawdown:checkpoint.drawdown,
    comparison:sessionScore(tape,tape.rules,tape.engineVersion===2?tape.seed:{}).filter(r=>r.dimension==='Session')
      .map(({policy,count,net})=>({policy,count,net}))};
  return result;
}

export function forwardRecord(sessions, now=Date.now()) {
  const current=marketTime(now),today=current.day;
  const paired=new Map(),targets={50:{hit:0,stopped:0,unresolved:0},100:{hit:0,stopped:0,unresolved:0}};
  let count=0,net=0,maxSessionDrawdown=null,adaptive=0,fixed=0;
  for (const s of sessions) {
    const study=s.opening;
    if (study?.source==='Forward' && (!paired.has(s.day) || s.feed==='IEX stock')) paired.set(s.day,study);
    if (!s.options) continue;
    count+=s.options.count;net+=s.options.net;
    maxSessionDrawdown=Math.max(maxSessionDrawdown??0,s.options.drawdown);
    for (const row of s.options.comparison) {
      if (row.policy==='Adaptive') adaptive+=row.net;
      else if (row.policy==='Fixed') fixed+=row.net;
    }
    for (const t of s.options.trades) for (const pct of [50,100]) {
      const label=t.premium[pct];
      targets[pct][label==='Hit'?'hit':label==='Stopped first'?'stopped':'unresolved']++;
    }
  }
  const exits=new Map();
  for (const s of sessions) for (const trade of s.options?.trades??[]) {
    if (trade.exitAt && Number.isFinite(trade.net)) exits.set(trade.exitAt,(exits.get(trade.exitAt)??0)+trade.net);
  }
  let equity=0,peak=0,closedDrawdown=0;
  for (const [,pnl] of [...exits].sort((a,b)=>Date.parse(a[0])-Date.parse(b[0]))) {
    equity+=pnl;peak=Math.max(peak,equity);closedDrawdown=Math.max(closedDrawdown,peak-equity);
  }
  const opening=[15,30].map(horizon=>{
    const rows=[...paired.values()].map(s=>s.outcomes.find(o=>o.horizon===horizon)).filter(o=>o?.state==='Scored');
    return {horizon,days:rows.length,meanDifference:rows.length?rows.reduce((sum,o)=>sum+o.difference,0)/rows.length:null};
  });
  return {summary:{count,net,closedDrawdown,average:count?net/count:null,maxSessionDrawdown,adaptive,fixed,targets,opening},
    sessions:sessions.map(s=>({...s,opening:s.opening && {...s.opening,outcomes:s.opening.outcomes.map(o=>
      o.state==='Pending' && (s.day<today || s.day===today && current.minute>600+o.horizon)?{...o,state:'Missing data'}:o)}}))};
}
