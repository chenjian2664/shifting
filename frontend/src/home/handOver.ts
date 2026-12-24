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
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { WaitPhase } from '@shifting/ui/slate';

/** How long a card says what was done before it goes. */
const TOLD_MS = 300;
/** A press this soon after a card came was still meant for the one before it. */
const GUARD_MS = 400;

const frameOf = (stack: HTMLElement | null) => stack?.querySelector<HTMLElement>(':scope > .upfront__body') ?? null;

/** Lets the frame grow or shrink to its new card from the `height` it had, or shows the card from its top when the page was scrolled past that. */
function settleFrame(stack: HTMLElement, frame: HTMLElement, height: number): void {
  const column = stack.closest('.home-main'), line = column?.querySelector('.home-top')?.getBoundingClientRect().bottom ?? 0;
  if (column !== null && frame.getBoundingClientRect().top < line) column.scrollBy({ top: stack.getBoundingClientRect().top - line - 12, behavior: 'instant' });
  // To `auto`, so what the card still reads while it comes is part of where the frame ends.
  else if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) frame.animate([{ height: `${height}px` }, { height: 'auto' }], { duration: 140, easing: 'ease-out' });
}

/**
 * Hands one decision over to the next. A card whose action ran stays at the head of the queue, as it was drawn last, until it has said so; then its
 * content fades and the next one's comes in the same place. What the user steps to comes at once.
 */
export function useHandOver<Card>({ queue, on, idOf, waits, phaseOf }: {
  queue: Card[];
  /** The cards show, and the first reads have put them in their order. */
  on: boolean;
  idOf: (card: Card) => string;
  /** Whether a card is still in the queue, so what stands in its place now is a step on and not its end. */
  waits: (card: Card) => boolean;
  /** Where a card's own action is; undefined when it has none, or it failed. */
  phaseOf: (card: Card) => WaitPhase | undefined;
}): {
  /** The queue, led by the card that is about to go while there is one. */
  queue: Card[];
  staying: boolean;
  /** The old card's content fades, or the new card has just come and a press may still mean the old one. */
  stage: 'leaving' | 'arriving' | undefined;
  stack: RefObject<HTMLDivElement | null>;
  /** The user picks what shows next. */
  stepped: () => void;
} {
  const stack = useRef<HTMLDivElement>(null);
  const shown = useRef<{ id: string; card?: Card; height: number }>({ id: '', height: 0 });
  const byHand = useRef(false);
  /** How far the card of this id is on its way out or in. */
  const [way, setWay] = useState<{ id: string; at: 'leaving' | 'gone' | 'arriving' }>();

  const last = shown.current, head = queue[0] === undefined ? '' : idOf(queue[0]);
  const staying = on && last.card !== undefined && last.id !== head && !byHand.current && !(way?.id === last.id && way.at === 'gone') && !waits(last.card);
  const id = staying ? last.id : head;
  const stage = way?.id === id && way.at !== 'gone' ? way.at : undefined;
  const phase = staying ? phaseOf(last.card as Card) : undefined;

  useEffect(() => {
    // Back in the queue, or stepped past: it is on its way out no more.
    if (!staying) setWay(now => now?.at === 'arriving' ? now : undefined);
    if (!staying || phase === 'held' || phase === 'running') return undefined;
    let timer: number | undefined, current = true;
    // One that went by itself, such as answered on the phone, has nothing to say.
    if (stage !== 'leaving') timer = window.setTimeout(() => setWay({ id, at: 'leaving' }), phase === 'done' ? TOLD_MS : 0);
    else {
      const fades = (stack.current?.getAnimations({ subtree: true }) ?? []).filter(each => each instanceof CSSAnimation && each.animationName === 'leave');
      void Promise.allSettled(fades.map(each => each.finished)).then(() => { if (current) setWay({ id, at: 'gone' }); });
    }
    return () => { current = false; window.clearTimeout(timer); };
  }, [staying, phase, stage, id]);

  useEffect(() => {
    if (stage !== 'arriving') return undefined;
    const timer = window.setTimeout(() => setWay(undefined), GUARD_MS);
    return () => window.clearTimeout(timer);
  }, [stage, id]);

  useLayoutEffect(() => {
    const before = shown.current, hand = byHand.current, frame = frameOf(stack.current);
    byHand.current = false;
    // Its height as it stands now is where the next card's frame starts from.
    shown.current = { id, card: !on ? undefined : staying ? before.card : queue[0], height: frame?.offsetHeight ?? 0 };
    if (!on || hand || before.card === undefined || before.id === id) return;
    setWay({ id, at: 'arriving' });
    if (stack.current !== null && frame !== null) settleFrame(stack.current, frame, before.height);
  }, [id, on, staying, queue]);

  return { queue: staying ? [last.card as Card, ...queue] : queue, staying, stage, stack, stepped: useCallback(() => { byHand.current = true; }, []) };
}
