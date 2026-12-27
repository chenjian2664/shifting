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

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CreateWorkItem, EpicJoinDto, EpicRecordDto, WorkItemDecision, WorkItemDto, GoalItemDto } from '../workitems/contracts';
import { decideOnCurrent, GOALS_CHANGED } from '../workitems/changes';
import type { AttentionItem } from '../home/attention';
import type { JiraIssue } from '../jira/contracts';
import { pollVisible } from '../ide/pollVisible';
import type { Bridge, ItemStartChoice } from '../types';
import { workspaceRoute } from './model';
import { closeCards } from '../closeCards';
import { createListeners } from '../listeners';
import { errorMessage } from '../errorMessage';
import { useInOrder, useLoaded, type Known } from '../settings/saves';

export type EpicBridge = Pick<Bridge, 'joinEpic' | 'assignWorkItemEpic' | 'orderEpicWork' | 'removeFromEpic'>;
export type EpicRecordBridge = Pick<Bridge, 'getEpic' | 'refreshEpicChildren' | 'syncEpicChildren' | 'dismissEpicChildren' | 'concludeEpic' | 'listConcludedEpics'
  | 'proposeEpicWork' | 'acceptEpicProposal' | 'dismissEpicProposal'>;
/** How often an Epic is read again while its model proposes work; the read is local. */
const BREAKDOWN_POLL_MS = 1_000;
// Stable, so the record's reads run once per Epic rather than on every render.
const windowRecordBridge = (): EpicRecordBridge => window.bridge;

export type EpicItem = AttentionItem | WorkItemDto;

/** Local Epic identity stays stable when the item is published. */
export function localEpicId(itemId: string): string {
  return `LOCAL:${itemId}`;
}

/** The same for a Jira ticket; the cloud id's length keeps a cloud id with colons unambiguous. */
export function ticketEpicId(ticket: Pick<JiraIssue, 'cloudId' | 'id'>): string {
  return `JIRA:${ticket.cloudId.length}:${ticket.cloudId}:${ticket.id}`;
}

export function epicIdentity(item: EpicItem): string {
  if ('acceptanceCriteria' in item) return localEpicId(item.id);
  return item.jira ? ticketEpicId(item.jira) : item.epicId ?? '';
}

/** An Epic's work in the order the user gave it; equal places keep creation order. */
export function epicWork(items: WorkItemDto[], epicId: string): WorkItemDto[] {
  return items.filter((item) => item.epicId === epicId)
    .sort((left, right) => (left.epicRank ?? 0) - (right.epicRank ?? 0) || Date.parse(left.createdAt) - Date.parse(right.createdAt));
}

/** The workspace's goals and work read again, so every view of the work sees the change. */
function changed(workspaceId: string): void {
  window.dispatchEvent(new CustomEvent(GOALS_CHANGED, { detail: workspaceId }));
}

export async function joinEpic(workspaceId: string, epicId: string, reference: GoalItemDto, bridge: EpicBridge = window.bridge): Promise<EpicJoinDto> {
  const joined = await bridge.joinEpic(workspaceId, epicId, reference.kind, reference.key);
  changed(workspaceId);
  return joined;
}

/** New Local work that is an Epic from the start. */
export async function createLocalEpic(workspaceId: string, request: { id: string; title: string; description: string; context: string },
  bridge: Pick<Bridge, 'createLocalEpic'> = window.bridge): Promise<void> {
  await bridge.createLocalEpic(workspaceId, request);
  changed(workspaceId);
}

export async function assignWorkItemEpic(workspaceId: string, epicId: string, itemId: string, bridge: EpicBridge = window.bridge): Promise<EpicJoinDto> {
  const joined = await bridge.assignWorkItemEpic(workspaceId, itemId, epicId);
  changed(workspaceId);
  return joined;
}

export async function orderEpic(workspaceId: string, epicId: string, ids: string[], bridge: EpicBridge = window.bridge): Promise<void> {
  try { await bridge.orderEpicWork(workspaceId, epicId, ids); }
  // An order is refused when the work is not what it was any more, so the next one needs it read again.
  finally { changed(workspaceId); }
}

/**
 * An Epic's work in the order the user gives it, at once. Each order is saved after the one before and names all of the work, so the last one
 * counts: where that fails, the work goes back to the last order that was saved and `onFailed` hears why.
 */
