function selectPlan(tier, review) {
  for (const card of document.querySelectorAll('[data-tier]')) {
    const selected = card.dataset.tier === tier;
    card.classList.toggle('is-selected', selected);
    card.querySelector('.plan-choice').hidden = !selected;
  }
  const summary = document.getElementById('demo-selection');
  summary.textContent = tier === 'full' ? 'Full membership · $26.99 USD per month.'
    : tier === 'long_term' ? 'Long-term stock research · $7.99 USD per month.'
    : 'Choose a plan above to review the monthly price.';
  if (review) {
    const checkout = document.getElementById('demo-checkout');
    checkout.scrollIntoView({block:'center'});
    checkout.focus({preventScroll:true});
  }
}
addEventListener('message', event => {
  if (event.source === parent && event.data?.kind === 'hth-plan-selection')
    selectPlan(event.data.tier, event.data.review);
});
selectPlan(document.documentElement.dataset.demoPlan, document.documentElement.dataset.demoReview === 'true');
