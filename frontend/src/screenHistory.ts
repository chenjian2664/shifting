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
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef } from 'react';
import type { ZoomedReference } from './githubReference';
import type { InAppBrowserTab } from './types';
import type { PageTarget } from './workListOpening';

/** What stands over the route's page: the page a work-list row opened, cards with the last one on top, and the web page in front. */
export type Screen = { page: PageTarget | null; cards: ZoomedReference[]; web: string | null };

/**
 * A step of the window's history. `from` is where its web page stood in its own history when it came to the front, and `top` how far it
 * went since.
 */
export type Step = Screen & { hash: string; from: number; top: number };

export function layerKey(layer: ZoomedReference): string {
  if (layer.kind === 'work') return `work:${layer.workspaceId}:${layer.itemId}`;
  if (layer.kind === 'task') return `task:${layer.workspaceId}:${layer.taskId}`;
  if (layer.kind === 'review') return `review:${layer.workspaceId}:${layer.reviewId}`;
  if (layer.kind === 'cherry-pick') return `cherry:${layer.workspaceId}:${layer.executionId}`;
  return layer.kind === 'jira'
    ? `jira:${layer.connectionId}/${layer.cloudId}/${layer.issueId}`
    : `${layer.kind}:${layer.workspaceId ?? (layer.kind === 'pull' && layer.accountId !== undefined ? `account:${layer.accountId}` : '')}:${layer.repo}#${layer.number}`;
}

/** The target without what it was asked to do once, such as sending a drafted instruction, which coming back to it must not repeat. */
export function seen(target: ZoomedReference): ZoomedReference {
  return target.kind === 'jira' ? { kind: 'jira', connectionId: target.connectionId, cloudId: target.cloudId, issueId: target.issueId } : target;
}

/** How many pages stay ready, the one on screen included, as a workspace keeps its tasks. */
const KEPT_PAGES = 3;

/** The pages kept ready once `page` is on screen, the latest first. */
export function keepPage(kept: PageTarget[], page: PageTarget): PageTarget[] {
  return [page, ...kept.filter(other => layerKey(other) !== layerKey(page)).map(other => seen(other) as PageTarget)].slice(0, KEPT_PAGES);
}

const seenScreen = ({ page, cards, web }: Screen): Screen => ({ page: page === null ? null : seen(page) as PageTarget, cards: cards.map(seen), web });

type Shown = Screen & { hash: string };

const sameTarget = (a: ZoomedReference | null, b: ZoomedReference | null) => (a === null ? '' : layerKey(a)) === (b === null ? '' : layerKey(b));
const samePage = (a: Shown, b: Shown) => a.hash === b.hash && sameTarget(a.page, b.page);
/** Whether every card of `under` is there, in its place. */
const holds = (cards: ZoomedReference[], under: ZoomedReference[]) => under.length <= cards.length && under.every((card, index) => layerKey(card) === layerKey(cards[index]));
const sameCards = (a: ZoomedReference[], b: ZoomedReference[]) => a.length === b.length && holds(a, b);

export function sameScreen(a: Shown, b: Shown): boolean {
  return samePage(a, b) && a.web === b.web && sameCards(a.cards, b.cards);
}

/** Whether closing something of `step` leaves `under`. Leaving a page for the one it stands over opens that one, so it does not count. */
export function covers(step: Shown, under: Shown): boolean {
  return samePage(step, under) && (under.web === null || step.web === under.web) && holds(step.cards, under.cards) && !sameScreen(step, under);
}

/** The step before `at` that shows `under`, with only steps over it in between; null when there is none to go back to. */
export function stepUnder(steps: Shown[], at: number, under: Shown): number | null {
  for (let index = at - 1; index >= 0; index--) {
    if (sameScreen(steps[index], under)) return index;
    if (!covers(steps[index], under)) return null;
  }
  return null;
}

