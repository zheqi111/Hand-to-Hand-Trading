import {MINUTE} from './paper-engine.js';

// Fictional prices and quotes. Reproducible examples exercise both trend entries and losses.
export function sampleTape() {
  const frames = [];
  let seed = 793;
  function noise() {seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296 - 0.5;}
  const cents = n => Math.round(n * 100) / 100;
  const dates = ['2026-11-16','2026-11-17','2026-11-18'];
  for (const [day,date] of dates.entries()) {
    const start = Date.parse(date + 'T14:30:00Z'), base = 520 + day * 2;
    let last = base, priorFlow = base, premiumC = 3.2, premiumP = 3.2;
    const strike = String(base * 1000).padStart(8,'0');
    for (let i=0; i<390; i++) {
      const t = start+i*MINUTE, now = t+MINUTE+4000;
      let drift = 0.049 * Math.sign(Math.sin((i+13)/29));
      if (i<30) drift = day===1 ? (i<7 ? 0.09 : -0.075) : day===2 ? -0.076 : 0.078;
      const change = drift + noise()*0.20 + 0.055*Math.sin(i*1.23);
      const close = cents(last+change);
      const bar = {time:new Date(t).toISOString(),open:last,high:cents(Math.max(last,close)+0.008+Math.abs(noise())*0.04),
        low:cents(Math.min(last,close)-0.008-Math.abs(noise())*0.04),close,volume:Math.round(60000+Math.abs(noise())*115000)};
      bar.vwap = cents((bar.high+bar.low+close)/3);
      const volShock = noise()*0.15 + (i%57===0 ? -0.4 : 0);
      premiumC = Math.max(0.4,premiumC*0.96 + 0.04*Math.max(0.5,3.2+(close-base)*0.65) + change*1.6+volShock);
      premiumP = Math.max(0.4,premiumP*0.96 + 0.04*Math.max(0.5,3.2-(close-base)*0.65) - change*1.6+volShock);
      const qt = new Date(now-500).toISOString();
      const quotes = [['C',premiumC],['P',premiumP]].map(([side,premium])=>({
        id:'SPY261120'+side+strike,time:qt,bid:cents(premium-0.03),ask:cents(premium+0.03)
      }));
      frames.push({at:new Date(now).toISOString(),bar,quotes,gex:{time:qt,net:(day===1?1:-1)*(9e7+2e7*Math.sin(i/44))},
        pool:{time:qt,level:cents(priorFlow)}});
      last = close; priorFlow = priorFlow*0.82+close*0.18;
    }
  }
  return {symbol:'SPY',source:'Synthetic sample',frames};
}
