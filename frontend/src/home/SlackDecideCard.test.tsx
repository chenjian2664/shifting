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
import type { SlackCardDto, SlackThreadDto } from '../types';
import { publishSlackView } from '../slack/slackWorkspaces';
import { SlackDecideCard, polishAsk, slackKind, slackReplyRuns, slackThread, slackVerdict, slackWhere, slackWrote } from './SlackDecideCard';
import { clock } from '@shifting/ui/displayText';

const NOW = Date.parse('2026-12-08T10:42:00Z');
const post = (ts: string, authorId: string, authorName: string, text: string, sentAt: string) =>
  ({ ts, authorId, authorName, text, permalink: `https://example.slack.com/archives/C0REL/p${ts.replace('.', '')}`, sentAt });
const MENTION: SlackCardDto = {
  key: 'slack:C0REL:1796720000.000100', serverId: 'T0ACME', channelId: 'C0REL', channelName: '#release', threadTs: '1796720000.000100', kind: 'MENTION', yours: false, group: null, handoff: null,
  posts: [post('1796720000.000100', 'U0PRIYA', 'Priya Natarajan-Whitfield', '<@U0SAM|sam> can you confirm the fix made the `4.12` cut?', '2026-12-08T10:00:00Z')],
};
const DM: SlackCardDto = {
  key: 'slack:D0PRIYA:1796720000.000100', serverId: 'T0ACME', channelId: 'D0PRIYA', channelName: 'DM', threadTs: '1796720000.000100', kind: 'DM', yours: false, group: null, handoff: null,
  posts: [post('1796720000.000100', 'U0PRIYA', 'Priya Shah', 'are you around after standup?', '2026-12-08T10:38:00Z'),
    post('1796720030.000100', 'U0PRIYA', 'Priya Shah', 'want to walk through the rollback plan', '2026-12-08T10:40:00Z')],
};

describe('Slack card words', () => {
  it('names why a card is here and where its messages are', () => {
    expect(slackKind(MENTION).label).toBe('Mentioned you');
    expect(slackKind({ ...MENTION, kind: 'GROUP', group: '@platform-team' }).label).toBe('@platform-team');
    expect(slackKind(DM).label).toBe('DM');
    expect(slackWhere(MENTION)).toBe('#release');
    expect(slackWhere(DM)).toBe('Priya Shah');
  });

  it('reads the first words as the queue line, mentions by name', () => {
    expect(slackVerdict(MENTION)).toBe('Priya Natarajan-Whitfield: @sam can you confirm the fix made the `4.12` cut?');
    const named = { ...MENTION.posts[0], text: '<@U0SAM>  please look', blocks: JSON.stringify({ names: { U0SAM: 'sam.lee' } }) };
    expect(slackVerdict({ ...MENTION, posts: [named] })).toBe('Priya Natarajan-Whitfield: @sam.lee  please look');
    const team = { ...MENTION.posts[0], text: '<!subteam^S0ONCALL>  pager went off' };
    expect(slackVerdict({ ...MENTION, kind: 'GROUP', group: '@oncall', posts: [team] })).toBe('Priya Natarajan-Whitfield: @oncall  pager went off');
  });

  it('says who wrote and how, without the words themselves', () => {
    const by = (...names: string[]) => names.map((name, index) => ({ ...MENTION.posts[0], ts: `${index}`, authorId: name, authorName: name }));
    expect(slackWrote(MENTION)).toBe('Priya Natarajan-Whitfield mentioned you');
    expect(slackWrote({ ...MENTION, kind: 'GROUP', group: '@oncall', posts: by('Ana', 'Leo', 'Ana') })).toBe('Ana and Leo mentioned @oncall');
    expect(slackWrote({ ...MENTION, kind: 'THREAD', posts: by('Ana', 'Leo', 'Kim') })).toBe('Ana and 2 others replied');
    expect(slackWrote({ ...MENTION, kind: 'CHANNEL' })).toBe('Priya Natarajan-Whitfield wrote in the channel');
    expect(slackWrote({ ...MENTION, kind: 'CATCHUP', posts: by('Ana', 'Leo') })).toBe('2 messages to catch up on');
    expect([slackWrote(DM), slackWrote({ ...DM, posts: DM.posts.slice(0, 1) })]).toEqual(['Sent you 2 messages', 'Sent you a message']);
    expect(slackWrote({ ...MENTION, posts: [] })).toBeUndefined();
  });

  it('puts the thread in Slack\'s order and folds only the replies the card does not show, where they fall', () => {
    const reply = (ts: string, authorName: string) => ({ ts, authorId: `U0${authorName.toUpperCase()}`, authorName, text: `${authorName} says` });
    // The card is about two replies; the thread's first message and the others come from reading the thread.
    const card: SlackCardDto = { ...MENTION, kind: 'CHANNEL', posts: [post('1796720300.000100', 'U0RAUNAQ', 'Raunaq', 'no', '2026-12-08T10:05:00Z'),
      post('1796720500.000100', 'U0MICHAEL', 'Michael', 'ok', '2026-12-08T10:08:20Z')] };
    const thread: SlackThreadDto = { channelId: 'C0REL', posts: [reply('1796720000.000100', 'Michael'), reply('1796720100.000100', 'Alex'),
      reply('1796720300.000100', 'Raunaq'), reply('1796720400.000100', 'Sam'), reply('1796720500.000100', 'Michael'), reply('1796720600.000100', 'Jo')] };
    const ordered = slackThread(card, thread);
    expect(ordered.map(each => each.ts)).toEqual(thread.posts.map(each => each.ts));
    // The card's own posts carry when they were sent.
    expect(ordered[2].sentAt).toBe('2026-12-08T10:05:00Z');
    expect(slackReplyRuns(card, ordered.slice(1)).map(run => `${run.shown ? 'shown' : 'folded'} ${run.posts.map(each => each.authorName).join(',')}`))
      .toEqual(['folded Alex', 'shown Raunaq', 'folded Sam', 'shown Michael', 'folded Jo']);
    // Unread, the thread is the card's own posts.
    expect(slackThread(card, null).map(each => each.ts)).toEqual(card.posts.map(each => each.ts));
  });
});

