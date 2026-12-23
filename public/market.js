import {api,el} from './account.js';
import {marketTime} from './paper-engine.js';

const get=id=>document.getElementById(id);
const text=(id,s)=>{get(id).textContent=s;};
const et=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const stamp=t=>et.format(new Date(t))+' ET';
const money=n=>'$'+n.toFixed(2);
const statusLabels={offline:'Feed unavailable',closed:'Market closed',warming:'Building history',current:'Current minute',partial:'Partial coverage',stale:'Data delayed'};
const descriptions={
  offline:'Market data could not be verified. Signals are paused.',
  closed:'The scanner resumes during regular U.S. trading hours. No current trade ideas.',
  warming:'Waiting for 15 completed minutes of trading before evaluating a breakout.',
  stale:'The latest minute is missing. Previous ideas have expired.',
  current:'The latest completed minute was received.',
  partial:'Some symbols are missing a fresh minute. Only current symbols can qualify.'
};
const results=get('stock-results');
function rowView(r) {
  const item=el('article','','stock-row'+(r.action==='Watch long'?' watch':''));
  const title=el('div','');
  title.append(el('b',r.symbol),el('strong',r.action));
  item.append(title,el('p',r.reason));
  if (r.action==='Watch long') {
    const levels=el('div','','stock-levels');
    for (const [label,value] of [['Retest',r.trigger],['Stop',r.stop],['Target',r.target]]) {
      const box=el('span',label);box.append(el('b',money(value)));levels.append(box);
    }
    item.append(levels);
  }
  if (r.rsi!=null) item.append(el('span','VWAP '+money(r.vwap)+' · RSI '+r.rsi+' · Volume '+r.relativeVolume.toFixed(2)+'×','stock-data'));
  return item;
}
function render(data) {
  const {status,rows,access,asOf,checkedAt,expiresAt}=data;
  const permitted=access==='admin'||access==='member';
  get('stock-health').dataset.good=status==='current'?'yes':'no';
  text('stock-health',statusLabels[status]);
  text('stock-time',asOf?'Minute ending '+stamp(asOf):checkedAt?'Checked '+stamp(checkedAt):'Waiting for a verified response');
  results.replaceChildren();
  let summary=descriptions[status];
  if (permitted && rows && status!=='warming') {
    const active=rows.filter(r=>r.action==='Watch long');
    summary=active.length?'Watch for a retest · '+active.map(r=>r.symbol).join(', '):'Wait · No qualifying breakout on fresh data.';
    summary+=' Valid until '+stamp(Math.min(Date.parse(expiresAt),Date.parse(asOf)+60000))+'.';
    results.replaceChildren(...[...active,...rows.filter(r=>r.action!=='Watch long')].map(rowView));
  }
  if (!permitted && status!=='offline') summary+=access==='preview'?' Member signals are awaiting launch.':' Full members can sign in for detailed analysis.';
  text('signal-summary',summary);
  get('stock-method').hidden=permitted && results.childElementCount>0;
  get('stock-login').hidden=permitted;
  const cta=get('stock-cta');
  text('stock-plan',access==='admin'?'PRIVATE SCANNER':access==='member'?'FULL MEMBER':'FULL MEMBERSHIP');
  text('stock-pitch',permitted?'Your research desk':'See the setup and the risk');
  text('stock-detail',access==='admin'?(data.distribution?'Member distribution is enabled.':'Only administrators can see this analysis. Member distribution is off.'):'Follow SPY, QQQ, NVDA, TSLA, AMD and AAPL. Each qualifying setup includes a trigger, a stop, a target and the reason it appeared.');
  cta.href=permitted?'#member-workspace':'/billing?plan=full';
  cta.textContent=permitted?'Open reviewed research ↓':'Compare plans ↗';
  text('stock-terms',permitted?'A signal is a condition to watch. Always verify the current quote.':'$26.99 per month, renewing until canceled. See plans for availability.');
}
let generation=0,timer,expiry;
function clearRows(){
  results.replaceChildren();
  get('stock-health').dataset.good='no';
  text('stock-health','Checking data');
  text('signal-summary','Expired ideas are hidden while the scanner refreshes.');
}
async function refresh() {
  const id=++generation;
  clearTimeout(timer);
  const start=performance.now();
  get('stock-refresh').disabled=true;
  let delay=15000;
  try {
    const response=await fetch('/api/market/signals',{cache:'no-store',signal:AbortSignal.timeout(16000)});
    if(!response.ok) throw Error();
    const data=await response.json();
    if(id!==generation) return;
    const left=Date.parse(data.expiresAt)-Date.parse(data.serverTime)-(performance.now()-start);
    if(!Number.isFinite(left) || left<=0) {clearRows();delay=1000;return;}
    clearTimeout(expiry);
    render(data);
    expiry=setTimeout(clearRows,left);
    delay=Math.max(1000,Math.min(30000,left+250));
  } catch {
    if(id===generation) render({status:'offline'});
  } finally {
    if(id===generation) {
      get('stock-refresh').disabled=false;
      if(!document.hidden) timer=setTimeout(refresh,delay);
    }
  }
}
function suspend(){get('stock-refresh').disabled=false;generation++;clearTimeout(timer);clearTimeout(expiry);clearRows();}
get('stock-refresh').onclick=refresh;
document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend();else void refresh();});
window.addEventListener('pagehide',suspend);
window.addEventListener('pageshow',e=>{if(e.persisted)void refresh();});
window.addEventListener('offline',suspend);
window.addEventListener('online',refresh);
void refresh();
async function calendar(){
  try {
    const {events}=await api('/api/economic-calendar');
    const {day,minute}=marketTime(Date.now());
    const next=events.find(e=>e.day>day || e.day===day && Number(e.time.slice(0,2))*60+Number(e.time.slice(3))>=minute);
    text('market-event',next?next.day+' · '+next.time+' ET · '+next.title:'See the BLS schedule for upcoming releases.');
  } catch {text('market-event','Schedule unavailable. Check the BLS calendar.');}
}
void calendar();
setInterval(()=>{if(!document.hidden)void calendar();},300000);
