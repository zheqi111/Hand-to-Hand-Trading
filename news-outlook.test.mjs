import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {generateOutlook, outlookRoutes} from './news-outlook.mjs';
import {createServer} from './server.mjs';

const now = ()=>Date.parse('2026-01-31T16:00:00Z');
const selection = {symbol:'spy',months:3};
const annotations = [
  {type:'url_citation',url:'https://economic.example/release',title:'Release',start_index:9,end_index:15},
  {type:'url_citation',url:'https://issuer.example/earnings',title:'Quarterly filing',start_index:25,end_index:30}
];
const notes=['PUBLISHED 2026-01-22 Inflation eased. [1]','PUBLISHED 2026-01-27 Earnings slowed. [2]',
  'SCHEDULED 2026-03-04 Statistical release. [1]'].join('\n');
const research={searched:true,parts:[{text:notes,annotations:[0,1,0].map((source,i)=>{
  const start_index=notes.indexOf('[',i===0?0:i===1?notes.indexOf('\n')+1:notes.lastIndexOf('\n')+1);
  return {...annotations[source],start_index,end_index:start_index+3};
})}]};
const forecast = {
  direction:'Mixed',thesis:'The earnings and inflation signals diverge.',thesisRefs:[1,2],
  drivers:[{fact:'Inflation eased.',published:'2026-01-22',impact:'Rate pressure may ease.',refs:[1]},
    {fact:'Earnings slowed.',published:'2026-01-27',impact:'Profit growth faces pressure.',refs:[2]}],
  scenarios:['Base','Upside','Downside'].map(name=>({name,trigger:'Inflation changes course.',impact:'Valuations respond.',invalidate:'The next release reverses the move.',refs:[1]})),
  scheduled:[{name:'Scheduled release',date:'2026-03-04',impact:'Revises the inflation view.',refs:[1]}],
  possible:[{name:'Earnings downgrades',watch:'Watch issuer guidance.',impact:'Weakens the base case.',refs:[2]}]
};
function responder(report=forecast, search=research) {
  return async body=>body.tools ? search : {parts:[{text:JSON.stringify(report)}]};
}

test('long-term research searches first, binds citations to claims and uses a calendar-month horizon',async()=>{
  const calls=[];
  const respond=async body=>{calls.push(body);return responder()(body);};
  const result=await generateOutlook(selection,{now,respond,model:'test-model'});
  assert.equal(result.symbol,'SPY');assert.equal(result.through,'2026-04-30');
  assert.equal(result.model,'test-model');assert.equal(result.sources.length,2);
  assert.equal(calls[0].tools[0].type,'web_search');assert.equal(calls[0].tool_choice,'required');
  assert.equal(calls[1].text.format.strict,true);assert.equal(calls[1].tools,undefined);
  assert.deepEqual(JSON.parse(calls[1].input).excerpts.map(e=>e.sourceId),[1,2,1]);
  assert.deepEqual(result.scenarios.map(s=>s.name),['Base','Upside','Downside']);
  assert.equal(result.possible[0].date,undefined);assert.equal(result.scheduled[0].date,'2026-03-04');
});

test('stale, uncited, future or unverifiable evidence cannot generate a fresh forecast',async()=>{
  for(const change of [
    v=>v.drivers.forEach(d=>d.published='2025-08-05'),
    v=>v.drivers[0].published='2026-02-02',v=>v.drivers[0].refs=[77],
    v=>v.drivers[1].refs=[1],v=>v.scheduled[0].date='2026-02-30',
    v=>v.scheduled[0].date='2026-05-01',v=>v.scheduled[0].date='2026-03-08',
    v=>v.drivers[1].published='2026-01-30',v=>v.scenarios[2].name='Base'
  ]){
    const invalid=structuredClone(forecast);change(invalid);
    await assert.rejects(generateOutlook(selection,{now,respond:responder(invalid)}));
  }
  for(const bad of [
    {...research,searched:false},
    {searched:true,parts:[{text:'Two links printed in prose.',annotations:[]}]},
    {searched:true,parts:[{text:'',annotations:[annotations[0],{type:'url_citation',url:'javascript:alert(1)'}]}]}
  ]){
    await assert.rejects(generateOutlook(selection,{now,respond:responder(forecast,bad)}),/completed news search/);
  }
});

