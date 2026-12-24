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
import { ChevronDown, CircleDashed, MessageSquarePlus } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import { Button } from '@shifting/ui/slate';
import { ASIDE_REASONS, type AsidePoint } from './model';
import { CardAction } from './parts';

/**
 * A point the review found but judged not worth posting, shown with the comment it would be. The user makes it a comment or drops it;
 * either way it becomes a finding, and the row goes.
 */
export default function SetAsidePoint({ point, busy, onTake }: { point: AsidePoint; busy: boolean; onTake: (keep: boolean) => Promise<void> }) {
  /** Which of the three buttons waits. */
  const [pressed, setPressed] = useState<'head' | 'drop' | 'keep' | null>(null);
  const act = (button: NonNullable<typeof pressed>) => ({ pending: pressed === button, disabled: busy && pressed !== button, onClick: (event: MouseEvent) => {
    event.preventDefault();
    setPressed(button);
    void onTake(button !== 'drop').finally(() => setPressed(null));
  } });
  return <article className="fc can-fold">
    <details>
      <summary className="fc__head">
        <span className="sm-tile is-neutral is-sm" title="Set aside"><CircleDashed size={12} aria-hidden="true" /></span>
        <span className="sa__text">
          <span className="sa__point">{point.comment}</span>
          <span className="sm-dim sm-small">{point.path === null ? 'Whole change'
            : <span className="sm-mono" title={`${point.path}:${point.startLine}`}>{point.path.slice(point.path.lastIndexOf('/') + 1)}:{point.startLine}</span>}
          {point.reason !== null && ` · ${ASIDE_REASONS[point.reason]}`}</span>
        </span>
        <Button variant="ghost" size="icon-sm" type="button" className="sm-ib" aria-label="Make it a comment" title="Make it a comment" {...act('head')}>
          <MessageSquarePlus className="size-3.5" aria-hidden="true" />
        </Button>
        <span className="fc__chev" aria-hidden="true"><ChevronDown size={14} /></span>
      </summary>
      <div className="fc__body"><div className="fc__reason"><span className="sm-muted">Why it was set aside: {point.why}</span></div></div>
      <footer className="fc__foot">
        <span className="sm-gap" />
        <CardAction title="Hide it. The reviewer learns you don’t want this kind of comment here." {...act('drop')}>Drop</CardAction>
        <CardAction title="Adds it to the review’s comments. Nothing posts until you submit your review." {...act('keep')}>Make it a comment</CardAction>
      </footer>
    </details>
  </article>;
}
