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

import { Button } from '@shifting/ui/slate';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUpRight, Check, ChevronDown, LoaderCircle, Pin, PinOff, Search, X } from 'lucide-react';
import { shortDate } from '@shifting/ui/displayText';
import { jiraIssueKey, type JiraChange, type JiraChoice, type JiraIssue, type JiraIssueDetail, type JiraLocation, type JiraSprint, type JiraTicketField, type JiraUser } from '../contracts';
import { useJiraHost } from './host';
import { MenuItem, Popover, JiraAvatar, JiraPriorityMark, message } from './parts';
import { fieldName, isPoints, sameChoices, useJiraTicketStates } from './ticketStore';

const TYPED = new Set<JiraTicketField['control']>(['NUMBER', 'DATE', 'TEXT', 'TICKET']);
const SEVERAL = new Set<JiraTicketField['control']>(['PEOPLE', 'CHOICES', 'LABELS']);
/** The fields a ticket leads with until the viewer picks their own. */
const leads = (field: JiraTicketField) => ['assignee', 'priority', 'duedate'].includes(field.id) || field.control === 'SPRINT' || isPoints(field);
const LEADS = ['assignee', 'priority', 'SPRINT', 'POINTS', 'duedate'];
const leadOrder = (field: JiraTicketField) => LEADS.indexOf(field.control === 'SPRINT' ? 'SPRINT' : isPoints(field) ? 'POINTS' : field.id);

/** A listed ticket's own field, for the rows that change it without its page. */
export function listedField(issue: JiraIssue, id: 'priority' | 'assignee'): JiraTicketField {
  const values = id === 'priority' ? issue.priority === null ? [] : [issue.priority] : issue.assignee === null ? [] : [{ id: issue.assignee.accountId, name: issue.assignee.displayName }];
  return { id, name: id === 'priority' ? 'Priority' : 'Assignee', control: id === 'priority' ? 'CHOICE' : 'PERSON', values, editable: true, required: false };
}

/** The history entries of one field: Jira names some of them by their id, and others as the site calls them. */
export const changesOf = (field: JiraTicketField, changes: readonly JiraChange[]): JiraChange[] => {
  const kind = field.id === 'priority' ? 'PRIORITY' : field.id === 'assignee' ? 'ASSIGNEE' : field.id === 'duedate' ? 'DUE' : field.control === 'SPRINT' ? 'SPRINT' : isPoints(field) ? 'POINTS' : null;
  return changes.filter(change => kind === null ? change.kind === 'OTHER' && change.field?.toLowerCase() === field.name.toLowerCase() : change.kind === kind);
};

function person(id: string, name: string, detail: JiraIssueDetail | null, issue: JiraIssue): JiraUser {
  return (issue.assignee?.accountId === id ? issue.assignee : null) ?? detail?.assignees.find(each => each.accountId === id)
    ?? detail?.peopleFields.flatMap(field => field.people).find(each => each.accountId === id) ?? { accountId: id, displayName: name, avatarUrl: null };
}

function FieldValue({ field, detail, issue, bare }: { field: JiraTicketField; detail: JiraIssueDetail | null; issue: JiraIssue; bare: boolean }) {
  const { control, values, id } = field;
  if (values.length === 0) return bare && control === 'PERSON' ? <JiraAvatar person={null} /> : bare ? null : <span className="jira-dim">None</span>;
  if (control === 'PERSON' || control === 'PEOPLE') {
    return <span className="jira-fields__people">{values.map(value => <span className="jira-fields__person" key={value.id}><JiraAvatar person={person(value.id, value.name, detail, issue)} />{!bare && <span>{value.name}</span>}</span>)}</span>;
  }
  if (control === 'LABELS') return <span className="jira-fields__labels">{values.map(value => <span className="jira-label" key={value.id}>{value.name}</span>)}</span>;
  if (control === 'DATE') return <span>{shortDate(values[0].id, new Date(`${values[0].id}T12:00`).getFullYear() !== new Date().getFullYear() && !bare)}</span>;
  return <>{id === 'priority' && <JiraPriorityMark name={values[0].name} />}<span className="jira-cut">{values.map(value => value.name).join(', ')}</span></>;
}

