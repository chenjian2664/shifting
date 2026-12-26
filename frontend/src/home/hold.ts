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
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { WaitPhase } from '@shifting/ui/slate';
import { TWICE_MS, pressedAway } from '@shifting/ui/usePopoverDismiss';
import type { CardAsk } from './askInCard';
import type { PinnedRequest } from './DecisionTimeline';
import type { DecisionNow } from './HomeCard';
import type { RefItem } from './RefChips';
import type { PointTarget } from '../assistant/pointTargets';
import { errorMessage } from '../errorMessage';
import { createListeners } from '../listeners';
import type { DecisionEventDto, PullDecisionDto } from '../types';
import { LayerCovered } from '../Zoom';

/** Every action from Home's Up front window waits this long, with Undo, before it does anything. */
export const HOLD_MS = 5000;
/** A done action's row stays this long in the past tense, then fades out. */
export const LINGER_MS = 10000;
/** A new decision while Today is open waits this long before Decide takes over. */
export const BACK_MS = 10000;

/** What a held action says: while held ("Approving"), once done ("Approved"), and its icon. */
export type HoldWords = { pending: string; done: string; icon: LucideIcon; tone?: 'success' | 'muted' | 'link'; returns?: boolean };

/** A held action. It may resolve to what it did, which then stands in place of its `done` words. */
export type HeldRun = () => Promise<string | void>;

/** What the card was, kept so its row reads the same after its notice or pick is gone. */
export type HoldSubject = {
  event?: DecisionEventDto;
  reply?: string;
  resolutionId?: string;
  verdict: string;
  /** The short key of what it is about, such as "repo#34". */
  itemKey: string;
  /** Who or what raised it, such as "Claude · task title". */
  by: string;
  /** The options a question offered, the one sent, and the recommended one, for the row's expanded view. */
  options?: string[];
  chosen?: number;
  recommended?: number;
  /** The linked items, drawn as chips when the row opens. */
  refs?: RefItem[];
  /** The events of the requests its card stood for, which its action settles too. */
  covers?: string[];
  /** The words of the row's button that started it, whose box it keeps. */
  button?: string;
  /** The updates it marks as read or puts off, by their keys. */
  updates?: readonly string[];
  /** The user's own pull request it is a step of, "owner/repo#34" in lower case. Home and My work both offer those, and each shows one asked for on the other. */
  pull?: string;
  /** The route that shows where it was clicked, when that is more than its page. */
  link?: string;
};

export type Held = HoldWords & HoldSubject & {
  key: string;
  at: number;
  phase: 'held' | 'running' | 'done' | 'failed';
  doneAt: number | null;
  error: string | null;
  /** The action stopped itself before it did anything, so nothing was decided and `error` says all of it. */
  stopped?: boolean;
  /** The row is open, so it stays until folded again. */
  open: boolean;
  /** How it ended has been on screen, or the user closed the window's own word of it. */
  told?: boolean;
  /** Its page was left after that. It says nothing there any more, whose cards and rows then stand as the reads say. */
  past?: boolean;
};

/** What an action throws when it stops itself before it does anything, with the whole of what to tell the user. */
export class Stopped extends Error {}

/** Where a held action stands at `now`: still undoable, lingering in the past tense, or gone from the window. */
export function holdState(held: Held, now: number): 'held' | 'running' | 'lingering' | 'gone' {
  if (held.phase === 'held') return 'held';
  if (held.phase === 'running') return 'running';
  if (held.open) return 'lingering';
  return held.doneAt !== null && now - held.doneAt <= LINGER_MS ? 'lingering' : 'gone';
}

/** Whole seconds of the hold left, from 5 to 1, for words that can't hold Slate's own countdown, such as a tip. */
export const undoSeconds = (held: Pick<Held, 'at'>, now: number): number =>
  Math.min(HOLD_MS / 1000, Math.max(1, Math.ceil((held.at + HOLD_MS - now) / 1000)));

