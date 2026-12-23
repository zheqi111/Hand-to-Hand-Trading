import {answer,marketSummary,performance,journey,cash,percent} from './trade-insights.js';
import {remember} from './briefing.js';

const $=id=>document.getElementById(id);
const put=(id,text)=>{$(id).textContent=text;};
const el=(tag,text,cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;};
const shade=n=>n>0?'gain':n<0?'loss':'';
const compact=n=>n==null?'—':Intl.NumberFormat('en',{notation:'compact'}).format(n);
const et=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const stamp=s=>s.slice(0,10)+' · '+et.format(new Date(s))+' ET';
const milestones=['Scan','Setup','Confirm','Monitor','Exit','Review'];
function metric(name,value,cls='') {
  const box=el('div','');
  box.append(el('small',name),el('strong',value,cls));return box;
}
function sparkline(curve,capital) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 500 145');svg.setAttribute('role','img');
  svg.setAttribute('aria-label','Realized paper equity from '+cash(capital)+' to '+cash(capital+curve.at(-1)));
  const low=Math.min(...curve),range=Math.max(.01,Math.max(...curve)-low);
  const y=v=>133-118*(v-low)/range;
  for(const [points,cls] of [[[[0,y(0)],[500,y(0)]],'origin'],[curve.map((v,i)=>[4+i*492/(curve.length-1),y(v)]),'equity']]) {
    const line=document.createElementNS('http://www.w3.org/2000/svg','polyline');
    line.setAttribute('points',points.map(pair=>pair.join(',')).join(' '));line.setAttribute('pathLength','1');
    line.setAttribute('class',cls);svg.append(line);
  }
  $('equity-chart').replaceChildren(svg);
  put('equity-axis',cash(capital)+' start · '+cash(capital+curve.at(-1))+' after '+(curve.length-1)+' closes');
}
function showStats(stats,rules) {
  const {count,total,wins,base,baseCount,events,days}=stats;
  $('perf-body').hidden=!count;
  $('perf-empty').hidden=!!count;
  if (!count) {put('perf-empty','No closed paper trades in this period. Play to an exit or select the full record.');return;}
  $('perf-summary').replaceChildren(metric('Adaptive · '+count+' closed',cash(total),shade(total)),
    metric('Fixed · '+baseCount+' closed',cash(base),shade(base)),metric('Difference',cash(total-base),shade(total-base)),
    metric('Win rate · '+wins+' wins',percent(wins/count)));
  sparkline(stats.curve,rules.balance);
  $('pnl-days').replaceChildren(...days.map(d=>{
    const rate=d.count?d.wins/d.count:0;
    const card=metric(d.day,d.count?cash(d.net):'No fills',shade(d.net));
    const meter=el('meter','');meter.min=0;meter.max=1;meter.value=rate;
    meter.setAttribute('aria-label','Win rate '+d.day);
    if (d.count) card.append(el('small',percent(rate)+' · '+d.wins+' of '+d.count),meter);
    return card;
  }));
  for (const [host,rows] of [['strategy-rank',stats.strategies],['regime-rank',stats.conditions]]) {
    $(host).replaceChildren(...rows.map((v,i)=>{
      const item=el('div','','rank-line');
      const name=host==='regime-rank'&&rows.length>1 && rows[0].net!==rows.at(-1).net?(i===0?'Best · ':i===rows.length-1?'Worst · ':''):'';
      item.append(el('span',name+v.name),el('span',v.wins+'/'+v.count+' won'),el('b',cash(v.net),shade(v.net)));return item;
    }));
  }
  $('threshold-log').replaceChildren(...events.slice().reverse().map(v=>{
    const item=el('div','','rank-line');
    item.append(el('span',stamp(v.at)+' · '+v.key),el('span',v.reason+' · '+cash(v.pnl),shade(v.pnl)),
      el('b',percent(v.prior)+' → '+percent(v.next)));return item;
  }));
  if (!events.length) put('threshold-log','This archive does not include entry weights.');
}

