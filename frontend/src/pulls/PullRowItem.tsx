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
import { lineCount } from '@shifting/ui/displayText';
import { ChecksRing, LabelChip, nearestLabelColor, Spinner, useWaiting } from '@shifting/ui/slate';
import { Bell, BellRing, CircleAlert, CircleCheck, CircleX, GitMergeConflict, MessageCircle, type LucideIcon } from 'lucide-react';
import Avatar from '../Avatar';
import { CardAge, SourceIcon } from '../cards/Card';
import { repoName } from '../home/work';
import RepoAvatar from '../RepoAvatar';
import type { PullRow } from './model';
import type { Standing } from './standing';

/**
 * One pull request of a list: its title and age, then one quiet line of what it is and, at its end, the one thing worth knowing.
 * A wide list has room for all of it on one line (pulls.css).
 */
export default function PullRowItem({ row, selected, monitoring = false, repo = true, by = true, onPick, onMonitor }: {
  row: PullRow;
  selected: boolean;
  monitoring?: boolean;
  /** Names the repository; a repository's own list doesn't repeat it. */
  repo?: boolean;
  /** Names the author; a list of the viewer's own doesn't. */
  by?: boolean;
  onPick: () => void;
  onMonitor: () => void;
}) {
  const { additions, deletions, comments, labels } = row;
  return (
    <div className="pull-card" data-row={row.id}>
      <button type="button" className={`pull-row${selected ? ' is-selected' : ''}`} aria-pressed={selected} onClick={onPick}>
        <SourceIcon source="pr" size={16} tinted ended={row.draft ? 'draft' : row.kind === 'open' ? null : row.kind} />
        <span className="pull-row__title" title={row.title}>{row.title}</span>
        <CardAge at={row.at} />
        <span className="pull-row__under">
          <span className="pull-row__where" title={repo ? `${row.repo} #${row.num}` : undefined}>
            {repo && <><RepoAvatar owner={row.repo.split('/')[0]} repo={repoName(row.repo)} size={14} /><span className="pull-row__cut">{repoName(row.repo)}</span></>}
            <span>#{row.num}</span>
          </span>
          <span className="pull-row__author" title={row.author}>{by && <><Avatar login={row.author} size={16} /><span className="pull-row__cut">{row.author}</span></>}</span>
          {labels.length > 0 && <span className={`pull-row__labels${repo ? ' is-spare' : ''}`} title={labels.join(', ')}>
            <LabelChip size="sm" color={nearestLabelColor(row.labelColors?.[labels[0]])}><span className="pull-row__cut">{labels[0]}</span></LabelChip>
            {labels.length > 1 && <span>+{labels.length - 1}</span>}
          </span>}
          <span className="pull-row__end">
            {row.monitored && <BellRing size={12} role="img" aria-label="Monitored" />}
            <News row={row} />
            <span className="pull-row__comments">{comments > 0 && <><MessageCircle size={14} aria-hidden="true" />{comments}</>}</span>
            <span className="pull-row__size">{row.kind === 'open' && <>{additions > 0 && <span>+{lineCount(additions)}</span>}{deletions > 0 && <span>−{lineCount(deletions)}</span>}</>}</span>
          </span>
        </span>
      </button>
      {row.kind !== 'merged' && <MonitorButton row={row} saving={monitoring} onClick={onMonitor} />}
    </div>
  );
}

const STANDING_ICONS: Record<Standing['text'], LucideIcon> = {
  'Changes requested': CircleAlert, 'Checks failing': CircleX, 'Merge conflicts': GitMergeConflict, 'Ready to merge': CircleCheck, Approved: CircleCheck,
};

/** The one thing that is not as usual: where it stands, else what the viewer answered, else that its checks still run. */
function News({ row: { standing, review, running } }: { row: PullRow }) {
  if (standing !== null) {
    const Icon = STANDING_ICONS[standing.text];
    return <span className={`pull-row__news is-${standing.tone}`}><Icon size={14} aria-hidden="true" />{standing.text}</span>;
  }
  if (review !== null || running === null) return <span className="pull-row__news">{review}</span>;
  return <span className="pull-row__news" title={running.total === 0 ? 'Checks running' : `${running.passed} of ${running.total} checks passed`}>
    <ChecksRing {...running} /><span className="pull-row__word">Checks running</span>
  </span>;
}

function MonitorButton({ row, saving, onClick }: { row: PullRow; saving: boolean; onClick: () => void }) {
  const slow = useWaiting(saving);
  const label = row.monitored ? 'Stop monitoring PR' : 'Monitor PR';
  const Icon = row.monitored ? BellRing : Bell;
  return <button
    type="button"
    className={`pull-card__monitor${row.monitored ? ' is-active' : ''}`}
    title={label}
    aria-label={`${label}: ${row.repo} #${row.num}`}
    aria-pressed={row.monitored}
    aria-busy={saving || undefined}
    aria-disabled={saving || undefined}
    onClick={saving ? undefined : onClick}
  >
    {slow ? <Spinner size={16} /> : <Icon size={16} aria-hidden="true" />}
  </button>;
}
