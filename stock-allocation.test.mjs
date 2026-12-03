import test from 'node:test';
import assert from 'node:assert/strict';
import {allocateBasket,budgetCents} from './public/stock-allocation.js';

const clock=Date.parse('2026-12-01T19:00Z'),at=new Date(clock).toISOString();
const stocks=['A','B','C'].map(symbol=>({symbol,direction:'Higher'}));
const basket={stocks:[...stocks,{symbol:'D',direction:'Lower'}],asOf:at,through:'2027-12-01'};
test('budget amounts reconcile exactly across stocks without storing cash or rounding over budget',()=>{
  const result=allocateBasket(basket,budgetCents('1000.01'),'dollars',{},clock);
  assert.deepEqual(result.rows.map(r=>r.amount),[33334,33334,33333]);assert.equal(result.cash,0);
  for(const value of ['0','-1','1.001','1e4','NaN',''])assert.throws(()=>budgetCents(value));
});
test('whole-share combinations change with account size and missing or stale prices leave cash',()=>{
  const quotes={A:{cents:30000,at},B:{cents:10000,at},C:{cents:1000,at:'2026-11-01'}};
  const small=allocateBasket(basket,60000,'whole',quotes,clock),large=allocateBasket(basket,120000,'whole',quotes,clock);
  assert.deepEqual(small.rows.map(r=>r.shares),[0,2,null]);assert.equal(small.cash,40000);
  assert.deepEqual(large.rows.map(r=>r.shares),[1,4,null]);assert.equal(large.cash,50000);
});
test('stale research or a single positive company leaves the entire allocation in cash',()=>{
  for (const b of [{...basket,asOf:'2026-10-01'},{...basket,stocks:stocks.slice(0,1)}]){
    const result=allocateBasket(b,12345,'dollars',{},clock);assert.deepEqual(result.rows,[]);assert.equal(result.cash,12345);
  }
});
