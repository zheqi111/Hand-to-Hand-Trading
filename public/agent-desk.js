import {marketTime,MINUTE,contractInfo,simulate,currentSpread} from './paper-engine.js';

export const universe = ['SPY','QQQ','NVDA','TSLA','AMD','AAPL'];
export function checkEvent(value) {
  if (value==='') return value;
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(value) ||
      !Number.isFinite(Date.parse(value+'Z')) || new Date(value+'Z').toISOString().slice(0,16)!==value)
    throw new Error('Enter a valid Eastern date and time.');
  return value;
}
export function inWindow(at,event) {
  if (!event) return false;
  const {day,minute}=marketTime(Date.parse(at));
  return day===event.slice(0,10) && Math.abs(minute-Number(event.slice(11,13))*60-Number(event.slice(14)))<=15;
}

export function regime(p,event='') {
  if (inWindow(p.observedAt,event)) return 'Event pause';
  if (p.rsi==null || p.vwap==null) return 'Warming up';
  if (p.desk.range>=0.003) return 'High volatility';
  if (p.trendEfficiency<0.32 || Math.abs(p.rsi-50)<3) return 'Sideways';
  const side=p.desk.direction;
  if (!side || side*(p.close-p.vwap)<=0 || side*(p.rsi-50)<3) return 'Conflicting';
  return side>0 ? 'Bullish' : 'Bearish';
}

export function snapshot(tape,run,index) {
  const p=run.points[index], f=tape.frames[index], d=p.desk, at=Date.parse(p.observedAt);
  const {day}=marketTime(at), side=p.side || d.direction;
  const distance=q=>Math.abs(contractInfo(q.id,tape.symbol,day).strike-p.close);
  const quotes=f.quotes.filter(q=>q.bid>0 && at-Date.parse(q.time)<MINUTE &&
    (d.id ? q.id===d.id : contractInfo(q.id,tape.symbol,day).side===side))
    .sort((a,b)=>distance(a)-distance(b));
  const quote=quotes.find(q=>q.ask-q.bid<=q.ask*currentSpread+1e-10) ?? quotes[0];
  let start=index;
  while (start>0 && tape.frames[start-1].bar.time.slice(0,10)===f.bar.time.slice(0,10) && index-start<390) start--;
  const first=tape.frames[start].bar;
  const open=marketTime(Date.parse(first.time)).minute===570 ? first.open : null;
  const freshQuotes=f.quotes.filter(q=>q.bid>0 && at-Date.parse(q.time)<MINUTE);
  const calls=freshQuotes.filter(q=>contractInfo(q.id,tape.symbol,day).side===1).length;
  return {symbol:tape.symbol,p,quote,side,open,calls,puts:freshQuotes.length-calls,closeMinute:f.closeMinute??960,rules:run.rules,eventPause:!!f.eventPause,
    trail:run.points.slice(Math.max(0,index-44),index+1).filter(v=>v.time.slice(0,10)===p.time.slice(0,10)).map(v=>v.close)};
}

// The planner models a separate paper account. A stop can fill below its trigger.
export function plan(row,{balance,dailyLoss,tolerance,slip}) {
  const {p,quote:q,rules}=row, d=p.desk;
  if (![balance,dailyLoss,tolerance,slip].every(Number.isFinite) || balance<=0 || dailyLoss<=0 ||
      dailyLoss>balance || tolerance<=0 || tolerance>100 || slip<0 || slip>1000)
    return {invalid:true,quantity:0};
  const remaining=p.locked ? 0 : Math.max(0,Math.min(dailyLoss,dailyLoss+d.dailyPnl));
  const available=Math.max(0,balance+d.cash-rules.balance);
  const budget=Math.min(remaining,balance*tolerance/100);
  const basics={remaining,budget,available,quantity:0};
  if (!q && !d.entry) return basics;
  const ask=d.entry ?? q.ask, cost=ask*100+rules.fee;
  const stop=ask*(1-rules.stop/100), target=ask*(1+rules.target/100);
  const exit=Math.max(0,Math.min(stop,q?.bid??stop)-slip/100);
  const loss=Math.ceil(((ask-exit)*100+2*rules.fee)*100-1e-8)/100;
  const gain=(target-ask)*100-2*rules.fee;
  const spread=q ? (q.ask-q.bid)/q.ask : null;
  const quantity=(!q || d.entry || spread>currentSpread+1e-10) ? 0 :
    Math.max(0,Math.floor(Math.min(available/cost,budget/loss)+1e-9));
  return {...basics,ask,stop,target,cost,loss,gain,spread,quantity};
}

