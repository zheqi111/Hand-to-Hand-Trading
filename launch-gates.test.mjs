import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHmac} from 'node:crypto';
import {Readable} from 'node:stream';
import {membershipBilling} from './billing.mjs';
import {createServer} from './server.mjs';
import {launchConfig} from './launch-config.mjs';

const config={production:true,price:'price_full',longTermPrice:'price_long',
  signingSecret:'whsec_fixture',stripeKey:['rk','live','fixture'].join('_'),portal:'bpc_fixture',origin:'https://example.invalid'};
async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'launch-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
function stripeFixture(portal=true,live=true,endpoint=true) {
  return async url=>{
    if (url.includes('webhook_endpoints')) return {ok:true,json:async()=>({data:endpoint?[{
      url:config.origin+'/api/billing/webhook',livemode:live,status:'enabled',enabled_events:['*']}]:[]})};
    const price=url.includes('/prices/');
    const value=price?{active:true,livemode:live,currency:'usd',type:'recurring',
        id:url.split('/').at(-1),unit_amount:url.endsWith('full')?2699:799,
        recurring:{interval:'month',interval_count:1,usage_type:'licensed'},billing_scheme:'per_unit'}:
      {active:true,livemode:live,features:{subscription_cancel:{enabled:portal,mode:'at_period_end'},subscription_update:{enabled:false}}};
    return {ok:true,json:async()=>value};
  };
}
test('production requires live Stripe details, cancellation and available research',async t=>{
  const dir=await setup(t);
  const catalogReady=async()=>({full:true,long_term:false});
  const billing=membershipBilling(dir,config,{fetcher:stripeFixture(),catalogReady});
  assert.deepEqual(await billing.offers(),{full:true,long_term:false});
  for (const fetcher of [stripeFixture(false),stripeFixture(true,false),stripeFixture(true,true,false)]) {
    const blocked=membershipBilling(dir,config,{fetcher,catalogReady});
    assert.deepEqual(await blocked.offers(),{full:false,long_term:false});
  }
  const testMode=membershipBilling(dir,{...config,stripeKey:'rk_test_fixture'},{fetcher:stripeFixture(),catalogReady});
  assert.equal(testMode.connected,false);
  assert.equal((await testMode.entitlements({role:'customer',email:'test@example.com',subscription:'active'})).subscription,'inactive');
  const req=Readable.from(['{"tier":"long_term"}']);
  req.method='POST';req.headers={'content-type':'application/json'};
  await assert.rejects(billing.route(req,{pathname:'/api/billing/checkout'},{role:'customer',email:'test@example.com'},()=>{}),{status:503});
});
test('production homepage has no simulated tape and public signals expose no quotes',async t=>{
  const dir=await setup(t);
  const server=createServer(pathToFileURL(dir+'/'),{config:launchConfig({}),signalOptions:{env:{}}});
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  try {
    const get=async path=>{
      const r=await fetch('http://127.0.0.1:'+server.address().port+path);
      assert.equal(r.status,200,path);return r;
    };
    const home=await (await get('/')).text();
    assert.match(home,/id="signal-desk"/);assert.doesNotMatch(home,/id="tape-chart"/);
    assert.match(await (await get('/practice')).text(),/id="tape-chart"/);
    const status=await (await get('/api/market/signals')).json();
    assert.equal(status.status,'offline');assert.equal(status.rows,undefined);
    const state=await (await get('/api/account')).json();
    assert.equal(state.plans.full,false);
    for(const path of ['/market.js','/market.css','/billing'])await (await get(path)).text();
  }finally {await new Promise(resolve=>server.close(resolve));}
});

test('a signed payment event activates paid access and cancellation revokes it',async t=>{
  const dir=await setup(t), now=Date.now(),customer='cus_fixture',user={email:'member@example.com',role:'customer'};
  let paid=false;
  const fetcher=async(url,options)=>{
    const ok=value=>({ok:true,json:async()=>value});
    if (url.endsWith('/customers'))return ok({id:customer});
    if (url.endsWith('/checkout/sessions')){
      assert.equal(options.body.get('line_items[0][price]'),config.price);
      return ok({id:'cs_fixture',url:'https://checkout.stripe.com/test'});
    }
    if (url.includes('subscriptions?')){
      const price=await (await stripeFixture()('/prices/price_full')).json();
      return ok({data:!paid?[]:[{customer,status:'active',latest_invoice:{status:'paid'},
        items:{data:[{price,quantity:1,current_period_end:Math.floor(now/1000)+1000}]}}]});
    }
    return stripeFixture()(url);
  };
  const billing=membershipBilling(dir,config,{now:()=>now,fetcher,catalogReady:async()=>({full:true,long_term:false})});
  const submit=async (action,body,headers={})=>{
    const req=Readable.from([body]);
    req.method='POST';req.headers={'content-type':'application/json',...headers};
    await billing.route(req,{pathname:'/api/billing/'+action},action==='webhook'?null:user,()=>{});
  };
  await submit('checkout','{"tier":"full"}');
  assert.equal((await billing.entitlements(user)).subscription,'inactive');
  for(const type of ['invoice.paid','customer.subscription.deleted']){
    paid=type==='invoice.paid';
    const ts=Math.floor(now/1000),body=JSON.stringify({livemode:true,type,data:{object:{customer}}});
    const h=createHmac('sha256',config.signingSecret).update(ts+'.'+body).digest('hex');
    await assert.rejects(submit('webhook',body,{'stripe-signature':'t='+ts+',v1=wrong'}),{status:400});
    await submit('webhook',body,{'stripe-signature':'t='+ts+',v1='+h});
    const result=await billing.entitlements(user);
    assert.equal(result.subscription,paid?'active':'inactive');
    assert.equal(result.tier,paid?'full':null);
  }
});