export function insights(select) {
  let state=null,open='',lastRun,lastThrough;
  function renderMap() {
    const {list,row,source}=state;
    const m=marketSummary(list);
    put('map-source',source);
    put('pressure',m.bias);
    $('gauge').hidden=!m.known;$('gauge').value=m.known?m.above/m.known:0;
    put('breadth-count',m.above+' of '+m.known+' above VWAP · '+m.up+' up · '+m.down+' down');
    const host=$('heat-tiles');
    const active=host.contains(document.activeElement);
    host.replaceChildren(...m.tiles.map(v=>{
      const b=el('button','',shade(v.move));b.type='button';
      b.setAttribute('aria-pressed',String(v.symbol===row.symbol));
      const available=v.p && Date.parse(v.p.observedAt)-Date.parse(v.p.time)<120000;
      const quotes=available && (v.calls||v.puts)?v.calls+' C / '+v.puts+' P':'No option quotes';
      b.style.setProperty('--intensity',String(Math.min(.58,.11+Math.abs(v.move??0)*32)));
      b.append(el('b',v.symbol),el('strong',v.move==null?'—':(v.move>0?'+':'')+percent(v.move)),
        el('span',v.status),el('small',quotes),el('small','GEX '+compact(v.p?.gex)));
      b.onclick=()=>{remember(v.symbol);select(v.symbol);};
      return b;
    }));
    if (active) host.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
    $('sectors').replaceChildren(...m.groups.map(g=>metric(g.key+' · '+g.count,percent(g.change),shade(g.change))));
    const read=$('tile-read');
    read.replaceChildren(el('b',row.symbol+' · '+row.status));
    if(row.p) {
      const p=row.p;
      read.append(el('p',row.state+' · '+cash(p.close)+' · VWAP '+cash(p.vwap)+' · RSI '+(p.rsi?.toFixed(1)??'—')),
        el('p',answer('Why wait?',{list,symbol:row.symbol})),
        el('small','Selecting a tile updates the scanner and assistant. The guided SPY lesson stays separate.'));
    } else read.append(el('p','No current candle available for this symbol.'));
  }
  function renderReview() {
    const {archive,index,live,sample}=state;
    const full=live||$('performance-window').value==='record';
    $('performance-window').hidden=live;
    const visible=archive && archive.tape.dataMode!=='iex';
    $('perf-empty').hidden=false;$('perf-body').hidden=true;
    const origin=live?'Recorded forward paper':sample?'Simulated paper':'Imported replay';
    put('performance-source',origin+(archive?' · '+archive.tape.symbol:''));
    if (!visible) {put('perf-empty','No option fills available. Stock-only observations do not generate paper returns.');return;}
    const {run,fixed}=archive;
    const at=run.points[full?run.points.length-1:index].observedAt;
    const through=full?Infinity:Date.parse(at);
    put('performance-source',origin+' · '+archive.tape.symbol+' · '+(full?'Full record':'Through cursor')+' · '+stamp(at));
    if (lastRun===run && through===lastThrough) {
      $('perf-body').hidden=!$('perf-body').dataset.filled;
      $('perf-empty').hidden=!$('perf-body').hidden;return;
    }
    lastRun=run;lastThrough=through;
    const stats=performance(run,fixed,through);
    $('perf-body').dataset.filled=stats.count?'yes':'';
    showStats(stats,run.rules);
  }
  function toggle(next) {
    open=next;
    for(const [key,panel] of [['map','market-map'],['evolution','evolution']]) {
      $(panel).hidden=key!==open;
      $(key+'-toggle').setAttribute('aria-expanded',String(key===open));
    }
    if(open==='map') renderMap();
    if(open==='evolution') renderReview();
  }
  function update(data) {
    state=data;
    $('insights').hidden=$('ask-toggle').hidden=false;
    const {row,archive,index,live,sample}=state;
    const p=live?row.p:archive.run.points[index];
    const symbol=live?row.symbol:archive.tape.symbol;
    const status=journey(p);
    const identity=live?(row.worker?'Forward worker':'Forward watch'):sample?'Simulated':'Imported';
    put('journey-title',symbol+' · '+identity+' journey');
    put('journey-note',(p?et.format(new Date(p.observedAt))+' ET · '+p.label+' · ':'')+status.description);
    const items=milestones.map((name,i)=>{
      const done=i<status.stage || status.exit;
      const step=el('li',name,done?'complete':i===status.stage?'now':'');
      step.prepend(el('b',done?'✓':String(i+1)));
      if (i===status.stage) step.setAttribute('aria-current','step');
      return step;
    });
    $('journey').replaceChildren(...items);
    put('guide-source',identity+' · '+row.symbol+' · '+(row.p?stamp(row.p.observedAt):row.status));
    if (open==='map') renderMap();
    if (open==='evolution') renderReview();
  }
  function ask(q) {
    if(!state||!q.trim())return;
    const {row,list,archive,index,live}=state;
    const through=live?Infinity:Date.parse(archive.run.points[index].observedAt);
    const stats=archive && performance(archive.run,archive.fixed,through);
    const reply=answer(q,{list,symbol:row.symbol,stats,reportSymbol:archive?.tape.symbol});
    const history=$('conversation');
    const turn=el('div','');
    turn.append(el('strong',q.trim()),el('p',reply),el('small',$('guide-source').textContent));
    history.append(turn);
    if (history.children.length>12)history.firstChild.remove();
    history.scrollTop=history.scrollHeight;$('question').value='';
  }
  function assistant(visible) {
    $('guide').hidden=!visible;$('ask-toggle').setAttribute('aria-expanded',String(visible));
    (visible?$('question'):$('ask-toggle')).focus({preventScroll:true});
  }
  $('map-toggle').onclick=()=>toggle(open==='map'?'':'map');
  $('evolution-toggle').onclick=()=>toggle(open==='evolution'?'':'evolution');
  $('performance-window').onchange=renderReview;
  $('ask-toggle').onclick=()=>assistant($('guide').hidden);
  $('guide-close').onclick=()=>assistant(false);
  $('guide').onkeydown=e=>{if(e.key==='Escape')assistant(false);};
  $('ask-form').onsubmit=e=>{e.preventDefault();ask($('question').value);};
  for(const button of $('ask-examples').querySelectorAll('button')) button.onclick=()=>ask(button.textContent);
  function reset() {
    state=null;lastRun=null;toggle('');
    $('question').value='';$('conversation').replaceChildren();$('performance-window').value='cursor';
    $('insights').hidden=$('guide').hidden=$('ask-toggle').hidden=true;
    $('ask-toggle').setAttribute('aria-expanded','false');
  }
  return {update,reset,map:()=>{if(state)toggle('map');}};
}
