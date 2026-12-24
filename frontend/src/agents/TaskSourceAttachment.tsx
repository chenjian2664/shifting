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

import { JiraIcon } from '@shifting/jira/renderer';
import { Button } from '@shifting/ui/slate';
import { CircleDot, ExternalLink, ListTodo, RefreshCw } from 'lucide-react';
import type { ComponentProps } from 'react';
import { zoomReference } from '../githubReference';
import type { JiraTaskSource } from '../jira/contracts';
import MarkdownBody from '../pulls/MarkdownBody';
import { previewMarkdown, type ReferenceCardItem } from '../ReferenceCard';
import type { AgentIssueSourceDto } from '../types';
import { TaskPill } from './TaskPill';
import type { TaskWorkItem } from './WorkItemPrompt';

type IssueContext = Pick<AgentIssueSourceDto, 'number' | 'repo' | 'title' | 'body' | 'url'>;
type TicketContext = Pick<JiraTaskSource, 'connectionId' | 'cloudId' | 'issueId' | 'key' | 'title' | 'body' | 'url'>;

/** What the task was started from, one press away beside the draft; its title gives way before its key does. */
export function TaskSourceAttachment({ workspaceId, repository, issue, jira, workItem, onRefresh, refreshing }: {
  workspaceId: string;
  /** The task's own repository, whose issues need no repository name. */
  repository?: string | null;
  issue?: IssueContext | null;
  jira?: TicketContext | null;
  workItem: TaskWorkItem | null;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  if (issue) {
    const { repo, number, title, body, url } = issue;
    return <>
      <TaskPill className="agt-issue-attachment" aria-label={`Open issue: ${repo}#${number}`} onClick={() => zoomReference({ kind: 'issue', workspaceId, repo, number })}
        card={sourceCard({ type: 'issue', repo, number, title, author: null }, body, `View issue in browser: ${repo}#${number}`, url)}>
        <CircleDot className="agt-pill__icon" aria-hidden="true" />
        <span className="agt-pill__key">{repo.toLowerCase() !== repository?.toLowerCase() && <span>{repo.split('/').at(-1)}</span>}#{number}</span>
        <span className="agt-pill__title">{title}</span>
      </TaskPill>
      {onRefresh && <Button variant="ghost" size="icon-xs" type="button" title="Refresh issue" aria-label="Refresh issue" disabled={refreshing}
        onClick={onRefresh}><RefreshCw aria-hidden="true" /></Button>}
    </>;
  }
  if (jira) {
    const { connectionId, cloudId, issueId, key, title, body, url } = jira;
    return <TaskPill className="agt-issue-attachment" aria-label={`View ticket ${key}`} onClick={() => zoomReference({ kind: 'jira', connectionId, cloudId, issueId })}
      card={sourceCard({ type: 'jira', repo: '', number: 0, reference: key, url, title, author: null }, body, `View ticket in browser: ${key}`, url)}>
      <span className="agt-pill__jira"><JiraIcon size={14} aria-hidden="true" /></span>
      <span className="agt-pill__key">{key}</span><span className="agt-pill__title">{title}</span>
    </TaskPill>;
  }
  if (!workItem) return null;
  const { id, title } = workItem.work;
  return <TaskPill className="agt-issue-attachment is-named" aria-label={`View work item: ${title}`} title={title} onClick={() => zoomReference({ kind: 'work', workspaceId, itemId: id })}>
    <ListTodo className="agt-pill__icon" aria-hidden="true" /><span className="agt-pill__title">{title}</span>
  </TaskPill>;
}

function sourceCard(item: ReferenceCardItem, body: string, label: string, url: string): ComponentProps<typeof TaskPill>['card'] {
  return {
    item,
    body: <MarkdownBody body={previewMarkdown(body) || 'No description.'} repository={item.repo || undefined} />,
    actions: <Button variant="outline" size="sm" type="button" aria-label={label} onClick={() => { void window.bridge.openInAppBrowser(url, undefined, true); }}>
      View in browser <ExternalLink aria-hidden="true" />
    </Button>,
  };
}
