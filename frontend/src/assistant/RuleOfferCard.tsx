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
import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, ScrollText } from 'lucide-react';
import { Loading, WaitButton } from '@shifting/ui/slate';
import { errorMessage } from '../errorMessage';
import { ruleParts, ruleSays } from '../rules/offeredRule';
import { TO_AGENT } from '../agents/pasted';
import { OfferForm } from './Cards';
import { useOffered } from './unsent';
import type { AssistantItemDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';

const NAME = /^name:[ \t]*(.*)$/m;

/**
 * A rule the assistant offered on the user's words, told in a sentence once Shifting has checked its file, with what its agent is told to
 * change here. The file itself is one press away, and what a sentence can't tell shows it at once. Only the user's click saves it, and Shifting
 * then only watches how often they do its job by hand. Not now leaves it unsaved, and the assistant saves nothing. Once answered, the receipt
 * says what became of it and the card goes.
 */
export default function RuleOfferCard({ item, answered, onAnswered }: {
  item: AssistantItemDto;
  answered: boolean;
  onAnswered: () => void;
}): React.JSX.Element | null {
  const offered = ruleParts(item.rule ?? '');
  const [text, setText] = useOffered(item.id, answered, 'text', offered.header + offered.told.trim());
  const { busy, error, setError, run } = useAsyncAction();
  /** What the checked file says; undefined until it is checked, null where only the file tells it. */
  const [says, setSays] = useState<string | null>();
  const [asText, setAsText] = useState(false);
  const written = useRef(text);
  written.current = text;
  const check = useCallback(() => {
    setError(null);
    return window.bridge.checkAgentRule(written.current).then(rule => ruleSays(rule), (failure: unknown) => { setError(errorMessage(failure)); return null; });
  }, [setError]);
  const open = item.rule != null && !answered;
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    void check().then(sentence => { if (live) setSays(sentence); });
    return () => { live = false; };
  }, [check, open]);
  if (!open) return null;
  const change = (next: string) => { setError(null); setText(next); };
  const { header, told } = ruleParts(text), plain = says !== null && !asText && header !== '';
  const answer = (rule: string | null) => run(async () => {
    // The words of the check say what to change, where the answer would only fail.
    if (rule !== null) await window.bridge.checkAgentRule(rule);
    await window.bridge.answerAssistantRule(item.conversationId, item.id, rule);
    onAnswered();
  });
  return (
    <OfferForm label="Offered rule" busy={busy} error={error} ready={(plain ? told : text).trim() !== ''} save="Save rule"
      onSave={() => void answer(text)} onNotNow={() => void answer(null)}
      icon={<ScrollText size={16} aria-hidden="true" />} what={NAME.exec(text)?.[1].trim() ?? 'New rule'}
      about={<>
        {plain && <p className="assistant-rule__says">{says ?? <Loading className="inline p-0">Reading the rule…</Loading>}</p>}
        <p className="assistant-rule__why">{item.text}</p>
      </>}
      actions={typeof says === 'string' && <WaitButton variant="ghost" size="sm" className="assistant-button" disabled={busy}
        onClick={() => {
          if (!asText) { setAsText(true); return undefined; }
          return check().then(sentence => {
            if (sentence === null) { setError(now => now ?? 'It says more than one sentence can tell, so it stays as text.'); return; }
            setSays(sentence);
            setAsText(false);
          });
        }}>{asText ? 'Back to words' : 'Edit as text'}</WaitButton>}
      note={<>
        <Eye size={12} aria-hidden="true" />
        <span className="assistant-draft__note" title="It counts how often you do this by hand, and asks before it does it for you">Only watches at first</span>
      </>}>
      {plain ? <label className="assistant-draft__field">
        <span className="assistant-draft__caption">What to tell it</span>
        <textarea {...TO_AGENT} className="assistant-draft__body" value={told} readOnly={busy} onChange={event => change(header + event.target.value)} />
      </label> : <textarea className="assistant-draft__body assistant-rule__text" aria-label="Rule" value={text} spellCheck={false} readOnly={busy}
        onChange={event => change(event.target.value)} />}
    </OfferForm>
  );
}
