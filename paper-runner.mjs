import {mkdir, readFile, readdir, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {makeFeed} from './paper-feed.mjs';
import {marketTime, rulesFor, simulate} from './public/paper-engine.js';

async function read(path) {
  try {return JSON.parse(await readFile(path,'utf8'));}
  catch (error) {if (error.code === 'ENOENT') return null; throw error;}
}
async function save(path, data) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  await writeFile(temporary,JSON.stringify(data));
  await rename(temporary,path);
}
const validId = id => /^(SPY|QQQ)-\d{4}-\d{2}-\d{2}$/.test(id);
export function paperRunner(root, history, {feed = makeFeed(), now = Date.now} = {}) {
  const dir = join(root,'paper'), controlPath = join(dir,'control.json');
  let timer, queue = Promise.resolve(), status = 'Stopped', lastCheck = null, backoff = 0;
  let config = {enabled:false,symbol:'SPY',rules:rulesFor()};
  const ready = (async()=>{await mkdir(dir,{recursive:true}); config = await read(controlPath) ?? config;})();
  const serial = work => {const next = queue.then(()=>ready).then(work); queue = next.catch(()=>{}); return next;};
  const ids = async()=> (await readdir(dir)).filter(n=>n.endsWith('.json') && validId(n.slice(0,-5))).map(n=>n.slice(0,-5)).sort((a,b)=>b.slice(-10).localeCompare(a.slice(-10)) || a.localeCompare(b));
  const session = id => read(join(dir,id+'.json'));
  async function seedFor(symbol, rules, day) {
    for (const id of await ids()) {
      if (!id.startsWith(symbol+'-') || id.slice(-10) >= day) continue;
      const archive = await session(id);
      if (archive.engineVersion === 1 && Object.keys(rules).every(k=>archive.rules[k] === rules[k])) return archive.checkpoint.model;
    }
    return {};
  }
  async function tick() {
    if (!config.enabled || now() < backoff) return;
    const {symbol,rules} = config, t = now(), {day} = marketTime(t), id = symbol+'-'+day;
    lastCheck = new Date(t).toISOString();
    const archive = await session(id);
    const result = archive?.checkpoint;
    const {frames,status:message} = await feed.collect(symbol,archive?.frames.at(-1)?.bar.time,result?.position?.id ?? result?.pending?.id,history);
    if (!frames.length) {
      if (message !== 'Awaiting next completed candle') status = message;
      return;
    }
    const tape = archive ?? {engineVersion:1,symbol,source:'Forward paper • Alpaca SIP and OPRA / Unusual Whales',rules,seed:await seedFor(symbol,rules,day),frames:[]};
    tape.frames.push(...frames);
    const {trades,model,position,pending,summary,days} = simulate(tape,tape.rules,tape.seed);
    tape.checkpoint = {trades,model,position,pending,summary,days};
    await save(join(dir,id+'.json'),tape);
    status = message;
  }
  function poll() {
    return serial(async()=>{
      try {await tick();}
      catch(error) {status = error.message; backoff = now()+60000;}
    });
  }
  function start() {
    if (timer) return;
    timer = setInterval(poll,15000); timer.unref(); void poll();
  }
  async function control(value) {
    return serial(async()=>{
      if (typeof value?.enabled !== 'boolean') throw new Error('Choose start or pause.');
      let next;
      if (value.enabled) {
        if (!['SPY','QQQ'].includes(value.symbol)) throw new Error('Choose SPY or QQQ.');
        const {alpaca,whales} = feed.configured();
        if (!alpaca || !whales) throw new Error('Configure Alpaca and Unusual Whales in the server environment first.');
        const rules = rulesFor(value.rules);
        if (config.enabled && config.symbol !== value.symbol) throw new Error('Pause the current symbol before starting another.');
        const today = await session(value.symbol+'-'+marketTime(now()).day);
        if (today && Object.keys(rules).some(k=>rules[k] !== today.rules[k])) throw new Error('Resume with the original rules for this session.');
        next = {enabled:true,symbol:value.symbol,rules};
      } else next = {...config,enabled:false};
      await save(controlPath,next);
      config = next; backoff = 0; status = config.enabled ? 'Waiting for the next poll' : 'Paused';
    });
  }
  async function info() {
    await ready;
    return {config,status,lastCheck,feeds:feed.configured(),sessions:await ids()};
  }
  async function route(req,url,json) {
    const path = url.pathname;
    if (path === '/api/paper' && req.method === 'GET') return json(200,await info());
    if (path === '/api/paper/session' && req.method === 'GET') {
      const id = url.searchParams.get('id');
      if (!validId(id)) return json(400,{error:'Invalid session.'});
      const tape = await session(id);
      return tape ? json(200,tape) : json(404,{error:'Session not found.'});
    }
    if (path === '/api/paper/control' && req.method === 'POST') {
      if (!req.headers['content-type']?.startsWith('application/json')) return json(415,{error:'JSON required.'});
      let raw = '';
      for await (const chunk of req) {raw += chunk; if (raw.length>2000) return json(413,{error:'Settings too large.'});}
      try {await control(JSON.parse(raw));}
      catch(error) {return json(400,{error:error.message});}
      if (config.enabled) void poll();
      return json(200,await info());
    }
    return json(404,{error:'Unknown paper lab operation.'});
  }
  return {start,stop:()=>clearInterval(timer),route,poll,control,info,session};
}
