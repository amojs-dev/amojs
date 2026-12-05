// @vitest-environment happy-dom
/**
 * Markers through the SERVER target. A marker is a plain attribute, so the
 * server target writes it like any static attribute — or from an attribute
 * hole. What resume() then does in the browser must land the page exactly
 * where the server target would have drawn it for the new values: same
 * markup, character for character, with no node created or replaced.
 */
import { test, expect, afterAll } from 'vitest';
import { compileModule } from '../src/codegen.js';
import { load, cleanupFixtures } from './harness.js';
import { resume } from '../../core/src/resume.js';
import { flushSync } from '../../core/src/signal.js';

afterAll(cleanupFixtures);

const CART = `
import { html } from '@amojs.dev/core';
export const Cart = ({ price, count, sale, busy }) => html\`<section class="cart">
  <p class="price" data-amo="price">\${price}</p>
  <span class="count" data-amo="count">\${count}</span>
  <em data-amo="regular:hidden" hidden=\${!sale}>on sale</em>
  <button data-amo=\${'busy:disabled'} disabled=\${busy}>+1</button>
</section>\`;
`;

test('the server target writes markers verbatim, static or from a hole', async () => {
  const server = await load(compileModule(CART, { target: 'server' }));
  const out = String(server.Cart({ price: '$5 & up', count: 2, sale: false, busy: false }));
  expect(out).toContain('<p class="price" data-amo="price">$5 &amp; up</p>');
  expect(out).toContain('<em data-amo="regular:hidden" hidden="">on sale</em>');
  expect(out).toContain('<button data-amo="busy:disabled">+1</button>');
});

test('resume over server-drawn markup: writes land on what the server draws for the new values', async () => {
  const server = await load(compileModule(CART, { target: 'server' }));
  const draw = (v: Record<string, unknown>) => String(server.Cart(v));

  const host = document.createElement('div');
  host.innerHTML = draw({ price: '$5 & up', count: 2, sale: false, busy: false });
  document.body.append(host);
  const nodes = [...host.querySelectorAll('*')];
  const mo = new MutationObserver(() => {});
  mo.observe(host, { childList: true, attributes: true, characterData: true, subtree: true });

  const s = resume(host);
  expect(s.price.value).toBe('$5 & up');
  expect(s.count.value).toBe('2');
  expect(s.regular.value).toBe(true); // hidden="": a regular price, no badge
  flushSync();
  expect(mo.takeRecords()).toHaveLength(0);

  s.price.value = '$4 & up';
  s.count.value = 3;
  s.regular.value = false; // a regular price no more: the badge shows
  s.busy.value = true;
  flushSync();

  const expected = document.createElement('div');
  expected.innerHTML = draw({ price: '$4 & up', count: 3, sale: true, busy: true });
  expect(host.innerHTML).toBe(expected.innerHTML);
  const now = [...host.querySelectorAll('*')];
  expect(now.length === nodes.length && now.every((n, i) => n === nodes[i])).toBe(true); // the same elements, none rebuilt
  expect(mo.takeRecords().map((r) => r.type).sort()).toEqual([
    'attributes',
    'attributes',
    'characterData',
    'characterData',
  ]);
  mo.disconnect();
  host.remove();
});
