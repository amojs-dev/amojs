// @vitest-environment happy-dom
/**
 * resume(): signals for markup a string renderer already drew.
 *
 * The promise is counted, not eyeballed: a MutationObserver over the host
 * sees ZERO records while resume() binds, and afterwards one record per write
 * that changes what the page shows, on the marked node itself.
 */
import { test, expect, afterEach } from 'vitest';
import { resume } from '../src/resume.js';
import { html, mount, root, flushSync } from '../src/index.js';

/** @type {(() => void)[]} */
const after = [];
afterEach(() => {
  for (const f of after.splice(0)) f();
  document.body.replaceChildren();
});

/**
 * Put server markup in the page and watch everything under it.
 * @param {string} markup
 */
function page(markup) {
  const host = document.createElement('div');
  host.innerHTML = markup;
  document.body.append(host);
  const mo = new MutationObserver(() => {});
  mo.observe(host, { childList: true, attributes: true, characterData: true, subtree: true });
  after.push(() => mo.disconnect());
  return {
    host,
    /** @param {string} sel */
    $: (sel) => /** @type {HTMLElement} */ (host.querySelector(sel)),
    seen: () =>
      mo.takeRecords().map((m) => ({
        type: m.type,
        target: m.target,
        name: m.attributeName,
        added: m.addedNodes.length,
        removed: m.removedNodes.length,
      })),
  };
}

const CART = `<section class="cart">
  <p class="price" data-amo="price">$1,250.50</p>
  <span class="count" data-amo="count">2</span>
  <em class="sale" data-amo="regular:hidden" hidden>on sale</em>
  <button class="add" data-amo="busy:disabled label:aria-label" aria-label="Add one">+1</button>
</section>`;

test('resume binds what the page shows and writes NOTHING while binding', () => {
  const p = page(CART);
  const s = resume(p.host);
  expect(Object.keys(s).sort()).toEqual(['busy', 'count', 'label', 'price', 'regular']);
  expect(s.price.value).toBe('$1,250.50'); // the page's string, exactly — never parsed
  expect(s.count.value).toBe('2');
  expect(s.regular.value).toBe(true); // empty attribute → true
  expect(s.busy.value).toBe(false); // absent attribute → false
  expect(s.label.value).toBe('Add one');
  flushSync();
  expect(p.seen()).toEqual([]);
  expect(p.$('.price').textContent).toBe('$1,250.50');
});

test('a write touches exactly the marked node, once, and in place', () => {
  const p = page(CART);
  const s = resume(p.host);
  const priceText = p.$('.price').firstChild;

  s.count.value = '3';
  flushSync();
  const seen = p.seen();
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({ type: 'characterData', target: p.$('.count').firstChild });

  s.price.value = 1300; // any value, by the hole rule: written as its text
  s.regular.value = false;
  s.busy.value = true;
  s.label.value = 'Adding';
  flushSync();
  expect(p.seen().map((r) => [r.type, r.name])).toEqual([
    ['characterData', null],
    ['attributes', 'hidden'],
    ['attributes', 'disabled'],
    ['attributes', 'aria-label'],
  ]);
  expect(p.$('.price').firstChild).toBe(priceText); // the same text node, written
  expect(p.$('.price').textContent).toBe('1300');
  expect(p.$('.sale').hasAttribute('hidden')).toBe(false);
  expect(p.$('.add').getAttribute('disabled')).toBe('');
  expect(p.$('.add').getAttribute('aria-label')).toBe('Adding');
});

test('a write of what the page already shows writes nothing', () => {
  const p = page(CART);
  const s = resume(p.host);
  s.count.value = 2; // a number that reads as the same text
  s.regular.value = true;
  s.busy.value = null; // removes — and it is already absent
  flushSync();
  expect(p.seen()).toEqual([]);
});