/** The nearest step that way which shows something else than `at` does; null at the end. */
export function nextStep(steps: Shown[], at: number, direction: -1 | 1): number | null {
  for (let index = at + direction; steps[index] !== undefined; index += direction) {
    if (!sameScreen(steps[index], steps[at])) return index;
  }
  return null;
}

/**
 * Makes everything that opens a step of the window's own history, and closing it the way back to what was under it. `show` puts a step on
 * screen, and settles once a web page it needs or no longer needs is on its way.
 */
export function useScreenHistory({ page, cards, web, tabs, show }: Screen & { tabs: InAppBrowserTab[]; show: (screen: Screen) => Promise<void> | void }): {
  canGoBack: boolean;
  canGoForward: boolean;
  /** Goes a step back or forward within the web page in front; false when it has none that way. */
  goInPage: (direction: -1 | 1) => boolean;
  /** Goes to the step before or after this one; false when there is none that way. */
  go: (direction: -1 | 1) => boolean;
  /** What that step shows; null when there is none that way. */
  ahead: (direction: -1 | 1) => Screen | null;
} {
  // Kept beside the browser's history by entry: a reload starts it over, and its older entries then show their route alone.
  const steps = useRef(new Map<string, Step>());
  /** The route the app shows, which follows the address one event later. */
  const route = useRef(window.location.hash);
  /** The entry being gone to, until it is there, and what was on screen when it was asked for. */
  const going = useRef<{ key: string; over: Screen } | null>(null);
  /** The step whose web page is still on its way to or from the front. */
  const settling = useRef<Screen | null>(null);
  /** The page's place after the steps asked of it, until it reports its own. */
  const asked = useRef<{ id: string; seen: number; place: number } | null>(null);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const tab = tabs.find(each => each.id === web);
  const place = tab?.step ?? 0;
  const latest = useRef({ page, cards, web, tabs, tab, place, show });
  latest.current = { page, cards, web, tabs, tab, place, show };

  const stepOf = useCallback((entry: NavigationEntry): Step => {
    const step = steps.current.get(entry.key) ?? { page: null, cards: [], web: null, hash: new URL(entry.url).hash, from: 0, top: 0 };
    // A page closed for good is no longer part of the step.
    return step.web === null || latest.current.tabs.some(each => each.id === step.web) ? step : { ...step, web: null };
  }, []);

  const arrive = useCallback(() => {
    const { key } = window.navigation.currentEntry;
    if (going.current !== null && going.current.key !== key) return;
    const now = latest.current;
    const over = going.current?.over ?? now;
    going.current = null;
    route.current = window.location.hash;
    const there = stepOf(window.navigation.currentEntry);
    // What opened or closed while the step was on its way stays, and counts from that step.
    const step: Screen = {
      page: sameTarget(over.page, now.page) ? there.page : now.page,
      cards: sameCards(over.cards, now.cards) ? there.cards : now.cards,
      web: over.web === now.web ? there.web : now.web,
    };
    settling.current = step.web === now.web ? null : step;
    void Promise.resolve(latest.current.show(step)).finally(() => {
      if (settling.current !== step) return;
      settling.current = null;
      redraw();
    });
    redraw();
  }, [stepOf]);

  const travel = useCallback((key: string) => {
    going.current = { key, over: latest.current };
    // A newer move takes over from this one, which then never lands.
    const stopped = () => {
      if (going.current?.key !== key) return;
      going.current = null;
      arrive();
    };
    const { committed, finished } = window.navigation.traverseTo(key);
    committed.catch(stopped);
    finished.catch(stopped);
    redraw();
  }, [arrive]);

  useEffect(() => {
    const changed = (event: Event) => {
      const { navigationType } = event as Event & { navigationType: string | null };
      const { key } = window.navigation.currentEntry;
      const hash = window.location.hash;
      if (navigationType === 'push') {
        const { web: front, place: from } = latest.current;
        steps.current.set(key, { page: null, cards: [], web: front, hash, from, top: from });
        // The route's own event follows, late where the page it names is still being read.
        going.current = hash === route.current ? null : { key, over: latest.current };
      }
      if (navigationType === 'replace') {
        const step = steps.current.get(key);
        if (step !== undefined) step.hash = hash;
        route.current = hash;
      }
      redraw();
    };
    // Between two routes the route's own event follows, and both are shown at once.
    const popped = () => { if (window.location.hash === route.current) arrive(); };
    window.navigation.addEventListener('currententrychange', changed);
    window.addEventListener('popstate', popped);
    window.addEventListener('hashchange', arrive);
    return () => {
      window.navigation.removeEventListener('currententrychange', changed);
      window.removeEventListener('popstate', popped);
      window.removeEventListener('hashchange', arrive);
    };
  }, [arrive]);

  // With every draw and at once: run later, it would take what a step has just replaced for something newly opened.
  useLayoutEffect(() => {
    if (asked.current !== null && asked.current.seen !== place) asked.current = null;
    if (going.current !== null || window.location.hash !== route.current) return;
    const { currentEntry } = window.navigation;
    const step = stepOf(currentEntry);
    const shown = { page, cards, web, hash: route.current };
    if (sameScreen(step, shown)) {
      settling.current = null;
      steps.current.set(currentEntry.key, { ...step, top: Math.max(step.top, place) });
      return;
    }
    if (settling.current !== null) return;
    if (covers(step, shown)) {
      const entries = window.navigation.entries();
      const under = stepUnder(entries.map(stepOf), currentEntry.index, shown);
      if (under !== null) {
        travel(entries[under].key);
        return;
      }
      steps.current.set(currentEntry.key, { ...step, ...seenScreen(shown) });
    }
    else {
      window.history.pushState(null, '');
      steps.current.set(window.navigation.currentEntry.key, { ...seenScreen(shown), hash: route.current, from: place, top: place });
      const kept = new Set(window.navigation.entries().map(entry => entry.key));
      for (const key of steps.current.keys()) if (!kept.has(key)) steps.current.delete(key);
    }
    redraw();
  });

  /** The entry a step that way leads to, counted from the one being gone to when the last step is still under way. */
  const beyond = (direction: -1 | 1): NavigationEntry | null => {
    const entries = window.navigation.entries();
    const at = going.current === null ? window.navigation.currentEntry.index : entries.findIndex(entry => entry.key === going.current?.key);
    const next = nextStep(entries.map(stepOf), at, direction);
    return next === null ? null : entries[next];
  };
  const placeNow = () => asked.current !== null && asked.current.id === web && asked.current.seen === place ? asked.current.place : place;
  const withinPage = (direction: -1 | 1): boolean => {
    if (tab === undefined || going.current !== null) return false;
    const { from, top } = stepOf(window.navigation.currentEntry);
    return direction < 0 ? tab.canGoBack && placeNow() > from : tab.canGoForward && placeNow() < Math.max(top, place);
  };
  const goInPage = (direction: -1 | 1): boolean => {
    if (web === null || !withinPage(direction)) return false;
    asked.current = { id: web, seen: place, place: placeNow() + direction };
    void (direction < 0 ? window.bridge.inAppGoBack(web) : window.bridge.inAppGoForward(web)).catch(() => { asked.current = null; });
    return true;
  };
  const go = (direction: -1 | 1): boolean => {
    const next = beyond(direction);
    if (next !== null) travel(next.key);
    return next !== null;
  };
  const ahead = (direction: -1 | 1): Screen | null => {
    const next = beyond(direction);
    return next === null ? null : stepOf(next);
  };
  const moves = useRef({ goInPage, go, ahead });
  moves.current = { goInPage, go, ahead };
  return {
    canGoBack: withinPage(-1) || beyond(-1) !== null,
    canGoForward: withinPage(1) || beyond(1) !== null,
    goInPage: useCallback(direction => moves.current.goInPage(direction), []),
    go: useCallback(direction => moves.current.go(direction), []),
    ahead: useCallback(direction => moves.current.ahead(direction), []),
  };
}
