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
import { Fragment, useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';

/** For the foot of a form, whose buttons change under the pointer: the second press of a double one is not for the button that has just come there. */
export const onePress = (press: MouseEvent) => { if (press.detail > 1) { press.preventDefault(); press.stopPropagation(); } };

/**
 * The way out of a form: at once while nothing is written in it, else after a question in the place of its buttons, which takes the
 * keyboard and gives it back. Leaving again while it asks, as a second Escape does, keeps the words.
 */
export function useLeave({ ask, unsaved, first, onClose }: {
  /** Such as "Discard this reminder?". */
  ask: string;
  unsaved: boolean;
  /** Where the form begins, for a keyboard that was on none of its fields. */
  first: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const asked = useRef<{ from: Element | null } | null>(null);
  useEffect(() => {
    if (asking || asked.current === null) return;
    const { from } = asked.current;
    asked.current = null;
    (from instanceof HTMLElement && from.matches('input, textarea, select') ? from : first.current)?.focus();
  }, [asking, first]);
  return {
    leave: () => {
      if (!asking && !unsaved) { onClose(); return; }
      if (!asking) asked.current = { from: document.activeElement };
      setAsking(!asking);
    },
    // Its key keeps its buttons from being the form's own ones with other words on them.
    question: asking && <Fragment key="question">
      <span className="gw-leave" role="alert">{ask}</span>
      <Button variant="ghost" size="sm" type="button" autoFocus onClick={() => setAsking(false)}>Keep</Button>
      <Button variant="destructive" size="sm" type="button" onClick={onClose}>Discard</Button>
    </Fragment>,
  };
}