/** A field that reads as text and changes where it stands: a menu for a choice, a box for words. Its new value shows at once. */
export function JiraFieldControl({ at, issue: listed, field: own, bare = false, was = null, hint = null, disabled = false }: {
  at: JiraLocation; issue: JiraIssue; field: JiraTicketField;
  /** Without its words, for a row that has no room. */
  bare?: boolean;
  /** What it held before someone changed it lately. */
  was?: string | null;
  hint?: string | null;
  disabled?: boolean;
}) {
  const host = useJiraHost();
  const store = useJiraTicketStates();
  const { detail, sending, saved } = store.state(at);
  const issue = store.issue(listed);
  const field = detail?.fields.find(each => each.id === own.id) ?? own;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const name = fieldName(field);
  const close = () => { setOpen(false); button.current?.focus(); };
  const change = (values: JiraChoice[]) => store.change(at, field, values);
  const text = field.values.map(value => value.name).join(', ');
  const show = () => {
    if (field.control === 'JIRA') { void host.openInAppBrowser(issue.url); return; }
    store.forgive(at, field.id);
    if (!open && detail === null) void store.read(at);
    setOpen(now => !now);
  };
  if (!field.editable && field.control !== 'JIRA') return <span className="jira-value is-fixed"><FieldValue field={field} detail={detail} issue={issue} bare={bare} /></span>;
  if (open && TYPED.has(field.control)) return <TypedField field={field} onSave={values => { setOpen(false); if (values !== null) change(values); }} />;
  return <div className="jira-anchor">
    <button ref={button} type="button" className={`jira-value${was === null ? '' : ' is-fresh'}${bare ? ' is-bare' : ''}`} aria-label={`${name}: ${text === '' ? 'none' : text}`} aria-haspopup={TYPED.has(field.control) || field.control === 'JIRA' ? undefined : 'dialog'}
      aria-expanded={field.control === 'JIRA' ? undefined : open} title={hint ?? (field.control === 'JIRA' ? `Change ${name} in Jira` : `Change ${name.toLowerCase()}${bare && text !== '' ? `: ${text}` : ''}`)} disabled={disabled} onClick={show}>
      <FieldValue field={field} detail={detail} issue={issue} bare={bare} />
      {was !== null && was !== '' && <s>{was}</s>}
      {field.control === 'JIRA' && <ArrowUpRight size={14} aria-hidden="true" />}
      {sending.has(field.id) ? <span className="slate-spin"><LoaderCircle size={14} aria-hidden="true" /></span> : saved.has(field.id) && <Check size={14} className="jira-value__saved" aria-label="Saved" />}
    </button>
    {open && <Popover label={name} className="jira-field-menu" onClose={close}><FieldMenu at={at} field={field} detail={detail} issue={issue} onChange={values => { change(values); if (!SEVERAL.has(field.control)) close(); }} /></Popover>}
  </div>;
}

function TypedField({ field, onSave }: { field: JiraTicketField; onSave: (values: JiraChoice[] | null) => void }) {
  const [draft, setDraft] = useState(field.values[0]?.id ?? '');
  const done = useRef(false);
  const words = draft.trim();
  const key = field.control === 'TICKET' && words !== '' ? jiraIssueKey(words) : words;
  const wrong = key === null || field.required && words === '';
  const save = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    onSave(!keep || wrong ? null : key === '' ? [] : [{ id: key, name: key }]);
  };
  return <input className="jira-value__input" autoFocus type={field.control === 'DATE' ? 'date' : field.control === 'NUMBER' ? 'number' : 'text'} step={field.control === 'NUMBER' ? 'any' : undefined} aria-label={fieldName(field)} aria-invalid={wrong || undefined}
    placeholder={field.control === 'TICKET' ? 'ENG-1234 or a ticket link' : undefined} value={draft} onFocus={event => { if (field.control !== 'DATE') event.currentTarget.select(); }} onChange={event => setDraft(event.target.value)} onBlur={() => save(true)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.key !== 'Enter' && event.key !== 'Escape') return;
      // Escape leaves the field as it was, not the ticket around it.
      event.preventDefault(); event.stopPropagation();
      save(event.key === 'Enter');
    }} />;
}

