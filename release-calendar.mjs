import {marketTime} from './public/paper-engine.js';
const source='https://www.bls.gov/schedule/news_release/bls.ics';
const two=n=>String(n).padStart(2,'0');

// Keep floating BLS times in Eastern time. UTC events need DST-aware conversion.
export function releases(text,now) {
  if (!text.includes('BEGIN:VCALENDAR')) throw Error('Missing calendar');
  const events=new Map(),today=marketTime(now).day;
  for (const item of text.replace(/\r?\n[ \t]/g,'').split('BEGIN:VEVENT').slice(1)) {
    const event=item.split('END:VEVENT')[0];
    if (/^STATUS:CANCELLED/im.test(event)) continue;
    const title=event.match(/^SUMMARY(?:;[^:\r\n]*)?:(.+)$/im)?.[1]?.replace(/\\([,;])/g,'$1').trim().slice(0,150);
    const dt=event.match(/^DTSTART([^:\r\n]*):(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(?:\d\d)?(Z?)\s*$/im);
    if (!title||!dt) continue;
    const [,params,y,m,d,h,min,z]=dt;
    if (!z && /TZID/i.test(params) && !/Eastern|New_York/i.test(params)) continue;
    const unix=Date.parse(y+'-'+m+'-'+d+'T'+h+':'+min+'Z');
    if (!Number.isFinite(unix)) continue;
    const {day,minute}=z?marketTime(unix):{day:y+'-'+m+'-'+d,minute:+h*60+Number(min)};
    if (day<today) continue;
    const time=two(Math.floor(minute/60))+':'+two(minute%60);
    events.set(day+time+title,{day,time,title});
  }
  return [...events.values()].sort((a,b)=>(a.day+a.time).localeCompare(b.day+b.time)).slice(0,10);
}

export function calendarFeed(read=fetch,clock=Date.now) {
  let pending,cache,expires=0;
  return async function calendar() {
    if (pending) return pending;
    if (clock()<expires) return cache;
    pending=(async()=>{
      try {
        const res=await read(source,{signal:AbortSignal.timeout(4500),headers:{accept:'text/calendar'}});
        if (!res.ok) throw Error('Calendar unavailable');
        const events=releases(await res.text(),clock());
        if (!events.length) throw Error('No upcoming releases');
        expires=clock()+3600000;
        cache={events,checked:new Date(clock()).toISOString()};
      } catch {
        expires=clock()+300000;
        cache={events:[],unavailable:true};
      }
      return cache;
    })().finally(()=>{pending=null;});
    return pending;
  };
}
