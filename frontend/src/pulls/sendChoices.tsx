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
import type { ReactNode } from 'react';
import { STEP_ICONS } from './StepRow';

export type SendChoice = { id: string; kind: 'SLACK' | 'EMAIL'; label: string; icon: ReactNode };

/** The ways to write to people that the user is signed in to. */
export async function sendChoices(): Promise<SendChoice[]> {
  const [slack, google] = await Promise.all([
    window.bridge.getSlackGroupSettings().then(found => found.length > 0, () => false),
    window.bridge.getGoogleStatus().then(status => status.accounts.length > 0, () => false),
  ]);
  return [
    ...slack ? [{ id: 'SLACK', kind: 'SLACK' as const, label: 'Tell someone in Slack', icon: STEP_ICONS.SLACK }] : [],
    ...google ? [{ id: 'EMAIL', kind: 'EMAIL' as const, label: 'Send an email', icon: STEP_ICONS.EMAIL }] : [],
  ];
}
