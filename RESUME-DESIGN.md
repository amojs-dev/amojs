# Resuming markup a server already drew

Status: **built, opt-in, not released.** `resume()` lives in
`packages/core/src/resume.js`, entry `@amojs.dev/core/resume`. Nothing else in
core imports it, so every size gate on the other entries is unchanged byte for
byte; it has a gate of its own (`packages/core/test/size.test.js`).

## The problem

An island whose markup a server drew as a string has two honest choices today:
rebuild its DOM in the browser (what the islands model does), or adopt the
server's tree by running the same template again, which needs the compiler and
the same template on both sides. Many islands need
neither: their markup has a fixed shape, and only a few values in it change —
a price, a count, a flag that hides a label, a button that is busy. For those,
the page already holds everything: the nodes and the values.

## The design: markers and `resume(root)`

**A marker is a plain attribute.** The server marks each spot that will change:

```html
<section class="cart">
  <p data-amo="price">$12.50</p>
  <span data-amo="count">2</span>
  <em data-amo="regular:hidden" hidden>on sale</em>
  <button data-amo="busy:disabled label:aria-label" aria-label="Add one">+1</button>
</section>
```

Its value is one or more space-separated tokens:

| token | binds |
|---|---|
| `name` | the element's text |
| `name:attr` | the element's attribute `attr` |

Because it is an attribute, **any string renderer writes it**, and AmoJS's
server target already does: a static `data-amo="…"` in a template is emitted
verbatim, and so is one written from an attribute hole
(`packages/compiler/test/resume.test.ts`). That is the whole of "markers in
string output": no new function, no compiler option, no change to the server
target's output. It is the smallest API that fits, because the server target's
contract is that it emits exactly the markup the template says.

**`resume(root, names?)` binds them in the browser.**

```js
import { resume } from '@amojs.dev/core/resume';

const { count, busy } = resume(island, { count: '0', busy: false });
island.querySelector('button').addEventListener('click', async () => {
  busy.value = true;
  count.value = String(Number(count.value) + 1); // writes that one text node
  busy.value = false;
});
```

1. It finds every marker under `root` (`root` included), in document order.
2. It makes **one signal per name**, holding the value the page shows where the
   name is first marked: text as it reads (decoded, never parsed: `$1,250.50`
   stays that string), an attribute as `bindAttr` would have written it —
   absent → `false`, empty → `true`, else its text; `value`, `checked`,
   `selected` and `indeterminate` read as the live property, so state the
   browser restored is kept, and read again at the page's first `pageshow`
   (below).
3. It binds that signal to **every** element marked with its name. Nothing is
   written while binding. A later write touches exactly the marked node — the
   element's one text node is written in place, an attribute through
   `bindAttr` — and only when what it shows changes.

The island's code is signals and handlers, never markup. Attributes go through
the same `bindAttr` a template hole uses, so the hole rule is the same: `null`,
`undefined` and `false` remove, `true` sets it empty, form state is written as
the live property.

### What it guarantees

- **No compiler, no redrawing, no mismatch.** No node is created, moved or
  replaced by `resume()`. Measured in the tests with a `MutationObserver`: zero
  records while binding; one record per write that changes the page. One known
  exception: a numeric live property (`value` on `<progress>` or `<meter>`) is
  written once while binding, to the value it already holds, because
  `bindAttr` compares that number with the string it would write.
- **Form state the browser restored is what the signals hold.** Browsers
  restore it at different moments, measured in Chrome 158 and Firefox 161:
  Firefox while it parses a reloaded page, before any script runs; Chrome on
  back/forward only, after `load`, right before `pageshow`, so after every
  module script. So the live properties are read when `resume()` runs and once
  more at the page's first `pageshow`; a signal that differs takes the page's
  value, and the write that follows finds the DOM holding it already. Nothing
  is written. A page restored whole from the back/forward cache needs nothing:
  its signals and its DOM were kept together.
- **An absent marker binds nothing and never throws.** Every name in `names`
  gets a signal; when the page does not mark it, the signal holds the given
  default and is bound to nothing. `resume(null, names)` returns the declared
  signals. Code written against a name therefore keeps working when a server
  stops drawing that spot.
- **A token it cannot bind is skipped, never thrown:** an attribute named
  `on…` (a write there would be code), `ref`, a malformed token, and a text
  marker on an element that holds anything but its text (a text write would
  erase the rest). Text is always written as text, never parsed as markup.
