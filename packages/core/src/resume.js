/**
 * amo runtime — resume(): signals for markup a string renderer already drew.
 *
 *   <p data-amo="count">3</p> <button data-amo="busy:disabled">+1</button>
 *
 *   const { count, busy } = resume(island, { count: '0', busy: false });
 *   count.value = '4';   // writes that <p>'s text node, nothing else
 *
 * The marker is a plain attribute, so ANY string renderer writes it: a
 * template for the server target carries it verbatim like every static
 * attribute. Its value is one or more space-separated tokens:
 *   name        the element's text is the signal `name`
 *   name:attr   the element's attribute `attr` is the signal `name`
 *
 * What it does, in full:
 *   1. finds every marker under `host` (host included), in document order;
 *   2. makes ONE signal per name, holding the value the page shows where the
 *      name is first marked — text as it reads, an attribute as bindAttr
 *      would have written it (absent → false, empty → true, else its text;
 *      value/checked/selected/indeterminate read as the live property, and
 *      again at the page's first pageshow);
 *   3. binds that signal to every element marked with its name. Nothing is
 *      written now; a later write touches exactly the marked node, and only
 *      when what it shows changes.
 *
 * No compiler, no template, no node created or moved. A name the island
 * declares in `names` and the page does not mark still gets a signal (its
 * default, bound to nothing), so code written against it never throws. A
 * token this module cannot bind is skipped, never thrown: an attribute named
 * on* (a write there would be code), `ref`, or a malformed token; so is a text
 * marker on an element holding anything but its text — a text write would
 * erase the rest. Items added later are built with html`` and mount(), as
 * ever; they may read these signals in their holes.
 *
 * Opt-in: nothing else in core imports this file.
 */

import { signal, effect, root, owned } from './signal.js';
import { bindAttr, asText } from './bind.js';

/** @typedef {import('./signal.js').Signal<any>} AnySignal */

/** the names bind.js writes as live properties — the page holds them there too */
const LIVE = ['value', 'checked', 'selected', 'indeterminate'];

/** `name` or `name:attr`; an attribute name of letters, digits, `-`, `_`, `.` */
const TOKEN = /^([^:]+)(?::([a-z][\w.-]*))?$/i;

/**
 * Find the markers under `host`, make a signal per name from the values
 * already in the page, and bind each to its marked elements.
 *
 * @template {Record<string, unknown>} [T={}]
 * @param {ParentNode | null | undefined} host  the island; null binds nothing
 * @param {T} [names]  every name the island uses, with the value it holds
 *   when the page does not mark it
 * @returns {{ [K in keyof T]: import('./signal.js').Signal<T[K]> } & Record<string, AnySignal>}
 */
export function resume(host, names) {
  // like mount(): at top level an app-lifetime scope owns the bindings; inside
  // a scope — root((dispose) => resume(el)) — that scope does
  return owned() ? bindAll(host, names) : root(() => bindAll(host, names));
}

/**
 * @param {ParentNode | null | undefined} host
 * @param {Record<string, unknown> | undefined} names
 * @returns {any}
 */
function bindAll(host, names) {
  /** @type {Record<string, AnySignal>} */
  const out = Object.create(null);
  /** @type {Element[]} */
  const els = [];
  /** @type {(() => void)[]} the form-state reads, taken again at pageshow */
  const live = [];
  if (host) {
    if (/** @type {Element} */ (host).hasAttribute?.('data-amo')) els.push(/** @type {Element} */ (host));
    els.push(...host.querySelectorAll('[data-amo]'));
  }
  for (const el of els) {
    for (const token of /** @type {string} */ (el.getAttribute('data-amo')).split(/\s+/)) {
      const m = TOKEN.exec(token);
      if (!m) continue;
      const [, name, attr] = m;
      if (attr ? /^on|^ref$/i.test(attr) : !holdsTextOnly(el)) continue;
      const own = attr ? readAttr(el, attr) : el.textContent;
      const s = (out[name] ??= signal(own));
      if (attr) {
        bindAttr(el, attr, firstOwn(s, own));
        if (isLive(el, attr)) live.push(() => (s.value = readAttr(el, attr)));
      } else bindText(el, s);
    }
  }
  // the browser may restore form state AFTER every script ran: Chrome does it
  // on back/forward once `load` has fired, right before the page's first
  // pageshow. Then a form-state signal takes what the page shows; the write
  // that follows finds the DOM holding it already and does nothing
  if (live.length) addEventListener('pageshow', () => live.forEach((read) => read()), { once: true });
  if (names) for (const k in names) out[k] ??= signal(names[k]);
  return out;
}

/**
 * @param {Element} el
 * @param {string} name
 * @returns {boolean} does bindAttr write this name as the live property?
 */
function isLive(el, name) {
  return LIVE.includes(name) && name in el;
}

/**
 * @param {Element} el
 * @returns {boolean} does the element hold nothing, or one text node alone?
 */
function holdsTextOnly(el) {
  const n = el.childNodes;
  return n.length === 0 || (n.length === 1 && /** @type {Node} */ (n[0]).nodeType === 3);
}

/**
 * The attribute as bindAttr would have written it, read back.
 * @param {Element} el
 * @param {string} name
 */
function readAttr(el, name) {
  if (isLive(el, name)) return /** @type {*} */ (el)[name];
  const v = el.getAttribute(name);
  return v == null ? false : v === '' ? true : v;
}

/**
 * A function hole for bindAttr whose FIRST run answers with this element's
 * own page value (so bindAttr's cutoff writes nothing) while subscribing to
 * the signal; every later run answers with the signal.
 * @param {AnySignal} s
 * @param {*} own
 */
function firstOwn(s, own) {
  let first = true;
  return () => {
    const v = s.value;
    if (!first) return v;
    first = false;
    return own;
  };
}

/**
 * The element's text follows the signal: its one text node is written in
 * place, or one is added when an empty element first gets text.
 * @param {Element} el
 * @param {AnySignal} s
 */
function bindText(el, s) {
  let first = true;
  effect(() => {
    const t = asText(s.value);
    if (first) return void (first = false);
    const n = /** @type {Text | null} */ (el.firstChild);
    if (n) {
      if (n.data !== t) n.data = t;
    } else if (t) el.append(t);
  });
}