const member={role:'customer',subscription:'active'}, admin={role:'admin'};
function routeCall(route,user,action='',body,scope='symbol=SPY&months=3') {
  const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
  Object.assign(req,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json'}});
  return route(req,new URL('http://localhost/api/outlook'+action+'?'+scope),(status,data)=>({status,data}),user);
}

test('review is scoped to the ticker and horizon, resists stale reviews and survives a restart',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hth-news-'));
  try{
    let broken=false, calls=0;
    const options={now,respond:async body=>{calls++;if(broken)throw new Error('Search unavailable.');return responder()(body);}};
    let route=outlookRoutes(root,options);
    assert.equal((await routeCall(route,null)).status,401);
    assert.equal((await routeCall(route,{role:'customer',subscription:'inactive'})).status,403);
    assert.equal((await routeCall(route,member,'/generate',{})).status,403);assert.equal(calls,0);
    const run=()=>routeCall(route,admin,'/generate',{});
    const [a,b]=await Promise.all([run(),run()]);
    assert.equal(a.status,201);assert.equal(a.data.draft.id,b.data.draft.id);assert.equal(calls,2);
    assert.deepEqual((await routeCall(route,member)).data,{published:null});
    const id=a.data.draft.id;
    assert.equal((await routeCall(route,admin,'/publish',{id:'wrong'})).status,409);
    assert.equal((await routeCall(route,admin,'/publish',{id})).status,200);
    const newer=(await run()).data.draft;
    assert.notEqual(newer.id,id);broken=true;
    assert.equal((await run()).status,502);
    route=outlookRoutes(root,options);
    assert.equal((await routeCall(route,admin)).data.draft.id,newer.id);
    assert.equal((await routeCall(route,member)).data.published.id,id);
    assert.deepEqual(Object.keys((await routeCall(route,member)).data),['published']);
    for(const scope of ['symbol=QQQ&months=3','symbol=SPY&months=12']) {
      assert.deepEqual((await routeCall(route,member,'',undefined,scope)).data,{published:null});
    }
    assert.equal((await routeCall(route,admin,'/withdraw',{id:newer.id})).status,409);
    assert.equal((await routeCall(route,admin,'/withdraw',{id})).status,200);
    assert.equal((await routeCall(route,member)).data.published,null);
    assert.equal((await routeCall(route,admin,'/generate',{},'symbol=../bad&months=6')).status,400);
    assert.equal((await routeCall(route,admin,'/generate',{},'symbol=SPY&months=1')).status,400);
  }finally{await rm(root,{force:true,recursive:true});}
});

test('homepage and horizon routes invoke separate agents through normal website entry points',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hth-horizons-'));
  const server=createServer(pathToFileURL(root+'/'),{outlookOptions:{respond:responder(),now}});
  function fetchLocal(url,body,cookie) {
    const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
    Object.assign(req,{url,method:body===undefined?'GET':'POST',headers:{host:'localhost','content-type':'application/json',cookie},socket:{remoteAddress:'127.0.0.1'}});
    return new Promise(resolve=>{
      let code=200;const headers=new Headers();
      const res={setHeader:(k,v)=>headers.set(k,v),writeHead:(n,h={})=>{code=n;for(const [k,v] of Object.entries(h))headers.set(k,v);},
        end:value=>resolve(new Response(value,{status:code,headers}))};
      server.emit('request',req,res);
    });
  }
  try {
    const home=await (await fetchLocal('/')).text();
    for(const path of ['day-trading','short-term','long-term']){
      const link='/research/'+path;assert.ok(home.includes('href="'+link+'"'));
      const page=await (await fetchLocal(link)).text();
      assert.ok(page.includes('href="'+link+'" aria-current="page"'));
      assert.ok(page.includes(path==='long-term'?'src="/news-outlook.js"':'src="/paper-lab.js"'));
    }
    const endpoint='/api/outlook/generate?symbol=QQQ&months=6';
    assert.equal((await fetchLocal(endpoint,{})).status,401);
    await fetchLocal('/api/account');
    const setupCode=await readFile(join(root,'accounts/setup-code.txt'),'utf8');
    const authorized=await fetchLocal('/api/account/setup',{setupCode,email:'tester@example.com',password:'long-local-test-password'});
    const cookie=authorized.headers.get('set-cookie').split(';')[0];
    const response=await fetchLocal(endpoint,{},cookie);assert.equal(response.status,201);
    const {draft}=await response.json();assert.equal(draft.symbol,'QQQ');assert.equal(draft.months,6);
    const paper=await (await fetchLocal('/api/paper',undefined,cookie)).json();
    assert.equal(paper.config.enabled,false);assert.deepEqual(paper.sessions,[]);
  }finally{await rm(root,{force:true,recursive:true});}
});

