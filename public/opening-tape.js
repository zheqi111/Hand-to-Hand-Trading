import {sampleTape} from './paper-sample.js';

const dollars = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});
const clock = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false});

import {ticker,sessionTime} from './terminal.js';
export function showOpeningTape() {
  const strip=ticker(document.getElementById('prices'));
  const samples=['SPY','QQQ','NVDA','TSLA','AMD','AAPL'].map(symbol=>sampleTape(symbol));
  const canvas = document.getElementById('tape-chart');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const session=samples.map(t=>t.frames.filter(f=>f.bar.time.startsWith(t.frames.at(-1).bar.time.slice(0,10))));
  const bars=session[0].slice(0,90).map(frame=>frame.bar);
  const quote = document.getElementById('tape-close');
  const delta = document.getElementById('tape-delta');
  const ranges = document.querySelectorAll('[data-minutes]');
  let minutes = 15;

  const slider = document.getElementById('minute-index');
  const inspector = document.querySelector('.minute-inspector');
  const averageToggle = document.getElementById('show-average');
  function draw() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const series = bars.slice(0, minutes);
    const first = series[0], last = series.at(-1);
    const move = last.close - first.open;
    const change = (move >= 0 ? '+' : '') + (100 * move / first.open).toFixed(2) + '%';
    quote.textContent = dollars.format(last.close);
    delta.textContent = change + ' from open';
    const top = 10, bottom = height * .75;
    const right = width - 48;
    const step = right / series.length;
    const high = Math.max(...series.map(bar => bar.high));
    const low = Math.min(...series.map(bar => bar.low));
    document.getElementById('session-high').textContent = dollars.format(high);
    document.getElementById('session-low').textContent = dollars.format(low);
    const selected = Number(slider.value) - 1;
    const bar = series[selected];
    const i=inspector.open ? selected : minutes-1;
    strip(session.map((frames,j)=>({symbol:samples[j].symbol,close:frames[i].bar.close,base:frames[0].bar.open})),
      'Simulated · from open',sessionTime(session[0][i].at));
    document.getElementById('minute-reading').textContent = clock.format(new Date(bar.time)) + ' ET · Open ' + dollars.format(bar.open) + ' · Close ' + dollars.format(bar.close) + ' · Volume ' + bar.volume.toLocaleString('en-US');
    document.getElementById('minute-back').disabled = selected === 0;
    document.getElementById('minute-next').disabled = selected === minutes - 1;
    slider.setAttribute('aria-valuetext', clock.format(new Date(bar.time)) + ' Eastern time');
    const reading = document.getElementById('minute-reading');
    reading.textContent += ' · High ' + dollars.format(bar.high) + ' · Low ' + dollars.format(bar.low);
    reading.textContent += ' · Minute change ' + ((bar.close / bar.open - 1) * 100).toFixed(2) + '%';
    const span = Math.max(high - low, .01);
    const priceY = price => top + (high - price) / span * (bottom - top);
    const line = (x1, y1, x2, y2, color) => {
      ctx.strokeStyle = color;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    };
    ctx.font = '10px Consolas, monospace';
    ctx.fillStyle = '#bbcbd0';
    ctx.textAlign = 'left';
    for (let level = 0; level < 4; level++) {
      const y = top + (bottom - top) * level / 3;
      line(0, y, right, y, '#33464c');
      ctx.fillText((high - level * span / 3).toFixed(2), right + 8, y + 3);
    }
    const volumeBottom = height - 22;
    const maxVolume = Math.max(...series.map(bar => bar.volume));
    let volume = 0, value = 0;
    const average = [];
    series.forEach((bar, i) => {
      const x = step * (i + .5);
      const color = bar.close >= bar.open ? '#7dd6c3' : '#e39b89';
      const body = Math.max(1, step * .58);
      line(x, priceY(bar.high), x, priceY(bar.low), color);
      ctx.fillStyle = color;
      ctx.fillRect(x - body / 2, priceY(Math.max(bar.open, bar.close)), body, Math.max(1.4, Math.abs(priceY(bar.open) - priceY(bar.close))));
      const volHeight = (volumeBottom - bottom - 6) * bar.volume / maxVolume;
      ctx.fillStyle = '#4d7478';
      ctx.fillRect(x - body / 2, volumeBottom - volHeight, body, volHeight);
      volume += bar.volume;
      value += bar.vwap * bar.volume;
      average.push(priceY(value / volume));
    });
    ctx.beginPath();
    average.forEach((y, i) => i ? ctx.lineTo(step * (i + .5), y) : ctx.moveTo(step / 2, y));
    ctx.strokeStyle = '#e9bd75'; ctx.lineWidth = 1.6; if (averageToggle.checked) ctx.stroke();
    if (inspector.open) {
      const x = step * (selected + .5);
      ctx.setLineDash([3, 3]); line(x, top, x, volumeBottom, '#f0ece0'); ctx.setLineDash([]);
    }
    ctx.fillStyle = '#bbcbd0';
    for (const [index, align] of [[0,'left'],[Math.floor(minutes / 2),'center'],[minutes - 1,'right']]) {
      ctx.textAlign = align;
      const x = index === 0 ? 0 : index === minutes - 1 ? right : step * (index + .5);
      ctx.fillText(clock.format(new Date(series[index].time)), x, height - 5);
    }
    canvas.setAttribute('aria-label', 'Simulated SPY opening ' + minutes + ' minutes. Open ' + dollars.format(first.open) + ', close ' + quote.textContent + ', ' + change + '. Candlesticks, session VWAP and volume. Times in New York.');
  }

  document.getElementById('minute-back').onclick = () => { slider.stepDown(); draw(); };
  document.getElementById('minute-next').onclick = () => { slider.stepUp(); draw(); };
  canvas.addEventListener('click', event => {
    const width = canvas.clientWidth - 48;
    if (event.offsetX >= width || width <= 0) return;
    slider.value = 1 + Math.floor(event.offsetX * minutes / width);
    inspector.open = true;
    draw();
  });
  slider.addEventListener('input', draw);
  inspector.addEventListener('toggle', draw);
  averageToggle.addEventListener('change', draw);
  ranges.forEach(button => button.addEventListener('click', () => {
    minutes = Number(button.dataset.minutes);
    slider.max = minutes; slider.value = minutes;
    ranges.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    draw();
  }));
  new ResizeObserver(draw).observe(canvas);
  draw();
  return samples;
}
