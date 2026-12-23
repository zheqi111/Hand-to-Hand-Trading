// The same chronological engine powers archive replays and forward paper trading.
export const MINUTE = 60000;
const marketClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit'
});
export function marketTime(ms) {
  const [day, clock] = marketClock.format(ms).split(' ');
  const [hour, minute] = clock.split(':').map(Number);
  return {day, minute: hour * 60 + minute};
}
const validPrice = n => Number.isFinite(n) && n > 0;
const stamp = t => typeof t === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(t) ? Date.parse(t) : NaN;
const fresh = (time, now, maxAge) => now >= stamp(time) && now - stamp(time) < maxAge * MINUTE;
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const mean = a => a.reduce((sum, v) => sum + v, 0) / a.length;
export const defaultRules = {stop: 15, target: 25, fee: 0.65, balance: 10000, dailyLoss: 300};
export function rulesFor(input = {}) {
  const rules = {...defaultRules, ...input};
  if (![15, 20].includes(rules.stop) || !validPrice(rules.target) || rules.target > 200 ||
      !Number.isFinite(rules.fee) || rules.fee < 0 || rules.fee > 10) {
    throw new Error('Choose a 15% or 20% stop, a profit target up to 200%, and a fee from $0 to $10.');
  }
  if (!validPrice(rules.balance) || !validPrice(rules.dailyLoss) || rules.dailyLoss > rules.balance) {
    throw new Error('Enter a positive paper balance and a daily loss limit within that balance.');
  }
  return {stop:rules.stop, target:rules.target, fee:rules.fee, balance:rules.balance, dailyLoss:rules.dailyLoss};
}
export function contractInfo(id, symbol, day) {
  const m = /^([A-Z]{1,6})(\d{6})([CP])(\d{8})$/.exec(id);
  if (!m || m[1] !== symbol || +m[4] === 0) return null;
  const expiry = '20' + m[2].slice(0,2) + '-' + m[2].slice(2,4) + '-' + m[2].slice(4);
  const parsed = Date.parse(expiry + 'T00:00:00Z');
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0,10) !== expiry || expiry < day) return null;
  return {side: m[3] === 'C' ? 1 : -1, strike: +m[4] / 1000, expiry};
}
export function validateTape(tape) {
  if (!tape || !/^[A-Z]{1,6}$/.test(tape.symbol) || typeof tape.source !== 'string' ||
      !tape.source.trim() || tape.source.length > 200 || !Array.isArray(tape.frames) ||
      !tape.frames.length || tape.frames.length > 30000) throw new Error('Include a symbol, source, and 1 to 30,000 minute frames.');
  let lastAt = 0, lastBar = 0, lastDay, lastClose;
  for (const [i, f] of tape.frames.entries()) {
    const fail = msg => { throw new Error('Frame ' + (i + 1) + ': ' + msg); };
    const at = stamp(f?.at), b = f?.bar, t = stamp(b?.time);
    if (!Number.isFinite(t) || !Number.isFinite(at) || t % MINUTE || t + MINUTE > at ||
        t <= lastBar || at <= lastAt) fail('use strictly ordered, completed one-minute bars and observation times.');
    const {day, minute} = marketTime(t);
    const end = f.closeMinute ?? 960;
    if (!Number.isInteger(end) || end <= 600 || end > 960 || minute < 570 || minute >= end ||
        marketTime(at).day !== day || (lastDay === day && lastClose !== end)) fail('invalid regular session hours.');
    if (![b.open,b.high,b.low,b.close].every(validPrice) || b.low > Math.min(b.open,b.close) ||
        b.high < Math.max(b.open,b.close) || !Number.isFinite(b.volume) || b.volume < 0 ||
        (b.vwap != null && !validPrice(b.vwap))) fail('invalid OHLC, VWAP or volume.');
    for (const [field,key] of [['gex','net'],['pool','level']]) {
      const obs = f[field];
      if (obs != null && (!Number.isFinite(stamp(obs.time)) || stamp(obs.time) > at ||
          !Number.isFinite(obs[key]) || (field === 'pool' && obs.level <= 0))) fail('invalid or future ' + field + ' observation.');
    }
    if (!Array.isArray(f.quotes) || f.quotes.length > 100) fail('quotes must be an array with at most 100 contracts.');
    const ids = new Set();
    for (const q of f.quotes) {
      if (!q || !contractInfo(q.id,tape.symbol,day) || ids.has(q.id) || !Number.isFinite(stamp(q.time)) ||
          stamp(q.time) > at || !Number.isFinite(q.bid) || q.bid < 0 || !validPrice(q.ask) || q.bid > q.ask) fail('invalid, duplicate or future option quote.');
      ids.add(q.id);
    }
    if (f.repairs != null) {
      if (!Array.isArray(f.repairs) || f.repairs.length > 390) fail('invalid candle repairs.');
      for (const repair of f.repairs) {
        const rt = stamp(repair.time);
        if (!Number.isFinite(rt) || rt % MINUTE || rt >= t || marketTime(rt).day !== day ||
            marketTime(rt).minute < 570 || ![repair.open,repair.high,repair.low,repair.close].every(validPrice) ||
            repair.low > Math.min(repair.open,repair.close) || repair.high < Math.max(repair.open,repair.close) ||
            !Number.isFinite(repair.volume) || repair.volume < 0 || (repair.vwap != null && !validPrice(repair.vwap))) fail('invalid repaired candle.');
      }
    }
    if (f.reviewPremiumTargets != null && typeof f.reviewPremiumTargets !== 'boolean') fail('invalid premium review flag.');
    if (f.entryRiskChecked != null && typeof f.entryRiskChecked !== 'boolean') fail('invalid entry risk policy flag.');
    if (f.entriesPaused != null && typeof f.entriesPaused !== 'boolean') fail('invalid pause state.');
    if (f.cancelBefore != null && (!Number.isFinite(f.cancelBefore) || f.cancelBefore < 0)) fail('invalid pause timestamp.');
    if (f.account && (!Number.isFinite(f.account.capital) || !Number.isFinite(f.account.dayNet) ||
        typeof f.account.locked !== 'boolean')) fail('invalid account checkpoint.');
    lastBar = t; lastAt = at; lastDay = day; lastClose = end;
  }
}
function validateQuoteEvents(tape) {
  const events = tape.quoteEvents ?? [];
  if (!Array.isArray(events) || events.length > 200000) throw new Error('Invalid quote event archive.');
  let previous = 0;
  for (const e of events) {
    const at = stamp(e.at), time = stamp(e.time);
    if (!Number.isFinite(at) || !Number.isFinite(time) || at < previous || time > at ||
        !contractInfo(e.id,tape.symbol,marketTime(at).day) || !validPrice(e.bid) || !validPrice(e.ask) || e.ask < e.bid) {
      throw new Error('Invalid or unordered quote event.');
    }
    previous = at;
  }
  return events;
}
function newDay(day) {
  return {day, bars: [], sumPV: 0, volume: 0, gain: 0, loss: 0,
    opening: 'Pending', bias: 0, style: 'Breakout', review: '', partial: false, gaps: [], recovery: '', missingFrom: null, known: new Map(), consecutive: 0};
}
function indicators(s, b) {
  const prev = s.bars.at(-1), n = s.bars.length;
  if (prev) {
    const delta = b.close - prev.close, up = Math.max(delta,0), down = Math.max(-delta,0);
    s.gain = n <= 14 ? s.gain + up / 14 : (13 * s.gain + up) / 14;
    s.loss = n <= 14 ? s.loss + down / 14 : (13 * s.loss + down) / 14;
  }
  s.sumPV += (b.vwap ?? (b.high + b.low + b.close) / 3) * b.volume;
  s.volume += b.volume;
  s.bars.push(b);
  const rsi = n < 14 ? null : s.loss ? 100 - 100 / (1 + s.gain / s.loss) : s.gain ? 100 : 50;
  const recent = s.bars.slice(-12);
  const path = recent.slice(1).reduce((sum,row,i) => sum + Math.abs(row.close - recent[i].close), 0);
  const move = b.close - recent[0].close;
  return {vwap: s.volume ? s.sumPV / s.volume : null, rsi, efficiency: path ? Math.abs(move) / path : 0,
    side: Math.sign(move), range: mean(recent.map(x => x.high - x.low)), recent};
}
function updateCandles(s, f, expected) {
  const b = f.bar, time = stamp(b.time);
  const gap = time !== expected;
  if (gap) {
    s.partial = true;
    s.recovery = 'Waiting for backfill or a new continuous window.';
    s.gaps.push({detected:f.at, from:new Date(expected).toISOString(), resumed:null});
    s.missingFrom ??= expected;
    s.consecutive = 0;
    s.bars = []; s.sumPV = 0; s.volume = 0; s.gain = 0; s.loss = 0;
  }
  s.consecutive++;
  let repaired = false;
  for (const bar of f.repairs ?? []) {
    const t = stamp(bar.time);
    if (!s.known.has(t)) { s.known.set(t,bar); repaired = true; }
  }
  s.known.set(time,b);
  if (repaired && s.missingFrom != null) {
    let cursor = s.missingFrom;
    while (cursor <= time && s.known.has(cursor)) cursor += MINUTE;
    s.missingFrom = cursor <= time ? cursor : null;
    if (s.missingFrom == null) {
      s.bars = []; s.sumPV = 0; s.volume = 0; s.gain = 0; s.loss = 0;
      for (const [t,bar] of [...s.known].sort((a,b)=>a[0]-b[0])) if (t < time) indicators(s,bar);
      s.consecutive = s.bars.length + 1;
      s.recovery = 'Session indicators rebuilt from recovered candles.';
    }
  }
  const x = indicators(s,b);
  const missingOpen = s.missingFrom != null && marketTime(s.missingFrom).minute < 600;
  const usable = s.missingFrom == null || (!missingOpen && s.consecutive >= 15);
  if (usable && s.gaps.some(g=>!g.resumed)) {
    for (const g of s.gaps) if (!g.resumed) g.resumed = f.at;
    if (s.missingFrom != null) s.recovery = 'Resumed after 15 consecutive candles using VWAP since the gap.';
  }
  return {x,usable,gap,anchor:s.missingFrom == null ? 'Session VWAP' : 'VWAP since gap'};
}
function checkOpen(s, minute, x, history, keepOpening) {
  if (minute < 575) return;
  if (!s.thesis) {
    const first = [...s.known.values()].filter(b=>marketTime(stamp(b.time)).minute < 575)
      .sort((a,b)=>stamp(a.time)-stamp(b.time));
    const onTime = minute === 575 && first.length === 5;
    s.bias = onTime ? Math.sign(first[4].close-first[0].open) : 0;
    const direction = s.bias > 0 ? 'Up' : s.bias < 0 ? 'Down' : 'Undetermined';
    const past = history[direction] ?? {count:0,aligned:0};
    if (past.count >= 5 && past.aligned / past.count < 0.4) s.style = 'Pullback';
    s.thesis = {time:onTime ? s.observed : null, direction, style:s.style, priorDays:past.count,
      priorAligned:past.aligned, open:onTime ? first[0].open : null, close:onTime ? first[4].close : null,
      invalidation:'At 10:00 ET the opening move and price versus VWAP must agree with the initial direction, with efficiency at least 0.35.'};
  }
  if (minute < 600 || s.opening !== 'Pending') return;
  const opening = s.bars.filter(b=>marketTime(stamp(b.time)).minute < 600);
  if (opening.length !== 30 || minute !== 600 || !s.thesis.time || x.vwap == null) {
    s.opening = 'Incomplete'; s.style = keepOpening ? s.thesis.style : 'Pullback';
    s.review = 'Opening evidence was incomplete. Wait for a confirmed continuation.'; return;
  }
  const end = opening.at(-1).close, side = Math.sign(end-opening[0].open);
  const aligned = Boolean(s.bias && side === s.bias && side === Math.sign(end-x.vwap) && x.efficiency >= 0.35);
  s.decision = {time:s.observed, close:end, vwap:x.vwap, efficiency:x.efficiency, aligned};
  if (s.bias) {
    const record = history[s.thesis.direction] ??= {count:0,aligned:0};
    record.count++; if (aligned) record.aligned++;
  }
  s.opening = aligned ? 'Aligned' : x.efficiency < 0.32 || !side ? 'Stand aside' : 'Switched';
  if (!keepOpening) s.style = aligned ? s.thesis.style : s.opening === 'Stand aside' ? 'Stand aside' : 'Pullback';
  s.review = aligned ? 'The opening move held its direction and VWAP confirmation.' :
    s.opening === 'Stand aside' ? 'Choppy opening. Stand aside for the rest of this session.' :
    'The opening thesis failed. Require a pullback and resumption.';
}
export function priceSetup(style, b, x) {
  if (style === 'Stand aside') return {label:'Wait',why:'The opening review suspended entries for this session.'};
  const side = x.side;
  const ready = x.rsi !== null && x.vwap !== null && side &&
    side * (b.close - x.vwap) > 0 && side * (x.rsi - 50) >= 3 && x.efficiency >= 0.32;
  if (!ready) return {label:'Wait', why:'Price, VWAP and RSI do not confirm a sustained direction.'};
  const prior = x.recent.slice(0,-1), last = prior.at(-1);
  const impulse = side * (b.close - last.close) > 0;
  const boundary = side > 0 ? Math.max(...prior.slice(-5).map(v=>v.high)) : Math.min(...prior.slice(-5).map(v=>v.low));
  const breakout = impulse && side * (b.close - boundary) >= 0;
  const retraced = prior.slice(-5).some((v,i,arr) => i > 0 && side * (v.close - arr[i-1].close) < 0);
  const pullback = impulse && retraced && side * (b.close - (side > 0 ? last.high : last.low)) >= 0;
  const strategy = style === 'Pullback' ? (pullback ? 'Pullback' : null) : breakout ? 'Breakout' : pullback ? 'Pullback' : null;
  const possible = why => ({label:'Potential',side,why});
  if (!strategy) return possible('Trend detected. Waiting for the required breakout or pullback confirmation.');
  return {label:'Confirmed',strategy,side};
}
function setup(s, f, x, model, adaptive) {
  const candidate = priceSetup(s.style, f.bar, x);
  if (candidate.label !== 'Confirmed') return candidate;
  const {strategy,side} = candidate, at = stamp(f.at), b = f.bar;
  const possible = why => ({label:'Potential',side,why});
  if (!f.gex || !fresh(f.gex.time,at,30) || !f.pool || !fresh(f.pool.time,at,5)) return possible('Fresh GEX and recent dark-pool prints are required for entry.');
  if (side * (b.close - f.pool.level) < 0) return possible('Price is on the other side of the recent dark-pool volume-weighted level.');
  const regime = f.gex.net < 0 ? 'negative' : f.gex.net > 0 ? 'positive' : 'flat';
  const key = [strategy,side === 1 ? 'call' : 'put',regime].join(' / ');
  const history = model[key] || {count:0, reward:0};
  const adjustment = adaptive ? clamp(history.reward / (history.count + 5), -0.12, 0.12) : 0;
  const threshold = (regime === 'positive' && strategy === 'Breakout' ? 0.64 : 0.54) - adjustment;
  const score = 0.65 * x.efficiency + 0.35 * Math.min(1,Math.abs(x.rsi - 50) / 32);
  if (score < threshold) return possible('Trend strength is below the threshold for this setup and GEX regime.');
  return {label:'Good setup', side, key, strategy, score, threshold, why:strategy + ' confirmed by price, RSI, VWAP and the dark-pool level.'};
}
// Compare the proposed exit bid to bids actually observed on this exact contract.
function premiumReview(s,x,frame,quote,requested) {
  const minutesLeft=s.end-marketTime(stamp(frame.at)).minute;
  const volumeBars=s.bars.slice(-21,-1);
  if (s.missingFrom!=null || volumeBars.length<20 || minutesLeft<20 || !quote) return null;
  const averageVolume=mean(volumeBars.map(b=>b.volume));
  if (averageVolume<=0) return null;
  const relativeVolume=frame.bar.volume/averageVolume;
  if (relativeVolume<1.15 || x.efficiency<0.55) return null;
  const bids=s.quoteWindow.map(row=>row.get(quote.id));
  // A missing minute or repeated exchange timestamp cannot confirm a rebound.
  const last=bids.at(-1),previous=bids.at(-2);
  if (!last || !previous || !(previous.bid<last.bid && last.bid<quote.bid) ||
      !(previous.time<last.time && last.time<stamp(quote.time))) return null;
  const earlier=bids.slice(0,-2).filter(Boolean);
  const distinct=new Map(earlier.map(q=>[q.time,q.bid]));
  const history=[...distinct.values()];
  for (const pct of [...new Set([Math.max(100,requested),Math.max(50,requested)])]) {
    const stretch=pct>=100, thresholdBid=Math.ceil(quote.ask*(100+pct)-1e-8)/100;
    if (history.length<(stretch?20:10) || minutesLeft<(stretch?40:20) ||
        relativeVolume<(stretch?1.5:1.15) || x.efficiency<(stretch?0.7:0.55)) continue;
    const touches=history.filter(bid=>bid>=thresholdBid).length;
    if (touches>=(stretch?3:2)) return {pct,contract:quote.id,ask:quote.ask,thresholdBid,minutesLeft,
      relativeVolume,efficiency:x.efficiency,samples:history.length,touches,priorHighBid:Math.max(...history)};
  }
  return null;
}
function plannedLoss(q,rules) {
  const premiumLoss=Math.max(q.ask*rules.stop/100,q.ask-q.bid)*100;
  return Math.ceil((premiumLoss+2*rules.fee)*100-1e-8)/100;
}
function entryBlock(q,equity,budget,rules,checkRisk) {
  if (q.ask*100+rules.fee>equity+1e-8) return 'Paper buying power is below the entry cost.';
  if (checkRisk && plannedLoss(q,rules)>budget+1e-8) return 'Planned loss including fees exceeds the available daily loss budget.';
  return null;
}
export const currentSpread = 0.15, wideSpread = 0.20;
function withinSpread(q,cap) {
  return q.ask-q.bid <= q.ask*cap+1e-10;
}
function entryQuotes(f, symbol, day, side, at, cap) {
  return f.quotes.filter(q => contractInfo(q.id,symbol,day).side === side && q.bid > 0 &&
    fresh(q.time,at,1) && withinSpread(q,cap))
    .sort((a,b) => Math.abs(contractInfo(a.id,symbol,day).strike - f.bar.close) - Math.abs(contractInfo(b.id,symbol,day).strike - f.bar.close) || a.id.localeCompare(b.id));
}
export function simulate(tape, settings = {}, seed = {}, adaptive = true, learn = true, options = {}) {
  validateTape(tape);
  if (!seed || typeof seed !== 'object' || Array.isArray(seed) || Object.keys(seed).length > 12 ||
      Object.entries(seed).some(([key,s])=> !/^(Breakout|Pullback) \/ (call|put) \/ (positive|negative|flat)$/.test(key) ||
        !Number.isSafeInteger(s?.count) || s.count < 0 || !Number.isFinite(s.reward) || Math.abs(s.reward) > s.count * 0.5)) {
    throw new Error('Invalid opening learning history.');
  }
  const spreadCap=options.spreadCap ?? (options.tightSpread ? 0.08 : currentSpread);
  if (![0.08,currentSpread,wideSpread].includes(spreadCap)) throw new Error('Unsupported paper spread cap.');
  const rules = rulesFor(settings), model = structuredClone(seed);
  const openingHistory = structuredClone(options.openingSeed ?? tape.openingSeed ?? {});
  for (const [key,v] of Object.entries(openingHistory)) {
    if (!['Up','Down'].includes(key) || !Number.isSafeInteger(v?.count) || !Number.isSafeInteger(v.aligned) ||
        v.aligned < 0 || v.count < v.aligned) throw new Error('Invalid opening history.');
  }
  const legacy=options.continueRecorded ? tape.legacyCheckpoint : null;
  const recordedLabels=new Map();
  if(legacy) {
    for(const t of legacy.trades) {
      recordedLabels.set(t.entrySeenAt,'Paper entry');recordedLabels.set(t.exitSeenAt,t.reason);
    }
    if(legacy.position) recordedLabels.set(legacy.position.entrySeenAt,'Paper entry');
  }
  const events = validateQuoteEvents(tape);
  const trades = [], days = [], points = [], unresolved = [], cancellations = [];
  let s, pending, position, previousTime, cooldown = 0, net = 0, peak = 0, drawdown = 0, eventIndex = 0;
  let external = {capital:rules.balance,dayNet:0,locked:false}, reserved = 0, dayStart = 0;
  const initialCapital = options.initialCapital ?? rules.balance;
  let equity = initialCapital, exposure = 0;
  function markAccount() {
    exposure = position ? (position.lastBid-position.entry)*100-2*rules.fee : 0;
    equity = external.capital + net - reserved + exposure;
    const localValue = net - reserved + exposure;
    peak = Math.max(peak,localValue); drawdown = Math.max(drawdown,peak-localValue);
    s.dailyPnl = external.dayNet + net-dayStart + exposure;
    if (external.locked || s.dailyPnl <= -rules.dailyLoss) s.locked = true;
  }
  function observeQuote(q, observedAt, trendExit=false) {
    if (!position || !q || q.id !== position.id || !fresh(q.time,stamp(observedAt),1) ||
        q.bid <= 0 || stamp(q.time) <= stamp(position.entrySeenAt) ||
        stamp(q.time) <= stamp(position.lastBidTime)) return null;
    const at = stamp(observedAt);
    position.lastBid = q.bid; position.lastBidTime = q.time;
    markAccount();
    let reason;
    if (q.bid <= position.stopBid + 1e-9) reason = 'Stop loss';
    else if (q.bid >= position.targetBid - 1e-9) reason = 'Take profit';
    else if (s.locked) reason = 'Daily loss limit';
    else if (marketTime(at).minute >= s.end-2) reason = 'Session exit';
    else if (trendExit) reason = 'Trend exit';
    if (!reason) return null;
    const pnl = Math.round(((q.bid-position.entry)*100-2*rules.fee)*100)/100;
    const trade = {...position,exit:q.bid,exitTime:q.time,exitSeenAt:observedAt,reason,pnl,returnPct:pnl/position.entry};
    trades.push(trade); net += pnl;
    if (learn) {
      const stats = model[position.key] ??= {count:0,reward:0};
      stats.count++; stats.reward += clamp(trade.returnPct/100,-0.5,0.5);
    }
    position = null; cooldown = at + 2*MINUTE; markAccount();
    return reason;
  }
  function consumeEvents(before) {
    while (eventIndex < events.length && stamp(events[eventIndex].at) <= before) {
      const e = events[eventIndex++];
      if (s && marketTime(stamp(e.at)).day === s.day && marketTime(stamp(e.at)).minute < s.end) observeQuote(e,e.at);
    }
  }
  for (const f of tape.frames) {
    const at = stamp(f.at), barTime = stamp(f.bar.time), clock = marketTime(barTime), minute = clock.minute+1;
    consumeEvents(at);
    if (!s || clock.day !== s.day) {
      if (position) {
        unresolved.push({...position,why:'No closing bid. Premium remains reserved.'});
        reserved += position.entry*100 + rules.fee;
      }
      s = newDay(clock.day); s.quoteWindow=[]; days.push(s); s.locked = false; dayStart = net;
      position = null; pending = null; cooldown = 0;
      previousTime = barTime - (clock.minute-570+1)*MINUTE;
      external = {capital:initialCapital,dayNet:0,locked:false};
    }
    if (f.account && options.useAccount !== false) external = f.account;
    s.observed = f.at; s.end = f.closeMinute ?? 960;
    const {x,usable,gap,anchor} = updateCandles(s,f,previousTime+MINUTE);
    previousTime = barTime;
    checkOpen(s,minute,x,openingHistory,options.keepOpening);
    if (legacy?.position && at>=stamp(legacy.position.entrySeenAt) && at<=stamp(legacy.through)) {
      const q=f.quotes.find(q=>q.id===legacy.position.id && q.bid>0 && fresh(q.time,at,1));
      if(q)s.lastLegacyQuote=q;
    }
    markAccount();
    // Replay may evaluate today's policy. Continued journals preserve each recorded decision.
    const checkRisk=!options.continueRecorded || f.entryRiskChecked===true;
    const budget=Math.max(0,Math.min(rules.dailyLoss,rules.dailyLoss+s.dailyPnl));
    const reviewTargets=!options.continueRecorded || f.reviewPremiumTargets===true;
    const requiresReview=reviewTargets && rules.target>=50;
    let review=null;
    if (gap) s.quoteWindow=[];
    let signal = setup(s,f,x,model,adaptive);
    const barFresh = at-(barTime+MINUTE) < MINUTE && marketTime(at).minute < s.end;
    if (!usable || !barFresh || !f.bar.volume || minute >= s.end-5) {
      signal = {label:'Wait',why:!usable ? 'Recovering missing candles before new entries.' : 'Outside the current candle entry window.'};
    }
    if (f.entriesPaused || s.locked) signal = {label:'Wait',why:s.locked ? 'Daily loss limit reached. New entries are locked.' : 'New entries are paused.'};
    if (legacy && at<=stamp(legacy.through)) {
      signal={label:recordedLabels.get(f.at)??'Archived',why:'Execution recorded by the previous engine.'};
      if (at===stamp(legacy.through)) {
        Object.assign(model,structuredClone(legacy.model));
        trades.push(...structuredClone(legacy.trades));
        net=legacy.summary.net; drawdown=legacy.summary.drawdown;
        peak=Math.max(0,net);
        pending=undefined;
        if (legacy.position) {
          position=structuredClone(legacy.position);
          const last=s.lastLegacyQuote;
          position.lastBid=last?.bid??position.entry;
          position.lastBidTime=last?.time??position.entryTime;
        }
      }
    } else if (position) {
      const quote = f.quotes.find(q=>q.id === position.id);
      const trendExit = x.vwap != null && x.rsi != null && position.side*(f.bar.close-x.vwap)<0 && position.side*(x.rsi-50)<-3;
      const reason = observeQuote(quote,f.at,trendExit);
      signal = {label:reason ?? 'Holding',why:reason ? reason+' at the observed bid.' : 'Tracking the held contract bid.'};
    } else if (pending) {
      const q = f.quotes.find(q=>q.id === pending.id);
      let reject;
      if (gap || f.cancelBefore >= pending.decided) reject = 'A candle gap or operator pause interrupted this decision.';
      else if (signal.label !== 'Good setup') reject = signal.why;
      else if (signal.key !== pending.key) reject = 'Strategy, direction or GEX regime changed before entry.';
      else if (!q || !fresh(q.time,at,1) || q.bid <= 0 || !withinSpread(q,spreadCap) ||
          stamp(q.time)<=pending.decided || at-pending.decided >= 2*MINUTE) reject = 'No eligible next quote for the selected contract.';
      else {
        reject=entryBlock(q,equity,budget,rules,checkRisk);
        if (!reject && reviewTargets) review=premiumReview(s,x,f,q,rules.target);
        if (!reject && requiresReview && (!pending.review || !review)) reject='Premium target evidence did not confirm at both quotes.';
      }
      if (reject) {
        cancellations.push({...pending,time:f.at,reason:reject});
        signal = {label:'Potential',why:'Entry cancelled. '+reject};
      } else {
        position = {...pending,...(reviewTargets?{review}:{}),entry:q.ask,entryTime:q.time,entrySeenAt:f.at,threshold:signal.threshold,
          score:signal.score,...(checkRisk?{plannedLoss:plannedLoss(q,rules),riskBudget:budget}:{}),stopBid:q.ask*(1-rules.stop/100),targetBid:q.ask*(1+rules.target/100),lastBid:q.bid,lastBidTime:q.time};
        signal = {label:'Paper entry',why:'Full setup reconfirmed at the next eligible ask.'};
      }
      pending = null;
    } else if (signal.label === 'Good setup') {
      const quotes=entryQuotes(f,tape.symbol,s.day,signal.side,at,spreadCap);
      const affordable=checkRisk?quotes.filter(q=>!entryBlock(q,equity,budget,rules,true)):quotes;
      let q=affordable[0];
      if (at>=cooldown && q && reviewTargets) {
        if (requiresReview) {
          q=affordable.find(candidate=>{
            review=premiumReview(s,x,f,candidate,rules.target);
            return review!==null;
          });
        } else review=premiumReview(s,x,f,q,rules.target);
      }
      const unavailable=!quotes.length ? 'Waiting for a liquid quote.' : at<cooldown ? 'Post-exit cooldown.' :
        !affordable.length ? entryBlock(quotes[0],equity,budget,rules,checkRisk) :
        !q ? 'Premium target needs stronger trend, volume, a rising contract bid and prior bids at the target.' : null;
      if (unavailable) {
        signal={label:'Potential',why:unavailable};
      } else pending = {id:q.id,...(review?{review}:{}),side:signal.side,strategy:signal.strategy,key:signal.key,decided:at,threshold:signal.threshold};
    }
    markAccount();
    const quoteMinute=new Map();
    for (const q of f.quotes) if (q.bid>0 && fresh(q.time,at,1) && barFresh)
      quoteMinute.set(q.id,{bid:q.bid,time:stamp(q.time)});
    s.quoteWindow.push(quoteMinute);
    if (s.quoteWindow.length>30) s.quoteWindow.shift();
    // Capture only information already available at this minute for the desk and sizing tool.
    const priorBars=s.bars.slice(-21,-1);
    const normalVolume=priorBars.length>=5 ? mean(priorBars.map(b=>b.volume)) : 0;
    const active=position ?? pending;
    const stats=active ? model[active.key] : null;
    const desk={direction:x.side,range:x.range/f.bar.close,
      volumeRatio:normalVolume ? f.bar.volume/normalVolume : null,
      equity,dailyPnl:s.dailyPnl,cash:external.capital+net-reserved-(position ? position.entry*100+rules.fee : 0),
      id:active?.id,entry:position?.entry,key:active?.key,threshold:active?.threshold,
      priorCount:stats?.count??0,priorReward:stats?.reward??0};
    points.push({desk,...(review?{review}:{}),time:f.bar.time,observedAt:f.at,close:f.bar.close,rsi:x.rsi,vwap:x.vwap,anchor,label:signal.label,why:signal.why,
      trendEfficiency:x.efficiency,stockPattern:priceSetup(s.style,f.bar,x).strategy,
      stockSetups:(tape.symbol==='SPY' && minute>=600 && minute<630 && usable && barFresh && f.bar.volume>0) ?
        Object.fromEntries(['Breakout','Pullback'].map(style=>{
          const setup=priceSetup(style,f.bar,x);
          return [style,setup.label==='Confirmed'?setup.side:0];
        })) : null,
      side:signal.side??position?.side??0,opening:s.opening,style:s.style,recovery:s.recovery,locked:s.locked,
      gex:f.gex && fresh(f.gex.time,at,30) ? f.gex.net : null,pool:f.pool && fresh(f.pool.time,at,5) ? f.pool.level : null});
  }
  consumeEvents(Infinity);
  const wins = trades.filter(t=>t.pnl>0).length;
  const cash = external.capital + net-reserved-(position ? position.entry*100+rules.fee : 0);
  return {points,trades,model,openingHistory,position,pending,unresolved,cancellations,rules,
    account:{equity,cash,dailyPnl:s.dailyPnl,locked:s.locked,reserved},
    days:days.map(d=>({day:d.day,opening:d.opening,review:d.review,style:d.style,thesis:d.thesis,decision:d.decision,
      partial:d.partial,gaps:d.gaps,recovery:d.recovery,missingFrom:d.missingFrom,locked:d.locked})),
    summary:{count:trades.length,wins,winRate:trades.length?wins/trades.length:null,net:Math.round(net*100)/100,
      expectancy:trades.length?net/trades.length:null,drawdown:Math.round(drawdown*100)/100}};
}