/** An action as its card shows it; one that failed gives the card back its buttons. */
export const actingOf = ({ key, at, phase, pending, done }: Held): Acting | undefined =>
  phase === 'failed' ? undefined : { label: phase === 'done' ? done : pending, at, phase, onUndo: () => undo(key) };

/** That an action failed, where nothing on screen says which one it was. One that stopped itself says all of it in its reason. */
export const failedWords = ({ pending }: Pick<Held, 'pending'>): string => `${pending.replace(/…$/, '')} failed`;

/** Once done, an action stands for its work this long at most: by then what it did shows, or the work still needs it. */
const SETTLES_MS = 60_000;

/** Whether a done action no longer says where its work stands, which last changed at `at`. */
export const holdOver = ({ phase, doneAt }: Held, at: string): boolean =>
  phase === 'done' && (Date.now() - (doneAt ?? 0) > SETTLES_MS || Date.parse(at) > (doneAt ?? 0));

/** Actions shown as rows. A held action shows inside its own card instead. */
export function shownHolds(holds: readonly Held[], now: number): Held[] {
  return holds.filter(held => { const state = holdState(held, now); return state === 'running' || state === 'lingering'; });
}

const kept = new Map<string, unknown>();
const keptChanged = createListeners();

/**
 * A card's own state, such as a picked answer, under a key that starts with the card's. The user can step past a card while its action
 * waits, so Undo or a failure must bring it back as the user left it. It is the same in every place that shows the card, such as Home and the
 * pull request's page over it.
 */
export function useKept<T>(card: string, name: string, initial: T): [T, (value: T) => void] {
  const key = `${card}\n${name}`;
  const [value, setValue] = useState<T>(() => kept.has(key) ? kept.get(key) as T : initial);
  useEffect(() => {
    // What is let go of still stands on the card until that goes too.
    const follow = () => { if (kept.has(key)) setValue(kept.get(key) as T); };
    follow();
    return keptChanged.subscribe(follow);
  }, [key]);
  const keep = useCallback((next: T) => {
    kept.set(key, next);
    setValue(next);
    keptChanged.notify();
  }, [key]);
  return [value, keep];
}

/** Lets go of what a card kept, once its action is done. */
export function forgetKept(card: string): void {
  for (const key of [...kept.keys()]) if (key.startsWith(`${card}\n`)) kept.delete(key);
}

/** Leads the key of what waits on My work. Everything else that waits belongs on Home. */
export const WORK_HOLD = 'work:';
type HoldPage = 'home' | 'work';
const pageOf = (key: string): HoldPage => key.startsWith(WORK_HOLD) ? 'work' : 'home';

/**
 * What waits in this window on the user's own click, runs, or has ended, whichever page it was clicked on. There is one list, so a look at another
 * page takes away no Undo, and the same thing can't be asked for twice. It is held in memory: what still waits when Shifting quits has done
 * nothing, and its card asks again.
 */
let list: readonly Held[] = [];
/** What each of them does, until it is done or taken back. */
const runs = new Map<string, { run: HeldRun; timer: ReturnType<typeof setTimeout> }>();
/** What shows its own actions now: a card or a row, by its action's key, and Home, whose tab row names whatever waits, runs or was just done there. */
let places: readonly string[] = [];
const HOME = 'home';

const { subscribe, notify } = createListeners();
const read = () => list;
const readPlaces = () => places;
/** Whether a part of a card failed and the card is done since. It goes, and its word of the failure with it. */
const isLeft = (part: Held, all: readonly Held[]): boolean => part.phase === 'failed'
  && all.some(({ key, phase, doneAt }) => phase === 'done' && part.key.startsWith(`${key}:`) && (doneAt ?? 0) >= part.at);
/** A part of a card waits under the card's key and a name of its own. A failure is said with its reason, which only its card does. */
const isShown = (held: Held, all = list): boolean => places.some(place => held.key === place || held.key.startsWith(`${place}:`) && !isLeft(held, all))
  || held.phase !== 'failed' && pageOf(held.key) === 'home' && places.includes(HOME);
