import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Readable} from 'node:stream';
import {createHmac} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from './server.mjs';
import {launchConfig} from './launch-config.mjs';

const credentials={email:'reader@example.test',password:'original-password'};
const cookie=r=>r.headers.get('set-cookie').split(';')[0];
async function workspace(t, overrides={}) {
  const root=await mkdtemp(join(tmpdir(),'hth-membership-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  const config=launchConfig({NODE_ENV:'production',PUBLIC_ORIGIN:'https://members.example.test',DATA_DIR:root,
    STRIPE_PRICE_ID:'price_month',STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:'whsec_fixture',
    RESEND_API_KEY:'test',RESET_EMAIL_FROM:'support@example.test',...overrides});
  const p={id:'price_month',active:true,type:'recurring',currency:'usd',unit_amount:2699,billing_scheme:'per_unit',
    recurring:{interval:'month',interval_count:1,usage_type:'licensed'}};
  let clock=Date.now(), app;
  const state={subscriptions:[],sessionStatus:'open',requests:[],mail:[],created:0,price:p,failList:false};
  function active(status='active',invoice='paid',price=p) {
    return {id:'sub_1',customer:'cus_demo',status,latest_invoice:{status:invoice},items:{data:[{
      quantity:1,price,current_period_end:Math.floor(clock/1000)+2592000}]}};
  }
  async function fetcher(input,options) {
    const url=new URL(input),params=Object.fromEntries(options.body instanceof URLSearchParams?options.body:[]),method=options.method || 'GET';
    state.requests.push({path:url.pathname,method,params,key:options.headers['Idempotency-Key']});
    let response;
    if(url.hostname==='api.resend.com'){state.mail.push(JSON.parse(options.body));response={id:'email1'};}
    else if(url.pathname==='/v1/prices/price_month')response=state.price;
    else if(url.pathname==='/v1/prices/price_long')response={...state.price,id:'price_long',unit_amount:799};
    else if(url.pathname==='/v1/customers')response={id:'cus_demo'};
    else if(url.pathname==='/v1/subscriptions'){
      assert.equal(url.searchParams.get('customer'),'cus_demo');assert.equal(url.searchParams.has('price'),false);
      if(state.failList)return Response.json({error:'temporary'},{status:503});
      response={data:state.subscriptions,has_more:false};
    }else if(url.pathname==='/v1/checkout/sessions'){
      state.created++;response={id:'cs_'+state.created,url:'https://checkout.stripe.com/c/pay/test'};
    }else if(url.pathname.endsWith('/expire'))response={status:'expired'};
    else if(url.pathname.startsWith('/v1/checkout/sessions/'))response={status:state.sessionStatus,url:'https://checkout.stripe.com/c/pay/test'};
    else if(url.pathname==='/v1/billing_portal/sessions')response={url:'https://billing.stripe.com/p/session/test'};
    else throw new Error('Unexpected provider request '+url.pathname);
    return Response.json(response);
  }
  function restart(){app=createServer(pathToFileURL(root+'/'),{config,accountOptions:{fetcher,now:()=>clock}});}
  restart();
  async function call(path,{body,raw,session,headers={},method}={}) {
    const data=raw ?? (body===undefined?null:JSON.stringify(body));
    const req=Object.assign(Readable.from(data===null?[]:[Buffer.from(data)]),{url:path,method:method || (data===null?'GET':'POST'),
      headers:{host:config.host,'content-type':'application/json',...(session?{cookie:session}:{}),...headers},socket:{remoteAddress:'127.0.0.1'}});
    return new Promise(resolve=>{
      let status=200;const headers=new Headers();
      app.emit('request',req,{setHeader:(k,v)=>headers.set(k,v),writeHead:(code,values={})=>{status=code;for(const [k,v] of Object.entries(values))headers.set(k,v);},
        end:data=>resolve(new Response(data,{status,headers}))});
    });
  }
  function event(type,options={}) {
    const raw=JSON.stringify({type,id:'evt_duplicate',data:{object:{customer:options.customer || 'cus_demo'}}});
    const ts=Math.floor(clock/1000)+(options.shift || 0);
    const sig=createHmac('sha256',options.secret || config.signingSecret).update(ts+'.'+raw).digest('hex');
    return call('/api/billing/webhook',{raw,headers:{'stripe-signature':'t='+ts+',v1='+sig}});
  }
  async function register(){return cookie(await call('/api/account/register',{body:credentials}));}
  return {root,config,state,p,active,call,event,register,restart,advance:ms=>{clock+=ms;}};
}

