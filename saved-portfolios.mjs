import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {digest, readForm, readRecord, saveRecord, serialByKey, RequestError} from './account-storage.mjs';
import {marketTime} from './public/paper-engine.js';

const day = 86400000;
const shift = (date, days) => new Date(Date.parse(date) + days * day).toISOString().slice(0,10);
const amount = n => Number.isSafeInteger(n) && n >= 0 && n <= 1e15;
const summary = stock => stock ? {direction:stock.direction, thesis:stock.thesis, invalidation:stock.invalidation || stock.risk, evidence:stock.issuerEvidence?.fact || null, evidenceDate:stock.issuerEvidence?.published || null} : null;

export async function measureSaved(record, feed, now) {
  const today = marketTime(now).day;
  const start = shift(marketTime(Date.parse(record.savedAt)).day, 1);
  if (start >= today || record.checkedDay === today) return;
  const symbols = [...new Set(['SPY', ...record.positions.map(p => p.symbol)])];
  const complete = prices => symbols.every(symbol => Number.isFinite(prices[symbol]) && prices[symbol] > 0);
  if (!record.entry) {
    const date = await feed.firstSession(start, [shift(today,-1),shift(start,14)].sort()[0]);
    if (!date) return;
    const prices = await feed.dailyCloses(symbols,date,'raw',date);
    if (!complete(prices)) return;
    record.entry = {date,prices};
  }
  const date = await feed.lastSession(shift(today,-14),shift(today,-1));
  if (!date || date < record.entry.date) return;
  const entry = record.entry.date;
  const [open,close] = await Promise.all([entry,date].map(d => feed.dailyCloses(symbols,d,'all',entry)));
  if (!complete(open) || !complete(close)) return;
  const value = record.positions.reduce((sum,p) => sum + p.amount * close[p.symbol] / open[p.symbol],record.cash);
  record.mark = {date,value:Math.round(value),benchmark:Math.round(record.total * close.SPY / open.SPY)};
  record.checkedDay = today;
}

export function savedPortfolios(folder, feed, clock) {
  const serialize = serialByKey();
  return async function route(req,json,user,months,published) {
    const key = digest(user.email);
    const path = join(folder,key + '-' + months + '.json');
    const input = req.method === 'POST' ? await readForm(req) : null;
    const records = await serialize(path, async () => {
      const list = await readRecord(path) || [];
      const before = JSON.stringify(list);
      if (input) {
        if (!published || input.publication !== published.id) throw new RequestError(409,'The research changed. Reload before saving.');
        if (!Array.isArray(input.positions) || input.positions.length > 100 || !amount(input.cash) ||
          !amount(input.budget) || !input.budget || !input.positions.every(p => p && typeof p.symbol === 'string' &&
          /^[A-Z][A-Z0-9.-]{0,9}$/.test(p.symbol) && amount(p.amount) && p.amount > 0)) throw new RequestError(400,'Invalid portfolio amounts.');
        const positions = input.positions.map(({symbol,amount}) => ({symbol,amount})).sort((a,b)=>a.symbol.localeCompare(b.symbol));
        const total = positions.reduce((sum,p) => sum+p.amount,input.cash);
        if (new Set(positions.map(p=>p.symbol)).size !== positions.length || !amount(total) || total < input.budget || input.cash > input.budget)
          throw new RequestError(400,'Invalid portfolio total.');
        const savedAt = new Date(clock()).toISOString();
        const id = digest(JSON.stringify([marketTime(clock()).day,published.id,input.budget,input.cash,positions]));
        if (!list.some(r => r.id === id)) {
          if (list.length >= 100) throw new RequestError(409,'This horizon already has 100 saved portfolios.');
          const research = Object.fromEntries(positions.map(p=>[p.symbol,summary(published.stocks.find(s=>s.symbol===p.symbol))]));
          list.unshift({id,savedAt,total,budget:input.budget,cash:input.cash,positions,research});
        }
      }
      for (const record of list) {
        if (feed.configured().alpaca) {
          try { await measureSaved(record,feed,clock()); } catch { /* Keep the last dated observation until data returns. */ }
        }
      }
      if (JSON.stringify(list) !== before) {
        await mkdir(folder,{recursive:true});
        await saveRecord(path,list);
      }
      return list.map(record => ({...record,changes:record.positions.flatMap(({symbol}) => {
        const old = record.research[symbol], current = summary(published?.stocks.find(s=>s.symbol===symbol));
        if (JSON.stringify(old) === JSON.stringify(current)) return [];
        return [{symbol,before:old,after:current}];
      })}));
    });
    return json(200,{records});
  };
}
