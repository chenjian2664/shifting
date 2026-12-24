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
const FIRST_CHAT = 'shifting.first-chat';

/** Turning the service on led to this chat, or to the list: the next start opens there, once. */
export function keepFirstChat(route: string): void {
  try { localStorage.setItem(FIRST_CHAT, route); }
  catch { /* It opens on the list of chats, then. */ }
}

export function takeFirstChat(): string | null {
  try {
    const route = localStorage.getItem(FIRST_CHAT);
    localStorage.removeItem(FIRST_CHAT);
    return route;
  }
  catch { return null; }
}
