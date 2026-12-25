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
import { useWaiting } from '@shifting/ui/slate';
import { useLayoutEffect, useRef, type RefObject } from 'react';

const FADE: KeyframeAnimationOptions = { duration: 80, easing: 'ease-out' };
/** From here on the quiet lines stand there in full, and the words can take their place. */
const LINES_IN_MS = 140;
/** Known only once the detail is read. */
const HEADER = ['.work-heading .work-sum', '.pull-details > *'];
/** Under an empty title everything comes; where lines stood, their card and its author are already there. What is far below needs no fade. */
const PAGE = ['.review-comment-content > :not(.work-heading)'];
const AFTER_LINES = ['.pr-description > :not(.pr-card__header)', '.pr-description .pr-card__menu', '.pr-timeline > :nth-child(-n + 14):not(.pr-description)', '.pr-timeline ~ *'];
/** Buttons that stood there at half their strength. */
const HELD = ['.merge-button > button', '.submit-review'];

/**
 * How a pull request's page comes in. True while quiet lines stand for a read that takes longer than a moment; the words never wait for them.
 * What lands fades in where the page was empty; a page that was ready at once is simply there.
 */
export function useLanding(page: RefObject<HTMLElement | null>, key: string | null, landed: boolean, failed: boolean): boolean {
  const waiting = useWaiting(key !== null && !landed && !failed);
  const empty = useRef<{ key: string | null; since: number | null } | null>(null);
  if (!landed) empty.current = { key, since: waiting ? empty.current?.since ?? performance.now() : null };
  useLayoutEffect(() => {
    if (!landed) return;
    const before = empty.current;
    empty.current = null;
    if (before?.key !== key || page.current === null) return;
    const fade = (parts: string[], from: number) => page.current?.querySelectorAll(parts.join()).forEach(part => part.animate([{ opacity: from }, {}], FADE));
    fade([...HEADER, ...before.since !== null && performance.now() - before.since > LINES_IN_MS ? AFTER_LINES : PAGE], 0);
    fade(HELD, 0.5);
  }, [key, landed, page]);
  return waiting && !landed && !failed;
}