test('forward results protect the full tier and alert preferences follow the paid tier',async t=>{
  const w=await workspace(t,{STRIPE_LONG_TERM_PRICE_ID:'price_long'}),session=await w.register();
  const record=()=>w.call('/api/customer/forward-record',{session});
  const alerts=()=>w.call('/api/customer/alerts',{session});
  assert.equal((await w.call('/api/customer/forward-record')).status,401);
  assert.equal((await record()).status,403);assert.equal((await alerts()).status,403);
  await w.call('/api/billing/checkout',{session,body:{tier:'long_term'}});
  w.state.subscriptions=[w.active('active','paid',{...w.p,id:'price_long',unit_amount:799})];await w.event('invoice.paid');
  assert.equal((await record()).status,403);assert.equal((await (await alerts()).json()).full,false);
  w.state.subscriptions=[w.active()];await w.event('invoice.paid');
  assert.equal((await (await alerts()).json()).full,true);
  const res=await record();assert.equal(res.status,200);assert.deepEqual((await res.json()).sessions,[]);
  assert.equal((await w.call('/api/paper',{session})).status,403);
});
test('public origin, HTTPS sessions, protected billing routes and persistence',async t=>{
  const w=await workspace(t);
  assert.throws(()=>launchConfig({NODE_ENV:'production'}));
  assert.throws(()=>launchConfig({PUBLIC_ORIGIN:'http://public.example'}));
  assert.equal((await w.call('/billing',{headers:{host:'elsewhere.test'}})).status,403);
  assert.equal((await w.call('/api/billing/checkout',{body:{},headers:{origin:'https://elsewhere.test'}})).status,403);
  for(const path of ['/billing','/billing.js','/reset-password','/reset-password.js'])assert.equal((await w.call(path)).status,200);
  assert.equal((await w.call('/api/billing/checkout',{body:{}})).status,401);
  const registration=await w.call('/api/account/register',{body:credentials});
  assert.match(registration.headers.get('set-cookie'),/HttpOnly.*SameSite=Lax.*Secure/);
  const session=cookie(registration);
  w.restart();
  assert.equal((await (await w.call('/api/account',{session})).json()).user.email,credentials.email);
  assert.equal((await w.call('/api/customer/reports',{session})).status,403);
  assert.equal((await w.call('/api/billing/portal',{session,body:{}})).status,409);
  assert.equal((await w.call('/api/account/logout',{session,body:{}})).status,200);
  assert.equal((await w.call('/api/billing',{session})).status,401);
});

