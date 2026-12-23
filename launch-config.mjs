export function launchConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const port = Number(env.PORT || 5173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Set PORT to a valid port.');
  if (production && (!env.PUBLIC_ORIGIN || !env.DATA_DIR)) throw new Error('Production requires PUBLIC_ORIGIN and a persistent DATA_DIR.');
  const url = new URL(env.PUBLIC_ORIGIN || 'http://127.0.0.1:' + port);
  const loopback = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && !production)))
    throw new Error('PUBLIC_ORIGIN must be an HTTPS origin, or a local HTTP origin for development.');
  const bind = env.HOST || (production ? '0.0.0.0' : '127.0.0.1');
  if (url.protocol === 'http:' && !['127.0.0.1','localhost'].includes(bind))
    throw new Error('Public binding requires an HTTPS origin.');
  return {production, origin: url.origin, host: url.host, secure: url.protocol === 'https:', local: !env.PUBLIC_ORIGIN && !production,
    port, bind, trustProxy: env.TRUST_PROXY === '1', dataDir: env.DATA_DIR, stripeKey: env.STRIPE_SECRET_KEY,
    price: env.STRIPE_PRICE_ID, longTermPrice: env.STRIPE_LONG_TERM_PRICE_ID, signingSecret: env.STRIPE_WEBHOOK_SECRET, portal: env.STRIPE_PORTAL_CONFIG_ID,
    mailKey: env.RESEND_API_KEY, mailFrom: env.RESET_EMAIL_FROM};
}