describe('polishAsk', () => {
  it('reads a short last line as how to polish', () => {
    expect(polishAsk('yes its in, merged this morning\nmore formal')).toBe('more formal');
    expect(polishAsk('yes its in, merged this morning.')).toBeNull();
    expect(polishAsk('first line\nThe docs change can follow next week.')).toBeNull();
  });
});

describe('SlackDecideCard', () => {
  const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const card = (value: SlackCardDto, failed?: string) => renderToStaticMarkup(<SlackDecideCard card={value} now={NOW} hold={() => {}} more={() => null} failed={failed} />);

  it('names the workspace and channel in the head, never the first message, then who wrote and for how long it has waited', () => {
    publishSlackView({ laneId: 'lane', laneLabel: 'Messages', claude: true, workspaces: [{ serverId: 'T0ACME', codex: false,
      profile: { userId: 'U0SAM', name: 'Sam', workspace: 'Acme' }, agent: { laneId: 'lane', label: 'Messages', model: 'm', modelLabel: 'M', explicit: false, claude: true } }] });
    const html = card(MENTION);
    const title = /<h2 class="decision-card__name"[^>]*>(.*?)<\/h2>/.exec(html)?.[1] ?? '';
    expect(words(title)).toBe('Acme / #release');
    expect(title).not.toContain('confirm');
    expect(html).toContain('aria-label="Slack"');
    // The message stands right under the head, which names its sender as a person; a thread seen whole counts nobody.
    const [head, bar] = html.split('decision-card__bar"');
    expect(head).toMatch(/decision-card__question"><span class="person-name">Priya Natarajan-Whitfield<\/span> mentioned you<\/span>/);
    expect(words(head)).toContain('mentioned you waiting 42m');
    expect(head).not.toContain('confirm');
    expect(words(html)).not.toContain('1 person');
    // Once the messages scroll away, the line that stays quotes them.
    expect(bar).toMatch(/decision-card__question"><span class="person-name">Priya Natarajan-Whitfield<\/span>: @sam can you confirm/);
  });

  it('shows the messages in Slate\'s list in their senders\' words, with Done and Later, and no bold', () => {
    const html = card(MENTION);
    expect(html).toContain('<article data-slot="message" class="slate-msg">');
    expect(html).toContain('<span data-slot="mention" class="slate-mention">@sam</span>');
    expect(html).toContain('<code>4.12</code>');
    expect(html).toContain('Done');
    expect(html).toContain('Later');
    expect(html).not.toMatch(/<(b|strong)>/);
    expect(html).toContain('placeholder="Reply in thread, or type @Assistant to hand it off"');
    expect(words(html)).toContain('Replies in #release on Slack as you');
    expect(html).toMatch(/<button[^>]*title="Posts your reply in #release \(Enter\)"[^>]*disabled=""|<button[^>]*disabled=""[^>]*title="Posts your reply in #release \(Enter\)"/);
    // With nothing typed, the composer offers to draft a reply from the thread; nothing is marked Drafted yet.
    expect(html).toMatch(/<button(?![^>]*disabled="")[^>]*title="Drafts a reply from the thread[^"]*"[^>]*>.*?Draft reply<\/span>/);
    expect(html).not.toContain('slack-drafted');
  });

  it('says nothing of "Sent using": a card posts as the user through the Slack group\'s page', () => {
    expect(card(MENTION)).not.toContain('Sent using');
  });

  it('folds a catch-up\'s messages under its summary and messages the channel', () => {
    const html = card({ ...MENTION, key: 'slack:C0REL:catchup', kind: 'CATCHUP' });
    expect(html).toContain('Catch-up');
    expect(html).toContain('Summarizing');
    expect(words(html)).toContain('Show 1 message');
    expect(html).toContain('placeholder="Message #release, or type @Assistant to hand it off"');
    expect(html).not.toContain('data-slot="mention"');
  });

  it('names the reply box after the people in a DM and shows why a send failed', () => {
    const html = card(DM, 'Slack did not confirm the reply.');
    expect(html).toContain('placeholder="Reply to Priya Shah, or type @Assistant to hand it off"');
    expect(words(html)).toContain('Replies to Priya Shah on Slack as you');
    expect(html).toContain('Slack did not confirm the reply.');
  });

  it('keeps one sender\'s DM lines together and times each', () => {
    const html = card(DM);
    expect(html.match(/data-continued=""/g)).toHaveLength(1);
    expect(html).toContain(`>${clock('2026-12-08T10:38:00Z')}</time>`);
    expect(html).toContain(`>${clock('2026-12-08T10:40:00Z')}</time>`);
  });
});
