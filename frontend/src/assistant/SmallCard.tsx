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
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import type { ReactNode } from 'react';
import { Check, CircleCheck, TriangleAlert, type LucideIcon } from 'lucide-react';
import { WaitingEdge, beyondAsk, headWords, type DecisionAsk } from '../home/HomeCard';
import { HoldSign, answerWords } from '../home/HoldSign';
import { HoldContext, actingOf, hold, holdOver, useHoldScope, useHolds, useShowsHold, type Held, type HoldScope } from '../home/hold';
import { repoName } from '../home/work';
import type { AppNotice } from '../notices/contracts';
import { inDecision } from './results';
import '../css/small-card.css';

/** The action taken on a notice, on its own card or on one that stands for it, until it no longer says where the notice stands. */
const heldFor = (holds: readonly Held[], { id, occurredAt }: AppNotice): Held | undefined =>
  holds.findLast(each => (each.key === id || each.covers?.includes(id) === true) && !holdOver(each, occurredAt));

/** For what else shows that a notice waits: the action taken on it, on whichever page. */
export function useActions(): (notice: AppNotice | null) => Held | undefined {
  const holds = useHolds();
  return notice => notice === null ? undefined : heldFor(holds, notice);
}

/** A notice's own action off Home, and the scope its card's buttons act in: what the user clicks waits five seconds with Undo, as on Home. */
export function useNoticeHold(notice: AppNotice): { held: Held | undefined; scope: HoldScope } {
  const held = heldFor(useHolds(), notice);
  useShowsHold(notice.id);
  const acting = held && actingOf(held);
  return { held, scope: {
    acting, fyi: !inDecision(notice), failed: held?.phase === 'failed' ? held.error ?? undefined : undefined,
    clear: () => void window.bridge.removeAppNotice(notice.id, true),
    hold: (words, run, subject) => hold(notice.id, words, { verdict: notice.title, itemKey: repoName(notice.pullRequest ?? notice.repository), by: '', ...subject }, run),
  } };
}

/** What a notice's action did, until the notice goes with the next read: it must not ask again. */
export const HeldDone = ({ held }: { held: Held }) =>
  <div className="small-card" role="status"><p className="small-card__line"><Check aria-hidden="true" />{held.done}</p></div>;

/** Draws a notice's card small. The next notice in its place starts anew: what was picked and written for one question answers no other. */
export function SmallCard({ notice, children }: { notice: AppNotice; children: ReactNode }) {
  const { held, scope } = useNoticeHold(notice);
  if (held?.phase === 'done') return <HeldDone held={held} />;
  return <HoldContext.Provider key={notice.id} value={{ ...scope, small: true }}>{children}</HoldContext.Provider>;
}

/** Puts the caret in the details' answer, or on its button where nothing is written. That may allow what nobody has read yet, so what led there is not pressed twice. */
export function focusAnswer(): void {
  pressedAway();
  document.querySelector<HTMLElement>('.mw-agent :is(textarea, .assistant-button.is-primary:not([data-click-only]))')?.focus();
}

/**
 * One question, approval or result, small: who it is from and since when, what it asks and why, what stands behind it, then the answer.
 * While the answer waits or runs, only that shows, with Undo.
 */
export function SmallAsk({ id, icon: Icon, tone, who, action, side, text, needs = '', body, waits, answered, actions, children }: {
  id?: string;
  icon: LucideIcon;
  tone: DecisionAsk['tone'];
  who?: string;
  action: ReactNode;
  /** When it asked, or how long it still waits. */
  side: ReactNode;
  text: string;
  needs?: string;
  body?: ReactNode;
  waits: boolean;
  answered?: { answer: string; own: boolean };
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const { acting, failed } = useHoldScope() ?? {};
  if (acting !== undefined && answered !== undefined) {
    return (
      <section className="small-card" data-card={id}>
        <div className="small-card__line"><CircleCheck className="is-good" aria-hidden="true" /><span><span className="small-card__who">You</span> {answered.own ? 'answered in your own words' : 'decided'}</span></div>
        <div className="small-card__words"><p>{headWords(text)}</p><p>{answered.answer}</p></div>
        <div className="small-card__line" role="status"><HoldSign acting={acting} small>{who} {answerWords(acting)}</HoldSign></div>
      </section>
    );
  }
  const why = beyondAsk(text, needs);
  return (
    // Before the field, whose own Enter does nothing while it is empty.
    <section className="small-card" data-card={id} onKeyDownCapture={event => {
      if (!event.metaKey || event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.querySelector<HTMLButtonElement>('.assistant-button.is-primary:not(:disabled, [data-click-only])')?.click();
    }}>
      {waits && <WaitingEdge />}
      <div className="small-card__line"><Icon className={`is-${tone}`} aria-hidden="true" /><span>{who !== undefined && <span className="small-card__who">{who} </span>}{action}</span><span className="small-card__end">{side}</span></div>
      <div className="small-card__words"><p>{headWords(text)}</p>{why !== '' && <p className="small-card__why">{headWords(why)}</p>}</div>
      {body}
      {failed !== undefined && <p className="small-card__fail" role="alert"><TriangleAlert aria-hidden="true" /><span>{failed}</span></p>}
      {acting === undefined ? <>{children}{actions}</> : <div className="small-card__line" role="status"><HoldSign acting={acting} small /></div>}
    </section>
  );
}
