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

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { notifyJiraChanged, type JiraBridge, type JiraChoice, type JiraIssue, type JiraIssueDetail, type JiraLocation, type JiraStatus, type JiraTicketField, type JiraUser } from '../contracts';
import { useJiraHost, type JiraHost } from './host';

type Transition = JiraIssueDetail['transitions'][number];
/** Someone else changed the same field first; the viewer chooses whose value stays. */
export type JiraClash = { field: JiraTicketField; theirs: JiraChoice[]; mine: JiraChoice[] };
export type JiraSending = {
  key: string;
  body: string;
  parentId: string | null;
  at: string;
  /** Why Jira does not have it; null while it is on its way. */
  error: string | null;
};
export type JiraTicketState = {
  /** The ticket as Jira last told it, with what the viewer just changed already in it. */
  detail: JiraIssueDetail | null;
  /** The first read of this ticket is still on its way. */
  loading: boolean;
  /** Why it could not be read, or not again; what is known of it stays. */
  error: string | null;
  /** The fields on their way to Jira, and those that just arrived. */
  sending: ReadonlySet<string>;
  saved: ReadonlySet<string>;
  /** Why Jira refused a field's last change; it holds its old value again. */
  refused: Readonly<Record<string, string>>;
  clash: JiraClash | null;
  comments: readonly JiraSending[];
  /** When the viewer had last looked before they opened it now; null until that is known. */
  lookedAt: string | null;
};
export type JiraNote = { key: number; text: string; undo: (() => void) | null };

/** A change shown at once and sent after the ones before it. `put` writes it into the ticket as Jira last told it. */
type Waiting = { id: number; field: string; put: (detail: JiraIssueDetail) => JiraIssueDetail };
type Held = { state: JiraTicketState; base: JiraIssueDetail | null; waiting: Waiting[]; turn: Promise<void>; reads: number; reading: number; looked: number };

const NOTHING: JiraTicketState = { detail: null, loading: false, error: null, sending: new Set(), saved: new Set(), refused: {}, clash: null, comments: [], lookedAt: null };
export const STATUS = 'status';
const SAVED_MS = 2000;
const SAME_LOOK_MS = 30 * 60 * 1000;
const reason = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '');
/** How the backend says a ticket is not as the viewer saw it. */
const moved = (cause: unknown) => /ticket changed in Jira/i.test(reason(cause));
export const sameChoices = (left: JiraChoice[], right: JiraChoice[]) => left.map(each => each.id).sort().join('\n') === right.map(each => each.id).sort().join('\n');
const keyOf = (at: { cloudId: string; issueId: string }) => `${at.cloudId}/${at.issueId}`;

export const isPoints = (field: JiraTicketField) => /^story point(s| estimate)$/i.test(field.name);
/** A field as a view calls it. */
export const fieldName = (field: JiraTicketField) => isPoints(field) ? 'Points' : field.name;

/** The ticket with one field holding other values, wherever the ticket keeps that field. */
export function withField(detail: JiraIssueDetail, id: string, values: JiraChoice[]): JiraIssueDetail {
  const person = (each: JiraChoice): JiraUser => detail.assignees.find(one => one.accountId === each.id) ?? { accountId: each.id, displayName: each.name, avatarUrl: null };
  const [first] = values;
  const issue: Partial<JiraIssue> = id === 'priority' ? { priority: first ?? null } : id === 'assignee' ? { assignee: first === undefined ? null : person(first) }
    : id === 'duedate' ? { dueDate: first?.id ?? null } : id === 'labels' ? { labels: values.map(each => each.id) } : id === 'summary' && first !== undefined ? { title: first.id } : {};
  return { ...detail, issue: { ...detail.issue, ...issue }, fields: detail.fields.map(field => field.id === id ? { ...field, values } : field) };
}

/** What a field's values are sent as: one id, several, or nothing. */
function sent({ control }: JiraTicketField, values: JiraChoice[]): unknown {
  return control === 'PEOPLE' || control === 'CHOICES' || control === 'LABELS' ? values.map(each => each.id) : values[0]?.id ?? null;
}

/**
 * Every open view of a ticket reads it here, so a change made in the list shows in the details at once. Changes to one ticket go to Jira one
 * after another, each over the version the one before left.
 */
