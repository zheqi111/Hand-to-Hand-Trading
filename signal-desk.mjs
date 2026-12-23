import {marketTime, MINUTE} from './public/paper-engine.js';
import {universe} from './public/agent-desk.js';

const average = values => values.reduce((a,b)=>a+b,0)/values.length;
const dollars = n => Math.round(n*100)/100;
const positive = n => Number.isFinite(n) && n>0;
const iso = t => new Date(t).toISOString();
const windowMinutes=15;

// One decision per completed IEX minute. No options, fabricated fills or assumed positions.
export function analyzeStock(symbol, bars, open, end) {
  const wait = reason => ({symbol,action:'Wait',reason});
  const absent = reason => ({symbol,action:'No signal',reason});
  if (!Array.isArray(bars)) return absent('No market data');
  const samples = bars.filter(b=>Date.parse(b?.t)>=open && Date.parse(b?.t)<end)
    .sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
  const last=samples.at(-1);
  if (!last || Date.parse(last.t)!==end-MINUTE) return absent('Latest minute missing');
  if (!samples.every((b,i)=>Date.parse(b.t)%MINUTE===0 &&
    (!i || Date.parse(b.t)>Date.parse(samples[i-1].t)) &&
    [b.o,b.h,b.l,b.c,b.v,b.vw].every(positive) && b.l<=Math.min(b.o,b.c) &&
    b.h>=Math.max(b.o,b.c) && b.vw>=b.l-.01 && b.vw<=b.h+.01)) return absent('Inconsistent market data');
  if (samples.length<windowMinutes) return wait('Building a 15-minute history');
  const recent=samples.slice(-windowMinutes);
  if (Date.parse(recent[0].t)!==end-windowMinutes*MINUTE) return absent('Gap in recent minutes');
  const volume=samples.reduce((n,b)=>n+b.v,0);
  const vwap=samples.reduce((n,b)=>n+b.vw*b.v,0)/volume;
  const changes=recent.slice(1).map((b,i)=>b.c-recent[i].c);
  const travel=changes.reduce((n,x)=>n+Math.abs(x),0);
  const rsi=travel?100*changes.reduce((n,x)=>n+Math.max(x,0),0)/travel:50;
  const atr=average(recent.slice(1).map((b,i)=>Math.max(b.h,recent[i].c)-Math.min(b.l,recent[i].c)));
  const previous=recent.slice(-6,-1);
  const high=Math.max(...previous.map(b=>b.h));
  const low=Math.min(...previous.map(b=>b.l));
  const ratio=last.v/average(recent.slice(0,-1).map(b=>b.v));
  if (![atr,rsi,vwap,ratio].every(Number.isFinite)) return absent('Invalid indicator inputs');
  const indicators={vwap:dollars(vwap),rsi:Math.round(rsi),relativeVolume:Math.round(ratio*100)/100};
  if (last.c<vwap && rsi<45 && last.c<low)
    return {...wait('Downside break below VWAP. Avoid a new long.'),...indicators};
  if (last.c<=vwap || last.c<=high || rsi<55) return {...wait('Waiting for a break above the prior five highs with momentum above VWAP.'),...indicators};
  if (rsi>78 || last.c-high>atr || atr<.03) return {...wait('Move is extended or the trading range is too small.'),...indicators};
  if (ratio<1.2) return {...wait('Breakout volume is below 1.2 times its recent average.'),...indicators};
  const trigger=dollars(high), stop=dollars(high-atr), target=dollars(high+2*atr);
  if (!(stop>0 && stop<trigger && trigger<target && target>last.c)) return wait('No valid price range');
  return {symbol,action:'Watch long',reason:'A higher-volume breakout closed above VWAP. Watch for a retest that holds the trigger. Skip if it fails or runs away.',
    ...indicators,trigger,stop,target};
}

function minuteOfDay(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw Error();
  return Number(value.slice(0,2))*60+Number(value.slice(3));
}

export function signalDesk({env=process.env,now=Date.now,request=fetch}={}) {
  const headers={'APCA-API-KEY-ID':env.APCA_API_KEY_ID,'APCA-API-SECRET-KEY':env.APCA_API_SECRET_KEY};
  const configured=Boolean(env.APCA_API_KEY_ID && env.APCA_API_SECRET_KEY);
  const distribution=env.MEMBER_SIGNALS_APPROVED==='1';
  let calendar,cache,pending,timer,lastGood=0;
  const read=async url=>{
    const r=await request(url,{headers,redirect:'error',signal:AbortSignal.timeout(6500)});
    if (!r.ok) throw Error();
    return r.json();
  };
  async function collect(t) {
    const {day,minute}=marketTime(t);
    const end=Math.floor(t/MINUTE)*MINUTE;
    const state=(status,ttl,extras={})=>({status,checkedAt:iso(t),expiresAt:iso(Math.min(t+ttl,end+MINUTE)),...extras});
    if (!configured) return state('offline',60000);
    if (calendar?.day!==day || t-calendar.at>3600000) {
      const days=await read('https://paper-api.alpaca.markets/v2/calendar?start='+day+'&end='+day);
      if (!Array.isArray(days) || days.length>1 || days.length && days[0]?.date!==day) throw Error();
      const session=days[0];
      const open=session && minuteOfDay(session.open),close=session && minuteOfDay(session.close);
      if (session && !(open<close)) throw Error();
      calendar={day,open,close,at:t};
    }
    const {open,close}=calendar;
    if (open==null || minute<open || minute>=close) return state('closed',60000);
    if (minute===open) return state('warming',60000);
    const start=end-(minute-open)*MINUTE;
    const params=new URLSearchParams({symbols:universe.join(','),timeframe:'1Min',feed:'iex',adjustment:'raw',
      start:iso(start),end:iso(end-1),limit:'10000',sort:'asc'});
    const data=await read('https://data.alpaca.markets/v2/stocks/bars?'+params);
    if (!data.bars || data.next_page_token) throw Error();
    const rows=universe.map(s=>analyzeStock(s,data.bars[s],start,end));
    const coverage=rows.filter(r=>r.action!=='No signal').length;
    if (now()>=end+MINUTE) throw Error();
    if (!coverage) return state('stale',12000);
    if (coverage>=4) lastGood=now();
    const status=minute-open<windowMinutes?'warming':coverage===universe.length?'current':'partial';
    return state(status,coverage===universe.length?60000:15000,{rows,asOf:iso(end)});
  }
  async function snapshot() {
    const time=now();
    if (cache && time<Date.parse(cache.expiresAt)) return cache;
    if (!pending) pending=collect(time).catch(()=>({status:'offline',checkedAt:iso(now()),expiresAt:iso(now()+15000)}))
      .then(result=>cache=result).finally(()=>{pending=null;});
    return pending;
  }
  async function view(user) {
    const result=await snapshot();
    const admin=user?.role==='admin';
    const member=distribution && user?.subscription==='active' && user.tier==='full';
    const {rows,...status}=result;
    const allowed=admin||member;
    return {...status,serverTime:iso(now()),access:admin?'admin':member?'member':distribution?'locked':'preview',
      ...(allowed && rows?{rows}:{}),...(admin?{distribution,configured}:{} )};
  }
  async function ready() {
    if (!configured || !distribution) return false;
    const {status}=await snapshot();
    return status==='closed' || status!=='stale' && status!=='offline' && lastGood>0 && now()-lastGood<2*MINUTE;
  }
  function start() {
    if (timer || !configured) return;
    const tick=()=>{void snapshot();};
    tick();timer=setInterval(tick,15000);timer.unref();
  }
  return {view,ready,start,stop(){clearInterval(timer);timer=null;}};
}