test('an absent marker binds nothing and never throws: declared names hold their defaults', () => {
  const p = page(CART);
  const s = resume(p.host, { count: '0', stock: 5, open: false });
  expect(s.count.value).toBe('2'); // the page wins over the default
  expect(s.stock.value).toBe(5);
  expect(s.open.value).toBe(false);
  s.stock.value = 4;
  s.open.value = true;
  flushSync();
  expect(p.seen()).toEqual([]);

  // no island at all: still the declared signals, still nothing thrown
  const none = resume(null, { count: '0' });
  expect(none.count.value).toBe('0');
  expect(Object.keys(resume(document.createElement('div')))).toEqual([]);
});

test('one name marked twice is one signal: the first value, nothing written now, both written later', () => {
  const p = page(`<div><b class="a" data-amo="total">10</b><i class="b" data-amo="total">9</i></div>`);
  const s = resume(p.host);
  expect(s.total.value).toBe('10');
  flushSync();
  expect(p.seen()).toEqual([]);
  expect(p.$('.b').textContent).toBe('9'); // left as drawn until the first write

  s.total.value = '11';
  flushSync();
  expect(p.$('.a').textContent).toBe('11');
  expect(p.$('.b').textContent).toBe('11');
  expect(p.seen()).toHaveLength(2);
});

test('the host itself may carry a marker; several tokens on one element bind each', () => {
  const p = page(`<article data-amo="state:data-state picked:aria-busy" data-state="idle">x</article>`);
  const el = /** @type {Element} */ (p.host.firstElementChild);
  const s = resume(el);
  expect(s.state.value).toBe('idle');
  expect(s.picked.value).toBe(false);
  s.state.value = 'busy';
  s.picked.value = 'true';
  flushSync();
  expect(el.getAttribute('data-state')).toBe('busy');
  expect(el.getAttribute('aria-busy')).toBe('true');
});

test('form state reads and writes the live property, as bindAttr does', () => {
  const p = page(`<form>
    <input class="qty" data-amo="qty:value" value="1">
    <input class="gift" type="checkbox" data-amo="gift:checked" checked>
  </form>`);
  /** @type {HTMLInputElement} */ (p.$('.qty')).value = '4'; // typed before the island loaded
  const s = resume(p.host);
  expect(s.qty.value).toBe('4');
  expect(s.gift.value).toBe(true);
  s.gift.value = false;
  s.qty.value = 5;
  flushSync();
  expect(/** @type {HTMLInputElement} */ (p.$('.gift')).checked).toBe(false);
  expect(/** @type {HTMLInputElement} */ (p.$('.qty')).value).toBe('5');
});

test('form state the browser restores after the island ran is read again at pageshow, writing nothing', () => {
  // Chrome restores form state on back/forward after `load`, so after every
  // script: the island resumed the server's values, then the page changed
  const p = page(`<form>
    <input class="qty" data-amo="qty:value" value="1">
    <input class="gift" type="checkbox" data-amo="gift:checked">
  </form>`);
  const s = resume(p.host);
  expect([s.qty.value, s.gift.value]).toEqual(['1', false]);
  /** @type {HTMLInputElement} */ (p.$('.qty')).value = '4';
  /** @type {HTMLInputElement} */ (p.$('.gift')).checked = true;
  dispatchEvent(new Event('pageshow'));
  flushSync();
  expect([s.qty.value, s.gift.value]).toEqual(['4', true]);
  expect(p.seen()).toEqual([]);
  s.qty.value = 5; // and the bindings still write
  flushSync();
  expect(/** @type {HTMLInputElement} */ (p.$('.qty')).value).toBe('5');
});

test('pageshow after the scope was disposed writes nothing to the page', () => {
  const p = page(`<input class="qty" data-amo="qty:value" value="1">`);
  const { s, dispose } = root((dispose) => ({ s: resume(p.host), dispose }));
  dispose();
  /** @type {HTMLInputElement} */ (p.$('.qty')).value = '4';
  dispatchEvent(new Event('pageshow'));
  s.qty.value = '7';
  flushSync();
  expect(/** @type {HTMLInputElement} */ (p.$('.qty')).value).toBe('4');
  expect(p.seen()).toEqual([]);
});

