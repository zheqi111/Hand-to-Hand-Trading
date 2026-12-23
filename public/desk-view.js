import {sampleTape} from './paper-sample.js';
import {simulate,marketTime} from './paper-engine.js';
import {universe,checkEvent,snapshot,rank,trials,review} from './agent-desk.js';

const $=id=>document.getElementById(id);
const put=(id,value)=>{$(id).textContent=value;};
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const usd=n=>n==null?'—':money.format(n);
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const pct=n=>n==null?'—':(100*n).toFixed(1)+'%';
const line=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
function cell(name,value) {
  const el=line('div',name); el.append(line('b',value)); return el;
}
function spark(values) {
  const canvas=$('mini-trend'), ctx=canvas.getContext('2d');
  canvas.width=600; canvas.height=140;
  if (values.length<2) return;
  const lo=Math.min(...values),hi=Math.max(...values);
  const color=values.at(-1)>=values[0]?'#a3e9ae':'#f59a92';
  ctx.beginPath();
  values.forEach((v,i)=>ctx.lineTo(6+588*i/(values.length-1),123-105*(v-lo)/(hi-lo||1)));
  ctx.strokeStyle=color;ctx.lineWidth=4;ctx.stroke();
  ctx.lineTo(594,140);ctx.lineTo(6,140);ctx.closePath();
  const wash=ctx.createLinearGradient(0,0,0,140);
  wash.addColorStop(0,color+'55');wash.addColorStop(1,color+'00');ctx.fillStyle=wash;ctx.fill();
  canvas.setAttribute('aria-label',values.length+' minute closes from '+usd(values[0])+' to '+usd(values.at(-1)));
}

