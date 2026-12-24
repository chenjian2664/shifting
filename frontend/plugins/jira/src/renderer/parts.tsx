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

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Bookmark, Bug, Check, ChevronDown, ChevronUp, ChevronsDown, ChevronsUp, ClipboardList, CornerDownRight, Equal, FolderGit2, Minus, UserRound, Zap } from 'lucide-react';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import type { JiraIssue, JiraStatus, JiraUser } from '../contracts';
import JiraIcon from './JiraIcon';
import { jiraPriorityLevel, jiraWorkflowGroup } from './presentation';

export const message = (error: unknown) => error instanceof Error ? error.message : String(error);
export const GROUP_TONES: Record<string, string> = { 'To do': 'todo', 'In progress': 'progress', 'In review': 'review', Done: 'done' };
const PRIORITY_WORDS: Record<string, string> = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', lowest: 'Lowest' };
const PRIORITY_ICONS = { urgent: ChevronsUp, high: ChevronUp, medium: Equal, low: ChevronDown, lowest: ChevronsDown, neutral: Minus };

export function useJiraDialog(covered: boolean) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    // A modal would also make the embedded browser's toolbar inert, so it waits closed until uncovered.
    if (!covered && element) {
      // Restore the parent first so a nested workspace chooser stays above it.
      element.parentElement?.closest('dialog')?.showModal();
      element.showModal();
    }
    return () => element?.close();
  }, [covered]);
  return dialog;
}

/** A menu under the control before it; an outside press or Escape closes it, never the ticket around it. */
export function Popover({ label, className = '', onClose, children }: { label: string; className?: string; onClose: () => void; children: ReactNode }) {
  const host = usePopoverDismiss(onClose, true);
  return <div ref={host} className={`jira-pop ${className}`.trim()} role="dialog" aria-label={label}>{children}</div>;
}

export function MenuItem({ selected, onPick, children }: { selected?: boolean; onPick: () => void; children: ReactNode }) {
  return <button type="button" className="jira-menu__item" aria-pressed={selected} onClick={onPick}>{children}{selected && <Check size={14} className="jira-menu__check" aria-hidden="true" />}</button>;
}

export function JiraWorkspaceBadge({ workspace }: { workspace: JiraIssue['workspace'] }) {
  return workspace && <span className="jira-workspace" title={`Shifting workspace: ${workspace.name}`}><FolderGit2 size={12} aria-hidden="true" />{workspace.name}</span>;
}

export function JiraParent({ parent, onOpen }: { parent: NonNullable<JiraIssue['parent']>; onOpen: () => void }) {
  return <button type="button" className="jira-parent" title={`Parent: ${parent.key} · ${parent.title}`} onClick={event => { event.stopPropagation(); onOpen(); }}><Zap size={12} aria-hidden="true" /><span>{parent.title}</span></button>;
}

/** How far a ticket is, as a circle that fills: to do, in progress, in review, done. */
export function JiraStatusMark({ issue }: { issue: { status: JiraStatus } }) {
  const group = jiraWorkflowGroup(issue);
  const share = group === 'Done' ? 1 : group === 'In review' ? 0.75 : group === 'In progress' ? 0.5 : 0;
  // The stroke of a circle half as wide as the filled one draws the slice.
  return <svg className={`jira-status-mark is-${GROUP_TONES[group] ?? 'other'}`} viewBox="0 0 16 16" width={16} height={16} aria-hidden="true">
    <circle cx={8} cy={8} r={6} fill="none" stroke="currentColor" strokeWidth={1.5} />
    {share === 0 ? <circle cx={8} cy={8} r={1.25} fill="currentColor" /> : <circle cx={8} cy={8} r={2} fill="none" stroke="currentColor" strokeWidth={4} strokeDasharray={`${share * 4 * Math.PI} ${4 * Math.PI}`} transform="rotate(-90 8 8)" />}
  </svg>;
}

export function StatusPill({ status }: { status: JiraStatus }) {
  return <span className="jira-status"><JiraStatusMark issue={{ status }} />{status.name}</span>;
}

export function JiraTypeIcon({ type, size = 14 }: { type: string; size?: number }) {
  const name = type.toLowerCase().replace(/[^a-z]/g, '');
  const kind = name.includes('subtask') ? 'subtask' : ['bug', 'story', 'epic', 'task'].includes(name) ? name : 'other';
  // Outline shapes only: a boxed tick reads as a checkbox.
  const Icon = kind === 'bug' ? Bug : kind === 'story' ? Bookmark : kind === 'epic' ? Zap : kind === 'task' ? ClipboardList : kind === 'subtask' ? CornerDownRight : JiraIcon;
  return <span className={`jira-type is-${kind}`} title={type} role="img" aria-label={type}><Icon size={size} aria-hidden="true" /></span>;
}

export function JiraPriority({ priority, detailed = false }: { priority: JiraIssue['priority']; detailed?: boolean }) {
  if (priority === null) return null;
  const level = jiraPriorityLevel(priority.name);
  const Icon = PRIORITY_ICONS[level];
  // A P-number also says in words how urgent it is; a named priority already does.
  const word = detailed && /^p\d$/i.test(priority.name.trim()) ? PRIORITY_WORDS[level] : undefined;
  return <span className={`jira-priority is-${level}`} role="img" title={`Priority: ${priority.name}`} aria-label={`Priority: ${priority.name}`}>
    <Icon size={12} aria-hidden="true" /><span>{priority.name}</span>{word && <span className="jira-priority__word">{word}</span>}
  </span>;
}

export function JiraAvatar({ person, size = 20, label = person?.displayName ?? 'Unassigned' }: { person: JiraUser | null; size?: number; label?: string }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const source = person?.avatarUrl?.trim();
  const initials = (person?.displayName ?? '').trim().split(/\s+/).map(part => part[0]).filter(Boolean);
  return <span className="jira-avatar" title={label} role="img" aria-label={label} style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }}>
    {source && source !== failedSource ? <img src={source} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setFailedSource(source)} />
      : person ? <span>{initials.length > 1 ? `${initials[0]}${initials[initials.length - 1]}` : initials[0]}</span> : <UserRound size={Math.round(size * 0.6)} aria-hidden="true" />}
  </span>;
}

/** A priority's own mark, for a line that already names it. */
export function JiraPriorityMark({ name, size = 14 }: { name: string; size?: number }) {
  const level = jiraPriorityLevel(name);
  const Icon = PRIORITY_ICONS[level];
  return <span className={`jira-priority is-${level}`} aria-hidden="true"><Icon size={size} /></span>;
}