const set = (next: readonly Held[]) => {
  const news = (held: Held) => held.doneAt !== null && held.told !== true && isShown(held, next);
  list = next.some(news) ? next.map(held => news(held) ? { ...held, told: true } : held) : next;
  notify();
};
const patch = (key: string, change: Partial<Held>) => set(list.map(held => held.key === key ? { ...held, ...change } : held));

/** Whether an action still waits or runs, so its card or its row stays as it is. */
export const isActing = ({ phase }: Held): boolean => phase === 'held' || phase === 'running';

export type Hold = (key: string, words: HoldWords, subject: HoldSubject, run: HeldRun) => void;

/** Lets an action wait HOLD_MS with Undo, then runs it. One that waits or runs already goes on as it is. */
export const hold: Hold = (key, words, subject, run) => {
  if (list.some(held => held.key === key && isActing(held))) return;
  runs.set(key, { run, timer: setTimeout(() => { void start(key, run); }, HOLD_MS) });
  set([...list.filter(held => held.key !== key), { ...words, ...subject, key, at: Date.now(), phase: 'held', doneAt: null, error: null, stopped: false, open: false, told: false, past: false }]);
  pressedAway();
};

async function start(key: string, run: HeldRun): Promise<void> {
  patch(key, { phase: 'running' });
  try {
    const did = await run();
    runs.delete(key);
    forgetKept(key);
    const done = { phase: 'done' as const, doneAt: Date.now(), ...did !== undefined && { done: did } };
    set(list.map(held => held.key === key ? { ...held, ...done } : held.phase === 'failed' && held.key.startsWith(`${key}:`) ? { ...held, told: false } : held));
  }
  catch (cause) { patch(key, { phase: 'failed', doneAt: Date.now(), error: errorMessage(cause), stopped: cause instanceof Stopped }); }
}

/** Takes back an action that still waits, before it did anything. */
export function undo(key: string): void {
  const held = list.find(each => each.key === key);
  if (held?.phase !== 'held' || Date.now() - held.at < TWICE_MS) return;
  clearTimeout(runs.get(key)?.timer);
  runs.delete(key);
  set(list.filter(each => each !== held));
  pressedAway();
}

/** Lets an action that failed wait and run once more. */
export function again(key: string): void {
  const held = list.find(each => each.key === key), did = runs.get(key);
  if (held?.phase === 'failed' && did !== undefined) hold(key, held, held, did.run);
}

/**
 * What Try again does on the card whose action was `lost`. The step the card itself offers goes with what stands in its fields by now; anything else,
 * such as Later, goes once more as it was asked.
 */
export const retryOf = <T,>(lost: Held | undefined, { pending }: { pending?: string }, step: T): T | (() => void) => lost === undefined || lost.pending === pending ? step : () => again(lost.key);

/** Whether nothing has said yet how an action ended, read once everything on screen has drawn. */
export const unsaid = (key: string): boolean => list.some(held => held.key === key && held.told !== true);

/** The user has closed the window's word of how an action ended. */
export const close = (key: string): void => patch(key, { told: true });

/** Opens a row of what an action did, or folds it. Folding starts its linger again, so it does not vanish the moment it closes. */
export const toggle = (key: string): void =>
  set(list.map(held => held.key !== key ? held : { ...held, open: !held.open, doneAt: held.open && held.doneAt !== null ? Date.now() : held.doneAt }));

/** For tests: nothing waits, and nothing has ended. */
export function forgetHolds(): void {
  runs.forEach(({ timer }) => clearTimeout(timer));
  runs.clear();
  set([]);
}

export const useHolds = (): readonly Held[] => useSyncExternalStore(subscribe, read, read);

/** One page's own actions: what waits or runs, and what has ended since the page was last left. */
export function usePageHolds(page: HoldPage): readonly Held[] {
  const holds = useHolds();
  return useMemo(() => holds.filter(({ key, past }) => pageOf(key) === page && !past), [holds, page]);
}

/** The same for the page itself, once: what ended while it showed is over when it is left. */
export function useHoldPage(page: HoldPage): readonly Held[] {
  useEffect(() => () => set(list.map(held => pageOf(held.key) === page && held.told === true ? { ...held, past: true } : held)), [page]);
  return usePageHolds(page);
}

