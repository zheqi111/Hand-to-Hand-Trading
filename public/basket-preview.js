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
  for (const button of document.querySelectorAll('[data-budget]')) {
    button.onclick = () => {
      input.value = button.dataset.budget;
      input.dispatchEvent(new Event('input', {bubbles:true}));
    };
  }
  content.hidden=true;
  retry.hidden=true;
  status.textContent='Loading the latest basket…';
  try {
    const response=await fetch('/api/outlook/preview');
    if (!response.ok) throw new Error('Preview unavailable');
    const {preview}=await response.json();
    if (!preview && document.getElementById('signal-desk')) {
      status.textContent='No current reviewed basket is published. Check back after the next review.';
      return;
    }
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
      return {row,target,symbol,name};
    });
    el('preview-rows').replaceChildren(...targets.map(item=>item.row));
    const order = el('holding-order');
    const ordered = () => order.value === 'symbol' ? [...targets].sort((a,b)=>a.symbol.localeCompare(b.symbol)) : targets;
    const search = el('holding-search');
    const clear = el('clear-search');
    const matching = () => {
      const query = search.value.trim().toLowerCase();
      return ordered().filter(item => (item.symbol + ' ' + item.name).toLowerCase().includes(query));
    };
    function showMatches() {
      const items = matching();
      el('preview-rows').replaceChildren(...items.map(item => item.row));
      clear.hidden = !search.value;
      el('holding-results').textContent = !search.value.trim() ? '' : items.length
        ? items.length + ' of ' + targets.length + ' preview holdings match.'
        : 'No matching holding in this preview. Try another ticker or company.';
      updateTargets();
    }
    order.onchange = search.oninput = showMatches;
    clear.onclick = () => { search.value = ''; showMatches(); search.focus(); };
    const share = el('visible-share');
    share.max = total; share.value = targets.length;
    const download = el('export-preview');
    download.onclick = () => {
      const quote = value => '"' + String(value).replace(/^[=+@-]/, match => "'" + match).replaceAll('"','""') + '"';
      const lines = [['Ticker','Company','Target USD','Source'], ...matching().map(item=>[item.symbol,item.name,item.target.textContent,preview?'Published basket':'Illustrative example'])];
      const file = new Blob([lines.map(line=>line.map(quote).join(',')).join('\r\n')], {type:'text/csv;charset=utf-8'});
      const link=document.createElement('a'); link.href=URL.createObjectURL(file); link.download='visible-basket.csv';
      link.click(); setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    };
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
      download.disabled = cents === null || matching().length === 0;
      for (const preset of document.querySelectorAll('[data-budget]')) preset.setAttribute('aria-pressed', String(cents === Number(preset.dataset.budget)*100));
      const visibleCents = cents === null ? null : Math.floor(cents/total)*targets.length + Math.min(cents%total, targets.length);
      el('visible-allocation').textContent = visibleCents === null ? 'Enter a valid budget to see the visible allocation.' : currency.format(visibleCents/100) + ' allocated to all preview holdings';
      el('remaining-allocation').textContent = cents === null ? '' : currency.format((cents-visibleCents)/100) + ' allocated outside the preview.';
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
