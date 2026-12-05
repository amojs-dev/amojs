/**
 * The resume() guarantees, as pages a real browser loads.
 *
 * Each case is a document of its own: the suite (../resume.browser.test.js)
 * serves `markup` inside `<div id="host">` as the page's body, so the
 * browser's own parser draws it, as it would a server's response. The page
 * imports core, runs `run(host, api)` and hands back what it observed; the
 * suite compares that with `expect`, in every browser, for core's raw `src/`
 * and for the prebuilt `dist/browser-resume.js`. A case with `reload` is
 * then driven: real input into the page, the navigation after which the
 * browser restores that input (a reload, or away and back), and the page's
 * second answer compared with `expectReload`.
 *
 * The cases are resume.test.js's, which runs them under happy-dom. This file
 * runs in the browser and imports nothing: the page decides which core it
 * hands over.
 */

/**
 * @typedef {object} Api
 * @property {typeof import('../../src/resume.js').resume} resume
 * @property {typeof import('../../src/signal.js').root} root
 * @property {typeof import('../../src/signal.js').effect} effect
 * @property {typeof import('../../src/signal.js').flushSync} flushSync
 * @property {typeof import('../../src/mount.js').mount} mount
 * @property {typeof import('../../src/html.js').html | undefined} html  only
 *   when the page loads core's src/; the bundle holds no template parser
 */

/**
 * @typedef {object} Case
 * @property {string} id
 * @property {string} title
 * @property {string} markup
 * @property {(host: HTMLElement, api: Api) => unknown} run  may return a promise
 * @property {unknown} expect
 * @property {{ fill?: [string, string][], check?: string[], select?: [string, string][] }} [reload]
 *   real input the suite gives the page before the browser's restoring navigation
 * @property {unknown} [expectReload]
 */

/**
 * Watch everything under `host`; `seen()` takes what happened since the last
 * call, as [type, attribute, where, added, removed].
 * @param {Node} host
 */
function watch(host) {
  const mo = new MutationObserver(() => {});
  mo.observe(host, { childList: true, attributes: true, characterData: true, subtree: true });
  return () =>
    mo
      .takeRecords()
      .map((m) => [m.type, m.attributeName ?? '', where(m.target), m.addedNodes.length, m.removedNodes.length]);
}

/**
 * A node, named for a reader: its element's class (or tag), and whether it is
 * that element's text.
 * @param {Node} n
 */
function where(n) {
  const el = /** @type {Element} */ (n.nodeType === 1 ? n : n.parentElement);
  return (n.nodeType === 3 ? '#text of ' : '') + (el.getAttribute('class') || el.localName);
}

/**
 * @param {ParentNode} host
 * @param {string} sel
 */
const $ = (host, sel) => /** @type {HTMLElement} */ (host.querySelector(sel));

const CART = `<section class="cart">
  <p class="price" data-amo="price">$1,250.50</p>
  <span class="count" data-amo="count">2</span>
  <em class="sale" data-amo="regular:hidden" hidden>on sale</em>
  <button class="add" data-amo="busy:disabled label:aria-label" aria-label="Add one">+1</button>
</section>`;

