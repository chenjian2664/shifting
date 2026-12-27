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
import type { ButtonHTMLAttributes, MouseEvent, ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import PullRowItem from './PullRowItem';
import type { PullRow } from './model';

const row: PullRow = {
  id: 1,
  repo: 'owner/repo',
  num: 42,
  title: 'Fix the build',
  author: 'someone-else',
  kind: 'open',
  draft: false,
  labels: [],
  labelColors: null,
  additions: 1,
  deletions: 0,
  comments: 2,
  standing: null,
  review: null,
  running: null,
  monitored: false,
  at: '2026-09-06T00:00:00Z',
};

const draw = (changes: Partial<PullRow> = {}, props: Partial<Parameters<typeof PullRowItem>[0]> = {}) =>
  renderToStaticMarkup(<PullRowItem row={{ ...row, ...changes }} selected={false} onPick={() => {}} onMonitor={() => {}} {...props} />);

describe('a pull request in a list', () => {
  it('names the repository, the number and the author once, and only where the list doesn’t say them already', () => {
    const everywhere = draw();
    expect(everywhere).toContain('title="owner/repo #42"');
    expect(everywhere).toMatch(/>repo<\/span><span>#42<\/span>/);
    expect(everywhere).toMatch(/<span class="pull-row__author" title="someone-else">.*?>someone-else<\/span><\/span>/);
    expect(draw({}, { repo: false })).not.toMatch(/>repo<|title="owner\/repo/);
    expect(draw({}, { by: false })).not.toContain('>someone-else<');
  });

  it('shows the first label and how many more there are, and names them all on hover', () => {
    const html = draw({ labels: ['bug', 'connector', 'docs'] });
    expect(html).toMatch(/title="bug, connector, docs">.*?bug<\/span><\/span><span>\+2<\/span>/);
    expect(html).not.toMatch(/>connector<|>docs</);
  });

  it('leaves out a zero', () => {
    expect(draw({ additions: 0, deletions: 1, comments: 0 })).toContain('<span class="pull-row__comments"></span><span class="pull-row__size"><span>−1</span></span>');
    expect(draw({ additions: 1200, deletions: 0 })).toContain('<span class="pull-row__size"><span>+1200</span></span>');
  });

  it('says one thing at its end: where it stands, else what the viewer answered, else that checks still run', () => {
    const running = { passed: 3, total: 8 };
    const news = (changes: Partial<PullRow>) => /<span class="pull-row__news.*?(?=<span class="pull-row__comments)/.exec(draw(changes))?.[0];
    expect(news({ standing: { text: 'Checks failing', tone: 'red' }, review: 'You approved', running })).toMatch(/is-red">.*Checks failing<\/span>$/);
    expect(news({ standing: { text: 'Ready to merge', tone: 'green' } })).toMatch(/is-green">.*Ready to merge<\/span>$/);
    expect(news({ review: 'You commented', running })).toBe('<span class="pull-row__news">You commented</span>');
    // The ring fills by how many passed, and says so on hover; until that is known it is empty.
    expect(news({ running })).toMatch(/title="3 of 8 checks passed">.*stroke-dasharray="38 100"/);
    expect(news({ running: { passed: 0, total: 0 } })).toMatch(/title="Checks running">(?!.*stroke-dasharray)/);
    // Passed is the usual, so nothing says it.
    expect(news({})).toBe('<span class="pull-row__news"></span>');
  });

  it('draws where it stands with the icon of its state', () => {
    expect(draw({ draft: true })).toContain('lucide-git-pull-request-draft');
    expect(draw({ kind: 'merged' })).toContain('lucide-git-merge');
    expect(draw({ kind: 'closed' })).toContain('lucide-git-pull-request-closed');
    expect(draw()).toMatch(/lucide-git-pull-request(?!-)/);
  });
});

describe('pull request monitoring control', () => {
  it('toggles monitoring separately from opening or selecting the card', () => {
    const onPick = vi.fn();
    const onMonitor = vi.fn();
    const card = PullRowItem({ row, selected: false, onPick, onMonitor });
    const monitor = card.props.children[1] as ReactElement<ButtonHTMLAttributes<HTMLButtonElement>>;

    monitor.props.onClick?.({} as MouseEvent<HTMLButtonElement>);

    expect(onMonitor).toHaveBeenCalledOnce();
    expect(onPick).not.toHaveBeenCalled();
    const markup = renderToStaticMarkup(card);
    expect(markup).toMatch(/<\/button><button[^>]*class="pull-card__monitor"/);
    expect(markup).toContain('aria-label="Monitor PR: owner/repo #42" aria-pressed="false"');
    expect(markup).toContain('lucide-bell');
    expect(markup).not.toContain('lucide-loader-circle');
  });

  it.each([false, true])('shows saving feedback and preserves the persisted monitor state (%s)', monitored => {
    const markup = draw({ monitored }, { selected: true, monitoring: true });
    expect(markup).toContain(`class="pull-card__monitor${monitored ? ' is-active' : ''}"`);
    // It keeps its words and its strength, and only a wait that lasts gets a spinner.
    expect(markup).toContain(`title="${monitored ? 'Stop monitoring PR' : 'Monitor PR'}"`);
    expect(markup).toMatch(new RegExp(`aria-pressed="${monitored}" aria-busy="true" aria-disabled="true"><svg[^>]*lucide-bell`));
  });

  it('says in the row that it is monitored, since its bell shows only under the hand', () => {
    expect(draw({ monitored: true })).toMatch(/<svg[^>]*role="img" aria-label="Monitored"/);
    expect(draw()).not.toContain('aria-label="Monitored"');
  });

  it('leaves a merged PR its age, which has nothing left to monitor', () => {
    expect(draw({ kind: 'merged' })).not.toContain('pull-card__monitor');
    expect(draw({ kind: 'closed' })).toContain('title="Monitor PR"');
  });
});
