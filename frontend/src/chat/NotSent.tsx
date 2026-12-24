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
import type { ChatAction, ChatOutgoing, ChatRefusal } from '@shifting/remote/contracts';

/** After "Not sent.", why its files didn't go, where you can do something about it. */
const WHY: Record<ChatRefusal, string> = { room: 'You have no room left on this server.', disk: 'The server’s disk is nearly full.', day: 'That’s more than the server takes from you in a day.' };

/** What to do about a message that didn't go. */
export default function NotSent({ outgoing, act }: { outgoing: ChatOutgoing; act: (action: ChatAction) => Promise<boolean> }) {
  const { unsent: _unsent, sentAt: _sentAt, there: _there, why, ...again } = outgoing;
  return <>{why !== undefined && ` ${WHY[why]}`}
    <button type="button" className="slate-msg-link" onClick={() => void act({ kind: 'send', ...again })}>Try again</button>
    <button type="button" className="slate-msg-link" onClick={() => void window.bridge.discardChatMessage(outgoing.id)}>Discard</button>
  </>;
}
