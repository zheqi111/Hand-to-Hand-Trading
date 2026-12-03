// Candidates are US-listed company stocks. Indexes, funds and options stay out of this basket.
export const candidates = {
  MSFT:'Microsoft', AAPL:'Apple', GOOGL:'Alphabet', META:'Meta Platforms', AMZN:'Amazon',
  JPM:'JPMorgan Chase', BAC:'Bank of America', V:'Visa', MA:'Mastercard',
  JNJ:'Johnson & Johnson', ABT:'Abbott Laboratories', MRK:'Merck', LLY:'Eli Lilly',
  CAT:'Caterpillar', UNP:'Union Pacific', HON:'Honeywell', GE:'GE Aerospace',
  PG:'Procter & Gamble', COST:'Costco', KO:'Coca-Cola', WMT:'Walmart',
  XOM:'Exxon Mobil', CVX:'Chevron', NEE:'NextEra Energy', LIN:'Linde', NVDA:'NVIDIA'
};

export function stockSelection(symbols) {
  if (!Array.isArray(symbols) || symbols.length<2 || symbols.length>8) throw new Error('Choose two to eight different stock tickers.');
  const tickers=symbols.map(s=>typeof s==='string'?s.trim().toUpperCase():'');
  if (new Set(tickers).size!==tickers.length || tickers.some(s=>!Object.hasOwn(candidates,s)))
    throw new Error('Choose distinct company stocks from the supported list.');
  return tickers;
}

export async function researchStockBasket(symbols,months,research) {
  const reports=[];
  for (const symbol of stockSelection(symbols)) reports.push(await research({symbol,months}));
  return {
    id:reports[0].id,months,asOf:reports[0].asOf,through:reports[0].through,
    stocks:reports.map(r=>{
      const base=r.scenarios.find(c=>c.name==='Base'),downside=r.scenarios.find(c=>c.name==='Downside');
      const cited=new Set([...r.thesisRefs,...downside.refs,...base.refs]);
      return {symbol:r.symbol,name:candidates[r.symbol],direction:r.direction,thesis:r.thesis,
        issuerEvidence:r.issuerEvidence,invalidation:base.invalidate,risk:downside.impact,
        sources:r.sources.filter(source=>cited.has(source.id)),asOf:r.asOf};
    })
  };
}