export class JiraTicketStore {
  private readonly tickets = new Map<string, Held>();
  /** Tickets a list showed: a page opened from it starts with what the list knew. */
  private readonly listed = new Map<string, JiraIssue>();
  private readonly listeners = new Set<() => void>();
  private ids = 0;
  private shownNote: JiraNote | null = null;

  constructor(private readonly bridge: JiraBridge, private readonly acted: JiraHost['acted']) {}

  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  readonly note = (): JiraNote | null => this.shownNote;
  readonly state = (at: JiraLocation): JiraTicketState => this.tickets.get(keyOf(at))?.state ?? NOTHING;

  /** A listed ticket with what its open view, or a change on its way, knows better. */
  readonly issue = (issue: JiraIssue): JiraIssue => {
    const held = this.tickets.get(`${issue.cloudId}/${issue.id}`);
    const known = held?.state.detail?.issue;
    return known !== undefined && (held?.waiting.length !== 0 || Date.parse(known.updatedAt) >= Date.parse(issue.updatedAt)) ? known : issue;
  };

  know(issues: readonly JiraIssue[]): void { issues.forEach(issue => this.listed.set(`${issue.cloudId}/${issue.id}`, issue)); }

  readonly known = (at: JiraLocation): JiraIssue | null => this.state(at).detail?.issue ?? this.listed.get(keyOf(at)) ?? null;

  dismissNote(key?: number): void {
    if (key !== undefined && this.shownNote?.key !== key) return;
    this.shownNote = null;
    this.tell();
  }

  /**
   * Shows what is saved at once, then the ticket as Jira has it now. A view that opens forgets why an earlier read failed, and asking `again` keeps the
   * reason until the answer. A `poll` fails in silence over a ticket that is there.
   */
  async read(at: JiraLocation, on: 'open' | 'again' | 'poll' = 'open'): Promise<void> {
    const held = this.held(at);
    const turn = ++held.reads;
    held.reading += 1;
    if (on === 'open') this.set(held, { error: null });
    if (held.base === null) {
      this.set(held, { loading: true });
      void this.bridge.getJiraIssue(at).then(saved => {
        if (held.base !== null) return;
        if (saved.fetchedAt !== null) { this.take(held, saved); return; }
        // Only a list ever read it, so its details are not empty but unknown.
        this.know([saved.issue]);
        this.tell();
      }).catch(() => { /* Never opened here before. */ });
    }
    try {
      const fresh = await this.bridge.getJiraIssue(at, true, on === 'poll' || undefined);
      // A change made meanwhile answers with a newer ticket than this read. Where nothing is there yet, the first answer shows.
      if (held.base === null || turn === held.reads && held.waiting.length === 0) this.take(held, fresh);
    }
    catch (cause) { if (held.base === null ? held.reading === 1 : on !== 'poll' && turn === held.reads) this.set(held, { error: reason(cause) }); }
    finally { held.reading -= 1; this.set(held, { loading: held.base === null && held.reading > 0 }); }
  }

  /**
   * The viewer opened the ticket, which counts every time. Going from the list to its page is still the same look, though: what was new when
   * it began stays marked.
   */
  async look(at: JiraLocation): Promise<void> {
    const held = this.held(at);
    const again = Date.now() - held.looked < SAME_LOOK_MS;
    if (!again) held.looked = Date.now();
    const [before] = await this.bridge.markJiraSeen({ connectionId: at.connectionId, cloudId: at.cloudId }, [at.issueId]).catch(() => []);
    if (!again) this.set(held, { lookedAt: before?.lookedAt ?? null });
  }

  /** Changes made elsewhere, such as in a dialog that saves itself. */
  replace(detail: JiraIssueDetail): void {
    const held = this.held({ connectionId: detail.issue.connectionId, cloudId: detail.issue.cloudId, issueId: detail.issue.id });
    this.wrote(held, detail);
    notifyJiraChanged();
  }

  change(at: JiraLocation, field: JiraTicketField, values: JiraChoice[]): void {
    const held = this.held(at);
    const before = held.state.detail?.fields.find(each => each.id === field.id)?.values ?? field.values;
    if (sameChoices(before, values)) return;
    const said = values.map(each => each.name).join(', ');
    this.put(at, field.id, detail => withField(detail, field.id, values), async version => {
      const write = (seen: string) => field.control === 'SPRINT' ? this.bridge.moveJiraIssue(at, values.length === 0 ? null : Number(values[0].id), seen)
        : this.bridge.updateJiraIssue(at, { [field.id]: sent(field, values) }, seen);
      try { return await write(version); }
      catch (cause) {
        if (!moved(cause)) throw cause;
        // Someone touched the ticket. Only a change to this same field is worth asking about.
        const now = await this.bridge.getJiraIssue(at, true);
        const theirs = now.fields.find(each => each.id === field.id)?.values ?? [];
        if (sameChoices(theirs, before) || sameChoices(theirs, values)) return write(now.issue.updatedAt);
        this.set(held, { clash: { field, theirs, mine: values } });
        return now;
      }
    });
    this.say(`${this.name(held)}: ${fieldName(field).toLowerCase()} is now ${said === '' ? 'empty' : said}`, () => this.change(at, field, before));
  }

