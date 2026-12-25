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
import type { Session } from 'electron';
import { expect, it } from 'vitest';
import { stopPlainPictures } from './plainPictures';

it('stops a picture that its site sends on to a plain address, and no other', () => {
  let sentOn: (details: { id: number; redirectURL: string }) => void = () => {};
  let asked: (details: { id: number }, answer: (response: { cancel?: boolean }) => void) => void = () => {};
  stopPlainPictures({ webRequest: {
    onBeforeRedirect: (_filter: object, listener: typeof sentOn) => { sentOn = listener; },
    onBeforeRequest: (_filter: object, listener: typeof asked) => { asked = listener; },
  } } as unknown as Session);
  sentOn({ id: 1, redirectURL: 'http://192.168.1.1/a.png' });
  sentOn({ id: 2, redirectURL: 'https://example.com/b.png' });
  // The third is a hosting server's own, which was plain from the start.
  const stopped = [1, 2, 3].map(id => { let answer: { cancel?: boolean } = {}; asked({ id }, given => { answer = given; }); return answer.cancel; });
  expect(stopped).toEqual([true, false, false]);
});
