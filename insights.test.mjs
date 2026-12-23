import test from 'node:test';
import assert from 'node:assert/strict';
import {simulate} from './public/paper-engine.js';
import {sampleTape} from './public/paper-sample.js';
import {universe,rank,snapshot} from './public/agent-desk.js';
import {answer,classify,performance,journey,marketSummary,previousSession} from './public/trade-insights.js';
import {calendarFeed,releases} from './release-calendar.mjs';

const tapes=universe.map(symbol=>sampleTape(symbol));
const runs=tapes.map(t=>simulate(t));
const run=runs[0],tape=tapes[0],fixed=simulate(tape,{}, {},false);
const at=index=>tapes.map((t,i)=>snapshot(t,runs[i],index));
const inputs={...run.rules,tolerance:1,slip:2};
const {list}=rank(at(794),inputs);
test('opening briefing and sector averages use only the selected session and eligible setups',()=>{
  const m=marketSummary(list);
  assert.equal(m.leaders.length,3);
  assert.ok(m.leaders.every(t=>['Confirmed','Developing'].includes(t.status)));
  assert.equal(m.known,6);
  assert.equal(m.groups.find(g=>g.key==='Technology').count,3);
  assert.equal(m.tiles.find(t=>t.symbol==='SPY').move,tape.frames[794].bar.close/tape.frames[780].bar.open-1);
  assert.equal(previousSession(run,'2026-11-18').day,'2026-11-17');
  assert.equal(previousSession(run,'2026-11-16'),null);
  assert.equal(m.tiles[0].calls,1);assert.equal(m.tiles[0].puts,1);
  assert.equal(marketSummary(rank(at(794),inputs,'2026-11-18T09:45').list).leaders.length,0);
});
test('missing and stale rows do not count toward sentiment or fresh options',()=>{
  const stale=rank(at(794),inputs,'',Date.parse(tape.frames[794].at)+121000);
  const m=marketSummary(stale.list);
  assert.equal(m.known,0);assert.equal(m.leaders.length,0);
  assert.ok(m.tiles.every(t=>t.move===null));
  assert.match(answer('Explain the chart',{list:stale.list,symbol:'AMD'}),/no fresh/);
  const noOptions={...list[0],quote:null};
  assert.match(answer('risk $500',{list:[noOptions],symbol:noOptions.symbol}),/fresh option/);
});
test('local question model explains the requested ticker, handles risk limits and declines unknown topics',()=>{
  const c={list,symbol:'SPY'};
  assert.equal(classify('Why is SPY bearish?'),'trend');
  assert.equal(classify('Why did the agent skip this trade?'),'skip');
  assert.equal(classify('Explain this chart like a beginner'),'trend');
  assert.match(answer('Explain NVDA momentum',c),/^NVDA/);
  assert.match(answer('What if I risk $5?',c),/0 additional/);
  assert.match(answer('What happens if I risk $100?',c),/1 additional/);
  assert.match(answer('What happens if I risk 10%?',c),/dollar amount/);
  assert.match(answer('Can you tell me a joke?',c),/I can explain/);
});
test('paper journey follows a real setup, entry and observed exit',()=>{
  const trade=run.trades[0];
  assert.equal(journey(run.points[14]).stage,2);
  assert.equal(journey(run.points[15]).stage,3);
  assert.equal(journey(run.points.find(p=>p.observedAt===trade.exitSeenAt)).exit,true);
  assert.equal(journey(null).stage,0);
});
test('learning summaries stop at the cursor, compare matched quotes and reproduce the next threshold',()=>{
  const empty=performance(run,fixed,Date.parse(tape.frames[15].at));
  assert.equal(empty.count,0);assert.equal(empty.events.length,0);assert.equal(empty.days.length,1);
  const completed=performance(run,fixed);
  assert.equal(completed.events.length,run.trades.length);
  assert.equal(completed.count,29);assert.equal(completed.curve.length,30);
  assert.equal(completed.wins,run.summary.wins);
  assert.equal(completed.base.toFixed(2),fixed.summary.net.toFixed(2));
  assert.equal(completed.total.toFixed(2),run.summary.net.toFixed(2));
  assert.equal(completed.days.reduce((n,d)=>n+d.count,0),29);
  assert.equal(completed.strategies.reduce((n,d)=>n+d.count,0),29);
  const first=completed.events[0],next=run.trades.slice(1).find(t=>t.key===first.key);
  assert.ok(Math.abs(first.next-next.threshold)<1e-9);
});
const ics=['BEGIN:VCALENDAR','BEGIN:VEVENT','DTSTART:20261102T133000Z','SUMMARY:Employment',' Situation','END:VEVENT',
  'BEGIN:VEVENT','DTSTART;TZID=America/New_York:20261006T100000','SUMMARY:Job Openings','END:VEVENT',
  'BEGIN:VEVENT','STATUS:CANCELLED','DTSTART:20261007T100000','SUMMARY:Removed','END:VEVENT','END:VCALENDAR'].join('\r\n');
test('calendar converts DST-aware UTC releases, unfolds labels and skips cancelled or past releases',()=>{
  assert.deepEqual(releases(ics,Date.parse('2026-10-01T12:00Z')),[
    {day:'2026-10-06',time:'10:00',title:'Job Openings'},
    {day:'2026-11-02',time:'08:30',title:'EmploymentSituation'}]);
  assert.equal(releases(ics,Date.parse('2026-10-20T12:00Z')).length,1);
});
test('calendar requests share a cache and failures are explicit',async()=>{
  const clock=()=>Date.parse('2026-10-01T12:00Z');
  let reads=0;
  const feed=calendarFeed(async()=>{reads++;return new Response(ics);},clock);
  await Promise.all([feed(),feed()]);assert.equal((await feed()).events.length,2);assert.equal(reads,1);
  const failed=calendarFeed(async()=>{throw Error();},clock);
  assert.deepEqual(await failed(),{events:[],unavailable:true});
});