// Score each day with weights frozen at its open, then update memory for the next day.
export function walkForward(tape, rules, seed = {}) {
  validateTape(tape);
  const sessions = new Map();
  for (const frame of tape.frames) {
    const {day} = marketTime(stamp(frame.bar.time));
    if (!sessions.has(day)) sessions.set(day,[]);
    sessions.get(day).push(frame);
  }
  const rows = [];
  let model = seed, history = tape.openingSeed ?? {};
  let adaptiveCapital = rulesFor(rules).balance, fixedCapital = adaptiveCapital;
  for (const [day,frames] of sessions) {
    const slice = {symbol:tape.symbol,source:tape.source,frames,openingSeed:history,
      quoteEvents:(tape.quoteEvents??[]).filter(e=>marketTime(stamp(e.at)).day===day)};
    const prior = Object.values(model).reduce((n,item)=>n+item.count,0);
    const comparable={...slice,quoteEvents:[]};
    const frozen = simulate(comparable,rules,model,true,false,{initialCapital:adaptiveCapital});
    const fixed = simulate(comparable,rules,{},false,false,{initialCapital:fixedCapital});
    const original = simulate(comparable,rules,model,true,false,{keepOpening:true,initialCapital:adaptiveCapital});
    rows.push({day,prior,trained:prior>0,frozen:frozen.summary,fixed:fixed.summary,
      keepOpening:original.summary,opening:frozen.days[0],
      openAtEnd:Boolean(frozen.position),fixedOpenAtEnd:Boolean(fixed.position)});
    const trained = simulate(slice,rules,model,true,true,{initialCapital:adaptiveCapital});
    model = trained.model; history = trained.openingHistory;
    adaptiveCapital = frozen.account.cash; fixedCapital = fixed.account.cash;
  }
  return rows;
}