/** @type {Case[]} */
export const CASES = [
  {
    id: 'binds',
    title: 'resume binds what the page shows and writes nothing while binding',
    markup: CART,
    run(host, { resume, flushSync }) {
      const seen = watch(host);
      const s = resume(host);
      flushSync();
      return {
        names: Object.keys(s).sort(),
        values: [s.price.value, s.count.value, s.regular.value, s.busy.value, s.label.value],
        seen: seen(),
      };
    },
    expect: {
      names: ['busy', 'count', 'label', 'price', 'regular'],
      values: ['$1,250.50', '2', true, false, 'Add one'],
      seen: [],
    },
  },
  {
    id: 'writes',
    title: 'a write touches exactly the marked node, once, and in place',
    markup: CART,
    run(host, { resume, flushSync }) {
      const s = resume(host);
      const seen = watch(host);
      const priceText = $(host, '.price').firstChild;
      const countText = $(host, '.count').firstChild;
      s.count.value = '3';
      flushSync();
      const one = seen();
      s.price.value = 1300;
      s.regular.value = false;
      s.busy.value = true;
      s.label.value = 'Adding';
      flushSync();
      return {
        one,
        four: seen(),
        sameTextNodes: $(host, '.price').firstChild === priceText && $(host, '.count').firstChild === countText,
        html: host.innerHTML,
      };
    },
    expect: {
      one: [['characterData', '', '#text of count', 0, 0]],
      four: [
        ['characterData', '', '#text of price', 0, 0],
        ['attributes', 'hidden', 'sale', 0, 0],
        ['attributes', 'disabled', 'add', 0, 0],
        ['attributes', 'aria-label', 'add', 0, 0],
      ],
      sameTextNodes: true,
      html: `<section class="cart">
  <p class="price" data-amo="price">1300</p>
  <span class="count" data-amo="count">3</span>
  <em class="sale" data-amo="regular:hidden">on sale</em>
  <button class="add" data-amo="busy:disabled label:aria-label" aria-label="Adding" disabled="">+1</button>
</section>`,
    },
  },
  {
    id: 'same',
    title: 'a write of what the page already shows writes nothing',
    markup: CART,
    run(host, { resume, flushSync }) {
      const s = resume(host);
      const seen = watch(host);
      s.count.value = 2; // a number that reads as the same text
      s.regular.value = true;
      s.busy.value = null; // removes, and it is already absent
      flushSync();
      return seen();
    },
    expect: [],
  },
  {
    id: 'absent',
    title: 'an absent marker binds nothing and never throws: declared names hold their defaults',
    markup: CART,
    run(host, { resume, flushSync }) {
      const seen = watch(host);
      const s = resume(host, { count: '0', stock: 5, open: false });
      const values = [s.count.value, s.stock.value, s.open.value];
      s.stock.value = 4;
      s.open.value = true;
      flushSync();
      return {
        values,
        seen: seen(),
        none: resume(null, { count: '0' }).count.value,
        empty: Object.keys(resume(document.createElement('div'))),
      };
    },
    expect: { values: ['2', 5, false], seen: [], none: '0', empty: [] },
  },
  {
    id: 'twice',
    title: 'one name marked twice is one signal: the first value, nothing written now, both later',
    markup: '<div><b class="a" data-amo="total">10</b><i class="b" data-amo="total">9</i></div>',
    run(host, { resume, flushSync }) {
      const seen = watch(host);
      const s = resume(host);
      flushSync();
      const atBind = [s.total.value, seen(), $(host, '.b').textContent];
      s.total.value = '11';
      flushSync();
      return { atBind, after: [$(host, '.a').textContent, $(host, '.b').textContent], seen: seen() };
    },
    expect: {
      atBind: ['10', [], '9'],
      after: ['11', '11'],
      seen: [
        ['characterData', '', '#text of a', 0, 0],
        ['characterData', '', '#text of b', 0, 0],
      ],
    },
  },
  {
    id: 'host',
    title: 'the host itself may carry a marker; several tokens on one element bind each',
    markup: '<article class="card" data-amo="state:data-state picked:aria-busy" data-state="idle">x</article>',
    run(host, { resume, flushSync }) {
      const el = /** @type {HTMLElement} */ (host.firstElementChild);
      const s = resume(el);
      const read = [s.state.value, s.picked.value];
      s.state.value = 'busy';
      s.picked.value = 'true';
      flushSync();
      return { read, now: [el.getAttribute('data-state'), el.getAttribute('aria-busy')] };
    },
    expect: { read: ['idle', false], now: ['busy', 'true'] },
  },
  {
    id: 'form',
    title: 'form state reads and writes the live property, as bindAttr does',
    markup: `<form>
    <input class="qty" data-amo="qty:value" value="1">
    <input class="gift" type="checkbox" data-amo="gift:checked" checked>
    <input class="mixed" type="checkbox" data-amo="mixed:indeterminate">
    <select class="size" data-amo="size:value"><option value="s">S</option><option value="m" selected>M</option><option value="l">L</option></select>
  </form>`,
    run(host, { resume, flushSync }) {
      const qty = /** @type {HTMLInputElement} */ ($(host, '.qty'));
      const gift = /** @type {HTMLInputElement} */ ($(host, '.gift'));
      const mixed = /** @type {HTMLInputElement} */ ($(host, '.mixed'));
      const size = /** @type {HTMLSelectElement} */ ($(host, '.size'));
      qty.value = '4'; // changed before the island loaded: the live value is the truth
      mixed.indeterminate = true;
      const seen = watch(host);
      const s = resume(host);
      const read = [s.qty.value, s.gift.value, s.mixed.value, s.size.value];
      s.qty.value = 5;
      s.gift.value = false;
      s.mixed.value = false;
      s.size.value = 'l';
      flushSync();
      return {
        read,
        live: [qty.value, gift.checked, mixed.indeterminate, size.value],
        // the attributes stay the defaults the server drew; no record at all
        attrs: [qty.getAttribute('value'), gift.hasAttribute('checked')],
        seen: seen(),
      };
    },
    expect: { read: ['4', true, true, 'm'], live: ['5', false, false, 'l'], attrs: ['1', true], seen: [] },
  },
  {
    id: 'restored',
    title: 'what the browser restores into the page is what the signals hold, with nothing written',
    markup: `<form>
    <input class="q" name="q" data-amo="q:value" value="server">
    <input class="c" name="c" type="checkbox" data-amo="c:checked">
    <select class="s" name="s" data-amo="s:value"><option value="m" selected>M</option><option value="l">L</option></select>
  </form>`,
    async run(host, { resume, flushSync }) {
      const nav = /** @type {PerformanceNavigationTiming | undefined} */ (
        performance.getEntriesByType('navigation')[0]
      );
      const q = /** @type {HTMLInputElement} */ ($(host, '.q'));
      const c = /** @type {HTMLInputElement} */ ($(host, '.c'));
      const sel = /** @type {HTMLSelectElement} */ ($(host, '.s'));
      const seen = watch(host);
      const s = resume(host);
      // a browser may restore after every script ran (Chrome, right before the
      // first pageshow): answer once the page has shown
      if (document.readyState !== 'complete') {
        await new Promise((done) => addEventListener('pageshow', () => setTimeout(done), { once: true }));
      }
      flushSync();
      return {
        restored: nav?.type !== 'navigate',
        page: [q.value, c.checked, sel.value],
        read: [s.q.value, s.c.value, s.s.value],
        seen: seen(),
      };
    },
    expect: { restored: false, page: ['server', false, 'm'], read: ['server', false, 'm'], seen: [] },
    reload: { fill: [['.q', 'typed']], check: ['.c'], select: [['.s', 'l']] },
    expectReload: { restored: true, page: ['typed', true, 'l'], read: ['typed', true, 'l'], seen: [] },
  },
  {
    id: 'empty',
    title: 'an empty marked element gets its text node at the first write with text, never before',
    markup: '<p><span class="note" data-amo="note"></span></p>',
    run(host, { resume, flushSync }) {
      const s = resume(host, { note: '' });
      const seen = watch(host);
      const read = s.note.value;
      s.note.value = '';
      flushSync();
      const none = seen();
      s.note.value = 'Saved';
      flushSync();
      const added = seen();
      const t = $(host, '.note').firstChild;
      s.note.value = 'Saved again';
      flushSync();
      return { read, none, added, kept: $(host, '.note').firstChild === t, text: $(host, '.note').textContent };
    },
    expect: { read: '', none: [], added: [['childList', '', 'note', 1, 0]], kept: true, text: 'Saved again' },
  },
  {
    id: 'skipped',
    title: 'a token it cannot bind is skipped, never thrown, and nothing is written there',
    markup: `<div>
    <a class="go" href="#" data-amo="run:onclick bad:ref :x a:b:c">go</a>
    <p class="mixed" data-amo="title">Hello <b>you</b></p>
  </div>`,
    run(host, { resume, flushSync }) {
      const before = host.innerHTML;
      const seen = watch(host);
      const s = resume(host, { run: 'alert(1)', title: '' });
      const names = Object.keys(s).sort();
      s.run.value = 'alert(2)';
      s.title.value = 'Bye';
      flushSync();
      return { names, same: host.innerHTML === before, onclick: $(host, '.go').hasAttribute('onclick'), seen: seen() };
    },
    expect: { names: ['run', 'title'], same: true, onclick: false, seen: [] },
  },
  {
    id: 'text',
    title: 'text is read and written as text: no markup is ever parsed from a value',
    markup: '<p class="q" data-amo="q">a &lt;b&gt; &amp; c</p>',
    run(host, { resume, flushSync }) {
      const s = resume(host);
      const read = s.q.value;
      s.q.value = '<img src=x onerror=alert(1)>';
      flushSync();
      return { read, children: $(host, '.q').children.length, text: $(host, '.q').textContent };
    },
    expect: { read: 'a <b> & c', children: 0, text: '<img src=x onerror=alert(1)>' },
  },
  {
    id: 'scope',
    title: 'inside a scope the scope owns the bindings: disposing it stops the writes',
    markup: CART,
    run(host, { resume, root, flushSync }) {
      const seen = watch(host);
      const { s, dispose } = root((dispose) => ({ s: resume(host), dispose }));
      dispose();
      s.count.value = '9';
      flushSync();
      return { text: $(host, '.count').textContent, seen: seen() };
    },
    expect: { text: '2', seen: [] },
  },
  {
    id: 'grows',
    title: 'a list that grows mounts its new items beside the server ones, and they read resumed signals',
    markup: `<div>
    <span class="unit" data-amo="unit">USD</span>
    <ul class="lines"><li>pen</li><li>ink</li></ul>
  </div>`,
    run(host, { resume, mount, effect, html, flushSync }) {
      const s = resume(host);
      const ul = $(host, '.lines');
      const first = ul.firstChild;
      /** an item built with raw templates where the page has the parser, by hand where it does not */
      const Line = (/** @type {string} */ name) => {
        if (html) return html`<li class="new"><b>${name}</b> <i>${s.unit}</i></li>`;
        const li = document.createElement('li');
        const b = document.createElement('b');
        const i = document.createElement('i');
        li.className = 'new';
        b.textContent = name;
        effect(() => void (i.textContent = String(s.unit.value)));
        li.append(b, ' ', i);
        return li;
      };
      mount(() => Line('cap'), ul);
      const once = ul.innerHTML;
      s.unit.value = 'EUR';
      mount(() => Line('nib'), ul);
      flushSync();
      return {
        kept: ul.firstChild === first,
        once,
        unit: $(host, '.unit').textContent,
        lines: [...ul.querySelectorAll('.new')].map((li) => li.textContent),
      };
    },
    expect: {
      kept: true,
      once: '<li>pen</li><li>ink</li><li class="new"><b>cap</b> <i>USD</i></li>',
      unit: 'EUR',
      lines: ['cap EUR', 'nib EUR'],
    },
  },
  {
    id: 'numeric',
    title: 'known exception: a numeric live property is written once at resume, to the value it holds',
    markup: '<div><progress class="done" data-amo="done:value" max="1" value="0.5"></progress></div>',
    run(host, { resume, flushSync }) {
      const seen = watch(host);
      const s = resume(host);
      flushSync();
      const el = /** @type {HTMLProgressElement} */ ($(host, '.done'));
      return { read: s.done.value, seen: seen(), value: el.value, attr: el.getAttribute('value') };
    },
    expect: { read: 0.5, seen: [['attributes', 'value', 'done', 0, 0]], value: 0.5, attr: '0.5' },
  },
];
