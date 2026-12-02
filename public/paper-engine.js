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
export const defaultRules = {stop: 15, target: 25, fee: 0.65};
export function rulesFor(input = {}) {
  const rules = {...defaultRules, ...input};
  if (![15, 20].includes(rules.stop) || !validPrice(rules.target) || rules.target > 200 ||
      !Number.isFinite(rules.fee) || rules.fee < 0 || rules.fee > 10) {
    throw new Error('Choose a 15% or 20% stop, a profit target up to 200%, and a fee from $0 to $10.');
  }
  return {stop: rules.stop, target: rules.target, fee: rules.fee};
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
    lastBar = t; lastAt = at; lastDay = day; lastClose = end;
  }
}
function newDay(day) {
  return {day, bars: [], sumPV: 0, volume: 0, gain: 0, loss: 0,
    opening: 'Pending', bias: 0, style: 'Breakout', review: '', partial: false};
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
function checkOpen(s, minute, x) {
  if (minute < 575) return;
  if (!s.initialSet) {
    s.initialSet = true;
    const first = s.bars.filter(b => marketTime(stamp(b.time)).minute < 575);
    if (first.length === 5) s.bias = Math.sign(first.at(-1).close - first[0].open);
  }
  if (minute < 600 || s.opening !== 'Pending') return;
  const opening = s.bars.filter(b => marketTime(stamp(b.time)).minute < 600);
  if (opening.length !== 30 || minute !== 600) {
    s.opening = 'Incomplete'; s.style = 'Pullback';
    s.review = 'Opening candles are missing. Require a confirmed pullback.'; return;
  }
  const end = opening.at(-1).close;
  const side = Math.sign(end - opening[0].open);
  const aligned = s.bias && side === s.bias && side === Math.sign(end - x.vwap) && x.efficiency >= 0.35;
  s.opening = aligned ? 'Aligned' : 'Switched';
  s.style = aligned ? 'Breakout' : 'Pullback';
  s.review = aligned ? 'Opening direction held through the 30-minute check.' :
    'The opening thesis failed confirmation. Wait for a pullback and resumption in the prevailing trend.';
}
function setup(s, f, x, model, adaptive) {
  const b = f.bar, at = stamp(f.at), side = x.side;
  const ready = x.rsi !== null && x.vwap !== null && side &&
    side * (b.close - x.vwap) > 0 && side * (x.rsi - 50) >= 3 && x.efficiency >= 0.32;
  if (!ready) return {label:'Wait', why:'Price, VWAP and RSI do not confirm a sustained direction.'};
  const prior = x.recent.slice(0,-1), last = prior.at(-1);
  const impulse = side * (b.close - last.close) > 0;
  const boundary = side > 0 ? Math.max(...prior.slice(-5).map(v=>v.high)) : Math.min(...prior.slice(-5).map(v=>v.low));
  const breakout = impulse && side * (b.close - boundary) >= 0;
  const retraced = prior.slice(-5).some((v,i,arr) => i > 0 && side * (v.close - arr[i-1].close) < 0);
  const pullback = impulse && retraced && side * (b.close - (side > 0 ? last.high : last.low)) >= 0;
  const strategy = s.style === 'Pullback' ? (pullback ? 'Pullback' : null) : breakout ? 'Breakout' : pullback ? 'Pullback' : null;
  const possible = why => ({label:'Potential',side,why});
  if (!strategy) return possible('Trend detected. Waiting for the required breakout or pullback confirmation.');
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
function entryQuote(f, symbol, day, side, at) {
  return f.quotes.filter(q => contractInfo(q.id,symbol,day).side === side && q.bid > 0 &&
    fresh(q.time,at,1) && (q.ask - q.bid) / q.ask <= 0.15)
    .sort((a,b) => Math.abs(contractInfo(a.id,symbol,day).strike - f.bar.close) - Math.abs(contractInfo(b.id,symbol,day).strike - f.bar.close) || a.id.localeCompare(b.id))[0];
}
export function simulate(tape, settings = {}, seed = {}, adaptive = true, learn = true) {
  validateTape(tape);
  if (!seed || typeof seed !== 'object' || Array.isArray(seed) || Object.keys(seed).length > 12 ||
      Object.entries(seed).some(([key,s])=> !/^(Breakout|Pullback) \/ (call|put) \/ (positive|negative|flat)$/.test(key) ||
        !Number.isSafeInteger(s?.count) || s.count < 0 || !Number.isFinite(s.reward) || Math.abs(s.reward) > s.count * 0.5)) {
    throw new Error('Invalid opening learning history.');
  }
  const rules = rulesFor(settings), model = structuredClone(seed);
  const trades = [], days = [], points = [], unresolved = [];
  let s, pending, position, previousTime = 0, cooldown = 0, net = 0, peak = 0, drawdown = 0;
  for (const f of tape.frames) {
    const at = stamp(f.at), barTime = stamp(f.bar.time), clock = marketTime(barTime), minute = clock.minute + 1;
    const end = f.closeMinute ?? 960;
    if (!s || clock.day !== s.day) {
      if (position) unresolved.push({...position,why:'Session ended without a fresh closing bid.'});
      s = newDay(clock.day); days.push(s); position = null; pending = null; cooldown = 0;
    }
    if (previousTime && barTime - previousTime !== MINUTE && s.bars.length) {
      pending = null; s.partial = true;
    }
    if (!s.bars.length && clock.minute !== 570) s.partial = true;
    previousTime = barTime;
    const x = indicators(s,f.bar);
    checkOpen(s,minute,x);
    const quoteFor = id => f.quotes.find(q=>q.id === id && q.bid > 0 && fresh(q.time,at,1));
    const barFresh = at - (barTime + MINUTE) < MINUTE && marketTime(at).minute < end;
    const contiguous = x.recent.length === 12 && barTime - stamp(x.recent[0].time) === 11*MINUTE;
    let signal = setup(s,f,x,model,adaptive);
    if (s.partial || !contiguous || !barFresh || !f.bar.volume || minute >= end - 5) {
      signal = {label:'Wait',why:s.partial ? 'Incomplete session candles. New entries are paused.' : 'Waiting for current continuous candles in the entry window.'};
    }
    if (position) {
      const q = quoteFor(position.id);
      const ret = q ? (q.bid - position.entry) / position.entry : null;
      let exit;
      if (ret !== null && ret <= -rules.stop/100 + 1e-10) exit = 'Stop loss';
      else if (ret !== null && ret >= rules.target/100 - 1e-10) exit = 'Take profit';
      else if (minute >= end - 2) exit = 'Session exit';
      else if (x.vwap != null && position.side * (f.bar.close - x.vwap) < 0 && position.side * (x.rsi - 50) < -3) exit = 'Trend exit';
      signal = {label:'Holding',why:q ? 'Monitoring the contract bid and the underlying trend.' : 'Awaiting a current quote for the held contract.'};
      if (exit && q && stamp(q.time) > stamp(position.entrySeenAt)) {
        const pnl = Math.round(((q.bid-position.entry)*100 - 2*rules.fee)*100)/100;
        const trade = {...position,exit:q.bid,exitTime:q.time,exitSeenAt:f.at,reason:exit,pnl,returnPct:100*pnl/(position.entry*100)};
        trades.push(trade); net += pnl;
        if (learn) {
          const stats = model[position.key] ??= {count:0,reward:0};
          stats.count++; stats.reward += clamp(trade.returnPct/100,-0.5,0.5);
        }
        signal = {label:exit,why:exit + ' at the observed bid.'};
        position = null; cooldown = at + 2*MINUTE;
      }
    } else if (pending) {
      const q = quoteFor(pending.id);
      const confirmed = barFresh && contiguous && !s.partial && minute < end - 5 &&
        f.bar.volume > 0 && x.side === pending.side && x.side * (f.bar.close - x.vwap) > 0 &&
        f.gex && fresh(f.gex.time,at,30) && f.pool && fresh(f.pool.time,at,5) &&
        x.side * (f.bar.close-f.pool.level) >= 0 && (s.style !== 'Pullback' || pending.strategy === 'Pullback');
      if (confirmed && q && (q.ask-q.bid)/q.ask <= 0.15 && stamp(q.time) > pending.decided && at - pending.decided < 2*MINUTE) {
        position = {...pending, entry:q.ask, entryTime:q.time, entrySeenAt:f.at, stopBid:q.ask*(1-rules.stop/100), targetBid:q.ask*(1+rules.target/100)};
        signal = {label:'Paper entry',why:'Filled one paper contract at the next observed ask.'};
      } else signal = {label:'Potential',why:'The next quote or setup did not confirm. Entry cancelled.'};
      pending = null;
    } else if (signal.label === 'Good setup') {
      const q = entryQuote(f,tape.symbol,s.day,signal.side,at);
      if (!q || at < cooldown) signal = {label:'Potential',why:q ? 'Post-exit cooldown.' : 'Waiting for a fresh, liquid option quote.'};
      else pending = {id:q.id,side:signal.side,strategy:signal.strategy,key:signal.key,decided:at,threshold:signal.threshold};
    }
    const mark = position && quoteFor(position.id);
    const equity = net + (mark ? (mark.bid-position.entry)*100-2*rules.fee : 0);
    if (!position || mark) {peak = Math.max(peak,equity); drawdown = Math.max(drawdown,peak-equity);}
    points.push({time:f.bar.time,observedAt:f.at,close:f.bar.close,rsi:x.rsi,vwap:x.vwap,label:signal.label,why:signal.why,side:signal.side??position?.side??0,
      opening:s.opening,style:s.style,gex:f.gex && fresh(f.gex.time,at,30) ? f.gex.net : null,pool:f.pool && fresh(f.pool.time,at,5) ? f.pool.level : null});
  }
  const wins = trades.filter(t=>t.pnl>0).length;
  return {points,trades,model,position,pending,unresolved,rules,days:days.map(d=>({day:d.day,opening:d.opening,review:d.review,style:d.style,partial:d.partial})),
    summary:{count:trades.length,wins,winRate:trades.length?wins/trades.length:null,net:Math.round(net*100)/100,drawdown:Math.round(drawdown*100)/100}};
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
  let model = seed;
  for (const [day, frames] of sessions) {
    const slice = {symbol:tape.symbol,source:tape.source,frames};
    const prior = Object.values(model).reduce((n, item)=>n+item.count,0);
    const frozen = simulate(slice,rules,model,true,false);
    const fixed = simulate(slice,rules,{},false,false);
    rows.push({day,prior,trained:prior>0,frozen:frozen.summary,fixed:fixed.summary,
      openAtEnd:Boolean(frozen.position),fixedOpenAtEnd:Boolean(fixed.position)});
    model = simulate(slice,rules,model).model;
  }
  return rows;
}
