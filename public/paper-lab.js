import {simulate,rulesFor,marketTime,walkForward} from './paper-engine.js';
import {sampleTape} from './paper-sample.js';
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
const sampleRules = ()=>rulesFor({stop:+$('stop').value,target:+$('target').value,fee:+$('fee').value});
const say = msg=>{$('message').textContent=msg;};
function tone(node,n) {node.className=n>0?'positive':n<0?'negative':'';}
function display(data,rules,seed={},keep=false) {
  const previousDay=keep?$('day').value:null;
  const compatible=!data.rules || Object.keys(rules).every(k=>rules[k]===data.rules[k]);
  const initial=compatible ? seed : {};
  const current=simulate(data,rules,initial), fixed=simulate(data,rules,{},false);
  tape=data; result=current; baseline=fixed;
  openingModel=initial;walkRows=null;
  const m=result.summary;
  $('results').hidden=false; $('source').textContent=data.source;
  $('scope').textContent=data.frames.length+' candles · '+result.days.length+' sessions';
  $('net').textContent=usd(m.net); tone($('net'),m.net);
  $('wins').textContent=percent(m.winRate); $('count').textContent=String(m.count); $('dd').textContent=usd(m.drawdown);
  $('symbol-title').replaceChildren(document.createTextNode(data.symbol+' '),make('small','/ 1 min'));
  $('day').replaceChildren(...result.days.map(d=>opt(d.day,d.day)));
  $('day').value=result.days.some(d=>d.day===previousDay) ? previousDay : result.days.at(-1).day;
  setDay(); journal();
}
function setDay() {
  if (!result) return;
  segment=[];
  const day=$('day').value;
  tape.frames.forEach((f,i)=>{if(marketTime(Date.parse(f.bar.time)).day===day)segment.push(i);});
  $('cursor').max=String(segment.length-1); $('cursor').value=$('cursor').max; inspect();
}
function inspect() {
  if(!result || !segment?.length) return;
  const end=+$('cursor').value,index=segment[end],point=result.points[index],bar=tape.frames[index].bar;
  $('clock').textContent=et(point.observedAt)+' ET'; $('signal').textContent=point.label;
  $('why').textContent=point.why;
  const facts=[['Candle close',usd(bar.close)],['RSI 14',num(point.rsi)],['Session VWAP',point.vwap==null?'Unavailable':usd(point.vwap)],['Dark-pool level',point.pool==null?'Unavailable':usd(point.pool)],['Net GEX',point.gex==null?'Unavailable':Intl.NumberFormat('en',{notation:'compact'}).format(point.gex)],['Opening review',point.opening]];
  $('evidence').replaceChildren(...facts.flatMap(([k,v])=>[make('dt',k),make('dd',v)]));
  draw(end);
}
function draw(end) {
  const el=$('chart'), width=el.clientWidth,height=el.clientHeight;
  if (!width || !height) return;
  const dpr=window.devicePixelRatio||1; el.width=width*dpr; el.height=height*dpr;
  const g=el.getContext('2d');g.scale(dpr,dpr);
  const left=3,right=width-54,top=10,bottom=height-23;
  const windowSize=Math.max(24,Math.min(95,Math.floor((right-left)/6)));
  const chosen=segment.slice(Math.max(0,end-windowSize+1),end+1);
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
function columns(labels){const row=make('tr','');row.append(...labels.map(s=>make('th',s)));$('columns').replaceChildren(row);}
function cells(values){const tr=make('tr','');for(const value of values){const td=make('td','');td.append(value instanceof Node?value:document.createTextNode(String(value)));tr.append(td);}return tr;}
function journal(){
  if(!result)return;
  for(const b of document.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view===view));
  const rows=[];
  if(view==='trades'){
    columns(['Exit time, ET','Contract','Setup','Entry ask','Exit bid','Exit reason','Net P&L']);
    $('detail').textContent='One contract per fill. P&L includes the bid/ask spread and '+usd(result.rules.fee)+' per side.';
    for(const t of [...result.trades].reverse()){
      const day=marketTime(Date.parse(t.exitTime)).day;
      const jump=make('button',day.slice(5)+' · '+et(t.exitTime));
      jump.onclick=()=>{ $('day').value=day;setDay();const j=segment.findIndex(i=>tape.frames[i].at===t.exitSeenAt);if(j>=0){$('cursor').value=j;inspect();$('chart').scrollIntoView({block:'center'});}};
      const pnl=make('span',usd(t.pnl));tone(pnl,t.pnl);rows.push(cells([jump,t.id,t.strategy,usd(t.entry),usd(t.exit),t.reason,pnl]));
    }
  }else if(view==='opening'){
    columns(['Session','30-minute check','Strategy after check','Reason']);
    $('detail').textContent='At 10:00 ET the agent compares the first five minutes with the full opening move, VWAP and trend persistence.';
    for(const d of result.days)rows.push(cells([d.day,d.opening,d.style,d.review||'Awaiting the opening window.']));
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
  if(!rows.length){const tr=cells([view==='trades'?'No paper positions have closed.':'No closed examples yet.']);tr.firstChild.colSpan=7;rows.push(tr);}
  $('rows').replaceChildren(...rows);
  const pos=result.position;const open=pos?'Open at last observation: '+pos.id+' · Entry '+usd(pos.entry)+' · Stop bid '+usd(pos.stopBid)+' · Target bid '+usd(pos.targetBid)+'.':'';
  $('open-position').textContent=[open,result.unresolved.length?result.unresolved.length+' earlier positions lack a closing quote and are excluded from realized P&L.':''].filter(Boolean).join(' ');
}
function download(value,name){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('export').onclick=()=>download({symbol:tape.symbol,source:tape.source,rules:result.rules,summary:result.summary,fixed:baseline.summary,walkForward:walkRows??walkForward(tape,result.rules,openingModel),days:result.days,trades:result.trades,model:result.model,open:result.position,unresolved:result.unresolved},'paper-results.json');
$('export-tape').onclick=()=>download(tape,'paper-tape.json');
$('cursor').oninput=inspect;$('day').onchange=setDay;
new ResizeObserver(()=>{if(!$('results').hidden && result)draw(+$('cursor').value);}).observe($('chart'));
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>{view=b.dataset.view;journal();};
function replay(){try{display(selectedTape,sampleRules(),selectedTape.seed??{});say('');}catch(e){say(e.message);}}
$('run').onclick=replay;
$('dataset').onchange=()=>{if($('dataset').value==='file'){ $('dataset').value=selectedTape===sample?'sample':'imported';$('file').click();}
  else{selectedTape=$('dataset').value==='sample'?sample:imported;replay();}};
$('file').onchange=async()=>{try{const file=$('file').files[0];if(!file)return;if(file.size>32*1024*1024)throw new Error('Choose a tape smaller than 32 MB.');
  const data=JSON.parse(await file.text()),rules=data.rules?rulesFor(data.rules):sampleRules();
  display(data,rules,data.seed??{});imported=data;selectedTape=data;
  $('stop').value=rules.stop;$('target').value=rules.target;$('fee').value=rules.fee;
  let o=$('dataset').querySelector('option[value=imported]');if(!o){o=opt('','imported');$('dataset').add(o,1);}o.textContent=file.name;$('dataset').value='imported';say('');
}catch(e){say('Import failed. '+e.message);}finally{$('file').value='';}};
async function request(path,body){const res=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const data=await res.json();if(!res.ok)throw new Error(data.error);return data;}
async function liveData(sync=false){
  if(!live||pollBusy)return;pollBusy=true;const version=modeVersion;
  try{
    const s=await request('/api/paper');if(version!==modeVersion)return;
    $('feed-state').textContent='Alpaca '+(s.feeds.alpaca?'configured':'needs credentials')+' · Unusual Whales '+(s.feeds.whales?'configured':'needs credentials')+' · '+s.status+(s.lastCheck?' · Last check '+et(s.lastCheck)+' ET':'');
    $('start').disabled=s.config.enabled || !s.feeds.alpaca || !s.feeds.whales;$('pause').disabled=!s.config.enabled;
    if(sync || s.config.enabled){$('live-symbol').value=s.config.symbol;$('live-stop').value=s.config.rules.stop;$('live-target').value=s.config.rules.target;$('live-fee').value=s.config.rules.fee;}
    const preferred=archiveId || s.sessions.find(id=>id.startsWith(s.config.symbol+'-')) || s.sessions[0];
    $('archives').replaceChildren(...(s.sessions.length?s.sessions.map(id=>opt(id,id)):[opt('No captured sessions','')]));
    if(!preferred){$('results').hidden=true;return;}
    $('archives').value=preferred;
    const data=await request('/api/paper/session?id='+encodeURIComponent(preferred));if(version!==modeVersion)return;
    const key=preferred+' '+data.frames.at(-1).at;
    if(revision!==key){display(data,data.rules,data.seed,true);revision=key;}
  }catch(e){if(version!==modeVersion)return;$('feed-state').textContent=e.message;$('results').hidden=true;revision='';$('start').disabled=true;$('pause').disabled=true;}
  finally{pollBusy=false;}
}
async function control(enabled){
  try{const rules=rulesFor({stop:+$('live-stop').value,target:+$('live-target').value,fee:+$('live-fee').value});
    await request('/api/paper/control',{enabled,symbol:$('live-symbol').value,rules});say(enabled?'Forward paper worker started.':'Forward paper worker paused.');archiveId='';await liveData(true);
  }catch(e){say(e.message);}
}
$('archives').onchange=()=>{archiveId=$('archives').value;revision='';void liveData();};$('start').onclick=()=>control(true);$('pause').onclick=()=>control(false);
function switchMode(forward){
  live=forward;modeVersion++;revision='';say('');$('replay-mode').setAttribute('aria-pressed',String(!live));$('forward-mode').setAttribute('aria-pressed',String(live));
  $('replay-controls').hidden=live;$('live-controls').hidden=!live;
  if(live){$('results').hidden=true;void liveData(true);}else replay();
}
$('replay-mode').onclick=()=>switchMode(false);$('forward-mode').onclick=()=>switchMode(true);
setInterval(()=>{if(live && !document.hidden)void liveData();},15000);replay();