export function useEpicOrder(work: WorkItemDto[], save: (ids: string[]) => Promise<void>, onFailed: (why: string) => void): {
  items: WorkItemDto[];
  give: (ids: string[]) => void;
  /** Once every order given so far is saved, or failed. */
  saved: () => Promise<void>;
} {
  const [given, setGiven] = useState<string[] | null>(null);
  const unsaved = useRef(0);
  /** The last order that was saved, until the work was read with it. */
  const kept = useRef<string[] | null>(null);
  const inOrder = useInOrder();
  const read = work.map((item) => item.id).join(' ');
  // What was read holds as soon as it says something new, unless an order is still on its way.
  useEffect(() => {
    if (unsaved.current > 0) return;
    kept.current = null;
    setGiven(null);
  }, [read]);
  const place = (item: WorkItemDto): number => {
    const at = given?.indexOf(item.id) ?? 0;
    return at < 0 ? work.length : at;
  };
  const give = (ids: string[]): void => {
    setGiven(ids);
    unsaved.current += 1;
    void inOrder(() => save(ids)).then(() => null, errorMessage).then((why) => {
      unsaved.current -= 1;
      if (why === null) kept.current = ids;
      if (why === null || unsaved.current > 0) return;
      setGiven(kept.current);
      onFailed(why);
    });
  };
  return { items: work.toSorted((left, right) => place(left) - place(right)), give, saved: () => inOrder(async () => {}) };
}

/**
 * An Epic's children: the last read at once, then a fresh read from its source each time the view opens, which stays quiet when it fails.
 * Sync makes the unsynced ones work; Not now hides them until another child appears.
 */
