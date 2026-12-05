import {readFile,writeFile,rename} from 'node:fs/promises';
import {digest} from '../account-storage.mjs';
import {stripeRequest,isMonthlyPlan} from '../billing.mjs';

const key=process.env.STRIPE_SECRET_KEY, origin=new URL(process.env.PUBLIC_ORIGIN).origin;
if (!/^https:\/\//.test(origin) || !/^(?:sk|rk)_(test|live)_/.test(key || '')) throw new Error('Set a Stripe secret key and a public HTTPS origin.');
const mode=key.includes('_live_')?'live':'test', file='.env.stripe.'+mode;
const stripe=stripeRequest(key), scope=digest(origin).slice(0,20);
let previous='';
try {previous=await readFile(file,'utf8');} catch(e){if(e.code!=='ENOENT')throw e;}
const saved=Object.fromEntries(previous.trim().split('\n').filter(Boolean).map(line=>line.split('=')));
async function planPrice(lookup,name,cents,configured) {
  const prices=await stripe('prices?lookup_keys%5B%5D='+lookup);
  const price=prices.data[0] || (configured ? await stripe('prices/'+encodeURIComponent(configured)) :
    await stripe('prices',{lookup_key:lookup,currency:'usd',unit_amount:String(cents),
      'recurring[interval]':'month','product_data[name]':name},lookup));
  if (!price.active || !isMonthlyPlan(price,cents) || (configured && configured!==price.id)) throw new Error('Check the configured price and lookup key for '+name+'.');
  return price;
}
const price=await planPrice('hand_to_hand_usd_monthly_v1','Hand to Hand monthly membership',2699,process.env.STRIPE_PRICE_ID);
const longTerm=await planPrice('hand_to_hand_long_term_usd_monthly_v1','Hand to Hand Long-Term Stock Research',799,process.env.STRIPE_LONG_TERM_PRICE_ID);
async function findResource(resource,match) {
  let cursor='';
  do {
    const page=await stripe(resource+'?limit=100'+(cursor?'&starting_after='+encodeURIComponent(cursor):''));
    const found=page.data.find(match); if(found)return found;
    cursor=page.has_more?page.data.at(-1).id:'';
  } while(cursor);
}
const portal=await findResource('billing_portal/configurations',c=>c.active && c.metadata?.hth_site===scope) ||
  await stripe('billing_portal/configurations',{'metadata[hth_site]':scope,'business_profile[headline]':'Hand to Hand membership',
    'features[invoice_history][enabled]':'true','features[payment_method_update][enabled]':'true',
    'features[subscription_cancel][enabled]':'true','features[subscription_cancel][mode]':'at_period_end',
    default_return_url:origin+'/billing'},'hth-portal-'+scope);
const url=origin+'/api/billing/webhook';
const events=['checkout.session.completed','checkout.session.async_payment_succeeded','customer.subscription.created','customer.subscription.updated','customer.subscription.deleted',
  'customer.subscription.paused','customer.subscription.resumed','invoice.paid','invoice.payment_failed'];
const params=Object.fromEntries(events.map((v,i)=>['enabled_events['+i+']',v]));
const hook=await findResource('webhook_endpoints',h=>h.url===url) ||
  await stripe('webhook_endpoints',{...params,url,api_version:'2025-06-30.basil'},'hth-webhook-'+scope);
if(hook.status!=='enabled' || !events.every(type=>hook.enabled_events.includes(type) || hook.enabled_events.includes('*')))
  throw new Error('Enable the required events on the existing Stripe webhook endpoint.');
const secret=hook.secret || process.env.STRIPE_WEBHOOK_SECRET || (saved.STRIPE_ENDPOINT_ID===hook.id && saved.STRIPE_WEBHOOK_SECRET);
if(!secret) throw new Error('Retrieve the existing webhook signing secret in Stripe and set STRIPE_WEBHOOK_SECRET before retrying.');
const values={STRIPE_PRICE_ID:price.id,STRIPE_LONG_TERM_PRICE_ID:longTerm.id,STRIPE_PORTAL_CONFIG_ID:portal.id,STRIPE_ENDPOINT_ID:hook.id,STRIPE_WEBHOOK_SECRET:secret};
const tmp=file+'.'+Date.now()+'.tmp';
await writeFile(tmp,Object.entries(values).map(([k,v])=>k+'='+v+'\n').join(''),{mode:0o600,flag:'wx'});
await rename(tmp,file);
console.log('Configured the USD 7.99 and 26.99 monthly plans, billing portal and webhook in Stripe '+mode+' mode. Private settings saved to '+file+'.');