test('basket uses the long-term agent for each company and exposes only reviewed stock choices',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hth-portfolio-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const queried=[];
  const route=outlookRoutes(root,{now,stockPrices:async symbols=>Object.fromEntries(symbols.map(s=>[s,{cents:10000,at:new Date(now()).toISOString()}])),
    respond:async body=>{
      const {symbol}=JSON.parse(body.input);if(body.tools)queried.push(symbol);
      const item=issuerFixture(symbol);
      return responder({...item.report,direction:symbol==='CAT'?'Mixed':'Higher'},item.search)(body);
    }});
  const call=(user,action='',body)=>routeCall(route,user,'/basket'+action,body,'months=12');
  assert.equal((await call(null)).status,401);
  assert.equal((await call(member,'/generate',{symbols:['MSFT','JPM']})).status,403);
  assert.equal((await call(admin,'/generate',{symbols:['SPY','JPM']})).status,400);
  const draft=await call(admin,'/generate',{symbols:['MSFT','JPM','CAT']});
  assert.deepEqual(queried,['MSFT','JPM','CAT']);assert.equal(draft.status,201);
  assert.equal((await call(member)).data.published,null);
  assert.equal((await call(admin,'/publish',{id:draft.data.draft.id})).status,200);
  const result=(await call(member)).data;
  assert.deepEqual(Object.keys(result.quotes),['MSFT','JPM']);assert.equal(result.published.stocks.length,3);
  assert.equal(result.draft,undefined);assert.equal(result.published.stocks[0].sources.length,2);
  assert.equal(result.history.length,1);assert.deepEqual(result.history[0].symbols,['MSFT','JPM']);
  const replacement=(await call(admin,'/generate',{symbols:['JPM','CAT']})).data.draft;
  assert.equal((await call(admin,'/publish',{id:replacement.id})).status,200);
  assert.equal((await call(admin,'/withdraw',{id:replacement.id})).status,200);
  const restarted=outlookRoutes(root,{now});
  const archive=(await routeCall(restarted,member,'/basket',undefined,'months=12')).data.history;
  assert.deepEqual(archive.map(r=>r.id),[result.published.id,replacement.id]);
  assert.equal((await call(member)).data.published,null);
});

test('a large background basket can finish after the admin leaves the page',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hth-background-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let release;
  const hold=new Promise(resolve=>{release=resolve;});
  const route=outlookRoutes(root,{now,respond:async body=>{
    await hold;
    const item=issuerFixture(JSON.parse(body.input).symbol);
    return responder(item.report,item.search)(body);
  }});
  const call=(action='',body)=>routeCall(route,admin,'/basket'+action,body,'months=12');
  const symbols=Object.keys((await call()).data.candidates).slice(0,20);
  assert.equal((await call('/generate',{symbols,background:true})).status,202);
  assert.equal((await call()).data.generating,true);
  assert.equal((await call('/generate',{symbols,background:true})).status,409);
  release();
  let state;
  for(let i=0;i<100;i++) {
    state=(await call()).data;
    if(!state.generating)break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(state.draft.stocks.length,20);
  assert.equal((await routeCall(route,null,'/preview')).data.preview,null);
  assert.equal((await call('/publish',{id:state.draft.id})).status,200);
  assert.equal((await routeCall(route,null,'/preview')).data.preview.holdings.length,6);
});

function issuerFixture(symbol) {
  const text='PUBLISHED 2026-01-22 Inflation eased. [1]\nPUBLISHED 2026-01-27 ISSUER '+symbol+' Operating cash flow grew. [2]\nSCHEDULED 2026-03-04 Statistical release. [1]';
  const search={searched:true,parts:[{text,annotations:[...text.matchAll(/\[([12])\]/g)].map(m=>({
    ...annotations[Number(m[1])-1],start_index:m.index,end_index:m.index+3}))}]};
  const report={...structuredClone(forecast),direction:'Higher'};
  report.drivers[1].fact='Operating cash flow grew.';
  return {search,report};
}

test('positive portfolio outlooks require a recent issuer note linked to both a driver and the thesis',async()=>{
  const evaluate=(report,search)=>generateOutlook({symbol:'JPM',months:12,portfolio:true},{now,respond:responder(report,search)});
  const good=issuerFixture('JPM');
  const result=await evaluate(good.report,good.search);
  assert.equal(result.issuerEvidence.symbol,'JPM');assert.deepEqual(result.issuerEvidence.refs,[2]);
  for (const symbol of ['MSFT','JPMX']) {
    const {report,search}=issuerFixture(symbol);
    assert.equal((await evaluate(report,search)).issuerEvidence,null);
  }
  const stale=issuerFixture('JPM');
  stale.search.parts[0].text=stale.search.parts[0].text.replace('2026-01-27','2025-09-01');
  stale.report.drivers[1].published='2025-09-01';
  assert.equal((await evaluate(stale.report,stale.search)).issuerEvidence,null);
  good.report.thesisRefs=[1];assert.equal((await evaluate(good.report,good.search)).issuerEvidence,null);
  good.report.drivers[0].refs=[1,2];await assert.rejects(evaluate(good.report,good.search),/date/);
});
