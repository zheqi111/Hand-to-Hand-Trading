import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHmac} from 'node:crypto';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {createServer} from '../server.mjs';
import {launchConfig} from '../launch-config.mjs';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const root=await mkdtemp(join(tmpdir(),'hth-browser-'));
const config=launchConfig({STRIPE_PRICE_ID:'price_test',STRIPE_LONG_TERM_PRICE_ID:'price_long',STRIPE_SECRET_KEY:'test',STRIPE_WEBHOOK_SECRET:'test',
  RESEND_API_KEY:'test',RESET_EMAIL_FROM:'test@example.test'});
const price={id:'price_test',active:true,currency:'usd',unit_amount:2699,type:'recurring',billing_scheme:'per_unit',
  recurring:{interval:'month',interval_count:1,usage_type:'licensed'}};
const longPrice={...price,id:'price_long',unit_amount:799};
let resetLink,paid=false;
async function provider(input,options){
  const {hostname,pathname}=new URL(input);
  if(hostname==='api.resend.com'){
    resetLink=JSON.parse(options.body).text.match(/https?:\/\/\S+\/reset-password#\S+/)[0];
    return Response.json({id:'mail_test'});
  }
  switch(pathname){
    case '/v1/prices/price_test':return Response.json(price);
    case '/v1/prices/price_long':return Response.json(longPrice);
    case '/v1/customers':return Response.json({id:'cus_browser'});
    case '/v1/subscriptions':return Response.json({data:paid?[{customer:'cus_browser',status:'active',latest_invoice:{status:'paid'},items:{data:[{price:longPrice,quantity:1,current_period_end:Math.floor(Date.now()/1000)+2592000}]}}]:[],has_more:false});
    case '/v1/checkout/sessions':return Response.json({id:'cs_demo',url:'https://checkout.stripe.com/c/pay/test'});
    case '/v1/billing_portal/sessions':return Response.json({url:'https://billing.stripe.com/p/session/test'});
    default:throw new Error('Unexpected provider request: '+pathname);
  }
}
const server=createServer(pathToFileURL(root+'/'),{config,outlookOptions:{stockPrices:async()=>({})},accountOptions:{fetcher:provider}});
let browser;
try{
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;config.origin=base;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN || undefined});
  const context=await browser.newContext(),page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await context.route('https://**/*',route=>route.fulfill({body:'Test provider page',contentType:'text/html'}));
  for (const [link, heading] of [
    ['Try the allocation demo', 'Long-term stock portfolio'],
    ['Try the options replay', 'Day Trade Agent Lab']
  ]) {
    await page.goto(base);
    await page.getByRole('link', {name:link, exact:true}).click();
    await page.frameLocator('#app').getByRole('heading', {name:heading, exact:true}).waitFor();
  }
  await page.goto(base);
  await page.getByRole('link',{name:'Preview the free basket'}).click();
  await page.getByText('6 of 20 stocks visible').waitFor();
  assert.match(await page.locator('#preview-status').innerText(),/Illustrative example/);
  await page.getByLabel('Try a portfolio budget in USD').fill('2500');
  assert.equal(await page.locator('#preview-rows td').first().textContent(),'$125.00');
  await page.getByLabel('Try a portfolio budget in USD').fill('0');
  await page.locator('#preview-budget[aria-invalid=true]').waitFor();
  assert.equal(await page.locator('#preview-rows td').first().textContent(),'—');
  await page.getByRole('link',{name:'See the $7.99 monthly plan'}).click();
  await page.locator('[data-tier="long_term"].is-selected').waitFor();
  await page.getByRole('link',{name:'Hand to Hand home'}).click();
  await page.getByRole('link',{name:'Explore Day Trade'}).click();
  await page.getByRole('link',{name:'View $26.99 plan'}).click();
  await page.locator('[data-tier="full"].is-selected').waitFor();
  await page.getByRole('link',{name:'Hand to Hand home'}).click();
  await page.getByRole('link',{name:'Explore Long Term'}).click();
  await page.getByRole('heading',{name:'See how $1,000 could be allocated'}).waitFor();
  assert.equal(await page.locator('#months').isVisible(), false);
  await page.getByRole('link',{name:'Get Long Term for $7.99/month'}).click();
  await page.locator('[data-tier="long_term"].is-selected').waitFor();
  const differences = page.getByLabel('Show differences only');
  const commonFeature = page.getByRole('rowheader', {name:'Basket performance against SPY'});
  await differences.check();
  await commonFeature.waitFor({state:'hidden'});
  await page.getByRole('rowheader', {name:'Intraday options plans'}).waitFor();
  await differences.uncheck();
  await commonFeature.waitFor();
  await page.getByRole('link',{name:'Choose Long Term'}).click();
  await page.getByLabel('Email',{exact:true}).fill('browser@example.test');
  await page.getByLabel('Password',{exact:true}).fill('test-original-password');
  await page.getByRole('button',{name:'Create customer account'}).click();
  await page.locator('[data-tier="long_term"].is-selected').waitFor();
  await page.getByRole('button',{name:'Subscribe to long-term research'}).click();
  await page.waitForURL('https://checkout.stripe.com/**');
  paid=true;
  const raw=JSON.stringify({type:'invoice.paid',data:{object:{customer:'cus_browser'}}});
  const ts=Math.floor(Date.now()/1000),sig=createHmac('sha256','test').update(ts+'.'+raw).digest('hex');
  assert.equal((await page.request.post(base+'/api/billing/webhook',{headers:{'stripe-signature':'t='+ts+',v1='+sig},data:raw})).status(),200);
  const folder=join(root,'news-outlooks'), asOf=new Date().toISOString();
  await mkdir(folder,{recursive:true});
  const stocks=['MSFT','JPM'].map(symbol=>({symbol,name:symbol,direction:'Higher',thesis:'Sample thesis',risk:'Sample downside',asOf,issuerEvidence:{symbol,published:asOf.slice(0,10),fact:'Sample company filing',refs:[1]},sources:[{id:1,title:'Test issuer filing',url:'https://issuer.example/filing'}]}));
  await writeFile(join(folder,'stock.basket-12.json'),JSON.stringify({draft:null,published:{id:'browser-fixture',asOf,through:new Date(Date.now()+259200000).toISOString().slice(0,10),months:12,stocks},
    archive:[{basket:{id:'previous-fixture',months:12},symbols:['MSFT','JPM'],trackedAt:'2024-01-05T12:00:00Z',publishedAt:'2024-01-05T12:00:00Z',
      entry:{date:'2024-01-08',prices:{MSFT:10000,JPM:10000,SPY:40000}},
      marks:{12:{date:'2025-01-08',factors:{MSFT:1.2,JPM:1.1,SPY:1.12}}},status:'Tracking'}]}));
  await page.goto(base+'/research/stock-portfolio');
  await page.getByLabel('Available cash in USD').fill('1000.01');
  await page.getByRole('button',{name:'Calculate allocation'}).click();
  assert.match(await page.locator('#allocation').innerText(),/\$500\.01/);
  await page.getByText('Add existing holdings', {exact:true}).click();
  await page.getByLabel('Ticker', {exact:true}).fill('MSFT');
  await page.getByLabel('Current value in USD').fill('1500');
  const microsoft = page.locator('.position-table tbody tr').filter({hasText:'MSFT'});
  assert.match(await microsoft.innerText(), /\$2,000.01/);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth), "Portfolio must fit the mobile viewport");
  await page.getByText('Paste a list of holdings').click();
  await page.locator('#existing-holdings').fill('CAT 100');
  assert.match(await page.locator('.position-table').innerText(), /CAT/);
  await page.locator('#existing-holdings').fill('CAT invalid');
  assert.match(await page.locator('#allocation-status').innerText(), /Pasted line 1/);
  assert.equal(await page.locator('.position-table').count(), 0);
  await page.locator('#existing-holdings').fill('');
  await page.getByRole('button',{name:'Remove',exact:true}).click();
  assert.match(await microsoft.innerText(), /\$500.01/);
  await microsoft.getByText('Why MSFT?').click();
  await microsoft.getByRole('link',{name:'Test issuer filing'}).waitFor();
  await page.getByLabel('Purchase sizing').selectOption('cap');
  assert.match(await page.locator('#allocation-status').innerText(), /Cash remaining \$500.01/);
  await page.getByRole('button',{name:'Save this basket'}).click();
  await page.getByText('Basket saved.',{exact:true}).waitFor();
  await page.reload();
  const saved = page.locator('#saved-baskets details');
  await saved.locator('summary').click();
  assert.match(await saved.innerText(), /Starting portfolio \$1,000.01/);
  assert.match(await saved.innerText(), /Uninvested cash \$500.01/);
  await page.getByLabel('Available cash in USD').fill('1000.01');
  await page.getByLabel('Allocation method').selectOption('whole');
  assert.match(await page.locator('#allocation-status').innerText(),/Cash remaining \$1,000\.01/);
  assert.match(await page.locator('#track-summary').innerText(),/1 of 1 completed baskets beat SPY/);
  assert.match(await page.locator('#track-table').innerText(),/3\.00 pp/);
  const extraStocks=['CAT','PG','XOM'].map(symbol=>({...stocks[0],symbol,name:symbol,issuerEvidence:{...stocks[0].issuerEvidence,symbol}}));
  await writeFile(join(folder,'stock.basket-6.json'),JSON.stringify({published:{id:'preview-browser',asOf,
    through:new Date(Date.now()+259200000).toISOString().slice(0,10),months:6,stocks:[...stocks,...extraStocks]}}));
  const visitor=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  await visitor.goto(base+'/#basket-preview');
  await visitor.getByText('1 of 5 stocks visible').waitFor();
  assert.match(await visitor.locator('#preview-status').innerText(),/Published/);
  assert.equal(await visitor.locator('#preview-rows tr').count(),1);
  assert.equal(await visitor.locator('#preview-rows td').textContent(),'$200.00');
  assert.ok(await visitor.evaluate(()=>document.body.scrollWidth<=innerWidth));
  await visitor.close();
  await page.goto(base+'/billing');
  await page.getByRole('button',{name:'Manage billing'}).click();
  await page.waitForURL('https://billing.stripe.com/**');
  await page.goto(base+'/reset-password');
  await page.getByLabel('Account email').fill('browser@example.test');
  await page.getByRole('button',{name:'Email me a reset link'}).click();
  await page.getByText('If an account uses this email',{exact:false}).waitFor();
  for(let i=0;i<40&&!resetLink;i++)await new Promise(r=>setTimeout(r,50));
  assert.ok(resetLink);await page.goto(resetLink);
  await page.getByLabel('New password',{exact:true}).fill('test-replacement-password');
  await page.getByLabel('Confirm new password').fill('test-replacement-password');
  await page.getByRole('button',{name:'Save new password'}).click();
  await page.getByText('Your password is updated.',{exact:false}).waitFor();
  await page.goto(base+'/billing');
  await page.getByLabel('Email',{exact:true}).fill('browser@example.test');
  await page.getByLabel('Password',{exact:true}).fill('test-replacement-password');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Manage billing'}).waitFor();
  await page.goto(base+'/agent-lab');await page.getByRole('button',{name:'Run replay'}).click();
  await page.getByText(/Replay complete ·/).waitFor();
  assert.ok(Number(await page.locator('#count').textContent())>0);
  await page.getByRole('button',{name:'Spread trial'}).click();
  assert.match(await page.locator('#rows').innerText(),/15% current/);
  assert.match(await page.locator('#rows').innerText(),/20% trial/);
  await page.locator('#target').fill('100');
  await page.getByRole('button',{name:'Run replay'}).click();
  await page.getByText('Replay complete · 0 closed trades.').waitFor();
  assert.equal(await page.locator('#count').textContent(),'0');
  // Check the entry point an administrator sees with Basic equity data only.
  const iexId='SPY-iex-2026-11-16';
  const {sampleTape}=await import('../public/paper-sample.js');
  const sample=sampleTape(),frames=sample.frames.slice(0,50).map(f=>({...f,pool:null,quotes:[]}));
  const monitor={...sample,frames,dataMode:'iex',source:'Alpaca IEX | Stock observations',rules:{stop:15,target:25,balance:10000,dailyLoss:300,fee:.65}};
  let running=false;
  await page.route('**/api/paper**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/paper/control') running=route.request().postDataJSON().enabled;
    const info={config:{enabled:running,symbol:'SPY',rules:monitor.rules},feeds:{alpaca:true,whales:false},
      currentSession:iexId,sessions:running?[iexId]:[],status:running?'Collecting IEX stock candles.':'Stopped'};
    await route.fulfill({json:path==='/api/paper/session'?monitor:info});
  });
  await page.getByRole('button',{name:'Forward paper',exact:true}).click();
  await page.getByRole('button',{name:'Start stock monitor'}).click();
  await page.getByText('Alpaca IEX | Stock observations',{exact:true}).waitFor();
  assert.equal(await page.getByText('RSI 14',{exact:true}).isVisible(),true);
  assert.equal(await page.locator('#wins').isVisible(),false);
  assert.equal(await page.locator('#live-target').isVisible(),false);
  await page.getByRole('button',{name:'Pause stock monitor'}).click();
  await page.getByRole('button',{name:'Replay',exact:true}).click();
  assert.equal(await page.locator('#wins').isVisible(),true);
  assert.deepEqual(errors,[]);
  console.log('Browser passed registration, hosted checkout and portal redirects, email reset, login and synthetic replay.');
}finally{
  await browser?.close();await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});
}
