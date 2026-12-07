import {marketTime,MINUTE} from './paper-engine.js';

const time = value => Date.parse(value);
const sign = direction => direction === 'Up' ? 1 : direction === 'Down' ? -1 : 0;

// The policy and its entry use only information available in that minute.
// Both alternatives share the same deadline, including when one stays in cash.
export function openingStudy(frames, points, day, forward = false) {
  const byMinute = new Map();
  for (const [index,frame] of frames.entries()) {
    const minute = marketTime(time(frame.bar.time)).minute + 1;
    if (minute <= 630) byMinute.set(minute,{frame,point:points[index]});
  }
  const verified = forward && byMinute.size>0 && [...byMinute.values()].every(row=>Number.isFinite(time(row.frame.receivedAt)));
  const source = verified ? 'Forward' : forward ? 'Historical reconstruction' : 'Replay';
  const arrival = frame => time(frame.receivedAt ?? frame.at);
  const timely = row => row && arrival(row.frame) >= time(row.frame.bar.time)+MINUTE &&
    arrival(row.frame) < time(row.frame.bar.time)+2*MINUTE;
  const known = (start,end,deadline) => {
    for (let minute=start;minute<=end;minute++) {
      const row=byMinute.get(minute);
      if (!row || arrival(row.frame)>deadline) return false;
    }
    return true;
  };
  const first=byMinute.get(575), review=byMinute.get(600);
  const initial=timely(first) && day.thesis?.time && known(571,575,arrival(first.frame)) ? day.thesis : null;
  const decision=initial && timely(review) && day.decision && known(571,600,arrival(review.frame)) ? day.decision : null;
  const later = frames.at(-1);
  const lastMinute=marketTime(time(later.bar.time)).minute+1;
  const result={version:2,source,day:day.day,initial:initial && {direction:initial.direction,style:initial.style,
    observedAt:first.frame.receivedAt ?? first.frame.at,close:initial.close},decision:null,outcomes:[]};
  if (decision) {
    result.decision={action:day.opening,style:day.style,why:day.review,close:decision.close,vwap:decision.vwap,
      rsi:review.point.rsi,efficiency:decision.efficiency,gex:review.point.gex,
      observedAt:review.frame.receivedAt ?? review.frame.at};
  }
  for (const horizon of [15,30]) {
    const end=600+horizon,endpoint=byMinute.get(end);
    const score={horizon,state:'Pending',move:null,original:null,reviewed:null};
    result.outcomes.push(score);
    if (!decision || !endpoint) {
      if (lastMinute>=end) score.state='Missing data';
      continue;
    }
    score.move=100*(endpoint.frame.bar.close/decision.close-1);
    // Missing or late frames could conceal the first valid entry.
    let complete=true;
    for (let m=600;m<=end;m++) if (!timely(byMinute.get(m))) {complete=false;break;}
    if (!complete) {score.state='Missing data';continue;}
    score.state='Scored';
    const evaluate=(direction,style,useGex=false)=>{
      if (style==='Stand aside' || !direction) return {state:'Stood aside',change:0};
      for (let m=600;m<end;m++) {
        const {frame,point}=byMinute.get(m);
        if (point.stockSetups?.[style]!==direction) continue;
        if (useGex && (point.gex==null || (point.gex>0 && point.stockPattern==='Breakout' && point.trendEfficiency<0.64))) continue;
        return {state:'Triggered',at:frame.receivedAt ?? frame.at,reference:frame.bar.close,direction,
          change:100*direction*(endpoint.frame.bar.close/frame.bar.close-1)};
      }
      return {state:'No trigger',change:0};
    };
    score.original=evaluate(sign(initial.direction),initial.style);
    const side=day.opening==='Switched'?Math.sign(decision.close-initial.open):sign(initial.direction);
    score.reviewed=evaluate(side,day.style);
    score.directionOnly=evaluate(side,initial.style);
    score.styleOnly=evaluate(sign(initial.direction),day.style);
    score.withGex=evaluate(side,day.style,true);
    score.gexEffect=score.withGex.change-score.reviewed.change;
    score.gexMissingMinutes=Array.from({length:horizon},(_,i)=>byMinute.get(600+i).point).filter(p=>p.gex==null).length;
    score.difference=score.reviewed.change-score.original.change;
  }
  return result;
}

export function studyLines(study) {
  const pct=n=>n==null?'unavailable':(n>0?'+':'')+n.toFixed(2)+'%';
  const show=arm=>arm.state==='Triggered' ? (arm.direction>0?'Up':'Down')+' from $'+arm.reference.toFixed(2)+' at '+new Date(arm.at).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit'})+' ET, '+pct(arm.change) : arm.state;
  const d=study.decision;
  return [
    '9:35 ET · '+(study.initial ? study.initial.direction+' · '+study.initial.style+' · SPY $'+study.initial.close.toFixed(2) : 'Opening call unavailable'),
    '10:00 ET · '+(d ? d.action+' · '+d.why+' SPY $'+d.close.toFixed(2)+', VWAP $'+d.vwap.toFixed(2)+', RSI '+(d.rsi?.toFixed(1)??'unavailable')+'.' : 'Review unavailable'),
    ...study.outcomes.map(o=>o.horizon+' min · '+(o.state==='Scored'?
      'SPY '+pct(o.move)+' · Original: '+show(o.original)+' · Reviewed: '+show(o.reviewed)+(o.directionOnly?' · Direction change only: '+show(o.directionOnly)+' · Style change only: '+show(o.styleOnly)+' · With GEX filter: '+show(o.withGex)+' · GEX difference: '+pct(o.gexEffect)+' · Missing or stale GEX: '+o.gexMissingMinutes+'/'+o.horizon+' minutes':''):o.state))
  ];
}
