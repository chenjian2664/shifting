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
import { flushSync } from 'react-dom';
import { NATIVE_VIEWS } from './nativeViews';

const SIZE: KeyframeAnimationOptions = { id: 'card-size', duration: 140, easing: 'ease-out' };

/** The box the card shows now, half way to another size included. */
function shown(card: HTMLElement): DOMRect {
  const { left, top, width, height } = card.getBoundingClientRect();
  const [above = 0, right = above, below = above] = [...getComputedStyle(card).clipPath.split(' round ')[0].matchAll(/-?[\d.]+(?=px)/g)].map(Number);
  return new DOMRect(left, top, width - right, height - below);
}

/**
 * Takes a card to another size, such as full screen, from its edges to the new ones. What is in it is laid out once, for the size it gets, and goes
 * along with the card's corner. Pressed again half way, it turns round from there. At once with Reduce Motion, and where it holds a view of
 * macOS's own.
 */
export function resizeCard(card: HTMLElement | null, change: () => void): void {
  if (card === null) { change(); return; }
  const from = shown(card), round = getComputedStyle(card).borderRadius;
  card.getAnimations().find(each => each.id === SIZE.id)?.cancel();
  flushSync(change);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || card.querySelector(NATIVE_VIEWS) !== null) return;
  const { left, top, width, height } = card.getBoundingClientRect();
  // Where it still shows more than its new size, a shadow without a blur is the sheet around it. Its own edge and shadow come once it is there.
  const sheet = { boxShadow: '0 0 0 100vmax var(--background)', borderColor: 'transparent' };
  card.animate([
    { ...sheet, translate: `${from.left - left}px ${from.top - top}px`, clipPath: `inset(0 ${width - from.width}px ${height - from.height}px 0 round ${round})` },
    { ...sheet, translate: '0 0', clipPath: `inset(0 round ${getComputedStyle(card).borderRadius})` },
  ], SIZE);
}
