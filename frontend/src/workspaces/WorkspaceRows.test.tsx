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
import type { WorkspaceDto } from '../types';
import WorkspaceRows from './WorkspaceRows';
import { workspaceFixture } from './fixtures/workspace';

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const synced: Partial<WorkspaceDto> = { lastCodeSyncAt: ago(1), lastMetadataSyncAt: ago(1) };
type Props = Omit<Parameters<typeof WorkspaceRows>[0], 'workspaces' | 'onOpen'>;
const line = (workspace: Partial<WorkspaceDto> = {}, props: Props = {}) => renderToStaticMarkup(<WorkspaceRows workspaces={[workspaceFixture({ ...synced, ...workspace })]} onOpen={() => {}} {...props} />);
/** What stands beside the name. */
const notes = (html: string) => html.slice(0, html.indexOf('ws-line__asks')).split('<span class="ws-line__note').slice(1).map(note => note.slice(note.indexOf('>') + 1).replace(/<[^>]*(>|$)/g, ''));
const quiet = { openPrs: 0, needsYou: 0, tasks: 0, runningTask: null };

describe('a workspace’s line', () => {
  it('says a repository once, and beside its name only what the name leaves out', () => {
    expect(line()).toContain('<span class="ws-line__name" title="contributor/project · main"><span>contributor/</span>project</span>');
    expect(notes(line())).toEqual([]);
    expect(notes(line({ defaultBranch: 'master' }))).toEqual([]);
    expect(notes(line({ upstreamDefaultBranch: 'develop' }))).toEqual(['develop']);
    expect(notes(line({ name: 'Release work' }))).toEqual(['contributor/project']);
    expect(notes(line({ topology: 'FORK', monitoredOwner: 'upstream', upstreamDefaultBranch: 'next' }))).toEqual(['follows upstream/project · next']);
  });

  it('has a word about the sync only when something is not as it should be', () => {
    expect(notes(line({ lastCodeSyncAt: null, lastMetadataSyncAt: null }))).toEqual(['Waits for its sync']);
    expect(notes(line({ lastCodeSyncAt: null }))).toEqual(['Cloning…']);
    expect(notes(line({ lastMetadataSyncAt: ago(12 * 24 + 1) }))[0]).toContain('12 days old');
    // The menu says when it was synced.
    expect(line()).toContain('title="Synced 1h ago" aria-haspopup="menu"');
  });

  it('keeps the button of a sync that failed or takes long, and has it wait in its place', () => {
    const id = workspaceFixture().id, onRetry = () => {};
    const failed = line({}, { onRetry, failures: { [id]: { at: Date.now(), why: 'No room on this Mac' } } });
    expect(failed).toContain('<span class="ws-line__note is-failed" title="Sync failed just now: No room on this Mac">Sync failed</span>');
    expect(failed).toContain('>Retry sync<');
    expect(line({ lastCodeSyncAt: null }, { onRetry })).not.toContain('Retry clone');
    expect(line({ lastCodeSyncAt: null }, { onRetry, slow: { [id]: true } })).toContain('>Retry clone<');
    expect(line({ lastCodeSyncAt: null }, { onRetry, slow: { [id]: true }, retrying: [id] })).toMatch(/<button[^>]*aria-busy="true"[^>]*>.*?Retry clone/);
  });

  it('counts the last seven days, which are the darker bars, and leaves out every zero', () => {
    const id = workspaceFixture().id;
    const busy = line({}, { activity: { [id]: { openPrs: 4, needsYou: 1, tasks: 0, runningTask: null, spark: [9, 9, 9, 9, 9, 1, 0, 0, 2, 0, 0, 1] } } });
    expect(busy).toContain('>4 commits in 7 days</span>');
    expect(busy.match(/class="is-week"/g)).toHaveLength(7);
    expect(busy).toContain('<span class="ws-line__asks">1 to review</span>');
    const rest = line({}, { activity: { [id]: { ...quiet, spark: [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] } } });
    expect(rest).toContain('<span class="ws-line__asks"></span><span class="ws-line__open"></span>');
    expect(rest).not.toMatch(/>0 |in 7 days/);
  });
});
