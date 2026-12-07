import {api,el} from './account.js';
import {studyLines} from './opening-study.js';

const get=id=>document.getElementById(id);
const money=value=>value==null?'Unavailable':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(value);
const clock=value=>new Date(value).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'});
function details(title) {
  const group=document.createElement('details');
  group.append(el('summary',title));
  return group;
}
function sessionRow(session) {
  const row=details([session.day,session.symbol,session.feed,session.status,
    session.available+'/'+session.expected+' recorded minutes'].join(' · '));
  if(session.opening){
    row.append(el('h3','SPY opening test · '+session.opening.source));
    row.append(...studyLines(session.opening).map(line=>el('p',line)));
  }
  if (!session.options) return row;
  const options=session.options;
  row.append(el('p',session.quoteMinutes+' minutes with a fresh option bid out of '+session.expected+' scheduled minutes.'));
  row.append(el('p','Net paper result '+money(options.net)+' · Session drawdown '+money(options.drawdown)));
  for (const t of options.trades) {
    const trade=details(clock(t.entryAt)+' ET · '+t.contract+' · '+t.reason+' · '+money(t.net));
    trade.append(el('p','Entry ask '+money(t.entry)+' · Stop bid '+money(t.stop)+' · Exit bid '+money(t.exit)));
    const p=t.atSignal;
    trade.append(el('p',p?'At '+clock(p.time)+' ET · '+t.strategy+' · Underlying '+money(p.spot)+' · VWAP '+money(p.vwap)+
      ' · RSI '+(p.rsi?.toFixed(1)??'unavailable')+' · Net GEX '+(p.gex??'unavailable')+' · Dark-pool level '+money(p.pool):'Signal evidence unavailable for this archive.'));
    trade.append(el('p','50% target: '+t.premium[50]+' · 100% target: '+t.premium[100]));
    row.append(trade);
  }
  return row;
}
export function memberResearch(user) {
  const enabled=user?.role==='admin'||user?.subscription==='active';
  const full=enabled && (user.role==='admin' || user.tier!=='long_term');
  const form=get('alert-form'),message=get('alert-status');
  get('member-alerts').hidden=!enabled;
  get('forward-record').hidden=!full;
  let loading,loaded=false;
  async function refresh() {
    get('forward-refresh').disabled=true;
    try {
      const {summary,sessions,timing=[]}=await api('/api/customer/forward-record');
      const options=sessions.some(s=>s.options);
      const lines=[];
      for(const horizon of [15,30]){
        const days=new Map();
        for(const session of sessions){
          const study=session.opening;
          if(study?.source!=='Forward')continue;
          if(!days.has(session.day)||session.feed==='IEX stock')days.set(session.day,study);
        }
        const rows=[...days.values()].map(study=>study.outcomes.find(o=>o.horizon===horizon)).filter(o=>o?.directionOnly);
        if(rows.length){
          const avg=arm=>(rows.reduce((sum,o)=>sum+o[arm].change,0)/rows.length).toFixed(3)+'%';
          lines.push(horizon+' min across '+rows.length+' forward mornings · Original '+avg('original')+' · Direction only '+avg('directionOnly')+
            ' · Style only '+avg('styleOnly')+' · Both '+avg('reviewed')+' · Both with GEX '+avg('withGex'));
        }
      }
      if (options) {
        lines.push(summary.count+' closed paper trades · Average net per close '+money(summary.average)+
          ' · Maximum drawdown on closed trades '+money(summary.closedDrawdown)+' · Largest within-session marked drawdown '+money(summary.maxSessionDrawdown));
        lines.push('On identical minute quotes · Frozen adaptive rules '+money(summary.adaptive)+' · Fixed rules '+money(summary.fixed));
        for(const pct of [50,100]) {
          const t=summary.targets[pct],resolved=t.hit+t.stopped;
          lines.push(pct+'% premium target · '+t.hit+' observed at target before the stop, '+t.stopped+' stopped first, '+t.unresolved+
            ' unresolved while held'+(resolved?' · '+(100*t.hit/resolved).toFixed(1)+'% of resolved positions':''));
        }
      }
      if(timing.length){
        lines.push('After your SPY email alerts · Measured from provider acceptance');
        for(const seconds of [30,60,180]){
          const checkpoints=timing.filter(r=>r.seconds===seconds);
          const counts=new Map();
          for(const r of checkpoints) counts.set(r.state,(counts.get(r.state)??0)+1);
          lines.push(seconds+' seconds · '+[...counts].map(([state,n])=>state+' '+n).join(' · '));
        }
        for(const r of timing.slice(-12))lines.push(r.contract+' · Published '+clock(r.publishedAt)+' ET · Email accepted '+clock(r.acceptedAt)+' ET · '+r.seconds+' seconds · '+r.state+
          (r.detectedAt?' · Matching open paper signal '+clock(r.detectedAt)+' ET':'')+(r.ask!=null?' · Ask '+money(r.ask)+' at '+clock(r.quoteAt)+' ET':'')+
          (r.entry!=null?' · Paper entry '+money(r.entry):''));
      }
      for(const o of summary.opening) lines.push(o.horizon+' min opening test · '+o.days+' paired forward mornings'+
        (o.days?' · Reviewed minus original '+o.meanDifference.toFixed(3)+' percentage points':''));
      get('forward-status').textContent=sessions.length?sessions.length+' recorded sessions. Select a session to inspect the evidence.':'Waiting for the first recorded market session.';
      get('forward-metrics').replaceChildren(...(sessions.length||timing.length?lines:[]).map(line=>el('p',line)));
      get('forward-days').replaceChildren(...sessions.map(sessionRow));
    }catch(err){
      get('forward-status').textContent=err.message;
      get('forward-metrics').replaceChildren();get('forward-days').replaceChildren();
    }finally{get('forward-refresh').disabled=false;}
  }
  get('forward-refresh').onclick=refresh;
  const token=/^#alert-confirm=([a-f0-9]{64})$/.exec(location.hash)?.[1];
  function preferences(p) {
    get('spy-follow').hidden=!p.full;
    form.elements.spy.checked=p.spy;form.elements.basket.checked=p.basket;
    form.elements.budget.value=(p.budget/100).toFixed(2);
    form.elements.reserve.value=(p.reserve/100).toFixed(2);
    get('confirm-alert').hidden=!token||p.verified;
    message.textContent=!p.configured?'Email delivery is currently unavailable.':!p.spy&&!p.basket?'Email alerts are off.':
      p.verified?'Your email alerts are on.':'Check your email to confirm your alert preferences.';
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    try{preferences(await api('/api/customer/alerts',{spy:full && form.elements.spy.checked,basket:form.elements.basket.checked,
      budget:form.elements.budget.value,reserve:form.elements.reserve.value}));}catch(err){message.textContent=err.message;}
  };
  get('confirm-alert').onclick=async()=>{
    try{preferences(await api('/api/customer/alerts',{confirm:token}));history.replaceState(null,'','#member-alerts');}catch(err){message.textContent=err.message;}
  };
  async function load() {
    if (!enabled || loaded) return;
    return loading??=Promise.all([full?refresh():null,api('/api/customer/alerts').then(preferences)])
      .then(()=>{loaded=true;}).catch(err=>{message.textContent=err.message;}).finally(()=>{loading=null;});
  }
  return {load};
}