test('public demo serves its offline bundle and isolates it from billing', async t => {
  const w = await workspace(t);
  for (const path of ['/demo', '/demo/', '/demo/index.html']) {
    const response = await w.call(path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-security-policy'), /connect-src 'none'/);
    assert.match(await response.text(), /Hand to Hand Trading \| Interactive demo/);
  }
  assert.equal((await w.call('/demo', {method:'HEAD'})).status, 200);
  assert.equal((await w.call('/demo', {method:'POST'})).status, 405);
  assert.match((await w.call('/billing')).headers.get('content-security-policy'), /script-src 'self';/);
});

test('checkout validates USD 26.99 monthly, binds customer, and reuses open sessions across restart',async t=>{
  const w=await workspace(t), session=await w.register();
  const buy=()=>w.call('/api/billing/checkout',{session,body:{price:'wrong',customer:'cus_other',amount:1}});
  w.p.unit_amount=2698;assert.equal((await buy()).status,503);w.p.unit_amount=2699;
  w.p.recurring.interval_count=12;assert.equal((await buy()).status,503);w.p.recurring.interval_count=1;
  const both=await Promise.all([buy(),buy()]);assert.deepEqual(both.map(r=>r.status),[200,200]);
  assert.equal(w.state.created,1);
  const created=w.state.requests.find(r=>r.path==='/v1/checkout/sessions');
  assert.ok(created.key);assert.equal(created.params.customer,'cus_demo');assert.equal(created.params['line_items[0][price]'],'price_month');
  assert.equal(created.params.success_url,w.config.origin+'/billing?checkout=complete');
  assert.equal((await w.call('/api/customer/reports',{session})).status,403);
  w.restart();assert.equal((await buy()).status,200);assert.equal(w.state.created,1);
  w.state.sessionStatus='expired';assert.equal((await buy()).status,200);assert.equal(w.state.created,2);
  assert.equal((await w.call('/api/billing/portal',{session,body:{customer:'cus_other'}})).status,200);
  assert.equal(w.state.requests.at(-1).params.customer,'cus_demo');
});

test('webhooks converge on the current paid plan across failures, replay, renewal and cancellation',async t=>{
  const w=await workspace(t),session=await w.register();
  const feed=async()=> (await w.call('/api/customer/reports',{session})).status;
  const billing=async()=> (await w.call('/api/billing',{session})).json();
  await w.call('/api/billing/checkout',{session,body:{}});
  w.state.subscriptions=[w.active()];
  assert.equal((await w.event('invoice.paid',{secret:'wrong'})).status,400);
  assert.equal((await w.event('invoice.paid',{shift:-310})).status,400);
  assert.equal((await w.event('invoice.paid',{customer:'cus_unrelated'})).status,200);assert.equal(await feed(),403);
  w.state.failList=true;assert.equal((await w.event('invoice.paid')).status,502);w.state.failList=false;
  assert.equal((await w.event('invoice.paid')).status,200);assert.equal(await feed(),200);
  w.restart();await w.event('invoice.paid');assert.equal(await feed(),200);
  assert.equal((await w.call('/api/billing/checkout',{session,body:{}})).status,409);
  w.state.subscriptions=[w.active('past_due','open')];await w.event('invoice.payment_failed');assert.equal(await feed(),403);
  w.state.subscriptions=[w.active()];await w.event('invoice.paid');assert.equal(await feed(),200);
  await w.event('invoice.payment_failed');assert.equal(await feed(),200);
  w.state.subscriptions[0].cancel_at_period_end=true;
  await w.event('customer.subscription.updated');assert.ok((await billing()).cancelAtEnd);assert.equal(await feed(),200);
  w.state.subscriptions=[w.active('canceled')];await w.event('customer.subscription.deleted');assert.equal(await feed(),403);
  w.state.subscriptions=[w.active('active','paid',{...w.p,id:'price_other'})];await w.event('invoice.paid');assert.equal(await feed(),403);
  w.state.subscriptions=[w.active('active','open')];await w.event('customer.subscription.updated');assert.equal(await feed(),403);
});
test('paid access expires locally when a renewal webhook is missing',async t=>{
  const w=await workspace(t),session=await w.register();
  await w.call('/api/billing/checkout',{session,body:{}});
  const sub=w.active();sub.items.data[0].current_period_end=Math.floor(Date.now()/1000)+50;w.state.subscriptions=[sub];
  await w.event('invoice.paid');assert.equal((await w.call('/api/customer/reports',{session})).status,200);
  w.advance(61000);assert.equal((await w.call('/api/customer/reports',{session})).status,403);
});

test('recovery email is private, single use, expiring and revokes persistent sessions',async t=>{
  const w=await workspace(t),session=await w.register();
  const forgot=email=>w.call('/api/account/forgot-password',{body:{email}});
  const finish=(token,password)=>w.call('/api/account/reset-password',{body:{token,password}});
  const getToken=async n=>{for(let i=0;i<100&&!w.state.mail[n];i++)await delay(10);return w.state.mail[n].text.match(/reset-password#([^\s]+)/)[1];};
  const unknown=await forgot('unknown@example.test'), real=await forgot(credentials.email);
  assert.equal(unknown.status,202);assert.equal(real.status,202);assert.deepEqual(await real.json(),await unknown.json());
  const first=await getToken(0);assert.equal(w.state.mail[0].to[0],credentials.email);
  const files=await readdir(join(w.root,'accounts'));const account=await readFile(join(w.root,'accounts',files.find(f=>/\.json$/.test(f))),'utf8');
  assert.ok(!account.includes(first.split('.')[1]));
  w.advance(31*60000);assert.equal((await finish(first,'another-password')).status,400);
  await forgot(credentials.email);const second=await getToken(1);
  const raced=await Promise.all([finish(second,'brand-new-password'),finish(second,'brand-new-password')]);
  assert.deepEqual(raced.map(r=>r.status).sort(),[200,400]);
  w.restart();assert.equal((await w.call('/api/billing',{session})).status,401);
  assert.equal((await w.call('/api/account/login',{body:credentials})).status,400);
  assert.equal((await w.call('/api/account/login',{body:{...credentials,password:'brand-new-password'}})).status,200);
});

test('unconfigured billing and mail report unavailable without granting membership',async t=>{
  const w=await workspace(t,{STRIPE_SECRET_KEY:'',RESEND_API_KEY:''}),session=await w.register();
  assert.equal((await (await w.call('/api/billing',{session})).json()).connected,false);
  assert.equal((await w.call('/api/billing/checkout',{body:{},session})).status,503);
  assert.equal((await w.call('/api/account/forgot-password',{body:{email:credentials.email}})).status,503);
});

test('cheaper checkout is bound to long-term access and switching uncompleted checkouts expires the old session',async t=>{
  const w=await workspace(t,{STRIPE_LONG_TERM_PRICE_ID:'price_long'}),session=await w.register();
  const buy=tier=>w.call('/api/billing/checkout',{session,body:{tier}});
  assert.equal((await buy('unknown')).status,400);
  await buy('full');assert.equal((await buy('long_term')).status,200);
  assert.ok(w.state.requests.some(r=>r.path==='/v1/checkout/sessions/cs_1/expire'));
  assert.equal(w.state.requests.at(-1).params['line_items[0][price]'],'price_long');
  const longPrice={...w.p,id:'price_long',unit_amount:799};
  w.state.subscriptions=[w.active('active','paid',longPrice)];await w.event('invoice.paid');
  const current=async()=> (await (await w.call('/api/account',{session})).json()).user;
  assert.equal((await current()).tier,'long_term');
  assert.equal((await w.call('/api/outlook/basket?months=12',{session})).status,200);
  for (const path of ['/api/customer/reports','/api/customer/journal'])assert.equal((await w.call(path,{session})).status,403);
  assert.equal((await buy('full')).status,409);
  w.state.subscriptions=[w.active(),w.active('active','paid',longPrice)];await w.event('invoice.paid');
  assert.equal((await current()).tier,'full');
  assert.equal((await w.call('/api/customer/reports',{session})).status,200);
  w.state.subscriptions=[w.active('past_due','open',longPrice)];await w.event('invoice.payment_failed');
  assert.equal((await w.call('/api/outlook/basket?months=12',{session})).status,403);
});
