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
import type { AssistantIntent, AssistantItemDto, AssistantLogLineDto, AssistantSummaryDto, Bridge } from '../../types';

/** One thing in a conversation, with only what it is about filled in. */
export function item(kind: AssistantItemDto['kind'], text: string, extra: Partial<AssistantItemDto> = {}): AssistantItemDto {
  return { id: crypto.randomUUID(), conversationId: 'c1', at: new Date().toISOString(), kind, text, targets: {}, notReady: false, receipt: null, list: null, draft: null, report: null, ...extra };
}

/** An answer longer than any window here. */
export const long = (name: string): string => Array.from({ length: 40 }, (_, line) => `${name}, line ${line + 1}.`).join('\n\n');

/**
 * An Assistant that does what a scenario says, when it says so. `now` is what the backend holds of the conversation, which the window reads
 * as the app comes back into view (`read`). A message waits until it is taken or refused.
 */
export function answering(items: AssistantItemDto[] = [], conversations: AssistantSummaryDto[] = []) {
  const now = { running: false, steps: [] as string[], log: [] as AssistantLogLineDto[], items, /** Why it can't be read. */ failing: null as string | null };
  const sent: { conversation: string; text: string; key: string; intent?: AssistantIntent; /** What of it the user typed. */ typed: string }[] = [];
  let answer = Promise.withResolvers<void>();
  const settled = (how: (one: PromiseWithResolvers<void>) => void) => { how(answer); answer = Promise.withResolvers(); };
  const read = () => { window.dispatchEvent(new Event('focus')); };
  return {
    now, sent, read,
    take: () => settled(one => one.resolve()),
    refuse: (why: string) => settled(one => one.reject(new Error(why))),
    reply: (text: string) => { Object.assign(now, { running: false, steps: [], log: [], items: [...now.items, item('REPLY', text)] }); read(); },
    bridge: {
      getAssistantConversation: async id => {
        const { failing, ...held } = now;
        if (failing !== null) throw new Error(failing);
        return { id, model: 'Opus', waiting: [], rows: {}, assessing: 0, ...held, items: [...held.items] };
      },
      listAssistantConversations: async () => conversations,
      sendAssistantMessage: async (conversation, text, _visible, _onScreen, key, _shared, _ask, intent, _target, _added, typed) => {
        sent.push({ conversation, text, key, intent, typed });
        await answer.promise;
        Object.assign(now, { running: true, items: [...now.items, item('USER', text, { key })] });
        return { itemId: 'u1' };
      },
      stopAssistant: async () => { now.running = false; },
      retryAssistant: async () => ({ itemId: 'u1' }),
    } satisfies Partial<Bridge>,
  };
}
