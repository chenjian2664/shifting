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
import { moveTab } from '../tabNavigation';
import type { PullRequestDetailDto, PullRequestDto } from '../types';

export type HeaderTab = 'overview' | 'backport' | 'files' | 'changes' | 'review' | 'code';

/** How much a view holds, or about how much while that is still being read, which only keeps the number's place. */
type Count = number | { about: number };

/** How much is in a pull request's views, as far as the list knows until its detail is read. */
export const viewCounts = (pr: PullRequestDto, detail: PullRequestDetailDto | null): { overview: Count; changes: Count } => detail === null
  ? { overview: { about: pr.commentCount + Number(pr.reviewDecision != null || pr.reviewedAt !== null) }, changes: pr.changedFiles ?? { about: 1 } }
  : { overview: detail.recentActivity.filter(item => ['commented', 'reviewed', 'review_thread'].includes(item.eventType)).length, changes: detail.changedFiles };

/** The pull request's views as a row of buttons, with how much each holds. */
export default function PullRequestViews({ tab, changes, counts = {}, onTab, codeDisabled, end, children, without = [], label = 'Pull request views' }: {
  tab: HeaderTab | null;
  changes: 'changes' | 'files';
  counts?: { overview?: Count; changes?: Count; /** Only a copy of another pull request has this view. */ backport?: Count };
  onTab: (tab: HeaderTab) => void;
  codeDisabled?: string;
  children?: ReactNode;
  /** At the row's end on every view, such as the lines added and removed. */
  end?: ReactNode;
  label?: string;
  /** Views that hold nothing yet and stay out of the row. */
  without?: readonly HeaderTab[];
}) {
  const views: { key: HeaderTab; label: string; count?: Count; title?: string; disabled?: string }[] = [
    { key: 'overview', label: 'Overview', count: counts.overview },
    ...counts.backport === undefined ? [] : [{ key: 'backport' as const, label: 'Backport', count: counts.backport }],
    { key: changes, label: 'Changes', count: counts.changes },
    { key: 'review', label: 'Agent review' },
    { key: 'code', label: 'Editor', title: 'Explore code in Tears of time', disabled: codeDisabled },
  ];
  const active = tab === 'files' || tab === 'changes' ? changes : tab;
  return <div className="pull-detail__views">
    <div className="pull-detail__tablist" data-tabs="page" data-size="sm" role="tablist" aria-label={label} onKeyDown={moveTab}>
    {views.filter(view => !without.includes(view.key)).map(view => (
      <button key={view.key} type="button" role="tab" className="pull-detail__view"
        aria-selected={active === view.key} aria-label={view.label}
        aria-disabled={view.disabled !== undefined} title={view.disabled ?? view.title}
        tabIndex={active === view.key ? 0 : -1}
        onClick={view.disabled === undefined ? () => onTab(view.key) : undefined}>
        {view.label}<ViewCount count={view.count ?? 0} />
      </button>
    ))}
    {children}
    </div>
    {end}
  </div>;
}

function ViewCount({ count }: { count: Count }) {
  if (typeof count === 'number') return count > 0 && <span className="work-count">{count}</span>;
  return count.about > 0 && <span className="work-count is-held" aria-hidden="true">{count.about}</span>;
}

/** The Changes view's own tools, under the header. */
export function ChangesTools({ onToolbar, children }: { onToolbar?: (target: HTMLDivElement | null) => void; children?: ReactNode }) {
  return <div className="tb-subrow pull-detail__changes-tools">
    <div className="pull-detail__changes-toolbar" ref={onToolbar} />
    {children}
  </div>;
}
