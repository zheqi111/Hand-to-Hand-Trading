import {createHmac, randomUUID, timingSafeEqual} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {digest, rawBody, readForm, readRecord, RequestError, saveRecord, serialByKey} from './account-storage.mjs';

const events = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'customer.subscription.created', 'customer.subscription.updated',
  'customer.subscription.deleted', 'customer.subscription.paused', 'customer.subscription.resumed', 'invoice.paid', 'invoice.payment_failed']);
const recoverable = new Set(['active','trialing','past_due','unpaid','paused','incomplete']);
const badGateway = () => new RequestError(502, 'Stripe is temporarily unavailable. Please try again.');
const stripeId = value => typeof value === 'string' && /^cus_[A-Za-z0-9]+$/.test(value);

export function stripeRequest(key, fetcher = fetch) {
  return async function request(path, params, idempotencyKey) {
    const headers = {Authorization:'Bearer ' + key, 'Stripe-Version':'2025-06-30.basil'};
    const options = {headers, signal:AbortSignal.timeout(10000)};
    if (params) {
      options.method = 'POST';
      options.body = new URLSearchParams(params);
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    }
    const res = await fetcher('https://api.stripe.com/v1/' + path, options).catch(() => { throw badGateway(); });
    if (!res.ok) { console.error('Stripe request failed', res.status, res.headers.get('request-id')); throw badGateway(); }
    return res.json();
  };
}

export function isMonthlyPlan(price, cents = 2699) {
  return price?.currency === 'usd' && price.unit_amount === cents && price.type === 'recurring' &&
    price.recurring?.interval === 'month' && price.recurring.interval_count === 1 &&
    price.recurring.usage_type === 'licensed' && price.billing_scheme === 'per_unit' && !price.transform_quantity;
}

function verifiedEvent(bytes, header, secret, now) {
  const fields = String(header || '').split(',').map(s => s.trim().split('='));
  const ts = fields.find(([k]) => k === 't')?.[1];
  const reject = () => new RequestError(400, 'Invalid webhook signature.');
  if (!/^\d+$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300) throw reject();
  const expected = createHmac('sha256', secret).update(ts + '.').update(bytes).digest();
  if (!fields.some(([k,v]) => k === 'v1' && /^[0-9a-f]{64}$/i.test(v) && timingSafeEqual(expected, Buffer.from(v,'hex')))) throw reject();
  try { return JSON.parse(bytes); } catch { throw new RequestError(400, 'Invalid event.'); }
}