import {insights} from './insights-view.js';
import {ticker,sessionTime} from './terminal.js';
export function createDesk(request) {
  const strip=ticker($('prices'));
  const body=$('desk').querySelector('.desk-body'), tabs=[...document.querySelectorAll('[data-panel]')];
  const params=new URLSearchParams(location.search);
  const requested=universe.includes(params.get('symbol')) ? params.get('symbol') : null;
  const views=insights(symbol=>{focus=symbol;paint();});
  let live=false,panel='',focus='SPY',source='',replay=[],rows=[],archive,index=0,experiments;
  let event='',version=0,refreshing=false,lastMinute=-1,settings='',sampleRuns;
  const inputs=()=>({balance:$('size-balance').valueAsNumber,dailyLoss:$('size-limit').valueAsNumber,
    tolerance:$('size-tolerance').valueAsNumber,slip:$('size-slip').valueAsNumber});
  function defaults(rules) {
    const key=rules.balance+'/'+rules.dailyLoss;
    if (settings===key) return;
    settings=key;
    $('size-balance').value=rules.balance;$('size-limit').value=rules.dailyLoss;
  }
  function reset(forward) {
    views.reset();strip([]);version++;live=forward;archive=null;experiments=null;rows=[];replay=[];event='';settings='';
    lastMinute=-1;refreshing=false;$('desk').hidden=true;$('event-at').value='';
    $('event-save').textContent=live?'Save worker pause':'Test pause';
    $('event-save').disabled=$('event-clear').disabled=false;
    open('');
  }
  function load(tape,run,seed,sample,fixed) {
    if (!live) views.reset();
    archive={tape,run,seed,sample,fixed};experiments=null;
    const prev=$('review-day').value;
    $('review-day').replaceChildren(new Option(live?'Selected archive':'Through this minute',''),
      ...run.days.map(d=>new Option('Full record · '+d.day,d.day)));
    $('review-day').value=run.days.some(d=>d.day===prev)?prev:'';
    if (live) {paint();return;}
    focus=sample && params.get('brief')==='practice' && requested ? requested : tape.symbol;defaults(run.rules);replay=[archive];
    source=sample?'Simulated replay':'Imported replay · '+tape.symbol;
    if (sample) {
      const key=JSON.stringify(run.rules);
      if (key!==sampleRuns?.key) {
        sampleRuns={key,others:universe.slice(1).map(symbol=>{
          const other=sampleTape(symbol);return {tape:other,run:simulate(other,run.rules)};
        })};
      }
      replay.push(...sampleRuns.others);
    }
    at(0);
  }
  function at(i) {
    if (live || !replay.length) return;
    index=i;rows=replay.map(r=>snapshot(r.tape,r.run,i));paint();
  }
  async function refresh(config) {
    if (!live) return;
    if (refreshing) {paint();return;}
    const minute=Math.floor(Date.now()/60000);
    if (event!==(config.event??'')) {
      event=config.event??'';$('event-at').value=event;experiments=null;
    }
    paint();
    if (minute===lastMinute) return;
    refreshing=true;
    const stamp=version;
    if (!rows.length) focus=requested||config.symbol;
    try {
      const scan=await request('/api/paper/scanner');
      if (version!==stamp) return;
      if (!Array.isArray(scan.rows)) throw new Error("Scanner unavailable");
      rows=scan.rows;defaults(scan.rules);lastMinute=minute;
      source='Forward watch · '+(scan.full?'SIP + OPRA':'IEX stocks')+' · '+clock.format(new Date(scan.asOf))+' ET';
    } catch {
      if (version!==stamp) return;
      rows=universe.map(symbol=>({symbol,status:'Unavailable'}));source='Scan failed · Retrying';
    } finally {
      if (version===stamp) {refreshing=false;paint();}
    }
  }
  function open(next) {
    panel=next;body.hidden=!panel;
    for (const btn of tabs) {
      const active=btn.dataset.panel===panel;
      btn.setAttribute('aria-expanded',String(active));$(btn.dataset.panel).hidden=!active;
    }
    paint();
  }
  function report() {
    $('review-day').hidden=!archive;
    $('trial-scores').replaceChildren();$('condition-scores').replaceChildren();put('review-trend','');
    if (!archive || archive.tape.dataMode==='iex') {
      put('review-note','The review needs a recorded options session. Stock observations have no option fills.');return;
    }
    const {tape,run,seed}=archive;
    const selected=$('review-day').value;
    const day=selected || (live?run.days.at(-1).day:marketTime(Date.parse(run.points[index].time)).day);
    const cutoff=live||selected ? Infinity : Date.parse(run.points[index].observedAt);
    experiments??=trials(tape,run,seed,live?'':event);
    const data=review(run,experiments,day,cutoff), t=data.last;
    put('review-note',tape.symbol+' · '+day+' · '+(t?
      'Last exit at '+clock.format(new Date(t.exitSeenAt))+' ET · '+t.reason+' · '+usd(t.pnl)+' after fees. Paid '+usd(t.entry)+' and sold at '+usd(t.exit)+'.':
      'No closed paper trades in this window.'));
    const update=data.learning;
    if (update) $('review-note').textContent+=' For '+update.key+' GEX, the required setup score moved from '+pct(update.threshold)+' to '+pct(update.next)+'.';
    $('trial-scores').replaceChildren(...data.policies.map(r=>cell(r.name+' · '+r.count+' closed',usd(r.net))));
    put('review-trend',data.recent==null?'Need '+(10-data.count)+' more closes in this record to compare two groups of five.':
      (data.recent<data.previous?'Performance softened. ':'')+'Last five trades in this record returned '+usd(data.recent)+' versus '+usd(data.previous)+' for the prior five. Small sample.');
    $('condition-scores').replaceChildren(...data.groups.map(g=>line('p',g.key+' · '+g.wins+' wins in '+g.count+' · '+usd(g.net))));
  }
  function details(row) {
    const {p,risk:r,status,side,quote,symbol,rules}=row;
    const signal=body.querySelector('.desk-signal');
    signal.hidden=$('levels').hidden=panel==='learning'||!p;
    if (panel==='learning') {report();return;}
    const note=live?'A saved release pauses new worker entries for 15 minutes on each side. Open positions stay monitored.':
      'A release pauses watch signals and the trend trial for 15 minutes on each side. The original replay stays intact.';
    put('event-message',((event?'Manual release · '+event.replace('T',' ')+' ET. ':'No release entered. ')+note));
    $('budget-meter').hidden=!r||r.invalid;
    put('plan-text','');
    if (!p) {
      for (const el of ['budget-text','market-facts']) put(el,symbol+' · '+status+'. Waiting for a fresh completed minute.');
      return;
    }
    const d=p.desk;
    const bias=side>0?'Up':side<0?'Down':'Neutral';
    const type=quote||d.id ? (side>0?'Call':'Put') : bias;
    put('focus-title',symbol+' · '+usd(p.close)+' · '+type+' · '+status);
    $('mini-trend').style.opacity=row.trail.length>1?'1':'0';
    const conflict=row.opposed?' Most symbols disagree with this direction.':'';
    const message=status==='Paused'?'Economic event window. New entries paused.':status==='Risk limited'?'Check the paper budget and option spread.':
      row.state==='High volatility'?'Large minute ranges. Watch only.':p.why;
    const reason=d.entry && !quote ? ' No fresh bid for the open contract.' :
      quote && r.spread>0.15 ? ' Spread exceeds 15%.' : !quote && !d.entry ? ' No fresh option quote for this direction.' : '';
    put('focus-why',message+reason+conflict+' RSI '+(p.rsi?.toFixed(1)??'—')+' · VWAP '+usd(p.vwap)+' · GEX '+(p.gex==null?'unavailable':p.gex>0?'positive':p.gex<0?'negative':'flat')+
      (d.key?' · '+d.priorCount+' prior outcomes for this setup. Entry threshold '+pct(d.threshold)+'.':''));
    spark(row.trail);
    $('levels').replaceChildren(...(r.cost?[
      cell(d.entry?'Entry':'Ask',usd(r.ask)),cell('Stop bid',usd(r.stop)),cell('Target bid',usd(r.target)),cell('Loss with slippage · 1',usd(r.loss))
    ]:[cell('Trend efficiency',pct(p.trendEfficiency)),cell('Range / price',pct(d.range)),cell('Dark pool',usd(p.pool)),cell('Options',quote?'Check inputs':'Unavailable')]));
    put('market-facts',symbol+' · '+row.state+' · '+(d.volumeRatio==null?'Volume warming up':d.volumeRatio.toFixed(2)+'× recent volume')+
      ' · '+pct(p.trendEfficiency)+' trend efficiency · '+pct(d.range)+' average minute range. '+(p.stockPattern??'No price pattern')+
      '. '+(p.pool==null?'Dark pool unavailable.':'Dark pool level '+usd(p.pool)+'.')+conflict);
    if (r.invalid) {put('budget-text','Use positive amounts, a daily limit within your balance, up to 100% per trade and 0 to 1,000¢ slippage.');return;}
    $('budget-meter').value=100*r.remaining/inputs().dailyLoss;
    put('budget-text',symbol+' · '+usd(r.remaining)+' daily room · '+usd(r.available)+' cash · '+usd(r.budget)+' per-trade ceiling.');
    put('plan-text',!r.cost?'No fresh option quote for this direction. Sizing unavailable.':
      (d.entry?'One paper contract open.':r.quantity+(r.quantity===1?' contract fits':' contracts fit')+' by cost and risk. ')+
      ' Per contract including fees, the cost is '+usd(r.cost)+', planned loss is '+usd(r.loss)+' and the target scenario is '+usd(r.gain)+
      '. Current spread '+pct(r.spread)+'. Fee '+usd(rules.fee)+' per side. Added slippage of '+inputs().slip+'¢ per share models up to '+usd(inputs().slip)+' extra loss per contract.'+
      (r.quantity?' At that size, planned loss is '+usd(r.loss*r.quantity)+'.':''));
  }
  function paint() {
    if (!rows.length) return;
    $('desk').hidden=false;
    const {list,above,count}=rank(rows,inputs(),event,live?Date.now():undefined);
    const row=list.find(r=>r.symbol===focus)??list[0];
    const {symbol,p,status,risk}=row;
    const fresh=list.find(v=>v.p);
    const quotes=rows.map(v=>{
      const hit=list.find(x=>x.symbol===v.symbol);
      return {symbol:v.symbol,close:hit.p?.close,base:hit.trail?.[0],status:hit.status};
    });
    strip(quotes, (live?'Forward':replay.length>1?'Simulated':'Imported')+' · up to 45m',
      fresh?sessionTime(fresh.p.observedAt,fresh.closeMinute):'No current bar');
    put('desk-source',source+(live?'':' · '+p.time.slice(0,10)+' · '+clock.format(new Date(p.observedAt))+' ET'));
    put('breadth',count>1?above+' of '+count+' above VWAP':live?'Updates each minute':'Single symbol');
    put('focus-status',symbol+' · '+status);
    put('focus-regime',row.state??'No current bar');
    put('risk-heading',!risk?.cost?'Risk planner':'Risk planner · '+inputs().slip+'¢ slippage');
    put('focus-risk',risk?.invalid?'Check inputs':p?.desk.entry?'1 open':risk?.cost?risk.quantity+(risk.quantity===1?' contract':' contracts')+' · '+usd(risk.loss)+' risk each':'Awaiting quote');
    put('focus-review',archive?archive.tape.symbol+' · Daily report':'No archive');
    views.update({list,row,archive,index,live,sample:archive?.sample,source:$('desk-source').textContent});
    if (!panel) return;
    if (panel==='watch') {
      const buttons=list.map((item,i)=>{
        const button=line('button','');button.type='button';
        button.append(line('b',(i+1)+'  '+item.symbol),document.createTextNode(item.status));
        button.setAttribute('aria-pressed',String(item.symbol===symbol));
        button.onclick=()=>{focus=item.symbol;paint();$('watchlist').children[i].focus({preventScroll:true});};
        return button;
      });
      $('watchlist').replaceChildren(...buttons);
      put('watch-note',(live?(row.worker?'Saved worker observation. ':'Independent watch simulation. '):'Paper replay. ')+
        'Ranked by state, trend, volume, spread, target versus risk and past outcomes. Confirmed setups still need another quote. Selecting a symbol only changes this panel.');
    }
    details(row);
  }
  async function setEvent(clear) {
    const stamp=version;
    try {
      const next=checkEvent(clear?'':$('event-at').value);
      if (!clear&&!next) throw new Error('Choose a release date and time.');
      if (live) {
        $('event-save').disabled=$('event-clear').disabled=true;
        await request('/api/paper/event',{event:next});
      }
      if (stamp!==version) return;
      event=next;$('event-at').value=next;experiments=null;lastMinute=-1;paint();
    } catch(e) {if(stamp===version) put('event-message',e.message);}
    finally {if(stamp===version) $('event-save').disabled=$('event-clear').disabled=false;}
  }
  for (const btn of tabs) btn.onclick=()=>open(panel===btn.dataset.panel?'':btn.dataset.panel);
  for (const el of $('sizing').querySelectorAll('input')) el.oninput=paint;
  $('event-save').onclick=()=>setEvent(false);$('event-clear').onclick=()=>setEvent(true);
  $('review-day').onchange=report;
  $('desk-close').onclick=()=>{const btn=tabs.find(t=>t.dataset.panel===panel);open('');btn.focus();};
  // Expire the display even if the connection stalls between polls.
  setInterval(()=>{if(live && !document.hidden && rows.some(row=>row.p && Date.now()-Date.parse(row.p.time)>=120000)) paint();},5000);
  return {reset,at,load,refresh,showMap:views.map};
}
