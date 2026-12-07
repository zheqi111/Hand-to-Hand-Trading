import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {execFileSync} from 'node:child_process';

execFileSync(process.execPath, ['demo/build.mjs', '--check'], {stdio:'inherit'});

const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_BIN});
const origin = process.env.DEMO_ORIGIN || 'http://localhost:5173/';
try {
  for (const size of [{width:1440,height:900}, {width:390,height:844}]) {
    const page = await browser.newPage({viewport:size});
    const problems = [];
    page.on('pageerror', error => problems.push(error.message));
    page.on('request', req => { if (/^https?:/.test(req.url()) && !req.url().startsWith(origin)) problems.push(req.url()); });
    await page.goto(origin);
    const app = page.frameLocator('#app');
    const link = name => app.getByRole('link', {name,exact:true});
    const button = name => app.getByRole('button', {name,exact:true});
    const home = async () => {
      await link('Hand to Hand home').click();
      await app.getByRole('heading',{name:'We tell you what to trade.'}).waitFor();
    };
    const fits = async () => assert.ok(await app.locator('body').evaluate(body =>
      body.scrollWidth <= body.ownerDocument.documentElement.clientWidth + 1), 'Page wider than viewport');
    for (const label of ['Explore Long Term','Explore Day Trade']) {
      await link(label).waitFor();
      const box = await link(label).boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= size.height, label + ' must be visible on arrival');
    }
    await fits();
    assert.equal(await link('Explore Long Term').getAttribute('href'), origin + '#basket');
    assert.equal(await link('Explore Day Trade').getAttribute('href'), origin + '#lab');
    await link('Preview the free basket').click();
    await app.getByText('6 of 20 stocks visible').waitFor();
    await app.locator('#preview-budget').fill('2000');
    assert.equal(await app.locator('#preview-rows td').first().textContent(),'$100.00');
    await app.locator('#member-workspace summary').first().click();
    await app.locator('.trade-card').first().waitFor();
    await button('Conservative').click();
    assert.equal(await app.locator('.trade-card').count(),0);
    await link('Explore Long Term').click();
    await app.locator('#allocation table').waitFor();
    await app.getByText('Why MSFT?', {exact:true}).click();
    await app.getByRole('link',{name:'Demo assumption'}).first().waitFor();
    await app.locator('#sizing-rule').selectOption('cap');
    await button('Save this basket').click();
    await app.getByText('Basket saved.',{exact:true}).waitFor();
    await app.locator('#saved-baskets summary').first().click();
    assert.match(await app.locator('#saved-baskets').innerText(), /SPY/);
    await app.locator('#sizing-rule').selectOption('equal');
    await app.locator('#mode').selectOption('whole');
    await app.locator('#budget').fill('500');
    await button('Calculate allocation').click();
    await app.locator('.activity-panel[data-state="complete"]').waitFor();
    assert.match(await app.locator('#allocation-status').innerText(),/Cash remaining/);
    assert.equal(await app.locator('#allocation tbody tr').count(),3);
    await app.locator('#months').selectOption('3');
    await app.locator('#track-table tbody tr').first().waitFor();
    await fits();
    await link('Plans').click();
    await app.locator('[data-tier="long_term"].is-selected').waitFor();
    await link('Choose Long Term').click();
    await app.locator('#demo-checkout:focus').waitFor();
    assert.match(await app.locator('#demo-selection').innerText(),/\$7\.99 USD per month/);
    await home();
    await link('Explore Day Trade').click();
    await button('Run replay').click();
    await app.getByText('Replay complete · 29 closed trades.').waitFor();
    assert.equal(await app.locator('#count').textContent(),'29');
    await button('Spread trial').click();
    assert.match(await app.locator('#rows').innerText(),/20% trial/);
    await page.emulateMedia({reducedMotion:'reduce'});
    await app.locator('#target').fill('100');
    await button('Run replay').click();
    await app.getByText('Replay complete · 0 closed trades.').waitFor();
    assert.equal(await app.locator('#count').textContent(),'0');
    await fits();
    await link('View $26.99 plan').click();
    await app.locator('[data-tier="full"].is-selected').waitFor();
    for (const [name, price] of [['Long Term','$7.99 USD / month'],['Full membership','$26.99 USD / month']]) {
      assert.ok((await app.getByRole('region',{name,exact:true}).innerText()).includes(price));
    }
    await link('Choose Full membership').click();
    await app.locator('#demo-checkout:focus').waitFor();
    assert.match(await app.locator('#demo-selection').innerText(),/\$26\.99 USD per month/);
    await fits();
    await page.evaluate(() => history.back());
    await page.waitForURL('**/#plans/full');
    await app.locator('[data-tier="full"].is-selected').waitFor();
    await link('Open the stock portfolio').click();
    await app.locator('#allocation table').waitFor();
    assert.deepEqual(problems,[]);
    await page.close();
    console.log('Passed both strategy paths, allocation, SPY, replay, reduced motion and plan selection at '+size.width+'px.');
  }
} finally {
  await browser.close();
}
