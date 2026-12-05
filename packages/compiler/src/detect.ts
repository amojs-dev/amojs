/**
 * Detection — find the `html` tagged templates the compiler owns.
 *
 * LOCKED RULE #8: target files are identified by the import statement,
 * never by filename. Only tags whose identifier is bound by
 * `import { html [as X] } from '@amojs.dev/core'` are ours; any other `html`
 * (lit-html, a local helper, …) is left untouched.
 *
 * Known v0.2 limitation (documented, acceptable): local shadowing of the
 * imported name inside inner scopes is not tracked yet.
 */

import { parse } from 'acorn';

export interface DetectedTemplate {
  /** the local identifier used as the tag (usually "html") */
  tag: string;
  /** source offsets of the whole tagged template expression */
  start: number;
  end: number;
  /** the static string parts — what the runtime sees as strings[] */
  strings: string[];
  /** source offsets of each `${…}` expression, in order */
  expressions: { start: number; end: number }[];
  /**
   * Source offsets of each static part, aligned index-for-index with `strings`.
   * `start` is the first static character (just past the backtick or the `}`)
   * and `end` is one past the last, so a position INSIDE a part maps to the
   * document by plain addition — which is what turns a parse error into a
   * squiggle. Kept separate from `strings` because those are the COOKED values:
   * with an escape in the template, cooked and raw lengths differ, and a
   * consumer has to notice rather than silently mis-place the range.
   */
  quasis: { start: number; end: number }[];
  /** written with the `svg` tag — parsed in the SVG namespace */
  svg: boolean;
  /**
   * Written out as a member of an array literal that is a hole's value —
   * `${[html\`…\`]}`, or `${() => [html\`…\`]}`. Such a member must have one
   * root element, and here its shape is known before anything runs.
   */
  inList: boolean;
}

/**
 * Parse a JS module and return every `html\`…\`` owned by amojs.
 * Returns [] fast when the module doesn't import from '@amojs.dev/core'.
 */
export function detectTemplates(source: string): DetectedTemplate[] {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });

  const tags = new Map<string, boolean>(); // local name → is it the svg tag?
  for (const node of ast.body) {
    if (node.type !== 'ImportDeclaration') continue;
    if (node.source.value !== '@amojs.dev/core') continue;
    for (const spec of node.specifiers) {
      if (
        spec.type === 'ImportSpecifier' &&
        spec.imported.type === 'Identifier' &&
        (spec.imported.name === 'html' || spec.imported.name === 'svg')
      ) {
        tags.set(spec.local.name, spec.imported.name === 'svg');
      }
    }
  }
  if (tags.size === 0) return [];

  const found: DetectedTemplate[] = [];
  /** start offsets of the tagged templates written as members of an array hole */
  const members = new Set<number>();
  walk(ast, (node) => {
    if (node.type !== 'TaggedTemplateExpression') return;
    const tag = node.tag as { type: string; name?: string };
    if (tag.type !== 'Identifier' || !tags.has(tag.name ?? '')) return;
    const quasi = node.quasi as {
      quasis: { start: number; end: number; value: { cooked?: string; raw: string } }[];
      expressions: AnyNode[];
    };
    // the walk is outside-in, so a member is marked before it is visited
    for (const e of quasi.expressions) {
      const list = e.type === 'ArrowFunctionExpression' ? (e.body as AnyNode) : e;
      if (list.type !== 'ArrayExpression') continue;
      for (const el of list.elements as (AnyNode | null)[]) {
        if (el && el.type === 'TaggedTemplateExpression') members.add(el.start);
      }
    }
    found.push({
      tag: tag.name ?? '',
      start: node.start,
      end: node.end,
      strings: quasi.quasis.map((q) => q.value.cooked ?? q.value.raw),
      expressions: quasi.expressions.map((e) => ({ start: e.start, end: e.end })),
      quasis: quasi.quasis.map((q) => ({ start: q.start, end: q.end })),
      svg: tags.get(tag.name ?? '') === true,
      inList: members.has(node.start),
    });
  });
  return found;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export type AnyNode = { type: string; start: number; end: number } & Record<string, any>;

/**
 * Minimal depth-first AST walker. acorn nodes are plain objects whose
 * children are either nodes (have a string `type`) or arrays of nodes —
 * ~20 lines instead of a dependency. (Shared with codegen.)
 */
export function walk(node: AnyNode, visit: (n: AnyNode) => void): void {
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === 'type') continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object' && typeof item.type === 'string') {
          walk(item, visit);
        }
      }
    } else if (value && typeof value === 'object' && typeof value.type === 'string') {
      walk(value, visit);
    }
  }
}
