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

import { Button, TimelineQuote, WaitButton } from '@shifting/ui/slate';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { Check, CircleMinus, CircleQuestionMark, Clock, GitPullRequest, ListChecks, Send, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnswerButtons, useAnswer } from '../assistant/Cards';
import { useSeeded } from '../dataCache';
import { errorMessage } from '../errorMessage';
import { zoomReference } from '../githubReference';
import { pollVisible } from '../ide/pollVisible';
import { placeOf, whyItAsks } from '../pulls/StepRow';
import { STEPS_CHANGED, type StepAnswer, type WaitingStep, type WaitingSteps } from '../pulls/steps';
import { useAsyncAction } from '../useAsyncAction';
import { useAsk } from './askInCard';
import { Stopped, useKept, type HeldRun, type HoldWords, type PartHold } from './hold';
import { DecisionHead, type DecisionAsk } from './HomeCard';
import { ItemFacts } from './RefChips';
import { AGENDA_CHANGED } from './useTodayAgenda';
import '../css/steps-decide.css';

const RELOAD_MS = 60_000;
const NONE: WaitingSteps[] = [];

export type OnStepAnswer = (step: WaitingStep, answer: StepAnswer) => ReturnType<HeldRun>;

/**
 * The planned steps that wait for the user's click after their moment, a card for each pull request, with the answer to one, which fails when the
 * step did not go, and says so when it was answered elsewhere meanwhile. A failed read keeps the last list.
 */
export function useWaitingSteps(): { waiting: WaitingSteps[]; ready: boolean; answer: OnStepAnswer } {
  const { value, run } = useSeeded<WaitingSteps[]>('seed:waiting-steps');
  const [failed, setFailed] = useState(false);
  const answering = useRef(0);
  /** The revision that a try which failed left its step at. */
  const leftAt = useRef(new Map<string, number>());
  useEffect(() => {
    const load = async () => {
      // What is under way waits for nobody, so its card would be gone before anybody knows how it ended.
      if (answering.current > 0) return;
      try {
        await run(async () => {
          // A test's window may have no steps.
          const next = await window.bridge.listWaitingSteps?.();
          return Array.isArray(next) ? next : NONE;
        });
      }
      catch { setFailed(true); }
    };
    const changed = () => { void load(); };
    const stop = pollVisible(load, RELOAD_MS);
    // The user may come back from a pull request's page, where a step that they sent has failed meanwhile.
    const events = [STEPS_CHANGED, AGENDA_CHANGED];
    events.forEach(event => window.addEventListener(event, changed));
    return () => {
      stop();
      events.forEach(event => window.removeEventListener(event, changed));
    };
  }, [run]);
  const answer = useCallback<OnStepAnswer>(async ({ id, revision }, said) => {
    const tell = () => { window.dispatchEvent(new Event(STEPS_CHANGED)); };
    const end = () => { answering.current -= 1; };
    answering.current += 1;
    // Away from its card the same click is tried again, on the step as its last try left it. One that somebody changed since is refused.
    const shown = `${id} ${revision}`;
    let changed = null as Stopped | null;
    const next = await window.bridge.answerWaitingStep(id, leftAt.current.get(shown) ?? revision, said).catch(async (refusal: unknown) => {
      // The same click on one that somebody changed since would be refused each time. What waits by now says whether there is still something to look at.
      if (/changed meanwhile/.test(errorMessage(refusal))) {
        changed = new Stopped(errorMessage(refusal));
        const now = await window.bridge.listWaitingSteps().catch(() => null);
        if (now !== null) return now;
      }
      // What this list shows may be old, so it is read again with the others.
      end();
      tell();
      throw changed ?? refusal;
    });
    await run(async () => next);
    // This one has the answer already.
    tell();
    end();
    const back = next.flatMap(work => work.steps).find(step => step.id === id);
    if (back === undefined) return changed === null ? undefined : 'Answered elsewhere already';
    if (changed !== null) throw changed;
    const why = back.detail ?? 'It did not go.';
    // It may be there already, so the card has the user look before anything is sent again.
    if (back.state === 'UNSURE') throw new Stopped(why);
    leftAt.current.set(shown, back.revision);
    throw new Error(why);
  }, [run]);
  return { waiting: value ?? NONE, ready: value !== null || failed, answer };
}

const STATES: Record<WaitingStep['state'], Omit<DecisionAsk, 'text'>> = {
  ASKS: { icon: Clock, tone: 'muted' },
  FAILED: { icon: TriangleAlert, tone: 'needs' },
  UNSURE: { icon: CircleQuestionMark, tone: 'needs' },
};

/** What a step asks, marked by why it asks. */
export const stepAsk = (step: WaitingStep): DecisionAsk => ({ ...STATES[step.state], text: step.question });

