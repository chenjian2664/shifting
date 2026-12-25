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
import { expect, it } from 'vitest';
import { EMPTY_TIMELINE_PAYLOAD } from '../pulls/model';
import type { PullRequestDetailDto, PullTimelineCommentDto, PullTimelinePayloadDto } from '../types';
import { pullAsks, withAnswered } from './pullAsks';

const at = (hour: number) => `2026-01-02T${String(hour).padStart(2, '0')}:00:00Z`;
const event = (eventType: string, actor: string, hour: number, body: string, payload: Partial<PullTimelinePayloadDto> = {}): PullRequestDetailDto['recentActivity'][number] =>
  ({ actor, eventType, timestamp: at(hour), body, remoteId: hour, payload: { ...EMPTY_TIMELINE_PAYLOAD, ...payload } });
const comment = (remoteId: number, actor: string, hour: number, body: string, actorBot = false): PullTimelineCommentDto =>
  ({ remoteId, actor, actorAvatarUrl: null, actorBot, timestamp: at(hour), body, htmlUrl: null, reviewId: null, inReplyToId: null, reactions: [] });
const thread = (comments: PullTimelineCommentDto[], payload: Partial<PullTimelinePayloadDto> = {}) =>
  event('review_thread', comments[0].actor ?? '', 1, '', { path: 'src/Backoff.java', line: 42, comments, ...payload });

it('lists what others asked and the viewer has not answered, newest first', () => {
  const asks = pullAsks([
    thread([comment(10, 'reviewer', 3, 'Can the wait stop at 30 seconds?')]),
    thread([comment(20, 'reviewer', 3, 'Why here?'), comment(21, 'Author', 4, 'Moved it.')]),
    thread([comment(30, 'reviewer', 5, 'Settled')], { resolved: true }),
    thread([comment(40, 'checks[bot]', 6, 'Coverage fell', true)]),
    event('commented', 'reviewer', 2, 'Please add a test'),
    event('commented', 'author', 5, 'Added one'),
    event('reviewed', 'other', 7, 'One more question on the log'),
    event('reviewed', 'other', 8, ''),
  ], 'author');
  expect(asks.map(each => [each.who, each.text, each.path, each.line, each.comment])).toEqual([
    ['other', 'One more question on the log', null, null, null],
    ['reviewer', 'Can the wait stop at 30 seconds?', 'src/Backoff.java', 42, 10],
  ]);
});

it('keeps what the viewer just answered in its place, until it is asked anew', () => {
  const later = event('commented', 'other', 2, 'Does this need a flag?');
  const before = pullAsks([thread([comment(10, 'reviewer', 3, 'Can the wait stop at 30 seconds?')]), later], 'author');
  const answered = [comment(10, 'reviewer', 3, 'Can the wait stop at 30 seconds?'), comment(11, 'author', 4, 'It does now')];
  const still = (activity: PullRequestDetailDto['recentActivity'], keys: string[]) => withAnswered(pullAsks(activity, 'author'), before, activity, ({ key }) => keys.includes(key));
  const here = (activity: PullRequestDetailDto['recentActivity'], keys: string[]) => still(activity, keys).map(each => each.text);
  expect(here([thread(answered), later], ['thread:10'])).toEqual(['Can the wait stop at 30 seconds?', 'Does this need a flag?']);
  expect(here([thread(answered), later], [])).toEqual(['Does this need a flag?']);
  expect(here([thread([...answered, comment(12, 'reviewer', 5, 'And after a restart?')]), later], ['thread:10'])).toEqual(['And after a restart?', 'Does this need a flag?']);
  // A reply to one that someone closed is held against the thread as it is now, not as it was when it was asked.
  expect(still([thread(answered, { resolved: true }), later], ['thread:10']).map(each => each.thread?.payload.resolved)).toEqual([true, undefined]);
});
