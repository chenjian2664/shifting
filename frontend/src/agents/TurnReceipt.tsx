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
import { useState } from 'react';
import { Check, CircleStop, CircleX, TriangleAlert } from 'lucide-react';
import { clock, plural } from '@shifting/ui/displayText';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { Button } from '@shifting/ui/slate';
import { useHoverPopover } from '../ReferenceCard';
import type { AgentTurnDto } from '../types';
import { formatDuration, turnElapsedMs, type TranscriptTurn } from './transcript';

const ENDS = {
  completed: { mark: Check, says: 'Done' }, stopped: { mark: CircleStop, says: 'Stopped' },
  failed: { mark: CircleX, says: 'Failed' }, interrupted: { mark: CircleX, says: 'Cut off' },
};

/** Backend policy names are enum values, not prose, and not provider wire strings. */
const permissionLabel = (policy: string): string => policy === 'AUTO' ? 'Approve for me' : policy;

/** What a turn took, ran with and used, from its own record. */
export function TurnFacts({ turn, durable, model }: { turn: TranscriptTurn; durable: AgentTurnDto | undefined; model: string | null }): React.JSX.Element {
  const elapsed = turnElapsedMs(turn, 0), counters = durable?.metrics.counters, memories = durable?.memories ?? [], guidelines = durable?.guidelines ?? [];
  const facts: [string, string | null | undefined][] = [['Took', elapsed === null ? null : formatDuration(elapsed)], ['Model', model],
    ['Permission', durable?.settings && permissionLabel(durable.settings.permissionPolicy)], ['Tools', counters?.toolCalls.toString()], ['Explored', counters?.exploreActions.toString()]];
  return <>
    <dl>{facts.map(([name, value]) => value != null && <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    {memories.length > 0 && <section><p>Memory it was given</p>{memories.map(({ id, line }) => <p key={id} title={id}>{line}</p>)}</section>}
    {guidelines.length > 0 && <section><p>Guidelines</p><p>{guidelines.join(', ')}</p></section>}
  </>;
}

/** The line under a turn: how it ended and when. What it ran with opens from the time, as a run's numbers do. */
export default function TurnReceipt({ turn, durable, model, isNewModel, failure, failedAgents, watched, onAgain }: {
  turn: TranscriptTurn;
  durable: AgentTurnDto | undefined;
  /** What it ran with, in words; null while its own record is not there. */
  model: string | null;
  /** The turn before it ran with another. */
  isNewModel: boolean;
  /** Why it failed or was cut off, where the log told that last. */
  failure: string | null;
  failedAgents: number;
  /** It ended in front of the user, so its line arrives; other lines are simply there. */
  watched: boolean;
  /** Puts the turn's words back into the message box. */
  onAgain?: () => void;
}): React.JSX.Element {
  const [arrives, setArrives] = useState(watched);
  const { open, toggle, close, host } = useHoverPopover();
  const dismiss = usePopoverDismiss(close, true);
  const outcome = turn.outcome ?? 'completed', { mark: Mark, says } = ENDS[outcome];
  const failed = outcome === 'failed' || outcome === 'interrupted';
  const elapsed = turnElapsedMs(turn, 0), at = turn.endedAt === null ? null : clock(turn.endedAt);
  // After a steer the head above counts from the steer, so only this line knows how long all of it took.
  const inAll = elapsed !== null && turn.users.some(user => user.delivery === 'STEER') ? `${formatDuration(elapsed)} in all` : null;
  const line = [at ?? says, inAll, isNewModel ? model : null].filter(part => part !== null).join(' · ');
  return <div className={`agt-receipt${arrives ? ' is-new' : ''}`} onAnimationEnd={() => setArrives(false)}>
    {failed && <><Mark className="is-failed" aria-hidden="true" /><span className="agt-receipt__why" role="alert">{failure ?? (outcome === 'failed' ? 'It failed.' : 'It was cut off.')}</span></>}
    <span className="agt-receipt__host" {...host}>
      <button type="button" className="agt-receipt__time" aria-label={`${at === null ? line : `${says} at ${line}`}. What this turn ran with`} aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
        {!failed && <Mark aria-hidden="true" />}{line}
      </button>
      {open && <div ref={dismiss} popover="manual" className="agt-receipt__pop slate-menu" data-soft="popover" role="dialog" aria-label="This turn">
        <TurnFacts turn={turn} durable={durable} model={model} />
      </div>}
    </span>
    {failedAgents > 0 && <span className="agt-receipt__agents"><TriangleAlert aria-hidden="true" />{plural(failedAgents, 'subagent')} failed</span>}
    {onAgain !== undefined && <Button variant="ghost" size="xs" type="button" title="Puts your message back into the box. What this turn already changed stays." onClick={onAgain}>Use these words again</Button>}
  </div>;
}
