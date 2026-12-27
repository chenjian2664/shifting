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
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { KeyboardEvent, ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Card, Clickable, IconButton, ItemRow, LinkKey, Pill } from './Card';

const css = readFileSync(resolve(process.cwd(), 'packages/ui/src/cards.css'), 'utf8');

function press(element: ReactElement<{ onKeyDown: (event: KeyboardEvent) => void }>, key: string, fromInside = false) {
  const target = {};
  const preventDefault = vi.fn();
  element.props.onKeyDown({ key, target: fromInside ? {} : target, currentTarget: target, preventDefault } as unknown as KeyboardEvent);
  return preventDefault;
}

describe('card base', () => {
  it('opens a card or row on Enter or Space, but not on keys meant for a control inside it', () => {
    const onOpen = vi.fn();
    const row = Clickable({ onOpen, children: 'Row' }) as ReactElement<{ onKeyDown: (event: KeyboardEvent) => void }>;

    expect(press(row, 'Enter')).toHaveBeenCalled();
    expect(press(row, ' ')).toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledTimes(2);
    press(row, 'a');
    press(row, 'Enter', true);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('draws one box, row, pill and button for every card', () => {
    expect(renderToStaticMarkup(<Card compact selected className="goal-card" label="Open #1" onOpen={() => {}}>x</Card>))
      .toBe('<div class="card is-compact is-selected goal-card" role="button" tabindex="0" aria-label="Open #1">x</div>');
    expect(renderToStaticMarkup(<Pill outline>Review requested</Pill>)).toBe('<span class="pill is-outline">Review requested</span>');
    expect(renderToStaticMarkup(<Pill tone="red" className="is-square">Blocked</Pill>)).toBe('<span class="pill is-red is-square">Blocked</span>');
    expect(renderToStaticMarkup(<Pill tone="blue" spinning>Running</Pill>)).toContain('<span class="pill is-blue is-spinning"><span class="slate-spinner"');
    expect(renderToStaticMarkup(<IconButton label="Delete task" tone="danger" onClick={() => {}}>x</IconButton>))
      .toBe('<button type="button" class="card-iconbtn is-danger" title="Delete task" aria-label="Delete task">x</button>');
    expect(renderToStaticMarkup(<ItemRow label="Open #1" onOpen={() => {}} icon="i" title="Fix it" marks={<span className="card-key">#1</span>} meta="alice authored" age="2d">
      Latest</ItemRow>)).toBe('<div class="card-row item-row" role="button" tabindex="0" aria-label="Open #1"><span class="item-row__icon">i</span>'
      + '<div class="item-row__body"><div class="item-row__title"><span title="Fix it">Fix it</span><span class="card-key">#1</span></div>'
      + '<div class="item-row__meta">alice authored</div>Latest</div>2d</div>');
  });

  it('gives an outline an amber edge only where the item waits on the user', () => {
    expect(renderToStaticMarkup(<Pill outline waiting>Review requested</Pill>)).toBe('<span class="pill is-outline is-waiting">Review requested</span>');
    expect(css).toMatch(/\.pill\.is-outline \{[^}]*border: 1px solid var\(--border\)/);
  });

  it('draws a linked pull request with the icon of where it stands', () => {
    const icon = (status: string | null, source: 'pr' | 'issue' = 'pr') => /<span class="card-src ([^"]*)"><svg[^>]*class="lucide (lucide-[a-z-]+)/.exec(renderToStaticMarkup(<LinkKey source={source} name="#42" status={status} />))?.slice(1);
    expect(icon('Merged')).toEqual(['is-pr is-merged', 'lucide-git-merge']);
    expect(icon('Closed')).toEqual(['is-pr is-closed', 'lucide-git-pull-request-closed']);
    expect(icon('Draft')).toEqual(['is-pr is-draft', 'lucide-git-pull-request-draft']);
    for (const status of ['Open', null]) expect(icon(status)).toEqual(['is-pr', 'lucide-git-pull-request']);
    // An issue’s status is not a pull request’s.
    expect(icon('Closed', 'issue')).toEqual(['is-issue', 'lucide-circle-dot']);
  });

  it('lets a button wait, or take no press, without letting go of the keyboard', () => {
    expect(renderToStaticMarkup(<IconButton label="Remove" pending onClick={() => {}}>x</IconButton>))
      .toBe('<button type="button" class="card-iconbtn" title="Remove" aria-label="Remove" aria-disabled="true" aria-busy="true">x</button>');
    expect(renderToStaticMarkup(<IconButton label="Move up" title="Choose All to move work" off onClick={() => {}}>x</IconButton>))
      .toBe('<button type="button" class="card-iconbtn is-off" title="Choose All to move work" aria-label="Move up" aria-disabled="true">x</button>');
  });

  it('turns a card’s ring inside, where a list would cut it off', () => {
    expect(css).toContain(':is(.card, .card-row):focus-visible { outline-offset: -2px; }');
  });
});
