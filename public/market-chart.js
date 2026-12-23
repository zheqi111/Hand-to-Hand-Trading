import {marketTime,MINUTE} from './paper-engine.js';

const clock=new Intl.DateTimeFormat('en-US',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'America/New_York'});
const stamp=t=>clock.format(new Date(t));
const exitLabels=['Stop loss','Take profit','Trend exit','Session exit','Daily loss limit'];
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
const compact=n=>Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1}).format(n);

// Bucket from the opening bell. A candle in progress uses only observations through the cursor.
export function candles(tape,run,indices,end,interval) {
  const rows=[];
  if (!indices.length || end<0) return rows;
  const first=Date.parse(tape.frames[indices[0]].bar.time);
  const open=first-(marketTime(first).minute-570)*MINUTE;
  for (const i of indices.slice(0,end+1)) {
    const b=tape.frames[i].bar,p=run.points[i];
    const bucket=Math.floor((Date.parse(b.time)-open)/MINUTE/interval);
    let row=rows.at(-1);
    if (row?.bucket!==bucket) {
      row={bucket,time:b.time,open:b.open,high:b.high,low:b.low,volume:0,count:0,markers:[]};
      rows.push(row);
    }
    row.high=Math.max(row.high,b.high);row.low=Math.min(row.low,b.low);
    row.close=b.close;row.volume+=b.volume;row.count++;row.point=p;row.index=i;
    if (p.label==='Paper entry' || exitLabels.includes(p.label)) row.markers.push(p.label);
  }
  return rows;
}

