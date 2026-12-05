// @vitest-environment happy-dom
import { test, expect } from 'vitest';
import { signal, html, mount, each, when, root, onCleanup, flushSync } from '../src/index.js';

test('conditional: a function hole swaps between two templates', () => {
  const on = signal(true);
  const el = /** @type {Element} */ (
    html`<div>${() => (on.value ? html`<b>Y</b>` : html`<i>n</i>`)}</div>`
  );
  expect(el.innerHTML).toBe('<b>Y</b>');
  on.value = false;
  flushSync();
  expect(el.innerHTML).toBe('<i>n</i>');
  on.value = true;
  flushSync();
  expect(el.innerHTML).toBe('<b>Y</b>');
});

test('conditional: switches between text and nodes freely', () => {
  const on = signal(false);
  const el = /** @type {Element} */ (
    html`<p>${() => (on.value ? html`<b>node</b>` : 'plain text')}</p>`
  );
  expect(el.innerHTML).toBe('plain text');
  on.value = true;
  flushSync();
  expect(el.innerHTML).toBe('<b>node</b>');
  on.value = false;
  flushSync();
  expect(el.innerHTML).toBe('plain text');
});

test('conditional: user-cached branches keep node identity (zero churn)', () => {
  const yes = html`<b>1</b>`;
  const no = html`<i>0</i>`;
  const on = signal(true);
  const el = /** @type {Element} */ (html`<div>${() => (on.value ? yes : no)}</div>`);
  const before = el.querySelector('b');
  on.value = false;
  flushSync();
  on.value = true;
  flushSync();
  expect(el.querySelector('b')).toBe(before); // same node came back
});

test('a plain conditional hole rebuilds its template on every run — what when() is for', () => {
  const unread = signal(3);
  const el = /** @type {Element} */ (
    html`<p>${() => (unread.value > 0 ? html`<b>${() => unread.value} unread</b>` : '')}</p>`
  );
  const before = el.querySelector('b');
  unread.value = 2; // still truthy — and still a new <b>
  flushSync();
  expect(el.innerHTML).toBe('<b>2 unread</b>');
  expect(el.querySelector('b')).not.toBe(before);
});

test('when: the branch keeps its node while the condition holds — its own holes do the updating', () => {
  const unread = signal(3);
  let built = 0;
  const el = /** @type {Element} */ (
    html`<p>${when(
      () => unread.value > 0,
      () => (built++, html`<b>${() => unread.value} unread</b>`),
    )}</p>`
  );
  mount(el, document.body);
  const b = el.querySelector('b');
  expect(el.innerHTML).toBe('<b>3 unread</b>');

  const mo = new MutationObserver(() => {});
  mo.observe(el, { childList: true, subtree: true });
  unread.value = 2; // the condition re-runs, its truth does not change
  flushSync();
  unread.value = 1;
  flushSync();
  expect(el.querySelector('b')).toBe(b); // the SAME node…
  expect(el.innerHTML).toBe('<b>1 unread</b>'); // …kept current by its own hole
  expect(built).toBe(1);
  expect(mo.takeRecords()).toEqual([]); // no node came or went

  unread.value = 0; // the flip is the one thing that removes it
  flushSync();
  expect(el.innerHTML).toBe('');
  expect(mo.takeRecords().map((m) => m.removedNodes[0])).toEqual([b]);
  el.remove();
});

test('when: a signal read only inside the kept branch never reaches the condition', () => {
  const on = signal(true);
  const label = signal('draft');
  let tested = 0;
  const el = /** @type {Element} */ (
    html`<p>${when(
      () => (tested++, on.value),
      () => html`<b class=${label}>${label}</b>`,
    )}</p>`
  );
  mount(el, document.body);
  const b = el.querySelector('b');
  const mo = new MutationObserver(() => {});
  mo.observe(el, { childList: true, subtree: true });

  label.value = 'final';
  flushSync();
  expect(el.querySelector('b')).toBe(b); // the branch's root was not rebuilt
  expect(el.innerHTML).toBe('<b class="final">final</b>');
  expect(tested).toBe(1); // the hole that hosts when() did not even run
  expect(mo.takeRecords()).toEqual([]);
  el.remove();
});

