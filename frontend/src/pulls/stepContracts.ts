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
import { count, list, object, oneOf, optionalCount, optionalText, text } from './wireParse';

/** Fired after the user answered a planned step, so whatever shows steps reads them again. */
export const STEPS_CHANGED = 'shifting:steps-changed';

export type StepBridge = {
  /** The planned steps that wait for the user's click after their moment, by pull request. */
  listWaitingSteps: () => Promise<WaitingSteps[]>;
  /** Sends a step now, as `revision` showed it. */
  sendWaitingStep: (id: string, revision: number) => Promise<void>;
  leaveOutWaitingStep: (id: string, revision: number) => Promise<void>;
};

/** Where a step does what it does. Its words come with its question. */
export type StepPlace = ReturnType<typeof parsePlace>;

function parsePlace(value: unknown) {
  const action = object(value, 'step action');
  const kind = oneOf(action.kind, ['SLACK', 'TICKET_COMMENT', 'NEW_TICKET', 'EMAIL', 'TASK'] as const, 'step kind');
  const site = () => ({ connectionId: text(action.connectionId, 'step Jira account'), cloudId: text(action.cloudId, 'step Jira site') });
  switch (kind) {
    case 'SLACK': return { kind, team: text(action.team, 'step Slack workspace'), channel: text(action.channel, 'step Slack channel'), thread: optionalText(action.thread) };
    case 'TICKET_COMMENT': return { kind, ...site(), issueId: text(action.issueId, 'step ticket') };
    case 'NEW_TICKET': return { kind, ...site(), project: text(action.project, 'step Jira project') };
    case 'EMAIL': return { kind, from: text(action.from, 'step Google account') };
    case 'TASK': return { kind };
  }
}

/** What waits for one pull request, or for a task that has none yet. */
export type WaitingSteps = ReturnType<typeof parseWaitingSteps>;
export type WaitingStep = WaitingSteps['steps'][number];

export function parseWaitingSteps(value: unknown) {
  const waiting = object(value, 'waiting steps');
  return {
    key: text(waiting.key, 'waiting steps key'),
    workspaceId: text(waiting.workspaceId, 'waiting steps workspace'),
    repository: optionalText(waiting.repository),
    number: optionalCount(waiting.number),
    /** The task, while it has no pull request. */
    taskId: optionalText(waiting.taskId),
    title: text(waiting.title, 'waiting steps title'),
    steps: list(waiting.steps, 'waiting steps', entry => {
      const asked = object(entry, 'waiting step');
      const step = object(asked.step, 'step');
      return {
        id: text(step.id, 'step id'),
        revision: count(step.revision, 'step revision'),
        /** Too late to go by itself, failed, or its answer got lost, so that it may have happened. */
        state: oneOf(step.state, ['ASKS', 'FAILED', 'UNSURE'] as const, 'step state'),
        moment: oneOf(step.moment, ['NOW', 'OPENED', 'MERGED'] as const, 'step moment'),
        place: parsePlace(step.action),
        /** Why it failed, or why nobody knows. */
        detail: optionalText(step.detail),
        updatedAt: text(step.updatedAt, 'step time'),
        question: text(asked.question, 'step question'),
        /** All that goes out, to the letter. */
        words: text(asked.words, 'step words'),
        button: text(asked.button, 'step button'),
        /** When its moment was. */
        since: optionalText(asked.since),
      };
    }),
  };
}
