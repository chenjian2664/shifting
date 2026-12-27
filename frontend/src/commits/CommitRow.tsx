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
import { useEffect, useId, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { exactTime } from '@shifting/ui/displayText';
import { relativeTime } from '@shifting/ui/relativeTime';
import Avatar from '../Avatar';
import type { GitHubReference } from '../githubReference';
import { linkIssueNumbers, ReferencePreviewCard, useReferencePreview } from '../pulls/MarkdownBody';
import { useHoverCard } from '../ReferenceCard';
import type { GitCommitDto } from '../types';
import { commitTitle, otherPullTitle, shortSha } from './model';

/** What a host signs a squash with, of which the author says enough. */
const HOST = /^(web flow|github)$/i;

function Who({ commit }: { commit: GitCommitDto }) {
  const other = commit.author === commit.committer ? null : commit.committer;
  return <>
    <Avatar login={commit.author} avatarUrl={commit.authorAvatarUrl} size={16} allowGitHubFallback={false} />
    <span className="cmt-commit-who" title={other === null ? undefined : `${commit.author} wrote it, ${other} committed it`}>
      {commit.author}{other !== null && !HOST.test(other) && ` · committed by ${other}`}
    </span>
    <time dateTime={commit.committedAt} title={exactTime(commit.committedAt)}>
      {relativeTime(commit.committedAt, { suffix: false })}
    </time>
  </>;
}

/** The pull request a commit came from: its number opens it, and resting on it previews it. */
function PullNumber({ repo, number, onOpen }: { repo: string | null; number: number; onOpen: (number: number) => void }) {
  const previewId = useId();
  const hover = useHoverCard();
  const open = hover.anchor !== null;
  const [owner = '', name = ''] = (repo ?? '').split('/');
  const reference: GitHubReference = { kind: 'pull', owner, repo: name, number, href: `https://github.com/${owner}/${name}/pull/${number}` };
  // Nothing is fetched for a number the reader only passed over.
  const preview = useReferencePreview(reference, open);
  return <>
    <button type="button" className="cmt-commit-pull" aria-label={`Open pull request #${number}`} aria-describedby={open ? previewId : undefined}
      onMouseEnter={event => { if (repo !== null) hover.show(event.currentTarget); }} onMouseLeave={() => hover.hide()}
      onClick={event => { event.stopPropagation(); onOpen(number); }}>#{number}</button>
    {repo !== null && <ReferencePreviewCard id={previewId} hover={hover} reference={reference} preview={preview} />}
  </>;
}

/** Copying is silent until it happens: just a word once it has. */
function CopySha({ sha }: { sha: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      className={`cmt-commit-sha${copied ? ' is-copied' : ''}`}
      aria-label={copied ? `Copied commit SHA ${sha}` : `Copy full commit SHA ${sha}`}
      onClick={event => {
        event.stopPropagation();
        void navigator.clipboard.writeText(sha).then(() => setCopied(true)).catch(() => {});
      }}
    >
      {copied ? <>Copied<Check size={12} aria-hidden="true" /></> : <>{shortSha(sha)}<Copy size={12} aria-hidden="true" /></>}
    </button>
  );
}

/** One commit in two lines: what it did, then who made it and when. */
export function CommitRow({ commit, selected, viewed = false, pullRequestRepo, onSelect, onToggle, onOpenPullRequest }: {
  commit: GitCommitDto;
  selected: boolean;
  viewed?: boolean;
  /** `owner/repo` the commit's pull request lives in; without it the number cannot preview. */
  pullRequestRepo: string | null;
  onSelect: () => void;
  /** Left out where a press on the row is what picks it, which then has no box. */
  onToggle?: () => void;
  onOpenPullRequest: (number: number) => void;
}) {
  const title = commitTitle(commit), other = otherPullTitle(commit), number = commit.pullRequestNumber ?? null;
  return <div className={`cmt-commit-row${onToggle === undefined ? '' : ' has-box'}${selected ? ' is-selected' : ''}${viewed ? ' is-viewed' : ''}`} onClick={onSelect}>
    {onToggle !== undefined && <input type="checkbox" checked={selected} aria-label={`Select ${title}`} onClick={event => event.stopPropagation()} onChange={onToggle} />}
    <button type="button" className="cmt-commit-title" title={title} aria-current={viewed ? 'true' : undefined} aria-pressed={onToggle === undefined ? selected : undefined}>{title}</button>
    {number !== null && <PullNumber repo={pullRequestRepo} number={number} onOpen={onOpenPullRequest} />}
    {other !== null && <span className="cmt-commit-other" title={other}>{other}</span>}
    <span className="cmt-commit-by"><Who commit={commit} /></span>
    <CopySha sha={commit.sha} />
  </div>;
}

/** Over a commit's changes: its title, what its author wrote about it, and who made it. */
export function CommitHead({ commit, pullRequestRepo, onOpenPullRequest }: {
  commit: GitCommitDto;
  pullRequestRepo: string | null;
  onOpenPullRequest: (number: number) => void;
}) {
  const [whole, setWhole] = useState(false);
  const body = commit.body.trim(), long = body.length > 280 || body.split('\n').length > 3, number = commit.pullRequestNumber ?? null;
  return <div className="cmt-head">
    <h2 className="cmt-head__title">{linkIssueNumbers(commitTitle(commit), pullRequestRepo, true)}</h2>
    {body !== '' && <p className={`cmt-head__body${long && !whole ? ' is-short' : ''}`}>{linkIssueNumbers(body, pullRequestRepo)}</p>}
    {long && <button type="button" className="cmt-head__more" aria-expanded={whole} onClick={() => setWhole(shown => !shown)}>{whole ? 'Less' : 'More'}</button>}
    <div className="cmt-head__by">
      <Who commit={commit} />
      {number !== null && <PullNumber repo={pullRequestRepo} number={number} onOpen={onOpenPullRequest} />}
      <CopySha sha={commit.sha} />
    </div>
  </div>;
}
