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
import { useSyncExternalStore } from 'react';
import { createListeners } from '../listeners';

/** After "Not sent.", why its files didn't go, where you can do something about it. */
const WHY: Record<ChatRefusal, string> = { room: 'You have no room left on this server.', disk: 'The server’s disk is nearly full.', day: 'That’s more than the server takes from you in a day.' };
/** How long a message you discarded can be taken back. */
const UNDO_MS = 5000;

// The messages discarded a moment ago. They go at their time wherever the window is by then.
const discarded = new Map<string, ReturnType<typeof setTimeout>>();
const { subscribe, notify } = createListeners();

function keep(id: string): void {
  clearTimeout(discarded.get(id));
  discarded.delete(id);
  notify();
}

function discard(id: string): void {
  discarded.set(id, setTimeout(() => void window.bridge.discardChatMessage(id).catch(() => undefined).then(() => keep(id)), UNDO_MS));
  notify();
}

export const useDiscarded = (id: string): boolean => useSyncExternalStore(subscribe, () => discarded.has(id), () => false);

/** Whether the button about to go has the keyboard, which then goes on from the one in its place. */
const pressed = (id: string): boolean => document.activeElement?.closest(`[id="${id}"] .slate-msg-status`) != null;

/** In the place of "Not sent." once it's discarded. */
export function Discarded({ id }: { id: string }) {
  return <div className="slate-msg-status" role="status">Discarded
    <button type="button" className="slate-msg-link" autoFocus={pressed(id)} onClick={() => keep(id)}>Undo</button>
  </div>;
}

/** What to do about a message that didn't go. */
export default function NotSent({ outgoing, act }: { outgoing: ChatOutgoing; act: (action: ChatAction) => Promise<boolean> }) {
  const { unsent: _unsent, sentAt: _sentAt, there: _there, why, ...again } = outgoing;
  return <>{why !== undefined && ` ${WHY[why]}`}
    <button type="button" className="slate-msg-link" onClick={() => void act({ kind: 'send', ...again })}>Try again</button>
    <button type="button" className="slate-msg-link" autoFocus={pressed(outgoing.id)} onClick={() => discard(outgoing.id)}>Discard</button>
  </>;
}
