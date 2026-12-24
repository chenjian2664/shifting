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
import { useId, type ComponentProps, type ReactNode } from 'react';
import ReferenceCard, { useHoverCard, type ReferenceCardItem } from '../ReferenceCard';

type ButtonProps = ComponentProps<typeof Button>;

/**
 * A pill in the line above a task's composer, such as its ticket or its pull request: an icon in its state's color, its key,
 * then quieter words. Pointing at one that has a card opens it, and Down moves into the card.
 */
export function TaskPill({ className = '', card, pressed, onClick, ...props }: Omit<ButtonProps, 'onClick'> & {
  card?: { item: ReferenceCardItem; body: ReactNode; actions?: ReactNode };
  /** Whether what it opens is showing now; absent when it opens over the page. */
  pressed?: boolean;
  onClick: () => void;
}) {
  const cardId = useId();
  const hover = useHoverCard();
  const open = hover.anchor !== null;
  const peek: ButtonProps = card === undefined ? {} : {
    'aria-haspopup': 'dialog', 'aria-expanded': open, 'aria-controls': open ? cardId : undefined,
    onMouseEnter: event => hover.show(event.currentTarget),
    onMouseLeave: () => hover.hide(),
    // Only the keyboard's focus: a pressed pill keeps focus, and coming back to the window focuses it again.
    onFocus: event => { if (event.currentTarget.matches(':focus-visible')) hover.show(event.currentTarget); },
    onKeyDown: event => {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      hover.show(event.currentTarget, 0);
      window.requestAnimationFrame(() => document.getElementById(cardId)?.querySelector('button')?.focus());
    },
  };
  return <span className={`agt-pill ${className}`} onFocus={hover.hold} onBlur={() => hover.hide()}>
    <Button {...props} {...peek} type="button" variant="outline" size="xs" aria-pressed={pressed} onClick={() => { hover.close(); onClick(); }}
      className="min-w-0 shrink gap-1.5 font-normal has-[>svg]:px-2 [&_svg:not([class*='size-'])]:size-3.5 aria-pressed:border-brand-border" />
    {card !== undefined && <ReferenceCard id={cardId} hover={hover} {...card} />}
  </span>;
}