export function useEpicRecord(workspaceId: string, epicId: string, connectionId: string | null, bridge: () => EpicRecordBridge = windowRecordBridge): {
  record: EpicRecordDto | null;
  /** Why it could not be read; it counts only until it was. */
  unread: string | null;
  read: () => Promise<void>;
  sync: () => Promise<void>;
  dismiss: () => Promise<void>;
  conclude: (outcome: string) => Promise<void>;
  propose: () => Promise<void>;
  acceptProposals: (ids: string[]) => Promise<void>;
  dismissProposals: (ids: string[]) => Promise<void>;
} {
  const [record, setRecord] = useState<EpicRecordDto | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const again = useRef(async () => {});
  useEffect(() => {
    let active = true;
    let refreshed = false;
    const read = again.current = async (): Promise<void> => {
      void Promise.resolve().then(() => bridge().refreshEpicChildren(workspaceId, epicId, connectionId))
        .then((fresh) => { refreshed = true; if (active) setRecord(fresh); }, () => {});
      try {
        const kept = await bridge().getEpic(workspaceId, epicId);
        if (active && !refreshed) setRecord(kept);
      }
      catch (failure) { if (active) setUnread(errorMessage(failure)); }
    };
    void read();
    return () => { active = false; };
  }, [bridge, connectionId, epicId, workspaceId]);
  const sync = useCallback(async () => {
    setRecord(await bridge().syncEpicChildren(workspaceId, epicId));
    changed(workspaceId);
  }, [bridge, epicId, workspaceId]);
  const dismiss = useCallback(async () => { setRecord(await bridge().dismissEpicChildren(workspaceId, epicId)); }, [bridge, epicId, workspaceId]);
  const conclude = useCallback(async (outcome: string) => {
    setRecord(await bridge().concludeEpic(workspaceId, epicId, outcome));
    changed(workspaceId);
  }, [bridge, epicId, workspaceId]);
  const breakingDown = record?.breakingDown === true;
  useEffect(() => {
    if (!breakingDown) return;
    let active = true;
    const timer = window.setInterval(() => {
      void Promise.resolve().then(() => bridge().getEpic(workspaceId, epicId)).then((read) => { if (active) setRecord(read); }, () => {});
    }, BREAKDOWN_POLL_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [breakingDown, bridge, epicId, workspaceId]);
  const propose = useCallback(async () => { setRecord(await bridge().proposeEpicWork(workspaceId, epicId, connectionId)); }, [bridge, connectionId, epicId, workspaceId]);
  /** One after another, since each answer is the record the next one changes. They go together, also when a later one fails. */
  const settle = async (ids: string[], answer: (id: string) => Promise<EpicRecordDto>): Promise<void> => {
    let settled: EpicRecordDto | null = null;
    try { for (const id of ids) settled = await answer(id); }
    finally { if (settled !== null) setRecord(settled); }
  };
  const acceptProposals = async (ids: string[]): Promise<void> => {
    try { await settle(ids, (id) => bridge().acceptEpicProposal(workspaceId, epicId, id)); }
    finally { changed(workspaceId); }
  };
  const dismissProposals = (ids: string[]): Promise<void> => settle(ids, (id) => bridge().dismissEpicProposal(workspaceId, epicId, id));
  return { record, unread, read: () => again.current(), sync, dismiss, conclude, propose, acceptProposals, dismissProposals };
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The workspace's concluded Epics, which the drawer leaves out: read again when its work changes or another Epic is marked. A bridge
 * without the read concludes none.
 */
export function useConcludedEpics(workspaceId: string, marked: string, bridge: () => EpicRecordBridge = windowRecordBridge): ReadonlySet<string> {
  const [concluded, setConcluded] = useState<ReadonlySet<string>>(NONE);
  useEffect(() => {
    let active = true;
    const read = (): void => {
      void Promise.resolve().then(() => bridge().listConcludedEpics(workspaceId)).then((ids) => { if (active) setConcluded(new Set(ids)); }, () => {});
    };
    const onChange = (event: Event): void => { if ((event as CustomEvent<string>).detail === workspaceId) read(); };
    read();
    window.addEventListener(GOALS_CHANGED, onChange);
    return () => { active = false; window.removeEventListener(GOALS_CHANGED, onChange); };
  }, [bridge, marked, workspaceId]);
  return concluded;
}

export async function removeFromEpic(workspaceId: string, itemId: string, bridge: EpicBridge = window.bridge): Promise<void> {
  await bridge.removeFromEpic(workspaceId, itemId);
  changed(workspaceId);
}

type WorkBridge = Pick<Bridge, 'listWorkItems' | 'createWorkItem' | 'decideWorkItem' | 'searchGoalCandidates'>;
const windowWorkBridge = (): WorkBridge => window.bridge;
// As often as Goals read their work, so an Epic's issue shows the same work wherever it is open.
const WORK_POLL_MS = 15_000;

/** The workspace's work items for an Epic's issue or ticket, read again whenever a view changes them; null reads nothing. */
export function useWorkItems(workspaceId: string | null, bridge: () => WorkBridge = windowWorkBridge): Known<WorkItemDto[]> {
  // Kept with its workspace, since one page may go from an Epic to one of another workspace. The poll makes the first read too, once the window shows.
  const { value, error, read } = useLoaded(async () => ({ workspaceId, items: workspaceId === null ? [] : await bridge().listWorkItems(workspaceId) }), false);
  useEffect(() => {
    if (workspaceId === null) return;
    const onChange = (event: Event): void => { if ((event as CustomEvent<string>).detail === workspaceId) void read(); };
    window.addEventListener(GOALS_CHANGED, onChange);
    const stop = pollVisible(read, WORK_POLL_MS);
    return () => { window.removeEventListener(GOALS_CHANGED, onChange); stop(); };
  }, [read, workspaceId]);
  return { value: value?.workspaceId === workspaceId ? value.items : null, error, read };
}

/** The Work tab's changes to the workspace's work, each announced so every view of the work reads it again. */
export function useEpicGoals(workspaceId: string, bridge: () => WorkBridge = windowWorkBridge): {
  createWork: (request: CreateWorkItem) => Promise<WorkItemDto>;
  decideWork: (item: WorkItemDto, command: WorkItemDecision) => Promise<WorkItemDto>;
  search: (query: string) => Promise<GoalItemDto[]>;
} {
  // Kept the same across renders, so an open search is not repeated each time the work refreshes.
  return useMemo(() => ({
    createWork: (request) => bridge().createWorkItem(workspaceId, request).then((item) => { changed(workspaceId); return item; }),
    // A receipt landing while the user decides only moves the revision; the decision goes again at the current one.
    decideWork: (item, command) => decideOnCurrent(bridge(), workspaceId, item, command).then((decided) => { changed(workspaceId); return decided; }),
    search: (query) => bridge().searchGoalCandidates(workspaceId, query),
  }), [bridge, workspaceId]);
}

/**
 * What the workspace on screen lends an Epic's Work tab wherever its issue or ticket opens: what needs the user, the names of its Epics and
 * its repository. A workspace that is not on screen lends nothing.
 */
export type EpicLend = { needsYou: ReadonlySet<string>; epicTitles: ReadonlyMap<string, string>; repository: string | null };
const NO_LEND: EpicLend = { needsYou: new Set(), epicTitles: new Map(), repository: null };
const lends = new Map<string, EpicLend>();
const { subscribe: subscribeLends, notify: notifyLends } = createListeners();

export function lendEpicWorkspace(workspaceId: string, lend: EpicLend | null): void {
  if (lend === null) lends.delete(workspaceId);
  else lends.set(workspaceId, lend);
  notifyLends();
}

export function useEpicLend(workspaceId: string): EpicLend {
  return useSyncExternalStore(subscribeLends, () => lends.get(workspaceId) ?? NO_LEND);
}

/**
 * Work a Work tab starts: through its issue's composer, or the task composer for work without an issue or ticket. `send` starts the task
 * at once with that message; without it the composer waits for the user to review and send.
 */
export type EpicStart = { workspaceId: string; send?: boolean; launch?: ItemStartChoice } & ({ issue: number; instruction?: string; replaces?: string } | { itemId: string; draft: string });
export const EPIC_START = 'shifting:epic-start';
let waitingStart: EpicStart | null = null;

/** Hands the start to its workspace's page; when another page is on screen, the workspace opens and takes it there. */
export function startEpicWork(start: EpicStart): void {
  closeCards(() => {
    waitingStart = start;
    window.dispatchEvent(new CustomEvent(EPIC_START));
    if (waitingStart !== null) window.location.hash = workspaceRoute(start.workspaceId);
  });
}

/** The start waiting for this workspace, taken once. */
export function takeEpicStart(workspaceId: string): EpicStart | null {
  if (waitingStart?.workspaceId !== workspaceId) return null;
  const start = waitingStart;
  waitingStart = null;
  return start;
}
