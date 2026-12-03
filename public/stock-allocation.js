export function budgetCents(input) {
  const raw=String(input).trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw)) throw new Error('Enter a positive USD amount with up to two decimal places.');
  const [dollars,cents='']=raw.split('.');
  const value=Number(dollars)*100+Number(cents.padEnd(2,'0'));
  if (value<1) throw new Error('Enter an amount greater than zero.');
  return value;
}

export function allocateBasket(basket, budget, mode, quotes={}, now=Date.now()) {
  if (!Number.isSafeInteger(budget) || budget<=0 || !['dollars','whole'].includes(mode)) throw new Error('Check the budget and share mode.');
  const asOf=Date.parse(basket.asOf);
  const stale=!Number.isFinite(asOf) || asOf>now || now-asOf>30*86400000 || basket.through<new Date(now).toISOString().slice(0,10);
  const buys=basket.stocks.filter(s=>s.direction==='Higher');
  if (stale || buys.length<2) return {rows:[],cash:budget,reason:stale?'The basket needs a fresh research review.':'Fewer than two stocks have a positive outlook. The model holds cash.'};
  const rows=buys.map((stock,index)=>{
    const target=Math.floor(budget/buys.length)+(index<budget%buys.length?1:0);
    const q=quotes[stock.symbol],time=Date.parse(q?.at);
    const priceCents=q && Number.isFinite(time) && time<=now && now-time<=4*86400000 && Number.isSafeInteger(q.cents) && q.cents>0 ? q.cents : null;
    const shares=mode==='whole' && priceCents ? Math.floor(target/priceCents) : null;
    const amount=mode==='dollars' ? target : (shares || 0)*(priceCents || 0);
    return {stock,amount,shares,priceCents,at:priceCents?q.at:null};
  });
  return {rows,cash:budget-rows.reduce((sum,r)=>sum+r.amount,0),reason:''};
}