export function chart(canvas) {
  const wrap=canvas.closest('.chart-wrap');
  const tools=wrap.querySelector('.plot-tools'), details=wrap.querySelector('.plot-caption');
  const out=wrap.querySelector('.plot-readout'),g=canvas.getContext('2d');
  const buttons=[...tools.querySelectorAll('button')];
  let interval=1,depth=60,offset=0,rows=[],visible=[],hover=null,drag=null,step,edge;
  let previous,previousDay,previousEnd,lastMarker;
  let levels=true,heat=false;
  const press=()=>buttons.forEach(btn=>{
    if (btn.dataset.minutesPerBar) btn.setAttribute('aria-pressed',String(+btn.dataset.minutesPerBar===interval));
    if (btn.dataset.layer) btn.setAttribute('aria-pressed',String(btn.dataset.layer==='levels'?levels:heat));
  });
  function line(x1,y1,x2,y2,color,dash=[]) {
    g.setLineDash(dash);g.strokeStyle=color;g.beginPath();g.moveTo(x1,y1);g.lineTo(x2,y2);g.stroke();g.setLineDash([]);
  }
  function text(str,x,y,color='#a6b8c7',align='left') {
    g.fillStyle=color;g.textAlign=align;g.fillText(str,x,y);
  }
  function paint() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if (!w || !h || !rows.length) return;
    const dpr=Math.min(window.devicePixelRatio||1,3);
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);g.setTransform(dpr,0,0,dpr,0,0);
    g.font='11px ui-monospace,monospace';
    edge=w-57;
    const count=Math.min(depth,Math.max(8,Math.floor(edge/3)),rows.length);
    offset=clamp(offset,0,rows.length-count);
    const end=rows.length-offset;
    visible=rows.slice(end-count,end);
    const top=15,bottom=h-(heat?44:28);
    const upper=Math.max(...visible.map(r=>r.high)),lower=Math.min(...visible.map(r=>r.low));
    const averages=visible.flatMap(r=>r.point.vwap==null?[]:[r.point.vwap]);
    const ceiling=Math.max(upper,...averages),floor=Math.min(lower,...averages);
    const margin=Math.max(0.02,(ceiling-floor)*0.14);
    const y=v=>top+(ceiling+margin-v)/(ceiling-floor+2*margin)*(bottom-top);
    step=edge/Math.max(visible.length,5);
    const x=i=>(i+0.5)*step;
    for (let i=0;i<5;i++) {
      const value=floor-margin+(ceiling-floor+2*margin)*i/4;
      line(0,y(value),edge,y(value),'#25333e');
      text(value.toFixed(2),w-2,y(value)+4,'#a0b0c1','right');
    }
    if (levels) {
      line(0,y(upper),edge,y(upper),'#f99caa99',[4,5]);
      line(0,y(lower),edge,y(lower),'#56edba99',[4,5]);
    }
    const maxGex=Math.max(1,...visible.map(r=>Math.abs(r.point.gex??0)));
    visible.forEach((r,i)=>{
      const color=r.close>=r.open?'#51e8ae':'#ff8190';
      const bw=Math.max(1,Math.min(23,step*.69));
      line(x(i),y(r.high),x(i),y(r.low),color);
      g.fillStyle=color;g.fillRect(x(i)-bw/2,y(Math.max(r.open,r.close)),bw,Math.max(1,Math.abs(y(r.open)-y(r.close))));
      if (heat) {
        const n=r.point.gex;
        g.fillStyle=n==null||!n?'#4a525e':n>0?'#47dcf5':'#e9a6ff';
        g.globalAlpha=n==null?1:0.2+0.8*Math.abs(n)/maxGex;
        g.fillRect(i*step,bottom+5,Math.max(1,step-1),9);g.globalAlpha=1;
      }
      if (i && visible[i-1].point.vwap!=null && r.point.vwap!=null) {
        g.lineWidth=1.6;
        line(x(i-1),y(visible[i-1].point.vwap),x(i),y(r.point.vwap),'#edbf73');g.lineWidth=1;
      }
      if (r.markers.includes('Paper entry')) text('▲',x(i),y(r.low)+12,'#c1ff91','center');
      if (r.markers.some(label=>exitLabels.includes(label))) text('▼',x(i),y(r.high)-5,'#f8b2ea','center');
    });
    const last=visible.at(-1);
    if (!offset && last.markers.length && last.index!==lastMarker && canvas.animate &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const color=last.markers.at(-1)==='Paper entry'?'#74f0ba':'#f8b2ea';
      canvas.animate([{boxShadow:'inset -8px 0 22px -14px '+color},{boxShadow:'inset 0 0 0 0 transparent'}],{duration:650});
    }
    lastMarker=last.index;
    const selected=hover==null?visible.length-1:clamp(hover,0,visible.length-1);
    const r=visible[selected],p=r.point;
    if (hover!=null) {
      line(x(selected),top,x(selected),bottom,'#addae7aa',[3,4]);
      line(0,y(r.close),edge,y(r.close),'#addae7aa',[3,4]);
    }
    const labels=new Set([0,Math.floor(visible.length/2),visible.length-1]);
    let lastX=-55;
    for (const i of labels) {
      const left=clamp(x(i)-16,0,edge-32);
      if (left-lastX>=43) {text(stamp(visible[i].time),left,h-5);lastX=left;}
    }
    const duration=interval===60?'1h':interval+'m';
    out.textContent=stamp(r.time)+' ET · O '+r.open.toFixed(2)+'  H '+r.high.toFixed(2)+'  L '+r.low.toFixed(2)+'  C '+r.close.toFixed(2)+
      ' · Vol '+compact(r.volume)+(r.count<interval?' · '+r.count+' of '+interval+' minutes':'')+(heat?' · GEX '+(p.gex==null?'unavailable':compact(p.gex)):'')+
      (r.markers.length?' · '+r.markers.join(' / '):'');
    details.textContent=duration+' · '+visible.length+(visible.length===1?' candle':' candles')+(offset?' · '+offset+(offset===1?' bar back':' bars back'):'')+
      (levels?' · Visible support '+lower.toFixed(2)+' / resistance '+upper.toFixed(2):'')+
      (heat?' · Net GEX by time · cyan positive, lilac negative, gray missing or flat':'');
    canvas.setAttribute('aria-label',details.textContent+'. '+out.textContent);
    for (const btn of buttons) {
      if(btn.dataset.step==='older')btn.disabled=offset>=rows.length-count;
      if(btn.dataset.step==='newer')btn.disabled=!offset;
      if(btn.dataset.step==='in')btn.disabled=depth<=6||visible.length<=6;
      if(btn.dataset.step==='out')btn.disabled=visible.length>=Math.min(rows.length,Math.floor(edge/3));
    }
  }
  function refresh() {
    if (!previous) return;
    rows=candles(previous.tape,previous.run,previous.indices,previous.end,interval);
    press();paint();
  }
  function move(type) {
    hover=null;
    if (type==='reset') {depth=60;offset=0;}
    if (type==='in') depth=Math.max(6,Math.floor(visible.length*.7));
    if (type==='out') depth=Math.min(500,Math.ceil(visible.length*1.5));
    if (type==='older') offset+=Math.max(1,Math.floor(visible.length/3));
    if (type==='newer') offset-=Math.max(1,Math.floor(visible.length/3));
    paint();
  }
  for (const btn of buttons) btn.onclick=async()=>{
    const {minutesPerBar,step,layer}=btn.dataset;
    if (minutesPerBar) {interval=+minutesPerBar;offset=0;hover=null;refresh();}
    else if (layer) {
      if(layer==='levels') levels=!levels; else heat=!heat;
      press();paint();
    } else if (step==='full') {
      if (wrap.classList.contains('wide-plot')) wrap.classList.remove('wide-plot');
      else if (document.fullscreenElement===wrap) await document.exitFullscreen();
      else try {await wrap.requestFullscreen();} catch {wrap.classList.add('wide-plot');}
      fullLabel();
    } else move(step);
  };
  function fullLabel(){
    const on=document.fullscreenElement===wrap||wrap.classList.contains('wide-plot');
    tools.querySelector('[data-step="full"]').textContent=on?'Exit full screen':'Full screen';
  }
  document.addEventListener('fullscreenchange',fullLabel);
  document.addEventListener('keydown',e=>{if (e.key==='Escape') {wrap.classList.remove('wide-plot');fullLabel();}});
  canvas.addEventListener('pointerdown',e=>{
    if (!step) return;
    canvas.setPointerCapture(e.pointerId);drag={x:e.clientX,offset};hover=Math.floor(e.offsetX/step);paint();
  });
  canvas.addEventListener('pointermove',e=>{
    if (!step) return;
    if (drag) offset=drag.offset+Math.round((e.clientX-drag.x)/step);
    hover=Math.floor(e.offsetX/step);paint();
  });
  canvas.addEventListener('lostpointercapture',()=>{drag=null;});
  canvas.addEventListener('pointerleave',()=>{if (!drag) {hover=null;paint();}});
  canvas.addEventListener('wheel',e=>{
    if (!e.altKey) return;
    e.preventDefault();move(e.deltaY>0?'out':'in');
  },{passive:false});
  canvas.addEventListener('keydown',e=>{
    const action={ArrowLeft:'older',ArrowRight:'newer','+':'in','=':'in','-':'out',Home:'reset'}[e.key];
    if(action){e.preventDefault();move(action);}
  });
  new ResizeObserver(paint).observe(canvas);
  return (tape,run,indices,end)=>{
    if (previous?.run!==run || previousDay!==indices[0] || previousEnd!==end) {offset=0;hover=null;}
    previousDay=indices[0];previousEnd=end;previous={tape,run,indices,end};refresh();
  };
}

