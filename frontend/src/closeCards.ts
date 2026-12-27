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
import { createContext, useContext, useEffect } from 'react';

/** The card a screen is drawn in, by its key; null for a page, which stays ready when it is left. */
export const CardKey = createContext<string | null>(null);

/** A screen that can hold unsaved work, as its card asks and tells it. */
type Holder = {
  unsaved: () => boolean;
  /** Opens its question, and returns what takes that back without an answer. */
  ask: (yes: () => void, no: () => void) => () => void;
  /** Hears that the card closes. */
  left?: () => void;
};

type Screen = Holder & { card: string };
/** Those in cards, the one opened last at the end. */
const screens: Screen[] = [];
/** The question that is open: how it ends without a yes, and what else the press that led to it does after one. */
let question: { screen: Screen; drop: () => void; then: (() => void)[] } | null = null;
/** Every card said yes, so what runs now may close them. */
let agreed = false;

/** The card that asks and what lies on it, each marked for css/zoom.css. */
let marked: [part: Element, mark: 'data-asks' | 'data-aside'][] = [];
let timer: number | undefined;

function unmark(): void {
  window.clearTimeout(timer);
  marked.forEach(([part, mark]) => part.removeAttribute(mark));
  marked = [];
}

/** Brings a card into sight: the cards after it and a web page over them go aside. */
function bringOut(card: string): void {
  unmark();
  const layer = document.querySelector(`.zoom-layer[data-card="${CSS.escape(card)}"]`);
  if (layer !== null) marked.push([layer, 'data-asks']);
  for (let over = layer?.nextElementSibling; over?.matches('.zoom-layer'); over = over.nextElementSibling) marked.push([over, 'data-aside']);
  document.querySelectorAll('.inapp-browser-overlay:not(.is-beside)').forEach(page => marked.push([page, 'data-aside']));
  marked.forEach(([part, mark]) => part.setAttribute(mark, ''));
}

/** Has the card this screen is in ask it before it closes. Says whether it is in one: nobody asks a page. */
export function useAskedToClose({ unsaved, ask, left }: Holder): boolean {
  const card = useContext(CardKey);
  useEffect(() => {
    if (card === null) return;
    const screen = { card, unsaved, ask, left };
    screens.push(screen);
    return () => {
      screens.splice(screens.indexOf(screen), 1);
      if (question?.screen === screen) question.drop();
    };
  }, [ask, card, left, unsaved]);
  return card !== null;
}

/** Whether some card has unsaved work that nobody was asked about. */
export const holdsUnsaved = (): boolean => !agreed && screens.some(({ unsaved }) => unsaved());

/** Takes the open question back, as a no does: what is asked for now counts. */
export const dropQuestion = (): void => question?.drop();

/** Runs `act` at once unless a question is open, else after its yes. */
export function onYes(act: () => void): void {
  if (question === null) act();
  else question.then.push(act);
}

/**
 * Runs `act`, which closes every card but those that `stay`. Each that goes and holds unsaved work asks first, the one opened last before the
 * others, and is in sight meanwhile. Nothing has changed until all of them said yes, so a no leaves everything as it was, and `kept` hears it.
 */
export function closeCards(act: () => void, stay: readonly string[] = [], kept?: () => void): void {
  if (agreed) { act(); return; }
  dropQuestion();
  const going = () => screens.filter(({ card }) => !stay.includes(card));
  const said = new Set<Screen>(), then: (() => void)[] = [];
  const next = (): void => {
    question = null;
    // Looked for each time: a card can close or open while another one asks.
    const screen = going().findLast(each => !said.has(each) && each.unsaved());
    if (screen === undefined) {
      // What went aside goes for good now, or comes back if it stays after all.
      if (said.size > 0) timer = window.setTimeout(unmark, 400);
      going().forEach(({ left }) => left?.());
      agreed = true;
      try { act(); }
      finally { agreed = false; }
      then.forEach(run => run());
      return;
    }
    said.add(screen);
    bringOut(screen.card);
    const drop = () => {
      question = null;
      takeBack();
      unmark();
      kept?.();
    };
    const takeBack = screen.ask(next, drop);
    question = { screen, drop, then };
  };
  next();
}
