import {randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {mkdir, readFile, writeFile, unlink, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {isIP} from 'node:net';
import {digest, readRecord, saveRecord, readForm, serialByKey, RequestError} from './account-storage.mjs';
import {membershipBilling} from './billing.mjs';

const derive = promisify(scrypt);
const lifetime = 8 * 3600000, resetLifetime = 30 * 60000;
const validEmail = email => typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const validPassword = pass => typeof pass === 'string' && pass.length >= 12 && pass.length <= 256;
const normalize = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const opaque = () => randomBytes(32).toString('hex');
const tokenFrom = req => /(?:^|;\s*)hth_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
const publicUser = u => u ? {email:u.email,role:u.role,subscription:u.subscription,tier:u.tier} : null;
const clearFile = path => unlink(path).catch(e => {if (e.code !== 'ENOENT') throw e;});
const passwordFields = async password => {
  const salt = randomBytes(16).toString('hex');
  return {salt,hash:(await derive(password,salt,64)).toString('hex')};
};

export function membershipAccounts(root,config,options={}) {
  const {fetcher=fetch,now=Date.now} = options;
  const billing = membershipBilling(root,config,options);
  const accounts = join(root,'accounts'), sessions = join(accounts,'sessions');
  const setupFile = join(accounts,'setup-code.txt');
  const lock = serialByKey(), attempts = new Map();
  const accountPath = id => join(accounts,id+'.json');
  const sessionPath = token => join(sessions,digest(token)+'.json');
  const ready = (async () => {
    await mkdir(sessions,{recursive:true,mode:0o700});
    if (!await readRecord(accountPath('admin'))) {
      try { await writeFile(setupFile,opaque(),{flag:'wx',mode:0o600}); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  })();
  let nextSweep = 0;
  function limited(key,limit,window) {
    let rate = attempts.get(key);
    if (!rate || rate.until <= now()) {rate={count:0,until:now()+window};attempts.set(key,rate);}
    if (now() >= nextSweep) {
      nextSweep = now()+60000;
      for (const [k,v] of attempts) if (v.until <= now()) attempts.delete(k);
    }
    return ++rate.count > limit;
  }
  let nextPrune=0;
  async function pruneSessions() {
    if (now()<nextPrune) return;
    nextPrune=now()+3600000;
    for (const name of await readdir(sessions)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const path=join(sessions,name), session=await readRecord(path);
      if (session && session.until<=now()) await clearFile(path);
    }
  }
  async function findId(email) {
    return (await readRecord(accountPath('admin')))?.email === email ? 'admin' : digest(email);
  }
  async function current(req) {
    await ready;
    const token=tokenFrom(req); if (!token) return null;
    const session=await readRecord(sessionPath(token));
    if (!session || session.until<=now()) return null;
    const user=await readRecord(accountPath(session.id));
    if (!user || (user.sessionVersion || 0)!==session.version) return null;
    return {...user,...await billing.entitlements(user)};
  }
  function cookie(res,token,ttl) {
    res.setHeader('Set-Cookie','hth_session='+token+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+ttl+(config.secure?'; Secure':''));
  }
  async function resetEmail(email,url) {
    const response=await fetcher('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+config.mailKey,'Content-Type':'application/json'},
      body:JSON.stringify({from:config.mailFrom,to:[email],subject:'Reset your Hand to Hand password',
        text:'Open this link within 30 minutes to choose a new password.\n\n'+url+'\n\nIf you did not request a reset, you can ignore this email.'})});
    if (!response.ok) throw new Error('Reset email delivery failed.');
  }
  async function issueReset(email) {
    const id=await findId(email);
    await lock(id,async () => {
      const path=accountPath(id),u=await readRecord(path);
      if (!u || (u.reset && u.reset.sentAt>now()-60000)) return;
      const token=opaque(), previous=u.reset;
      u.reset={hash:digest(token),until:now()+resetLifetime,sentAt:now()};
      await saveRecord(path,u);
      try { await resetEmail(email,config.origin+'/reset-password#'+id+'.'+token); }
      catch (err) {u.reset=previous;await saveRecord(path,u);throw err;}
    });
  }
  async function route(req,res,url,json) {
    const path=url.pathname;
    if (path.startsWith('/api/billing')) {
      const u=path==='/api/billing/webhook'?null:await current(req);
      return billing.route(req,url,u,json);
    }
    if (!['/api/account','/api/account/register','/api/account/login','/api/account/logout','/api/account/setup',
      '/api/account/forgot-password','/api/account/reset-password'].includes(path)) return false;
    await ready;
    if (path==='/api/account' && req.method==='GET') {
      json(200,{user:publicUser(await current(req)),adminExists:Boolean(await readRecord(accountPath('admin'))),
        billingConnected:billing.connected,plans:await billing.offers(), billingTestMode:/^(sk|rk)_test_/.test(config.stripeKey || ''),resetAvailable:Boolean(config.mailKey && config.mailFrom)}); return true;
    }
    if (req.method!=='POST' || path==='/api/account') throw new RequestError(405,'Method unavailable.');
    if (path.endsWith('/logout')) {
      const token=tokenFrom(req); if (token) await clearFile(sessionPath(token));
      cookie(res,'',0);json(200,{ok:true});return true;
    }
    const forwarded=req.headers['x-real-ip'];
    const ip=config.trustProxy && typeof forwarded==='string' && isIP(forwarded)?forwarded:req.socket.remoteAddress;
    if (limited('auth:'+ip,30,60000)) throw new RequestError(429,'Too many attempts. Try again in a minute.');
    const b=await readForm(req), email=normalize(b.email);
    if (path.endsWith('/forgot-password')) {
      if (!config.mailFrom || !config.mailKey) throw new RequestError(503,'Email recovery is currently unavailable.');
      if (!validEmail(email)) throw new RequestError(400,'Enter a valid email address.');
      if (!limited('reset:'+digest(email),3,15*60000)) {
        // Return the same response before mail delivery for known and unknown addresses.
        void issueReset(email).catch(() => console.error('Password reset email delivery failed.'));
      }
      json(202,{ok:true});return true;
    }
    if (path.endsWith('/reset-password')) {
      const match=/^(admin|[a-f0-9]{64})\.([a-f0-9]{64})$/.exec(String(b.token || ''));
      if (!validPassword(b.password)) throw new RequestError(400,'Use a password of 12 to 256 characters.');
      const invalid=()=>new RequestError(400,'This reset link is invalid or has expired.');
      if (!match) throw invalid();
      await lock(match[1],async () => {
        const path=accountPath(match[1]), u=await readRecord(path);
        if (!u?.reset || u.reset.until<=now() || !timingSafeEqual(Buffer.from(digest(match[2])),Buffer.from(u.reset.hash))) throw invalid();
        Object.assign(u,await passwordFields(b.password));
        u.sessionVersion=(u.sessionVersion || 0)+1; delete u.reset; await saveRecord(path,u);
      });
      json(200,{ok:true});return true;
    }
    if (!validEmail(email) || !validPassword(b.password)) throw new RequestError(400,'Enter a valid email and a password of 12 to 256 characters.');
    if (limited('acct:'+digest(email),12,60000)) throw new RequestError(429,'Too many attempts. Try again in a minute.');
    const setup=path.endsWith('/setup'), login=path.endsWith('/login');
    const id=setup?'admin':await findId(email);
    const authenticate=()=>lock(id,async () => {
      const location=accountPath(id);let u=await readRecord(location);
      if (login) {
        const hash=await derive(b.password,u?.salt || 'missing-user',64);
        if (!u || !timingSafeEqual(hash,Buffer.from(u.hash,'hex'))) throw new RequestError(400,'Email or password is incorrect.');
      } else {
        if (u || (setup && await readRecord(accountPath(digest(email)))) || (!setup && (await readRecord(accountPath('admin')))?.email===email))
          throw new RequestError(409,'Account already exists. Sign in instead.');
        if (setup && (await readFile(setupFile,'utf8')).trim()!==b.setupCode) throw new RequestError(400,'The administrator setup code is incorrect.');
        u={email,...await passwordFields(b.password),role:setup?'admin':'customer',subscription:'inactive',createdAt:new Date(now()).toISOString()};
        await saveRecord(location,u);
      }
      const token=opaque();
      await saveRecord(sessionPath(token),{id,version:u.sessionVersion || 0,until:now()+lifetime});
      cookie(res,token,lifetime/1000);
      return {...u,...await billing.entitlements(u)};
    });
    const u=login?await authenticate():await lock('registration',authenticate);
    void pruneSessions().catch(()=>console.error('Session cleanup failed.'));
    json(200,{user:publicUser(u)});return true;
  }
  async function recipient(id) {
    const u=await readRecord(accountPath(id));
    return u && {email:u.email,role:u.role,...await billing.entitlements(u)};
  }
  return {current,route,recipient};
}
