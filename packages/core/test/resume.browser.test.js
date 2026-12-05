/**
 * resume() in real browsers.
 *
 * Every case in browser/resume-cases.js is a page of its own, loaded by real
 * navigation and resumed twice over: by core's raw `src/` (import-mapped ESM,
 * no build) and by the prebuilt `dist/browser-resume.js`, the one file an
 * island loads. Chrome and Firefox are the installed ones, driven by
 * Playwright when it is found; see browser/harness.js. Without it, or without
 * a browser, this suite skips and says why.
 */
import { test, expect, beforeAll, afterAll, describe } from 'vitest';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundles } from '../scripts/bundle.mjs';
import { CASES } from './browser/resume-cases.js';
import { playwright, BROWSERS, launch, serve, JS, HTML } from './browser/harness.js';

const HERE = import.meta.url.startsWith('file:')
  ? dirname(fileURLToPath(import.meta.url))
  : dirname(import.meta.url);
const SRC = join(HERE, '../src');

/** the import map of each core shape: every specifier of one shape is one copy of core */
const CORES = {
  src: {
    '@amojs.dev/core': '/src/index.js',
    '@amojs.dev/core/runtime': '/src/runtime.js',
    '@amojs.dev/core/resume': '/src/resume.js',
  },
  dist: {
    '@amojs.dev/core/runtime': '/dist/browser-resume.js',
    '@amojs.dev/core/compiled': '/dist/browser-resume.js',
    '@amojs.dev/core/resume': '/dist/browser-resume.js',
  },
};

/** @typedef {keyof typeof CORES} Core */

/**
 * @param {string} id
 * @param {Core} core
 */
const pageFor = (id, core) => {
  const c = /** @type {import('./browser/resume-cases.js').Case} */ (CASES.find((c) => c.id === id));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${id}</title>
<script type="importmap">${JSON.stringify({ imports: CORES[core] })}</script>
</head><body><div id="host">${c.markup}</div>
<script type="module">
import { CASES } from '/cases.js';
import { resume } from '@amojs.dev/core/resume';
import { root, effect, flushSync, mount } from '@amojs.dev/core/runtime';
${core === 'src' ? "import { html } from '@amojs.dev/core';" : 'const html = undefined;'}
const c = CASES.find((c) => c.id === ${JSON.stringify(id)});
try {
  window.__amo = { observed: await c.run(document.getElementById('host'), { resume, root, effect, flushSync, mount, html }) };
} catch (e) {
  window.__amo = { error: String((e && e.stack) || e) };
}
</script></body></html>`;
};

const pw = playwright();
/** @type {Map<string, string>} */
const files = new Map();
/** @type {Map<string, string>} */
const bundles = new Map();
/** @type {{ origin: string, close: () => Promise<void> } | undefined} */
let server;

beforeAll(async () => {
  if (!pw) return;
  for (const { file, code } of await buildBundles()) bundles.set(file, code);
  files.set('/cases.js', await readFile(join(HERE, 'browser/resume-cases.js'), 'utf8'));
  for (const f of ['index.js', 'runtime.js', 'resume.js', 'signal.js', 'bind.js', 'list.js', 'each.js', 'mount.js', 'html.js', 'compiled.js']) {
    files.set(`/src/${f}`, await readFile(join(SRC, f), 'utf8'));
  }
  server = await serve((url) => {
    const [, kind, name] = url.pathname.split('/');
    if (kind === 'case') {
      const core = url.searchParams.get('core');
      return CASES.some((c) => c.id === name) && (core === 'src' || core === 'dist')
        ? { type: HTML, body: pageFor(name, core) }
        : null;
    }
    if (kind === 'away') return { type: HTML, body: '<!doctype html><title>away</title>' };
    if (kind === 'dist') return bundles.has(name) ? { type: JS, body: /** @type {string} */ (bundles.get(name)) } : null;
    const file = files.get(url.pathname);
    return file === undefined ? null : { type: JS, body: file };
  }, 0);
}, 60_000);

afterAll(() => server?.close());

/**
 * Load one case's page and take what it observed.
 * @param {any} page
 * @returns {Promise<unknown>}
 */
async function observed(page) {
  await page.waitForFunction(() => /** @type {any} */ (window).__amo !== undefined, null, { timeout: 10_000 });
  const got = await page.evaluate(() => /** @type {any} */ (window).__amo);
  if (got.error) throw new Error(got.error);
  return got.observed;
}

if (!pw) {
  test.skip('resume in real browsers: Playwright not found (set AMO_PLAYWRIGHT, or install playwright-core)', () => {});
}

for (const spec of pw ? BROWSERS : []) {
  describe(`resume in ${spec.name}`, () => {
    /** @type {any} */
    let browser;
    let passed = 0;

    beforeAll(async () => {
      const got = await launch(pw, spec);
      if (got.browser) browser = got.browser;
      else console.log(`[browser] ${spec.name}: not run, ${got.reason}`);
    }, 60_000);

    afterAll(async () => {
      if (!browser) return;
      console.log(`[browser] ${spec.name} ${browser.version()}: ${passed} pages resumed as expected`);
      await browser.close();
    }, 60_000);

    for (const core of /** @type {Core[]} */ (['src', 'dist'])) {
      for (const c of CASES) {
        test(`${core}: ${c.title}`, async (ctx) => {
          if (!browser) return ctx.skip();
          const page = await browser.newPage();
          try {
            await page.goto(`${server?.origin}/case/${c.id}?core=${core}`);
            expect(await observed(page)).toEqual(c.expect);
            passed++;
            if (!c.reload) return;
            // real input, then the navigation after which this browser restores it
            for (const [sel, text] of c.reload.fill ?? []) await page.fill(sel, text);
            for (const sel of c.reload.check ?? []) await page.check(sel);
            for (const [sel, value] of c.reload.select ?? []) await page.selectOption(sel, value);
            if (spec.restores === 'reload') await page.reload();
            else {
              await page.goto(`${server?.origin}/away`);
              await page.goBack();
            }
            expect(await observed(page)).toEqual(c.expectReload);
            passed++;
          } finally {
            await page.close();
          }
        }, 30_000);
      }
    }
  });
}
