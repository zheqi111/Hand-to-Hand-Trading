import {api,accountUI} from './account.js';

const el = id => document.getElementById(id);
const selectedTier = new URLSearchParams(location.search).get('plan');
for (const card of document.querySelectorAll('[data-tier]')) {
  const selected = card.dataset.tier === selectedTier;
  card.classList.toggle('is-selected', selected);
  card.querySelector('.plan-choice').hidden = !selected;
}
const returned = new URLSearchParams(location.search).get('checkout');
async function load() {
  const {user,billingConnected,billingTestMode,plans}=await accountUI();
  const selling=Boolean(plans?.full || plans?.long_term);
  for (const card of document.querySelectorAll('[data-tier]')) {
    const enabled=plans?.[card.dataset.tier];
    if (!enabled) {
      card.querySelector('.pick-plan').hidden=true;
      const status=document.createElement('p');
      status.textContent='New subscriptions paused. No charge will be made.';
      card.append(status);
    }
  }
  el('sandbox-note').hidden = !billingTestMode;
  el('checkout-notice').hidden = selling;
  if (!billingConnected || (user && user.role !== 'customer')) {
    for (const link of document.querySelectorAll('.pick-plan')) link.hidden = true;
  }
  if (!user || user.role !== 'customer') {
    el('billing-status').textContent=!selling && !user ? 'Checkout is currently unavailable.' :
      user ? 'Sign in with a customer account to subscribe.' : 'Sign in to start or manage your membership.';
    el('sign-in').hidden=Boolean(user);
    return;
  }
  for (const link of document.querySelectorAll('.pick-plan')) link.hidden=true;
  let polls=0, busy=false;
  async function refresh() {
    const plan=await api('/api/billing');
    const existing=['active','trialing','past_due','unpaid','paused','incomplete'].includes(plan.status);
    const active=plan.subscription==='active';
    let label=active?(plan.tier==='long_term'?'Your long-term membership is active.':'Your full membership is active.'):existing?'Review your payment status in Manage billing.':'Your membership is inactive.';
    if (active && plan.cancelAtEnd) label=plan.endsAt?'Your membership ends on '+new Date(plan.endsAt*1000).toLocaleDateString()+'.':'Your membership ends after this billing period.';
    if (!plan.connected) label+=' Billing is currently unavailable.';
    else if (!existing && !active && !plan.available.full && !plan.available.long_term) label+=' New subscriptions are paused.';
    else if (returned==='complete' && !active && !existing) label='Waiting for Stripe to confirm your membership.';
    el('billing-status').textContent=label;
    el('checkout').hidden=!plan.available.full || existing || active;
    el('long-checkout').hidden=!plan.available.long_term || existing || active;
    el('portal').hidden=!plan.connected || !plan.canManage;
    if (returned==='complete' && !active && !existing && ++polls<10)
      setTimeout(()=>refresh().catch(showError),2000);
  }
  async function open(action,tier) {
    if (busy) return;
    busy=true;el('checkout').disabled=true;el('long-checkout').disabled=true;el('portal').disabled=true;
    try {
      const {url}=await api('/api/billing/'+action,tier?{tier}:{});
      location.assign(url);
    } catch(error) {
      showError(error); await refresh().catch(showError);
      busy=false;el('checkout').disabled=false;el('long-checkout').disabled=false;el('portal').disabled=false;
    }
  }
  el('checkout').onclick=()=>open('checkout','full');
  el('long-checkout').onclick=()=>open('checkout','long_term');
  el('portal').onclick=()=>open('portal');
  if (returned==='canceled') el('billing-message').textContent='You left checkout. You can resume when ready.';
  await refresh();
  if (location.hash === '#account' && (selectedTier === 'long_term' || selectedTier === 'full')) {
    const checkout = el(selectedTier === 'long_term' ? 'long-checkout' : 'checkout');
    if (!checkout.hidden) checkout.focus();
  }
}
function showError(error) {el('billing-message').textContent=error.message;}
load().catch(showError);
