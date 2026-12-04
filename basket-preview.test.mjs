import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {outlookRoutes} from './news-outlook.mjs';
import {stockSelection,candidates} from './stock-portfolio.mjs';

const asOf='2026-04-15T14:00:00Z';
const now=()=>Date.parse(asOf);
const symbols=Object.keys(candidates);
function basket(months,count){
  return {id:'private-id',months,asOf,through:'2026-07-15',
    stocks:symbols.slice(0,count).map(symbol=>({symbol,name:candidates[symbol],direction:'Higher',
      asOf,issuerEvidence:{symbol,fact:'Reviewed company evidence',published:'2026-04-01',refs:[1]},
      sources:[{id:1,title:'Issuer filing'}],thesis:'Private thesis'}))};
}

test('free basket is one stable slice of fresh published eligible positions, without member fields',async t=>{
  const root=await mkdtemp(join(tmpdir(),'public-preview-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'news-outlooks');await mkdir(dir);
  const route=outlookRoutes(root,{now,stockPrices:async()=>({})});
  const call=(path='/api/outlook/preview',method='GET',user=null)=>route({method},new URL(path,'http://localhost'),(status,data)=>({status,data}),user);
  const save=(months,published)=>writeFile(join(dir,'stock.basket-'+months+'.json'),
    JSON.stringify({published,draft:basket(months,20),archive:[]}));
  await save(12,null);
  assert.deepEqual((await call()).data,{preview:null});
  const b=basket(12,21);
  b.stocks[0].direction='Lower';
  await save(12,b);
  const expected={asOf,months:12,total:20,holdings:b.stocks.slice(1,7).map(({symbol,name})=>({symbol,name}))};
  for (const query of ['', '?months=3&offset=6&limit=20','?page=2&symbol=XOM']) {
    assert.deepEqual((await call('/api/outlook/preview'+query)).data,{preview:expected});
  }
  assert.equal((await call('/api/outlook/preview','POST')).status,405);
  assert.equal((await call('/api/outlook/basket?months=12')).status,401);
  assert.equal((await call('/api/outlook/basket?months=12','GET',{role:'customer'})).status,403);
  assert.equal((await call('/api/outlook/basket?months=12','GET',{role:'customer',subscription:'active'})).data.published.stocks.length,21);
  await save(6,{...basket(6,6),asOf:'2026-04-14T14:00:00Z'});
  assert.deepEqual((await call()).data.preview,expected);
  await save(12,null);
  assert.equal((await call()).data.preview.holdings.length,2);
  for (const invalid of [{asOf:'2026-03-01'},{asOf:'2026-04-16'},{through:'2026-04-14'},{through:null}]) {
    await save(6,{...basket(6,6),...invalid});assert.equal((await call()).data.preview,null);
  }
  await save(6,basket(6,2));assert.equal((await call()).data.preview,null);
  await save(6,basket(6,3));assert.equal((await call()).data.preview.holdings.length,1);
});

test('the agent accepts 20 unique supported companies and rejects oversize and duplicate requests',()=>{
  assert.deepEqual(stockSelection(symbols.slice(0,20)),symbols.slice(0,20));
  assert.throws(()=>stockSelection(symbols.slice(0,21)));
  assert.throws(()=>stockSelection([...symbols.slice(0,19),symbols[0]]));
});
