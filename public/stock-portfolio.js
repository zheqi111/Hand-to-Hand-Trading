import {setActivity, nextPaint} from './agent-activity.js';
import {allocateBasket,budgetCents,benchmarkAllocation} from './stock-allocation.js';

const el=id=>document.getElementById(id);
const usd=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const node=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e;};
let state={},ticket=0,working=false;
let reviewPoll;
function describe(stocks,host) {
  host.replaceChildren();
  for (const s of stocks) {
    const details=document.createElement('details');
    details.dataset.company = (s.symbol + ' ' + s.name).toLowerCase();
    details.dataset.evidence = s.issuerEvidence ? 'linked' : 'missing';
    details.append(node('summary',s.symbol+' · '+s.name+' · '+s.direction),node('p',s.thesis),node('h4','Downside case'),node('p',s.risk));
    if (s.issuerEvidence) {
      details.append(node('h4','Company evidence'),node('p',s.issuerEvidence.published+' · '+s.issuerEvidence.fact));
      for (const src of s.sources.filter(source=>s.issuerEvidence.refs.includes(source.id))) {
        const link=node('a',src.title);link.href=src.url;link.target='_blank';link.rel='noopener noreferrer';
        details.append(link,document.createTextNode(' '));
      }
    } else if (s.direction==='Higher') {
      details.append(node('p','Excluded from allocation until a new review links recent company evidence to the thesis.'));
    }
    if (s.invalidation) details.append(node('h4','What would change the thesis'),node('p',s.invalidation));
    for (const src of s.sources.filter(source=>!s.issuerEvidence?.refs.includes(source.id))) {
      const link=node('a',src.title);link.href=src.url;link.target='_blank';link.rel='noopener noreferrer';
      details.append(link,document.createTextNode(' '));
    }
    host.append(details);
  }
}
function filterReports() {
  const query = el('research-query').value.trim().toLowerCase();
  const evidence = el('evidence-filter').value;
  const reports = [...el('research').children];
  let visible = 0;
  for (const report of reports) {
    report.hidden = !report.dataset.company.includes(query) || (evidence !== 'all' && report.dataset.evidence !== evidence);
    if (!report.hidden) visible++;
  }
  el('report-count').textContent = visible ? visible + ' of ' + reports.length + ' reports shown.' : 'No reports match this search.';
  el('expand-reports').disabled = el('collapse-reports').disabled = visible === 0;
}
el('research-query').oninput = el('evidence-filter').onchange = filterReports;
for (const id of ['expand-reports','collapse-reports']) {
  el(id).onclick = () => {
    for (const report of el('research').children) {
      if (!report.hidden) report.open = id === 'expand-reports';
    }
  };
}
function showHistory() {
  const history=state.history || [],host=el('track-table'),summary=el('track-summary');
  host.replaceChildren();
  if (!history.length) {summary.textContent='No publications have been archived for this research horizon.';return;}
  let budget;
  try {budget=budgetCents(el('budget').value.trim() || '1000');}
  catch {summary.textContent='Enter a valid budget to view the comparison.';return;}
  const mode=el('mode').value;
  const pct=x=>(100*x).toFixed(2)+'%';
  const table=document.createElement('table'),head=table.createTHead().insertRow();
  for (const label of ['Tracked from','Entry close','Checkpoint','Measured on','Basket return','SPY return','Difference','Positive holdings','Starting allocation']) head.append(node('th',label));
  const body=table.createTBody();
  let mature=0,beats=0;
  for (const record of [...history].reverse()) {
    for (const months of [3,6,12]) {
      const result=benchmarkAllocation(record,budget,mode,months);
      if (result && months===record.months) {mature++;if(result.excess>1e-12)beats++;}
      if (el('checkpoint').value !== 'all' && Number(el('checkpoint').value) !== months) continue;
      const row=body.insertRow(),mark=record.marks[months];
      const allocation=result?[...result.positions.map(p=>p.symbol+' '+usd(p.amount)),'Cash '+usd(result.cash)].join(', '):null;
      for (const value of [record.trackedAt.slice(0,10)+(record.publishedAt?'':' / first observed'),record.entry?.date || 'Pending',
        months+' months',mark?.date || record.status,result?pct(result.basketReturn):'Pending',result?pct(result.spyReturn):'Pending',
        result?(100*result.excess).toFixed(2)+' pp':'Pending',result?result.positive+' of '+result.held:'Pending',
        allocation || record.symbols.join(', ') || 'Cash']) row.append(node('td',value));
    }
  }
  summary.textContent=usd(budget)+' in '+(mode==='whole'?'whole shares':'fractional shares')+'. '+beats+' of '+mature+
    ' completed baskets beat SPY at the selected research horizon. '+(history.length-mature)+' awaiting a result.';
  host.append(table);
}
el('checkpoint').addEventListener('change', showHistory);
function allocate() {
  showHistory();
  const host=el('allocation'),status=el('allocation-status');
  host.replaceChildren();el('combined-holdings').replaceChildren();status.textContent='';
  if (!state.published) return;
  if (!el('budget').value.trim()) {
    setActivity('idle', 'Reviewed basket ready. Enter a budget to size your holdings.');
    return;
  }
  try {
    const budget=budgetCents(el('budget').value),mode=el('mode').value;
    const {rows,cash,reason}=allocateBasket(state.published,budget,mode,state.quotes);
    status.textContent=(reason?reason+' ':'')+'Allocated '+usd(budget-cash)+' · Cash remaining '+usd(cash)+'.';
    const funded = rows.filter(row => row.amount > 0);
    const summary = document.createElement('dl');
    summary.className = 'allocation-summary';
    const largest = Math.max(0, ...funded.map(row => row.amount));
    const leaders = funded.filter(row => row.amount === largest);
    const largestLabel = leaders.length === 1 ? leaders[0].stock.symbol : leaders.length + ' tied';
    for (const [label, value] of [
      ['Stocks funded', String(funded.length)],
      ['Budget invested', ((budget - cash) / budget * 100).toFixed(1) + '%'],
      ['Largest position', largest ? usd(largest) + ' · ' + largestLabel : 'None']
    ]) {
      const item = document.createElement('div');
      item.append(node('dt', label), node('dd', value));
      summary.append(item);
    }
    host.append(summary);
    const input=el('existing-holdings').value.trim();
    if(input){
      const positions=new Map();
      for(const line of input.split(/\r?\n/)){
        const match=/^\s*([A-Z][A-Z0-9.-]{0,9})[\s,]+(\d+(?:\.\d{1,2})?)\s*$/i.exec(line);
        if(!match) throw Error('Enter each holding as a ticker and dollar value.');
        const ticker=match[1].toUpperCase();
        positions.set(ticker,(positions.get(ticker)??0)+budgetCents(match[2]));
      }
      const total=[...positions.values()].reduce((a,b)=>a+b,0)+budget;
      const combined=new Map(positions);
      let overlap=0;
      for(const r of funded){
        if(positions.has(r.stock.symbol)) overlap+=r.amount;
        combined.set(r.stock.symbol,(combined.get(r.stock.symbol)??0)+r.amount);
      }
      const panel=el('combined-holdings');
      panel.append(node('h3','Combined portfolio'),node('p',usd(overlap)+' of the new allocation goes into existing holdings.'));
      for(const [ticker,amount] of [...combined].sort((a,b)=>b[1]-a[1])){
        panel.append(node('p',ticker+' · '+usd(positions.get(ticker)??0)+' to '+usd(amount)+' · '+(100*amount/total).toFixed(1)+'% of the combined portfolio'));
      }
      panel.append(node('p','Remaining new cash · '+usd(cash)));
    }
    if (!rows.length) { setActivity('complete', reason || 'No allocation available.'); return; }
    const chart = document.createElement('div');
    chart.className = 'allocation-chart';
    chart.setAttribute('aria-label', 'Budget allocation');
    for (const [symbol, amount] of [...rows.map(row => [row.stock.symbol, row.amount]), ['Cash', cash]]) {
      if (!amount) continue;
      const share = amount / budget;
      const line = document.createElement('div'), track = document.createElement('span'), fill = document.createElement('i');
      fill.style.width = (share * 100) + '%';
      track.append(fill);
      line.append(node('b', symbol), track, node('span', (share * 100).toFixed(1) + '%'));
      chart.append(line);
    }
    host.append(chart);
    setActivity('complete', 'Allocation calculated · ' + rows.filter(row => row.amount > 0).length + ' stocks and ' + usd(cash) + ' in cash.');
    const table=document.createElement('table'),head=table.createTHead().insertRow();
    for (const name of (mode==='whole'?['Stock','Shares','Reference price','Amount']:['Stock','Amount']))
      head.append(node('th',name));
    const body=table.createTBody();
    for (const r of rows) {
      const row=body.insertRow();row.append(node('th',r.stock.symbol));
      if (mode==='whole') row.append(node('td',r.shares===null?'Unavailable':String(r.shares)),
        node('td',r.priceCents?usd(r.priceCents)+' · '+new Date(r.at).toLocaleString():'Price unavailable'));
      row.append(node('td',usd(r.amount)));
    }
    table.createCaption().textContent = mode === 'whole' ? 'Estimated whole-share purchases' : 'Fractional dollar targets';
    host.append(table,node('p',mode==='whole'?'Estimated using the latest available Alpaca IEX trade within four days. Unpriced allocations stay in cash. If equal targets would fund only one name, the model tries an affordable pair first.':'Dollar targets assume your brokerage supports fractional purchases. Your budget stays in this browser.'));
  } catch(error) {status.textContent=error.message;setActivity('error',error.message);}
}
async function request(months,action='',body) {
  const options=body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{};
  const res=await fetch('/api/outlook/basket'+action+'?months='+months,options),data=await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || 'Portfolio unavailable.'),{status:res.status});
  return data;
}
async function load() {
  clearTimeout(reviewPoll);
  const version=++ticket;
  setActivity('running', 'Loading the reviewed basket and SPY history…');
  el('research-tools').hidden = true;
  state={};el('track-record').hidden=true;el('research').replaceChildren();el('allocation').replaceChildren();el('allocation-status').textContent='';el('status').textContent='Loading research…';el('access').hidden=true;el('sizing').hidden=el('review').hidden=true;
  el('admin-status').textContent='';
  try {
    const result=await request(el('months').value);
    if (version!==ticket) return;
    state=result;const basket=state.published,admin=Object.hasOwn(state,'draft');
    el('status').textContent=basket?'Published research as of '+basket.asOf.slice(0,10)+' · '+basket.months+' month outlook.':'No reviewed stock basket has been published for this horizon yet.';
    el('track-record').hidden=false;el('sizing').hidden=!basket && !state.history?.length;
    if (basket) {
      describe(basket.stocks,el('research'));
      filterReports();
      el('research-tools').hidden = false;
    }
    setActivity('idle', basket ? 'Reviewed basket ready. Enter a budget to size your holdings.' : 'No reviewed basket for this horizon.');
    allocate();
    el('review').hidden=!admin;
    if (admin){
      el('universe').textContent=Object.entries(state.candidates).map(([s,name])=>s+' · '+name).join(', ');
      el('generate').disabled=!state.canGenerate || state.generating;
      el('admin-status').textContent=state.canGenerate?'':'Configure the server’s research provider to generate a basket.';
      el('publish').hidden=!state.draft;el('withdraw').hidden=!basket;
      const draft=el('draft');describe(state.draft?.stocks || [],draft);
      if (state.draft) draft.prepend(node('h3','Draft for review'));
      if (state.generating) {
        el('publish').disabled=true;
        el('admin-status').textContent='Researching the basket. You can return to this page while the review runs.';
        setActivity('running',el('admin-status').textContent);
        reviewPoll=setTimeout(load,10000);
      } else {
        el('publish').disabled=false;
        if (state.generationError) el('admin-status').textContent=state.generationError;
      }
    }
  } catch(error) {if(version===ticket){setActivity('error', error.message);el('status').textContent=error.message;el('access').hidden=![401,403].includes(error.status);}}
}
async function review(action) {
  if (working) return;
  working=true;el('months').disabled=true;
  for (const id of ['generate','publish','withdraw']) el(id).disabled=true;
  const body=action==='generate'?{symbols:el('symbols').value.split(','),background:true}:{id:(action==='publish'?state.draft:state.published).id};
  el('admin-status').textContent=action==='generate'?'The long-term agent is researching the selected companies…':'Saving review…';
  setActivity('running', el('admin-status').textContent);
  try {await request(el('months').value,'/'+action,body);await load();}
  catch(error){el('admin-status').textContent=error.message;setActivity('error',error.message);}
  finally {working=false;el('months').disabled=false;el('generate').disabled=!state.canGenerate || state.generating;el('publish').disabled=Boolean(state.generating);el('withdraw').disabled=false;}
}
el('months').onchange=load;el('mode').onchange=allocate;el('budget').oninput=allocate;el('existing-holdings').oninput=allocate;
el('budget-form').onsubmit=async e=>{
  e.preventDefault();
  const version=ticket;
  setActivity('running','Sizing holdings against your budget…');
  await nextPaint();
  if (version===ticket) allocate();
};
for (const id of ['generate','publish','withdraw']) el(id).onclick=()=>review(id);
load();
