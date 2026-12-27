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
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RecentRowDto } from '../types';
import { Row, splitLine } from './RecentPage';
import { split } from '../agents/fixtures/splitLink';

const row: RecentRowDto = {
  id: 'pr:owner/repository#30835@2026-08-28',
  type: 'PULL_REQUEST',
  itemKey: 'pr:owner/repository#30835',
  number: 30835,
  title: 'Fix memory blob cache caching partial content with stale length',
  repo: 'owner/repository',
  workspaceId: null,
  mine: true,
  touchedAt: new Date(2026, 7, 28, 14, 14).toISOString(),
  actedAt: new Date(2026, 7, 28, 14, 14).toISOString(),
  reason: 'PUSHED',
  reasonLabel: 'Pushed 2',
  htmlUrl: 'https://github.com/owner/repository/pull/30835',
  subtitle: 'ezra-b',
  snippet: 'Nested field ordering is resolved per split here.',
  textId: 'pr:owner/repository#30835:comment:1',
  pullRequest: { state: 'open', draft: false, queued: false },
};

function render(props: Partial<Parameters<typeof Row>[0]> = {}) {
  return renderToStaticMarkup(
    <Row row={row} change={undefined} open={false} onToggle={() => {}} onOpen={() => {}} {...props} />,
  );
}

describe('a stream row', () => {
  it('keeps the key outside the truncating span so it survives the ellipsis', () => {
    const markup = render();
    expect(markup).toContain('<span class="rc-row__text">Fix memory blob cache');
    // A long repository gives way before the number does.
    expect(markup).toContain('<span class="rc-row__key"><span>repository</span><span>\u00a0#30835</span></span>');
    // The key must not sit inside the element that ellipsises.
    expect(markup).not.toMatch(/rc-row__text">[^<]*#30835/);
  });

  it('leads with what you did and draws the PR icon by status regardless of ownership', () => {
    const markup = render();
    expect(markup).toContain('<span class="rc-row__verb">Pushed to</span>');
    expect(markup).toContain('title="Pushed 2: Fix memory blob cache');
    expect(markup).toContain('agt-pr-icon is-open rc-glyph');
    expect(render({ row: { ...row, mine: false } })).toContain('agt-pr-icon is-open rc-glyph');
  });

  it.each([
    [{ state: 'open', draft: false, queued: true }, 'queued', 'In merge queue', 'git-pull-request'],
    [{ state: 'open', draft: true, queued: false }, 'draft', 'Draft pull request', 'git-pull-request-draft'],
    [{ state: 'closed', draft: false, queued: true }, 'closed', 'Closed pull request', 'git-pull-request-closed'],
    [{ state: 'merged', draft: false, queued: true }, 'merged', 'Merged pull request', 'git-merge'],
  ] as const)('renders the current PR status %j with its own icon and label', (pullRequest, state, label, icon) => {
    const markup = render({ row: { ...row, pullRequest } });
    expect(markup).toContain(`agt-pr-icon is-${state} rc-glyph`);
    expect(markup).toContain(`aria-label="${label}"`);
    expect(markup).toContain(`lucide-${icon}`);
  });

  it('keeps the icon neutral when cached PR status is unavailable', () => {
    const markup = render({ row: { ...row, pullRequest: null, reason: 'MERGED', reasonLabel: 'Merged' } });
    expect(markup).toContain('agt-pr-icon rc-glyph');
    expect(markup).toContain('aria-label="Pull request status unknown"');
  });

  it('names the author of other people’s work only', () => {
    expect(render({ row: { ...row, mine: false } })).toContain('<span class="rc-row__more">by ezra-b</span>');
    expect(render()).not.toContain('ezra-b');
    // A commit's subtitle is its sha, which is no person.
    const commit = render({ row: { ...row, type: 'COMMIT', number: null, mine: false, subtitle: 'a1b2c3d' } });
    expect(commit).toContain('<span class="rc-row__key"><span>repository</span></span>');
    expect(commit).not.toContain('a1b2c3d');
  });

  it('says where a task or a ticket is, without a number it does not have', () => {
    const ticket = render({ row: { ...row, type: 'JIRA', number: null, repo: null, mine: false, subtitle: 'ENG-7 · example.atlassian.net' } });
    expect(ticket).toContain('<span class="rc-row__key"><span>ENG-7</span></span>');
    expect(ticket).not.toMatch(/#\d|<img/);
    const task = (repo: string | null) => render({ row: { ...row, type: 'TASK', number: null, repo, subtitle: 'Codex' } });
    expect(task('owner/repository')).toContain('<span class="rc-row__key"><span>repository</span></span>');
    expect(task(null)).toContain('<span class="rc-row__key"><span>Codex</span></span>');
  });

  it('says what is new behind its dot, and nothing while nothing moved', () => {
    const change = { itemKey: row.itemKey, moved: true, wantsYou: false, summary: '2 new replies and CI went red since you read it' };
    expect(render({ change })).toMatch(/<span class="rc-row__changed" role="img"[^>]*aria-label="Changed since last read"><\/span><span class="rc-row__news">2 new replies and CI went red<\/span>/);
    expect(render({ change: { ...change, summary: null } })).not.toContain('rc-row__news');
    expect(render({ change: { ...change, moved: false } })).not.toMatch(/rc-row__changed|rc-row__news/);
  });

  it('expands in place to the text the user wrote, with a copy that never navigates', () => {
    const markup = render({ open: true });
    expect(markup).toContain('What you wrote');
    expect(markup).toContain('Nested field ordering is resolved per split here.');
    expect(markup).toContain('Copy this text');
    expect(markup).toContain('Open the thread');
  });

  it('offers a title copy instead of an empty link when the row has no URL', () => {
    const markup = render({ row: { ...row, htmlUrl: null } });
    expect(markup).toContain('Copy title');
    expect(markup).not.toContain('Copy link');
    expect(markup).not.toContain('Open in browser');
  });

  it('offers nothing to expand into when the user wrote nothing here', () => {
    // The row still opens the item on click; there is just no panel to show.
    const markup = render({ open: true, row: { ...row, snippet: null, textId: null } });
    expect(markup).not.toContain('rc-wrote');
    expect(markup).not.toContain('aria-expanded');
  });
});

describe('a split on a stream row', () => {
  it('names the link after the repository and offers Pin on a task', () => {
    const task: RecentRowDto = { ...row, id: 'task:fix@1', type: 'TASK', itemKey: 'task:fix', number: null, title: 'Fix time-zone parsing', workspaceId: 'ws',
      reason: 'READ', reasonLabel: 'Read', pullRequest: null };
    expect(splitLine([split], task)).toBe('split from Add date filters to export');
    expect(splitLine([split], { ...task, itemKey: 'task:parent' })).toBe('waits on Fix time-zone parsing (#915)');
    expect(splitLine([split], { ...row, number: 915 })).toBe('unblocks #812');
    expect(splitLine([], task)).toBeNull();
    const markup = renderToStaticMarkup(<Row row={task} change={undefined} link={splitLine([split], task)} open={false} onToggle={() => {}} onOpen={() => {}} />);
    expect(markup).toContain('split from Add date filters to export');
    expect(markup).toContain('aria-label="Pin Fix time-zone parsing"');
  });
});