test('when: a flip disposes the branch, scope and all, and builds the other side', () => {
  const on = signal(true);
  const n = signal(1);
  /** @type {string[]} */
  const log = [];
  const el = /** @type {Element} */ (
    html`<p>${when(
      () => on.value,
      () => (onCleanup(() => log.push('yes gone')), html`<b>${n}</b>`),
      () => (onCleanup(() => log.push('no gone')), html`<i>none</i>`),
    )}</p>`
  );
  const b = el.querySelector('b');
  expect(n.subs.size).toBe(1);

  on.value = false;
  flushSync();
  expect(el.innerHTML).toBe('<i>none</i>');
  expect(log).toEqual(['yes gone']);
  expect(n.subs.size).toBe(0); // the old branch's hole is dead, not merely detached

  on.value = true;
  flushSync();
  expect(el.innerHTML).toBe('<b>1</b>');
  expect(el.querySelector('b')).not.toBe(b); // a flip back is a fresh build
  expect(log).toEqual(['yes gone', 'no gone']);
});

test('when: with no other side a false condition renders nothing', () => {
  const on = signal(false);
  const el = /** @type {Element} */ (html`<p>a${when(() => on.value, () => html`<b>!</b>`)}z</p>`);
  expect(el.innerHTML).toBe('az');
  on.value = true;
  flushSync();
  expect(el.innerHTML).toBe('a<b>!</b>z');
  on.value = false;
  flushSync();
  expect(el.innerHTML).toBe('az');
});

test('when: the branch dies with the scope that hosts it', () => {
  const n = signal(1);
  let gone = 0;
  const dispose = root((d) => {
    html`<p>${when(() => true, () => (onCleanup(() => gone++), html`<b>${n}</b>`))}</p>`;
    return d;
  });
  expect(n.subs.size).toBe(1);
  dispose();
  expect(gone).toBe(1);
  expect(n.subs.size).toBe(0);
});

test('when: a branch is a row — one element, never a fragment or text', () => {
  expect(() => html`<dl>${when(() => true, () => html`<dt>a</dt><dd>b</dd>`)}</dl>`).toThrow(
    'amo: each() render must return one element',
  );
  expect(() => html`<p>${when(() => true, () => /** @type {*} */ ('text'))}</p>`).toThrow(
    'amo: array holes take non-fragment nodes only',
  );
});

test('when: a kept branch still hears what it reads — a flipping write may reach its hole once more', () => {
  // The contract, pinned. The branch reads `b`; the condition reads `a` and
  // `b`. After the condition alone re-ran (a write to `a`), the branch's hole
  // is ahead of it in b's subscribers — so the write that flips the condition
  // runs that hole first, with the flipping value, and only then is the branch
  // disposed. Hence the advice to read defensively inside a branch.
  const a = signal(1);
  const b = signal(1);
  /** @type {number[]} */
  const seen = [];
  const el = /** @type {Element} */ (
    html`<p>${when(
      () => a.value && b.value,
      () => html`<b>${() => (seen.push(b.value), b.value)}</b>`,
    )}</p>`
  );
  a.value = 2;
  flushSync();
  b.value = 0;
  flushSync();
  expect(el.innerHTML).toBe('');
  expect(seen).toEqual([1, 0]);
  b.value = 5; // and never again: the branch is gone
  a.value = 0;
  flushSync();
  expect(seen).toEqual([1, 0]);
});

test('static array hole inserts once', () => {
  const el = /** @type {Element} */ (
    html`<ul>${[html`<li>a</li>`, html`<li>b</li>`]}</ul>`
  );
  expect(el.innerHTML).toBe('<li>a</li><li>b</li>');
});