export function rank(rows,inputs,event='',now) {
  const fresh=row=>row.p && (now==null || (now>=Date.parse(row.p.observedAt) &&
    now-Date.parse(row.p.time)<2*MINUTE));
  const last=Math.max(...rows.filter(fresh).map(r=>Date.parse(r.p.time)));
  const current=rows.filter(r=>fresh(r) && Date.parse(r.p.time)===last && r.p.vwap!=null);
  const above=current.filter(r=>r.p.close>r.p.vwap).length;
  const list=rows.map(row=>{
    if (!fresh(row) || Date.parse(row.p.time)!==last)
      return {symbol:row.symbol,status:row.status??'Stale',score:-1};
    const {p,side}=row,d=p.desk;
    const staleQuote=now!=null && row.quote && now-Date.parse(row.quote.time)>=MINUTE;
    const risk=plan(staleQuote ? {...row,quote:null} : row,inputs);
    const opposed=current.length>=4 && (side>0 ? above/current.length<0.33 : side<0 && above/current.length>0.67);
    const state=row.eventPause ? 'Event pause' : regime(p,event);
    const caution=opposed || ['High volatility','Conflicting','Event pause'].includes(state);
    const confirmed=['Good setup','Paper entry'].includes(p.label);
    const exit=['Stop loss','Take profit','Trend exit','Daily loss limit','Session exit'].includes(p.label);
    const status=exit ? 'Exit' : d.entry ? (p.label==='Paper entry'?'Paper entry':'Holding') :
      state==='Event pause' ? 'Paused' : p.locked || risk.invalid || risk.remaining<=0 ? 'Risk limited' :
      caution ? 'Watch' : risk.cost && !risk.quantity ? 'Risk limited' :
      confirmed && risk.quantity ? 'Confirmed' : p.stockPattern || p.label==='Potential' ? 'Developing' : 'Watch';
    // An ordinal watchlist, never a probability or a forecast.
    const quality=0.45*p.trendEfficiency + 0.15*Math.min(d.volumeRatio??0,2)/2 +
      0.15*Math.max(0,1-(risk.spread??currentSpread)/currentSpread) +
      0.15*Math.min(1,Math.max(0,(risk.gain??0)/(risk.loss||1))/2) +
      0.1*(0.5+d.priorReward/(d.priorCount+5));
    const priority={'Exit':6,'Paper entry':5,'Holding':4,'Confirmed':3,'Developing':2,'Watch':1};
    return {...row,quote:staleQuote?undefined:row.quote,state,status,opposed,risk,score:(priority[status]??0)+quality};
  }).sort((a,b)=>b.score-a.score);
  return {list,above,count:current.length};
}

// Separate runs use the same chronology and opening weights. Neither can update the worker.
export function trials(tape,run,seed={},event='') {
  const frames=tape.frames.map((f,i)=>{
    const p=run.points[i];
    const aligned=['Bullish','Bearish'].includes(regime(p,event)) && p.desk.volumeRatio>=0.9;
    return {...f,entriesPaused:!!f.entriesPaused || !aligned};
  });
  const otherStop=run.rules.stop===15 ? 20 : 15;
  return {otherStop,filtered:simulate({...tape,frames},run.rules,seed),
    alternate:simulate(tape,{...run.rules,stop:otherStop},seed)};
}

export function review(run,experiments,day,through=Infinity) {
  const closed=r=>r.trades.filter(t=>Date.parse(t.exitSeenAt)<=through);
  const today=r=>closed(r).filter(t=>marketTime(Date.parse(t.exitSeenAt)).day===day);
  const net=rows=>rows.reduce((sum,t)=>sum+t.pnl,0);
  const all=closed(run), entries=new Map(run.points.map(p=>[p.observedAt,p]));
  const groups=new Map(), trades=today(run);
  for (const t of trades) {
    const p=entries.get(t.entrySeenAt);
    const key=t.key+' GEX · '+(p?regime(p):'Archived');
    const g=groups.get(key)??{key,count:0,wins:0,net:0};
    g.count++;g.wins+=Number(t.pnl>0);g.net+=t.pnl;groups.set(key,g);
  }
  const policies=[['Current',run],['Trend + volume',experiments.filtered],
    [experiments.otherStop+'% stop',experiments.alternate]].map(([name,r])=>{
    const subset=today(r);
    return {name,count:subset.length,net:net(subset)};
  });
  const last=trades.at(-1), observation=entries.get(last?.entrySeenAt);
  let learning;
  if (last && observation?.desk.key===last.key) {
    const {priorReward,priorCount,threshold}=observation.desk;
    const base=last.key==='Breakout / call / positive' || last.key==='Breakout / put / positive' ? 0.64 : 0.54;
    const reward=Math.max(-0.5,Math.min(0.5,last.returnPct/100));
    const next=base-Math.max(-0.12,Math.min(0.12,(priorReward+reward)/(priorCount+6)));
    learning={threshold,next,key:last.key};
  }
  return {groups:[...groups.values()],policies,last,learning,count:all.length,
    recent:all.length>=10?net(all.slice(-5)):null,previous:all.length>=10?net(all.slice(-10,-5)):null};
}
