import test from 'node:test';
import assert from 'node:assert/strict';
import {candles} from './public/market-chart.js';
import {simulate} from './public/paper-engine.js';
import {sampleTape} from './public/paper-sample.js';

const tape=sampleTape(), run=simulate(tape);
const session=Array.from({length:390},(_,i)=>i);
test('each interval groups completed minutes from the Eastern open',()=>{
  for (const minutes of [1,5,15,60]) {
    const rows=candles(tape,run,session,389,minutes);
    assert.equal(rows.length,Math.ceil(390/minutes));
    for (const [i,row] of rows.entries()) {
      const slice=tape.frames.slice(i*minutes,Math.min(390,(i+1)*minutes)).map(f=>f.bar);
      assert.equal(row.open,slice[0].open);
      assert.equal(row.close,slice.at(-1).close);
      assert.equal(row.low,Math.min(...slice.map(b=>b.low)));
      assert.equal(row.high,Math.max(...slice.map(b=>b.high)));
      assert.equal(row.volume,slice.reduce((n,b)=>n+b.volume,0));
      assert.equal(row.point.vwap,run.points[row.index].vwap);
      assert.equal(row.point.gex,run.points[row.index].gex);
    }
    assert.equal(rows.flatMap(r=>r.markers).filter(m=>m==='Paper entry').length,
      run.trades.filter(t=>t.entrySeenAt.startsWith('2026-11-16')).length);
  }
});
test('an unfinished hourly candle cannot reveal later quotes, markers or prices',()=>{
  const row=candles(tape,run,session,14,60)[0];
  assert.equal(row.count,15);
  assert.deepEqual(row.markers,[]);
  assert.equal(row.close,tape.frames[14].bar.close);
  const short={...tape,frames:tape.frames.slice(0,15)};
  assert.deepEqual(candles(short,simulate(short),session,14,60)[0],row);
  assert.deepEqual(candles(tape,run,session,15,60)[0].markers,['Paper entry']);
});
test('panning through a partial session keeps bucket boundaries and skips missing candles',()=>{
  const indices=[43,44,47,49,56];
  const rows=candles(tape,run,indices,4,5);
  assert.deepEqual(rows.map(r=>r.count),[2,2,1]);
  assert.deepEqual(rows.map(r=>r.bucket),[8,9,11]);
  assert.deepEqual(candles(tape,run,[],0,5),[]);
});
