# AmoJS

**Compiles to the vanilla JS you would have written.**

AmoJS is a fine-grained reactive UI library that a build-time compiler can
optimize — but never requires. You write standard JavaScript: signals plus
`` html`` `` tagged templates. It runs in the browser with no build step, no
bundler, and no configuration. No virtual DOM, no re-render-and-diff, and zero
runtime dependencies.

A complete compiled counter app — runtime included, minified and gzipped —
is **2034 bytes**, under 2 KB.

> **Pre-1.0.** This is published so the name is claimed and tooling can depend
> on a real version. The core is well tested and the size and correctness gates
> below run in CI; the documentation lives at [amojs.dev](https://amojs.dev).
> Read [Status](#status--what-is-not-here) before adopting it. The API may still
> change.

---

## Install

```bash
npm install @amojs.dev/core
```

Or skip installing altogether — it is plain ESM, so a browser can load it
directly:

```html
<script type="importmap">
  { "imports": { "@amojs.dev/core": "https://esm.sh/@amojs.dev/core" } }
</script>
<script type="module" src="./app.js"></script>
```

## The whole idea

```js
import { signal, computed, html, mount } from '@amojs.dev/core';

function Counter() {
  const count = signal(0);
  const double = computed(() => count.value * 2);

  return html`
    <div>
      <p>count = ${count} · double = ${double}</p>
      <button onclick=${() => count.value++}>+1</button>
    </div>`;
}

mount(Counter, document.getElementById('app'));
```

That file is the deployable artifact. There is no compile step between what you
wrote and what the browser runs.

A component is a plain function that returns a `Node`. Props are its arguments.
Composition is `import`. There is no component API, no lifecycle object, and no
file format — your file already runs.

### How a hole is bound

A template hole is exactly one of three things, and it means the same thing
compiled or not:

```js
html`<p>${'written once'}</p>`          // a constant   — written at build time
html`<p>${count}</p>`                    // a signal     — bound reactively
html`<p>${() => a.value * b.value}</p>`  // a function   — wrapped in an effect
```

Each hole gets its own tiny effect. When one signal changes, exactly one
expression re-evaluates and exactly one DOM node is touched. Nothing is
compared, because nothing needs to be.

An `on*` attribute takes the listener itself, or `[listener, options]` when
you need `addEventListener`'s `passive`, `capture` or `once`:

```js
html`<button onclick=${save}>Save</button>`
html`<div onscroll=${[onScroll, { passive: true }]}>…</div>`
```

### Lists

```js
import { each } from '@amojs.dev/core';

html`<ul>${each(items, (item) => item.id, Item)}</ul>`;
```

The key function is the second positional argument, so you cannot forget it.
Rows are rendered once per key and *moved*, never rebuilt — reconciliation is
move-minimal via a longest-increasing-subsequence pass (a swap costs 2 moves, a
reverse costs n−1, a rotate costs 1).

### Conditionals

A function hole that returns a template is a conditional already:

```js
html`<p>${() => (unread.value > 0 ? html`<b>${unread} unread</b>` : 'all read')}</p>`
```

It builds its template again each time it runs — whenever `unread` is written,
also when the answer stays the same. `when(test, then, otherwise?)` keeps the
node instead: `test` is read for its truthiness, `then` and `otherwise` each
return one element, and the result goes in a hole like any function:

```js
import { when } from '@amojs.dev/core';

html`<p>${when(
  () => unread.value > 0,
  () => html`<b>${unread} unread</b>`,   // built once; its own holes keep it current
  () => html`<i>all read</i>`,          // optional — nothing without it
)}</p>`;
```

The branch, its node and its inner bindings live for as long as the
condition's truth does not change; a flip disposes it and builds the other
side. It is `each()` over at most one row, so a branch is what a row is: one
element. On the server it is called once, like any function hole — the same
source compiles for both targets.

A kept branch stays subscribed to what it reads, so the write that flips the
condition may reach the branch's own holes once more before it goes: inside a
branch, read what the condition guards defensively (`user.value?.name`).

## Why it is this small

| gate (enforced in CI) | measured | budget |
|---|---|---|
| compiled counter app, all-in (bundle + min + gz) | **2034 B** | ≤ 2048 B |
| runtime minus template parser, bundled | 2646 B | ≤ 2688 B |
| no-build app, template parser included | 4270 B | ≤ 4288 B |
| compiled bytes ÷ hand-written vanilla bytes | **1.090** | ≤ 1.10 |

That last row is the point of the project. Compiled AmoJS output costs under
10% more than the vanilla DOM code a person would have written by hand — and
CI fails if that ever stops being true.

There is a second gate that matters more than bytes: AmoJS provably emits
*exactly* the DOM mutations a hand-written vanilla app does — on create,
update, churn, toggle, append, prepend, remove and clear. Writing a signal with
a value it already had produces zero DOM work, not a cheap diff.

## The compiler is an optimizer, not a requirement

The same source can be compiled ahead of time. The compiler hoists each
template, resolves every hole to a positional node walk, and drops the template
parser from the bundle entirely:

```bash
npx @amojs.dev/cli build src/ dist/
```

Every test fixture in this project runs in **both** modes and asserts identical
behavior. The uncompiled runtime is the semantic source of truth; the compiler
is only allowed to be faster and smaller.

## You can uninstall it

```bash
npx @amojs.dev/cli eject src/ dist/
```

`eject` emits readable vanilla JavaScript, hands over the runtime files, and
rewrites every `@amojs.dev/core` specifier to a relative path. The test suite executes
the ejected output and asserts there are zero bare-specifier imports left, so
module resolution never touches `node_modules` again. Delete AmoJS and the app
keeps working.

## The whole API — 15 names

| | |
|---|---|
| **state** | `signal` · `computed` · `effect` · `isSignal` · `untrack` |
| **template** | `html` · `svg` · `each` · `when` · the reserved `ref` attribute |
| **lifetime** | `mount` · `root` · `onCleanup` · `onMount` |
| **scheduling** | `flushSync` · `tick` |

`` svg`` `` is `` html`` `` for a template whose ROOT is an SVG element — `<g>`, `<circle>`,
a chart's keyed row — parsed in the SVG namespace. A template that merely
contains an `<svg>` needs nothing; the browser switches namespace at the tag.

`untrack(fn)` runs `fn` without subscribing to anything it reads — the
function-shaped twin of a signal's `.peek()`, for reads that go through a
helper or a computed.

Subpath entries for compiled and ejected output, which never load the template
parser: `@amojs.dev/core/runtime` and `@amojs.dev/core/compiled`.

## One request instead of seven

Raw ESM has no bundler, so an import chain *is* the network cost: loading the
source files directly costs seven requests, three levels deep. The package
therefore also ships prebuilt single-file twins — no build step, no bundler,
just a different url in the importmap:

| file | replaces | min+gz |
|---|---|---|
| `dist/browser.js` | `@amojs.dev/core` (parser included) | 3.5 KB |
| `dist/browser-runtime.js` | `@amojs.dev/core/runtime` **and** `/compiled` | 2.6 KB |

```html
<script type="importmap">
  {
    "imports": {
      "@amojs.dev/core/runtime": "/node_modules/@amojs.dev/core/dist/browser-runtime.js",
      "@amojs.dev/core/compiled": "/node_modules/@amojs.dev/core/dist/browser-runtime.js"
    }
  }
</script>
```

Pointing both specifiers at the **same** url is required, not cosmetic: core
keeps module-level state, so two copies on one page do not interoperate. A
compiled app must use `browser-runtime.js` — CI asserts it does not contain the
parser. `src/` remains the source of truth: it is what `amo eject` hands over
and what you read when you want to know what the code does.

## Status — what is not here

Stated plainly, because finding out later is worse:

- **Routing is a separate package** —
  [`@amojs.dev/router`](https://www.npmjs.com/package/@amojs.dev/router),
  built on the Navigation API. Its `load()` also answers the async-data
  question: pages receive *resolved* data, so there is no `resource()`
  primitive in core and none is planned.
- **Server rendering lives in the compiler, not here.**
  [`@amojs.dev/cli`](https://www.npmjs.com/package/@amojs.dev/cli)'s
  `amo build ssg` renders pages to static HTML at build time from the same
  templates (`amo build ssr` does it per request) — static islands, never
  hydration, so a page with no island ships zero script bytes. Nothing in
  this package runs on the server.
- **No deep reactivity, deliberately.** There is no Proxy layer. Replace the
  array (`items.value = [...items.value, x]`) or put a signal inside each item.
  Magic mutation cannot be ejected as "code you would have written", which is
  the whole promise.
- **The template language is a strict subset of HTML.** Closing tags must be
  explicit; raw-text elements (`<textarea>`, `<script>`, `<style>`, `<title>`)
  carry static content only, so a `<textarea>` binds through
  `value="${x}"` rather than through its children; and an attribute hole must
  be the entire attribute value — `class="${x}"`, not `class="a ${x}"`.
- **No global event delegation.** Listeners are attached per element with
  `addEventListener`, exactly as in vanilla.

Things it is measured against, honestly: on pure reactive-graph micro-benchmarks
the signal core sits roughly 6× behind `alien-signals`, which is invisible
behind real DOM work but is true. And no benchmark measures ecosystem, tooling
maturity, or production hardening — all of which the established frameworks
have and this does not.

## License

MIT © Hamidreza Behzadi
