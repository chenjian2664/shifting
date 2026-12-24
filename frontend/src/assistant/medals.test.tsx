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
import type { MedalKind, MedalsDto } from '../types';
import { Medal } from './Medal';
import { MedalCards, MilestoneList } from './Medals';
import { medalPlace, newMedals } from './useMedals';

const medals: MedalsDto = {
  medals: [
    { kind: 'regular', earned: [{ area: 'owner/repo:plugin/storage', at: '2026-11-17T10:00:00Z', subject: 'owner/repo#12', title: null, target: null }] },
    { kind: 'first', earned: [{ area: 'owner/repo:plugin/storage', at: '2026-11-03T10:00:00Z', subject: 'owner/repo#5', title: 'Evict stale snapshots',
      target: { kind: 'PULL', workspaceId: 'ws1', repo: 'owner/repo', number: 5, id: '5', connectionId: null, cloudId: null } },
    { area: 'owner/repo:plugin/catalog', at: '2026-11-10T10:00:00Z', subject: 'owner/repo#34', title: null, target: null }] },
  ],
  seen: '2026-11-16T00:00:00Z',
  stories: { 'owner/repo#34': { workspaceId: 'ws1', artifactId: 'a1' } },
};

const cards = (opened: MedalKind | null) => renderToStaticMarkup(
  <MedalCards medals={medals} levels={new Map([['owner/repo:plugin/storage', 'regular' as const]])} opened={opened} onOpen={() => {}} />);

describe('medals', () => {
  it('draws a card for each kind, with how many and which came since the last look', () => {
    const html = cards(null);
    expect(html.match(/<button type="button" role="listitem" class="medal-card"/g)).toHaveLength(2);
    expect(html).toContain('×2</span>');
    expect(html.match(/medal-card__new/g)).toHaveLength(1);
    expect(html).not.toContain('medal-open');
    expect(html).not.toContain('<b>');
  });

  it('lists every medal as a dated milestone, the newest first', () => {
    const html = renderToStaticMarkup(<MilestoneList medals={medals} />);
    expect(html.match(/recap-milestone__name/g)).toHaveLength(3);
    expect(html.indexOf('>Regular</span>')).toBeLessThan(html.indexOf('>First step</span>'));
  });

  it('opens a medal on where and when it was earned, the newest first', () => {
    const html = cards('first');
    expect(html).toContain('Your first finished work in an area.');
    // An outline written on the card itself would hide the keyboard's ring.
    expect(html).not.toContain('outline');
    expect(html.indexOf('plugin/catalog</span><span class="medal-open__key">#34')).toBeLessThan(
      html.indexOf('plugin/storage</span><span class="medal-open__title">Evict stale snapshots</span><span class="medal-open__key">#5'));
    // A row whose item opens in the app is a button that says what it opens; one that does not stays a plain row.
    expect(html).toContain('class="medal-open__row is-link" title="Open #5 Evict stale snapshots"');
    expect(html.match(/medal-open__row is-link/g)).toHaveLength(1);
    // A row whose item has a story gets the story's own button beside it.
    expect(html.match(/class="medal-open__line"/g)).toHaveLength(1);
    expect(html).toMatch(/class="medal-open__line"><div class="medal-open__row" title="[^"]*#34[^"]*">.*?<\/div><button type="button" class="assistant-text-button story-button"/);
  });

  it('counts only medals earned after the last acknowledgment as new', () => {
    expect(newMedals(medals).map(medal => medal.kind)).toEqual(['regular']);
    expect(newMedals({ ...medals, seen: '2026-11-18T00:00:00Z' })).toEqual([]);
    expect(newMedals(null)).toEqual([]);
  });

  it('says where one was earned: a story by its change, the rest by their folder', () => {
    const earned = { area: 'owner/repo:plugin/storage', subject: 'owner/repo#12' };
    expect(medalPlace('story', earned)).toBe('repo#12');
    expect(medalPlace('contrib', earned)).toBe('plugin/storage');
    // A story of work with no number is told by its folder too.
    expect(medalPlace('story', { ...earned, subject: 'work:w8' })).toBe('plugin/storage');
  });

  it('draws each kind in its own shape', () => {
    expect(renderToStaticMarkup(<Medal kind="first" />)).toContain('medal is-coin');
    expect(renderToStaticMarkup(<Medal kind="regular" />).match(/medal__ring/g)).toHaveLength(2);
    expect(renderToStaticMarkup(<Medal kind="story" size={40} />)).toContain('medal is-shield');
  });
});
