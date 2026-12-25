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
import { Eye, ScrollText } from 'lucide-react';
import { OfferForm } from './Cards';
import { useOffered } from './unsent';
import type { AssistantItemDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';

const NAME = /^name:[ \t]*(\S.*)$/m;

/**
 * A rule the assistant offered from the user's own work, with the data behind it. The user may change its text in place; Save rule
 * stores it as Check rule reads it, only watching at first, and Not now leaves it unsaved. The assistant saves nothing; once answered,
 * the receipt says what became of it and the card goes.
 */
export default function RuleOfferCard({ item, answered, onAnswered }: {
  item: AssistantItemDto;
  answered: boolean;
  onAnswered: () => void;
}): React.JSX.Element | null {
  const [text, setText] = useOffered(item.id, answered, 'text', item.rule ?? '');
  const { busy, error, run } = useAsyncAction();
  if (item.rule == null || answered) return null;
  const answer = (rule: string | null) => run(async () => {
    await window.bridge.answerAssistantRule(item.conversationId, item.id, rule);
    onAnswered();
  });
  return (
    <OfferForm className="assistant-draft assistant-rule" label="Offered rule" busy={busy} error={error} ready={text.trim() !== ''} save="Save rule"
      onSave={() => void answer(text)} onNotNow={() => void answer(null)}
      head={<>
        <div className="assistant-draft__head">
          <ScrollText size={14} aria-hidden="true" />
          <span className="assistant-rule__name">{NAME.exec(text)?.[1].trim() ?? 'New rule'}</span>
        </div>
        <p className="assistant-rule__why">{item.text}</p>
      </>}
      note={<>
        <Eye size={12} aria-hidden="true" />
        <span className="assistant-draft__note" title="It counts how often you do this by hand, and asks before it does it for you">Only watches at first</span>
      </>}>
      <textarea className="assistant-draft__body assistant-rule__text" aria-label="Rule" value={text} spellCheck={false} readOnly={busy}
        onChange={event => setText(event.target.value)} />
    </OfferForm>
  );
}