// Option premiums are separate from underlying prices. Always draw the same contract.
export function premiumChart(canvas,frames,id,entry,stop,target,fee) {
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if (!w||!h) return;
  const bids=frames.map(f=>f.quotes.find(q=>q.id===id && q.bid>0 && Date.parse(f.at)-Date.parse(q.time)<MINUTE)?.bid);
  const breakEven=entry+2*fee/100;
  const min=Math.min(stop,...bids.filter(Number.isFinite)),max=Math.max(target,breakEven,...bids.filter(Number.isFinite));
  const scale=window.devicePixelRatio||1;canvas.width=w*scale;canvas.height=h*scale;
  const g=canvas.getContext('2d');g.scale(scale,scale);
  const y=v=>10+(max-v)/(max-min)*(h-21),right=w-85;
  const x=i=>6+i*(right-12)/Math.max(1,bids.length-1);
  g.fillStyle='#44f4a51c';g.fillRect(0,0,right,y(breakEven));
  g.fillStyle='#ff7d8c1b';g.fillRect(0,y(breakEven),right,h-y(breakEven));
  g.font='11px ui-monospace,monospace';
  for (const [v,label,color] of [[target,'Goal','#68efba'],[stop,'Stop','#ff92a0'],[breakEven,'Flat','#b8cad9']]) {
    g.fillStyle=color;g.fillRect(0,y(v),right,1);
    if (label!=='Flat'||Math.min(Math.abs(y(target)-y(v)),Math.abs(y(stop)-y(v)))>12)
      g.fillText(label+' '+v.toFixed(2),right+6,y(v)+4);
  }
  g.lineWidth=2;g.strokeStyle='#74e9fe';g.beginPath();
  bids.forEach((v,i)=>{
    if (v==null) return;
    if (bids[i-1]==null) g.moveTo(x(i),y(v));else g.lineTo(x(i),y(v));
  });g.stroke();
  if (bids.at(-1)!=null) {
    g.fillStyle='#a7f1fc';g.beginPath();g.arc(x(bids.length-1),y(bids.at(-1)),3,0,Math.PI*2);g.fill();
  }
  canvas.setAttribute('aria-label','Option bid '+(bids.at(-1)?.toFixed(2)??'unavailable')+'. Break-even after fees '+breakEven.toFixed(2)+', stop '+stop.toFixed(2)+', target '+target.toFixed(2));
}
