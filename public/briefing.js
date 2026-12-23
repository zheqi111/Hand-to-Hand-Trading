import {simulate,marketTime} from './paper-engine.js';
import {rank,snapshot} from './agent-desk.js';
import {cash,marketSummary,previousSession} from './trade-insights.js';

const $=id=>document.getElementById(id);
const label=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
const clock=new Intl.DateTimeFormat('en-US',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'America/New_York'});
export function preference() {
  try {return localStorage.getItem('hth-focus')||'SPY';} catch {return 'SPY';}
}
export function remember(symbol) {
  try {localStorage.setItem('hth-focus',symbol);} catch {}
}
async function calendar() {
  if (document.querySelector('[data-demo-route]')) {
    $('release-summary').textContent='Economic releases · Offline demo';return;
  }
  try {
    const response=await fetch('/api/economic-calendar');
    const {events}=await response.json();
    const {day,minute}=marketTime(Date.now());
    const next=events.filter(e=>e.day>day || e.day===day && Number(e.time.slice(0,2))*60+Number(e.time.slice(3))>=minute).slice(0,3);
    if (!next.length) throw Error();
    $('release-summary').textContent='Next BLS release · '+next[0].day+' · '+next[0].time+' ET · '+next[0].title;
    $('release-events').replaceChildren(...next.map(e=>label('li',e.day+' · '+e.time+' ET · '+e.title)));
  } catch { $('release-summary').textContent='BLS schedule unavailable · Check the official calendar'; }
}
export function briefing(samples,user) {
  const demo=!!document.querySelector('[data-demo-route]');
  if (demo) document.querySelector('.desk-hero')?.after($('briefing'));
  const greeting=new Date().getHours();
  $('hello').textContent=(greeting<12?'Good morning':greeting<18?'Good afternoon':'Good evening')+' · Daily briefing';
  const focus=$('brief-focus');
  focus.value=samples.some(t=>t.symbol===preference())?preference():'SPY';
  let featured=[],forward=false,prior,source,token=0;
  const open=$('begin-analysis');
  function draw() {
    const m=marketSummary(featured);
    $('brief-label').textContent=source;
    $('brief-bias').textContent=m.bias;
    $('brief-breadth').textContent=m.known?m.above+' of '+m.known+' above VWAP':'No current snapshot';
    $('brief-prior').textContent=prior?prior.day+' · '+cash(prior.net)+' · '+prior.count+' closed':'No prior recorded trades';
    const chosen=m.tiles.find(x=>x.symbol===focus.value);
    $('brief-status').textContent=chosen?.p?chosen.state+' · '+cash(chosen.p.close):chosen?.status??'Unavailable';
    const host=$('brief-picks');host.replaceChildren();
    for (const tile of m.leaders) {
      const btn=label('button',tile.symbol);
      btn.type='button';btn.append(label('span',tile.status));btn.setAttribute('aria-pressed',String(tile.symbol===focus.value));
      btn.onclick=()=>{focus.value=tile.symbol;focus.onchange();};
      host.append(btn);
    }
    if (!m.leaders.length) host.append(label('span','No qualifying setups'));
    if (!demo) open.href='/agent-lab?brief='+(forward?'forward':'practice')+'&symbol='+focus.value;
  }
  function practice() {
    // Reuse the simulated third session, through its fifteenth candle only.
    const sessions=samples.map(t=>{
      const day=t.frames.at(-1).bar.time.slice(0,10);
      const end=t.frames.findIndex(f=>f.bar.time.startsWith(day))+15;
      const tape={...t,frames:t.frames.slice(0,end)},run=simulate(tape);
      return {run,row:snapshot(tape,run,end-1)};
    });
    const {run,row}=sessions[0];
    const day=run.days.at(-1).day;
    prior=previousSession(run,day);
    featured=rank(sessions.map(s=>s.row),{...run.rules,tolerance:1,slip:2}).list;
    source='Simulated · '+day+' · '+clock.format(new Date(row.p.observedAt))+' ET';
    draw();
  }
  focus.onchange=()=>{remember(focus.value);draw();};
  practice();
  void calendar();
  if (user?.role!=='admin' || demo) return;
  const change=$('brief-feed');
  change.hidden=false;
  async function refresh() {
    const version=++token;
    if(!forward) {practice();return;}
    featured=[];prior=null;source='Checking recorded paper data…';draw();
    try {
      const get=async url=>{const r=await fetch(url);if(!r.ok)throw Error();return r.json();};
      const [scan,record,info]=await Promise.all([get('/api/paper/scanner'),get('/api/customer/forward-record'),get('/api/paper')]);
      if(version!==token)return;
      const day=marketTime(Date.now()).day;
      const sessions=record.sessions.filter(s=>s.options && s.day<day).sort((a,b)=>b.day.localeCompare(a.day));
      if (sessions.length) {
        prior={day:sessions[0].day,count:0,net:0};
        for(const s of sessions.filter(s=>s.day===prior.day)) {prior.count+=s.options.count;prior.net+=s.options.net;}
      }
      featured=rank(scan.rows,{...scan.rules,tolerance:1,slip:2},info.config.event,Date.now()).list;
      source='Forward paper · '+day+' · '+clock.format(new Date(scan.asOf))+' ET';
    } catch {if(version!==token)return;source='Forward scan unavailable';}
    draw();
  }
  change.onclick=()=>{forward=!forward;change.textContent=forward?'View practice':'Check forward';void refresh();};
  setInterval(()=>{if(forward&&!document.hidden)void refresh();},60000);
  document.addEventListener('visibilitychange',()=>{if(forward&&!document.hidden)void refresh();});
}
