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

import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../errorMessage';
import type { AttentionItem } from '../home/attention';
import { JIRA_CHANGED, anyJiraConnected, type JiraIssue } from './contracts';

const NO_ITEMS: AttentionItem[] = [];

export function jiraAttentionItems(issues: JiraIssue[]): AttentionItem[] {
  return issues.map(jiraAttentionItem);
}

export function jiraAttentionItem(issue: JiraIssue): AttentionItem {
  return {
    key: `jira:${issue.cloudId}:${issue.id}`, sourceKey: `jira:${issue.cloudId}:${issue.id}`, type: 'issue', kind: 'updated',
    jira: issue, reference: issue.key, repo: '', number: Number(issue.key.split('-').pop()) || 0,
    title: issue.title, author: issue.assignee?.displayName ?? null, authorAvatarUrl: issue.assignee?.avatarUrl ?? null,
    createdAt: null, updatedAt: issue.updatedAt, labels: issue.labels, pr: null, body: issue.body, commentCount: 0,
    workspaceId: null, workspaceName: 'Jira',
    canStartDevelopment: !issue.isEpic && !issue.hasChildren && (issue.task === null || issue.task.ended === true) && issue.status.category !== 'done', isEpic: issue.isEpic,
  };
}
/** The Jira tickets that need you, and whether Jira is connected at all, so a Home without it names no Jira. */
export function useJiraAttention(): {
  items: AttentionItem[];
  /** Whether none is missing: they were read once, or there is no Jira to read them from. */
  known: boolean;
  /** What could not be read and why, said only until it was read once. */
  error: string | null;
  read: () => Promise<void>;
  connected: boolean;
} {
  const [items, setItems] = useState<AttentionItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const request = useRef(0);
  const read = useCallback(async () => {
    const current = ++request.current;
    // Without an answer Jira stays unannounced; a bridge that cannot list connections has none.
    void Promise.resolve().then(() => window.bridge.listJiraConnections())
      .then(connections => { if (current === request.current) setConnected(anyJiraConnected(connections)); })
      .catch(() => {});
    try {
      const next = jiraAttentionItems(await window.bridge.listJiraAttention());
      if (current !== request.current) return;
      // Most reads find what is shown; a new list would re-render every list that draws Jira items.
      setItems(shown => JSON.stringify(shown) === JSON.stringify(next) ? shown : next);
      setError(null);
    }
    catch (failure) { if (current === request.current) setError(`Couldn’t load your Jira tickets. ${errorMessage(failure)}`); }
  }, []);
  useEffect(() => {
    const reload = () => { void read(); };
    reload();
    window.addEventListener(JIRA_CHANGED, reload);
    window.addEventListener('focus', reload);
    const timer = window.setInterval(() => { if (!document.hidden) reload(); }, 60_000);
    return () => { request.current += 1; window.removeEventListener(JIRA_CHANGED, reload); window.removeEventListener('focus', reload); window.clearInterval(timer); };
  }, [read]);
  return { items: items ?? NO_ITEMS, known: items !== null || error !== null && !connected, error: items === null ? error : null, read, connected };
}
