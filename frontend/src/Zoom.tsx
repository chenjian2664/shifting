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
import { Activity, createContext, memo, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import type { ZoomedReference } from './githubReference';
import { readPageOpening } from './pageOpening';
import { resizeCard } from './resizeCard';
import './css/zoom.css';

/**
 * Whether another layer, the Assistant, or the embedded browser is drawn above this page or layer. Only the top
 * answers Escape, and a covered page keeps its native modals closed: they paint in the browser's
 * top layer, over anything opened after them.
 */
export const LayerCovered = createContext(false);

/**
 * A layer shown as the page beside the work list, like a task's page: full size without the card's backdrop or its
 * full-screen toggle, and Escape leaves it alone, as it leaves any page.
 */
export const ZoomAsPage = createContext(false);

/** Draws a page of the app inside another one, such as an issue in a tab beside a task. */
export const PageView = createContext<((target: ZoomedReference, onClose: () => void) => ReactNode) | null>(null);

/**
 * A page kept as it was left while another is on screen: its tab, scroll and unsent text stay, its effects stop, and it is not drawn
 * again until it shows. One that has not shown yet is not drawn at all.
 */
export const KeptPage = memo(function KeptPage({ shown, children }: { shown: boolean; children: ReactNode }) {
  const pageView = useContext(PageView);
  const drawn = useRef(pageView);
  if (shown) drawn.current = pageView;
  const visited = useRef(shown);
  visited.current ||= shown;
  // Style rules that look for an open page skip one marked as kept, which is still in the document.
  return visited.current && <PageView.Provider value={drawn.current}><div style={{ display: 'contents' }} data-kept={shown ? undefined : ''}>
    <Activity mode={shown ? 'visible' : 'hidden'}>{children}</Activity></div></PageView.Provider>;
}, (before, now) => !before.shown && !now.shown);

/** Whether this page is in a tab beside a task's conversation, whose tab closes it. */
export const PageInTab = createContext(false);

/** Back or Forward is about to close the card on top. A listener that prevents it runs the event's `detail` itself. */
export const LEAVE_PAGE = 'shifting:leave-page';

/** Whether Back or Forward would close this card: it is on top, with no web page over it. A page stays ready instead. */
export const BackLeaves = createContext(false);

/** Asks before Back drops a card's unsaved work; `leave` runs what it is given at once when there is none. A card Back leaves some other way is not `active`. */
export function useLeavePage(leave: (act: () => void) => void, active = true): void {
  const asks = useContext(BackLeaves) && active;
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => {
    if (!asks) return;
    const listen = (event: Event) => {
      event.preventDefault();
      latest.current((event as CustomEvent<() => void>).detail);
    };
    window.addEventListener(LEAVE_PAGE, listen);
    return () => window.removeEventListener(LEAVE_PAGE, listen);
  }, [asks]);
}

export type ZoomControls = {
  full: boolean;
  toggle: () => void;
  close: () => void;
};

/** Escape closes a card from either size. Both sizes leave the work list usable. */
export function useZoom(onClose: () => void, open = true): ZoomControls & { cardClass: string } {
  /** The size picked on this card; until then it follows Settings. */
  const [picked, setPicked] = useState<boolean | null>(null);
  const covered = useContext(LayerCovered);
  const page = useContext(ZoomAsPage);
  const full = page || (picked ?? readPageOpening() === 'fullscreen');
  useEffect(() => {
    // A layer closed from outside, such as by the route, must not reopen at the size picked before.
    if (!open) { setPicked(null); return; }
    if (covered || page) return;
    const leave = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      // An editor or a terminal answers Escape itself.
      if (event.target instanceof Element && event.target.closest('.cm-editor, .xterm') !== null) return;
      // A dialog over the card closes itself, and its key still arrives here.
      if (document.querySelector('dialog:modal') !== null) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', leave);
    return () => window.removeEventListener('keydown', leave);
  }, [covered, onClose, open, page]);
  return { full, close: onClose, toggle: () => setPicked(!full), cardClass: `zoom-card${page ? ' is-full is-page' : full ? ' is-full' : ''}` };
}

/** The backdrop that dims the page under a card, also one in full screen, which grows over it. `hidden` while the card is a pane of its page; a page has none. */
export function ZoomScrim({ onClose, hidden }: { onClose: () => void; hidden?: boolean }) {
  return !useContext(ZoomAsPage) && <div className="zoom-scrim" data-dismiss="" hidden={hidden} onMouseDown={onClose} />;
}

/**
 * Takes the keyboard into a card or a page while it is `open`, and gives it back to what had it, unless the user pressed something beside it,
 * which has it by then. One that was put away and comes back has the caret in the words it was left in.
 */
export function useKeyboardIn(root: RefObject<HTMLElement | null>, open = true): void {
  const words = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const page = root.current;
    if (!open || page === null) return undefined;
    const before = document.activeElement, left = words.current;
    left?.focus({ preventScroll: true });
    if (left === null || document.activeElement !== left) page.focus();
    const follow = ({ target }: FocusEvent) => { words.current = target instanceof HTMLElement && target.matches('input, textarea, [contenteditable]') ? target : null; };
    page.addEventListener('focusin', follow);
    return () => {
      page.removeEventListener('focusin', follow);
      const now = document.activeElement;
      if (before instanceof HTMLElement && before.isConnected && (now === document.body || page.contains(now))) before.focus({ preventScroll: true });
    };
  }, [open, root]);
}

/** The layer's own controls, wearing the button chrome of whichever header bar draws them. */
export function ZoomActions({ full, toggle, close, label, className }: ZoomControls & {
  /** What the close button says it closes, such as `task`. */
  label: string;
  className: string;
}) {
  const page = useContext(ZoomAsPage);
  return (
    <>
      {!page && <Button variant="ghost" size="icon-sm" className={className} type="button"
        title={full ? 'Exit full screen' : 'Enter full screen'}
        aria-label={full ? 'Exit full screen' : 'Enter full screen'}
        aria-pressed={full} onClick={event => resizeCard(event.currentTarget.closest<HTMLElement>('.zoom-card'), toggle)}>
        {full
          ? <Minimize2 size={16} aria-hidden="true" />
          : <Maximize2 size={16} aria-hidden="true" />}
      </Button>}
      <Button variant="ghost" size="icon-sm" className={className} type="button"
        title={page ? 'Close' : 'Close (Esc)'} aria-label={`Close ${label}`} onClick={close}>
        <X size={16} aria-hidden="true" />
      </Button>
    </>
  );
}
