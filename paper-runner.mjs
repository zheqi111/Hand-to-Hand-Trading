import {mkdir, readFile, readdir, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {memberSession,forwardRecord} from './forward-record.mjs';
import {openingStudy} from './public/opening-study.js';
import {randomUUID} from 'node:crypto';
import {makeFeed} from './paper-feed.mjs';
import {snapshot,universe,checkEvent,inWindow} from './public/agent-desk.js';
import {connectQuotes} from './paper-stream.mjs';
import {marketTime, rulesFor, simulate, sessionScore, wideSpread} from './public/paper-engine.js';

async function read(path) {
  try {return JSON.parse(await readFile(path,'utf8'));}
  catch (error) {if (error.code === 'ENOENT') return null; throw error;}
}
async function save(path, data) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  await writeFile(temporary,JSON.stringify(data));
  await rename(temporary,path);
}
const validId = id => /^(SPY|QQQ)-(iex-)?\d{4}-\d{2}-\d{2}$/.test(id);
const sessionId = (symbol, day, stocksOnly) => symbol + (stocksOnly ? '-iex-' : '-') + day;
const isStockSession = id => id.includes('-iex-');
export function paperRunner(root, history, {feed = makeFeed(), now = Date.now, subscribe = connectQuotes} = {}) {
  const dir = join(root,'paper'), controlPath = join(dir,'control.json');
  let timer, queue = Promise.resolve(), status = 'Stopped', lastCheck = null, backoff = 0;
  let watch=null, quoteTimer, flushTimer, collecting=false, quoteBusy=false, generation=0, stopped=false;
  const quoteBuffer=[];
  let quoteStatus='No open position';
  const scoreCache=new Map(), memberCache=new Map();
  let config = {enabled:false,symbol:'SPY',rules:rulesFor()};
  const ready = (async()=>{await mkdir(dir,{recursive:true}); config = await read(controlPath) ?? config;})();
  const serial = work => {const next = queue.then(()=>ready).then(work); queue = next.catch(()=>{}); return next;};
  const ids = async()=> (await readdir(dir)).filter(n=>n.endsWith('.json') && validId(n.slice(0,-5))).map(n=>n.slice(0,-5)).sort((a,b)=>b.slice(-10).localeCompare(a.slice(-10)) || a.localeCompare(b));
  const session = id => read(join(dir,id+'.json'));
  async function openingSeed(symbol,rules,day) {
    for (const id of await ids()) {
      if (isStockSession(id) || !id.startsWith(symbol+'-') || id.slice(-10)>=day) continue;
      const a=await session(id);
      if (a.engineVersion===2 && Object.keys(rules).every(k=>a.rules[k]===rules[k])) {
        return {seed:a.checkpoint.model,openingSeed:a.checkpoint.openingHistory};
      }
    }
    return {seed:{},openingSeed:{}};
  }
  async function accountFor(id,rules) {
    const day=id.slice(-10);
    let capital=rules.balance, dayNet=0, locked=false;
    for (const key of await ids()) {
      if (isStockSession(key) || key===id || key.slice(-10)>day) continue;
      const a=await session(key), c=a.checkpoint;
      if (!c) continue;
      capital+=c.summary.net;
      if (c.position) capital-=c.position.entry*100+a.rules.fee;
      if (key.slice(-10)===day) {dayNet+=c.summary.net; locked ||= Boolean(c.account?.locked);}
    }
    return {capital,dayNet,locked};
  }
  function unwatch() {
    const old=watch; watch=null; old?.close?.();
    quoteStatus='No open position';
  }
  function queueQuote(e,token) {
    if (watch!==token || !token.lastTimes.has(e.id) || Date.parse(e.time)<=token.lastTimes.get(e.id) || marketTime(Date.parse(e.at)).minute>=token.end) return;
    token.lastTimes.set(e.id,Date.parse(e.time));
    // An HTTP fallback can finish after a newer stream tick on the other contract.
    const later=quoteBuffer.findIndex(item=>item.sessionId===token.sessionId && Date.parse(item.event.at)>Date.parse(e.at));
    if (later<0) quoteBuffer.push({sessionId:token.sessionId,event:e});
    else quoteBuffer.splice(later,0,{sessionId:token.sessionId,event:e});
    if (!flushTimer) {
      flushTimer=setTimeout(()=>{flushTimer=null; void serial(flushQuotes).catch(err=>{quoteStatus=err.message;});},350);
      flushTimer.unref();
    }
  }
  async function attachStream(token) {
    if (watch!==token || token.connecting || token.close || now()<token.retryAt || stopped) return;
    token.connecting=true; token.retryAt=now()+30000;
    try {
      const close=await subscribe(token.contracts.length===1?token.contracts[0]:token.contracts,e=>{if(watch===token){quoteStatus='Streaming OPRA quotes';queueQuote(e,token);}},
        ()=>{if(watch===token){token.close=null;token.retryAt=now()+30000;quoteStatus='Stream interrupted. Polling the latest bid.';}});
      if (watch!==token || stopped) close(); else token.close=close;
    } catch {if(watch===token)quoteStatus='Streaming unavailable. Polling the latest bid.';}
    finally {token.connecting=false;}
  }
  function track(id,positions,end=960) {
    const active=positions.filter(Boolean);
    if (!active.length || stopped) {unwatch();return;}
    const contracts=[...new Set(active.map(p=>p.id))].sort();
    if (watch?.sessionId===id && contracts.join()===watch.contracts.join()) return;
    unwatch();
    const lastTimes=new Map(active.map(p=>[p.id,Date.parse(p.lastBidTime??p.entryTime)]));
    watch={contracts,sessionId:id,end,lastTimes,retryAt:0};
    quoteStatus='Monitoring the held contract';
    if (feed.latestBid) void attachStream(watch);
  }
  async function persist(id,tape) {
    const {trades,model,openingHistory,position,pending,summary,days,account,points}=simulate(tape,tape.rules,tape.seed,true,true,{continueRecorded:true});
    if (tape.symbol==='SPY') {
      const prior=tape.openingStudy;
      if (!prior || prior.outcomes.some(o=>o.state==='Pending')) {
        const next=openingStudy(tape.frames,points,days[0],true);
        if (prior?.initial) next.initial=prior.initial;
        if (prior?.decision) next.decision=prior.decision;
        next.outcomes=next.outcomes.map((o,i)=>prior?.outcomes[i]?.state==='Scored'?prior.outcomes[i]:o);
        tape.openingStudy=next;
      }
    }
    memberCache.delete(id);
    tape.checkpoint={trades,model,openingHistory,position,pending,summary,days,account};
    if ([1,2].includes(tape.spreadTrialVersion)) {
      const trial=simulate(tape,tape.rules,tape.seed,true,true,{spreadCap:tape.spreadTrialVersion===1?0.08:wideSpread,continueRecorded:true});
      tape.spreadTrial={position:trial.position,pending:trial.pending,trades:trial.trades,summary:trial.summary,
        unpriced:trial.unresolved.length,account:trial.account};
    }
    tape.revision=(tape.revision??0)+1;
    await save(join(dir,id+'.json'),tape); scoreCache.delete(id); track(id,[position,tape.spreadTrial?.position],tape.frames.at(-1).closeMinute??960);
  }
  async function flushQuotes() {
    if (!quoteBuffer.length) return;
    const id=quoteBuffer[0].sessionId;
    const next=quoteBuffer.findIndex(v=>v.sessionId!==id);
    const group=quoteBuffer.slice(0,next<0?quoteBuffer.length:next);
    const tape=await session(id);
    if (tape?.checkpoint.position || tape?.spreadTrial?.position) {
      const events=tape.quoteEvents??=[];
      for (const {event} of group) {
        if (marketTime(Date.parse(event.at)).day===id.slice(-10) && (!events.length || Date.parse(event.at)>=Date.parse(events.at(-1).at))) events.push(event);
      }
      await persist(id,tape);
    }
    quoteBuffer.splice(0,group.length);
  }
  async function quotePoll() {
    if (quoteBusy || stopped) return;
    quoteBusy=true;
    try {
      await serial(flushQuotes);
      const token=watch;
      if (!token || !feed.latestBid) return;
      const clock=marketTime(now());
      if(clock.day!==token.sessionId.slice(-10) || clock.minute>=token.end) {unwatch();return;}
      void attachStream(token);
      const missing=token.contracts.filter(id=>now()-token.lastTimes.get(id)>=3000);
      const bids=await Promise.allSettled(missing.map(id=>feed.latestBid(id)));
      for (const event of bids.filter(b=>b.status==='fulfilled' && b.value).map(b=>b.value)
        .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))) queueQuote(event,token);
      await serial(flushQuotes);
    } catch(error){quoteStatus=error.message;}
    finally{quoteBusy=false;}
  }
  async function poll() {
    if(collecting || stopped) return;
    collecting=true;
    try{
      await ready;
      const version=generation,{symbol}=config, rules=rulesFor(config.rules), t=now(), {day}=marketTime(t);
      const feeds=feed.configured(), stocksOnly=!feeds.whales, id=sessionId(symbol,day,stocksOnly);
      const archive=await session(id), checkpoint=archive?.checkpoint;
      if (watch && watch.sessionId!==id) unwatch();
      if (archive?.engineVersion===1) {
        await serial(async()=>{
          const current=await session(id);
          if(current?.engineVersion!==1)return;
          const legacy=current.checkpoint;
          current.legacyCheckpoint={through:current.frames.at(-1).at,trades:legacy.trades,model:legacy.model,position:legacy.position,summary:legacy.summary};
          current.engineVersion=2;current.rules=rulesFor(current.rules);
          await persist(id,current);
        });
        return;
      }
      const shadow=archive?.spreadTrial;
      const holding=checkpoint?.position || shadow?.position;
      if (holding) track(id,[checkpoint?.position,shadow?.position],archive.frames.at(-1).closeMinute??960);
      if ((!config.enabled && !holding) || now()<backoff) return;
      lastCheck=new Date(t).toISOString();
      const exact=[...new Set([checkpoint?.position,checkpoint?.pending,shadow?.position,shadow?.pending].filter(Boolean).map(p=>p.id))];
      if (!feeds.alpaca) {status='Alpaca paper credentials are required.';return;}
      const result=await feed.collect(symbol,archive?.frames.at(-1)?.bar.time,exact.length>1?exact:exact[0],
        history,checkpoint?.days.at(-1)?.missingFrom);
      await serial(async()=>{
        if (version!==generation || stopped) return;
        await flushQuotes();
        if (!result.frames.length) {if(result.status!=='Awaiting next completed candle')status=result.status;return;}
        const tape=await session(id) ?? {
          engineVersion:2,symbol,rules,frames:[],quoteEvents:[],
          ...(stocksOnly
            ? {dataMode:'iex',source:'Alpaca IEX | Stock observations and manually reviewed GEX',seed:{},openingSeed:{}}
            : {spreadTrialVersion:2,source:'Forward paper | Alpaca SIP and OPRA / Unusual Whales',...await openingSeed(symbol,rules,day)})
        };
        const account=stocksOnly ? undefined : await accountFor(id,rules);
        const known=new Set(tape.frames.flatMap(f=>[f.bar.time,...(f.repairs??[]).map(b=>b.time)]).map(Date.parse));
        for (const frame of result.frames) {
          const repairs=frame.repairs?.filter(b=>!known.has(Date.parse(b.time)));
          tape.frames.push({...frame,repairs,account,reviewPremiumTargets:true,entryRiskChecked:true,entriesPaused:!config.enabled || inWindow(frame.at,config.event),eventPause:inWindow(frame.at,config.event),cancelBefore:config.lastPausedAt??0});
          known.add(Date.parse(frame.bar.time));
        }
        await persist(id,tape);status=result.status;
      });
    } catch(error){status=error.message;backoff=now()+60000;}
    finally{collecting=false;}
  }
  function start() {
    if(timer) return;
    stopped=false;timer=setInterval(poll,15000);timer.unref();
    quoteTimer=setInterval(quotePoll,3000);quoteTimer.unref();void poll();
  }
  async function spreadResults() {
    const rows=[];
    for (const id of await ids()) {
      const tape=await session(id);
      if (![1,2].includes(tape.spreadTrialVersion) || !tape.spreadTrial) continue;
      const challenger=tape.spreadTrialVersion===1?'8%':'20%';
      for (const [policy,run] of [['15% current',tape.checkpoint],[challenger+' trial',tape.spreadTrial]]) {
        rows.push({id,challenger,policy,...run.summary,open:run.position?1:0});
      }
    }
    return {rows};
  }
  async function scorecard() {
    const rows=[];
    for (const id of await ids()) {
      if (isStockSession(id)) continue;
      if(!scoreCache.has(id)) {
        const a=await session(id);
        scoreCache.set(id,sessionScore(a,a.rules,a.engineVersion===2?a.seed:{}));
      }
      rows.push(...scoreCache.get(id));
    }
    return {rows};
  }
  async function alertTiming(events,receipts){
    const published=new Map(events.map(e=>[e.id,e]));
    const rows=[];
    for(const receipt of receipts){
      const e=published.get(receipt.eventId);
      if(!e?.contract)continue;
      const day=marketTime(Date.parse(e.publishedAt)).day;
      const tape=await session(sessionId('SPY',day,false));
      const fills=[...(tape?.checkpoint?.trades??[]),tape?.checkpoint?.position].filter(t=>t?.id===e.contract &&
        Date.parse(t.entrySeenAt)<=Date.parse(e.publishedAt) && (!t.exitSeenAt || Date.parse(t.exitSeenAt)>=Date.parse(e.publishedAt)));
      const fill=fills.length===1?fills[0]:null;
      const quotes=[...(tape?.quoteEvents??[]),...(tape?.frames??[]).flatMap(f=>f.quotes.filter(q=>q.id===e.contract).map(q=>({...q,at:f.receivedAt??f.at})))].filter(q=>q.id===e.contract && q.ask>0 && q.bid>0 && q.ask>=q.bid).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
      const end=Math.min(Date.parse(e.expiresAt),e.closedAt?Date.parse(e.closedAt):Infinity);
      for(const seconds of [30,60,180]){
        const target=Date.parse(receipt.acceptedAt)+seconds*1000;
        const q=quotes.find(q=>Date.parse(q.time)>=target && Date.parse(q.at)>=Date.parse(q.time) && Date.parse(q.at)<target+30000);
        const state=target>=end || (q && Date.parse(q.at)>=end)?'Plan closed or expired':q && Date.parse(q.at)<end?'Active plan with observed quote':now()<target+30000?'Pending':'No usable quote';
        rows.push({title:e.title,contract:e.contract,publishedAt:e.publishedAt,acceptedAt:receipt.acceptedAt,
          detectedAt:fill?.decided??null,entry:fill?.entry??null,seconds,state,
          ask:state.startsWith('Active')?q.ask:null,quoteAt:state.startsWith('Active')?q.at:null});
      }
    }
    return rows;
  }
  async function memberRecord() {
    await ready;
    const rows=[];
    for (const id of await ids()) {
      let row=memberCache.get(id);
      if (!row) {
        const tape=await session(id),revision=tape.revision;
        row=memberSession(id,tape);
        // A concurrent write will invalidate this cache for the next request.
        if (revision===(await session(id)).revision) memberCache.set(id,row);
      }
      rows.push(row);
    }
    return forwardRecord(rows,now());
  }
  async function control(value) {
    return serial(async()=>{
      if (typeof value?.enabled !== 'boolean') throw new Error('Choose start or pause.');
      let next;
      if (value.enabled) {
        if (!['SPY','QQQ'].includes(value.symbol)) throw new Error('Choose SPY or QQQ.');
        const {alpaca,whales} = feed.configured();
        if (!alpaca) throw new Error('Configure the Alpaca paper account key and secret to start collecting data.');
        const rules = rulesFor(value.rules);
        if (config.enabled && config.symbol !== value.symbol) throw new Error('Pause the current symbol before starting another.');
        const day=marketTime(now()).day;
        const other=await session(sessionId(value.symbol==='SPY'?'QQQ':'SPY',day,!whales));
        if(other?.checkpoint.position || other?.spreadTrial?.position) throw new Error('The other symbol has an open position that still needs monitoring.');
        if(other && ['balance','dailyLoss'].some(k=>rules[k]!==rulesFor(other.rules)[k])) throw new Error('Use the same account settings across symbols today.');
        const today=await session(sessionId(value.symbol,day,!whales));
        if (today && Object.keys(rules).some(k=>rules[k] !== rulesFor(today.rules)[k])) throw new Error('Resume with the original rules for this session.');
        next = {...config,enabled:true,symbol:value.symbol,rules};
      } else next = {...config,enabled:false,lastPausedAt:now()};
      await save(controlPath,next);
      config = next; generation++; backoff = 0; status = config.enabled ? 'Waiting for the next poll' : 'Entries paused. Open positions remain monitored.';
    });
  }
  async function info() {
    await ready;
    const feeds=feed.configured();
    const day=marketTime(now()).day, currentSession=sessionId(config.symbol,day,!feeds.whales);
    let feedWarning='';
    if (!feeds.whales) {
      for (const symbol of ['SPY','QQQ']) {
        const prior=await session(sessionId(symbol,day,false));
        if (prior?.checkpoint?.position || prior?.spreadTrial?.position) {
          feedWarning='A full-data paper position is still open. Restore the full feeds to resume its quote monitoring.';
          break;
        }
      }
    }
    return {feedWarning,config:{...config,rules:rulesFor(config.rules)},status,quoteStatus,lastCheck,feeds,currentSession,sessions:await ids()};
  }
  // Each visible forward desk shares one scan per market minute. Only the worker writes fills.
  let scanCache,scanJob;
  const observed=new Map();
  async function scan() {
    await ready;
    const minute=Math.floor(now()/60000);
    if (scanJob) return scanJob;
    if (scanCache?.minute===minute) return scanCache;
    const {day}=marketTime(now()),{alpaca,whales}=feed.configured(),rules=config.rules;
    const active=config.symbol;
    async function watch(symbol) {
      if (!alpaca) return {symbol,status:'Feed unavailable'};
      const prior=observed.get(symbol);
      const tape=prior?.day===day && prior.full===whales ? prior :
        {day,full:whales,symbol,source:'Watchlist',frames:[],seed:whales?(await openingSeed(symbol,rules,day)).seed:{}};
      const last=tape.frames.at(-1);
      const update=await feed.collect(symbol,last?.bar.time,tape.contract,history);
      if (!update.frames.length) return {symbol,status:update.status==='Market closed' || update.status==='Outside regular session' ? 'Closed':'Awaiting bar'};
      const latest=update.frames.at(-1);
      if (symbol===active) {
        const saved=await session(sessionId(symbol,day,!whales));
        if (saved?.frames.at(-1)?.bar.time===latest.bar.time) {
          const run=simulate(saved,saved.rules,saved.seed,true,true,{continueRecorded:true});
          return {...snapshot(saved,run,run.points.length-1),worker:true};
        }
      }
      const next={...tape,frames:[...tape.frames,...update.frames.map(f=>({...f,
        entriesPaused:inWindow(f.at,config.event),eventPause:inWindow(f.at,config.event)}))]};
      const run=simulate(next,rules,next.seed);
      next.contract=run.position?.id??run.pending?.id;
      observed.set(symbol,next);
      return snapshot(next,run,run.points.length-1);
    }
    scanJob=Promise.allSettled(universe.map(watch)).then(results=>{
      const rows=results.map((r,i)=>r.status==='fulfilled'?r.value:{symbol:universe[i],status:'Feed unavailable'});
      return scanCache={minute,rows,rules,full:whales,asOf:new Date(now()).toISOString()};
    }).finally(()=>{scanJob=null;});
    return scanJob;
  }
  async function route(req,url,json) {
    const path = url.pathname;
    if (path === '/api/paper' && req.method === 'GET') return json(200,await info());
    if (path === '/api/paper/spread-trial' && req.method === 'GET') return json(200,await spreadResults());
    if (path === '/api/paper/scorecard' && req.method === 'GET') return json(200,await scorecard());
    if (path === '/api/paper/session' && req.method === 'GET') {
      const id = url.searchParams.get('id');
      if (!validId(id)) return json(400,{error:'Invalid session.'});
      const tape = await session(id);
      return tape ? json(200,tape) : json(404,{error:'Session not found.'});
    }
    if (path === '/api/paper/scanner' && req.method === 'GET') return json(200,await scan());
    if (['/api/paper/control','/api/paper/event'].includes(path) && req.method === 'POST') {
      if (!req.headers['content-type']?.startsWith('application/json')) return json(415,{error:'JSON required.'});
      let raw = '';
      for await (const chunk of req) {raw += chunk; if (raw.length>2000) return json(413,{error:'Settings too large.'});}
      try {
        if (path==='/api/paper/event') {
          const event=checkEvent(JSON.parse(raw).event);
          await serial(async()=>{
            const next={...config,event};
            await save(controlPath,next);
            config=next; generation++; scanCache=null;
          });
          return json(200,{event});
        }
        await control(JSON.parse(raw));scanCache=null;
      }
      catch(error) {return json(400,{error:error.message});}
      if (config.enabled) void poll();
      return json(200,await info());
    }
    return json(404,{error:'Unknown paper lab operation.'});
  }
  return {start,stop:()=>{stopped=true;clearInterval(timer);timer=null;clearInterval(quoteTimer);clearTimeout(flushTimer);flushTimer=null;unwatch();void serial(flushQuotes).catch(()=>{});},route,poll,quotePoll,control,info,session,scorecard,spreadResults,memberRecord,alertTiming};
}
