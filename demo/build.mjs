import {readFile, writeFile} from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const pageFiles = {home:'customer.html', lab:'paper-lab.html', basket:'stock-portfolio.html', plans:'billing.html'};
const paths = {
  '/':'home', '/agent-lab':'lab', '/research/day-trading':'lab', '/research/short-term':'lab',
  '/research/stock-portfolio':'basket', '/research/long-term':'basket', '/billing':'plans'
};
const pages = {};
const fixtures = await read('demo/fixtures.js');
const safeJSON = value => JSON.stringify(value).replaceAll('<','\\u003c');

for (const [name, file] of Object.entries(pageFiles)) {
  let html = await read('public/' + file);
  for (const [tag, path] of [...html.matchAll(/<link rel="stylesheet" href="\/([^"]+)">/g)]) {
    const css = (await read('public/' + path)).replace(/@import url\([^\n]+\);/g, '');
    html = html.replace(tag, () => '<style>' + css + '</style>');
  }
  html = html.replace(/<a class="account-link"[^<]*>Account<\/a>/, '<span class="preview-note">Demo</span>')
    .replace('<a href="/admin">Administrator</a>','')
    .replace('<!-- trading horizons -->','');
  if (name === 'home') html = html.replace('<section id="account"', '<section hidden id="account"');
  if (name === 'basket') {
    html = html.replace('<h1>Long-term stock portfolio</h1>', '<h1>Long-term stock portfolio</h1><p id="demo-assumptions">Sample research, prices and benchmark returns.</p>')
      .replace('id="budget" type=', 'id="budget" value="1000" type=')
      .replace('<p><a href="/research/long-term">Browse long-term outlooks</a></p>', '');
  }
  if (name === 'lab') html = html.replace('<div class="modes" aria-label="Lab mode">', '<div hidden class="modes" aria-label="Lab mode">');
  if (name === 'plans') {
    html = html.replace(/<section class="panel" aria-label="Membership status">[\s\S]*?<section id="account"[^>]*><\/section>/,
      '<section id="demo-checkout" class="panel" tabindex="-1"><h2>Checkout preview</h2><p id="demo-selection" role="status"></p><p>This demo uses sample data. Payments and account creation are disabled.</p></section>');
  }
  html = html.replace(/(<a\b[^<>]*?)href="(\/[^"]*)"/g, (original, prefix, href) => {
    const url = new URL(href, 'https://demo.invalid');
    const page = paths[url.pathname];
    if (!page) return original;
    const tier = url.searchParams.get('plan');
    const suffix = page === 'plans' && ['long_term','full'].includes(tier)
      ? '/' + tier + (url.hash === '#account' ? '/review' : '') : '';
    const route = page + suffix;
    return prefix + 'data-demo-route="' + route + '" href="__DEMO_URL__#' + route + '"';
  });
  const entry = html.match(/<script type="module" src="\/([^"]+)"><\/script>/)[1];
  const imports = {};
  async function addModule(path) {
    const key = 'hth/' + path;
    if (Object.hasOwn(imports, key)) return;
    let source = await read('public/' + path);
    if (path === 'stock-portfolio.js') {
      source = source.replace('Estimated using the latest available Alpaca IEX trade within four days.', 'Estimated using fictional demo prices.');
    }
    const deps = [...source.matchAll(/(?:from\s*|import\s*)['"]\.\/([^'"]+)['"]/g)].map(match => match[1]);
    source = source.replace(/((?:from\s*|import\s*)['"])\.\//g, '$1hth/');
    imports[key] = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(source);
    for (const dep of deps) await addModule(dep);
  }
  let boot;
  if (name === 'plans') {
    boot = [
      "const tier = document.documentElement.dataset.demoPlan;",
      "for (const card of document.querySelectorAll('[data-tier]')) {",
      "  const selected = card.dataset.tier === tier;",
      "  card.classList.toggle('is-selected', selected);",
      "  card.querySelector('.plan-choice').hidden = !selected;",
      "}",
      "document.querySelector('#demo-selection').textContent = tier === 'full' ? 'Full membership · $26.99 USD per month.' : tier === 'long_term' ? 'Long-term stock research · $7.99 USD per month.' : 'Choose a plan above to review the monthly price.';",
      "if (document.documentElement.dataset.demoReview === 'true') document.querySelector('#demo-checkout').focus();"
    ].join('\n');
  } else {
    await addModule(entry);
    boot = "import 'hth/" + entry + "';";
  }
  const scripts = '<script>' + fixtures + '</script><script type="importmap">' + safeJSON({imports}) + '</script><script type="module">' + boot + '</script>';
  pages[name] = html.replace(/<script type="module" src="[^"]+"><\/script>/, () => scripts);
}
const shell = await read('demo/shell.html');
const output = shell.replace('/* DEMO_PAGES */ {}', () => safeJSON(pages));
if (process.argv.includes('--check')) {
  if (output !== await read('demo/index.html')) throw new Error('Regenerate the demo with node demo/build.mjs');
} else {
  await writeFile(new URL('demo/index.html', root), output);
}
