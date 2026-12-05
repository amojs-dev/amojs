/**
 * The whole path in real browsers: the SERVER target draws a page with
 * markers, a DOM-compiled island resumes it on the one-file
 * `dist/browser-resume.js`, and real clicks drive it. What the island leaves
 * on the page must be what the server target draws for the new values,
 * character for character, on the same elements, with one MutationObserver
 * record per change and none while binding. Its new items are compiled
 * templates whose holes read resumed signals, so they only update if the
 * page holds one copy of core.
 *
 * Browsers and Playwright as in core's test/browser/harness.js; without them
 * this suite skips.
 */
import { test, expect, beforeAll, afterAll, describe } from 'vitest';
import { compileModule } from '../src/codegen.js';
import { load, cleanupFixtures } from './harness.js';
import { buildBundles } from '../../core/scripts/bundle.mjs';
import { playwright, BROWSERS, launch, serve, JS, HTML } from '../../core/test/browser/harness.js';

const CART = `
import { html } from '@amojs.dev/core';
export const Cart = ({ price, count, sale, busy }) => html\`<section class="cart">
  <p class="price" data-amo="price">\${price}</p>
  <span class="count" data-amo="count">\${count}</span>
  <em data-amo="regular:hidden" hidden=\${!sale}>on sale</em>
  <button data-amo=\${'busy:disabled'} disabled=\${busy}>+1</button>
  <ul class="lines"></ul>
</section>\`;
`;

const ISLAND = `
import { html, mount } from '@amojs.dev/core';
import { resume } from '@amojs.dev/core/resume';
export function start(host) {
  const s = resume(host);
  const lines = host.querySelector('.lines');
  host.querySelector('button').addEventListener('click', () => {
    const n = Number(s.count.value) + 1;
    s.count.value = n;
    s.price.value = '$' + 5 * n + ' & up';
    s.regular.value = n < 3;
    mount(() => html\`<li class="line">\${'line ' + n} of \${s.count}</li>\`, lines);
  });
}
`;

/** one copy of core: every specifier the compiled island imports is the bundle */
const IMPORTS = {
  '@amojs.dev/core/runtime': '/dist/browser-resume.js',
  '@amojs.dev/core/compiled': '/dist/browser-resume.js',
  '@amojs.dev/core/resume': '/dist/browser-resume.js',
};

const BOOT = `
import { start } from '/island.js';
const host = document.querySelector('.cart');
const log = [];
const mo = new MutationObserver((records) => log.push(...records));
mo.observe(host, { childList: true, attributes: true, characterData: true, subtree: true });
const drawn = [...host.querySelectorAll('*')];
const seen = () =>
  [...log.splice(0), ...mo.takeRecords()].map((m) => m.type + (m.attributeName ? ':' + m.attributeName : ''));
start(host);
window.__amo = {
  bound: seen(),
  seen,
  html: () => host.outerHTML,
  same: () => drawn.every((el) => el.isConnected && host.contains(el)),
};
`;

const pw = playwright();
let draw: (v: Record<string, unknown>) => string;
let island: string;
let server: { origin: string; close: () => Promise<void> } | undefined;

beforeAll(async () => {
  const mod = await load(compileModule(CART, { target: 'server' }));
  draw = (v) => String(mod.Cart(v));
  island = compileModule(ISLAND);
  if (!pw) return;
  const bundles = new Map((await buildBundles()).map((b) => [b.file, b.code]));
  const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>cart</title>
<script type="importmap">${JSON.stringify({ imports: IMPORTS })}</script>
</head><body>${draw({ price: '$10 & up', count: 2, sale: false, busy: false })}
<script type="module">${BOOT}</script></body></html>`;
  server = await serve((url) => {
    if (url.pathname === '/') return { type: HTML, body: page };
    if (url.pathname === '/island.js') return { type: JS, body: island };
    const name = url.pathname.slice('/dist/'.length);
    return url.pathname.startsWith('/dist/') && bundles.has(name)
      ? { type: JS, body: bundles.get(name) as string }
      : null;
  }, 1);
}, 60_000);

afterAll(async () => {
  await server?.close();
  await cleanupFixtures();
});

test('the island is compiled: no raw template left, core reached by runtime, compiled and resume', () => {
  expect(island).not.toContain('html`');
  for (const entry of ['runtime', 'compiled', 'resume']) {
    expect(island).toMatch(new RegExp(`from ['"]@amojs\\.dev/core/${entry}['"]`));
  }
});

if (!pw) {
  test.skip('server-drawn page resumed in real browsers: Playwright not found', () => {});
}

for (const spec of pw ? BROWSERS : []) {
  describe(`server target → resume → compiled items, in ${spec.name}`, () => {
    let browser: any;

    beforeAll(async () => {
      const got = await launch(pw, spec);
      if (got.browser) browser = got.browser;
      else console.log(`[browser] ${spec.name}: not run, ${got.reason}`);
    }, 60_000);

    afterAll(async () => {
      if (!browser) return;
      console.log(`[browser] ${spec.name} ${browser.version()}: the server-drawn cart resumed and clicked`);
      await browser.close();
    }, 60_000);

    test('clicks land exactly where the server target draws the new values', async (ctx) => {
      if (!browser) return ctx.skip();
      const page = await browser.newPage();
      try {
        await page.goto(`${server?.origin}/`);
        await page.waitForFunction(() => (window as any).__amo !== undefined);
        expect(await page.evaluate(() => (window as any).__amo.bound)).toEqual([]);

        await page.click('button');
        expect((await page.evaluate(() => (window as any).__amo.seen())).sort()).toEqual([
          'attributes:hidden', // on sale from the third
          'characterData', // the price
          'characterData', // the count
          'childList', // the new line
        ]);
        await page.click('button');
        expect((await page.evaluate(() => (window as any).__amo.seen())).sort()).toEqual([
          'characterData', // the price
          'characterData', // the count
          'characterData', // the first line reads the count
          'childList', // the second line
        ]);

        const expected = draw({ price: '$20 & up', count: 4, sale: true, busy: false }).replace(
          '<ul class="lines"></ul>',
          '<ul class="lines"><li class="line">line 3 of 4</li><li class="line">line 4 of 4</li></ul>',
        );
        expect(await page.evaluate(() => (window as any).__amo.html())).toBe(expected);
        expect(await page.evaluate(() => (window as any).__amo.same())).toBe(true);
      } finally {
        await page.close();
      }
    }, 30_000);
  });
}