const FIRST_CHOICES = 60;

function FieldMenu({ at, field, detail, issue, onChange }: { at: JiraLocation; field: JiraTicketField; detail: JiraIssueDetail | null; issue: JiraIssue; onChange: (values: JiraChoice[]) => void }) {
  const { bridge } = useJiraHost();
  const [words, setWords] = useState('');
  const [found, setFound] = useState<JiraUser[]>([]);
  const [sprints, setSprints] = useState<JiraSprint[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const people = field.control === 'PERSON' || field.control === 'PEOPLE';
  const needle = words.trim().toLowerCase();
  const { connectionId, cloudId } = at;
  useEffect(() => {
    if (field.control !== 'SPRINT') return;
    let active = true;
    const place = { connectionId, cloudId };
    void bridge.listJiraSprints(place, null).then(saved => { if (active && saved.length > 0) setSprints(now => now ?? saved); }).catch(() => {});
    void bridge.listJiraSprints(place, null, true).then(fresh => { if (active) setSprints(fresh); }).catch((cause: unknown) => { if (active) { setSprints(now => now ?? []); setError(message(cause)); } });
    return () => { active = false; };
  }, [bridge, cloudId, connectionId, field.control]);
  useEffect(() => {
    if (!people || needle.length < 2) { setFound([]); return; }
    let active = true;
    // The ticket comes with the first hundred people Jira would assign it to; a big company has more.
    const timer = window.setTimeout(() => { void bridge.findJiraPeople({ connectionId, cloudId }, needle).then(value => { if (active) setFound(value); }).catch(() => {}); }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [bridge, cloudId, connectionId, needle, people]);

  const definition = detail?.editableFields.find(each => each.id === field.id);
  const choices = useMemo<(JiraChoice & { note?: string })[] | null>(() => {
    if (field.control === 'SPRINT') return sprints === null ? null : sprints.filter(sprint => sprint.state !== 'closed').map(sprint => ({ id: String(sprint.id), name: sprint.name, note: sprintNote(sprint) }));
    if (field.control === 'LABELS') return field.values;
    if (people) return detail === null ? null : [...new Map([...field.values, ...detail.assignees.map(each => ({ id: each.accountId, name: each.displayName })), ...found.map(each => ({ id: each.accountId, name: each.displayName }))].map(each => [each.id, each])).values()];
    return definition === undefined ? detail === null ? null : [] : definition.allowedValues;
  }, [definition, detail, field, found, people, sprints]);
  const label = words.trim().replace(/\s+/g, '-');
  const matches = (choices ?? []).filter(choice => choice.name.toLowerCase().includes(needle));
  const picked = (id: string) => field.values.some(value => value.id === id);
  const several = SEVERAL.has(field.control);
  const toggle = (choice: JiraChoice) => onChange(!several ? [{ id: choice.id, name: choice.name }] : picked(choice.id) ? field.values.filter(value => value.id !== choice.id) : [...field.values, { id: choice.id, name: choice.name }]);
  const addLabel = () => { if (label !== '' && !picked(label)) onChange([...field.values, { id: label, name: label }]); setWords(''); };
  const searched = people || field.control === 'LABELS' || (choices?.length ?? 0) > 8;
  const enter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (field.control === 'LABELS') addLabel();
    else if (matches.length > 0) toggle(matches[0]);
  };
  const empties = !field.required && !several && field.values.length > 0;
  return <>
    {searched && <label className="jira-field-menu__find">{field.control !== 'LABELS' && <Search size={14} aria-hidden="true" />}<input autoFocus type="text" aria-label={`Find ${fieldName(field).toLowerCase()}`} placeholder={people ? 'Find someone' : field.control === 'LABELS' ? 'Add a label' : 'Find'} value={words}
      onChange={event => setWords(event.target.value)} onKeyDown={enter} /></label>}
    <div className="jira-field-menu__choices">
      {matches.slice(0, FIRST_CHOICES).map(choice => <MenuItem key={choice.id} selected={picked(choice.id)} onPick={() => toggle(choice)}>
        {people ? <JiraAvatar person={person(choice.id, choice.name, detail, issue)} /> : field.id === 'priority' && <JiraPriorityMark name={choice.name} />}
        <span className="jira-cut">{choice.name}</span>{choice.note !== undefined && choice.note !== '' && !picked(choice.id) && <small>{choice.note}</small>}</MenuItem>)}
      {field.control === 'LABELS' && label !== '' && !picked(label) && <MenuItem onPick={addLabel}><span className="jira-cut">Add “{label}”</span></MenuItem>}
      {empties && needle === '' && <MenuItem onPick={() => onChange([])}><span className="jira-dim">{people ? 'No one' : field.control === 'SPRINT' ? 'Backlog' : 'None'}</span></MenuItem>}
      {choices === null ? <p className="jira-menu__empty">Loading…</p> : matches.length === 0 && field.control !== 'LABELS' && !(empties && needle === '') && <p className="jira-menu__empty">{error ?? (needle === '' ? 'Jira offers nothing to choose here.' : `Nothing matches “${words.trim()}”`)}</p>}
      {matches.length > FIRST_CHOICES && <p className="jira-menu__empty">{matches.length - FIRST_CHOICES} more: type to find them</p>}
    </div>
  </>;
}

/** How a sprint stands beside its name: when it ends, starts, or ended. */
export function sprintNote({ state, startDate, endDate }: JiraSprint, now = Date.now()): string {
  if (state === 'closed') return endDate === null ? 'closed' : `closed ${shortDate(endDate)}`;
  if (state === 'future') return startDate === null ? 'not started' : `starts ${shortDate(startDate)}`;
  if (endDate === null) return '';
  if (Date.parse(endDate) < now) return `ended ${shortDate(endDate)}`;
  const days = Math.round((new Date(endDate).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? 'ends today' : days === 1 ? 'ends tomorrow' : days < 7 ? `ends in ${days} days` : `ends ${shortDate(endDate)}`;
}

const PINS_KEY = 'shifting:jira-pins';
function savedPins(): Record<string, string[]> {
  try { const value: unknown = JSON.parse(localStorage.getItem(PINS_KEY) ?? '{}'); return typeof value === 'object' && value !== null ? value as Record<string, string[]> : {}; }
  catch { return {}; }
}

/** Every field of a ticket: the viewer's own first, the rest folded, and empty ones apart. */
export function JiraFields({ at, issue, lookedAt = null, disabled = false, whole = false }: {
  at: JiraLocation; issue: JiraIssue;
  /** When the viewer last looked, so what changed since is marked. */
  lookedAt?: string | null;
  disabled?: boolean;
  /** On the ticket's own page, with a search and the other fields open. */
  whole?: boolean;
}) {
  const store = useJiraTicketStates();
  const { detail, refused, clash, sending } = store.state(at);
  // Field ids belong to a site.
  const [pins, setPins] = useState<string[] | undefined>(() => savedPins()[at.cloudId]);
  const [words, setWords] = useState('');
  const [more, setMore] = useState(whole);
  const [empty, setEmpty] = useState(false);
  const all = detail?.fields.length ? detail.fields : [listedField(issue, 'assignee'), listedField(issue, 'priority')];
  // A field the viewer fills or clears stays in its part, or it would leave from under the pointer with its menu open.
  const places = useRef(new Map<string, { blank: boolean; changed: boolean }>());
  for (const field of all) {
    const place = places.current.get(field.id);
    if (sending.has(field.id) && place !== undefined) place.changed = true;
    else if (place?.changed !== true) places.current.set(field.id, { blank: field.values.length === 0, changed: false });
  }
  const isBlank = (field: JiraTicketField) => places.current.get(field.id)?.blank ?? field.values.length === 0;
  const needle = words.trim().toLowerCase();
  const matching = all.filter(field => fieldName(field).toLowerCase().includes(needle));
  const pinned = (field: JiraTicketField) => pins === undefined ? leads(field) : pins.includes(field.id);
  const order = (field: JiraTicketField) => pins === undefined ? leadOrder(field) : pins.indexOf(field.id);
  const first = matching.filter(pinned).sort((left, right) => order(left) - order(right));
  const others = matching.filter(field => !pinned(field) && !isBlank(field));
  const blank = matching.filter(field => !pinned(field) && isBlank(field));
  const pin = (field: JiraTicketField) => {
    const now = pins ?? all.filter(leads).sort((left, right) => leadOrder(left) - leadOrder(right)).map(each => each.id);
    const next = now.includes(field.id) ? now.filter(id => id !== field.id) : [...now, field.id];
    setPins(next);
    try { localStorage.setItem(PINS_KEY, JSON.stringify({ ...savedPins(), [at.cloudId]: next })); } catch { /* Optional view preference. */ }
  };
  const row = (field: JiraTicketField) => {
    const last = changesOf(field, detail?.changes ?? []).find(change => lookedAt !== null && Date.parse(change.at) > Date.parse(lookedAt));
    // Only while it still holds what they set.
    const fresh = last !== undefined && last.actor !== null && !store.state(at).sending.has(field.id);
    const isPinned = pinned(field);
    const theirs = clash?.field.id === field.id ? clash : null;
    const by = theirs === null ? null : changesOf(field, detail?.changes ?? [])[0]?.actor?.displayName ?? 'Someone';
    const named = (values: JiraChoice[]) => values.length === 0 ? 'nothing' : values.map(value => value.name).join(', ');
    return <div key={field.id} className="jira-field-row" data-field={field.id}>
      <span className="jira-field-row__name"><span className="jira-cut" title={field.name}>{fieldName(field)}</span>
        <button type="button" className="jira-field-row__pin" aria-pressed={isPinned} aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${fieldName(field)}`} title={isPinned ? 'Unpin' : 'Pin to the top'} onClick={() => pin(field)}>{isPinned ? <PinOff size={12} aria-hidden="true" /> : <Pin size={12} aria-hidden="true" />}</button></span>
      <JiraFieldControl at={at} issue={issue} field={field} disabled={disabled} was={fresh ? field.control === 'DATE' || last.from === null ? '' : last.from : null}
        hint={fresh ? `${last.actor?.displayName ?? 'Someone'} changed it ${shortDate(last.at)}` : null} />
      {theirs !== null && !sameChoices(theirs.theirs, theirs.mine) && <div className="jira-field-row__note" role="alert"><p>{by} set {named(theirs.theirs)} meanwhile. You picked {named(theirs.mine)}.</p>
        <Button variant="outline" size="sm" type="button" onClick={() => store.settle(at, false)}>Keep {named(theirs.theirs)}</Button><Button variant="ghost" size="sm" type="button" onClick={() => store.settle(at, true)}>Use {named(theirs.mine)}</Button></div>}
      {refused[field.id] !== undefined && <div className="jira-field-row__note is-error" role="alert"><p>Jira said no: {refused[field.id]}</p>
        <Button variant="ghost" size="icon-sm" type="button" aria-label="Dismiss" title="Dismiss" onClick={() => store.forgive(at, field.id)}><X aria-hidden="true" /></Button></div>}
    </div>;
  };
  const fold = (label: string, open: boolean, toggle: () => void) => <button type="button" className="jira-fold" aria-expanded={open} onClick={toggle}><ChevronDown size={14} className={open ? undefined : 'is-folded'} aria-hidden="true" />{label}</button>;
  return <section className="jira-field-list" aria-label="Fields">
    {whole && all.length > 8 && <label className="jira-field-list__find"><Search size={14} aria-hidden="true" /><input type="search" aria-label="Find a field" placeholder="Find a field" value={words} onChange={event => setWords(event.target.value)} /></label>}
    {first.map(row)}
    {others.length > 0 && <>{needle === '' && fold(`${others.length} more field${others.length === 1 ? '' : 's'}`, more, () => setMore(!more))}{(more || needle !== '') && others.map(row)}</>}
    {blank.length > 0 && <>{needle === '' && fold(`${blank.length} empty field${blank.length === 1 ? '' : 's'}`, empty, () => setEmpty(!empty))}{(empty || needle !== '') && blank.map(row)}</>}
    {needle !== '' && matching.length === 0 && <p className="jira-menu__empty">No field matches “{words.trim()}”</p>}
  </section>;
}
