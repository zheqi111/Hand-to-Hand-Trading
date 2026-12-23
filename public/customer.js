import {memberResearch} from './member-research.js';
import {loadJournal} from './journal-ui.js';
import {loadBasketPreview} from './basket-preview.js';
import {api,accountUI,reportCard,el} from './account.js';
import {showOpeningTape} from './opening-tape.js';
import {briefing} from './briefing.js';
const samples=document.getElementById('tape-chart') ? showOpeningTape() : null;
void loadBasketPreview();
const drawer=document.querySelector('#member-workspace');
function openLinkedSection(){
  const target=document.getElementById(location.hash.slice(1));
  if(target && drawer.contains(target)){drawer.open=true;target.scrollIntoView();}
}
openLinkedSection();
window.addEventListener('hashchange',openLinkedSection);
const state=await accountUI();
if (samples) briefing(samples,state.user);
const research=memberResearch(state.user);
if(location.hash.startsWith('#alert-confirm='))drawer.open=true;
if(drawer.open) void research.load();
drawer.addEventListener('toggle',()=>{if(drawer.open)void research.load();});
let risk='All',reports=[];
const demo={demo:true,optionDetails:{type:'call',strike:600,expiration:'2026-11-12',bid:4.1,ask:4.2,asOf:'2026-11-05T15:00:00Z',source:'Authored sample quote'},chartData:{period:14,timeframe:'5 minutes',source:'Authored synthetic chart',points:Array.from({length:12},(_,i)=>({time:new Date(Date.parse('2026-11-05T14:05:00Z')+i*300000).toISOString(),price:596+i*.25+Math.sin(i)*.25,rsi:42+i*1.5+Math.sin(i)*3}))},tradePlan:{contract:'Example only · SPY 600 call · 7-day expiration',entryPrice:600,targetPrice:605,stopPrice:598,holdMinutes:60,supportPrice:596,resistancePrice:606,levelEvidence:'Fictional 5-minute chart example: repeated lows near 596 and rejected highs near 606. Illustrative only; no actual chart was analyzed.'},title:'A breakout is a condition, not a conclusion.',symbol:'SPY',risk:'Balanced',position:'Call scenario',asOf:'2026-11-05T15:00:00Z',expiresAt:'2026-11-05T16:00:00Z',entry:'Enter only after a sustained break above $600 with price and volume confirmation.',reason:'In this authored example, positive GEX clusters near resistance. A breakout needs price and volume confirmation.',analysis:'Fictional positioning illustrates a research workflow. RSI divergence is not established; it requires a time-aligned price and RSI chart.',invalidation:'A failed breakout or conflicting evidence means wait. Options can lose their entire premium. This is not a current recommendation.',sources:'Authored demo fixture. No live GEX, chart or news source. Not an agent-generated report.'};
try{if(state.user?.role==='admin'||(state.user?.subscription==='active' && state.user.tier!=='long_term')){reports=(await api('/api/customer/reports')).reports;document.querySelector('#research-status').textContent=state.user.role==='admin'?'ADMIN · CUSTOMER PREVIEW':'MEMBER RESEARCH';document.querySelector('#research-message').textContent='Only reviewed publications appear here. Expired reports remain labeled for historical reference.';}else if(samples){reports=[demo];document.querySelector('#research-message').textContent='Explore a sample trade plan. An active membership unlocks reviewed research.';}else{document.querySelector('#research-status').textContent='FULL MEMBERSHIP';
document.querySelector('#research-message').textContent='Sign in with Full membership to read reviewed plans. Practice is available separately.';}}catch(e){document.querySelector('#research-message').textContent=e.message;}
function render(){const host=document.querySelector('#member-reports');const saved=new Map([...host.querySelectorAll('.trade-card')].map(card=>[card.dataset.reportId,{open:[...card.querySelectorAll('details')].map(d=>d.open),layers:[...card.querySelectorAll('.chart-layer-controls button')].map(b=>b.getAttribute('aria-pressed')),slider:card.querySelector('input[type=range]')?.value}]));host.replaceChildren(...reports.filter(r=>risk==='All'||r.risk===risk).map(reportCard));host.querySelectorAll('.trade-card').forEach(card=>{if(reports.some(r=>r.id===card.dataset.reportId && r.symbol==='SPY' && !r.demo)){const follow=el('a','SPY email alerts');follow.href='#member-alerts';card.append(follow);}const old=saved.get(card.dataset.reportId);if(!old)return;card.querySelectorAll('details').forEach((d,i)=>d.open=Boolean(old.open[i]));card.querySelectorAll('.chart-layer-controls button').forEach((b,i)=>{if(old.layers[i]&&old.layers[i]!==b.getAttribute('aria-pressed'))b.click();});const slider=card.querySelector('input[type=range]');if(slider&&old.slider!==undefined){slider.value=old.slider;slider.dispatchEvent(new Event('input'));}});if(!host.children.length)host.append(el('p','No published research matches this selection. Waiting is a valid outcome.','panel'));}
document.querySelectorAll('[data-risk]').forEach(b=>b.onclick=()=>{risk=b.dataset.risk;document.querySelectorAll('[data-risk]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));render();});
function showWorkspace(){if(drawer.open){if (samples || state.user?.role==='admin' || state.user?.subscription==='active') render();void loadJournal(state.user);}}
drawer.addEventListener('toggle',showWorkspace);
showWorkspace();
let busy=false;
setInterval(async()=>{if(busy || !drawer.open || document.hidden)return;busy=true;try{if(state.user?.role==='admin'||(state.user?.subscription==='active' && state.user.tier!=='long_term')){reports=(await api('/api/customer/reports')).reports;document.querySelector('#research-message').textContent='Administrator updates refresh every 30 seconds. No live price monitoring.';}await loadJournal(state.user);render();}catch(e){reports=[];render();document.querySelector('#research-message').textContent='Research unavailable: '+e.message;}finally{busy=false;}},30000);
