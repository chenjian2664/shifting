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
import type { ReactNode } from 'react';
import { CircleDot, CodeXml, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, LockKeyhole } from 'lucide-react';
import { exactTime, refText } from '@shifting/ui/displayText';
import { JiraIcon } from '@shifting/jira/renderer';
import { relativeTime } from '@shifting/ui/relativeTime';
import type { AttentionSource } from '../home/attention';
import { Clickable } from '@shifting/ui/cards';

export { Card, Clickable, IconButton, Pill } from '@shifting/ui/cards';

/*
 * The one base every card and card row draws with: Needs attention, Circles, the Tasks page, a workspace's
 * open tasks and an Epic's work. A surface keeps only its own layout; the box, its keyboard behaviour, its
 * hover actions, pills and badges come from here.
 */

/** When a card's item last moved. A card's actions take its place while the pointer or focus is inside. */
export function CardAge({ at, now, title }: { at: string; now?: number; title?: string }): React.JSX.Element {
  return <time className="card-age" dateTime={at} title={title ?? exactTime(at)}>{relativeTime(at, { suffix: false, now })}</time>;
}

/**
 * A row in a list of things to open: the source's icon, the title and what sits beside it, a line of who
 * and where if there is one, then whatever the surface adds below; its actions take the age's place while
 * the pointer or focus is inside. Lists of work have it plain, straight on the page (`is-plain`).
 */
export function ItemRow({ className = '', label, onOpen, icon, title, marks, meta, children, actions, age }: {
  className?: string;
  label: string;
  onOpen: () => void;
  icon: ReactNode;
  title: string;
  /** Beside the title: its key, and badges such as where the item stands. */
  marks?: ReactNode;
  meta?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  age: ReactNode;
}): React.JSX.Element {
  return (
    <Clickable className={`card-row item-row ${className}`.trim()} label={label} onOpen={onOpen}>
      <span className="item-row__icon">{icon}</span>
      <div className="item-row__body">
        <div className="item-row__title"><span title={title}>{title}</span>{marks}</div>
        {meta !== undefined && <div className="item-row__meta">{meta}</div>}
        {children}
      </div>
      {actions}
      {age}
    </Clickable>
  );
}

/** The actions a card or row shows while the pointer or focus is inside it, in place of an age that follows them. */
export function CardActions({ label, className = '', children }: { label?: string; className?: string; children: ReactNode }): React.JSX.Element {
  return <span className={`card-actions ${className}`.trim()} role="group" aria-label={label}>{children}</span>;
}

/** The work is Local: only on this Mac until it is pushed as an issue or a Jira ticket. */
export function LocalBadge({ title = 'Local: private until you push it' }: { title?: string }): React.JSX.Element {
  return <span className="card-local" title={title}><LockKeyhole size={12} aria-hidden="true" />Local</span>;
}

type PullEnd = 'merged' | 'closed' | 'draft';

const PULL_ICONS = { merged: GitMerge, closed: GitPullRequestClosed, draft: GitPullRequestDraft };

/** Where a pull request stands that is not simply open, from the word a link says it with. */
export function pullEnd(status: string | null): PullEnd | null {
  return status === 'Merged' ? 'merged' : status === 'Closed' ? 'closed' : status === 'Draft' ? 'draft' : null;
}

/** The icon each source is drawn with; tinted, it takes the source's own colour instead of the text's. */
export function SourceIcon({ source, size = 14, tinted = false, ended = null }: {
  source: AttentionSource;
  size?: number;
  tinted?: boolean;
  /** Colours a tinted icon for a merged or closed item, and for a draft, which waits for nobody. */
  ended?: PullEnd | null;
}): React.JSX.Element {
  const Icon = source === 'pr' ? ended === null ? GitPullRequest : PULL_ICONS[ended] : source === 'issue' ? CircleDot : CodeXml;
  const icon = source === 'jira' ? <JiraIcon size={size} /> : <Icon size={size} aria-hidden="true" />;
  return tinted ? <span className={`card-src is-${source}${ended === null ? '' : ` is-${ended}`}`}>{icon}</span> : icon;
}

/** A linked item named by its source's icon and its key. */
export function LinkKey({ source, name, title, size = 14, status = null }: {
  source: AttentionSource;
  name: string;
  title?: string;
  size?: number;
  /** Where it stands; a pull request's icon says it. */
  status?: string | null;
}): React.JSX.Element {
  return <span className="card-link" title={title}><SourceIcon source={source} size={size} tinted ended={source === 'pr' ? pullEnd(status) : null} /><span className="card-key">{refText(name)}</span></span>;
}