export function membershipBilling(root, config, {fetcher = fetch, now = Date.now, catalogReady} = {}) {
  const dir = join(root,config.production?'billing-live':'billing'), customers = join(dir,'customers');
  const ready = mkdir(customers,{recursive:true, mode:0o700});
  const lock = serialByKey(), stripe = stripeRequest(config.stripeKey,fetcher);
  const catalog = {
    full:{price:config.price,cents:2699},
    long_term:{price:config.longTermPrice,cents:799}
  };
  const live = /^(sk|rk)_live_/.test(config.stripeKey || '');
  const available = tier => Boolean(catalog[tier]?.price && config.stripeKey && config.signingSecret &&
    (!config.production || live && config.signingSecret.startsWith('whsec_')));
  const connected = available('full') || available('long_term');
  const none = {long_term:false,full:false};
  let nextCheck=0,validation;
  async function validatedPlans() {
    if (!config.production) return {full:available('full'),long_term:available('long_term')};
    if (!connected || !config.portal) return none;
    if (!validation || now()>=nextCheck) {
      nextCheck=now()+60000;
      validation=(async()=>{
        const [portal,webhooks]=await Promise.all([
          stripe('billing_portal/configurations/'+encodeURIComponent(config.portal)),
          stripe('webhook_endpoints?limit=100')
        ]);
        const required=['checkout.session.completed','invoice.paid','invoice.payment_failed','customer.subscription.updated','customer.subscription.deleted'];
        if (!webhooks.data?.some(h=>h.status==='enabled' && h.livemode && h.url===config.origin+'/api/billing/webhook' &&
          (h.enabled_events?.includes('*') || required.every(name=>h.enabled_events?.includes(name))))) return none;
        if (!portal.active || !portal.livemode || !portal.features?.subscription_cancel?.enabled ||
            portal.features.subscription_cancel.mode!=='at_period_end' || portal.features.subscription_update?.enabled) return none;
        const plans=await Promise.all(Object.entries(catalog).map(async ([tier,plan])=>{
          if (!available(tier)) return [tier,false];
          const price=await stripe('prices/'+encodeURIComponent(plan.price)).catch(()=>null);
          return [tier,Boolean(price?.livemode && price.active && price.id===plan.price && isMonthlyPlan(price,plan.cents))];
        }));
        return Object.fromEntries(plans);
      })().catch(()=>none);
    }
    return validation;
  }
  async function offers() {
    const plans=await validatedPlans();
    if (!config.production || !plans.full && !plans.long_term) return plans;
    try {
      const have=await catalogReady();
      return {full:plans.full && have.full,long_term:plans.long_term && have.long_term};
    } catch {return none;}
  }
  const path = id => join(dir,id + '.json');
  const load = async id => { await ready; return await readRecord(path(id)) || {}; };
  const save = (id,state) => saveRecord(path(id),state);

  async function reconcile(id, state) {
    const all = []; let cursor;
    do {
      const params = new URLSearchParams({customer:state.customer,status:'all',limit:'100'});
      params.append('expand[]','data.latest_invoice');
      if (cursor) params.set('starting_after',cursor);
      const page = await stripe('subscriptions?' + params);
      all.push(...page.data);
      cursor = page.has_more ? page.data.at(-1)?.id : null;
    } while (cursor);
    function findItem(sub,tier) {
      const plan=catalog[tier];
      return sub.items.data.find(i=>plan.price && i.price.id===plan.price && isMonthlyPlan(i.price,plan.cents) && i.quantity===1);
    }
    const records = [];
    for (const tier of Object.keys(catalog)) {
      for (const sub of all) {
        if (sub.customer !== state.customer) continue;
        const item=findItem(sub,tier);
        if (!item) continue;
        const paid=sub.status==='active' && sub.latest_invoice?.status==='paid' && item.current_period_end*1000>now();
        records.push({tier,sub,item,paid});
      }
    }
    const current=records.find(r=>r.paid) || records.find(r=>recoverable.has(r.sub.status)) || records[0];
    state.periods=Object.fromEntries(Object.keys(catalog).map(tier=>[tier,Math.max(0,...records.filter(r=>r.tier===tier && r.paid).map(r=>r.item.current_period_end))]));
    state.tier=current?.tier || null;
    state.subscription=current?.paid?'active':'inactive';
    state.paidThrough=current?.paid?current.item.current_period_end:null;
    state.checkedAt=now();
    state.status=current?.sub.status || 'none';
    state.cancelAtEnd=Boolean(current?.sub.cancel_at_period_end || current?.sub.cancel_at);
    state.endsAt=current?.sub.cancel_at || (state.cancelAtEnd ? current?.item.current_period_end : null);
    await save(id,state);
  }

  async function checkout(id, email, state, tier) {
    const plan=catalog[tier];
    if (!(await offers())[tier]) throw new RequestError(503,'This plan is currently unavailable.');
    const price = await stripe('prices/' + encodeURIComponent(plan.price));
    if (config.production && !price.livemode || !price.active || price.id!==plan.price || !isMonthlyPlan(price,plan.cents)) throw new RequestError(503,'The monthly plan is unavailable. Please contact support.');
    if (!state.customer) {
      // Persist the attempt before Stripe is called so a retry uses the same customer key.
      state.customerKey ||= randomUUID();
      await save(id,state);
      const c = await stripe('customers',{email,'metadata[hth_account]':id},state.customerKey);
      if (!stripeId(c.id)) throw badGateway();
      state.customer = c.id;
      await save(id,state);
    }
    await saveRecord(join(customers,state.customer+'.json'),{account:id});
    await reconcile(id,state);
    if (recoverable.has(state.status)) throw new RequestError(409,'You already have a subscription. Open Manage billing to review it.');
    if (state.checkoutKey && !state.checkout && (state.checkoutTier || 'full')!==tier)
      throw new RequestError(409,'Resume your previous checkout first, then select the new plan.');
    if (state.checkout) {
      const existing = await stripe('checkout/sessions/' + encodeURIComponent(state.checkout));
      if (existing.status === 'open') {
        if ((state.checkoutTier || 'full')===tier) return {url:existing.url};
        await stripe('checkout/sessions/'+encodeURIComponent(state.checkout)+'/expire',{});
      }
      if (existing.status === 'complete' && !['canceled','incomplete_expired'].includes(state.status))
        throw new RequestError(409,'Stripe is confirming your membership. Refresh billing in a moment.');
      delete state.checkout; delete state.checkoutKey;
    }
    state.checkoutTier=tier;
    state.checkoutKey ||= randomUUID();
    await save(id,state);
    const session = await stripe('checkout/sessions',{mode:'subscription',customer:state.customer,currency:'usd',
      'adaptive_pricing[enabled]':'false','line_items[0][price]':plan.price,'line_items[0][quantity]':'1',
      success_url:config.origin+'/billing?checkout=complete',cancel_url:config.origin+'/billing?checkout=canceled'},state.checkoutKey);
    state.checkout = session.id; await save(id,state);
    return {url:session.url};
  }

  async function route(req,url,user,json) {
    const name = url.pathname;
    if (!['/api/billing','/api/billing/checkout','/api/billing/portal','/api/billing/webhook'].includes(name)) return false;
    const method = name === '/api/billing' ? 'GET' : 'POST';
    if (req.method !== method) throw new RequestError(405,method+' required.');
    if (name.endsWith('/webhook')) {
      if (!connected) throw new RequestError(503,'Billing is unavailable.');
      const event = verifiedEvent(await rawBody(req,1024*1024),req.headers['stripe-signature'],config.signingSecret,now());
      if (config.production && event.livemode!==true) throw new RequestError(400,'Expected a live event.');
      const customer = event.data?.object?.customer;
      if (events.has(event.type) && stripeId(customer)) {
        await ready;
        const owner = await readRecord(join(customers,customer+'.json'));
        if (owner) await lock(owner.account, async () => {
          const state = await load(owner.account);
          if (state.customer === customer) await reconcile(owner.account,state);
        });
      }
      json(200,{received:true}); return true;
    }
    if (!user) throw new RequestError(401,'Sign in to manage billing.');
    if (user.role !== 'customer') throw new RequestError(403,'Use a customer account for billing.');
    const id = digest(user.email);
    if (name === '/api/billing') {
      const state = await lock(id,async () => {
        const latest=await load(id);
        if (connected && latest.customer && (!latest.checkedAt || latest.checkedAt < now()-30000))
          await reconcile(id,latest);
        return latest;
      });
      json(200,{connected,available:await offers(),tier:state.tier ?? (user.subscription==='active'?'full':null),subscription:entitlements(state,user).subscription,status:state.status || 'none',
        canManage:Boolean(state.customer),cancelAtEnd:Boolean(state.cancelAtEnd),endsAt:state.endsAt || null}); return true;
    }
    if (!connected) throw new RequestError(503,'Billing is unavailable.');
    const result = await lock(id,async () => {
      const state = await load(id);
      if (name.endsWith('/checkout')) {
        const fields=await readForm(req),tier=fields.tier ?? 'full';
        if (typeof tier!=='string' || !Object.hasOwn(catalog,tier)) throw new RequestError(400,'Choose a valid membership.');
        return checkout(id,user.email,state,tier);
      }
      if (!state.customer) throw new RequestError(409,'Start a membership before opening the billing portal.');
      const fields = {customer:state.customer,return_url:config.origin+'/billing'};
      if (config.portal) fields.configuration = config.portal;
      const portal = await stripe('billing_portal/sessions',fields);
      return {url:portal.url};
    });
    json(200,result); return true;
  }
  function entitlements(state,user) {
    if (state.periods) {
      const tier=state.periods.full*1000>now()?'full':state.periods.long_term*1000>now()?'long_term':null;
      return {subscription:tier?'active':'inactive',tier};
    }
    if (config.production) return {subscription:'inactive',tier:null};
    const active=state.subscription===undefined ? user.subscription==='active' :
      state.subscription==='active' && state.paidThrough*1000>now();
    return {subscription:active?'active':'inactive',tier:active?'full':null};
  }
  return {connected,route,offers,async entitlements(user) {
    return entitlements(user.role==='customer'?await load(digest(user.email)):{},user);
  }};
}