// Compare both policies using the same recorded contract universe and minute observations.
// Held-contract-only intraminute data is reported in the execution journal separately.
export function sessionScore(tape,rules=tape.rules,seed=tape.seed??{},options={}) {
  const common = {...tape,quoteEvents:[]};
  const variants = [
    ['Adaptive',simulate(common,rules,seed,true,false,options)],
    ['Fixed',simulate(common,rules,{},false,false,options)]
  ];
  const rows = [];
  for (const [policy,r] of variants) {
    const groups = new Map();
    const bucket = (dimension,value) => {
      const key = dimension+'|'+value;
      if (!groups.has(key)) groups.set(key,{dimension,value,count:0,wins:0,net:0,drawdown:0,peak:0});
      return groups.get(key);
    };
    for (const trade of r.trades) {
      const minute = marketTime(stamp(trade.entrySeenAt)).minute;
      const period = minute<600 ? 'First 30 minutes' : minute<720 ? '10:00 to noon' : minute<840 ? 'Noon to 14:00' : 'After 14:00';
      for (const group of [bucket('Setup',trade.strategy),bucket('Entry time ET',period),bucket('GEX',trade.key.split(' / ')[2])]) {
        group.count++; group.wins+=Number(trade.pnl>0); group.net+=trade.pnl;
        group.peak=Math.max(group.peak,group.net); group.drawdown=Math.max(group.drawdown,group.peak-group.net);
      }
    }
    const last = tape.frames.at(-1).at;
    const open = Number(Boolean(r.position));
    const unpriced = r.unresolved.length + Number(Boolean(r.position && !fresh(r.position.lastBidTime,stamp(last),1)));
    const tag = {policy,symbol:tape.symbol,day:r.days[0].day,rules:r.rules};
    rows.push({...tag,dimension:'Session',value:'All setups',...r.summary,open,unpriced});
    for (const g of groups.values()) rows.push({...tag,dimension:g.dimension,value:g.value,count:g.count,
      wins:g.wins,net:g.net,expectancy:g.net/g.count,drawdown:g.drawdown,open:null,unpriced:null});
  }
  return rows;
}
