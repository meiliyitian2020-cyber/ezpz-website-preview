const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');

const KEY = 'ezpz-preview-cookies';
const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844 };
const policyRoute = '#/policy/cookies';
const types = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' };

async function startLocalServer() {
  const dist = path.resolve(process.env.EZPZ_COOKIE_DIST || 'dist');
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname;
    const file = name === '/' ? path.join(dist, 'index.html') : path.join(dist, name);
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/?lang=zh` };
}

async function storageState(page) {
  const storage = await page.evaluate(async () => ({
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
    indexedDB: (await indexedDB.databases()).map(db => db.name).sort(),
  }));
  return { ...storage, cookies: (await page.context().cookies()).map(cookie => cookie.name).sort() };
}

const empty = { local: [], session: [], indexedDB: [], cookies: [] };
const dialog = page => page.locator('#cookie-preferences');
const setting = page => page.locator('#site-footer [data-action=cookies]:visible');
const choice = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY);
const action = (page, name) => dialog(page).locator(`[data-action=cookie-${name}]`);

async function waitForRender(page) {
  await page.locator('#main-content > :first-child').first().waitFor({ state: 'attached' });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function noDialog(page) {
  await waitForRender(page);
  await dialog(page).waitFor({ state: 'detached' });
  assert.equal(await page.locator('.dialog-backdrop').count(), 0);
  assert.equal(await page.locator('body').evaluate(body => body.style.overflow), '');
}

async function reload(page) {
  if (process.env.EZPZ_COOKIE_REOPEN === '1') {
    // A fresh same-origin document exercises the same persisted state when a
    // remote cache does not reliably respond to conditional reload requests.
    const url = new URL(page.url());
    url.searchParams.set('cookieQaReopen', Date.now().toString());
    return page.goto(url.href, { waitUntil: 'commit' });
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await page.reload({ waitUntil: 'commit', timeout: 18_000 });
    } catch (error) {
      if (attempt === 2 || (error.name !== 'TimeoutError' && !error.message.includes('net::ERR_ABORTED'))) throw error;
    }
  }
}

async function runScenario(browser, url, viewport, name, callback, seed) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = await context.newPage(), reqs = [], errors = [], failed = [];
  page.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(40_000);
  if (seed) await page.addInitScript(seed.script, seed.argument);
  page.on('request', request => reqs.push({ url: request.url(), type: request.resourceType() }));
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (response.status() >= 400) failed.push(response.status()); });
  const to = async (route = '#/home') => {
    const response = await page.goto(url + route, { waitUntil: 'commit' });
    if (response) assert.equal(response.status(), 200);
    await waitForRender(page);
  };
  try {
    const detail = await callback(page, to);
    const origin = new URL(url).origin;
    const unexpected = reqs.filter(r => {
      const requested = new URL(r.url);
      const isFavicon = r.type === 'other' && requested.pathname.endsWith('/assets/ezpz-favicon.png');
      return requested.origin !== origin || (!isFavicon && !['document', 'image', 'font', 'media'].includes(r.type));
    });
    assert.deepEqual(unexpected, [], 'only same-origin page and assets expected');
    assert.deepEqual(errors, []);
    assert.deepEqual(failed, []);
    console.log(JSON.stringify({ width: viewport.width, name, requestTypes: [...new Set(reqs.map(x => x.type))], ...detail }));
  } finally {
    await context.close();
  }
}

async function verify(browser, url, viewport) {
  const scenario = (name, callback, seed) => {
    if (!process.env.EZPZ_COOKIE_ONLY || new RegExp(process.env.EZPZ_COOKIE_ONLY).test(name)) {
      return runScenario(browser, url, viewport, name, callback, seed);
    }
  };
  await scenario('dismiss without consent', async (page, to) => {
    await to();
    await dialog(page).waitFor();
    assert.equal(await page.locator('#analytics-choice').isChecked(), false);
    const buttons = await Promise.all(['reject', 'save'].map(name => action(page, name).evaluate(el => {
      const c = getComputedStyle(el), r = el.getBoundingClientRect();
      return [r.width, r.height, c.color, c.backgroundColor, c.fontSize, c.fontWeight];
    })));
    assert.deepEqual(buttons[0], buttons[1]);
    const before = await storageState(page);
    await dialog(page).locator('[data-action=close-dialog]').click();
    await noDialog(page);
    const after = await storageState(page);
    assert.deepEqual(before, empty);
    assert.deepEqual(after, empty);
    await setting(page).click();
    await page.keyboard.press('Escape');
    await noDialog(page);
    await setting(page).click();
    await page.mouse.click(2,2);
    assert.ok(await dialog(page).isVisible());
    await dialog(page).locator('[data-action=close-dialog]').click();
    await noDialog(page);
    assert.deepEqual(await storageState(page), empty);
    return { before, after };
  });

  await scenario('non-modal preferences stay fixed while browsing', async (page, to) => {
    await to();
    const panel = dialog(page);
    await panel.waitFor();
    const desktopPanel = viewport.width > 680;
    const details = panel.locator('#cookie-details');
    const toggle = panel.locator('.cookie-toggle');
    assert.equal(await details.isVisible(), desktopPanel);
    assert.equal(await toggle.getAttribute('aria-expanded'), String(desktopPanel));
    await toggle.click();
    assert.equal(await details.isVisible(), !desktopPanel);
    if (!desktopPanel) await toggle.click();
    assert.ok(await details.isHidden());
    const bounds = await panel.boundingBox();
    const bottom = viewport.height - bounds.y - bounds.height;
    assert.ok(desktopPanel ? bounds.x === 16 && bottom >= 8 && bottom <= 14 : bounds.x === 0 && Math.abs(bottom) < 1);
    assert.ok(bounds.height < viewport.height / 3);
    for (const selector of ['#hello h1', desktopPanel ? '#hello .more-downloads' : '#mobile-home-downloads .more-downloads']) {
      const rect = await page.locator(selector).first().boundingBox();
      assert.ok(rect && rect.y + rect.height <= bounds.y, selector);
    }
    assert.equal(await panel.getAttribute('aria-modal'), 'false');
    assert.equal(await page.locator('.dialog-backdrop').count(), 0);
    assert.equal(await page.evaluate(() => document.body.style.overflow), '');
    await page.locator('#analytics-choice').check();
    await page.locator('.screen-nav [data-slide="1"]').click();
    assert.equal(await page.locator('.home-stage').getAttribute('data-screen'), '1');
    await page.selectOption('#language', 'en');
    await panel.getByText('Your cookie preferences').waitFor();
    assert.ok(await page.locator('#analytics-choice').isChecked());
    await page.selectOption('#language', 'zh');
    if (desktopPanel) {
      await page.locator('.header-download').click();
      await page.locator('.dialog-backdrop').waitFor();
      await page.keyboard.press('Escape');
      await panel.waitFor();
      await page.locator('.desktop-nav a[href="#/about"]').click();
    } else {
      await page.locator('#menu-toggle').click();
      await page.locator('#mobile-nav a[href="#/about"]').first().click();
    }
    await page.locator('.about-grid').waitFor();
    await panel.waitFor();
    await page.mouse.move(viewport.width - 12, 160);
    await page.mouse.wheel(0, 450);
    await page.waitForFunction(() => scrollY > 50);
    assert.deepEqual(await panel.boundingBox(), bounds);
    assert.ok(await page.locator('#analytics-choice').isChecked());
    assert.equal(await choice(page), null);
    await page.keyboard.press('Escape');
    await noDialog(page);
  });

  await scenario('policy from dialog without consent', async (page, to) => {
    await to();
    const link = dialog(page).locator('.cookie-policy-link');
    assert.equal(await link.innerText(), '《Cookie 政策》');
    assert.equal(await link.getAttribute('href'), policyRoute);
    await page.locator('#analytics-choice').check();
    await link.click();
    const reader = page.locator('dialog.cookie-reader[open]');
    await reader.waitFor();
    assert.equal(new URL(page.url()).hash, '#/home');
    const article = reader.locator('article.cookie-policy-document');
    assert.match(await article.innerText(), /Ezpz Cookie Policy/);
    assert.match(await article.innerText(), /August 1st, 2026/);
    assert.equal(await article.locator('section').count(), 11);
    const tables = article.locator('.cookie-policy-table');
    assert.equal(await tables.count(), 5);
    const counts = [];
    for (let i = 0; i < 5; i++) counts.push(await tables.nth(i).locator('tbody tr').count());
    assert.deepEqual(counts, [5, 2, 2, 1, 3]);
    assert.deepEqual(await article.locator('a').filter({ hasText: /^Privacy Policy$/ }).evaluateAll(links => links.map(a => a.getAttribute('href'))), ['#/policy/privacy', '#/policy/privacy']);
    if (viewport.width < 680) {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      const scroll = await tables.first().evaluate(el => {
        el.scrollLeft = 60;
        return el.scrollLeft;
      });
      assert.ok(scroll > 0);
    }
    const information = article.getByRole('heading', { name: 'More information', exact: true });
    await information.scrollIntoViewIfNeeded();
    assert.ok(await information.evaluate(el => el.getBoundingClientRect().top < innerHeight));
    await page.keyboard.press('Escape');
    await link.waitFor();
    assert.ok(await link.evaluate(el => el === document.activeElement));
    assert.ok(await page.locator('#analytics-choice').isChecked());
    assert.deepEqual(await storageState(page), empty);
    await link.press('Enter');
    await reader.locator('.close-button').click();
    await link.waitFor();
    await link.click();
    await page.mouse.click(3, 3);
    await link.waitFor();
    assert.ok(await page.locator('#analytics-choice').isChecked());
    await page.keyboard.press('Escape');
    await noDialog(page);
    await to(policyRoute);
    await noDialog(page);
    const policySettings = page.locator('.policy-layout .draft-link [data-action=cookies]');
    await policySettings.scrollIntoViewIfNeeded();
    await policySettings.click();
    const position = await page.evaluate(() => scrollY);
    await link.click();
    await reader.locator('.close-button').click();
    await link.waitFor();
    await page.keyboard.press('Escape');
    await noDialog(page);
    assert.equal(await page.evaluate(() => scrollY), position);
    await reload(page);
    await noDialog(page);
    await page.goBack({ waitUntil: 'commit' });
    // A fresh home document may prompt again. Moving forward into a policy
    // must still dismiss that prompt and never start another.
    await page.waitForURL(url => url.hash === '#/home', { waitUntil: 'commit' });
    await page.goForward({ waitUntil: 'commit' });
    await noDialog(page);
    assert.deepEqual(await storageState(page), empty);
    return { rows: counts, horizontalScroll: viewport.width < 680 };
  });

  for (const [name, checkbox, button] of [
    ['reject', true, 'reject'],
    ['save unchecked', false, 'save'],
    ['save checked then revoke', true, 'save'],
  ]) {
    await scenario(name, async (page, to) => {
      await to();
      await page.locator('#analytics-choice').setChecked(checkbox);
      await action(page, button).click();
      const saved = await choice(page);
      const expected = checkbox && button === 'save';
      assert.equal(saved.analytics, expected);
      assert.ok(Date.now() - Date.parse(saved.updatedAt) < 30_000);
      await reload(page);
      await noDialog(page);
      assert.deepEqual(await choice(page), saved);
      await setting(page).click();
      assert.equal(await page.locator('#analytics-choice').isChecked(), expected);
      await page.locator('#analytics-choice').setChecked(!expected);
      await page.keyboard.press('Escape');
      await noDialog(page);
      assert.deepEqual(await choice(page), saved);
      await to(policyRoute);
      await noDialog(page);
      await to('#/policy/privacy');
      await noDialog(page);
    assert.equal(await page.locator('.policy-layout .draft-link a').getAttribute('href'),
      'https://www.ezpzapp.net/a/license/ezpz-privacy.html?lang=en');
      await to('#/law-enforcement');
      await noDialog(page);
      assert.deepEqual(await choice(page), saved);
      if (expected) {
        await setting(page).click();
        await action(page, 'reject').click();
        assert.equal((await choice(page)).analytics, false);
        assert.ok(Date.parse((await choice(page)).updatedAt) >= Date.parse(saved.updatedAt));
      }
      const storage = await storageState(page);
      assert.deepEqual(storage, { ...empty, local: [KEY] });
      return { submittedAnalytics: expected, keys: storage, timestampStableUntilSubmit: true };
    });
  }

  await scenario('six calendar months with month-end clamp', async (page, to) => {
    const submitted = '2026-08-31T08:00:00.000Z';
    await page.clock.setFixedTime(new Date('2027-02-28T07:59:59.999Z'));
    await to(policyRoute);
    await noDialog(page);
    await page.evaluate(([key, updatedAt]) => localStorage.setItem(key, JSON.stringify({ analytics: true, updatedAt })), [KEY, submitted]);
    await to();
    await noDialog(page);
    assert.equal((await choice(page)).updatedAt, submitted);
    await page.clock.setFixedTime(new Date('2027-02-28T08:00:00.000Z'));
    await to(policyRoute);
    await noDialog(page);
    await to();
    await dialog(page).waitFor();
    assert.equal(await page.locator('#analytics-choice').isChecked(), false);
    assert.equal(await choice(page), null);
    return { monthEnd: 'Aug 31 to Feb 28' };
  });

  await scenario('invalid choice and direct policy', async (page, to) => {
    await to('#/policy/terms');
    await noDialog(page);
    await page.evaluate(key => localStorage.setItem(key, 'invalid-json'), KEY);
    await to();
    await dialog(page).waitFor();
    assert.equal(await page.locator('#analytics-choice').isChecked(), false);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), KEY), 'invalid-json');
  });

  await scenario('blocked storage', async (page, to) => {
    await to();
    assert.equal(await page.locator('#analytics-choice').isChecked(), false);
    await dialog(page).locator('.cookie-policy-link').click();
    await page.locator('dialog.cookie-reader[open] article.cookie-policy-document').waitFor();
    await page.keyboard.press('Escape');
    await dialog(page).locator('.cookie-policy-link').waitFor();
    await page.keyboard.press('Escape');
    await noDialog(page);
  }, {
    script: () => Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage disabled'); } }),
  });

  await scenario('language is written only on explicit change', async (page, to) => {
    await to();
    await dialog(page).waitFor();
    assert.deepEqual(await storageState(page), empty);
    await page.keyboard.press('Escape');
    await page.locator('#language').selectOption('en');
    assert.deepEqual(await storageState(page), { ...empty, local: ['ezpz-preview-language'] });
  });
}

(async () => {
  const local = process.env.EZPZ_COOKIE_URL ? null : await startLocalServer();
  const url = process.env.EZPZ_COOKIE_URL || local.url;
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    await Promise.all([desktop, mobile].map(viewport => verify(browser, url, viewport)));
  } finally {
    await browser.close();
    local?.server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
