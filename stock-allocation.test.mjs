import test from 'node:test';
import assert from 'node:assert/strict';
import {allocateBasket,budgetCents} from './public/stock-allocation.js';

const clock=Date.parse('2026-12-01T19:00Z'),at=new Date(clock).toISOString();
const stocks=['A','B','C'].map(symbol=>({symbol,direction:'Higher',asOf:at,issuerEvidence:{symbol,fact:'Company filing',published:'2026-12-01',refs:[1]},sources:[{id:1}]}));
const basket={stocks:[...stocks,{symbol:'D',direction:'Lower'}],asOf:at,through:'2027-12-01'};
test('budget amounts reconcile exactly across stocks without storing cash or rounding over budget',()=>{
  const result=allocateBasket(basket,budgetCents('1000.01'),'dollars',{},clock);
  assert.deepEqual(result.rows.map(r=>r.amount),[33334,33334,33333]);assert.equal(result.cash,0);
  for(const value of ['0','-1','1.001','1e4','NaN',''])assert.throws(()=>budgetCents(value));
});
test('whole-share combinations change with account size and missing or stale prices leave cash',()=>{
  const quotes={A:{cents:30000,at},B:{cents:10000,at},C:{cents:1000,at:'2026-11-01'}};
  const small=allocateBasket(basket,60000,'whole',quotes,clock),large=allocateBasket(basket,120000,'whole',quotes,clock);
  assert.deepEqual(small.rows.map(r=>r.shares),[1,1,null]);assert.equal(small.cash,20000);
  assert.deepEqual(large.rows.map(r=>r.shares),[1,4,null]);assert.equal(large.cash,50000);
});
test('stale research or a single positive company leaves the entire allocation in cash',()=>{
  for (const b of [{...basket,asOf:'2026-10-01'},{...basket,stocks:stocks.slice(0,1)}]){
    const result=allocateBasket(b,12345,'dollars',{},clock);assert.deepEqual(result.rows,[]);assert.equal(result.cash,12345);
  }
});

test('small budgets and legacy or unsupported buy theses never allocate to just one name',()=>{
  const partial={...basket,stocks:[stocks[0],{symbol:'OLD',direction:'Higher'},{...stocks[2],issuerEvidence:null}]};
  assert.equal(allocateBasket(partial,50000,'dollars',{},clock).cash,50000);
  const quotes={A:{at,cents:50000},B:{at,cents:10000},C:{at,cents:60000}};
  const single=allocateBasket(basket,30000,'whole',quotes,clock);
  assert.equal(single.cash,30000);assert.ok(single.rows.every(r=>r.amount===0));
  const penny=allocateBasket(basket,1,'dollars',{},clock);assert.equal(penny.cash,1);
});
