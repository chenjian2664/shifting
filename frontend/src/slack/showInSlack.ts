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
import { SHOW_GROUP_PAGE } from '../browserGroups';
import { openWebLink } from '../githubReference';

/** Shows a conversation, with its thread open when one is named, in its workspace's Slack page beside the app. Answers with that page's tab. */
export async function showInSlack(team: string, channel: string, threadTs: string | null): Promise<string> {
  const tabId = await window.bridge.openSlackInGroup(team, channel, threadTs);
  window.dispatchEvent(new CustomEvent(SHOW_GROUP_PAGE, { detail: tabId }));
  return tabId;
}

/** The time of a message from its address, by which its thread opens. */
function timeIn(address: string | null): string | null {
  const [, seconds, rest] = /\/p(\d+)(\d{6})(?:\?|$)/.exec(address ?? '') ?? [];
  return seconds === undefined ? null : `${seconds}.${rest}`;
}

/**
 * Shows a message in the signed-in Slack page or, where there is none, at its address, which leads there only once Slack is signed in. One that
 * stands in the channel itself opens by its own time, so its answers are to be seen.
 */
export async function openInSlack({ team, channel, thread }: { team: string; channel: string; thread: string | null }, address: string | null): Promise<void> {
  if (await showInSlack(team, channel, thread ?? timeIn(address)).then(() => true, () => false)) return;
  if (address === null) throw new Error('No Slack page is signed in there. Add one to a group first.');
  await openWebLink(address);
}
