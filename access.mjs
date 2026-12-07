import {validateOption,validateChart} from './public/research-data.js';
import {readReports,evaluateForecast} from './learning.mjs';
import {readRevisions} from './strategy.mjs';
import {evaluateCandidate} from './strategy-review.mjs';
import {freshness,validateStatusUpdate} from './public/lifecycle.js';
import {validateTradePlan} from './public/trade-plan.js';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {membershipAccounts} from './membership-accounts.mjs';
import {readRecord as read, readForm as body} from './account-storage.mjs';
export function workspaceAccess(root, config, options){
 const accounts=membershipAccounts(root,config,options), current=accounts.current;
 const pub=join(root,'published'),ready=mkdir(pub,{recursive:true});
 let statusQueue=Promise.resolve();
 async function withStatus(record){if(!record)return record;const folder=join(pub,'status',record.id);let names=[];try{names=await readdir(folder);}catch(e){if(e.code!=='ENOENT')throw e;}const events=await Promise.all(names.filter(n=>n.endsWith('.json')).sort().map(n=>read(join(folder,n))));const withdrawal=await read(join(pub,'withdrawals',record.id+'.json'));return {...record,statusHistory:events,withdrawal};}
 async function allSnapshots(){return Promise.all((await readdir(root)).filter(n=>n.endsWith('.json')).map(n=>read(join(root,n))));}
 async function published(includeWithdrawn=false){await ready;return (await Promise.all((await readdir(pub)).filter(x=>x.endsWith('.json')).map(n=>read(join(pub,n)).then(withStatus)))).filter(r=>r&&(includeWithdrawn||!r.withdrawal)).sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));}
 async function route(req,res,url,json){await ready;
  if(await accounts.route(req,res,url,json))return true;
  if(['/api/customer/reports','/api/customer/journal'].includes(url.pathname)){
   if(req.method!=='GET'){json(405,{error:'GET required.'});return true;}const u=await current(req);if(!u){json(401,{error:'Sign in to view your membership.'});return true;}if(u.role!=='admin'&&(u.subscription!=='active'||u.tier==='long_term')){json(403,{error:'The full membership includes trade reports and the results journal.'});return true;}if(url.pathname.endsWith('/journal')){const [publications,reports,snapshots]=await Promise.all([published(true),readReports(root),allSnapshots()]);json(200,{entries:publications.map(p=>{const source=reports.find(r=>r.id===p.sourceReportId);return {id:p.id,sourceReportId:p.sourceReportId||null,title:p.title,symbol:p.symbol,position:p.position,risk:p.risk,publishedAt:p.publishedAt,expiresAt:p.expiresAt,reason:p.reason,withdrawal:p.withdrawal,statusHistory:p.statusHistory,outcome:source?evaluateForecast(source,snapshots):{status:'unscored',reason:'No linked agent forecast.'},optionReturn:null};})});return true;}json(200,{reports:await published()});return true;
  }
  if(url.pathname==='/api/admin/strategy-reviews'){
   const u=await current(req);if(u?.role!=='admin'){json(u?403:401,{error:'Administrator sign-in required.'});return true;}
   try{const [revisions,reports,snapshots]=await Promise.all([readRevisions(root),readReports(root),allSnapshots()]);
    if(req.method==='GET'){json(200,{candidates:revisions.map(r=>({...r,evaluation:evaluateCandidate(r,reports,snapshots)}))});return true;}
    if(req.method!=='POST'){json(405,{error:'POST required.'});return true;}const b=await body(req),r=revisions.find(r=>r.id===b.id);if(!r||!['approve','reject'].includes(b.decision))throw new Error('Choose a valid proposal and decision.');if(r.review)throw new Error('This proposal already has a recorded decision.');if(typeof b.note!=='string'||b.note.trim().length<10||b.note.length>2000)throw new Error('Add a review reason of at least 10 characters.');const evaluation=evaluateCandidate(r,reports,snapshots);if(b.decision==='approve'&&!evaluation.ready)throw new Error('Forward evaluation requirements have not been met. Approval is blocked.');const review={decision:b.decision,note:b.note.trim(),createdAt:new Date().toISOString(),evaluation};await mkdir(join(root,'strategies','reviews'),{recursive:true});await writeFile(join(root,'strategies','reviews',r.id+'.json'),JSON.stringify(review),{flag:'wx'});json(200,{review});
   }catch(e){json(400,{error:e.code==='EEXIST'?'Review already recorded.':e.message});}return true;
  }
  if(url.pathname==='/api/admin/trade-status'){
   const u=await current(req);if(u?.role!=='admin'){json(u?403:401,{error:'Administrator sign-in required.'});return true;}
   if(req.method!=='POST'){json(405,{error:'POST required.'});return true;}
   try{const b=await body(req);if(!/^[a-f0-9-]{36}$/.test(b.id))throw new Error('Invalid publication.');const work=statusQueue.then(async()=>{const record=await withStatus(await read(join(pub,b.id+'.json')));if(!record)throw new Error('Publication not found.');const event=validateStatusUpdate(record,b);const folder=join(pub,'status',b.id);await mkdir(folder,{recursive:true});await writeFile(join(folder,String(record.statusHistory.length+1).padStart(6,'0')+'.json'),JSON.stringify(event),{flag:'wx'});return event;});statusQueue=work.catch(()=>{});json(200,{event:await work});}catch(e){json(400,{error:e.message});}return true;
  }
  if(url.pathname==='/api/admin/publications'){
   const u=await current(req);if(u?.role!=='admin'){json(u?403:401,{error:'Administrator sign-in required.'});return true;}
   if(req.method==='GET'){json(200,{reports:await published()});return true;}
   try{const b=await body(req);if(req.method==='DELETE'){if(!/^[a-f0-9-]{36}$/.test(b.id))throw new Error('Invalid publication.');if(!await read(join(pub,b.id+'.json')))throw new Error('Publication not found.');await mkdir(join(pub,'withdrawals'),{recursive:true});try{await writeFile(join(pub,'withdrawals',b.id+'.json'),JSON.stringify({at:new Date().toISOString(),reason:'Withdrawn by administrator; original publication retained.'}),{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}json(200,{ok:true});return true;}
    if(req.method!=='POST'){json(405,{error:'Method not allowed.'});return true;}
    const fields=['title','symbol','risk','position','entry','reason','analysis','invalidation','sources','asOf','expiresAt'];const record={};for(const f of fields){if(typeof b[f]!=='string'||!b[f].trim()||b[f].length>12000)throw new Error('Complete every publication field.');record[f]=b[f].trim();}
    if(!['Conservative','Balanced','Aggressive'].includes(record.risk))throw new Error('Select a risk mode.');if(!['Call scenario','Put scenario','Wait / no trade'].includes(record.position))throw new Error('Select a position.');if(!Number.isFinite(Date.parse(record.asOf))||!Number.isFinite(Date.parse(record.expiresAt))||Date.parse(record.asOf)>Date.now()+60000||Date.parse(record.expiresAt)<=Date.now()||Date.parse(record.expiresAt)<=Date.parse(record.asOf))throw new Error('Use a valid observation time and future expiry.');if(b.reviewed!==true)throw new Error('Review and approve the customer-facing content first.');
    if(record.position!=='Wait / no trade'&&freshness(record).stale)throw new Error('Data is over 30 minutes old. Review fresh evidence before publishing a directional plan.');
    if(b.sourceReportId){if(!/^[a-f0-9-]{36}$/.test(b.sourceReportId))throw new Error('Invalid source report.');const source=await read(join(root,'reports',b.sourceReportId+'.json'));if(!source||!/^[a-f0-9-]{36}$/.test(source.snapshotId))throw new Error('Source report not found.');const snapshot=await read(join(root,source.snapshotId+'.json'));if(!snapshot||snapshot.symbol!==record.symbol||Math.abs(Date.parse(snapshot.asOf)-Date.parse(record.asOf))>=60000)throw new Error('Publication must retain the source snapshot symbol and observation time.');record.asOf=snapshot.asOf;if(record.position!=='Wait / no trade'&&(freshness(snapshot).stale||!source.policyDecision?.accepted))throw new Error('Source report is stale or its directional outlook was withheld. Use Wait or obtain fresh approved analysis.');record.sourceReportId=b.sourceReportId;}
    record.tradePlan=validateTradePlan(record.position,b.tradePlan);
    record.optionDetails=validateOption(b.optionDetails,record.position);record.chartData=validateChart(b.chartData,record.asOf);if(record.tradePlan&&record.optionDetails)record.tradePlan.contract=record.symbol+' '+record.optionDetails.strike+' '+record.optionDetails.type.toUpperCase()+' · '+record.optionDetails.expiration;
    record.id=randomUUID();record.publishedAt=new Date().toISOString();record.author=u.email;await writeFile(join(pub,record.id+'.json'),JSON.stringify(record),{flag:'wx'});json(201,{report:record});
   }catch(e){json(400,{error:e.code==='ENOENT'?'Publication not found.':e.message});}return true;
  }
  return false;
 }
 async function planEvents(){
  const events=[];
  for(const p of await published(true)){
   if (p.symbol!=='SPY') continue;
   const option=p.optionDetails;
   const contract=option?'SPY'+option.expiration.replaceAll('-','').slice(2)+(option.type==='call'?'C':'P')+String(Math.round(option.strike*1000)).padStart(8,'0'):null;
   const base={topic:'spy',title:p.title,contract,publishedAt:p.publishedAt,expiresAt:p.expiresAt,
     closedAt:p.statusHistory.find(e=>['cancelled','target','stopped'].includes(e.status))?.recordedAt??p.withdrawal?.at};
   events.push({...base,id:p.id+'-published',at:p.publishedAt,status:'Published',detail:p.entry});
   for (const [i,e] of p.statusHistory.entries()) if (['entered','cancelled'].includes(e.status))
    events.push({...base,id:p.id+'-'+i,at:e.recordedAt,status:e.status==='entered'?'Entry confirmed':'Cancelled',detail:e.note});
   if (p.withdrawal) events.push({...base,id:p.id+'-withdrawn',at:p.withdrawal.at,status:'Withdrawn',detail:p.withdrawal.reason});
  }
  return events;
 }
 return {route,current,planEvents,recipient:accounts.recipient};
}
