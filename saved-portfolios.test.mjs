import test from 'node:test';
import assert from 'node:assert/strict';
import {measureSaved} from './saved-portfolios.mjs';
import {limitPurchases} from './public/stock-allocation.js';

test('a whole-share cap preserves existing holdings and keeps unused funds in cash', () => {
  const rows = ['MSFT','JPM','CAT'].map(symbol=>({stock:{symbol},amount:30000,priceCents:10000,shares:3}));
  const result = limitPurchases({rows,cash:10000},new Map([['MSFT',150000]]),100000,25,'whole');
  assert.deepEqual(result.rows.map(r=>r.shares),[0,3,3]);
  assert.equal(result.cash,40000);
  assert.equal(rows[0].amount,30000);
});

test('saved portfolio uses complete adjusted prices, retains cash and tracks the same capital in SPY', async () => {
  const record = {savedAt:'2026-12-04T19:00:00Z',cash:10000,total:100000,positions:[{symbol:'MSFT',amount:90000}]};
  const feed = {
    firstSession:async start=>{assert.equal(start,'2026-12-05');return '2026-12-07';},
    lastSession:async()=> '2026-12-09',
    dailyCloses:async (symbols,date,adjustment,asof)=>{
      assert.deepEqual(symbols,['SPY','MSFT']); assert.equal(asof,'2026-12-07');
      if (adjustment==='raw') return {SPY:400,MSFT:100};
      return date==='2026-12-07' ? {SPY:200,MSFT:50} : {SPY:210,MSFT:55};
    }
  };
  const now=Date.parse('2026-12-10T18:00:00Z');
  await measureSaved(record,feed,now);
  assert.deepEqual(record.mark,{date:'2026-12-09',value:109000,benchmark:105000});
  feed.dailyCloses=async()=>({});
  await measureSaved(record,feed,now+86400000);
  assert.equal(record.mark.date,'2026-12-09');
  assert.equal(record.entry.prices.MSFT,100);
});
