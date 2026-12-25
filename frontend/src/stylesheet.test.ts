/*
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { globSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { compile } from '@tailwindcss/node';
import { expect, it } from 'vitest';

// Vite builds the app's styles with Tailwind's strict parser; a broken rule in any imported file blanks the whole window.
it('builds the app stylesheet with every file it imports', async () => {
  const path = resolve('src/index.css');
  await expect(compile(readFileSync(path, 'utf8'), { base: dirname(path), onDependency: () => {} })).resolves.toBeDefined();
}, 30_000);

/** The parts of a selector outside its brackets. */
function split(text: string, separator: RegExp): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of text) {
    if ('(['.includes(char)) depth++;
    if (')]'.includes(char)) depth--;
    if (depth === 0 && separator.test(char)) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts.map(part => part.trim()).filter(part => part !== '');
}

/** Whether every element a selector can end on is named by a class, an id or data of the app's own; a title or a role is on half the page. */
function endsNamed(selector: string): boolean {
  const last = split(selector, /[\s>+~]/).at(-1) ?? '';
  const either = /^:(?:is|where)\((.*)\)$/s.exec(last);
  return either === null ? /[.#]|\[data-/.test(last.replace(/:[\w-]+\(.*\)/s, '')) : split(either[1], /,/).every(endsNamed);
}

/** Rules that look inside an element with :has() to style something else, and end on `*`, a bare tag or a title. */
function wideRules(css: string): string[] {
  const wide: string[] = [];
  const parents: string[] = [];
  let text = '';
  for (const [token] of css.replace(/\/\*.*?\*\//gs, '').matchAll(/"[^"]*"|'[^']*'|[{};]|[^{};"']+/g)) {
    if (token === '{') {
      const rule = text.trim();
      for (const selector of rule.startsWith('@') ? [] : split(rule, /,/)) {
        const last = split(selector, /[\s>+~]/).at(-1) ?? '';
        const looksInside = parents.some(parent => parent.includes(':has(')) || selector.slice(0, -last.length).includes(':has(');
        if (looksInside && !last.startsWith('&') && !endsNamed(selector)) wide.push([...parents, selector].join(' { '));
      }
      parents.push(rule);
    }
    if (token === '}') parents.pop();
    text = '{};'.includes(token) ? '' : text + token;
  }
  return wide;
}

// Chromium keeps one list of what to restyle for all :has() rules. A single one that ends on `*`, a bare tag or a title, on a page that is
// not even open, makes every typed key restyle the whole window, so these rules end in a class.
it('ends every rule behind a :has() in a class', () => {
  expect(wideRules('.a:has(> .b) > * {} .a:has(.b) :is(.c, .d svg) {} .a:has(.b) > [title] {} .a:has(.b) { & button {} & .c {} } @media print { .a:not(:hover, :has(.b)) i {} }'))
    .toEqual(['.a:has(> .b) > *', '.a:has(.b) :is(.c, .d svg)', '.a:has(.b) > [title]', '.a:has(.b) { & button', '@media print { .a:not(:hover, :has(.b)) i']);
  expect(wideRules('.a:has(.b) {} .a:has(.b) .c:not(.d) {} .a > :has(.b) {} .a svg, .a:has(.b) [data-c] {} .a:has(.b) { &:hover {} }')).toEqual([]);

  const files = globSync('{src,packages/ui/src,plugins/*/src}/**/*.css');
  expect(files.length).toBeGreaterThan(50);
  expect(files.flatMap(file => wideRules(readFileSync(file, 'utf8')).map(rule => `${file}: ${rule}`))).toEqual([]);
});

/** The app's own sheets. The editor's window and a report in its frame are other documents, with a look of their own. */
const sheets = globSync('{src,packages/ui/src,plugins/*/src}/**/*.css', { exclude: ['src/ide/**', 'src/artifacts/**'] }).map(file => [file, readFileSync(file, 'utf8')]);

/** Every rule that holds declarations, by its selector. */
const rules = (css: string) => [...css.replace(/\/\*.*?\*\//gs, '').matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));

/**
 * What is pointed at or chosen but filled with a color of its own, which a ground of that color hides, or a tint that is paler than what the pointer
 * is over. A menu's rows lie on the menu, whose ground is known, and the work list marks the open task's chip in green.
 */
const solidFills = (css: string) => rules(css).filter(({ selector, body }) => !selector.includes('menu') && selector !== '.slate-wchip[aria-current]'
  && /background(?:-color)?:\s*var\(--(?:fill|accent|muted|secondary|brand-subtle|info-subtle)\)/.test(body)
  && split(selector, /,/).some(each => /:hover|\[aria-(?:selected|pressed|current|checked)|\.is-(?:on|active|selected|current|picked)\b/.test(each.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '')))).map(({ selector }) => selector);

it('fills what is pointed at or chosen with a layer that shows on every ground', () => {
  expect(solidFills('.a:hover { background: var(--accent); } .b, .a.is-on { color: red; background: var(--fill) } .a[aria-pressed="true"] { background: var(--brand-subtle); }')).toEqual(['.a:hover', '.b, .a.is-on', '.a[aria-pressed="true"]']);
  expect(solidFills('.a:hover { background: var(--hover); } .a:not(:hover, .is-on) { background: var(--fill); } .a-menu__item:hover { background: var(--accent); }')).toEqual([]);

  expect(sheets.flatMap(([file, css]) => solidFills(css).map(rule => `${file}: ${rule}`))).toEqual([]);
});

/** A control's own ring for the keyboard's place. A field lights its edge up instead. */
const ownRings = (css: string) => rules(css).filter(({ selector, body }) => split(selector, /,/).every(each => /.:focus(?:-visible)?$/.test(each))
  && /(?:^|[;\s])(?:outline|box-shadow):(?!\s*(?:none|0)\s*(?:;|$))/.test(body) && !body.includes('--field-focus-halo')).map(({ selector }) => selector);

/** What is chosen and has an outline of its own, which would take the ring's place. */
const overRing = (css: string) => rules(css).filter(({ selector, body }) => /(?:^|[;\s])outline:(?!\s*(?:none|0)\s*(?:;|$))/.test(body)
  && split(selector, /,/).some(each => /\[aria-(?:selected|pressed|current|checked)|\.is-(?:on|open|active|selected|current|picked)\b/.test(each) && !each.includes(':focus-visible'))).map(({ selector }) => selector);

it('rings the keyboard’s place in one way', () => {
  expect(ownRings('.a:focus-visible { outline: 2px solid red; } .a, .b:focus { color: red; } .a:focus { color: red; box-shadow: 0 0 0 3px red }')).toEqual(['.a:focus-visible', '.a:focus']);
  expect(readFileSync('src/css/base.css', 'utf8')).toContain('\n:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }');
  expect(ownRings(':focus-visible { outline: 2px solid red; } .a:focus-visible { outline-offset: -2px; } .a:focus { outline: none; } input:focus { outline: var(--field-focus-halo) solid red; }')).toEqual([]);

  // The fields of a step's form have no edge of their own to light up.
  expect(readFileSync('src/css/pull-steps.css', 'utf8')).not.toContain(':focus');

  expect(overRing(".a[aria-pressed='true'] { outline: 1px solid red; } .a.is-open:not(:focus-visible) { outline: 1px solid red; } .a.is-opened { outline: 1px solid red; } .a.is-on { outline: none; }")).toEqual([".a[aria-pressed='true']"]);

  expect(sheets.flatMap(([file, css]) => [...ownRings(css), ...overRing(css)].map(rule => `${file}: ${rule}`))).toEqual([]);
});

/** What styles any element by any other before it, as `> * + *` does. */
const afterAny = (css: string): string[] => css.replace(/\/\*.*?\*\//gs, '').match(/[^{};]*(?<![\w-])\*\s*[+~]\s*(?:\*|:(?!is\(|where\())[^{};]*(?=\{)/g)?.map(rule => rule.trim()) ?? [];

// One such rule, on a page that is not even open, makes each row added to a list restyle every row after it: a message in a long chat took a
// second. `> :where(:not(:first-child))` says the same without that.
it('never styles any element by just any before it', () => {
  expect(afterAny('.a > * + * {} .a > * + *::before {} .a * ~ :hover {}')).toEqual(['.a > * + *', '.a > * + *::before', '.a * ~ :hover']);
  expect(afterAny('.a > * + .b { margin: calc(1px + var(--c)) } .a + * {} .a > * + :is(.b, .c) {} .a > :where(:not(:first-child)) {}')).toEqual([]);

  expect(globSync('{src,packages/ui/src,plugins/*/src}/**/*.css').flatMap(file => afterAny(readFileSync(file, 'utf8')).map(rule => `${file}: ${rule}`))).toEqual([]);
});
