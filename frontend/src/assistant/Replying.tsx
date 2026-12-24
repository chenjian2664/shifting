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
import { stopwatch } from '@shifting/ui/displayText';
import { Failure, Loading, Spinner } from '@shifting/ui/slate';
import { Check } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { AssistantLogLineDto } from '../types';
import { useNow } from '../useNow';

/** A conversation that is not there yet: that it is being read, once that takes a moment, or why it could not be. */
export function Opening({ unread, line, onRetry }: { unread: string | null; line?: boolean; onRetry: () => unknown }) {
  return unread === null ? <Loading>Loading the conversation…</Loading> : <Failure line={line} title="Couldn’t open this conversation" why={unread} onRetry={onRetry} />;
}

/** The newest steps that stay in sight; the ones before them are a count. */
const KEPT = 3;

/**
 * What a reply does until it is there: what it has read, then what it is at now and for how long. `asked` is when the question went, null for
 * one that is tried again, which counts from now. `now` says what it is at before the server has the question.
 */
export default function Replying({ steps, log, asked, now, children }: { steps: string[]; log: AssistantLogLineDto[]; asked: string | null; now?: string; children?: ReactNode }) {
  const [since] = useState(() => asked === null ? Date.now() : Date.parse(asked));
  const seconds = Math.max(0, Math.floor((useNow(true) - since) / 1000));
  const folded = Math.max(0, steps.length - KEPT);
  return <div className="assistant-replying">
    <div role="status" aria-atomic="false">
      {folded > 0 && <span className="assistant-replying__step"><Check size={14} aria-hidden="true" />{folded} more</span>}
      {steps.slice(folded).map((step, index) => <span key={folded + index} className="assistant-replying__step"><Check size={14} aria-hidden="true" />{step}</span>)}
      <span className="assistant-replying__now"><Spinner size={14} /><span className="slate-shimmer">{now ?? (log.at(-1)?.kind === 'WRITING' ? 'Writing the answer' : 'Thinking')}</span>
        <span className="assistant-replying__time" aria-hidden="true">{stopwatch(seconds)}</span></span>
    </div>
    {children}
  </div>;
}
