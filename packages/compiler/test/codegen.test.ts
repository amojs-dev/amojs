import { test, expect } from 'vitest';
import { compile, compileModule } from '../src/codegen.js';

const COUNTER = [
  "import { signal, computed, html } from '@amojs.dev/core';",
  'export function Counter() {',
  '  const count = signal(0);',
  '  const double = computed(() => count.value * 2);',
  '  return html`<button class="btn" onclick=${() => count.value++}>c:${count}|${double}</button>`;',
  '}',
].join('\n');

test('a module without amo templates passes through untouched', () => {
  const src = "export const n = 1;\nconst t = css`a { color: red }`;";
  expect(compileModule(src)).toBe(src);
});

test('compiles the counter: hoisted template, walks, bindings — no html`` left', () => {
  const out = compileModule(COUNTER);
  expect(out).not.toContain('html`');
  expect(out).toContain('from "@amojs.dev/core/compiled"');
  expect(out).toContain('c:<!---->|<!----></button>'); // static html + hole markers
  expect(out).toContain('[[0,1],[0,3]]'); // placeholder paths
  expect(out).toContain('_$event(_r, "click", () => count.value++)');
  expect(out).toContain('_$child(');
  // helper import + hoisted template land AFTER the original imports
  expect(out.indexOf('@amojs.dev/core/compiled')).toBeGreaterThan(
    out.indexOf("'@amojs.dev/core/runtime'"),
  );
  expect(out.indexOf("'@amojs.dev/core/runtime'")).toBeGreaterThan(-1);
});

test('unwrap decision is static: single-root template roots the walks at the element', () => {
  const out = compileModule(COUNTER);
  expect(out).toContain('const _r = _t0().firstChild;');
  expect(out).toContain('return _r;');
  expect(out).not.toContain('return _f;');
});

test('nested templates compile innermost-first, offsets stay correct', () => {
  const src = [
    "import { html } from '@amojs.dev/core';",
    'export function Wrap() {',
    '  return html`<div>[${html`<em>in</em>`}]</div>`;',
    '}',
  ].join('\n');
  const out = compileModule(src);
  expect(out).not.toContain('html`');
  expect(out).toContain('_t0');
  expect(out).toContain('_t1');
  expect(out).toContain('<em>in</em>');
});

test('only used helpers are imported', () => {
  const src = [
    "import { html } from '@amojs.dev/core';",
    'export const el = html`<p>static</p>`;',
  ].join('\n');
  const out = compileModule(src);
  expect(out).toContain('tpl as _$t');
  expect(out).not.toContain('_$child');
  expect(out).not.toContain('_$attr');
});

/* ---------------- tags: a second module the tags are imported from ---------------- */

const LABEL = [
  "import { html } from './html.js';",
  'export const Label = (text) => html`<p class="label">${text}</p>`;',
].join('\n');

test('tags: without the option a module that imports its tag elsewhere is untouched', () => {
  expect(compileModule(LABEL)).toBe(LABEL);
  expect(compileModule(LABEL, { target: 'server' })).toBe(LABEL);
});

test('tags: the named module\'s templates compile for both targets, and the tag leaves its import', () => {
  const dom = compileModule(LABEL, { tags: { from: './html.js' } });
  expect(dom).not.toContain('html`');
  expect(dom).not.toContain('./html.js'); // nothing else was imported — the line is gone
  expect(dom).toContain('from "@amojs.dev/core/compiled"');
  expect(dom).toContain('_$child(');

  const server = compileModule(LABEL, { target: 'server', tags: { from: './html.js' } });
  expect(server).not.toContain('html`');
  expect(server).not.toContain('./html.js');
  expect(server).toContain('_$h("<p class=\\"label\\">" + _$c(text) + "</p>")');
});

test('tags: what else the import brings stays, from the module as it was written', () => {
  const src = [
    'import { html as h, plural } from "./ui.js";',
    'export const Count = (n) => h`<b>${plural(n)}</b>`;',
  ].join('\n');
  const out = compileModule(src, { tags: { from: './ui.js' } });
  expect(out).toContain('import { plural } from "./ui.js";'); // same module, same quotes — never core/runtime
  expect(out).not.toContain('h`');
});

test('tags: a tag still used as a value keeps its import', () => {
  const src = [
    "import { html } from './html.js';",
    'export const el = html`<p>static</p>`;',
    'export const tag = html;',
  ].join('\n');
  const out = compileModule(src, { tags: { from: './html.js' } });
  expect(out).toContain("import { html } from './html.js';");
  expect(out).toContain('export const tag = html;');
});

test('tags: core\'s own import is handled as ever beside a named one', () => {
  const src = [
    "import { signal, html } from '@amojs.dev/core';",
    "import { html as mine } from './html.js';",
    'export const a = html`<p>${signal(1)}</p>`;',
    'export const b = mine`<i>t</i>`;',
  ].join('\n');
  const out = compileModule(src, { tags: { from: './html.js' } });
  expect(out).toContain("import { signal } from '@amojs.dev/core/runtime';");
  expect(out).not.toContain('./html.js');
  expect(out).not.toMatch(/\b(html|mine)`/);
});

test('compile() says how many templates it took — 0 is the module that came back untouched', () => {
  expect(compile(LABEL)).toEqual({ code: LABEL, map: null, templates: 0 });
  expect(compile(LABEL, { tags: { from: './html.js' } }).templates).toBe(1);
  // the import was spelled another way than the caller named: nothing taken, and it shows
  expect(compile(LABEL, { tags: { from: '../html.js' } }).templates).toBe(0);
  // nested templates count one each
  const nested = [
    "import { html } from '@amojs.dev/core';",
    'export const a = html`<ul>${[html`<li>a</li>`, html`<li>b</li>`]}</ul>`;',
  ].join('\n');
  expect(compile(nested).templates).toBe(3);
  expect(compile('export const n = 1;').templates).toBe(0);
});
