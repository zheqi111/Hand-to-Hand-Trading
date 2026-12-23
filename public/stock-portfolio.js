import {setActivity, nextPaint} from './agent-activity.js';
import {allocateBasket,limitPurchases,budgetCents,benchmarkAllocation} from './stock-allocation.js';

const el=id=>document.getElementById(id);
const usd=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const node=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e;};
let state={},ticket=0,working=false;
let reviewPoll, savePayload, savedSequence = 0, saving = false;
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
function performanceBars(title,basket,spy) {
  const fig=node('figure','');
  fig.className='performance-plot';
  fig.append(node('figcaption',title));
  const scale=Math.max(Math.abs(basket),Math.abs(spy),0.0001);
  for (const [name,value] of [['Basket',basket],['SPY',spy]]) {
    const row=node('div',''),track=node('span',''),bar=node('i','');
    track.className='bar';
    track.setAttribute('aria-hidden','true');
    bar.style.width=(Math.abs(value)/scale*50)+'%';
    if (value<0) {bar.style.right='50%';bar.className='falling';}
    else bar.style.left='50%';
    track.append(bar);
    row.append(node('span',name),track,node('output',(value>0?'+':'')+(100*value).toFixed(2)+'%'));
    fig.append(row);
  }
  return fig;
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
  let mature=0,beats=0,latest;
  for (const record of [...history].reverse()) {
    for (const months of [3,6,12]) {
      const result=benchmarkAllocation(record,budget,mode,months);
      if (result && months===record.months) {mature++;if(result.excess>1e-12)beats++;}
      if (el('checkpoint').value !== 'all' && Number(el('checkpoint').value) !== months) continue;
      const row=body.insertRow(),mark=record.marks[months];
      if (result && mark && (!latest || latest.date<mark.date)) latest={date:mark.date,months,result};
      const allocation=result?[...result.positions.map(p=>p.symbol+' '+usd(p.amount)),'Cash '+usd(result.cash)].join(', '):null;
      for (const value of [record.trackedAt.slice(0,10)+(record.publishedAt?'':' / first observed'),record.entry?.date || 'Pending',
        months+' months',mark?.date || record.status,result?pct(result.basketReturn):'Pending',result?pct(result.spyReturn):'Pending',
        result?(100*result.excess).toFixed(2)+' pp':'Pending',result?result.positive+' of '+result.held:'Pending',
        allocation || record.symbols.join(', ') || 'Cash']) row.append(node('td',value));
    }
  }
  summary.textContent=usd(budget)+' in '+(mode==='whole'?'whole shares':'fractional shares')+'. '+beats+' of '+mature+
    ' completed baskets beat SPY at the selected research horizon. '+(history.length-mature)+' awaiting a result.';
  if (latest) host.append(performanceBars('Published basket · '+latest.months+' months through '+latest.date,
    latest.result.basketReturn,latest.result.spyReturn));
  host.append(table);
}
el('checkpoint').addEventListener('change', showHistory);
function addHoldingRow() {
  const row = document.createElement('div');
  row.className = 'holding-row';
  for (const label of ['Ticker', 'Current value in USD']) {
    const field = node('label', label);
    const input = document.createElement('input');
    if (label === 'Ticker') input.placeholder = 'MSFT';
    else input.inputMode = 'decimal';
    field.append(input);
    row.append(field);
  }
  const remove = node('button', 'Remove');
  remove.type = 'button';
  remove.onclick = () => {
    row.remove();
    el('add-holding').focus();
    allocate();
  };
  row.append(remove);
  el('holding-rows').append(row);
  return row;
}
addHoldingRow();
el('add-holding').onclick = () => addHoldingRow().querySelector('input').focus();
el('holding-rows').oninput = allocate;

function currentPositions() {
  const positions = new Map();
  function add(symbol, value, location) {
    const ticker = symbol.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker)) throw Error(location + ': enter a ticker.');
    let amount;
    try { amount = budgetCents(value); }
    catch { throw Error(location + ': enter a positive dollar value with up to two decimal places.'); }
    positions.set(ticker, (positions.get(ticker) || 0) + amount);
  }
  for (const [index, row] of [...el('holding-rows').children].entries()) {
    const [ticker, amount] = row.querySelectorAll('input');
    if (ticker.value.trim() || amount.value.trim()) add(ticker.value, amount.value, 'Holding ' + (index + 1));
  }
  for (const [index, line] of el('existing-holdings').value.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const fields = line.trim().split(/[\s,]+/);
    if (fields.length !== 2) throw Error('Pasted line ' + (index + 1) + ': enter a ticker followed by its dollar value.');
    add(fields[0], fields[1], 'Pasted line ' + (index + 1));
  }
  return positions;
}

