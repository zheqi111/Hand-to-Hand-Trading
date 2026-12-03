import {marketTime} from './public/paper-engine.js';
import {isStockCandidate} from './public/stock-allocation.js';

export const checkpoints=[3,6,12];
const dayMs=86400000;
const dayAfter=day=>new Date(Date.parse(day)+dayMs).toISOString().slice(0,10);
function anniversary(day,months) {
  const date=new Date(day);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth()+months+1,0);
  date.setUTCDate(Math.min(Number(day.slice(-2)),date.getUTCDate()));
  return date.toISOString().slice(0,10);
}

export function archiveBasket(state,basket,time,legacy=false) {
  if (!basket) return false;
  const archive=state.archive??=[];
  if (archive.some(record=>record.basket.id===basket.id)) return false;
  const usable=Date.parse(time)-Date.parse(basket.asOf)<=30*dayMs && basket.through>=time.slice(0,10);
  const symbols=usable?basket.stocks.filter(isStockCandidate).map(s=>s.symbol):[];
  archive.push({basket,trackedAt:time,publishedAt:legacy?null:time,symbols,marks:{},
    status:legacy && !usable?'Legacy publication was already stale when tracking began.':'Awaiting entry close.'});
  return true;
}

export function trackingView(record) {
  const {basket,trackedAt,publishedAt,symbols,entry,marks,status}=record;
  return {id:basket.id,months:basket.months,trackedAt,publishedAt,symbols,entry,marks,status};
}

// Treat today's daily bar as provisional, including during an early close.
export async function measureBasket(record,feed,clock) {
  if (record.status.startsWith('Legacy publication') || checkpoints.every(m=>record.marks[m])) return;
  const today=marketTime(clock).day;
  const symbols=record.symbols.length>=2?['SPY',...record.symbols]:['SPY'];
  const complete=prices=>symbols.every(s=>Number.isFinite(prices[s]) && prices[s]>0);
  const settledSession=async start=>{
    if (start>=today) return null;
    const end=new Date(Math.min(Date.parse(today)-dayMs,Date.parse(start)+14*dayMs)).toISOString().slice(0,10);
    return feed.firstSession(start,end);
  };
  if (!record.entry) {
    const start=dayAfter(marketTime(Date.parse(record.trackedAt)).day);
    const date=await settledSession(start);
    if (!date) return;
    const raw=await feed.dailyCloses(symbols,date,'raw',date);
    if (!complete(raw)) {record.status='Awaiting missing entry prices.';return;}
    record.entry={date,prices:Object.fromEntries(symbols.map(s=>[s,Math.ceil(Number((100*raw[s]).toFixed(6)))]))};
    record.status='Tracking';
  }
  record.status='Tracking';
  const entry=record.entry.date;
  for (const months of checkpoints) {
    if (record.marks[months]) continue;
    const date=await settledSession(anniversary(entry,months));
    if (!date) continue;
    // Read both ends on the same adjustment basis, with symbol identity fixed at entry.
    const [open,close]=await Promise.all([entry,date].map(d=>feed.dailyCloses(symbols,d,'all',entry)));
    if (!complete(open) || !complete(close)) {record.status='Awaiting missing adjusted prices.';continue;}
    record.marks[months]={date,factors:Object.fromEntries(symbols.map(s=>[s,close[s]/open[s]]))};
  }
  if (checkpoints.every(m=>record.marks[m])) record.status='Complete';
}
