import {analyzeSnapshot} from './gex.mjs';
import {contractInfo, marketTime, MINUTE} from './public/paper-engine.js';

const ALPACA = 'https://data.alpaca.markets';
const WHALES = 'https://api.unusualwhales.com';
const numeric = v => typeof v === 'number' || typeof v === 'string' && v.trim() ? Number(v) : NaN;
const iso = n => new Date(n).toISOString();
function asMinute(clock) {
  if (!/^\d{2}:\d{2}$/.test(clock)) throw new Error('Invalid market calendar time.');
  const [h,m] = clock.split(':').map(Number);
  return h * 60 + m;
}
export function poolLevel(rows, symbol, now) {
  let volume = 0, notional = 0, newest = 0;
  const seen = new Set();
  for (const r of rows) {
    const time = Date.parse(r.executed_at), reported = Date.parse(r.trf_executed_at);
    if (r.ticker !== symbol || r.canceled || r.ext_hour_sold_codes || time > now || !(now-time < 5*MINUTE) ||
        reported > now || !(numeric(r.size)>0) || !(numeric(r.price)>0) || seen.has(r.tracking_id)) continue;
    if (r.tracking_id != null) seen.add(r.tracking_id);
    volume += Number(r.size); notional += Number(r.price)*Number(r.size); newest = Math.max(newest,time);
  }
  return volume ? {time:iso(newest),level:notional/volume,source:'Unusual Whales dark-pool prints'} : null;
}
export function feedConfig(env = process.env) {
  return {alpaca:Boolean(env.APCA_API_KEY_ID && env.APCA_API_SECRET_KEY),whales:Boolean(env.UW_API_TOKEN)};
}
export function makeFeed({env = process.env, request = fetch, now = Date.now} = {}) {
  let calendar;
  async function read(base, path, params, provider) {
    const url = new URL(path,base);
    for (const [key,value] of Object.entries(params)) url.searchParams.set(key,String(value));
    const headers = provider === 'Alpaca' ? {'APCA-API-KEY-ID':env.APCA_API_KEY_ID,'APCA-API-SECRET-KEY':env.APCA_API_SECRET_KEY} : {Authorization:'Bearer '+env.UW_API_TOKEN};
    let response;
    try {response = await request(url,{headers,signal:AbortSignal.timeout(9000)});}
    catch {throw new Error(provider+' is unreachable. The worker will retry.');}
    if (!response.ok) throw new Error(provider+' returned HTTP '+response.status+'. Check access and data entitlements.');
    return response.json();
  }
  async function latestBid(id) {
    const data = await read(ALPACA,'/v1beta1/options/quotes/latest',{symbols:id,feed:'opra'},'Alpaca');
    const q = data.quotes?.[id];
    const at = now();
    return q && q.bp > 0 && q.ap >= q.bp && Date.parse(q.t)<=at && at-Date.parse(q.t)<MINUTE ?
      {id,time:q.t,bid:q.bp,ask:q.ap,at:iso(at)} : null;
  }
  async function collect(symbol, lastBar, held, history, missingFrom) {
    const full = feedConfig(env).whales;
    const equityFeed = full ? 'sip' : 'iex';
    const tracked = new Set(Array.isArray(held) ? held : held ? [held] : []);
    const t = now(), {day,minute} = marketTime(t);
    if (minute < 571 || minute >= 960) return {status:'Outside regular session',frames:[]};
    if (calendar?.day !== day) {
      const days = await read('https://paper-api.alpaca.markets','/v2/calendar',{start:day,end:day},'Alpaca');
      if (!Array.isArray(days)) throw new Error('Market calendar unavailable.');
      calendar = {day,session:days.find(d=>d.date === day)};
    }
    if (!calendar.session || minute >= asMinute(calendar.session.close)) return {status:'Market closed',frames:[]};
    const end = asMinute(calendar.session.close);
    const openMs = Math.floor(t/MINUTE)*MINUTE - (minute-asMinute(calendar.session.open))*MINUTE;
    const nextBar = lastBar ? Date.parse(lastBar)+MINUTE : openMs;
    const start = Math.max(openMs, Math.min(nextBar,missingFrom ?? nextBar));
    const lastCompleted = Math.floor(t/MINUTE)*MINUTE - MINUTE;
    if (lastCompleted < nextBar) return {status:'Awaiting next completed candle',frames:[]};
    const stock = await read(ALPACA,'/v2/stocks/bars',{symbols:symbol,timeframe:'1Min',start:iso(start),end:iso(lastCompleted),feed:equityFeed,limit:1000},'Alpaca');
    const bars = stock.bars?.[symbol] ?? [];
    if (!bars.length || Date.parse(bars.at(-1).t) !== lastCompleted) return {status:'Waiting for the latest '+equityFeed.toUpperCase()+' candle',frames:[]};
    const spot = bars.at(-1).c;
    const params = {feed:'opra',strike_price_gte:Math.floor(spot)-2,strike_price_lte:Math.ceil(spot)+2,
      expiration_date_gte:iso(t+86400000).slice(0,10),expiration_date_lte:iso(t+8*86400000).slice(0,10),limit:1000};
    const results = full ? await Promise.allSettled([
      read(ALPACA,'/v1beta1/options/snapshots/'+symbol,params,'Alpaca'),
      tracked.size ? read(ALPACA,'/v1beta1/options/quotes/latest',{symbols:[...tracked].join(','),feed:'opra'},'Alpaca') : null,
      read(WHALES,'/api/darkpool/'+symbol,{date:day,limit:500},'Unusual Whales'),
      read(WHALES,'/api/stock/'+symbol+'/spot-exposures',{date:day},'Unusual Whales')
    ]) : [];
    const [chain,exact,prints,gamma] = results.map(r=>r.status === 'fulfilled' ? r.value : null);
    const observed = now(), warnings = results.filter(r=>r.status==='rejected').map(r=>r.reason.message);
    const contracts = Object.fromEntries(Object.entries(chain?.snapshots ?? {}).map(([id,v])=>[id,v.latestQuote]));
    for (const id of tracked) if (exact?.quotes?.[id]) contracts[id] = exact.quotes[id];
    const acceptable = Object.entries(contracts).filter(([id,q])=>contractInfo(id,symbol,day) && q && Number.isFinite(q.bp) && q.bp >= 0 &&
      q.ap > 0 && q.ap >= q.bp && Date.parse(q.t) <= observed && observed-Date.parse(q.t)<MINUTE);
    const quotes = acceptable.sort(([a],[b])=>Number(tracked.has(b))-Number(tracked.has(a)) ||
      Math.abs(contractInfo(a,symbol,day).strike-spot)-Math.abs(contractInfo(b,symbol,day).strike-spot)).slice(0,100)
      .map(([id,q])=>({id,time:q.t,bid:q.bp,ask:q.ap}));
    const row = (gamma?.data ?? []).filter(r=>Date.parse(r.time)<=observed && observed-Date.parse(r.time)<30*MINUTE && Number.isFinite(numeric(r.gamma_per_one_percent_move_oi)))
      .sort((a,b)=>Date.parse(b.time)-Date.parse(a.time))[0];
    let gex = row ? {time:row.time,net:numeric(row.gamma_per_one_percent_move_oi),source:'Unusual Whales OI GEX'} : null;
    if (!gex) {
      const snapshot = (await history()).find(s=>s.symbol===symbol && Date.parse(s.savedAt)<=observed && Date.parse(s.asOf)<=observed && observed-Date.parse(s.asOf)<30*MINUTE);
      if (snapshot) gex = {time:snapshot.asOf,net:analyzeSnapshot(snapshot,null,observed).total,source:snapshot.source};
    }
    const pool = poolLevel(prints?.data ?? [],symbol,observed);
    const candle = b=>({time:b.t,open:b.o,high:b.h,low:b.l,close:b.c,volume:b.v,vwap:b.vw});
    const repairs = bars.filter(b=>Date.parse(b.t)<nextBar).map(candle);
    const frames = bars.filter(b=>Date.parse(b.t)>=nextBar).map(b=>({
      at:iso(Date.parse(b.t)+MINUTE),receivedAt:iso(observed),closeMinute:end,bar:candle(b),quotes:[]
    }));
    if (repairs.length) frames.at(-1).repairs = repairs;
    // A late start can warm indicators. Only the most recent candle has contemporaneous cross-feed observations.
    Object.assign(frames.at(-1),{at:iso(observed),pool,gex,quotes});
    if (!full) {
      const freshness = gex ? 'Reviewed GEX available.' : 'Awaiting a reviewed GEX snapshot under 30 minutes old.';
      return {frames,status:'Collecting IEX stock candles. ' + freshness};
    }
    return {frames,status:warnings.length ? [...new Set(warnings)].join(' ') : (!gex || !pool || !quotes.length ? 'Collecting candles. Confirmation data is incomplete.' : 'Collecting current market data')};
  }
  async function latestStockPrices(symbols) {
    if (!feedConfig(env).alpaca || !symbols.length) return {};
    const data=await read(ALPACA,'/v2/stocks/trades/latest',{symbols:symbols.join(','),feed:'iex'},'Alpaca');
    const prices={};
    for (const symbol of symbols) {
      const trade=data.trades?.[symbol];
      if (Number.isFinite(trade?.p) && trade.p>0 && Number.isFinite(Date.parse(trade.t))) {
        // Round up to a cent so whole-share estimates stay within their allocation.
        prices[symbol]={cents:Math.ceil(Number((trade.p*100).toFixed(6))),at:trade.t};
      }
    }
    return prices;
  }
  async function calendarSession(start,end,last = false) {
    const days=await read('https://paper-api.alpaca.markets','/v2/calendar',{start,end},'Alpaca');
    return days.map(d=>d.date).filter(d=>d>=start && d<=end).sort().at(last ? -1 : 0) ?? null;
  }
  async function dailyCloses(symbols,date,adjustment,asof) {
    const params={symbols:symbols.join(','),timeframe:'1Day',start:date+'T00:00:00Z',
      end:date+'T23:59:59Z',feed:'sip',adjustment,asof,limit:1000};
    const closes={};
    do {
      const page=await read(ALPACA,'/v2/stocks/bars',params,'Alpaca');
      for (const symbol of symbols) {
        const bar=page.bars?.[symbol]?.find(b=>b.t.slice(0,10)===date);
        if (Number.isFinite(bar?.c) && bar.c>0) closes[symbol]=bar.c;
      }
      params.page_token=page.next_page_token;
    } while (params.page_token);
    return closes;
  }
  return {collect,latestBid,latestStockPrices,firstSession:calendarSession,lastSession:(start,end)=>calendarSession(start,end,true),dailyCloses,configured:()=>feedConfig(env)};
}
