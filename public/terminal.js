import {marketTime} from './paper-engine.js';

const sections=[
  ['Overview','/','M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
  ['Agent Lab','/agent-lab','M5 4v4m0 8v4M3 8h4v8H3z M12 2v3m0 7v6M10 5h4v7h-4z M19 6v5m0 7v4M17 11h4v7h-4z'],
  ['Portfolio','/research/stock-portfolio','M10 3a9 9 0 1 0 11 11H10z M14 2v8h8a9 9 0 0 0-8-8z'],
  ['Outlook','/research/long-term','M3 4h18v16H3z M7 8h4v4H7z M15 8h2 M15 12h2 M7 16h10'],
  ['My account','/billing#account','M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a8 6 0 0 1 16 0v2']
];
function create(tag,cls,text='') {
  const el=document.createElement(tag);el.className=cls;el.textContent=text;return el;
}
function icon(path) {
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  const stroke=document.createElementNS(ns,'path');stroke.setAttribute('d',path);svg.append(stroke);return svg;
}
function navigation() {
  if (document.querySelector('[data-demo-route]') || document.querySelector('.terminal-nav')) return;
  const bar=create('nav','terminal-nav');bar.setAttribute('aria-label','Trading workspace');
  const toggle=create('button','rail-toggle');toggle.type='button';
  toggle.append(icon('M3 6h18 M3 12h18 M3 18h18'),create('span','','Collapse'));
  bar.append(toggle);
  function expand(open) {
    document.body.classList.toggle('wide-nav',open);
    toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-label',open?'Collapse navigation':'Expand navigation');
  }
  expand(false);
  toggle.onclick=()=>expand(!document.body.classList.contains('wide-nav'));
  for (const [title,path,shape] of sections) {
    const a=create('a','');a.href=path;a.title=title;a.setAttribute('aria-label',title);
    if (location.pathname===path.split('#')[0] || path==='/agent-lab' && ['/research/short-term','/research/day-trading'].includes(location.pathname)) a.setAttribute('aria-current','page');
    a.append(icon(shape),create('span','',title));bar.append(a);
  }
  document.body.classList.add('has-terminal');
  document.body.insertBefore(bar,document.querySelector('header'));
}
navigation();

export function sessionTime(at,close=960) {
  const {minute}=marketTime(Date.parse(at));
  const left=Math.max(0,close-minute);
  return left ? Math.floor(left/60)+'h '+String(left%60).padStart(2,'0')+'m to close' : 'Session closed';
}

// Feed the strip from the same visible minute as the chart. No third-party ticker or invented quotes.
export function ticker(host) {
  if (!host) return ()=>{};
  const label=create('span','strip-label'),view=create('div','strip-viewport'),track=create('div','strip-track');
  const time=create('span','strip-clock'),button=create('button','strip-pause');
  button.type='button';button.setAttribute('aria-label','Pause price ticker');
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let paused=motion.matches;
  function setMotion() {
    button.textContent=paused?'▶':'Ⅱ';
    button.setAttribute('aria-label',paused?'Play price ticker':'Pause price ticker');
    host.classList.toggle('paused',paused);
  }
  setMotion();button.onclick=()=>{paused=!paused;setMotion();};
  motion.addEventListener('change',()=>{paused=motion.matches;setMotion();});
  view.append(track);host.replaceChildren(label,view,time,button);
  let last='';
  return (data,mode,remaining)=>{
    host.hidden=!data.length;
    if (!data.length) return;
    label.textContent=mode;time.textContent=remaining;
    const key=data.map(v=>v.symbol).join('/');
    if (key!==last) {
      last=key;track.replaceChildren();
      for (let i=0;i<2;i++) {
        const group=create('div','strip-group');
        if (i) group.setAttribute('aria-hidden','true');
        for (const v of data) {
          const part=create('span','strip-quote');
          part.append(create('b','',v.symbol),create('span',''),create('em',''));
          group.append(part);
        }
        track.append(group);
      }
    }
    for (const group of track.children) data.forEach(({close,base,status},index)=>{
      const [,price,change]=group.children[index].children;
      price.textContent=close==null?status:'$'+close.toFixed(2);
      const delta=base && close!=null?(close/base-1)*100:null;
      change.textContent=delta==null?'':(delta>=0?'+':'')+delta.toFixed(2)+'%';
      change.className=delta<0?'tick-down':'tick-up';
    });
    const moving=data.length>1;
    host.classList.toggle('static-strip',!moving);button.hidden=!moving;
  };
}
