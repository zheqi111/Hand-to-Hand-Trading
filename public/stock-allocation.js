export function budgetCents(input) {
  const raw=String(input).trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw)) throw new Error('Enter a positive USD amount with up to two decimal places.');
  const [dollars,cents='']=raw.split('.');
  const value=Number(dollars)*100+Number(cents.padEnd(2,'0'));
  if (value<1) throw new Error('Enter an amount greater than zero.');
  return value;
}

export function isStockCandidate(stock) {
  const evidence=stock.issuerEvidence;
  if (stock.direction!=='Higher' || evidence?.symbol!==stock.symbol || !evidence?.fact) return false;
  const age=Date.parse(stock.asOf?.slice(0,10))-Date.parse(evidence.published);
  return age>=0 && age<=90*86400000 && evidence.refs?.some(id=>stock.sources?.some(source=>source.id===id));
}

export function currentBasket(basket, now) {
  const asOf=Date.parse(basket?.asOf);
  return Number.isFinite(asOf) && asOf<=now && now-asOf<=30*86400000 &&
    /^\d{4}-\d{2}-\d{2}$/.test(basket.through) && basket.through>=new Date(now).toISOString().slice(0,10);
}

export function allocateBasket(basket, budget, mode, quotes={}, now=Date.now()) {
  if (!Number.isSafeInteger(budget) || budget<=0 || !['dollars','whole'].includes(mode)) throw new Error('Check the budget and share mode.');
  const stale=!currentBasket(basket,now);
  const buys=basket.stocks.filter(isStockCandidate);
  if (stale || buys.length<2) return {rows:[],cash:budget,reason:stale?'The basket needs a fresh research review.':'At least two positive outlooks need dated company evidence linked to the thesis. Hold cash until the basket qualifies.'};
  return sizeBasket(buys,budget,mode,quotes,now);
}

export function benchmarkAllocation(record,budget,mode,months) {
  const mark=record.marks[months];
  if (!record.entry || !mark) return null;
  const at=record.entry.date+'T00:00:00Z';
  const quotes=Object.fromEntries(Object.entries(record.entry.prices).map(([symbol,cents])=>[symbol,{at,cents}]));
  const buys=record.symbols.map(symbol=>({symbol}));
  const {rows,cash}=sizeBasket(buys,budget,mode,quotes,Date.parse(at));
  const value=rows.reduce((sum,row)=>sum+row.amount*mark.factors[row.stock.symbol],cash);
  const basketReturn=value/budget-1,spyReturn=mark.factors.SPY-1;
  const held=rows.filter(r=>r.amount>0);
  return {basketReturn,spyReturn,excess:basketReturn-spyReturn,cash,
    positions:held.map(r=>({symbol:r.stock.symbol,amount:r.amount})),
    positive:held.filter(r=>mark.factors[r.stock.symbol]>1).length,held:held.length};
}

export function sizeBasket(buys,budget,mode,quotes,now) {
  if (buys.length<2) return {rows:[],cash:budget};
  const rows=buys.map((stock,index)=>{
    const target=Math.floor(budget/buys.length)+(index<budget%buys.length?1:0);
    const q=quotes[stock.symbol],time=Date.parse(q?.at);
    const priceCents=q && Number.isFinite(time) && time<=now && now-time<=4*86400000 && Number.isSafeInteger(q.cents) && q.cents>0 ? q.cents : null;
    const shares=mode==='whole' && priceCents ? Math.floor(target/priceCents) : null;
    const amount=mode==='dollars' ? target : (shares || 0)*(priceCents || 0);
    return {stock,target,amount,shares,priceCents,at:priceCents?q.at:null};
  });
  if (rows.filter(r=>r.amount>0).length<2) {
    if (mode==='whole') {
      // Preserve the allocations of unpriced stocks as cash. Buy two names first when feasible.
      const priced=rows.filter(r=>r.priceCents);
      const available=priced.reduce((sum,r)=>sum+r.target,0);
      let pair, minExcess=Infinity;
      for (const [i,a] of priced.entries()) {
        for (const b of priced.slice(i+1)) {
          const cost=a.priceCents+b.priceCents;
          const excess=Math.max(0,a.priceCents-a.target)+Math.max(0,b.priceCents-b.target);
          if (cost<=available && excess<minExcess) {pair=[a,b];minExcess=excess;}
        }
      }
      for (const r of priced) {r.amount=0;r.shares=0;}
      if (pair) {
        let remaining=available-pair[0].priceCents-pair[1].priceCents;
        for (const r of pair) {
          const extra=Math.min(Math.floor(remaining/r.priceCents),Math.max(0,Math.floor(r.target/r.priceCents)-1));
          r.shares=1+extra;r.amount=r.shares*r.priceCents;remaining-=extra*r.priceCents;
        }
      }
    }
    if (rows.filter(r=>r.amount>0).length<2) {
      for (const r of rows) {r.amount=0;if(r.shares!==null)r.shares=0;}
      return {rows,cash:budget,reason:mode==='whole'?'The priced budget cannot cover two different stocks in whole shares.':'The budget cannot fund two stocks to the nearest cent.'};
    }
  }
  return {rows,cash:budget-rows.reduce((sum,r)=>sum+r.amount,0),reason:''};
}

export function limitPurchases(plan, positions, budget, percent, mode) {
  const total = [...positions.values()].reduce((sum, value) => sum + value, budget);
  const ceiling = Math.floor(total * percent / 100);
  const rows = plan.rows.map(row => {
    const room = Math.max(0, ceiling - (positions.get(row.stock.symbol) || 0));
    const limit = Math.min(row.amount, room);
    const shares = mode === 'whole' && row.priceCents ? Math.floor(limit / row.priceCents) : row.shares;
    return {...row, shares, amount: mode === 'whole' ? (shares || 0) * (row.priceCents || 0) : limit};
  });
  // A cap can make the original two-stock purchase infeasible.
  if (rows.filter(row => row.amount > 0).length === 1) {
    for (const row of rows) { row.amount = 0; if (row.shares !== null) row.shares = 0; }
    return {rows, cash:budget, reason:'The cap leaves fewer than two purchases. The new cash stays uninvested.'};
  }
  return {rows, cash:budget - rows.reduce((sum, row) => sum + row.amount, 0), reason:plan.reason};
}
