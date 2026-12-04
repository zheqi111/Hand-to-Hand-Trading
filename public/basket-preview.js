import {budgetCents} from './stock-allocation.js';

// Only the six illustrative holdings shown on the page are included in the example.
const example={
  total:20,
  holdings:[
    {symbol:'MSFT',name:'Microsoft'}, {symbol:'JPM',name:'JPMorgan Chase'},
    {symbol:'JNJ',name:'Johnson & Johnson'}, {symbol:'CAT',name:'Caterpillar'},
    {symbol:'PG',name:'Procter & Gamble'}, {symbol:'XOM',name:'Exxon Mobil'}
  ]
};
const currency=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const percent=new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:2});
const el=id=>document.getElementById(id);

export async function loadBasketPreview() {
  const status=el('preview-status'),content=el('preview-content'),retry=el('preview-retry');
  const input=el('preview-budget'),feedback=el('preview-feedback');
  content.hidden=true;
  retry.hidden=true;
  status.textContent='Loading the latest basket…';
  try {
    const response=await fetch('/api/outlook/preview');
    if (!response.ok) throw new Error('Preview unavailable');
    const {preview}=await response.json();
    const {holdings,total}=preview ?? example;
    status.textContent=preview
      ? 'Published '+preview.asOf.slice(0,10)+' · '+preview.months+' month outlook'
      : 'Illustrative example only. A current reviewed basket has yet to be published for preview.';
    el('preview-count').textContent=holdings.length+' of '+total+' stocks visible';
    const hidden=total-holdings.length;
    el('preview-locked').textContent=preview
      ? hidden+' more holdings and the full research are available with membership.'
      : hidden+' holdings are hidden in this example.';
    const targets=holdings.map(({symbol,name})=>{
      const row=document.createElement('tr'),stock=document.createElement('th');
      const ticker=document.createElement('strong'),company=document.createElement('span');
      ticker.textContent=symbol;company.textContent=name;stock.scope='row';stock.append(ticker,company);
      const target=document.createElement('td');
      row.append(stock,target);
      return {row,target};
    });
    el('preview-rows').replaceChildren(...targets.map(item=>item.row));
    function updateTargets(){
      let cents;
      try {
        cents=budgetCents(input.value);
        if(cents<total) throw new Error('Allow at least one cent per holding.');
        input.removeAttribute('aria-invalid');
        feedback.textContent=percent.format(1/total)+' per stock across the full basket.';
      } catch(error){
        input.setAttribute('aria-invalid','true');
        feedback.textContent=error.message;
        cents=null;
      }
      targets.forEach(({target},i)=>{
        const amount=cents===null ? null : Math.floor(cents/total)+(i<cents%total?1:0);
        target.textContent=amount===null ? '—' : currency.format(amount/100);
      });
    }
    input.oninput=updateTargets;
    updateTargets();content.hidden=false;
  } catch {
    status.textContent='The basket preview could not load.';
    retry.hidden=false;retry.onclick=loadBasketPreview;
  }
}