  /** Whose value stays, once two people changed one field. */
  settle(at: JiraLocation, mine: boolean): void {
    const held = this.held(at);
    const { clash } = held.state;
    this.set(held, { clash: null });
    if (mine && clash !== null) this.change(at, clash.field, clash.mine);
  }

  move(at: JiraLocation, transition: Transition, fields: Record<string, unknown>): void {
    const held = this.held(at);
    const from = held.state.detail?.issue.status;
    const { key } = this.put(at, STATUS, detail => ({ ...detail, issue: { ...detail.issue, status: transition.to } }), async version => {
      const write = (seen: string) => this.bridge.transitionJiraIssue(at, transition.id, fields, seen);
      const done = await write(version).catch(async (cause: unknown) => {
        if (!moved(cause)) throw cause;
        const now = await this.bridge.getJiraIssue(at, true);
        // The same move may be gone when someone else moved the ticket first.
        if (now.issue.status.id !== from?.id) throw new Error(`${now.issue.key} was moved to ${now.issue.status.name} meanwhile.`);
        return write(now.issue.updatedAt);
      });
      const back = done.transitions.find(each => each.to.id === from?.id && !each.fields.some(field => field.required));
      if (back !== undefined && this.shownNote?.key === key) { this.shownNote = { ...this.shownNote, undo: () => this.move(at, back, {}) }; this.tell(); }
      return done;
    });
    // Whether Jira offers a way back is only known once the ticket is there.
    this.shownNote = { key, text: `${this.name(held)} is now ${transition.to.name}`, undo: null };
    this.tell();
  }

  /** Runs one of the ticket's own actions, such as linking another ticket, after what is already on its way. */
  async act(at: JiraLocation, action: () => Promise<JiraIssueDetail>): Promise<void> {
    const held = this.held(at);
    const run = held.turn.then(async () => {
      held.reads += 1;
      const detail = await action();
      this.wrote(held, detail);
      this.acted('update', detail.issue);
      notifyJiraChanged();
    });
    held.turn = run.catch(() => {});
    await run.catch((cause: unknown) => { throw new Error(reason(cause)); });
  }

  comment(at: JiraLocation, body: string, parentId: string | null, mentions: Record<string, string>, key: string = crypto.randomUUID()): void {
    const held = this.held(at);
    const others = held.state.comments.filter(each => each.key !== key);
    this.set(held, { comments: [...others, { key, body, parentId, at: new Date().toISOString(), error: null }] });
    const run = held.turn.then(async () => {
      // The key names this send in Jira's cache, so trying again never posts it twice.
      const detail = await this.bridge.commentJiraIssue(at, body, key, parentId ?? undefined, mentions);
      this.wrote(held, detail);
      this.discard(at, key);
      this.acted('comment', detail.issue);
      notifyJiraChanged();
    });
    held.turn = run.catch((cause: unknown) => { this.set(held, { comments: held.state.comments.map(each => each.key === key ? { ...each, error: reason(cause) } : each) }); });
  }

  discard(at: JiraLocation, key: string): void {
    const held = this.held(at);
    this.set(held, { comments: held.state.comments.filter(each => each.key !== key) });
  }

  forgive(at: JiraLocation, field: string): void {
    const held = this.held(at);
    const { [field]: _gone, ...refused } = held.state.refused;
    this.set(held, { refused });
  }

