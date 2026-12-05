/**
 * amo runtime — keyed mapping for list holes.
 *
 *   html`<ul>${each(items, (it) => it.id, (it) => html`<li>${it.label}</li>`)}</ul>`
 *
 * each() returns a FUNCTION — so by the hole rule it becomes an effect, and
 * re-runs whenever the source signal changes. It keeps a key → node cache:
 * `render` runs ONCE per key while the key stays present; the node is then
 * moved by the reconciler, never rebuilt — that is what preserves DOM state
 * (focus, input value) across reorders.
 *
 * Consequence to know: if an item's DATA changes while its key stays, the
 * cached node does NOT re-render — put signals inside items for that.
 * A key that disappears drops out of the cache; if it returns later it gets
 * a fresh node.
 *
 * Ownership (v0.5): every key's render runs in a DETACHED root, so list
 * re-runs (reorders, appends) never touch living rows; a leaving key
 * disposes exactly its own scope, and disposing the hole that hosts the
 * list disposes every row.
 */

import { isSignal, root, onDispose } from './signal.js';

/**
 * @template T
 * @param {{ value: readonly T[] } | (() => readonly T[])} source  a signal
 *   holding an array, or a function returning one
 * @param {(item: T, index: number) => unknown} key  stable identity per item
 * @param {(item: T, index: number) => Node} render  built once per key
 * @returns {() => Node[]}
 */
export function each(source, key, render) {
  if (!isSignal(source) && typeof source !== 'function') {
    throw new Error('amo: each() source must be signal or function');
  }
  const read = isSignal(source)
    ? () => /** @type {{value: any[]}} */ (source).value
    : /** @type {() => any[]} */ (source);

  /** @type {Map<unknown, { node: Node, dispose: () => void }>} */
  let cache = new Map();
  /** rows must die with the hole hosting the list — not with its re-runs */
  let hooked = false;

  return () => {
    if (!hooked) {
      hooked = onDispose(() => {
        for (const entry of cache.values()) entry.dispose();
        cache = new Map();
      });
    }
    const items = read();
    /** @type {Map<unknown, { node: Node, dispose: () => void }>} */
    const next = new Map();
    const nodes = items.map((item, i) => {
      const k = key(item, i);
      if (next.has(k)) {
        throw new Error(`amo: duplicate key in each(): ${String(k)}`);
      }
      let entry = cache.get(k);
      if (entry === undefined) {
        // every key gets its own DETACHED root: the list effect re-runs on
        // any change, and per-run teardown must never touch reused rows —
        // a row's scope dies exactly when its key leaves.
        entry = root((dispose) => ({ node: render(item, i), dispose }));
        if (entry.node.nodeType === 11) {
          entry.dispose();
          throw new Error('amo: each() render must return one element');
        }
      }
      next.set(k, entry);
      return entry.node;
    });
    for (const [k, entry] of cache) {
      if (!next.has(k)) entry.dispose(); // key left → its whole scope goes too
    }
    cache = next;
    return nodes;
  };
}

/**
 * A conditional that KEEPS its node.
 *
 *   html`<p>${when(() => user.value, () => html`<b>${() => user.value.name}</b>`)}</p>`
 *
 * A function hole that returns a template builds a fresh one on every run:
 * `${() => (user.value ? html`<b>…</b>` : '')}` replaces the `<b>` whenever
 * `user` is written, also when it stays truthy — and the old node's own holes
 * die with it. when() is each() over a list of at most one key, the TRUTH of
 * the condition: a branch is built once, in its own detached scope, and both
 * the node and its inner bindings live for as long as the truth holds. Only a
 * flip disposes it and builds the other side.
 *
 * It returns a function, so by the hole rule it is an effect in the browser
 * and is called once on the server — the same source compiles for both.
 *
 * A branch is a row: one element, never text or a fragment. And a kept branch
 * stays subscribed to what it reads, so a write that flips the condition may
 * reach the branch's own holes once more before the branch goes — read what
 * the condition guards defensively there (`user.value?.name`).
 *
 * @param {() => unknown} test  its truthiness picks the branch
 * @param {() => Node} then  built once each time the condition turns true
 * @param {() => Node} [otherwise]  the other side; nothing when omitted
 * @returns {() => Node[]}
 */
export function when(test, then, otherwise) {
  // the key IS the branch: the same function while the truth holds, so each()
  // keeps its node; the other one (or none) on a flip, so each() swaps it
  return each(
    () => (test() ? [then] : otherwise ? [otherwise] : []),
    (branch) => branch,
    (branch) => branch(),
  );
}
