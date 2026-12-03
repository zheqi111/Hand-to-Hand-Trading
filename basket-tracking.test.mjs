import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {archiveBasket,measureBasket} from './basket-tracking.mjs';
import {outlookRoutes} from './news-outlook.mjs';
import {benchmarkAllocation} from './public/stock-allocation.js';
import {makeFeed} from './paper-feed.mjs';

const published='2026-01-30T17:00:00Z';
const stocks=['A','B'].map(symbol=>({symbol,asOf:published,direction:'Higher',sources:[{id:1}],
  issuerEvidence:{symbol,published:'2026-01-28',fact:'A filing',refs:[1]}}));
const basket={id:'one',months:6,asOf:published,through:'2026-07-30',stocks};
const entry='2026-02-02',date3='2026-05-04';
const clock=day=>Date.parse(day+'T21:00:00Z');

test('publication freezes membership and all horizons use matching settled adjusted closes including cash',async()=>{
  const state={};
  assert.equal(archiveBasket(state,basket,published),true);
  assert.equal(archiveBasket(state,basket,published),false);
  const record=state.archive[0],calls=[];
  let omit=true;
  const feed={firstSession:async(start,end)=>[entry,date3,'2026-08-03','2027-02-02'].find(day=>day>=start && day<=end),
    dailyCloses:async(symbols,date,adjustment,asof)=>{
      assert.deepEqual(symbols,['SPY','A','B']);assert.equal(asof,entry);calls.push(date+' '+adjustment);
      if (adjustment==='raw') return {SPY:400,A:80,B:50};
      if (date===entry) return {SPY:100,A:40,B:50};
      return {SPY:104,A:48,...(omit?{}:{B:45})};
    }};
  await measureBasket(record,feed,clock(entry));assert.equal(record.entry,undefined);
  await measureBasket(record,feed,clock(date3));assert.equal(record.entry.date,entry);
  assert.deepEqual(record.marks,{});
  await measureBasket(record,feed,clock('2026-05-05'));assert.deepEqual(record.marks,{});
  omit=false;await measureBasket(record,feed,clock('2027-02-03'));
  assert.equal(record.status,'Complete');assert.equal(record.marks[6].date,'2026-08-03');
  assert.equal(record.marks[12].date,'2027-02-02');assert.equal(record.marks[3].date,date3);
  const whole=benchmarkAllocation(record,20000,'whole',3),fractional=benchmarkAllocation(record,20000,'dollars',3);
  assert.equal(whole.cash,2000);assert.ok(Math.abs(whole.basketReturn-0.03)<1e-10);
  assert.ok(Math.abs(fractional.excess-0.01)<1e-10);assert.equal(fractional.positive,1);
  assert.equal(benchmarkAllocation(record,10000,'whole',3).basketReturn,0);
  const count=calls.length;await measureBasket(record,feed,clock('2028-01-01'));assert.equal(calls.length,count);
});

test('restart enrolls an existing publication once from first observation and keeps expired legacy records unscored',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hth-tracking-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'news-outlooks');await mkdir(dir);
  const file=join(dir,'stock.basket-6.json');await writeFile(file,JSON.stringify({draft:null,published:basket}));
  const options={now:()=>clock('2027-01-05'),trackingFeed:{configured:()=>({alpaca:true}),firstSession:()=>assert.fail()}};
  await outlookRoutes(root,options).refreshTracking();
  await outlookRoutes(root,options).refreshTracking();
  const {archive}=JSON.parse(await readFile(file));
  assert.equal(archive.length,1);assert.equal(archive[0].publishedAt,null);
  assert.equal(archive[0].trackedAt,new Date(options.now()).toISOString());
  assert.match(archive[0].status,/already stale/);
});

test('historical provider follows pagination and excludes bars outside the common date',async()=>{
  const calls=[];
  const feed=makeFeed({env:{},request:async url=>{
    calls.push(url);
    const next=url.searchParams.has('page_token');
    const data=url.pathname.includes('calendar')?[{date:date3}]:next?{bars:{A:[{c:17,t:entry+'T05:00:00Z'}]}}:
      {bars:{SPY:[{c:90,t:entry+'T05:00:00Z'}],A:[{c:100,t:date3+'T04:00:00Z'}]},next_page_token:'next'};
    return {ok:true,json:async()=>data};
  }});
  assert.equal(await feed.firstSession('2026-05-02','2026-05-07'),date3);
  assert.deepEqual(await feed.dailyCloses(['SPY','A'],entry,'all',entry),{SPY:90,A:17});
  assert.equal(calls[2].searchParams.get('asof'),entry);
  assert.equal(calls[2].searchParams.get('adjustment'),'all');
});
