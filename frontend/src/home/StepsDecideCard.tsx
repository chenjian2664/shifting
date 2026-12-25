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

import { relativeTime } from '@shifting/ui/relativeTime';
import { Button, TimelineQuote } from '@shifting/ui/slate';
import { Check, CircleMinus, CircleQuestionMark, Clock, GitPullRequest, ListChecks, Send, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnswerButtons, useAnswer } from '../assistant/Cards';
import { useSeeded } from '../dataCache';
import { openWebLink, zoomReference } from '../githubReference';
import { pollVisible } from '../ide/pollVisible';
import { STEPS_CHANGED, type StepAnswer, type WaitingStep, type WaitingSteps } from '../pulls/stepContracts';
import { showInSlack } from '../slack/showInSlack';
import { useAsyncAction } from '../useAsyncAction';
import { useAsk } from './askInCard';
import { useKept, type Acting, type HoldWords, type PartHold } from './hold';
import { DecisionHead, type DecisionAsk } from './HomeCard';
import { ItemFacts } from './RefChips';
import '../css/steps-decide.css';

const RELOAD_MS = 60_000;
const NONE: WaitingSteps[] = [];

export type OnStepAnswer = (step: WaitingStep, answer: StepAnswer) => Promise<void>;

/**
 * The planned steps that wait for the user's click after their moment, a card for each pull request, with the answer to one, which fails when the
 * step did not go. A failed read keeps the last list.
 */
export function useWaitingSteps(): { waiting: WaitingSteps[]; ready: boolean; answer: OnStepAnswer } {
  const { value, run } = useSeeded<WaitingSteps[]>('seed:waiting-steps');
  const [failed, setFailed] = useState(false);
  const answering = useRef(0);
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
    window.addEventListener(STEPS_CHANGED, changed);
    return () => {
      stop();
      window.removeEventListener(STEPS_CHANGED, changed);
    };
  }, [run]);
  const answer = useCallback<OnStepAnswer>(async ({ id, revision }, said) => {
    const tell = () => { window.dispatchEvent(new Event(STEPS_CHANGED)); };
    const end = () => { answering.current -= 1; };
    answering.current += 1;
    const next = await window.bridge.answerWaitingStep(id, revision, said).catch((refusal: unknown) => {
      // What this list shows may be old, so it is read again with the others.
      end();
      tell();
      throw refusal;
    });
    await run(async () => next);
    // This one has the answer already.
    tell();
    end();
    const back = next.flatMap(work => work.steps).find(step => step.id === id);
    if (back !== undefined) throw new Error(back.detail ?? 'It did not go.');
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

const MOMENTS: Record<WaitingStep['moment'], string> = { MERGED: 'Merged', OPENED: 'Opened', NOW: 'Planned' };

/** Why it did not go by itself: what went wrong, or how long ago its moment was. */
const whyItAsks = (step: WaitingStep): string => step.detail ?? `${MOMENTS[step.moment]} ${relativeTime(step.since ?? step.updatedAt, { style: 'long' })}`;

/** Opens where a step may have happened already: what its answer named, or else where it goes. */
function placeOf({ place, result }: WaitingStep, workspaceId: string): (() => unknown) | undefined {
  const [, itemId] = /^work:(.+)$/.exec(result ?? '') ?? [];
  if (itemId !== undefined) return () => zoomReference({ kind: 'work', workspaceId, itemId });
  if (result !== null) return () => openWebLink(result);
  switch (place.kind) {
    case 'SLACK': return () => showInSlack(place.team, place.channel, place.thread);
    case 'TICKET_COMMENT': return () => zoomReference({ kind: 'jira', connectionId: place.connectionId, cloudId: place.cloudId, issueId: place.issueId });
    case 'EMAIL': return () => window.bridge.openInAppBrowser(`https://mail.google.com/mail/?authuser=${encodeURIComponent(place.from)}#sent`);
    default: return undefined;
  }
}

const FOUND: HoldWords = { pending: 'Marking done', done: 'Marked done', icon: Check, tone: 'muted' };
const LEFT_OUT: HoldWords = { pending: 'Leaving it out', done: 'Left out', icon: CircleMinus, tone: 'muted' };

type StepAnswering = {
  /** Holds an answer for five seconds with Undo. The step stays meanwhile, and says so. */
  held: PartHold;
  acting?: Acting;
  onAnswer: OnStepAnswer;
};

/** One step: its question unless the card's head asks it (`led`), the words that go out, why it asks, and its own buttons. */
function Step({ step, led, workspaceId, held, acting, onAnswer }: StepAnswering & { step: WaitingStep; led: boolean; workspaceId: string }) {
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
  const place = unsure ? placeOf(step, workspaceId) : undefined;
  // A screen has one filled button, which is the first step's.
  const main = { variant: led ? 'default' : 'outline', className: 'upfront-button is-primary' } as const;
  const other = { variant: 'ghost', className: 'upfront-button' } as const;
  const failed = error ?? held.failed ?? null;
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
        <AnswerButtons acting={acting} error={failed}>
          {place !== undefined && looked !== step.revision
            ? <Button size="sm" type="button" {...main} disabled={busy} onClick={() => void run(async () => { await place(); setLooked(step.revision); })}>Look</Button>
            : unsure && <Button size="sm" type="button" {...main} title="It is done then, and nothing is sent" onClick={say('found', FOUND)}>It is there</Button>}
          <Button size="sm" type="button" {...unsure ? other : main} onClick={say('send', { pending: step.doing, done: step.done, icon: Send, tone: 'link' })}>{step.button}</Button>
          <Button size="sm" type="button" {...other} onClick={say('leave-out', LEFT_OUT)}>Leave out</Button>
        </AnswerButtons>
      </div>
    </div>
    {answer.jump(ask)}
  </section>;
}

/**
 * The planned steps of a pull request that wait for the user: one that came too late to go by itself, failed, or may have happened already.
 * Each is a question, then what goes out to the letter, then why it asks; with several they stand one under the other, each with its own answer.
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
    {work.steps.map((step, index) => <Step key={step.id} step={step} led={index === 0} workspaceId={workspaceId} {...answering(step)} />)}
  </article>;
}
