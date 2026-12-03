import {api,accountUI} from './account.js';

const el = id => document.getElementById(id);
const returned = new URLSearchParams(location.search).get('checkout');
async function load() {
  const {user,billingConnected}=await accountUI();
  if (!user || user.role !== 'customer') {
    el('billing-status').textContent=!billingConnected ? 'Checkout is currently unavailable.' :
      user ? 'Sign in with a customer account to subscribe.' : 'Sign in to start or manage your membership.';
    el('sign-in').hidden=Boolean(user);
    return;
  }
  let polls=0, busy=false;
  async function refresh() {
    const plan=await api('/api/billing');
    const existing=['active','trialing','past_due','unpaid','paused','incomplete'].includes(plan.status);
    const active=plan.subscription==='active';
    let label=active?'Your membership is active.':existing?'Review your payment status in Manage billing.':'Your membership is inactive.';
    if (active && plan.cancelAtEnd) label=plan.endsAt?'Your membership ends on '+new Date(plan.endsAt*1000).toLocaleDateString()+'.':'Your membership ends after this billing period.';
    if (!plan.connected) label+=' Billing is currently unavailable.';
    else if (returned==='complete' && !active && !existing) label='Waiting for Stripe to confirm your membership.';
    el('billing-status').textContent=label;
    el('checkout').hidden=!plan.connected || existing || active;
    el('portal').hidden=!plan.connected || !plan.canManage;
    if (returned==='complete' && !active && !existing && ++polls<10)
      setTimeout(()=>refresh().catch(showError),2000);
  }
  async function open(action) {
    if (busy) return;
    busy=true;el('checkout').disabled=true;el('portal').disabled=true;
    try {
      const {url}=await api('/api/billing/'+action,{});
      location.assign(url);
    } catch(error) {
      showError(error); await refresh().catch(showError);
      busy=false;el('checkout').disabled=false;el('portal').disabled=false;
    }
  }
  el('checkout').onclick=()=>open('checkout');
  el('portal').onclick=()=>open('portal');
  if (returned==='canceled') el('billing-message').textContent='You left checkout. You can resume when ready.';
  await refresh();
}
function showError(error) {el('billing-message').textContent=error.message;}
load().catch(showError);
