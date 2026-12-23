import {regime} from './agent-desk.js';
import {marketTime} from './paper-engine.js';

const currency=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
export const cash=n=>Number.isFinite(n)?currency.format(n):'Unavailable';
export const percent=n=>Number.isFinite(n)?(n*100).toFixed(1)+'%':'—';
export const dayOf=t=>marketTime(Date.parse(t)).day;
const net=trades=>trades.reduce((sum,t)=>sum+t.pnl,0);

export function marketSummary(list) {
  const groups=new Map();
  let up=0,down=0,above=0,known=0;
  const sectors={SPY:'Index funds',QQQ:'Index funds',AMD:'Technology',NVDA:'Technology',AAPL:'Technology',TSLA:'Consumer discretionary'};
  const tiles=list.map(row=>{
    const {p,symbol,open}=row;
    const move=p && open>0?p.close/open-1:null;
    if (p && p.vwap!=null) {known++;if (p.close>p.vwap) above++;}
    if (move!=null) {
      if (move>0) up++;
      if (move<0) down++;
      const key=sectors[symbol]??'Other';
      const group=groups.get(key)??{key,sum:0,count:0};
      group.count++;group.sum+=move;groups.set(key,group);
    }
    return {...row,move};
  });
  const bias=known<2?'Limited coverage':above/known>=2/3?'Bullish tilt':above/known<=1/3?'Bearish tilt':'Mixed signals';
  const leaders=tiles.filter(t=>t.p && ['Confirmed','Developing'].includes(t.status)).slice(0,3);
  return {tiles,up,down,known,above,bias,leaders,groups:[...groups.values()].map(g=>({...g,change:g.sum/g.count}))};
}

export function previousSession(run,day) {
  const prior=run.days.filter(d=>d.day<day).at(-1);
  if (!prior) return null;
  const trades=run.trades.filter(t=>dayOf(t.exitSeenAt)===prior.day);
  return {day:prior.day,net:net(trades),count:trades.length};
}

// Every record here is a realized close. The fixed comparison runs on the same quote history.
export function performance(run,fixed,through=Infinity) {
  const limit=through===Infinity?'9999-12-31':marketTime(through).day;
  const days=new Map(run.days.filter(d=>d.day<=limit).map(d=>[d.day,{day:d.day,net:0,count:0,wins:0}]));
  const eligible=t=>Date.parse(t.exitSeenAt)<=through;
  const trades=run.trades.filter(eligible),base=fixed.trades.filter(eligible);
  const entryPoints=new Map(run.points.filter(p=>p.label==='Paper entry').map(p=>[p.observedAt,p]));
  const strategies=new Map(),conditions=new Map(),events=[],curve=[0];
  let wins=0;
  for (const t of trades) {
    const p=entryPoints.get(t.entrySeenAt);
    const condition=p?regime(p)+' · '+(p.gex==null?'GEX unavailable':p.gex<0?'negative GEX':p.gex>0?'positive GEX':'flat GEX'):'Unclassified';
    const day=days.get(dayOf(t.exitSeenAt));
    if (day) {day.net+=t.pnl;day.count++;day.wins+=Number(t.pnl>0);}
    for (const [group,name] of [[strategies,t.strategy+' · '+(t.side===1?'Call':'Put')],[conditions,condition]]) {
      const v=group.get(name)??{name,net:0,count:0,wins:0};
      v.count++;v.net+=t.pnl;v.wins+=Number(t.pnl>0);group.set(name,v);
    }
    curve.push(curve.at(-1)+t.pnl);wins+=Number(t.pnl>0);
    if (p?.desk?.key===t.key && Number.isFinite(t.returnPct)) {
      const d=p.desk;
      const adjustment=(sum,count)=>Math.max(-.12,Math.min(.12,sum/(count+5)));
      const reward=Math.max(-.5,Math.min(.5,t.returnPct/100));
      const prior=d.threshold;
      const next=prior+adjustment(d.priorReward,d.priorCount)-adjustment(d.priorReward+reward,d.priorCount+1);
      events.push({at:t.exitSeenAt,prior,next,key:t.key,pnl:t.pnl,reason:t.reason});
    }
  }
  const ranked=group=>[...group.values()].sort((a,b)=>b.net-a.net);
  return {days:[...days.values()],curve,events,strategies:ranked(strategies),conditions:ranked(conditions),
    total:curve.at(-1),count:trades.length,wins,base:net(base),baseCount:base.length};
}

