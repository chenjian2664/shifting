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
import { Spinner } from '@shifting/ui/slate';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { useHoverPopover } from '../ReferenceCard';
import { useNow } from '../useNow';
import { tokenCount } from '../usage/TokenCharts';
import type { AgentEventEnvelope } from './events';
import { formatDuration } from './transcript';

export type RunUsage = { inputTokens: number; cachedInputTokens: number; outputTokens: number };

/** What a turn has used so far: the agent's own running total, which its subagents' events do not carry. */
export function runUsage(events: AgentEventEnvelope[], turnId: string | null): RunUsage | null {
  const latest = events.findLast(event => event.type === 'usage' && event.turnId === turnId && event.source.parentProviderThreadId === null);
  return latest?.type === 'usage' ? latest.payload : null;
}

/** How long a run has taken and the tokens it has used, by the message box only while it runs. Pointing at it says the rest. */
export default function RunNumbers({ startedAt, usage, model, waits = false }: {
  startedAt: string | null;
  usage: RunUsage | null;
  model?: string | null;
  /** It waits for an answer, so nothing turns. */
  waits?: boolean;
}): React.JSX.Element {
  const { open, toggle, close, host } = useHoverPopover();
  const now = useNow(true);
  const dismiss = usePopoverDismiss(close, true);
  const rows: [string, string][] = [
    ...usage === null ? [] : [['Input', tokenCount(usage.inputTokens)], ['From cache', tokenCount(usage.cachedInputTokens)], ['Output', tokenCount(usage.outputTokens)]] satisfies [string, string][],
    ...model == null ? [] : [['Model', model]] satisfies [string, string][],
  ];
  return <span className="work-live-host" {...host}>
    <button type="button" className="work-live" aria-label="This run" aria-haspopup="dialog" aria-expanded={open} disabled={rows.length === 0} onClick={toggle}>
      <span>{!waits && <Spinner />}{startedAt !== null && formatDuration(now - Date.parse(startedAt))}</span>
      {usage !== null && <>
        <span className="work-live__tokens" title="Tokens in"><ArrowUp aria-hidden="true" />{tokenCount(usage.inputTokens)}</span>
        <span className="work-live__tokens" title="Tokens out"><ArrowDown aria-hidden="true" />{tokenCount(usage.outputTokens)}</span>
      </>}
    </button>
    {open && rows.length > 0 && <div ref={dismiss} className="work-live-pop slate-menu" data-soft="popover" role="dialog" aria-label="This run">
      <dl>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    </div>}
  </span>;
}
