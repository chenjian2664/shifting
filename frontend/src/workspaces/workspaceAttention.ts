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

import { useEffect, useMemo, useRef, useState } from 'react';
import { linkTasks, type TaskAttention } from '../agents/attention';
import { pushedRows } from '../attentionUpdates';
import { useJiraAttention } from '../jira/attention';
import { getCached, setCached } from '../dataCache';
import { errorMessage } from '../errorMessage';
import {
  ATTENTION_SEED,
  ISSUE_ATTENTION_REFRESH_MS,
  issueAttentionItems,
  attentionCandidates,
  saveHandled,
  type AttentionItem,
  type Handled,
} from '../home/attention';
import { heldAttentionPrs } from '../home/attentionPrs';
import { useHandled } from '../home/useHandled';
import type { PullRequestDto, WorkspaceHostingAttentionDto } from '../types';
import { ISSUE_DEVELOPMENT_CHANGED } from './issueDevelopment';

export type WorkspaceAttention = {
  candidates: AttentionItem[];
  handled: Handled;
  applyHandled: (handled: Handled) => void;
  /** What of it was read at least once. Until then that nothing is there says nothing. */
  known: { pulls: boolean; issues: boolean };
  /** What could not be read and why, said only until it was read once. */
  error: string | null;
  read: () => Promise<void>;
  login: string | null;
  /** Whether Jira is connected, so a Home without it offers no Jira tab. */
  jiraConnected: boolean;
};

/** Whether it was read once: not yet, or why it could not be. */
type Read = boolean | string;
const unlessKnown = (failure: unknown) => (read: Read): Read => read === true || errorMessage(failure);

/**
 * The workspace's slice of what Home lists: pull requests and issues of its monitored repository,
 * Jira tickets assigned to the workspace, and its tasks. Read once for the whole workspace, so its
 * Home and its Epics agree on what needs you.
 */
export function useWorkspaceAttention(workspaceId: string, repository: string, tasks: TaskAttention): WorkspaceAttention {
  // Opening a workspace again paints the last reads any Home made; the mount still re-reads them.
  const cacheKey = `workspace-attention:${workspaceId}`;
  const [prs, setPrs] = useState<PullRequestDto[]>(() => getCached<WorkspaceHostingAttentionDto>(cacheKey)?.pullRequests ?? []);
  const [login, setLogin] = useState<string | null>(() => getCached<WorkspaceHostingAttentionDto>(cacheKey)?.login ?? null);
  const [issues, setIssues] = useState<AttentionItem[]>(
    () => (getCached<AttentionItem[]>(ATTENTION_SEED.issues) ?? []).filter(item => item.workspaceId === workspaceId));
  const handled = useHandled();
  const [pullsRead, setPullsRead] = useState<Read>(() => getCached(cacheKey) !== undefined);
  // Home's list and another workspace's page keep theirs in the same place, so without one of this workspace it says nothing of it.
  const [issuesRead, setIssuesRead] = useState<Read>(() => issues.length > 0);
  const readPulls = useRef(async () => {});
  const readIssues = useRef(async () => {});
  // Only a ticket explicitly assigned to this workspace belongs to it; project names are never matched.
  const jira = useJiraAttention();
  const tickets = useMemo(() => jira.items.filter(item => item.jira?.workspace?.id === workspaceId), [jira.items, workspaceId]);
  useEffect(() => {
    let active = true;
    let request = 0;
    const read = readPulls.current = async () => {
      const current = ++request;
      try {
        const snapshot = await window.bridge.fetchWorkspaceHostingAttention(workspaceId);
        if (!active || current !== request) return;
        setCached(cacheKey, snapshot);
        setPrs(snapshot.pullRequests);
        setLogin(snapshot.login);
        setPullsRead(true);
      }
      catch (failure) { if (active && current === request) setPullsRead(unlessKnown(failure)); }
    };
    const reload = () => { void read(); };
    const repo = repository.toLowerCase();
    const pushed = pushedRows(pr => pr.repo.toLowerCase() === repo, heldAttentionPrs());
    const updated = (event: Event) => { if (pushed(event).changed) reload(); };
    reload();
    const stopSync = window.bridge.onPullRequestsSynced(reload);
    window.addEventListener('shifting:pr-attention-updated', updated);
    window.addEventListener('shifting:pr-monitor-changed', reload);
    return () => {
      active = false;
      stopSync();
      window.removeEventListener('shifting:pr-attention-updated', updated);
      window.removeEventListener('shifting:pr-monitor-changed', reload);
    };
  }, [cacheKey, repository, workspaceId]);
  useEffect(() => {
    if (!login) return;
    let active = true;
    let request = 0;
    let etag: string | null = null;
    const reload = readIssues.current = async () => {
      const current = ++request;
      try {
        const read = await window.bridge.fetchWorkspaceIssueAttention(workspaceId, etag);
        if (!active || current !== request) return;
        setIssuesRead(true);
        if (read.snapshot === null) return;
        etag = read.etag;
        const assigned = issueAttentionItems(read.snapshot, workspaceId, login);
        setCached(ATTENTION_SEED.issues, (getCached<AttentionItem[]>(ATTENTION_SEED.issues) ?? [])
          .filter(item => item.workspaceId !== workspaceId).concat(assigned));
        setIssues(assigned);
      }
      catch (failure) { if (active && current === request) setIssuesRead(unlessKnown(failure)); }
    };
    const changed = () => { etag = null; void reload(); };
    void reload();
    // Its own clock: pull request updates are sent only when a row changes, and say nothing about issues.
    const timer = window.setInterval(() => { if (!document.hidden) void reload(); }, ISSUE_ATTENTION_REFRESH_MS);
    window.addEventListener(ISSUE_DEVELOPMENT_CHANGED, changed);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener(ISSUE_DEVELOPMENT_CHANGED, changed);
    };
  }, [login, workspaceId]);
  const candidates = useMemo(() => linkTasks(attentionCandidates(
    prs.filter(pr => pr.repo.toLowerCase() === repository.toLowerCase()), issues.concat(tickets, tasks.items), login).map(item => item.pr === null ? item : { ...item, workspaceId }), tasks.tasks),
  [issues, login, prs, repository, tasks.items, tasks.tasks, tickets, workspaceId]);
  const error = typeof pullsRead === 'string' ? `Couldn’t load your pull requests. ${pullsRead}`
    : typeof issuesRead === 'string' ? `Couldn’t load your issues. ${issuesRead}` : jira.connected ? jira.error : null;
  // The same store as Home, so acknowledging here clears the row there too.
  return { candidates, handled, applyHandled: saveHandled, error, login, jiraConnected: jira.connected,
    // Whose issues to ask for comes with the pull requests. Tickets count among them.
    known: { pulls: pullsRead === true, issues: (issuesRead === true || pullsRead === true && !login) && jira.known },
    read: async () => { await Promise.all([readPulls.current(), readIssues.current(), jira.read()]); } };
}
