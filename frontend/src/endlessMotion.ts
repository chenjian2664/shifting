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

// While an animation of a background runs, Chromium goes over the whole page at every refresh of the screen, however seldom what is seen
// changes. So these are paused as they start and moved on from here, each only when it changes.

/** They all move on one clock, so that several share a frame. */
const TICK_MS = 50;
/** How long each stays as it is before its next change, and before the one after that. */
const RESTS: Partial<Record<string, [number, number]>> = { 'slate-shimmer': [50, 50], 'agt-plan-light': [50, 50], 'field-caret': [800, 400] };
/** How soon one that App.tsx holds still behind another app is looked at again. It runs by itself from when it is let go until then. */
const HELD_MS = 1000;

document.addEventListener('animationstart', ({ animationName, target }) => {
    const rests = RESTS[animationName];
    if (rests === undefined || !(target instanceof Element)) {
        return;
    }
    const motion = target.getAnimations().find(each => each instanceof CSSAnimation && each.animationName === animationName);
    const rest = (now: number, next: number): void => {
        window.setTimeout(() => {
            // Its element is gone or hidden, or no longer has it. A new time would bring it back.
            if (motion === undefined || motion.playState === 'idle') {
                return;
            }
            if (target.closest('.is-inactive') !== null) {
                window.setTimeout(rest, HELD_MS, now, next);
                return;
            }
            motion.pause();
            motion.currentTime = Number(motion.currentTime) + now;
            rest(next, now);
        }, Math.ceil(now - performance.now() % TICK_MS));
    };
    motion?.pause();
    rest(...rests);
});