test('an empty marked element gets its text node at the first write with text, never before', () => {
  const p = page(`<p><span class="note" data-amo="note"></span></p>`);
  const s = resume(p.host, { note: '' });
  expect(s.note.value).toBe('');
  s.note.value = '';
  flushSync();
  expect(p.seen()).toEqual([]);
  s.note.value = 'Saved';
  flushSync();
  expect(p.seen()).toEqual([expect.objectContaining({ type: 'childList', added: 1 })]);
  const t = p.$('.note').firstChild;
  s.note.value = 'Saved again';
  flushSync();
  expect(p.$('.note').firstChild).toBe(t);
  expect(p.$('.note').textContent).toBe('Saved again');
});

test('a token it cannot bind is skipped, never thrown — and nothing is written there', () => {
  const p = page(`<div>
    <a class="go" href="#" data-amo="run:onclick bad:ref :x a:b:c">go</a>
    <p class="mixed" data-amo="title">Hello <b>you</b></p>
  </div>`);
  const before = p.host.innerHTML;
  const s = resume(p.host, { run: 'alert(1)', title: '' });
  expect(Object.keys(s).sort()).toEqual(['run', 'title']); // only the declared names
  s.run.value = 'alert(2)';
  s.title.value = 'Bye';
  flushSync();
  expect(p.host.innerHTML).toBe(before);
  expect(p.$('.go').hasAttribute('onclick')).toBe(false);
  expect(p.seen()).toEqual([]);
});

test('text is read and written as text: no markup is ever parsed from a value', () => {
  const p = page(`<p class="q" data-amo="q">a &lt;b&gt; &amp; c</p>`);
  const s = resume(p.host);
  expect(s.q.value).toBe('a <b> & c');
  s.q.value = '<img src=x onerror=alert(1)>';
  flushSync();
  expect(p.$('.q').children).toHaveLength(0);
  expect(p.$('.q').textContent).toBe('<img src=x onerror=alert(1)>');
});

test('inside a scope the scope owns the bindings: disposing it stops the writes', () => {
  const p = page(CART);
  const s = root((dispose) => {
    const s = resume(p.host);
    after.push(dispose);
    return { s, dispose };
  });
  s.dispose();
  s.s.count.value = '9';
  flushSync();
  expect(p.$('.count').textContent).toBe('2');
  expect(p.seen()).toEqual([]);
});

test('a list that grows uses mount() for the new items, and they may read resumed signals', () => {
  const p = page(`<div>
    <span class="unit" data-amo="unit">USD</span>
    <ul class="lines"><li>pen</li><li>ink</li></ul>
  </div>`);
  const s = resume(p.host);
  const ul = p.$('.lines');
  const first = ul.firstChild;
  /** @param {string} name */
  const Line = (name) => html`<li class="new"><b>${name}</b> <i>${s.unit}</i></li>`;
  mount(() => Line('cap'), ul);
  expect(ul.firstChild).toBe(first); // the server's items stay where they are
  expect(ul.innerHTML).toBe('<li>pen</li><li>ink</li><li class="new"><b>cap</b> <i>USD</i></li>');

  s.unit.value = 'EUR';
  mount(() => Line('nib'), ul);
  flushSync();
  expect(p.$('.unit').textContent).toBe('EUR');
  expect([...ul.querySelectorAll('.new')].map((li) => li.textContent)).toEqual(['cap EUR', 'nib EUR']);
});

test('known exception: a numeric live property (progress, meter) is written once at resume, to the same value', () => {
  // bindAttr compares the element's numeric property with the string it would
  // write, so its first run always writes there; what the page shows is unchanged
  const p = page(`<div><progress class="done" data-amo="done:value" max="1" value="0.5"></progress></div>`);
  const s = resume(p.host);
  flushSync();
  expect(s.done.value).toBe(0.5);
  expect(p.seen()).toHaveLength(1);
  expect(/** @type {HTMLProgressElement} */ (p.$('.done')).value).toBe(0.5);
});
