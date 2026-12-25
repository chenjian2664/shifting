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

import { Button, Failure, Loading, Spinner } from '@shifting/ui/slate';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { jiraIssueLocation, type JiraField, type JiraIssue } from '../contracts';
import { useJiraHost } from './host';
import { JiraStatusMark, MenuItem, Popover } from './parts';
import { STATUS, useJiraTicketStates, type JiraTransition } from './ticketStore';

/** A ticket's status, which moves it in Jira. A move that asks for something asks in the same menu. */
export function JiraStatusButton({ issue: listed, disabled = false, boxed = false }: { issue: JiraIssue; disabled?: boolean; boxed?: boolean }) {
  const host = useJiraHost();
  const store = useJiraTicketStates();
  const at = jiraIssueLocation(listed);
  const issue = store.issue(listed);
  const { detail, loading, error, sending } = store.state(at);
  const [open, setOpen] = useState(false);
  /** The moves Jira allows right now are being read for the open menu. */
  const [reading, setReading] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const back = () => { setAsking(null); setFields({}); };
  const show = (next: boolean) => {
    back(); setOpen(next); store.forgive(at, STATUS);
    // The moves last known show at once; Jira names the ones it allows right now.
    if (next) { setReading(true); void store.read(at, 'again').then(() => setReading(false)); }
  };
  const transition = detail?.transitions.find(value => value.id === asking);
  const moves = detail?.transitions.filter(value => value.to.id !== issue.status.id) ?? [];
  const choose = (value: JiraTransition) => {
    // A transition with a screen asks for its fields first; any other one moves the ticket at once.
    if (value.fields.some(field => field.required || supportedTransitionField(field))) { setAsking(value.id); setFields({}); return; }
    show(false);
    store.move(at, value, {});
  };
  return <div className={`jira-anchor${boxed ? ' is-boxed' : ''}`}>
    <button type="button" className="jira-status-button" title={`${issue.status.name}: move ${issue.key} in Jira`} aria-label={`Change status, ${issue.status.name}`} aria-haspopup="dialog" aria-expanded={open}
      aria-busy={sending.has(STATUS) || undefined} disabled={disabled} onClick={() => show(!open)}>
      <JiraStatusMark issue={issue} /><span>{issue.status.name}</span>{sending.has(STATUS) ? <Spinner size={12} /> : <ChevronDown size={12} aria-hidden="true" />}</button>
    {open && <Popover label="Change status" className="jira-status-menu" onClose={() => show(false)}>{transition
      ? <form className="jira-transition-form" onSubmit={event => { event.preventDefault(); const payload = transitionPayload(transition.fields, fields); show(false); store.move(at, transition, payload); }}>
        <div className="slate-menu__heading">Jira asks before {transition.to.name}</div>
        {transition.fields.some(value => value.required && !supportedTransitionField(value)) && <p className="jira-notice">This move needs fields that must be completed in Jira. <button type="button" className="jira-link" onClick={() => { void host.openInAppBrowser(issue.url); }}>Open in Jira</button></p>}
        {transition.fields.filter(supportedTransitionField).map(value => <TransitionField key={value.id} field={value} value={fields[value.id] ?? ''} onChange={text => setFields(current => ({ ...current, [value.id]: text }))} />)}
        <div className="jira-form-actions"><Button variant="ghost" size="sm" type="button" className="jira-btn" onClick={back}>Back</Button>
          <Button size="sm" type="submit" className="jira-btn is-primary" disabled={transition.fields.some(value => value.required && (!supportedTransitionField(value) || !fields[value.id]))}>{transition.name}</Button></div>
      </form>
      : <><div className="slate-menu__heading">Move in Jira to</div>
        {moves.map(value => <MenuItem key={value.id} onPick={() => choose(value)}><JiraStatusMark issue={{ status: value.to }} /><span>{value.to.name}</span>{value.name !== value.to.name && <span className="jira-muted">{value.name}</span>}</MenuItem>)}
        {moves.length === 0 && (reading || error === null ? <p className="slate-menu__about">{reading || loading ? <Loading className="p-0">Loading…</Loading> : 'Jira offers no moves here.'}</p>
          : <Failure line title="Couldn’t load the moves" why={error} onRetry={() => store.read(at, 'again')} />)}</>}
    </Popover>}
  </div>;
}

export function supportedTransitionField(field: JiraField): boolean {
  if (['description', 'environment', 'comment'].includes(field.id) || ['array', 'user'].includes(field.schemaType)) return false;
  return field.allowedValues.length > 0 || ['string', 'number', 'date'].includes(field.schemaType);
}
export function transitionPayload(fields: JiraField[], values: Record<string, string>): Record<string, unknown> {
  return Object.fromEntries(fields.filter(supportedTransitionField).filter(field => values[field.id]?.trim()).map(field => [field.id,
    field.schemaType === 'number' && field.allowedValues.length === 0 ? Number(values[field.id]) : values[field.id]]));
}

function TransitionField({ field, value, onChange }: { field: JiraField; value: string; onChange: (value: string) => void }) {
  return <label>{field.name}{field.required ? ' *' : ''}{field.allowedValues.length > 0 ? <select className="jira-field" required={field.required} value={value} onChange={event => onChange(event.target.value)}><option value="">Choose…</option>{field.allowedValues.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select>
    : <input className="jira-field" required={field.required} value={value} type={field.schemaType === 'date' ? 'date' : field.schemaType === 'number' ? 'number' : 'text'} step={field.schemaType === 'number' ? 'any' : undefined} onChange={event => onChange(event.target.value)} />}</label>;
}
