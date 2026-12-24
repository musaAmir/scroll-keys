'use strict';
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { openBrowser, sleep, until, xdotool, focusWindow } = require('./harness');

const TALL = '<div style="height: 6000px">tall</div>';
const PAGES = {
  '/long': TALL,
  '/smooth': `<style>html { scroll-behavior: smooth }</style>${TALL}`,
  '/panel': `<div id="panel" tabindex="0" style="height: 200px; overflow: auto"><div style="height: 450px">panel</div></div>${TALL}`,
  '/contained': `<div id="panel" tabindex="0" style="height: 200px; overflow: auto; overscroll-behavior: contain"><div style="height: 450px">panel</div></div>${TALL}`,
  '/app': `<style>html, body { margin: 0; height: 100%; overflow: hidden }</style><main id="panel" style="height: 100%; overflow: auto">${TALL}</main>`,
  '/form': `<input id="field">${TALL}`
};

let context;
let page;
let id;

before(async () => {
  ({ context, page, id } = await openBrowser((url) => PAGES[url.pathname]));
});
after(() => context?.close());

const open = (path) => page.goto(`https://scroll.test${path}`);
const pageTop = () => page.evaluate(() => Math.round(window.scrollY));
const panelTop = () => page.evaluate(() => Math.round(document.getElementById('panel').scrollTop));

// Longer than the 200 ms animation.
async function press(key) {
  await page.keyboard.press(key);
  await sleep(350);
}

test('J and K scroll the page, Shift goes further', async () => {
  await open('/long');
  await press('j');
  assert.equal(await pageTop(), 100);
  await press('Shift+J');
  assert.equal(await pageTop(), 400);
  await press('k');
  assert.equal(await pageTop(), 300);
});

test('a real key press on the keyboard scrolls too', async () => {
  await open('/long');
  await focusWindow(page);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BODY');
  xdotool('key', 'j');
  await until(async () => (await pageTop()) === 100, 'the page to scroll');
});

test('pages with smooth scrolling arrive on time', async () => {
  await open('/smooth');
  await press('j');
  assert.equal(await pageTop(), 100);
});

test('a panel scrolls first, then the page takes over at its end', async () => {
  await open('/panel');
  await page.focus('#panel');
  for (let i = 0; i < 3; i += 1) await press('j');
  assert.equal(await panelTop(), 250);
  assert.equal(await pageTop(), 0);
  await press('j');
  assert.equal(await pageTop(), 100);
});

test('a panel with overscroll-behavior: contain keeps the scrolling', async () => {
  await open('/contained');
  await page.focus('#panel');
  for (let i = 0; i < 4; i += 1) await press('j');
  assert.equal(await panelTop(), 250);
  assert.equal(await pageTop(), 0);
});

test('apps with a locked page scroll their main panel', async () => {
  await open('/app');
  await press('j');
  assert.equal(await panelTop(), 100);
});

test('typing in a field still types', async () => {
  await open('/form');
  await page.focus('#field');
  await press('j');
  assert.equal(await page.inputValue('#field'), 'j');
  assert.equal(await pageTop(), 0);
});

test('settings reach pages that are already open, and Enter on Reset resets', async () => {
  await open('/long');
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  await until(async () => (await options.inputValue('#scrollAmount')) === '100', 'the settings');
  await options.fill('#scrollAmount', '250');
  await options.click('#saveBtn');
  await until(async () => /saved/.test(await options.textContent('#status')), 'the saved message');

  await page.bringToFront();
  await press('j');
  assert.equal(await pageTop(), 250);

  await options.bringToFront();
  await options.focus('#resetBtn');
  await options.keyboard.press('Enter');
  await until(async () => /reset/i.test(await options.textContent('#status')), 'the reset message');
  await sleep(300);
  assert.match(await options.textContent('#status'), /reset/i);
  assert.equal(await options.evaluate(async () => (await chrome.storage.sync.get('scrollAmount')).scrollAmount), 100);
  await options.close();
});
