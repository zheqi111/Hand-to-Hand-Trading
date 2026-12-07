// Offline data and navigation for the public demo only.
function exampleBasket(months) {
const now=new Date(),asOf=now.toISOString(),through=new Date(now.getTime()+months*30*86400000).toISOString().slice(0,10);
const examples=[['MSFT','Microsoft',18125,'A software renewal cycle supports the example thesis.','Slower renewals would weaken the case.'],['JPM','JPMorgan Chase',12500,'The example assumes steady lending income.','Higher credit losses would challenge the thesis.'],['CAT','Caterpillar',9675,'The example assumes sustained industrial orders.','A decline in orders would weaken the thesis.']];
const stocks=examples.map(([symbol,name,price,thesis,risk])=>({symbol,name,asOf,thesis,risk,direction:'Higher',invalidation:risk,issuerEvidence:{symbol,published:asOf.slice(0,10),fact:'Illustrative issuer assumption for this demo.',refs:[1]},sources:[{id:1,title:'Demo assumption',url:'#demo-assumptions'}]}));
const quotes=Object.fromEntries(examples.map(([symbol,,cents])=>[symbol,{cents,at:asOf}]));
const history=[{id:'demo-history',months,trackedAt:'2024-01-04T16:00:00Z',publishedAt:'2024-01-04T16:00:00Z',symbols:stocks.map(s=>s.symbol),status:'Complete',entry:{date:'2024-01-05',prices:{MSFT:18125,JPM:12500,CAT:9675,SPY:40000}},marks:{3:{date:'2024-04-05',factors:{MSFT:1.08,JPM:0.98,CAT:1.04,SPY:1.04}},6:{date:'2024-07-05',factors:{MSFT:1.12,JPM:1.04,CAT:1.08,SPY:1.06}},12:{date:'2025-01-06',factors:{MSFT:1.15,JPM:1.08,CAT:0.96,SPY:1.10}}}}];
return {published:{id:'demo',asOf,through,months,stocks},quotes,history};
}

document.addEventListener('click', event => {
  if (event.target.closest('a')?.getAttribute('href')==='#basket-preview') {
    event.preventDefault();
    document.getElementById('basket-preview').focus();
    return;
  }
  const route = event.target.closest('a')?.dataset.demoRoute;
  if (!route || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  const [page,tier,step] = route.split('/');
  parent.postMessage({kind:'hth-demo',page,tier,review:step==='review'}, '*');
});

window.fetch = async (path, options) => {
  const url = new URL(path, 'https://demo.invalid');
  let payload, status = 200;
  if (url.pathname === '/api/outlook/basket/saved') {
    const months = Number(url.searchParams.get('months'));
    const sample = exampleBasket(months);
    const body = options?.body ? JSON.parse(options.body) : null;
    let record;
    if (body) {
      const {positions,cash,budget} = body;
      const savedAt = sample.published.asOf, date = savedAt.slice(0,10);
      const prices = Object.fromEntries(Object.entries(sample.quotes).map(([ticker,q])=>[ticker,q.cents/100]));
      prices.SPY = 400;
      const total = positions.reduce((sum,p)=>sum+p.amount,cash);
      const priced = positions.every(p=>Number.isFinite(prices[p.symbol]));
      record = {id:JSON.stringify([date,positions,cash,budget]),savedAt,positions,cash,budget,total,changes:[],
        entry:priced ? {date,prices} : null,mark:priced ? {date,value:total,benchmark:total} : null};
    }
    payload = await new Promise(resolve => {
      const id = crypto.randomUUID();
      function receive(event) {
        if (event.source !== parent || event.data?.kind !== 'saved-demo-response' || event.data.id !== id) return;
        removeEventListener('message',receive);
        resolve({records:event.data.records});
      }
      addEventListener('message',receive);
      parent.postMessage({kind:'saved-demo',months,id,record},'*');
    });
  } else if (options?.method && options.method !== 'GET') {
    payload = {error:'Account changes and checkout are disabled in the demo.'}; status = 403;
  } else if (url.pathname === '/api/account') {
    payload = {user:null,billingConnected:false};
  } else if (url.pathname === '/api/outlook/preview') {
    payload = {preview:null};
  } else if (url.pathname === '/api/outlook/basket') {
    payload = exampleBasket(Number(url.searchParams.get('months')));
  } else {
    payload = {error:'This service is unavailable in the offline demo.'}; status = 404;
  }
  return new Response(JSON.stringify(payload), {status, headers:{'Content-Type':'application/json'}});
};
