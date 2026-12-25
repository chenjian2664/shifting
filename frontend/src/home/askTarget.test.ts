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
import type { MessageFile } from '../assistant/MessageFiles';
import { askDraft, keepDraft, returnWords } from './askTarget';

const file = (id: string): MessageFile => ({ id, title: `${id}.log`, detail: '2 KB', picture: false });

it('puts refused words back above what was begun since, with their line and files', () => {
  keepDraft('card', { text: 'And one more thing', files: [file('later')] });
  returnWords('card', 'Does it keep the old name?', 'Rename the setting', false, [file('first')]);
  expect(askDraft('card')).toEqual({ text: 'Does it keep the old name?\n\nAnd one more thing', line: 'Rename the setting', to: null, alone: false, files: [file('first'), file('later')] });
});

it('shares nothing for either of them once one was to go alone, and stays on the line picked last', () => {
  keepDraft('since', { text: 'Only this', line: 'A later line', alone: true });
  returnWords('since', 'Is it safe?', 'An earlier line');
  keepDraft('before', { text: 'And this' });
  returnWords('before', 'Only this', '', true);
  expect(askDraft('since')).toMatchObject({ line: 'A later line', alone: true });
  expect(askDraft('before')).toMatchObject({ alone: true });
});
