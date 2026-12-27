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
import { refText } from '@shifting/ui/displayText';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { TriangleAlert, X } from 'lucide-react';
import { Button } from '@shifting/ui/slate';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { place, toastStack } from '../Toast';
import { WORK_HOLD, actingOf, again, close, failedWords, useAwayHolds, type Held } from './hold';
import { HoldSign } from './HoldSign';
import { showDecide } from './UpFront';

/** How long a toast says that its action ran. */
const TOLD_MS = 1600;
/** How often the toasts look for their place again. */
const LOOK_MS = 500;

/**
 * What waits on the user's own click while its page is away: each action as a toast with its time left and Undo, wherever the user is. It says when
 * the action has run, and a failure stays until it is closed or tried again. Back on its page, the card or the row says it instead.
 */
export default function HoldToasts({ onPage }: { /** Opens a page of the app with nothing over it. */ onPage: (route: string) => void }) {
  const away = useAwayHolds(), any = away.length > 0;
  // They go along from page to page, and one that failed stays until it is closed, so the next page can have a box to write in where they stand.
  useEffect(() => {
    if (!any) return undefined;
    const timer = window.setInterval(() => {
      const toast = document.querySelector<HTMLElement>('.hold-toast');
      if (toast !== null && toast.parentElement?.matches(':hover') === false) place(toast);
    }, LOOK_MS);
    return () => window.clearInterval(timer);
  }, [any]);
  return <>{away.map(held => <HoldToast key={held.key} held={held} onPage={onPage} />)}</>;
}

function HoldToast({ held, onPage }: { held: Held; onPage: (route: string) => void }) {
  const { key, phase, doneAt, verdict, itemKey, error, stopped, link } = held;
  const toast = useRef<HTMLDivElement>(null);
  const failed = phase === 'failed';
  useLayoutEffect(() => { if (toast.current !== null) place(toast.current); }, [failed]);
  useEffect(() => {
    if (phase !== 'done') return undefined;
    const timer = setTimeout(() => close(key), TOLD_MS);
    return () => clearTimeout(timer);
  }, [phase, key]);
  const acting = actingOf(held), item = refText(itemKey);
  /** Goes to the card or the row the action stopped on. */
  const show = () => {
    const work = key.startsWith(WORK_HOLD);
    if (!work) showDecide(key);
    onPage(link ?? (work ? '#/work' : '#/home'));
  };
  return createPortal(acting !== undefined
    ? <div ref={toast} data-soft="toast" className="sh-toast hold-toast" role="status" title={verdict}><HoldSign acting={acting} item={item} /></div>
    : <div ref={toast} key={doneAt} data-soft="toast" className="sh-toast hold-toast" role="alert" title={verdict}>
      <TriangleAlert size={16} aria-hidden="true" />
      <span className="hold-toast__why"><span>{failedWords(held)}{item !== '' && <span className="hold-sign__item"> · {item}</span>}</span>{error !== null && <span>{error}</span>}</span>
      {/* One that stopped itself would stop again: its card or its row says what changed. */}
      <Button variant="secondary" size="sm" type="button" onClick={() => { if (stopped === true) show(); else again(key); }}>{stopped === true ? 'Show it' : 'Try again'}</Button>
      <Button variant="ghost" size="icon-sm" type="button" aria-label="Close" title="Close" onClick={() => { close(key); pressedAway(); }}><X aria-hidden="true" /></Button>
    </div>, toastStack());
}
