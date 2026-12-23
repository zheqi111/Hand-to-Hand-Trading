import {openingStudy,studyLines} from './opening-study.js';
import {setActivity, nextPaint} from './agent-activity.js';
import {simulate,rulesFor,marketTime,walkForward,sessionScore,wideSpread} from './paper-engine.js';
import {sampleTape} from './paper-sample.js';
import {createDesk} from './desk-view.js';
const desk=createDesk(request);
const $ = id=>document.getElementById(id);
const usd = n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n);
const num = n=>n == null ? 'Unavailable' : n.toLocaleString('en-US',{maximumFractionDigits:2});
const percent = n=>n == null ? '—' : (n*100).toFixed(1)+'%';
const et = t=>new Intl.DateTimeFormat('en-US',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/New_York'}).format(new Date(t));
const make = (tag,value)=>{const e=document.createElement(tag); e.textContent=value; return e;};
const opt = (label,value)=>new Option(label,value);
const sample = sampleTape();
let tape, result, baseline, segment, walkRows, openingModel, view='trades', live=false, imported, archiveId='', revision='', pollBusy=false, modeVersion=0;
let selectedTape=sample;
let recordedRows=[], spreadRows=[], replayRows=null;
const sampleRules = ()=>rulesFor({balance:+$('balance').value,dailyLoss:+$('daily-loss').value,stop:+$('stop').value,target:+$('target').value,fee:+$('fee').value});
const say = msg=>{$('message').textContent=msg;};
function tone(node,n) {node.className=n>0?'positive':n<0?'negative':'';}
function display(data,rules,seed={},keep=false) {
  const previousDay=keep?$('day').value:null;
  const compatible=!data.rules || Object.keys(rules).every(k=>rules[k]===rulesFor(data.rules)[k]);
  const initial=compatible ? seed : {};
  const current=simulate(data,rules,initial,true,true,{continueRecorded:keep}), fixed=simulate(data,rules,{},false);
  renderRuns(data, initial, current, fixed, previousDay);
}
function renderRuns(data, initial, current, fixed, previousDay) {
  tape=data; result=current; baseline=fixed;
  openingModel=initial;walkRows=null;replayRows=null;
  const m=result.summary;
  $('results').hidden=false; $('source').textContent=data.source;
  for (const element of document.querySelectorAll('[data-options-results]')) element.hidden=data.dataMode==='iex';
  $('scope').textContent=data.frames.length+' candles · '+result.days.length+' sessions';
  $('net').textContent=usd(m.net); tone($('net'),m.net);
  $('wins').textContent=percent(m.winRate); $('count').textContent=String(m.count); $('dd').textContent=usd(m.drawdown);
  $('symbol-title').replaceChildren(document.createTextNode(data.symbol+' '),make('small','/ 1 min'));
  $('day').replaceChildren(...result.days.map(d=>opt(d.day,d.day)));
  $('day').value=result.days.some(d=>d.day===previousDay) ? previousDay : result.days.at(-1).day;
  desk.load(tape,result,initial,tape===sample);
  resetLesson();
  setDay(); journal();
}
function setDay() {
  if (!result) return;
  segment=[];
  const day=$('day').value;
  tape.frames.forEach((f,i)=>{if(marketTime(Date.parse(f.bar.time)).day===day)segment.push(i);});
  $('opening-study').hidden=tape.symbol!=='SPY';
  if (tape.symbol==='SPY') {
    const study=(live && tape.openingStudy) || openingStudy(segment.map(i=>tape.frames[i]),segment.map(i=>result.points[i]),result.days.find(d=>d.day===day),live);
    $('opening-study-source').textContent=study.source+' · '+day+' · Underlying price movement';
    $('opening-study-lines').replaceChildren(...studyLines(study).map(line=>make('p',line)));
  }
  $('cursor').max=String(segment.length-1); $('cursor').value=$('cursor').max; inspect();
}
function inspect() {
  if(!result || !segment?.length) return;
  const end=+$('cursor').value,index=segment[end],point=result.points[index],bar=tape.frames[index].bar;
  if ($('lesson').hidden) desk.at(index);
  $('clock').textContent=et(point.observedAt)+' ET'; $('signal').textContent=point.label;
  if (tape.dataMode==='iex' && point.label==='Potential' && point.side)
    $('signal').textContent=point.side>0?'Bullish watch':'Bearish watch';
  $('why').textContent=point.why;
  const facts=[['Candle close',usd(bar.close)],['RSI 14',num(point.rsi)],[point.anchor,point.vwap==null?'Unavailable':usd(point.vwap)],['Dark-pool level',point.pool==null?'Unavailable':usd(point.pool)],['Net GEX',point.gex==null?'Unavailable':Intl.NumberFormat('en',{notation:'compact'}).format(point.gex)],['Opening review',point.opening],['Data recovery',point.recovery||'None']];
  if (tape.dataMode === 'iex') {
    const snapshot = tape.frames[index].gex;
    if (snapshot && point.gex != null) facts.push(['Reviewed GEX source',snapshot.source],['GEX observation time',et(snapshot.time)+' ET']);
  }
  if (point.review) {
    const r=point.review;
    facts.push(['Conditional premium scenario',r.pct+'% gross on '+r.contract],
      ['Required exit bid',usd(r.thresholdBid)+' from a '+usd(r.ask)+' ask'],
      ['Earlier contract bids',r.touches+' of '+r.samples+' at or above target, high '+usd(r.priorHighBid)],
      ['Confirmation',r.relativeVolume.toFixed(2)+'x preceding volume, trend efficiency '+percent(r.efficiency)+', '+r.minutesLeft+' min left']);
  }
  $('evidence').replaceChildren(...facts.flatMap(([k,v])=>[make('dt',k),make('dd',v)]));
  draw(end);
}
function draw(end,el=$('chart'),indices=segment) {
  const width=el.clientWidth,height=el.clientHeight;
  if (!width || !height) return;
  const dpr=window.devicePixelRatio||1; el.width=width*dpr; el.height=height*dpr;
  const g=el.getContext('2d');g.scale(dpr,dpr);
  const left=3,right=width-54,top=10,bottom=height-23;
  const windowSize=Math.max(24,Math.min(95,Math.floor((right-left)/6)));
  const chosen=indices.slice(Math.max(0,end-windowSize+1),end+1);
  const bars=chosen.map(i=>tape.frames[i].bar),points=chosen.map(i=>result.points[i]);
  const values=points.flatMap((p,j)=>[bars[j].high,bars[j].low,...(p.vwap!=null?[p.vwap]:[])]);
  const spread=Math.max(0.05,Math.max(...values)-Math.min(...values)),min=Math.min(...values)-spread*0.12,max=Math.max(...values)+spread*0.12;
  const y=v=>top+(max-v)/(max-min)*(bottom-top),step=(right-left)/chosen.length,x=j=>left+(j+0.5)*step;
  const line=(ax,ay,bx,by,color)=>{g.strokeStyle=color;g.beginPath();g.moveTo(ax,ay);g.lineTo(bx,by);g.stroke();};
  g.font='11px system-ui';g.fillStyle='#a3b4b5';
  for(let i=0;i<5;i++){const value=min+(max-min)*i/4;line(left,y(value),right,y(value),'#2d383e');g.fillText(value.toFixed(2),right+5,y(value)+4);}
  bars.forEach((b,j)=>{const color=b.close>=b.open?'#74d2ad':'#f29c98';g.fillStyle=color;line(x(j),y(b.high),x(j),y(b.low),color);
    const bw=Math.max(2,step*0.64);g.fillRect(x(j)-bw/2,Math.min(y(b.open),y(b.close)),bw,Math.max(1,Math.abs(y(b.open)-y(b.close))));});
  g.lineWidth=1.6;for(let j=1;j<points.length;j++){if(points[j-1].vwap!=null && points[j].vwap!=null)line(x(j-1),y(points[j-1].vwap),x(j),y(points[j].vwap),'#f4c677');}g.lineWidth=1;
  points.forEach((p,j)=>{const entry=p.label==='Paper entry';if(!entry && !['Stop loss','Take profit','Session exit','Trend exit'].includes(p.label))return;
    g.fillStyle=entry?'#c0ec80':'#f3c7e1';const py=entry?y(bars[j].low)+5:y(bars[j].high)-5;
    g.beginPath();if(entry){g.moveTo(x(j),py-3);g.lineTo(x(j)+4,py);g.lineTo(x(j),py+3);g.lineTo(x(j)-4,py);g.closePath();}else g.arc(x(j),py,3,0,2*Math.PI);g.fill();});
  g.fillStyle='#a3b4b5';const ticks=[0,Math.floor((bars.length-1)/2),bars.length-1];
  for(const j of new Set(ticks)){g.textAlign=j===0?'left':j===bars.length-1?'right':'center';g.fillText(et(bars[j].time),x(j),height-3);}
}
// The lesson follows the exact observations used by the sample simulation.
let lessonTrade, lessonFrames, entryFrame, lessonTimer, practiceExit;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const decisions = new Map();
let choice = null;

function recordDecision() {
  const index = Number($('examples').value);
  const agent = lessonTrade.pnl;
  const net = choice==='Skip' ? 0 : practiceExit?.net ?? agent;
  decisions.set(index,{agent, net, action:practiceExit ? 'Sold at '+practiceExit.time : choice});
  let yours = 0, theirs = 0;
  const log = $('practice-log');
  log.replaceChildren();
  for (const [number,row] of decisions) {
    yours += Math.round(row.net*100);
    theirs += Math.round(row.agent*100);
    const link = make('button','Trade '+(number+1));
    link.onclick = () => {
      chooseTrade(number);
      $('play-trade').focus();
    };
    log.append(cells([link,row.action,usd(row.net),usd(row.agent),usd(row.net-row.agent)]));
  }
  $('practice-progress').max = result.trades.length;
  $('practice-progress').value = decisions.size;
  $('practice-count').textContent = decisions.size+' of '+result.trades.length+' practiced';
  for (const [id,cents] of [['practice-net',yours],['practice-agent',theirs],['practice-edge',yours-theirs]]) {
    $(id).textContent = usd(cents/100);
    tone($(id),cents);
  }
  $('practice-score').hidden = false;
}

function marketReadings(point,side) {
  const checks = $('checks');
  checks.replaceChildren();
  function reading(name,value,aligned) {
    const card = make('div','');
    const label = make('b',value);
    label.className = aligned ? 'positive' : 'neutral';
    card.append(make('span',name),label);
    checks.append(card);
  }
  const gap = point.close-point.vwap;
  reading('Price vs VWAP',usd(Math.abs(gap))+(gap>=0?' above':' below'),side*gap>0);
  reading('Momentum',point.rsi>=53?'Rising':point.rsi<=47?'Falling':'Mixed',side*(point.rsi-50)>=3);
  reading('Trend efficiency',percent(point.trendEfficiency),point.trendEfficiency>=0.32);
}

function resetLesson() {
  pauseLesson();
  decisions.clear();
  $('practice-score').hidden = true;
  $('lesson').hidden = live || tape !== sample || !result.trades.length;
  if ($('lesson').hidden) return;
  $('examples').replaceChildren(...result.trades.map((trade,index) =>
    opt('Trade '+(index+1)+' of '+result.trades.length+' · '+et(trade.entrySeenAt)+' ET',index)));
  chooseTrade(0);
}

function chooseTrade(index) {
  pauseLesson();
  lessonTrade = result.trades[index];
  choice = null;
  practiceExit = null;
  $('examples').value = String(index);
  $('prior-example').disabled = index === 0;
  $('next-example').disabled = index === result.trades.length-1;
  const entry = tape.frames.findIndex(frame=>frame.at===lessonTrade.entrySeenAt);
  const exit = tape.frames.findIndex(frame=>frame.at===lessonTrade.exitSeenAt);
  const day = lessonTrade.entrySeenAt.slice(0,10);
  const start = Math.max(tape.frames.findIndex(frame=>frame.at.startsWith(day)),entry-45);
  lessonFrames = Array.from({length:exit-start+1},(_,i)=>start+i);
  entryFrame = entry-start;
  $('seek').min = entryFrame-1;
  $('seek').max = exit-start;
  showMoment(entryFrame-1);
}

function pauseLesson() {
  clearInterval(lessonTimer);
  lessonTimer = null;
  $('lesson').classList.remove('playing');
}

function showMoment(moment) {
  const slider = $('seek');
  slider.value = moment;
  const index = lessonFrames[moment];
  desk.at(index);
  const point = result.points[index];
  const frame = tape.frames[index];
  const trade = lessonTrade;
  const setup = moment < entryFrame;
  const done = moment === Number(slider.max);
  if (setup || !done && choice==='Skip') choice = null;
  if (done && choice) recordDecision();
  $('skip-trade').hidden = !setup;
  $('continue-trade').hidden = !done || !result.trades.some((_,i)=>i!==Number($('examples').value) && !decisions.has(i));
  marketReadings(point,trade.side);
  const direction = trade.side>0 ? 'call' : 'put';
  const phase = setup ? 'setup' : done ? 'exit' : 'entry';
  for (const name of ['setup','entry','exit']) {
    $(name+'-step').setAttribute('aria-pressed',String(name===phase));
  }
  $('back-minute').disabled = setup;
  $('next-minute').disabled = done;
  $('spot').textContent = usd(frame.bar.close);
  $('stamp').textContent = frame.at.slice(5,10)+' · '+et(frame.at)+' ET';
  $('momentum').textContent = 'RSI '+(point.rsi == null ? '—' : point.rsi.toFixed(1));
  $('seek').setAttribute('aria-valuetext',et(frame.at)+' ET · '+point.label);
  draw(moment,$('lesson-chart'),lessonFrames);
  const bid = frame.quotes.find(q=>q.id===trade.id)?.bid;
  $('bid-track').hidden = setup || done || !(bid>0);
  if (!$('bid-track').hidden) {
    const fraction = (bid-trade.stopBid)/(trade.targetBid-trade.stopBid);
    $('bid-marker').style.left = Math.max(0,Math.min(1,fraction))*100+'%';
  }
  const sellNow = $('try-exit');
  sellNow.hidden = setup || done || !(bid>0);
  const ticket = $('ticket');
  ticket.replaceChildren();
  function item(key,value,change) {
    const price = make('b',value);
    if (change !== undefined) tone(price,change);
    ticket.append(make('span',key),price);
  }
  let title, copy;
  if (setup) {
    title = 'Watch for a '+direction;
    const move = trade.side>0?'up':'down';
    const pattern = trade.strategy==='Breakout' ? 'SPY broke '+(trade.side>0?'above the previous five highs':'below the previous five lows') : 'SPY resumed moving '+move+' after a brief reversal';
    copy = pattern+'. The agent expects a move '+move+' and will simulate buying one '+direction+' if the next candle confirms.';
    item('Setup',trade.strategy);
    item('Average price · VWAP',point.vwap==null?'Unavailable':usd(point.vwap));
    item('Paper position','Waiting');
  } else if (done) {
    title = trade.reason;
    copy = 'The agent sold at the available bid. '+(trade.reason==='Stop loss'?'The bid reached or fell below the stop. ':trade.reason==='Take profit'?'The bid reached or passed the target. ':'')+'The result includes both fees.';
    item('Buy price × 100',usd(trade.entry*100));
    item('Sell price × 100',usd(trade.exit*100));
    item('Total fees',usd(result.rules.fee*2));
    item('Agent result',usd(trade.pnl),trade.pnl);
    if (choice==='Skip') {
      title = 'You stayed in cash';
      copy = 'The agent exited on '+trade.reason.toLowerCase()+'. '+(trade.pnl<0?'You avoided a loss of ': 'You passed up a gain of ')+usd(Math.abs(trade.pnl))+'.';
      item('Your result',usd(0));
    } else if (practiceExit) {
      const difference = practiceExit.net-trade.pnl;
      item('Your exit · '+practiceExit.time,usd(practiceExit.net),practiceExit.net);
      item('Your result vs agent',usd(difference),difference);
      copy = 'You practiced selling at '+usd(practiceExit.bid)+'. The agent sold at '+usd(trade.exit)+'. Both results include fees.';
    } else if (choice==='Take') item('Your result',usd(trade.pnl),trade.pnl);
  } else {
    title = moment===entryFrame?'Bought one '+direction:'Tracking the '+direction;
    copy = 'One contract costs 100 times the option price plus a fee. Watch the bid, the price available to sell. A stop can fill below plan.';
    item('Cost with entry fee',usd(trade.entry*100+result.rules.fee));
    item('Option bid',bid>0?usd(bid):'Unavailable');
    item('Stop / target',usd(trade.stopBid)+' / '+usd(trade.targetBid));
    item('Planned loss',usd(trade.plannedLoss));
    if (bid>0) {
      const net = Math.round(((bid-trade.entry)*100-2*result.rules.fee)*100)/100;
      item('If sold now',usd(net),net);
      sellNow.onclick = () => {
        choice = 'Take';
        practiceExit = {net,bid,time:et(frame.at)+' ET'};
        jumpTo(Number(slider.max));
      };
    }
  }
  $('reading').textContent = done?'EXIT FILLED':setup?'CHECKING THE SETUP':lessonTimer?'ANALYZING EACH MINUTE':'PAPER POSITION OPEN';
  $('lesson-title').textContent = title;
  $('lesson-copy').textContent = copy;
  $('play-trade').textContent = lessonTimer?'Pause':done?'Try again':setup?'Take paper trade →':reducedMotion.matches?'Show exit →':'▶  Play to exit';
  if (!lessonTimer) $('announcement').textContent = title+'. '+copy;
}

function jumpTo(moment) {
  pauseLesson();
  if (moment<Number($('seek').max)) practiceExit = null;
  showMoment(moment);
}
$('skip-trade').onclick = () => {
  choice = 'Skip';
  jumpTo(Number($('seek').max));
};
$('continue-trade').onclick = () => {
  const current = Number($('examples').value);
  for (let offset=1;offset<=result.trades.length;offset++) {
    const index = (current+offset)%result.trades.length;
    if (index!==current && !decisions.has(index)) {
      chooseTrade(index);
      $('play-trade').focus();
      return;
    }
  }
};
$('play-trade').onclick = () => {
  const current = Number($('seek').value);
  const end = Number($('seek').max);
  if (lessonTimer) return jumpTo(current);
  if (current===end) return jumpTo(entryFrame-1);
  if (current<entryFrame) {
    choice = 'Take';
    return jumpTo(entryFrame);
  }
  if (reducedMotion.matches) return jumpTo(end);
  $('lesson').classList.add('playing');
  lessonTimer = setInterval(()=>{
    const next = Number($('seek').value)+1;
    if (next>=end) jumpTo(end);
    else showMoment(next);
  },Math.min(550,Math.max(110,9000/(end-current))));
  showMoment(current);
};
$('examples').onchange = () => chooseTrade(Number($('examples').value));
$('prior-example').onclick = () => chooseTrade(Number($('examples').value)-1);
$('next-example').onclick = () => chooseTrade(Number($('examples').value)+1);
$('setup-step').onclick = () => jumpTo(entryFrame-1);
$('entry-step').onclick = () => jumpTo(entryFrame);
$('exit-step').onclick = () => jumpTo(Number($('seek').max));
$('seek').oninput = () => jumpTo(Number($('seek').value));
$('back-minute').onclick = () => jumpTo(Number($('seek').value)-1);
$('next-minute').onclick = () => jumpTo(Number($('seek').value)+1);
new ResizeObserver(()=>{
  if (!$('lesson').hidden) draw(Number($('seek').value),$('lesson-chart'),lessonFrames);
}).observe($('lesson-chart'));

function columns(labels){const row=make('tr','');row.append(...labels.map(s=>make('th',s)));$('columns').replaceChildren(row);}
function cells(values){const tr=make('tr','');for(const value of values){const td=make('td','');td.append(value instanceof Node?value:document.createTextNode(String(value)));tr.append(td);}return tr;}
function currentScore() {
  if(live) return recordedRows;
  if(replayRows) return replayRows;
  let seed=openingModel, history=tape.openingSeed??{}, capital=result.rules.balance;
  replayRows=[];
  const sessions=new Map();
  for(const f of tape.frames) {
    const day=marketTime(Date.parse(f.at)).day;
    if(!sessions.has(day)) sessions.set(day,[]);
    sessions.get(day).push(f);
  }
  for(const [day,frames] of sessions) {
    const slice={...tape,frames,openingSeed:history,quoteEvents:(tape.quoteEvents??[]).filter(e=>marketTime(Date.parse(e.at)).day===day)};
    replayRows.push(...sessionScore(slice,result.rules,seed,{initialCapital:capital}));
    const trained=simulate(slice,result.rules,seed,true,true,{initialCapital:capital});
    seed=trained.model;history=trained.openingHistory;capital=trained.account.cash;
  }
  return replayRows;
}
function showAccount() {
  if(!result)return;
  if (tape.dataMode === 'iex') {
    $('account-status').textContent='Stock observations from IEX. Options fills, win rates and dark-pool data are unavailable in this session.';
    return;
  }
  const a=result.account,p=result.position;
  const text=['Paper equity '+usd(a.equity),'Cash '+usd(a.cash),'Day P&L '+usd(a.dailyPnl),
    a.locked?'Daily loss lock active':'Daily loss limit '+usd(result.rules.dailyLoss)];
  if(p){
    const last=tape.quoteEvents?.at(-1)?.at;
    const clock=live&&marketTime(Date.now()).day===result.days.at(-1).day?Date.now():
      Math.max(Date.parse(tape.frames.at(-1).at),last?Date.parse(last):0);
    text.push('Last bid '+usd(p.lastBid)+' at '+et(p.lastBidTime)+' ET, '+Math.max(0,Math.floor((clock-Date.parse(p.lastBidTime))/1000))+' seconds old');
  }
  $('account-status').textContent=text.join(' · ');
}
function journal(){
  if(!result)return;
  if(tape.dataMode==='iex'){showAccount();return;}
  for(const b of document.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view===view));
  const rows=[];
  $('trade-tools').hidden=view!=='trades';
  $('score-controls').hidden=view!=='scorecard';
  showAccount();
  if(view==='trades'){
    columns(['Exit time, ET','Contract','Setup','Entry ask','Planned loss / budget','Reviewed premium scenario','Exit bid','Exit reason','Net P&L']);
    $('detail').textContent='One contract per fill. P&L includes the bid/ask spread and '+usd(result.rules.fee)+' per side.';
    const outcome = $('trade-outcome').value;
    const order = $('trade-order').value;
    const selected = [...result.trades].reverse().filter(trade => {
      if (outcome === 'gain') return trade.pnl > 0;
      if (outcome === 'loss') return trade.pnl < 0;
      if (outcome === 'flat') return trade.pnl === 0;
      return true;
    });
    if (order !== 'latest') selected.sort((a,b) => order === 'highest' ? b.pnl-a.pnl : a.pnl-b.pnl);
    const net = selected.reduce((total, trade) => total + trade.pnl, 0);
    $('trade-totals').textContent = selected.length + ' of ' + result.trades.length + ' trades · Net paper P&L ' + usd(net);
    $('reset-trades').disabled = outcome === 'all' && order === 'latest';
    for(const t of selected){
      const day=marketTime(Date.parse(t.exitTime)).day;
      const jump=make('button',day.slice(5)+' · '+et(t.exitTime));
      jump.onclick=()=>{ $('day').value=day;setDay();const j=segment.findLastIndex(i=>Date.parse(tape.frames[i].at)<=Date.parse(t.exitSeenAt));if(j>=0){$('cursor').value=j;inspect();$('chart').scrollIntoView({block:'center'});}};
      const pnl=make('span',usd(t.pnl));tone(pnl,t.pnl);rows.push(cells([jump,t.id,t.strategy,usd(t.entry),t.plannedLoss==null?'Not recorded':usd(t.plannedLoss)+' / '+usd(t.riskBudget),t.review?t.review.pct+'% gross / bid '+usd(t.review.thresholdBid):'None',usd(t.exit),t.reason,pnl]));
    }
  }else if(view==='entry-hour' || view==='hold-time'){
    const hourly = view==='entry-hour';
    columns([hourly?'Entry hour ET':'Time held','Closed trades','Wins','Win rate','Net P&L','Average trade']);
    $('detail').textContent=hourly?'Trades grouped by the hour of their entry fill in New York.':'Elapsed time between entry and exit fills for closed paper trades.';
    const buckets = new Map();
    const durations = ['Under 5 min','5 to under 15 min','15 to under 30 min','30 min or longer'];
    for (const t of result.trades) {
      const start=Date.parse(t.entryTime), minutes=(Date.parse(t.exitTime)-start)/60000;
      const label=hourly && Number.isFinite(start) ? et(start).slice(0,2)+':00' :
        !hourly && minutes>=0 ? durations[Number(minutes>=5)+Number(minutes>=15)+Number(minutes>=30)] : 'Unknown';
      const g=buckets.get(label) || {n:0,wins:0,net:0};
      g.n++; g.wins+=Number(t.pnl>0); g.net+=t.pnl;
      buckets.set(label,g);
    }
    const labels=hourly?[...buckets.keys()].sort():[...durations,'Unknown'];
    for (const label of labels) {
      const g=buckets.get(label);
      if(g) rows.push(cells([label,g.n,g.wins,percent(g.wins/g.n),usd(g.net),usd(g.net/g.n)]));
    }
  }else if(view==='cost-trial'){
    columns(['Extra cost per side per contract','Closed trades','Extra total cost','Adjusted net P&L','Adjusted win rate']);
    $('detail').textContent='Hypothetical extra execution costs on both sides of each one-contract trade. Recorded fills and trade selection stay fixed.';
    if(result.trades.length) for (const side of [0,0.50,1,2.50,5]) {
      const n=result.trades.length, cost=2*side*n;
      const wins=result.trades.filter(t=>Math.round(t.pnl*100)>side*200).length;
      rows.push(cells([usd(side),n,usd(cost),usd(result.summary.net-cost),percent(wins/n)]));
    }
  }else if(view==='exit-review'){
    columns(['Exit reason','Closed trades','Winners','Win rate','Net P&L','Average P&L']);
    $('detail').textContent='Closed paper trades grouped by their recorded exit reason. Gains and losses include fees.';
    const groups = new Map();
    for (const t of result.trades) {
      const reason = t.reason || 'Unspecified';
      const group = groups.get(reason) || {count:0,wins:0,net:0};
      group.count++;
      group.wins += Number(t.pnl > 0);
      group.net += t.pnl;
      groups.set(reason,group);
    }
    for (const [reason,g] of [...groups].sort((a,b)=>a[1].net-b[1].net))
      rows.push(cells([reason,g.count,g.wins,percent(g.wins/g.count),usd(g.net),usd(g.net/g.count)]));
  }else if(view==='risk-review'){
    columns(['Closed trade','Exit reason','Planned loss','Actual loss','Loss above plan']);
    const losses = result.trades.filter(t=>t.pnl<0);
    let breaches = 0, measured = 0;
    const overage = t => Number.isFinite(t.plannedLoss) ? Math.max(0,Math.round((-t.pnl-t.plannedLoss)*100)) : null;
    for (const t of losses.sort((a,b)=>(overage(b) ?? -1)-(overage(a) ?? -1))) {
      const extra = overage(t);
      if (extra !== null) {
        measured++;
        breaches += Number(extra>0);
      }
      rows.push(cells([t.id,t.reason,extra===null?'Unavailable':usd(t.plannedLoss),usd(-t.pnl),extra===null?'Unavailable':usd(extra/100)]));
    }
    $('detail').textContent=breaches+' of '+measured+' measured losses exceeded the entry plan. '+(losses.length-measured)+' losses have no recorded plan.';
  }else if(view==='drawdowns'){
    columns(['First losing exit ET','Deepest point ET','Maximum decline','Recovered ET','Trades through recovery or latest exit']);
    $('detail').textContent='Each decline starts below the prior high in cumulative closed-trade P&L. Recovery occurs when closed trades regain that high.';
    const stamp = t => marketTime(Date.parse(t)).day+' '+et(t);
    let net = 0, peak = 0, episode = null;
    const episodes = [];
    for (const t of [...result.trades].sort((a,b)=>Date.parse(a.exitSeenAt || a.exitTime)-Date.parse(b.exitSeenAt || b.exitTime))) {
      const at = t.exitSeenAt || t.exitTime;
      net += Math.round(t.pnl*100);
      if (!episode && net<peak) {
        episode = {start:at,trough:at,depth:0,count:0};
        episodes.push(episode);
      }
      if (episode) {
        episode.count++;
        if (peak-net>episode.depth) {episode.depth=peak-net;episode.trough=at;}
        if (net>=peak) {episode.recovery=at;episode=null;}
      }
      peak=Math.max(peak,net);
    }
    for (const e of episodes.reverse()) rows.push(cells([stamp(e.start),stamp(e.trough),usd(e.depth/100),e.recovery?stamp(e.recovery):'Still below peak',e.count]));
    if (!rows.length) { const row=cells(['No closed-trade drawdown in this selection.']);row.firstChild.colSpan=5;rows.push(row); }
  }else if(view==='cancelled'){
    columns(['Cancelled at ET','Contract','Setup','Reason']);
    $('detail').textContent='Each rejected fill retains its original decision and the reason it was cancelled.';
    for(const c of [...result.cancellations].reverse()) rows.push(cells([et(c.time),c.id,c.strategy,c.reason]));
  }else if(view==='spread'){
    columns(['Session','Paper policy','Closed trades','Win rate','Net P&L','Average trade','Drawdown','Open']);
    $('detail').textContent=live?'All forward sessions collected since the trial began. Each pair starts with the same account and learning history. The totals show the worst individual session drawdown.':
      'Replay comparison on the selected tape. Each policy uses the same recorded observations. Older tapes may lack intraminute quotes for alternative contracts.';
    const comparison=live ? spreadRows : [result,simulate(tape,result.rules,openingModel,true,true,{spreadCap:wideSpread})]
      .map((run,i)=>({id:'Replay',policy:i?'20% trial':'15% current',...run.summary,open:run.position?1:0}));
    const totals=[];
    if (live && comparison.length) {
      for (const key of new Set(comparison.map(row=>row.challenger+' / '+row.policy))) {
        const [challenger,policy]=key.split(' / ');
        const paired=comparison.filter(row=>row.challenger===challenger && row.policy===policy);
        const sum=key=>paired.reduce((total,row)=>total+row[key],0);
        const count=sum('count'),net=sum('net');
        totals.push({id:'15% vs '+challenger+' total',policy,count,winRate:count?sum('wins')/count:null,net,
          expectancy:count?net/count:null,drawdown:paired.reduce((worst,row)=>Math.max(worst,row.drawdown),0),open:sum('open')});
      }
    }
    for (const m of [...totals,...comparison]) rows.push(cells([m.id,m.policy,m.count,percent(m.winRate),usd(m.net),
      m.expectancy==null?'N/A':usd(m.expectancy),usd(m.drawdown),m.open]));
  }else if(view==='scorecard'){
    columns(['Date','Symbol','Policy','Group','Trades','Net P&L','Average trade','Drawdown','Open','Unpriced']);
    $('detail').textContent=(live?'Recorded forward sessions. ':tape.source+'. ')+
      'Both policies start with frozen opening weights and use identical minute quotes. Session drawdown uses available bids. Group drawdown uses closed trades.';
    for(const r of currentScore().filter(r=>r.dimension===$('score-group').value && ($('score-symbol').value==='All'||r.symbol===$('score-symbol').value))){
      rows.push(cells([r.day,r.symbol,r.policy,r.value,r.count,usd(r.net),r.expectancy==null?'—':usd(r.expectancy),usd(r.drawdown),r.open??'—',r.unpriced??'—']));
    }
  }else if(view==='opening'){
    columns(['Session','09:35 thesis','Prior aligned days','10:00 review','Strategy','Chosen P&L','Keep original P&L','Evidence','Gap recovery ET']);
    $('detail').textContent='Both comparisons freeze learning at the open. Invalidation requires checking direction, VWAP and efficiency at 10:00 ET.';
    walkRows??=walkForward(tape,result.rules,openingModel);
    for(const row of walkRows) {
      const d=row.opening,t=d.thesis,v=d.decision;
      const evidence=v?'Close '+usd(v.close)+' · VWAP '+usd(v.vwap)+' · efficiency '+num(v.efficiency):'Opening evidence incomplete';
      rows.push(cells([d.day,t?t.direction+' / '+t.style:'Pending',t?t.priorAligned+' of '+t.priorDays:'—',d.opening,d.style,
        usd(row.frozen.net),usd(row.keepOpening.net),evidence+'. '+d.review,(d.gaps??[]).map(g=>et(g.detected)+' → '+(g.resumed?et(g.resumed):'pending')).join(', ')||'Complete']));
    }
  }else if(view==='holdout'){
    columns(['Test session','Prior closed trades','Frozen trades','Frozen win rate','Frozen net P&L','Fixed net P&L']);
    $('detail').textContent='Each session is tested with the weights it had at the open. That day’s results become available for the next session. Net P&L covers closed trades.';
    walkRows??=walkForward(tape,result.rules,openingModel);
    for(const row of walkRows)rows.push(cells([row.day,row.prior,row.trained?row.frozen.count:'Warm-up',row.trained?percent(row.frozen.winRate):'—',row.trained?usd(row.frozen.net):'—',row.trained?usd(row.fixed.net):'—']));
  }else{
    columns(['Setup and GEX regime','Closed examples','Next threshold adjustment']);
    $('detail').textContent='Adaptive rules earned '+usd(result.summary.net)+' across '+result.summary.count+' closed trades. Fixed rules earned '+usd(baseline.summary.net)+' across '+baseline.summary.count+' on the same tape. Negative adjustments make the next entry easier.';
    for(const [key,s] of Object.entries(result.model)){const adjust=-Math.max(-0.12,Math.min(0.12,s.reward/(s.count+5)));rows.push(cells([key,s.count,(adjust*100).toFixed(1)+' points']));}
  }
  if(!rows.length){const empty={spread:'Forward comparison begins with the first new session recorded after installation.',trades:result.trades.length ? 'No closed trades match this outcome.' : 'No paper positions have closed.',cancelled:'No cancelled entries.',scorecard:'No sessions match these filters.'};const tr=cells([empty[view]??'No closed examples yet.']);tr.firstChild.colSpan=7;rows.push(tr);}
  $('rows').replaceChildren(...rows);
  const pos=result.position;const open=pos?'Open at last observation: '+pos.id+' · Entry '+usd(pos.entry)+' · Stop bid '+usd(pos.stopBid)+' · Target bid '+usd(pos.targetBid)+'.':'';
  $('open-position').textContent=[open,pos?.review?'Reviewed '+pos.review.pct+'% gross premium scenario at an exit bid of '+usd(pos.review.thresholdBid)+'.':'',result.unresolved.length?result.unresolved.length+' earlier positions lack a closing quote and are excluded from realized P&L.':''].filter(Boolean).join(' ');
}
function download(value,name){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('export').onclick=()=>download({symbol:tape.symbol,source:tape.source,rules:result.rules,summary:result.summary,fixed:baseline.summary,walkForward:walkRows??walkForward(tape,result.rules,openingModel),days:result.days,trades:result.trades,model:result.model,open:result.position,unresolved:result.unresolved,cancellations:result.cancellations,account:result.account,openingHistory:result.openingHistory},'paper-results.json');
$('trade-outcome').onchange = $('trade-order').onchange = journal;
$('reset-trades').onclick = () => {
  $('trade-outcome').value = 'all';
  $('trade-order').value = 'latest';
  journal();
  $('trade-outcome').focus();
};
$('score-symbol').onchange=journal;$('score-group').onchange=journal;
$('export-score').onclick=()=>download({source:live?'Recorded forward sessions':tape.source,rows:currentScore()},'paper-scorecard.json');
$('export-tape').onclick=()=>download(tape,'paper-tape.json');
$('cursor').oninput=inspect;$('day').onchange=setDay;
new ResizeObserver(()=>{if(!$('results').hidden && result)draw(+$('cursor').value);}).observe($('chart'));
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>{view=b.dataset.view;journal();if(live && ['scorecard','spread'].includes(view))void liveData();};
function replay(){try{display(selectedTape,sampleRules(),selectedTape.seed??{});say('');}catch(e){say(e.message);}}
let replayVersion = 0;
function stopReplay() {
  replayVersion++;
  $('run').disabled = false;
}
async function runReplay() {
  const version = ++replayVersion;
  $('run').disabled = true;
  try {
    const data = selectedTape, rules = sampleRules();
    const initial = !data.rules || Object.keys(rules).every(k => rules[k] === rulesFor(data.rules)[k]) ? data.seed ?? {} : {};
    setActivity('running', 'Replaying minute candles and evaluating entries…');
    await nextPaint();
    if (version !== replayVersion) return;
    const current = simulate(data, rules, initial, true, true);
    setActivity('running', 'Comparing fills against the fixed rules…');
    await nextPaint();
    if (version !== replayVersion) return;
    const fixed = simulate(data, rules, {}, false);
    renderRuns(data, initial, current, fixed, null);
    say('');
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches && segment.length > 1) {
      setActivity('running', 'Playing the last session on the candle chart…');
      const started = performance.now();
      await new Promise(resolve => {
        function frame(now) {
          if (version !== replayVersion || document.hidden) { resolve(); return; }
          const progress = Math.min(1, (now - started) / 1050);
          $('cursor').value = String(Math.round(progress * (segment.length - 1)));
          inspect();
          if (progress === 1) resolve(); else requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      });
    }
    if (version === replayVersion) setActivity('complete', data.dataMode==='iex' ? 'IEX stock observation replay complete.' : 'Replay complete · ' + current.summary.count + ' closed trades.');
  } catch (error) {
    if (version === replayVersion) { setActivity('error', error.message); say(error.message); }
  } finally {
    if (version === replayVersion) $('run').disabled = false;
  }
}
$('run').onclick = runReplay;
for (const id of ['cursor','day','dataset','target','stop','fee','balance','daily-loss']) {
  $(id).addEventListener('input', () => {
    if (!$('run').disabled) return;
    stopReplay();
    setActivity('idle', 'Ready. Run a replay with the current settings.');
  });
}
$('dataset').onchange=()=>{if($('dataset').value==='file'){ $('dataset').value=selectedTape===sample?'sample':'imported';$('file').click();}
  else{selectedTape=$('dataset').value==='sample'?sample:imported;replay();}};
$('file').onchange=async()=>{try{const file=$('file').files[0];if(!file)return;if(file.size>32*1024*1024)throw new Error('Choose a tape smaller than 32 MB.');
  const data=JSON.parse(await file.text()),rules=data.rules?rulesFor(data.rules):sampleRules();
  display(data,rules,data.seed??{});imported=data;selectedTape=data;
  $('stop').value=rules.stop;$('target').value=rules.target;$('fee').value=rules.fee;$('balance').value=rules.balance;$('daily-loss').value=rules.dailyLoss;
  let o=$('dataset').querySelector('option[value=imported]');if(!o){o=opt('','imported');$('dataset').add(o,1);}o.textContent=file.name;$('dataset').value='imported';say('');
}catch(e){say('Import failed. '+e.message);}finally{$('file').value='';}};
async function request(path,body){const res=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const data=await res.json();if(!res.ok)throw new Error(data.error);return data;}
async function liveData(sync=false){
  if(!live||pollBusy)return;pollBusy=true;const version=modeVersion;
  try{
    const s=await request('/api/paper');if(version!==modeVersion)return;
    void desk.refresh(s.config);
    const stocksOnly = !s.feeds.whales;
    const mode = stocksOnly ? 'IEX stock monitor · Reviewed GEX uploads' : 'SIP and OPRA paper trading · Unusual Whales';
    const state = [mode,s.feedWarning,s.feeds.alpaca ? '' : 'Alpaca paper key and secret required',s.status,s.lastCheck ? 'Last check '+et(s.lastCheck)+' ET' : '',stocksOnly ? '' : s.quoteStatus].filter(Boolean).join(' · ');
    $('feed-state').textContent=state;
    setActivity(s.config.enabled ? 'running' : 'idle', s.config.enabled ? s.status : 'Worker paused.');
    $('start').disabled=s.config.enabled || !s.feeds.alpaca;
    $('pause').disabled=!s.config.enabled;
    $('start').textContent=stocksOnly ? 'Start stock monitor' : 'Start worker';
    $('pause').textContent=stocksOnly ? 'Pause stock monitor' : 'Pause new entries';
    for (const setting of document.querySelectorAll('[data-options-setting]')) setting.hidden=stocksOnly;
    if(sync || s.config.enabled){$('live-symbol').value=s.config.symbol;$('live-stop').value=s.config.rules.stop;$('live-target').value=s.config.rules.target;$('live-fee').value=s.config.rules.fee;$('live-balance').value=s.config.rules.balance;$('live-daily-loss').value=s.config.rules.dailyLoss;}
    const preferred=archiveId || s.sessions.find(id=>id===s.currentSession) ||
      s.sessions.find(id=>id.startsWith(s.config.symbol+'-') && id.includes('-iex-')===stocksOnly);
    $('archives').replaceChildren(...(s.sessions.length?s.sessions.map(id=>opt(id,id)):[opt('No captured sessions','')]));
    if(!preferred){$('results').hidden=true;$('archives').selectedIndex=-1;$('feed-state').textContent+=' · No sessions yet for this symbol and mode.';return;}
    $('archives').value=preferred;
    const data=await request('/api/paper/session?id='+encodeURIComponent(preferred));if(version!==modeVersion)return;
    if(data.dataMode!=='iex' && view==='spread') {
      const trial=await request('/api/paper/spread-trial');if(version!==modeVersion)return;
      spreadRows=trial.rows;
    }
    if(data.dataMode!=='iex' && view==='scorecard') {
      const card=await request('/api/paper/scorecard');if(version!==modeVersion)return;
      recordedRows=card.rows;
    }
    const key=preferred+' '+(data.revision??data.frames.at(-1).at);
    if(revision!==key){display(data,data.rules,data.seed,true);revision=key;}else if(['scorecard','spread'].includes(view))journal();else showAccount();
  }catch(e){if(version!==modeVersion)return;desk.reset(true);setActivity('error',e.message);$('feed-state').textContent=e.message;$('results').hidden=true;revision='';$('start').disabled=true;$('pause').disabled=true;}
  finally{pollBusy=false;}
}
async function control(enabled){
  try{const rules=enabled?rulesFor({balance:+$('live-balance').value,dailyLoss:+$('live-daily-loss').value,stop:+$('live-stop').value,target:+$('live-target').value,fee:+$('live-fee').value}):undefined;
    await request('/api/paper/control',{enabled,symbol:$('live-symbol').value,rules});say(enabled?'Worker started.':'Worker paused.');archiveId='';await liveData(true);
  }catch(e){say(e.message);}
}
$('archives').onchange=()=>{archiveId=$('archives').value;revision='';void liveData();};$('start').onclick=()=>control(true);$('pause').onclick=()=>control(false);
function switchMode(forward){
  stopReplay();
  setActivity(forward?'running':'idle', forward?'Checking the forward worker…':'Ready for a paper replay.');
  pauseLesson();
  $('lesson').hidden=true;
  desk.reset(forward);
  live=forward;modeVersion++;revision='';say('');$('replay-mode').setAttribute('aria-pressed',String(!live));$('forward-mode').setAttribute('aria-pressed',String(live));
  $('replay-controls').hidden=live;$('live-controls').hidden=!live;
  if(live){$('results').hidden=true;void liveData(true);}else replay();
}
$('replay-mode').onclick=()=>switchMode(false);$('forward-mode').onclick=()=>switchMode(true);
document.addEventListener('visibilitychange',()=>{if(live&&!document.hidden)void liveData();});
setInterval(()=>{if(live && !document.hidden)void liveData();},15000);replay();
