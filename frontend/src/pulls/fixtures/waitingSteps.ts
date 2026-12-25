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
import type { WaitingStep, WaitingSteps } from '../steps';

const DAY = 86_400_000;

/** A Slack message that came three days too late to go by itself. */
export const waitingStep = (changes: Partial<WaitingStep> = {}): WaitingStep => ({
  id: 'tell', workspaceId: 'ws1', turnId: null, revision: 2, state: 'ASKS', moment: 'MERGED', detail: null, result: null, waitsFor: null, agent: null, pull: null, asked: false,
  action: { kind: 'SLACK', team: 'T1', channel: 'C1', thread: '1799000000.000100', to: 'ana in #uploads', text: 'An upload over the limit says why now: {pull request}' },
  updatedAt: new Date(Date.now() - 60_000).toISOString(), since: new Date(Date.now() - 3 * DAY - 60_000).toISOString(),
  question: 'Tell ana in #uploads that it merged?', words: 'An upload over the limit says why now: https://github.com/owner/repo/pull/40', button: 'Send', doing: 'Sending message', done: 'Message sent',
  ...changes,
});

export const waitingSteps = (...steps: WaitingStep[]): WaitingSteps => ({
  key: 'PULL:8:40', workspaceId: 'ws1', repository: 'owner/repo', number: 40, taskId: null, title: 'Read the upload limit from the settings', steps,
});
