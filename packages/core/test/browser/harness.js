/**
 * Real browsers for the test suite, with no dependency added to the repo.
 *
 * Playwright drives them when it can be found: `AMO_PLAYWRIGHT` names it (a
 * package name or a directory), else `playwright-core`, else `playwright`.
 * Nothing is downloaded: Chrome is the installed Google Chrome (channel
 * 'chrome'), Firefox the installed Firefox over WebDriver BiDi (channel
 * 'moz-firefox'). A suite whose driver or browser is missing skips and says
 * why, so `pnpm test` passes where neither is installed.
 *
 *   AMO_PLAYWRIGHT    where Playwright is (default: resolved by name)
 *   AMO_BROWSERS      which browsers, comma-separated (default: chrome,firefox)
 *   AMO_BROWSER_PORT  the first port the suites serve pages on, one port per
 *                     suite counting up (default: any free port)
 *
 * Pages are served by a plain node:http server on 127.0.0.1, so every fixture
 * is a real navigation the browser parses itself — never innerHTML.
 */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** @returns {any} the Playwright module, or null when none can be found */
export function playwright() {
  for (const name of [process.env.AMO_PLAYWRIGHT, 'playwright-core', 'playwright']) {
    if (!name) continue;
    try {
      return require(name);
    } catch {
      // not there: try the next name
    }
  }
  return null;
}

/**
 * @typedef {object} BrowserSpec
 * @property {string} name
 * @property {'chromium' | 'firefox'} type  Playwright's browser type
 * @property {string} channel  the installed browser it drives
 * @property {'back' | 'reload'} restores  the navigation after which this
 *   browser restores what was typed into a page (measured: Chrome on
 *   back/forward, after `load`, and not on reload; Firefox on reload, while it
 *   parses, its back/forward being the back/forward cache)
 */

/** @type {BrowserSpec[]} */
const ALL = [
  { name: 'chrome', type: 'chromium', channel: 'chrome', restores: 'back' },
  { name: 'firefox', type: 'firefox', channel: 'moz-firefox', restores: 'reload' },
];

/** the browsers this run asks for */
export const BROWSERS = ALL.filter((b) =>
  (process.env.AMO_BROWSERS ?? 'chrome,firefox').split(',').includes(b.name),
);

/**
 * Launch one installed browser, headless.
 * @param {any} pw
 * @param {BrowserSpec} spec
 * @returns {Promise<{ browser: any, reason?: undefined } | { browser?: undefined, reason: string }>}
 */
export async function launch(pw, spec) {
  try {
    return { browser: await pw[spec.type].launch({ channel: spec.channel, headless: true }) };
  } catch (e) {
    return { reason: String(/** @type {Error} */ (e)?.message ?? e).split('\n')[0] };
  }
}

/**
 * @typedef {{ type: string, body: string }} Reply
 * @typedef {(url: URL) => Reply | null} Route
 */

/**
 * Serve one suite's pages on 127.0.0.1. `route` answers a url or returns null
 * for a 404; nothing else is served.
 * @param {Route} route
 * @param {number} slot  this suite's port is AMO_BROWSER_PORT + slot
 * @returns {Promise<{ origin: string, close: () => Promise<void> }>}
 */
export async function serve(route, slot) {
  const server = createServer((req, res) => {
    const reply = route(new URL(req.url ?? '/', 'http://127.0.0.1'));
    if (!reply) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': reply.type });
    res.end(reply.body);
  });
  const first = process.env.AMO_BROWSER_PORT;
  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(first ? Number(first) + slot : 0, '127.0.0.1', () => done(undefined));
  });
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

export const JS = 'text/javascript; charset=utf-8';
export const HTML = 'text/html; charset=utf-8';
