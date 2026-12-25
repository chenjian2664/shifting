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
import { aboutGoogle } from './google';

const subject = { profile: 'p1', id: 'm2', title: 'Uploads fail over 10 MB', detail: 'from Ben, Mon, Dec 21' };

it('starts a task about an email from that email', () => {
  expect(aboutGoogle({ ...subject, kind: 'mail', threadId: 't1' })).toEqual({
    kind: 'mail', name: 'Uploads fail over 10 MB', detail: 'from Ben, Mon, Dec 21', words: 'About the email "Uploads fail over 10 MB" from Ben, Mon, Dec 21 (Gmail message m2): ',
    mail: { profile: 'p1', threadId: 't1', subject: 'Uploads fail over 10 MB' },
  });
  // The backend has its own words for one without a subject.
  expect(aboutGoogle({ ...subject, kind: 'mail', threadId: 't1', title: '' })).toMatchObject({ name: '(no subject)', mail: { subject: '' } });
});

it('names an event, which a task cannot open', () => {
  expect(aboutGoogle({ ...subject, kind: 'event', title: '' })).toEqual({
    kind: 'event', name: '(no title)', detail: 'from Ben, Mon, Dec 21', words: 'About the event "(no title)", from Ben, Mon, Dec 21 (Google Calendar event m2): ',
  });
});
