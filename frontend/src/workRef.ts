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
import type { WorkLineageNode } from '@shifting/ui/slate';
import { openGitHubReference, openWebLink, parseGitHubReference, zoomReference } from './githubReference';
import type { HostingServerDto, WorkRefDto } from './types';
import { host } from './webAddress';

/**
 * Where a thing is named. One of the page's own repository goes by its number alone, and its workspace shows it without asking the host. `server`
 * has the others, GitHub when it is left out.
 */
export type RefPage = { repo?: string | null; workspaceId?: string; server?: Pick<HostingServerDto, 'provider' | 'webBaseUrl'> };

const KINDS: Partial<Record<string, WorkLineageNode['kind']>> = {
  page: 'page', jira: 'jira', issue: 'issue', pull: 'pr', task: 'task', work: 'workitem', epic: 'epic', slack: 'slack', mail: 'mail',
};
const OPENS: Partial<Record<WorkLineageNode['kind'], string>> = {
  jira: 'Opens the ticket', issue: 'Opens the issue', pr: 'Opens the pull request', task: 'Opens the task', workitem: 'Opens the work item', epic: 'Opens the Epic',
};
const STATES = ['open', 'draft', 'merged', 'closed'] as const;

/**
 * `owner/repo#12`, or `owner/repo!12` for a merge request; GitLab's groups nest. GitHub numbers issues and pull requests alike, so one that
 * Shifting has not read is only a link.
 */
function numbered({ name }: WorkRefDto): { repo: string; mark: string; number: number } | null {
  const match = /^([^\s#!:]+\/[^\s#!:]+)([#!])([1-9]\d*)$/.exec(name);
  return match === null ? null : { repo: match[1], mark: match[2], number: Number(match[3]) };
}

/** Its page on the web. A thing with a number has one on the page's host, also when it was saved without. */
function webAddress(ref: WorkRefDto, { server }: RefPage = {}): string | undefined {
  if (ref.address != null && /^https?:\/\//i.test(ref.address)) return ref.address;
  const hosted = numbered(ref);
  if (hosted === null) return undefined;
  const { repo, mark, number } = hosted;
  if (server?.provider === 'GITLAB') return `${server.webBaseUrl}/${repo}/-/${ref.kind === 'pull' ? 'merge_requests' : 'issues'}/${number}`;
  return mark === '!' ? undefined : `https://github.com/${repo}/${ref.kind === 'pull' ? 'pull' : 'issues'}/${number}`;
}

/** Where it lives, when its short name leaves that out: its repository, or a page's site. */
export function refPlace(ref: WorkRefDto): string {
  const address = webAddress(ref);
  return numbered(ref)?.repo ?? (ref.kind === 'page' && address !== undefined ? host(address, true) : '');
}

function opener(ref: WorkRefDto, page: RefPage): (() => void) | undefined {
  const { kind, workspaceId } = ref;
  const id = ref.name.slice(ref.name.indexOf(':') + 1);
  if (workspaceId != null && kind === 'task') return () => zoomReference({ kind: 'task', workspaceId, taskId: id });
  // An Epic that is an issue or a ticket has an address of its own.
  if (workspaceId != null && (kind === 'work' || (kind === 'epic' && !/^(?:ISSUE|JIRA):/.test(id)))) {
    return () => zoomReference({ kind: 'work', workspaceId, itemId: id.replace(/^LOCAL:/, '') });
  }
  const hosted = numbered(ref);
  if (hosted !== null && (kind === 'pull' || kind === 'issue') && page.workspaceId !== undefined && hosted.repo.toLowerCase() === page.repo?.toLowerCase()) {
    const target = { repo: hosted.repo, number: hosted.number, workspaceId: page.workspaceId };
    return () => zoomReference({ kind, ...target });
  }
  const address = webAddress(ref, page);
  if (address === undefined) return undefined;
  const reference = parseGitHubReference(address);
  return () => { void (reference === null ? openWebLink(address) : openGitHubReference(reference)); };
}

/**
 * One thing that work touches as a chip that opens it, by its short name; its preview has the rest. Other people may have written its title, so
 * whatever shows it takes it as plain text.
 */
export function workRefNode(ref: WorkRefDto, page: RefPage = {}): WorkLineageNode {
  const kind = KINDS[ref.kind] ?? 'link';
  const hosted = numbered(ref);
  const label = hosted !== null ? `${hosted.repo.toLowerCase() === page.repo?.toLowerCase() ? '' : hosted.repo.slice(hosted.repo.lastIndexOf('/') + 1)}${hosted.mark}${hosted.number}`
    // With several Jira sites a ticket goes by its address.
    : kind === 'jira' ? ref.name.slice(ref.name.lastIndexOf('/') + 1) : kind === 'mail' ? ref.title || 'An email' : ref.title || ref.name.replace(/^https?:\/\/|\/$/gi, '');
  return {
    kind, label, href: webAddress(ref, page), onOpen: opener(ref, page), state: STATES.find(state => state === ref.state),
    preview: { title: ref.title || undefined, meta: [refPlace(ref), ref.facts].filter(part => part !== '').join(' · ') || undefined, opens: OPENS[kind] ?? (hosted === null ? 'Opens in the browser' : undefined) },
  };
}