/** Whether the app's page is in view: the Assistant's bar and a task's card lie over it, and leave what is beside them in sight. */
export const PageInView = createContext<boolean | null>(null);

/** Says that what calls it shows the action of this key and how it ends, that it is Home, or why a question was refused, while it is in view. */
export function useShowsHold(key: string | null): void {
  const covered = useContext(LayerCovered), inView = useContext(PageInView) ?? !covered;
  useLayoutEffect(() => {
    if (key === null || !inView) return undefined;
    places = [...places, key];
    set(list);
    return () => {
      places = places.toSpliced(places.indexOf(key), 1);
      set(list);
    };
  }, [key, inView]);
}

export const useHomeShows = (): void => useShowsHold(HOME);
/** Whether something in view says that it shows this. */
export const isInView = (key: string): boolean => places.includes(key);

/** What brings an action back on screen itself, such as the card of one that failed, has drawn it by then. */
export const DRAWN_MS = 50;

/** What waits, runs or has just ended while nothing on screen shows it, for the window to say. */
export function useAwayHolds(): readonly Held[] {
  const holds = useHolds(), shown = useSyncExternalStore(subscribe, readPlaces, readPlaces);
  const [away, setAway] = useState<readonly Held[]>([]);
  useEffect(() => {
    const timer = setTimeout(() => setAway(holds.filter(held => held.told !== true && !isShown(held))), DRAWN_MS);
    return () => clearTimeout(timer);
  }, [holds, shown]);
  // One taken back, or said elsewhere, goes at once. Why one failed waits like a new one, since its own card may say it by then.
  return away.filter(({ key }) => holds.some(held => held.key === key && held.told !== true));
}

/** An action on one part of a card, such as posting one of its comments. It waits with Undo like any other, and its card stays. */
export type PartHold = {
  hold: (words: HoldWords, subject: Partial<HoldSubject>, run: HeldRun) => void;
  /** Where the action stands while it waits or runs. */
  acting?: Acting;
  /** Why it failed, and when it did. */
  failed?: string;
  failedAt?: number;
};

/** A card's own action while it waits since `at`, runs, or has just run, in place of the card's buttons, which stay off until it ends. */
export type Acting = { label: string; at: number; phase: WaitPhase; onUndo: () => void };

/**
 * A card drawn in the Up front window: its actions go through the window's hold, and the window adds what the card shows of its own,
 * such as its linked items. Outside the window there is no scope and actions run at once.
 */
export type HoldScope = {
  hold: (words: HoldWords, run: HeldRun, subject?: Partial<HoldSubject>) => void;
  /**
   * Drawn small, with one question and its answer and none of its history: in the details beside My work, or in the card of a task beside the
   * Assistant's bar, whose own arrow opens the task.
   */
  small?: 'panel' | 'corner';
  /** Puts the card away for good, in place of a result's own Dismiss, which waits for Undo a second time. */
  clear?: () => void;
  /** The facts of the pull request a question's card is about, whose number opens it. */
  pullFacts?: ReactNode;
  /** An FYI card uses Mark read instead of Dismiss. */
  fyi?: boolean;
  holdButton?: ReactNode;
  /** Its conversation with Home's composer. */
  ask?: CardAsk;
  /** The card's history; a decision card hands it the item that waits on the user, and a request card its request, which the history ends in. */
  timeline?: (now?: DecisionNow, request?: PinnedRequest) => ReactNode;
  part?: (name: string) => PartHold;
  /** Why the card's last action failed, which brought the card back. */
  failed?: string;
  /** The card's own action while it waits or runs. */
  acting?: Acting;
  /** What the bar points at when this card is picked. */
  point?: PointTarget;
  /** What the card stands for on its pull request. */
  merged?: PullDecisionDto;
};

export const HoldContext = createContext<HoldScope | null>(null);

export const useHoldScope = (): HoldScope | null => useContext(HoldContext);
