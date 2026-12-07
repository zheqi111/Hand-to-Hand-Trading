import {mkdir,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {readRecord,saveRecord,readForm,RequestError,digest,serialByKey} from './account-storage.mjs';
import {budgetCents,isStockCandidate,sizeBasket} from './public/stock-allocation.js';

const currency=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const active=u=>u?.role==='admin' || u?.subscription==='active';
const full=u=>active(u) && (u.role==='admin' || u.tier!=='long_term');
const empty=()=>({spy:null,basket:null,budget:100000,reserve:0,verified:false,delivered:{}});
export function basketMessage(event,budget,reserve) {
  const rows=basket=>{
    const stocks=basket?.stocks.filter(isStockCandidate)??[];
    const investable=budget-reserve;
    const rows=investable ? sizeBasket(stocks,investable,'dollars',{},0).rows : [];
    return new Map(stocks.map(stock=>[stock.symbol,{stock,amount:rows.find(r=>r.stock.symbol===stock.symbol)?.amount??0}]));
  };
  const before=rows(event.before),after=rows(event.after);
  const lines=[event.months+' month basket · '+(event.after?'Reviewed publication':'Withdrawn'),
    'Target dollar allocations on your saved '+currency(budget)+' budget with '+currency(reserve)+' reserved.'];
  for (const symbol of new Set([...before.keys(),...after.keys()])) {
    const a=before.get(symbol),b=after.get(symbol);
    const label=!a?'Added':!b?'Removed':'Retained';
    lines.push(label+' '+symbol+' · '+currency(a?.amount??0)+' → '+currency(b?.amount??0));
    if (a && (!b || a.stock.thesis!==b.stock.thesis)) lines.push('Previous thesis: '+(a.stock.thesis??'Unavailable'));
    if (b && (!a || a.stock.thesis!==b.stock.thesis)) lines.push('Reviewed thesis: '+(b.stock.thesis??'Unavailable'));
  }
  const cash=map=>budget-[...map.values()].reduce((total,x)=>total+x.amount,0);
  lines.push('Cash · '+currency(cash(before))+' → '+currency(cash(after)));
  return lines.join('\n');
}

export function memberAlerts(root,config,{recipient,events,now=Date.now,fetcher=fetch}) {
  const dir=join(root,'member-alerts'),ready=mkdir(dir,{recursive:true});
  const file=id=>join(dir,id+'.json'),lock=serialByKey();
  const configured=Boolean(config.mailKey && config.mailFrom);
  const view=(s,u)=>({spy:Boolean(s.spy)&&full(u),basket:Boolean(s.basket),budget:s.budget,reserve:s.reserve,
    verified:s.verified,configured,full:full(u)});
  let timer,job;
  async function mail(email,subject,text,key) {
    const response=await fetcher('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+config.mailKey,'Content-Type':'application/json','Idempotency-Key':key},
      body:JSON.stringify({from:config.mailFrom,to:[email],subject,text})});
    if (!response.ok) throw new Error('Email delivery is unavailable.');
  }
  async function route(req,url,user,json) {
    if (!active(user)) return json(user?403:401,{error:'An active membership is required.'});
    const id=user.role==='admin'?'admin':digest(user.email);
    await ready;
    if (req.method==='GET') return json(200,view(await readRecord(file(id))??empty(),user));
    if (req.method!=='POST') throw new RequestError(405,'Use GET or POST.');
    const input=await readForm(req);
    const result=await lock(id,async()=>{
      const state=await readRecord(file(id))??empty();
      if (typeof input.confirm==='string') {
        if (!state.confirm || state.confirm.until<=now() || digest(input.confirm)!==state.confirm.hash)
          throw new RequestError(400,'This confirmation link expired. Save your alert preferences to request another.');
        state.verified=true;delete state.confirm;
        for(const topic of ['spy','basket']) if(state[topic]) state[topic]=new Date(now()).toISOString();
      } else {
        if (typeof input.spy!=='boolean' || typeof input.basket!=='boolean' || (input.spy && !full(user)))
          throw new RequestError(400,'Choose alerts included in your membership.');
        if ((input.spy || input.basket) && !configured) throw new RequestError(503,'Email alerts are unavailable until the sender is configured.');
        try {state.budget=budgetCents(input.budget);const reserve=String(input.reserve??'0').trim();state.reserve=/^0+(?:\.0{1,2})?$/.test(reserve)?0:budgetCents(reserve);}
        catch {throw new RequestError(400,'Enter a positive budget and a valid cash reserve.');}
        if(state.reserve>state.budget) throw new RequestError(400,'The reserve exceeds your budget.');
        for (const topic of ['spy','basket']) state[topic]=input[topic]?(state[topic]??new Date(now()).toISOString()):null;
        if (!input.spy && !input.basket) delete state.confirm;
        if ((input.spy || input.basket) && !state.verified && !(state.confirm?.sentAt>now()-60000)) {
          const token=randomBytes(32).toString('hex');
          state.confirm={hash:digest(token),sentAt:now(),until:now()+3600000};
          // Complete delivery before committing the token so failed sends can be retried.
          await mail(user.email,'Confirm your research alerts','Open this link, sign in to your membership and confirm your email alerts.\n'+
            config.origin+'/#alert-confirm='+token,'confirm-'+id+'-'+state.confirm.hash);
        }
      }
      await saveRecord(file(id),state);
      return view(state,user);
    });
    return json(200,result);
  }
  async function deliver() {
    if (!configured) return;
    await ready;
    const files=(await readdir(dir)).filter(f=>/^(admin|[a-f0-9]{64})\.json$/.test(f));
    if (!files.length) return;
    const since=now()-86400000;
    const available=(await events()).filter(e=>Date.parse(e.at)>since && Date.parse(e.at)<=now()).sort((a,b)=>a.at.localeCompare(b.at)||a.id.localeCompare(b.id));
    for (const name of files) {
      const id=name.slice(0,-5);
      await lock(id,async()=>{
        const s=await readRecord(file(id));
        if (!s?.verified || (!s.spy && !s.basket)) return;
        const u=await recipient(id);
        if (!active(u) || (!full(u) && s.spy)) {
          const cutoff=new Date(now()).toISOString();
          if (s.spy) s.spy=cutoff;
          if (!active(u) && s.basket) s.basket=cutoff;
          await saveRecord(file(id),s);
          if (!active(u)) return;
        }
        for (const [key,at] of Object.entries(s.delivered)) if (Date.parse(at)<=since) delete s.delivered[key];
        for (const e of available) {
          if (!s[e.topic] || e.at<=s[e.topic] || s.delivered[e.id] || (e.topic==='spy' && !full(u))) continue;
          const subject=e.topic==='spy'?'SPY · '+e.status:e.months+' month basket update';
          const detail=e.topic==='spy'?e.title+'\n'+e.detail:basketMessage(e,s.budget,s.reserve);
          const link=config.origin+(e.topic==='spy'?'/#research':'/research/stock-portfolio');
          await mail(u.email,subject,e.at+'\n'+detail+'\n\n'+link+'\nManage alerts: '+config.origin+'/#member-alerts','alert-'+digest(id+':'+e.id));
          if(e.topic==='spy' && e.status==='Published' && e.contract){
            const receipts=s.receipts??=[];
            receipts.push({eventId:e.id,acceptedAt:new Date(now()).toISOString()});
            s.receipts=receipts.slice(-100);
          }
          s.delivered[e.id]=e.at;await saveRecord(file(id),s);
        }
      }).catch(()=>{console.error('Member alert delivery pending. Will retry.');});
    }
  }
  const tick=()=>job??=deliver().finally(()=>{job=null;});
  return {route,tick,async receipts(user){
    const id=user.role==='admin'?'admin':digest(user.email);
    return (await readRecord(file(id)))?.receipts??[];
  },start(){
    if (!configured || timer) return;
    const run=()=>void tick().catch(()=>console.error('Alert journal unavailable. Will retry.'));
    run();timer=setInterval(run,15000);timer.unref();
  },stop(){clearInterval(timer);timer=null;}};
}