const FOUND: HoldWords = { pending: 'Marking done', done: 'Marked done', icon: Check, tone: 'muted' };
const LEFT_OUT: HoldWords = { pending: 'Leaving it out', done: 'Left out', icon: CircleMinus, tone: 'muted' };

type StepAnswering = {
  /** Holds an answer for five seconds with Undo. The step stays meanwhile, and says so. */
  held: PartHold;
  onAnswer: OnStepAnswer;
};

/** One step: its question unless the card's head asks it (`led`), the words that go out, why it asks, and its own buttons. */
function Step({ step, led, held, onAnswer }: StepAnswering & { step: WaitingStep; led: boolean }) {
  const { busy, error, setError, run } = useAsyncAction();
  // The attempt that the user has looked for.
  const [looked, setLooked] = useKept<number | null>(`step:${step.id}`, 'looked', null);
  const answer = useAnswer(`step:${step.id}:${step.revision}`);
  const ask = stepAsk(step);
  const Icon = ask.icon;
  const say = (said: StepAnswer, words: HoldWords) => () => {
    setError(null);
    held.hold(words, { verdict: step.question }, () => onAnswer(step, said));
  };
  const unsure = step.state === 'UNSURE';
  const place = unsure ? placeOf(step) : undefined;
  // A screen has one filled button, which is the first step's.
  const main = { variant: led ? 'default' : 'outline', className: 'upfront-button is-primary' } as const;
  const other = { variant: 'ghost', className: 'upfront-button' } as const;
  // What came of an older answer says nothing of the step once it has moved on, such as by a later one on the pull request's page.
  const failed = error ?? (Date.parse(step.updatedAt) > (held.failedAt ?? Infinity) ? null : held.failed) ?? null;
  const why = whyItAsks(step);
  return <section className="steps-decide__step" aria-label={step.question}>
    {!led && <div className="decision-card__ask">
      <Icon size={16} className={`decision-card__ask-icon is-${ask.tone}`} aria-hidden="true" />
      <p className="decision-card__ask-words">{step.question}</p>
    </div>}
    <div className="steps-decide__body">
      <TimelineQuote lines={10} more="Show all that goes out"><span className="steps-decide__words">{step.words}</span></TimelineQuote>
      {/* What the last click ended in stands under its button. */}
      {why !== failed && <p className="steps-decide__why">{why}</p>}
      <div ref={answer.ref} className="decision-answer">
        <AnswerButtons acting={held.acting} error={failed}>
          {/* The same button goes on with other words, so it keeps the keyboard and must not take the rest of the press before. */}
          {place !== undefined && looked !== step.revision
            ? <WaitButton size="sm" {...main} onClick={() => run(async () => { try { await place(); } finally { setLooked(step.revision); pressedAway(); } })}>Look</WaitButton>
            : unsure && <WaitButton size="sm" {...main} title="It is done then, and nothing is sent" onClick={say('found', FOUND)}>It is there</WaitButton>}
          <Button size="sm" type="button" {...unsure ? other : main} disabled={busy} onClick={say('send', { pending: step.doing, done: step.done, icon: Send, tone: 'link' })}>{step.button}</Button>
          <Button size="sm" type="button" {...other} disabled={busy} onClick={say('leave-out', LEFT_OUT)}>Leave out</Button>
        </AnswerButtons>
      </div>
    </div>
    {answer.jump(ask)}
  </section>;
}

/**
 * The planned steps of a pull request that wait for the user: one they wanted to be asked about, or that came too late to go by itself, failed, or
 * may have happened already. Each is a question, then what goes out to the letter, then why it asks; with several they stand one under the other,
 * each with its own answer.
 */
export function StepsDecideCard({ work, answering }: { work: WaitingSteps; answering: (step: WaitingStep) => StepAnswering }) {
  const { viewer } = useAsk();
  const { workspaceId, repository, number, taskId } = work;
  const pull = repository === null || number === null ? null : { repo: repository, number, workspaceId };
  const open = pull !== null ? { label: 'Open the pull request', run: () => zoomReference({ kind: 'pull', ...pull }) }
    : taskId !== null ? { label: 'Open the task', run: () => zoomReference({ kind: 'task', workspaceId, taskId }) } : undefined;
  return <article className="upfront-pick is-sheet is-request steps-decide" aria-label={work.title}>
    <DecisionHead mark={pull === null ? ListChecks : GitPullRequest} kind={pull === null ? 'Task' : 'Pull request'} title={work.title} open={open}
      facts={pull !== null && <ItemFacts target={{ kind: 'PULL', ...pull, id: null, connectionId: null, cloudId: null }} text="" viewer={viewer?.login} />}
      ask={stepAsk(work.steps[0])} />
    {work.steps.map((step, index) => <Step key={step.id} step={step} led={index === 0} {...answering(step)} />)}
  </article>;
}
