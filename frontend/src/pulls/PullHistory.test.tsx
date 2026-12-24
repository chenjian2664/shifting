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
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ISSUE, OLDER_TICKET, PAGE, PULL, TICKET, workRef } from '../fixtures/workRefs';
import { entry, STORY, STORY_PULL } from './fixtures/pullStory';
import { remotePullRequest } from './model';
import PullHistory, { HistoryRows } from './PullHistory';
import { pullStory } from './pullStory';

const events = (rows = STORY, props: Partial<ComponentProps<typeof HistoryRows>> = {}) => {
  const html = renderToStaticMarkup(<HistoryRows rows={pullStory(rows)?.rows ?? []} page={{ repo: 'owner/repo', workspaceId: 'ws' }} detail={STORY_PULL} by="ben" {...props} />);
  // The time of an event depends on when the test runs.
  return html.split('<li ').slice(1).map(event => event.replace(/^[^>]*>/, '').replace(/<time.*?<\/time>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replaceAll(' ,', ',').trim());
};

describe('PullHistory', () => {
  it('shows nothing until its history is read', () => {
    expect(renderToStaticMarkup(<PullHistory workspaceId="ws" pr={remotePullRequest(STORY_PULL)} detail={STORY_PULL} />)).toBe('');
  });

  it('writes each event as one sentence with what belongs to it', () => {
    expect(events()).toEqual([
      'You started Read the upload limit from the settings from Upload limits Fix the upload limit this page describes',
      'Codex read DEMO-7, DEMO-3 and #31 DEMO-9 not read: Jira sign-in ended',
      '9 more events',
      'Codex answered The limit is read from the settings now, and an upload over it says why it failed.',
      'Reviewer found 1 problem Show its comments',
      'CI Autofix repaired 1 failed check in Fix the upload test',
      'ben merged it after 2 days +214 −106 5 turns 1 more review 1 repaired check',
      'You went on in Limit by plan',
    ]);
  });

  it('leaves out what is not known', () => {
    const [ended] = events([...STORY.filter(row => !row.id.startsWith('result:')), entry('result:PULL:8:40', '23T12:00', 'Closed', 'the same day', { facts: { turns: null, reviews: 0, repairs: 1 } })],
      { by: undefined, detail: { ...STORY_PULL, additions: 0, deletions: 0 } }).filter(event => event.startsWith('Closed'));
    expect(ended).toBe('Closed the same day 1 repaired check');
    expect(events([entry('agent:dev', '20T10:00', 'Worked on', 'codex')])).toEqual(['Started']);
    // A repair has no page of its own.
    const repair = entry('repair:run', '22T09:00', 'Repaired', '2 failed checks', { taskId: 'fix', links: [workRef('task', 'task:fix', 'CI Autofix owner/repo#40')] });
    expect(events([...STORY.filter(row => !row.id.startsWith('repair:')), repair])).toContain('CI Autofix repaired 2 failed checks');
  });

  it('names a few of many things, and says once why several could not be read', () => {
    const closed = (name: string, facts: string) => workRef('jira', name, '', { facts });
    const read = [entry('agent:dev', '20T10:00', 'Worked on', 'codex'), entry('read:dev', '20T10:05', 'Read', '', { links: [TICKET, OLDER_TICKET, ISSUE, PULL, PAGE] }),
      entry('unread:dev', '20T10:06', 'Could not read', '', { links: [closed('DEMO-9', 'Jira sign-in ended'), closed('DEMO-4', 'not found or no access'), closed('DEMO-5', 'Jira sign-in ended')] })];
    expect(events(read)[1]).toBe('Codex read DEMO-7, DEMO-3, #31 and 2 more DEMO-9 and DEMO-5 not read: Jira sign-in ended DEMO-4 not read: not found or no access');
    expect(events(read.filter(row => !row.id.startsWith('read:')))[1]).toBe('Codex tried to read DEMO-9, DEMO-4 and DEMO-5 DEMO-9 and DEMO-5 not read: Jira sign-in ended DEMO-4 not read: not found or no access');
  });

  it('keeps other people’s titles plain', () => {
    const [started] = events([entry('agent:dev', '20T10:00', 'Worked on', 'codex'), entry('started:TASK:dev', '20T10:00', 'Started from', '', { links: [workRef('page', 'x', '**Read** [me](https://demo.example)')] })]);
    expect(started).toBe('Started from **Read** [me](https://demo.example)');
  });
});