- **A name marked twice is one signal.** It holds the first element's value;
  the others are left as drawn until the first write, which brings them all to
  it. That is right for one value shown in two places, and wrong for repeated
  items that each hold their own state (rows, options): `resume(root)` binds
  every marker under `root`, nested ones included, so give each item a name of
  its own (`opt-3:aria-checked`, read as `s['opt-3']`), or leave the items
  unmarked and let the island's handlers write them. Resuming an item on its own
  root as well would put a second writer on the same node. A boundary that stops
  an outer `resume()` at an inner island is not built.
- **Ownership like `mount()`.** At top level the bindings live as long as the
  page; inside `root((dispose) => resume(el))` that scope owns them.

### How it is tested

Every guarantee above is a case in `packages/core/test/resume.test.js`, run
under happy-dom. The same cases run again in real browsers
(`packages/core/test/resume.browser.test.js`, cases in
`test/browser/resume-cases.js`): each is a page of its own, loaded by real
navigation so the browser's parser draws the markup, and resumed twice, by
core's raw `src/` and by `dist/browser-resume.js`. Restored form state is
driven for real: typing, checking and selecting, then the navigation after
which that browser restores it. A second suite
(`packages/compiler/test/resume.browser.test.ts`) runs the whole path: the
server target draws a page with markers, a DOM-compiled island resumes it on
the one-file bundle, real clicks drive it, and the page must end exactly as
the server target draws the new values, on the same elements, with one
mutation record per change.

The browser suites use Playwright when it is installed (or named by
`AMO_PLAYWRIGHT`) and drive the installed Google Chrome and Firefox; nothing
is downloaded, and without them the suites skip. Measured on Chrome 158 and
Firefox 161. Safari is not covered: `safaridriver` needs a setting turned on
by hand.

### Lists that grow

`resume()` binds what is there. A list that gains items in the browser builds
them as ever, with `html` and `mount()` into the list's element; the server's
items stay where they are, and the new items may read resumed signals in their
holes (a test does exactly this).

## What was considered and left out

- **Reading numbers from text.** A formatted number (separators, a currency
  sign, another script's digits) does not parse back, and a wrong parse would
  then be written over the server's text. The page's string is kept exactly;
  the island converts where it needs a number.
- **Functions or computeds in `names`.** A derived spot is an `effect` that
  writes a resumed signal; one fewer rule to learn.
- **Event markers.** Handlers are attached by the island's own code.
- **Automatic markers from the server target.** A marker names a spot for the
  island's code, so a name has to be chosen by a person; positional markers
  would tie the island to the template's shape, which is what this avoids.

## Cost and what is not here yet

- `resume.js` is about 710 B min+gz on its own; an island built on it (resume
  plus signals, one bundle) about 1.8 KB.
- Core's module-level state means two copies on one page do not work together
  (a signal of one copy is not tracked by an effect of the other). So there is
  a third prebuilt bundle, `dist/browser-resume.js` (`@amojs.dev/core/browser/resume`):
  `browser-runtime.js` plus `resume()`, no parser, gated at 3,136 B min+gz
  (3,077 B measured). `amo build`'s self-contained islands (`vendorCore`) map
  `/resume` to it, and when any island resumes, every runtime import of every
  island goes to it too, so the page still loads one core. `amo eject` copies
  `resume.js` with the rest. Raw templates (`@amojs.dev/core`, the full bundle)
  beside resume would still be a second copy: bundle those yourself, below.
- The uncompiled and compiled runtimes need nothing from it, and it needs
  nothing from the compiler.

### One file for a page: the recipe

Bundle the island, or one module that re-exports everything the page takes
from core, in a single pass, so core is inlined once:

```js
// island-core.js
export { resume } from '@amojs.dev/core/resume';
export { signal, computed, effect, mount } from '@amojs.dev/core/runtime';
// add html from '@amojs.dev/core' only if items are built from raw templates
```

```bash
esbuild island-core.js --bundle --minify --format=esm --outfile=island-core.min.js
```

Every island on the page then imports from that one file and from nothing else
of core. Measured on 5 December 2026 (esbuild, min + gzip level 9):

| one file holding | min | min+gz |
|---|---|---|
| `resume`, `signal`, `effect` | 4,245 B | 1,799 B (gated ≤ 1,856) |
| `resume`, `signal`, `computed`, `effect`, `mount` | 4,427 B | 1,852 B |
| the same plus raw `html` (the template parser) | 8,182 B | 3,422 B |