export function journey(p) {
  const exit=['Take profit','Trend exit','Stop loss','Session exit','Daily loss limit'].includes(p?.label);
  const stage=!p?0:exit?5:p.desk.entry?3:p.label==='Good setup'?2:p.label==='Potential'?1:0;
  const text=['Looking for a clear price pattern.','A possible setup is forming.','Waiting for the next eligible quote.',
    'Watching the contract bid against the stop and target.','Checking the exit bid.','The paper position has closed. Review the result.'];
  return {stage,exit,description:p?text[stage]:'Waiting for a current candle.'};
}

// A small supervised intent classifier runs entirely in the browser.
// It classifies the question only. Answers and arithmetic always use the selected observations.
const examples={
  trend:['why bullish bearish trend direction momentum moving','what is happening on this chart explain chart beginner','is it rising falling going up or down','what is the current price'],
  skip:['why did the agent skip this trade','why was entry canceled blocked refused','why wait instead of taking this setup','why no signal'],
  risk:['what happens if i risk dollars','how many contracts can i afford on a budget','calculate position size loss slippage per trade','how much can i lose'],
  levels:['where is the stop loss target and entry','show option bid ask and exit','what price to enter this contract'],
  rsi:['what does rsi mean','explain relative strength index rsi'],
  vwap:['what is vwap','is price above or below volume weighted average'],
  gamma:['explain gex gamma exposure','what is the dark pool reading'],
  performance:['strategy record performance profit win rate','how did the agent learn','show historical results','how many trades won'],
  breadth:['best opportunities in the watchlist','show market breadth sectors heatmap','compare market leaders']
};
const words=q=>q.toLowerCase().match(/[a-z]+/g)?.filter(w=>! /^(a|an|the|what|is|why|i|my|do|did|can|this|that|me|on|it|how|to|of|in|for|was|and|or|are|does|show|explain|please|if|agent|you|now)$/.test(w))??[];
const vocabulary=new Set();
const model=Object.entries(examples).map(([intent,phrases])=>{
  const features=words(phrases.join(' ')),counts=new Map();
  for (const w of features) {counts.set(w,(counts.get(w)??0)+1);vocabulary.add(w);}
  return {intent,counts,total:features.length};
});
export function classify(q) {
  if (/\b(risk|afford|budget|sizing|contracts|slippage)\b|\$\s*\d/i.test(q)) return 'risk';
  if (/\b(skip\w*|cancel\w*|blocked|wait\w*|no trade)\b/i.test(q)) return 'skip';
  if (/\b(levels?|target|stop)\b/i.test(q)) return 'levels';
  if (/\b(win rate|learn\w*|performance|results)\b/i.test(q)) return 'performance';
  const features=words(q).filter(w=>vocabulary.has(w));
  if (!features.length) return null;
  const score=m=>features.reduce((s,w)=>s+Math.log(((m.counts.get(w)??0)+1)/(m.total+vocabulary.size)),0);
  return model.reduce((a,b)=>score(a)>=score(b)?a:b).intent;
}
export function answer(question,{list,symbol,stats,reportSymbol}) {
  const specified=question.toUpperCase().match(/\b(SPY|QQQ|TSLA|NVDA|AMD|AAPL)\b/)?.[1];
  const focus=specified||symbol;
  const row=list.find(x=>x.symbol===focus);
  const intent=classify(question);
  if (intent==='breadth') {
    const m=marketSummary(list);
    return m.bias+'. '+m.above+' of '+m.known+' priced symbols are above VWAP. '+(m.leaders.length?'Setups to inspect include '+m.leaders.map(x=>x.symbol+' · '+x.status).join(', ')+'.':'No confirmed or developing setups.');
  }
  if (intent==='performance') {
    if (!stats?.count || (specified && specified!==reportSymbol)) return 'No matching closed trades in the selected record so far.';
    return reportSymbol+' · '+stats.wins+' wins in '+stats.count+' completed trades. Net '+cash(stats.total)+' after fees. The fixed rules closed '+stats.baseCount+' for '+cash(stats.base)+'. See Performance for threshold changes.';
  }
  if (!row?.p) return focus+' has no fresh chart in this view. I cannot evaluate a setup.';
  const {p,risk:r}=row;
  const relation=p.vwap==null?'VWAP is unavailable.':'Price is '+cash(Math.abs(p.close-p.vwap))+(p.close>=p.vwap?' above':' below')+' the volume-weighted session average of '+cash(p.vwap)+'.';
  const momentum=p.rsi==null?'RSI is unavailable.':'RSI is '+p.rsi.toFixed(1)+'. The agent reads momentum as '+(p.rsi>=53?'upward':p.rsi<=47?'downward':'mixed')+'.';
  const prefix=focus+' · '+row.status+'. ';
  if (intent==='rsi') return prefix+'RSI measures momentum on a 0 to 100 scale. '+momentum;
  if (intent==='vwap') return prefix+relation+' VWAP gives more weight to prices where more shares traded.';
  if (intent==='gamma') return prefix+'Net gamma exposure is '+(p.gex==null?'unavailable':p.gex.toLocaleString('en-US'))+'. The agent uses its sign to set the confirmation threshold. Dark-pool reference price is '+cash(p.pool)+'.';
  if (intent==='trend') return prefix+row.state+' at '+cash(p.close)+'. '+relation+' '+momentum+' '+p.why;
  if (intent==='skip') return prefix+(row.status==='Paused'?'An economic release pause is active. ':row.status==='Risk limited'?'The size or spread check is blocking the planner. ':row.opposed?'Most of the watchlist disagrees with the move. ':'')+p.why+(p.label==='Good setup'?' A second quote must confirm it.':'');
  if (intent==='levels'||intent==='risk') {
    if (!r?.cost || !row.quote || r.invalid) return prefix+'I need a fresh option quote and valid planner inputs to estimate this.';
    if (intent==='levels') return prefix+(p.desk.entry?'Entry ':'Ask ')+cash(r.ask)+', current bid '+cash(row.quote.bid)+', stop '+cash(r.stop)+' and target '+cash(r.target)+'. These are option prices.';
    if (/\d\s*%|\-\s*\$?\d|\d\s*[kKmM]\b/.test(question)) return 'Use a positive dollar amount, such as $100.';
    const amount=question.replaceAll(',','').match(/(?:\$\s*)?\d+(?:\.\d+)?/g);
    if (amount?.length>1) return 'Enter one dollar risk limit for this scenario.';
    const limit=amount?Number(amount[0].replace(/[$\s]/g,'')):r.budget;
    if (!Number.isFinite(limit)||limit<=0) return 'Use a positive dollar risk limit.';
    const qty=Math.min(r.quantity,Math.floor((limit+1e-8)/r.loss));
    return prefix+cash(limit)+' risk cap · '+qty+' additional contract'+(qty===1?' fits':'s fit')+' with current planner limits. Estimated loss '+cash(qty*r.loss)+' at '+cash(r.loss)+' each including fees and slippage. A worse fill can lose more. '+(p.desk.entry?'One position is already open.':'This estimate does not enter a trade.');
  }
  return 'I can explain a chart, a skipped setup, RSI, VWAP, GEX, trade levels, performance or a dollar risk scenario. Try “Why is '+focus+' moving?”';
}