function positionTable(positions, rows, budget, cash, mode, equal, capped, limit) {
  const additions = new Map(rows.map(row => [row.stock.symbol, row]));
  const symbols = new Set([...positions.keys(), ...additions.keys()]);
  const after = symbol => (positions.get(symbol) || 0) + (additions.get(symbol)?.amount || 0);
  const total = budget + [...positions.values()].reduce((sum, value) => sum + value, 0);
  const table = document.createElement('table');
  table.className = 'position-table';
  table.createCaption().textContent = 'Your portfolio after allocation';
  const headers = ['Stock', 'Current value', 'Suggested addition', 'After allocation'];
  const head = table.createTHead().insertRow();
  for (const title of headers) head.append(node('th', title));
  const body = table.createTBody();
  for (const symbol of [...symbols].sort((a, b) => after(b) - after(a))) {
    const row = body.insertRow();
    const heading = node('th', symbol);
    heading.scope = 'row';
    row.append(heading);
    const purchase = additions.get(symbol);
    const stock = purchase?.stock;
    if (stock) {
      const why = document.createElement('details');
      why.append(node('summary','Why '+symbol+'?'),node('p',stock.thesis));
      if (stock.issuerEvidence) {
        why.append(node('p',stock.issuerEvidence.published+' · '+stock.issuerEvidence.fact));
        for (const source of stock.sources.filter(s => stock.issuerEvidence.refs.includes(s.id))) {
          const link = node('a',source.title); link.href = source.url; why.append(link);
        }
      }
      why.append(node('p','What would change the outlook: '+(stock.invalidation || stock.risk)),
        node('p','Sizing starts with equal dollar targets. Whole shares and the selected position limit can reduce a purchase.'));
      heading.append(why);
    }
    const values = [usd(positions.get(symbol) || 0), usd(purchase?.amount || 0),
      usd(after(symbol)) + ' · ' + (100 * after(symbol) / total).toFixed(1) + '%'];
    values.forEach((value, i) => {
      const cell = node('td', value);
      cell.dataset.label = headers[i + 1];
      if (i === 1 && purchase) {
        const baseline = equal.rows.find(r => r.stock.symbol === symbol).amount;
        const limited = capped.rows.find(r => r.stock.symbol === symbol).amount;
        const weight = 100 * ((positions.get(symbol) || 0) + baseline) / total;
        if (baseline !== limited || weight > limit) cell.append(node('small',
          'Equal: '+usd(baseline)+' · '+weight.toFixed(1)+'% of portfolio. With '+limit+'% cap: '+usd(limited)+'.'));
      }
      if (i === 1 && mode === 'whole' && purchase) {
        cell.append(node('small', purchase.priceCents
          ? purchase.shares + ' shares at ' + usd(purchase.priceCents) + ' · ' + new Date(purchase.at).toLocaleString()
          : 'Price unavailable'));
      }
      row.append(cell);
    });
  }
  const panel = document.createElement('div');
  panel.append(table, node('p', 'Remaining cash: ' + usd(cash) + ' · ' + (100 * cash / total).toFixed(1) + '% of the portfolio.'));
  return panel;
}
function allocationTools(positions, cash, cap, months) {
  const panel = document.createElement('section');
  const holdings = [...positions].sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]));
  const invested = holdings.reduce((sum, row) => sum + row[1], 0);
  const total = invested + cash;
  panel.append(node('h3','Stress test this allocation'));
  const label = node('label','Hypothetical price change ');
  const scenario = document.createElement('select');
  for (const [name, shock] of [['All stocks fall 10%', -0.1], ['All stocks rise 10%', 0.1], ['Largest holding falls 20%', -0.2]]) {
    const option = node('option', name);
    option.value = String(shock);
    scenario.append(option);
  }
  const outcome = node('p','');
  outcome.setAttribute('aria-live','polite');
  function calculate() {
    const single = scenario.selectedIndex === 2;
    const exposed = single ? holdings[0]?.[1] || 0 : invested;
    const change = Math.round(exposed * Number(scenario.value));
    const scope = single && holdings.length ? 'Shock applied to '+holdings[0][0]+'. ' : '';
    outcome.textContent = scope+'Portfolio value '+usd(total+change)+' · Change '+usd(change)+' · Cash held flat at '+usd(cash)+'.';
  }
  scenario.onchange = calculate;
  calculate();
  label.append(scenario);
  const download = node('button','Download allocation CSV');
  download.type = 'button';
  download.onclick = () => {
    const rows = [['Asset','Allocation USD','Portfolio weight %','Research horizon months','Purchase sizing'],
      ...[...holdings,['Cash',cash]].map(([symbol,value]) => [symbol,(value/100).toFixed(2),(100*value/total).toFixed(4),months,cap])];
    const url = URL.createObjectURL(new Blob([rows.map(row => row.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'basket-allocation-'+months+'m.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  };
  panel.append(label,outcome,download);
  return panel;
}
function allocate() {
  showHistory();
  const host=el('allocation'),status=el('allocation-status');
  savePayload=null;el('save-portfolio').hidden=true;
  host.replaceChildren();status.textContent='';
  if (!state.published) return;
  if (!el('budget').value.trim()) {
    setActivity('idle', 'Reviewed basket ready. Enter a budget to size your holdings.');
    return;
  }
  try {
    const budget=budgetCents(el('budget').value),mode=el('mode').value;
    const positions = currentPositions();
    const equal = allocateBasket(state.published,budget,mode,state.quotes);
    const limit = Number(el('position-limit').value);
    const capped = limitPurchases(equal,positions,budget,limit,mode);
    const {rows,cash,reason} = el('sizing-rule').value === 'cap' ? capped : equal;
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
    host.append(positionTable(positions, rows, budget, cash, mode, equal, capped, limit));
    host.append(node('p','Equal targets leave '+usd(equal.cash)+' in cash. The '+limit+'% cap leaves '+usd(capped.cash)+' in cash and keeps existing holdings.'));
    const combined = new Map(positions);
    for (const row of funded) combined.set(row.stock.symbol,(combined.get(row.stock.symbol) || 0)+row.amount);
    if (rows.length) {
      host.append(allocationTools(combined,cash,el('sizing-rule').value === 'cap' ? limit+'% cap' : 'Equal targets',el('months').value));
      savePayload = {publication:state.published.id,budget,cash,positions:[...combined].map(([symbol,amount])=>({symbol,amount}))};
      el('save-portfolio').hidden=false;
    }
    if (positions.size) {
      const overlap = funded.reduce((sum, row) => sum + (positions.has(row.stock.symbol) ? row.amount : 0), 0);
      host.append(node('p', usd(overlap) + ' of the new allocation goes into existing holdings.'));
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
    host.append(node('p',mode==='whole'?'Estimated using the latest available Alpaca IEX trade within four days. Unpriced allocations stay in cash. If equal targets would fund only one name, the model tries an affordable pair first.':'Dollar targets assume your brokerage supports fractional purchases. Saving a basket stores the allocation in your account.'));
  } catch(error) {status.textContent=error.message;setActivity('error',error.message);}
}
async function request(months,action='',body) {
  const options=body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{};
  const res=await fetch('/api/outlook/basket'+action+'?months='+months,options),data=await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || 'Portfolio unavailable.'),{status:res.status});
  return data;
}
function renderSaved(records) {
  const host = el('saved-baskets');
  host.replaceChildren();
  if (!records.length) host.append(node('p','No baskets saved for this horizon.'));
  if (records.length) {
    const table = document.createElement('table');
    table.append(node('caption','Saved basket returns against SPY'));
    const headers = table.createTHead().insertRow();
    for (const title of ['Saved / holdings','Starting value','Measured through','Basket','SPY','Excess return']) headers.append(node('th',title));
    const body = table.createTBody();
    for (const record of records) {
      const row = body.insertRow();
      const mark = record.mark;
      const pct = value => ((value / record.total - 1)*100).toFixed(2)+'%';
      for (const value of [record.savedAt.slice(0,10)+' · '+(record.positions.map(p=>p.symbol).join(', ') || 'Cash'),usd(record.total),
        mark?.date || 'Pending',mark ? pct(mark.value) : '—',mark ? pct(mark.benchmark) : '—',
        mark ? ((mark.value-mark.benchmark)/record.total*100).toFixed(2)+' pp' : '—']) row.insertCell().textContent=value;
    }
    const scroll = document.createElement('div');
    scroll.className = 'portfolio-scroll';
    scroll.append(table);
    const recent=records.filter(r=>r.mark && r.total>0).sort((a,b)=>b.savedAt.localeCompare(a.savedAt))[0];
    if (recent) host.append(performanceBars('Saved '+recent.savedAt.slice(0,10)+' · through '+recent.mark.date,
      recent.mark.value/recent.total-1,recent.mark.benchmark/recent.total-1));
    host.append(scroll);
  }
  for (const r of records) {
    const details = document.createElement('details');
    details.append(node('summary', r.savedAt.slice(0,10)+' · '+usd(r.total)+' · '+(r.positions.map(p=>p.symbol).join(', ') || 'Cash')),
      node('p','Starting portfolio '+usd(r.total)+' · New cash '+usd(r.budget)+' · Uninvested cash '+usd(r.cash)));
    if (r.entry) details.append(node('p','Entry close '+r.entry.date+' · SPY '+usd(r.entry.prices.SPY*100)));
    for (const p of r.positions) details.append(node('p',p.symbol+' · '+usd(p.amount)+(r.entry?' · Entry price '+usd(r.entry.prices[p.symbol]*100):'')));
    if (r.mark) {
      const performance = value => usd(value)+' · '+((value/r.total-1)*100).toFixed(2)+'%';
      details.append(node('p','As of '+r.mark.date+' · Your basket '+performance(r.mark.value)+' · SPY '+performance(r.mark.benchmark)));
    } else details.append(node('p',r.entry?'Waiting for complete adjusted closing prices.':'Waiting for complete entry prices after the next session closes.'));
    if (!r.changes.length) details.append(node('p','No published outlook changes since saving.'));
    for (const c of r.changes) {
      details.append(node('h4',c.symbol+' research update'));
      for (const [label,stock] of [['At save',c.before],['Latest',c.after]]) details.append(node('p',label+': '+
        (stock ? stock.direction+' · '+stock.thesis+' · Reconsider if: '+stock.invalidation+(stock.evidence?' · '+stock.evidenceDate+' · '+stock.evidence:'') : 'Outside the published basket.')));
    }
    host.append(details);
  }
}
async function savedRequest(body) {
  const version = ticket, sequence = ++savedSequence;
  try {
    const data = await request(el('months').value,'/saved',body);
    if (version !== ticket || sequence !== savedSequence) return;
    renderSaved(data.records);
    el('save-status').textContent = body ? 'Basket saved.' : '';
  } catch (error) { if (version === ticket && sequence === savedSequence) el('save-status').textContent = error.message; }
}
el('save-portfolio').onclick = async () => {
  if (!savePayload || saving) return;
  saving = true;
  el('save-portfolio').disabled=true;
  try { await savedRequest(savePayload); }
  finally {saving=false;el('save-portfolio').disabled=false;}
};
el('position-limit').onchange=el('sizing-rule').onchange=allocate;
async function load() {
  clearTimeout(reviewPoll);el('saved-baskets').replaceChildren();el('save-status').textContent='';
  const version=++ticket;
  setActivity('running', 'Loading the reviewed basket and SPY history…');
  el('research-tools').hidden = true;
  document.querySelector('.activity-panel').hidden=false;el('status').hidden=false;
  state={};el('track-record').hidden=true;el('research').replaceChildren();el('allocation').replaceChildren();el('allocation-status').textContent='';el('status').textContent='Loading research…';el('access').hidden=true;el('sizing').hidden=el('review').hidden=true;
  el('admin-status').textContent='';
  try {
    const result=await request(el('months').value);
    if (version!==ticket) return;
    state=result;void savedRequest();const basket=state.published,admin=Object.hasOwn(state,'draft');
    el('status').textContent=basket?'Published research as of '+basket.asOf.slice(0,10)+' · '+basket.months+' month outlook.':'No reviewed stock basket has been published for this horizon yet.';
    el('track-record').hidden=false;el('sizing').hidden=false;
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
  } catch(error) {if(version===ticket){setActivity('error', error.message);el('status').textContent=error.message;const locked=[401,403].includes(error.status);el('access').hidden=!locked;el('status').hidden=locked;document.querySelector('.activity-panel').hidden=locked;}}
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