  private put(at: JiraLocation, field: string, put: Waiting['put'], write: (version: string) => Promise<JiraIssueDetail>): { key: number } {
    const held = this.held(at);
    const id = ++this.ids;
    held.waiting = [...held.waiting, { id, field, put }];
    held.reads += 1;
    const { [field]: _again, ...refused } = held.state.refused;
    this.set(held, { refused, clash: null });
    this.draw(held);
    held.turn = held.turn.then(async () => {
      try {
        if (held.base === null) held.base = await this.bridge.getJiraIssue(at, true);
        const detail = await write(held.base.issue.updatedAt);
        held.waiting = held.waiting.filter(each => each.id !== id);
        this.wrote(held, detail);
        if (held.state.clash?.field.id === field) {
          // Nothing was saved: the viewer is asked whose value stays.
          if (this.shownNote?.key === id) { this.shownNote = null; this.tell(); }
          return;
        }
        this.acted('update', detail.issue);
        this.set(held, { saved: new Set([...held.state.saved, field]) });
        setTimeout(() => this.set(held, { saved: new Set([...held.state.saved].filter(each => each !== field)) }), SAVED_MS);
      }
      catch (cause) {
        held.waiting = held.waiting.filter(each => each.id !== id);
        if (this.shownNote?.key === id) this.shownNote = null;
        this.set(held, { refused: { ...held.state.refused, [field]: reason(cause) } });
        this.draw(held);
      }
      notifyJiraChanged();
    });
    return { key: id };
  }

  private say(text: string, undo: () => void): void {
    this.shownNote = { key: this.ids, text, undo };
    this.tell();
  }

  private name(held: Held): string { return held.state.detail?.issue.key ?? 'The ticket'; }

  private held(at: JiraLocation): Held {
    const key = keyOf(at);
    const known = this.tickets.get(key);
    if (known !== undefined) return known;
    const held: Held = { state: NOTHING, base: null, waiting: [], turn: Promise.resolve(), reads: 0, reading: 0, looked: 0 };
    this.tickets.set(key, held);
    return held;
  }

  /** What a change left behind. A read that began before it was there answers with an older ticket. */
  private wrote(held: Held, detail: JiraIssueDetail): void {
    held.reads += 1;
    this.take(held, detail);
  }

  private take(held: Held, detail: JiraIssueDetail): void {
    held.base = detail;
    this.set(held, { error: null });
    this.draw(held);
  }

  private draw(held: Held): void {
    this.set(held, { detail: held.base === null ? null : held.waiting.reduce((detail, each) => each.put(detail), held.base), sending: new Set(held.waiting.map(each => each.field)) });
  }

  private set(held: Held, change: Partial<JiraTicketState>): void {
    held.state = { ...held.state, ...change };
    this.tell();
  }

  private tell(): void { this.listeners.forEach(listener => listener()); }
}

const stores = new WeakMap<JiraBridge, JiraTicketStore>();
export function useJiraStore(): JiraTicketStore {
  const { bridge, acted } = useJiraHost();
  return useMemo(() => {
    const known = stores.get(bridge) ?? new JiraTicketStore(bridge, acted);
    stores.set(bridge, known);
    return known;
  }, [acted, bridge]);
}

/** What the viewer's last change did, for the message that can undo it. */
export function useJiraNote(): { note: JiraNote | null; dismiss: () => void } {
  const store = useJiraStore();
  const note = useSyncExternalStore(store.subscribe, store.note, store.note);
  return { note, dismiss: () => { if (note !== null) store.dismissNote(note.key); } };
}

/** Redraws whenever any ticket's state changes, for a list that shows many. */
export function useJiraTicketStates(): JiraTicketStore {
  const store = useJiraStore();
  const version = useRef(0);
  useSyncExternalStore(useCallback(listener => store.subscribe(() => { version.current += 1; listener(); }), [store]), () => version.current, () => version.current);
  return store;
}

/** One ticket, read when it opens and again each minute while it shows. */
export function useJiraTicket(location: JiraLocation): JiraTicketState & { store: JiraTicketStore; location: JiraLocation } {
  const store = useJiraStore();
  const covered = useJiraHost().useCovered();
  const { connectionId, cloudId, issueId } = location;
  const at = useMemo(() => ({ connectionId, cloudId, issueId }), [connectionId, cloudId, issueId]);
  const snapshot = () => store.state(at);
  const state = useSyncExternalStore(store.subscribe, snapshot, snapshot);
  useEffect(() => { void store.read(at); }, [store, at]);
  useEffect(() => {
    if (covered) return;
    const timer = window.setInterval(() => { if (!document.hidden) void store.read(at, 'poll'); }, 60_000);
    return () => window.clearInterval(timer);
  }, [at, covered, store]);
  return { ...state, store, location: at };
}

export type { Transition as JiraTransition, JiraStatus };
