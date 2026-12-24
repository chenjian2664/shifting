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
import { Failure, Loading } from '@shifting/ui/slate';
import { readChat, useChat, useChatUnread } from './chatStore';

/** In the place of what this person has on the server until that's known: that it's on its way, or why it can't come. Null from then on. */
export function useComing(): ReactNode {
  const unread = useChatUnread();
  const words = useChat(({ link, catching, people }) => people !== null && !catching ? null : link === 'connecting' ? 'Connecting…' : 'Catching up…');
  if (words === null) return null;
  return unread === null ? <Loading>{words}</Loading> : <Failure title="Couldn’t load your chats" why={unread} onRetry={readChat} />;
}
