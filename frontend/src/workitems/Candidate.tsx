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

import { Button } from '@shifting/ui/slate';
import { SourceIcon } from '../cards/Card';
import type { GoalItemDto } from './contracts';
import { GOAL_SOURCES } from './model';
import '../css/epic-view.css';

/** Something stored that can be added: a pull request, an issue, a ticket or a task. */
export function Candidate({ item, onAdd, sub, action = 'Add', pending, disabled }: {
  item: GoalItemDto;
  onAdd: () => void;
  /** Where the item stands, beside its title. */
  sub?: string;
  action?: string;
  pending: boolean;
  disabled: boolean;
}): React.JSX.Element {
  return (
    <div className="goal-result">
      <SourceIcon source={GOAL_SOURCES[item.kind]} tinted />
      <span className="card-key">{item.label}</span>
      <span className="goal-result__title">{item.title}</span>
      {sub !== undefined && <span className="goal-result__sub">{sub}</span>}
      <Button variant="ghost" size="xs" type="button" pending={pending} disabled={disabled} onClick={onAdd}>{action}</Button>
    </div>
  );
}
