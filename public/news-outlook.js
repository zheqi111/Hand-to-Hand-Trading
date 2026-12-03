const $ = id=>document.getElementById(id);
const dayFormat = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const day = value=>dayFormat.format(new Date(value));
const query = new URLSearchParams(location.search);
$('ticker').value = query.get('symbol') || 'SPY';
$('months').value = ['3','6','12'].includes(query.get('months')) ? query.get('months') : '3';
let selection, state = {}, edition = 'published', busy = false, version = 0;

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value != null) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function section(parent, title) {
  const container = element('section');
  container.append(element('h3',title));
  parent.append(container);
  return container;
}

function item(parent, title) {
  const box = element('div',null,'outlook-item');
  box.append(element('h4',title));
  parent.append(box);
  return box;
}

function linked(parent, message, refs, sources) {
  const line = element('p',message+' ');
  for (const id of refs) {
    const source = sources.get(id);
    const link = element('a',new URL(source.url).hostname.replace(/^www\./,''),'citation');
    link.href = source.url;
    link.title = source.title;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    line.append(link);
  }
  parent.append(line);
}

function showReport(report) {
  const host = $('report');
  host.replaceChildren();
  host.hidden = !report;
  if (!report) return;
  const sources = new Map(report.sources.map(s=>[s.id,s]));
  const header = element('section');
  const status = new Date().toISOString().slice(0,10)>report.through ? 'Forecast window ended' :
    edition==='draft' ? 'Draft for review' : 'Published outlook';
  header.append(element('p',status+' · Evidence as of '+day(report.asOf),'outlook-meta'),
    element('h2',report.symbol+' · '+report.direction),
    element('p',report.months+' month outlook through '+day(report.through),'outlook-meta'));
  linked(header,report.thesis,report.thesisRefs,sources);
  host.append(header);
  const drivers = section(host,'What is moving the market');
  for (const d of report.drivers) {
    const box = item(drivers,d.fact);
    box.append(element('p','Published '+day(d.published),'outlook-meta'));
    linked(box,d.impact,d.refs,sources);
  }
  const scenarios = section(host,'Market scenarios');
  for (const s of report.scenarios) {
    const box = item(scenarios,s.name+' case');
    box.append(element('p','Trigger · '+s.trigger));
    linked(box,s.impact,s.refs,sources);
    box.append(element('p','What would change this view · '+s.invalidate));
  }
  const calendar = section(host,'Scheduled events');
  if (!report.scheduled.length) calendar.append(element('p','No upcoming event date was verified in the sources for this outlook.'));
  for (const e of report.scheduled) linked(item(calendar,day(e.date)+' · '+e.name),e.impact,e.refs,sources);
  const watch = section(host,'Possible developments');
  for (const e of report.possible) {
    const box = item(watch,e.name);
    box.append(element('p','Watch for · '+e.watch));
    linked(box,e.impact,e.refs,sources);
  }
}

function render() {
  const admin = Object.hasOwn(state,'draft');
  $('review').hidden = !admin;
  $('edition').value = edition;
  $('edition').disabled = busy;
  $('generate').disabled = busy || !state.canGenerate;
  $('publish').hidden = !admin || edition!=='draft' || !state.draft;
  $('withdraw').hidden = !admin || edition!=='published' || !state.published;
  $('publish').disabled = $('withdraw').disabled = busy;
  showReport(state[edition]);
}

async function request(action='',body) {
  const response = await fetch('/api/outlook'+action+'?'+selection,body ? {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  } : {});
  const value = await response.json();
  if (!response.ok) {
    const error = new Error(value.error || 'Research is unavailable.');
    error.status = response.status;
    throw error;
  }
  return value;
}

function describe() {
  if (state[edition]) return 'Showing '+selection.get('symbol')+' research.';
  if (Object.hasOwn(state,'draft') && !state.canGenerate) return 'Set OPENAI_API_KEY on the server to run the long-term news agent.';
  return edition==='draft' ? 'Generate an outlook to review its evidence and scenarios.' : 'No reviewed outlook has been published for this ticker and horizon.';
}

async function load(preferDraft=true) {
  const ticket = ++version;
  busy = true; state = {};
  $('access-links').hidden=true;
  $('status').textContent='Loading outlook…';
  render();
  try {
    const next = await request();
    if (ticket!==version) return;
    state=next;
    edition = preferDraft && (next.draft || Object.hasOwn(next,'draft') && !next.published) ? 'draft' : 'published';
    $('status').textContent=describe();
  } catch(error) {
    if (ticket!==version) return;
    $('access-links').hidden=![401,403].includes(error.status);
    $('status').textContent=error.message;
  } finally {if(ticket===version){busy=false;render();}}
}

function select() {
  const symbol = $('ticker').value.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) {
    $('ticker').setCustomValidity('Enter a ticker of up to ten characters.');$('ticker').reportValidity();return;
  }
  $('ticker').value=symbol;
  selection=new URLSearchParams({symbol,months:$('months').value});
  history.replaceState(null,'',location.pathname+'?'+selection);
  return load();
}
$('ticker').oninput=()=>{$('ticker').setCustomValidity('');$('review').hidden=true;};
$('months').onchange=()=>{$('review').hidden=true;};
$('selection').onsubmit=e=>{e.preventDefault();void select();};
$('edition').onchange=()=>{edition=$('edition').value;render();$('status').textContent=describe();};

async function action(name) {
  if (busy) return;
  const ticket=version;
  busy=true;render();
  $('status').textContent=name==='generate' ? 'Searching current sources and preparing scenarios…' : 'Saving review…';
  try {
    const body = name==='generate' ? {} : {id:state[edition].id};
    await request('/'+name,body);
    if(ticket===version) await load(name!=='publish');
  } catch(error) {
    if(ticket===version){busy=false;render();$('status').textContent=error.message;}
  }
}
for (const name of ['generate','publish','withdraw']) $(name).onclick=()=>void action(name);
void select();
