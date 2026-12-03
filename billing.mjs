import {createHmac, randomUUID, timingSafeEqual} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {digest, rawBody, readRecord, RequestError, saveRecord, serialByKey} from './account-storage.mjs';

const events = new Set(['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated',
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

export function isMonthlyPlan(price) {
  return price?.currency === 'usd' && price.unit_amount === 2699 && price.type === 'recurring' &&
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

export function membershipBilling(root, config, {fetcher = fetch, now = Date.now} = {}) {
  const dir = join(root,'billing'), customers = join(dir,'customers');
  const ready = mkdir(customers,{recursive:true, mode:0o700});
  const lock = serialByKey(), stripe = stripeRequest(config.stripeKey,fetcher);
  const connected = Boolean(config.price && config.stripeKey && config.signingSecret);
  const path = id => join(dir,id + '.json');
  const load = async id => { await ready; return await readRecord(path(id)) || {}; };
  const save = (id,state) => saveRecord(path(id),state);

  async function reconcile(id, state) {
    const all = []; let cursor;
    do {
      const params = new URLSearchParams({customer:state.customer,price:config.price,status:'all',limit:'100'});
      params.append('expand[]','data.latest_invoice');
      if (cursor) params.set('starting_after',cursor);
      const page = await stripe('subscriptions?' + params);
      all.push(...page.data);
      cursor = page.has_more ? page.data.at(-1)?.id : null;
    } while (cursor);
    const matching = all.filter(s => s.customer === state.customer && s.items.data.some(i =>
      i.price.id === config.price && isMonthlyPlan(i.price) && i.quantity === 1));
    const paidItem = s => s.items.data.find(i => i.price.id === config.price && i.quantity === 1);
    const paid = matching.find(s => s.status === 'active' && s.latest_invoice?.status === 'paid' &&
      paidItem(s)?.current_period_end * 1000 > now());
    state.paidThrough = paid ? paidItem(paid).current_period_end : null;
    state.checkedAt = now();
    const current = paid || matching.find(s => recoverable.has(s.status)) || matching[0];
    state.subscription = paid ? 'active' : 'inactive';
    state.status = current?.status || 'none';
    state.cancelAtEnd = Boolean(current?.cancel_at_period_end || current?.cancel_at);
    state.endsAt = current?.cancel_at || (state.cancelAtEnd ? current && paidItem(current)?.current_period_end : null);
    await save(id,state);
  }

  async function checkout(id, email, state) {
    const price = await stripe('prices/' + encodeURIComponent(config.price));
    if (!price.active || !isMonthlyPlan(price)) throw new RequestError(503,'The monthly plan is unavailable. Please contact support.');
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
    if (state.checkout) {
      const existing = await stripe('checkout/sessions/' + encodeURIComponent(state.checkout));
      if (existing.status === 'open') return {url:existing.url};
      if (existing.status === 'complete' && !['canceled','incomplete_expired'].includes(state.status))
        throw new RequestError(409,'Stripe is confirming your membership. Refresh billing in a moment.');
      delete state.checkout; delete state.checkoutKey;
    }
    state.checkoutKey ||= randomUUID();
    await save(id,state);
    const session = await stripe('checkout/sessions',{mode:'subscription',customer:state.customer,currency:'usd',
      'adaptive_pricing[enabled]':'false','line_items[0][price]':config.price,'line_items[0][quantity]':'1',
      'payment_method_types[0]':'card',success_url:config.origin+'/billing?checkout=complete',cancel_url:config.origin+'/billing?checkout=canceled'},state.checkoutKey);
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
      json(200,{connected,subscription:effective(state,user),status:state.status || 'none',
        canManage:Boolean(state.customer),cancelAtEnd:Boolean(state.cancelAtEnd),endsAt:state.endsAt || null}); return true;
    }
    if (!connected) throw new RequestError(503,'Billing is unavailable.');
    const result = await lock(id,async () => {
      const state = await load(id);
      if (name.endsWith('/checkout')) return checkout(id,user.email,state);
      if (!state.customer) throw new RequestError(409,'Start a membership before opening the billing portal.');
      const fields = {customer:state.customer,return_url:config.origin+'/billing'};
      if (config.portal) fields.configuration = config.portal;
      const portal = await stripe('billing_portal/sessions',fields);
      return {url:portal.url};
    });
    json(200,result); return true;
  }
  function effective(state,user) {
    if (state.subscription === 'active' && !(state.paidThrough * 1000 > now())) return 'inactive';
    return state.subscription ?? user.subscription;
  }
  return {connected,route, async subscription(user) {
    if (user.role !== 'customer') return user.subscription;
    return effective(await load(digest(user.email)),user);
  }};
}
