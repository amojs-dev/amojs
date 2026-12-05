# @amojs.dev/compiler

The build-time compiler for [AmoJS](https://github.com/amojs-dev/amojs):
parse → IR → codegen. Runs on node only and never ships to a browser.

It is an **optimizer, not a requirement** — AmoJS source runs unmodified in a
browser. What compiling buys you: each `` html`` `` template is hoisted and
cloned instead of parsed at runtime, every hole resolves to a positional node
walk decided at build time, and the template parser is dropped from the bundle
entirely.

Most people should use [`@amojs.dev/cli`](https://www.npmjs.com/package/@amojs.dev/cli)
rather than this package directly.

> **Pre-1.0.** The API below may change.

## Install

```bash
npm install --save-dev @amojs.dev/compiler
```

## API

```js
import { compile, compileModule, buildDir, ejectDir, ssgDir, vendorCore } from '@amojs.dev/compiler';

// one module, source in → source out
const compiled = compileModule(source);

// the same, plus a v3 source map: untouched code maps to its own line, a
// compiled template to the html tag it replaced — never a wrong position
const { code, map } = compile(source, { filename: 'app.js' });

// the same templates as string concatenation — the SSR/SSG backend.
// Same IR, second codegen: static HTML, escaped holes, no markers
// (islands, never hydration — there is nothing to re-attach)
const server = compileModule(source, { target: 'server' });

// a project that reaches the tags through a module of its own names it:
// templates under `import { html } from './html.js'` then compile like
// core's, and the tag leaves that import the way it leaves core's
const out = compile(source, { tags: { from: './html.js' } });
out.templates; // how many were compiled — 0: the module came back untouched

// a whole project: compile amo modules, copy everything else verbatim
// (src/public/** goes to the ROOT of dist, uncompiled)
await buildDir('src', 'dist');

// render every page module under src/pages/ to static .html on node;
// a [slug] page renders once per entry its `paths()` export returns
await ssgDir('src', 'dist');

// make a built islands dir self-contained: copy core's browser bundle to
// dist/_amo/ and rewrite island core imports to reach it relatively
await vendorCore('dist', 'dist/islands', 'src');

// build, then hand the runtime over and rewrite every "@amojs.dev/core" specifier
// to a relative path, so the output has no bare imports left at all
const result = await ejectDir('src', 'dist', { runtimeDir: 'amo-runtime' });
result.runtimeFrom; // where the runtime was resolved from
```

`tags.from` is compared with the import specifier **as written** — the compiler
resolves no paths. A bare or aliased specifier (`'#ui'`) reads the same in every
file, so `buildDir` and the Vite plugin can hand it through; a relative one does
not, so a caller that compiles file by file passes each file's own spelling.
When the module exports its tags under other names, say which:
`{ from: '#ui', html: 'markup', svg: 'vector' }`. Nothing changes for
`@amojs.dev/core` itself, and without the option nothing changes at all.
`compile`, `compileModule`, `buildDir`, `diagnose` and the Vite plugin take the
option; `ssgDir`, `ejectDir` and the `amo` CLI do not yet.

`compile()` reports `templates`, the number it compiled. A build that expected
a module to hold templates — it imports the tag — reads `0` there instead of
comparing the output with the input.

`ejectDir` resolves the runtime by real module resolution and prefers **the
ejected project's own** installed `@amojs.dev/core`, so the output keeps the exact
version the code was written against.

### Diagnostics

```js
import { diagnose } from '@amojs.dev/compiler/diagnose';

for (const d of diagnose(source)) {   // one diagnostic per broken template
  d.message; // "unclosed <div>", "a hole must be the entire attribute value", …
  d.start;   // absolute document offsets
  d.end;
  d.exact;   // false when an escape sequence makes the range approximate
}
```

`diagnose` finds templates with acorn, which reads JavaScript only. A consumer
that locates templates by other means — an editor scanning a TypeScript file —
hands each one to `diagnoseTemplate(source, { strings, quasis })` and gets the
same verdict from the same parser. A project whose build names a second tag
module passes the same `tags` as the second argument, `diagnose(source, tags)`,
so the editor judges the files the build compiles.

This is a narrow entry point with no filesystem access, so an editor extension
can bundle it without pulling `build`/`eject` in. It is what
[`language-tools`](https://github.com/amojs-dev/language-tools) uses — the
editor and `amo build` share one parser and therefore cannot disagree.

## What it will not do

The compiler is deliberately **dumb**: it rewrites `` html`` `` templates and
`@amojs.dev/core` specifiers (and, with `tags`, the tag's import from the module
it names), and touches nothing else. It does not reason about module
boundaries, lazy-loading, closure serialization, or dead code. That is a
feature — a purely local, mechanical source-to-source rewrite can be trusted
next to any other tool in your pipeline.

It parses JavaScript. TypeScript input to `buildDir`/`ssgDir` is type-stripped
first (node's own `stripTypeScriptTypes`, erasable syntax only) and emitted as
`.js` — the stripping happens before the compiler, never inside it.

## License

MIT © Hamidreza Behzadi
