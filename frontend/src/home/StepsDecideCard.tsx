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
import { CircleQuestionMark, Clock, GitPullRequest, ListChecks, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AnswerButtons, useAnswer } from '../assistant/Cards';
import { zoomReference } from '../githubReference';
import { pollVisible } from '../ide/pollVisible';
import { STEPS_CHANGED, type StepPlace, type WaitingStep, type WaitingSteps } from '../pulls/stepContracts';
import { showInSlack } from '../slack/showInSlack';
import { useAsyncAction } from '../useAsyncAction';
import { useAsk } from './askInCard';
import { DecisionHead, type DecisionAsk } from './HomeCard';
import { ItemFacts } from './RefChips';
import '../css/steps-decide.css';

const RELOAD_MS = 60_000;
/** What was just sent has ended by then. One that failed again comes back at once, not a minute later. */
export const STEP_ENDS_MS = 4_000;

/** The planned steps that wait for the user's click after their moment, a card for each pull request. A failed read keeps the last. */
export function useWaitingSteps(): WaitingSteps[] {
  const [waiting, setWaiting] = useState<WaitingSteps[]>([]);
  useEffect(() => {
    let live = true;
    let ended: number | undefined;
    const load = async () => {
      try {
        // A test's window may have no steps.
        const next = await window.bridge.listWaitingSteps?.();
        if (live) setWaiting(Array.isArray(next) ? next : []);
      }
      catch { /* The cards on screen stay until the next read. */ }
    };
    const changed = () => {
      void load();
      window.clearTimeout(ended);
      ended = window.setTimeout(() => void load(), STEP_ENDS_MS);
    };
    const stop = pollVisible(load, RELOAD_MS);
    window.addEventListener(STEPS_CHANGED, changed);
    return () => {
      live = false;
      stop();
      window.clearTimeout(ended);
      window.removeEventListener(STEPS_CHANGED, changed);
    };
  }, []);
  return waiting;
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

/** Opens the place where the step may have happened already. A task needs no look: however often its step runs, it starts once. */
async function look(place: StepPlace): Promise<void> {
  switch (place.kind) {
    case 'SLACK':
      await showInSlack(place.team, place.channel, place.thread);
      break;
    case 'TICKET_COMMENT':
      zoomReference({ kind: 'jira', connectionId: place.connectionId, cloudId: place.cloudId, issueId: place.issueId });
      break;
    case 'EMAIL':
      await window.bridge.openExternal(`https://mail.google.com/mail/?authuser=${encodeURIComponent(place.from)}#sent`);
      break;
    case 'NEW_TICKET': {
      const connections = await window.bridge.listJiraConnections();
      const site = connections.find(connection => connection.id === place.connectionId)?.sites.find(each => each.id === place.cloudId);
      if (site === undefined) throw new Error('This Jira site is no longer connected.');
      const newest = new URL('/issues/', site.url);
      newest.searchParams.set('jql', `project = "${place.project}" ORDER BY created DESC`);
      await window.bridge.openInAppBrowser(newest.href);
    }
  }
}

/** One step: its question unless the card's head asks it (`led`), the words that go out, why it asks, and its own buttons. */
function Step({ step, led }: { step: WaitingStep; led: boolean }) {
  const { busy, error, run } = useAsyncAction();
  const answer = useAnswer(`step:${step.id}:${step.revision}`);
  const ask = stepAsk(step);
  const Icon = ask.icon;
  const act = (done: () => Promise<void>) => void run(async () => {
    // Also after a refusal: what the card shows may be old.
    try { await done(); }
    finally { window.dispatchEvent(new Event(STEPS_CHANGED)); }
  });
  const unsure = step.state === 'UNSURE';
  // A screen has one filled button, which is the first step's.
  const main = { variant: led ? 'default' : 'outline', className: 'upfront-button is-primary' } as const;
  const other = { variant: 'ghost', className: 'upfront-button' } as const;
  return <section className="steps-decide__step" aria-label={step.question}>
    {!led && <div className="decision-card__ask">
      <Icon size={16} className={`decision-card__ask-icon is-${ask.tone}`} aria-hidden="true" />
      <p className="decision-card__ask-words">{step.question}</p>
    </div>}
    <div className="steps-decide__body">
      <TimelineQuote lines={10} more="Show all that goes out"><span className="steps-decide__words">{step.words}</span></TimelineQuote>
      <p className="steps-decide__why">{whyItAsks(step)}</p>
      <div ref={answer.ref} className="decision-answer">
        <AnswerButtons error={error}>
          {unsure && <Button size="sm" type="button" {...main} disabled={busy} onClick={() => void run(() => look(step.place))}>Look</Button>}
          <Button size="sm" type="button" {...unsure ? other : main} disabled={busy} onClick={() => act(() => window.bridge.sendWaitingStep(step.id, step.revision))}>
            {step.button}
          </Button>
          <Button size="sm" type="button" {...other} disabled={busy} onClick={() => act(() => window.bridge.leaveOutWaitingStep(step.id, step.revision))}>Leave out</Button>
        </AnswerButtons>
      </div>
    </div>
    {answer.jump(ask)}
  </section>;
}

/**
 * The planned steps of a pull request that wait for the user: one that came too late to go by itself, failed, or may have happened already.
 * Each is a question, then what goes out to the letter, then why it asks; with several they stand one under the other.
 */
export function StepsDecideCard({ work }: { work: WaitingSteps }) {
  const { viewer } = useAsk();
  const { workspaceId, repository, number, taskId } = work;
  const pull = repository === null || number === null ? null : { repo: repository, number, workspaceId };
  const open = pull !== null ? { label: 'Open the pull request', run: () => zoomReference({ kind: 'pull', ...pull }) }
    : taskId !== null ? { label: 'Open the task', run: () => zoomReference({ kind: 'task', workspaceId, taskId }) } : undefined;
  return <article className="upfront-pick is-sheet is-request steps-decide" aria-label={work.title}>
    <DecisionHead mark={pull === null ? ListChecks : GitPullRequest} kind={pull === null ? 'Task' : 'Pull request'} title={work.title} open={open}
      facts={pull !== null && <ItemFacts target={{ kind: 'PULL', ...pull, id: null, connectionId: null, cloudId: null }} text="" viewer={viewer?.login} />}
      ask={stepAsk(work.steps[0])} />
    {work.steps.map((step, index) => <Step key={step.id} step={step} led={index === 0} />)}
  </article>;
}
