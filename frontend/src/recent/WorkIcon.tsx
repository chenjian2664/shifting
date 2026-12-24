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
import { PullRequestStateIcon, pullRequestState } from '../pulls/PullRequestStateIcon';
import type { RecentRowDto } from '../types';
import { isStored } from '../search/everything';
import { roleTone, TYPE_ICON } from './model';

const STATE_LABEL = { open: 'Open', merged: 'Merged', closed: 'Closed', draft: 'Draft', queued: 'Queued' } as const;

/** A pull request's state and its word; null for other work, or while the state is unknown. */
export function workState(row: RecentRowDto): { state: keyof typeof STATE_LABEL; label: string } | null {
  const state = row.type === 'PULL_REQUEST' ? pullRequestState(row.pullRequest) : null;
  return state && { state, label: STATE_LABEL[state] };
}

/** A pull request's state, or what kind of work a row is, `quiet` for work found only in the store. */
export function WorkIcon({ row, quiet = isStored(row) }: { row: RecentRowDto; quiet?: boolean }) {
  if (row.type === 'PULL_REQUEST') return <PullRequestStateIcon pullRequest={row.pullRequest} size={16} className="rc-glyph" />;
  const Icon = TYPE_ICON[row.type];
  return <Icon className={`rc-glyph is-${quiet ? 'quiet' : roleTone(row)}`} size={16} aria-hidden="true" />;
}