test('each: renders, appends, removes, clears', () => {
  const items = signal([1, 2, 3]);
  const el = /** @type {Element} */ (
    html`<ul>${each(items, (k) => k, (k) => html`<li>${String(k)}</li>`)}</ul>`
  );
  mount(el, document.body);
  const texts = () => [...el.children].map((li) => li.textContent);
  expect(texts()).toEqual(['1', '2', '3']);

  items.value = [1, 2, 3, 4];
  flushSync();
  expect(texts()).toEqual(['1', '2', '3', '4']);

  items.value = [1, 3, 4];
  flushSync();
  expect(texts()).toEqual(['1', '3', '4']);

  items.value = [];
  flushSync();
  expect(texts()).toEqual([]);
});

test('each: reorder MOVES nodes — identity and DOM state survive', () => {
  const items = signal([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  const el = /** @type {Element} */ (
    html`<ul>${each(items, (it) => it.id, (it) => html`<li>${it.id}</li>`)}</ul>`
  );
  mount(el, document.body);
  const byText = (/** @type {string} */ t) =>
    [...el.children].find((li) => li.textContent === t);
  const a = byText('a');
  const c = byText('c');
  /** @type {any} */ (a).__state = 'kept'; // simulate DOM state (focus, input…)

  items.value = [{ id: 'c' }, { id: 'a' }]; // fresh item objects, same keys
  flushSync();
  expect([...el.children].map((li) => li.textContent)).toEqual(['c', 'a']);
  expect(byText('a')).toBe(a); // moved, not rebuilt
  expect(byText('c')).toBe(c);
  expect(/** @type {any} */ (byText('a')).__state).toBe('kept');
});

test('each: render runs once per key', () => {
  let renders = 0;
  const items = signal([1, 2]);
  const el = /** @type {Element} */ (
    html`<ul>${each(items, (k) => k, (k) => (renders++, html`<li>${String(k)}</li>`))}</ul>`
  );
  mount(el, document.body);
  expect(renders).toBe(2);
  items.value = [2, 1]; // reorder — no new renders
  flushSync();
  expect(renders).toBe(2);
  items.value = [2, 1, 5]; // one newcomer
  flushSync();
  expect(renders).toBe(3);
});

test('each: duplicate keys throw', () => {
  const items = signal([1, 1]);
  expect(() =>
    html`<ul>${each(items, (k) => k, (k) => html`<li>${String(k)}</li>`)}</ul>`,
  ).toThrow(/duplicate key/);
});

test('reconcile correctness suite: order + identity across arbitrary permutations', () => {
  const items = signal(/** @type {number[]} */ ([]));
  const el = /** @type {Element} */ (
    html`<ul>${each(items, (k) => k, (k) => html`<li>${String(k)}</li>`)}</ul>`
  );
  mount(el, document.body);

  // deterministic LCG so failures reproduce exactly
  let rng = 42;
  const rand = (/** @type {number} */ n) => (
    (rng = (rng * 1103515245 + 12345) % 2147483648), rng % n
  );

  /** @type {number[][]} */
  const rounds = [
    [1, 2, 3, 4, 5],
    [5, 4, 3, 2, 1],
    [2, 4],
    [],
    [1, 2, 3],
    [3, 1, 4, 2],
    [4],
    [4, 5, 6],
    [6, 5, 4],
    [1, 2, 3, 4, 5, 6, 7, 8],
    [8, 1, 7, 2, 6, 3, 5, 4],
  ];
  for (let r = 0; r < 20; r++) {
    const pool = [...Array(10).keys()];
    const keys = [];
    const size = rand(9);
    for (let i = 0; i < size; i++) keys.push(pool.splice(rand(pool.length), 1)[0]);
    rounds.push(keys);
  }

  /** @type {Map<number, Element>} identity while the key stays present */
  const seen = new Map();
  for (const keys of rounds) {
    items.value = keys;
    flushSync();
    const lis = [...el.children];
    expect(lis.map((li) => li.textContent)).toEqual(keys.map(String));
    for (let i = 0; i < keys.length; i++) {
      if (seen.has(keys[i])) expect(lis[i]).toBe(seen.get(keys[i]));
      seen.set(keys[i], lis[i]);
    }
    for (const k of [...seen.keys()]) {
      if (!keys.includes(k)) seen.delete(k); // cache lifetime = presence
    }
  }
});
