import { test, expect } from 'vitest';
import { compileModule } from '../src/codegen.js';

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

/* ---------------- the list rule, where a member is written out ---------------- */

const CORE = "import { html } from '@amojs.dev/core';\n";
const LIST_RULE =
  'amo compiler: array holes take non-fragment nodes only — a member of a list needs exactly one root element (template part 0)';

test('a list member written with more than one root is refused at compile time, for both targets', () => {
  const src = CORE + 'export const el = html`<dl>${[html`<dt>a</dt><dd>b</dd>`]}</dl>`;';
  expect(() => compileModule(src)).toThrow(LIST_RULE);
  expect(() => compileModule(src, { target: 'server' })).toThrow(LIST_RULE);
});

test('the refusal reads the member\'s shape: a hole or text at root level is a fragment too', () => {
  for (const member of ['${x}<li>a</li>', 'text', '<li>a</li> <li>b</li>', '']) {
    const src = CORE + 'export const el = (x) => html`<ul>${[html`' + member + '`]}</ul>`;';
    expect(() => compileModule(src), member).toThrow(LIST_RULE);
  }
  // an array a function hole hands back is the same list
  const fn = CORE + 'export const el = html`<ul>${() => [html`<li>a</li><li>b</li>`]}</ul>`;';
  expect(() => compileModule(fn, { target: 'server' })).toThrow(LIST_RULE);
});

test('one root element is a legal member — whitespace around it does not count', () => {
  const src = CORE + 'export const el = html`<ul>${[html`<li>a</li>`, html`\n  <li>${1}</li>\n`, null]}</ul>`;';
  expect(() => compileModule(src)).not.toThrow();
  expect(() => compileModule(src, { target: 'server' })).not.toThrow();
});

test('a fragment that is NOT a list member compiles as ever', () => {
  const src = CORE + 'export const el = html`<dl>${html`<dt>a</dt><dd>b</dd>`}</dl>`;';
  expect(() => compileModule(src)).not.toThrow();
  const server = compileModule(src, { target: 'server' });
  expect(server).toContain('_$f("<dt>a</dt><dd>b</dd>")'); // says it is a fragment…
  expect(server).toContain('_$h("<dl>" + '); // …and a single root says nothing new
});
