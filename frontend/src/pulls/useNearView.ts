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
import { useEffect, useRef, useState, type RefObject } from 'react';

type Place = { near: boolean; height?: number };

/**
 * Whether `card` is within a screen of what `view` shows, and how high it was when it last went further away. A null `view` watches
 * nothing. A card stays near while `inUse`, as taking its content off the page would lose what the user has there.
 */
export function useNearView(card: RefObject<HTMLElement | null>, view: RefObject<HTMLElement | null> | null, inUse: () => boolean): Place {
  const [place, setPlace] = useState<Place>({ near: false });
  const latest = useRef(inUse);
  latest.current = inUse;
  useEffect(() => {
    if (view === null || card.current === null) return;
    const watch = new IntersectionObserver(entries => {
      const { isIntersecting: near, boundingClientRect: { height } } = entries[entries.length - 1];
      // Behind another tab nothing has a box, and every card would lose its height and its place.
      if (height === 0 || (!near && latest.current())) return;
      setPlace(place => place.near === near ? place : { near, height });
    }, { root: view.current, rootMargin: '100% 0px' });
    watch.observe(card.current);
    return () => {
      watch.disconnect();
      setPlace(place => place.near ? { near: false, height: place.height } : place);
    };
  }, [card, view]);
  return place;
}
