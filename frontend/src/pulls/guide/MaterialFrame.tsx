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
import { Failure } from '@shifting/ui/slate';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import type { MaterialBounds, MaterialState } from '../../artifacts/contracts';
import { errorMessage } from '../../errorMessage';
import { useFocusBreakSurface } from '../../focus/background';
import { overlaps } from '../../nativeViews';
import { placeCovered } from '../../placeCovered';
import { LayerCovered } from '../../Zoom';

function visiblePart(frame: HTMLElement, scroll: HTMLElement | null): MaterialBounds | null {
  const rect = frame.getBoundingClientRect();
  const viewport = scroll?.getBoundingClientRect();
  const y = Math.max(rect.top, viewport?.top ?? 0, 0);
  const bottom = Math.min(rect.bottom, viewport?.bottom ?? innerHeight, innerHeight);
  if (!frame.checkVisibility() || rect.width <= 0 || bottom <= y) return null;
  // A lesson can itself be the top modal. A dialog behind it must not hide the material.
  if (!frame.closest('dialog:modal') && placeCovered(frame)) return null;
  if (document.elementFromPoint(rect.x + rect.width / 2, (y + bottom) / 2) !== frame) return null;
  if (document.querySelector('select:open, [data-focus-break-entrance]')) return null;
  for (const panel of document.querySelectorAll(':popover-open, [role="menu"], [role="listbox"]')) {
    if (!panel.contains(frame) && overlaps(rect, panel.getBoundingClientRect())) return null;
  }
  return { x: rect.x, y, width: rect.width, height: bottom - y, clippedTop: y - rect.top, clippedBottom: rect.bottom - bottom };
}

type Props = MaterialState & { html: string; onChange: (values: Record<string, string>, initial: boolean) => void };

export default function MaterialFrame({ id, html, values, onChange }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const covered = useContext(LayerCovered);
  const [error, setError] = useState<string | null>(null);
  const current = useRef({ values, onChange, covered });
  const present = useRef<(focus?: boolean) => void>(() => {});
  const invalidate = useFocusBreakSurface(covered || error ? null : id);

  useLayoutEffect(() => {
    current.current = { values, onChange, covered };
    present.current();
  }, [values, onChange, covered]);

  useLayoutEffect(() => {
    const frame = element.current;
    if (!frame || error) return;
    const scroll = frame.closest<HTMLElement>('.pg-scroll');
    // The same material can be open twice. Ignore events from a different mount or an earlier revision.
    const token = crypto.randomUUID();
    let live = true;
    let initial = true;
    let sent: string | undefined;
    let visible = false;
    let height = 0;
    const fit = () => {
      if (!height) return;
      const available = (scroll?.clientHeight ?? innerHeight) - 88;
      frame.style.height = Math.min(height, Math.max(240, available)) + 'px';
    };
    const unsubscribe = window.bridge.onLessonMaterialChange(change => {
      if (!live || change.id !== token) return;
      if ('scrollBy' in change) {
        if (scroll && visible) scroll.scrollTop += change.scrollBy;
        return;
      }
      if ('height' in change) {
        height = change.height;
        fit();
        return;
      }
      current.current.onChange(change.values, initial);
      initial = false;
    });
    const layout = (focus = false) => {
      const bounds = current.current.covered ? null : visiblePart(frame, scroll);
      visible = bounds !== null;
      const key = JSON.stringify(bounds);
      if (!focus && sent === key) return;
      const opening = sent === undefined;
      sent = key;
      const request = opening ? window.bridge.showLessonMaterial({ id: token, html, values: current.current.values }, bounds)
        : window.bridge.showLessonMaterial({ id: token, action: focus ? 'focus' : 'place' }, bounds);
      request.then(() => { if (live && opening) invalidate?.(); }).catch(reason => { if (live) setError(errorMessage(reason)); });
    };
    present.current = layout;
    const move = () => layout();
    const resize = new ResizeObserver(() => { fit(); move(); });
    resize.observe(frame);
    if (scroll) resize.observe(scroll);
    const dialogs = new MutationObserver(move);
    dialogs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden', 'class', 'data-focus-break-entrance'] });
    document.addEventListener('scroll', move, true);
    document.addEventListener('toggle', move, true);
    window.addEventListener('resize', move);
    layout();
    return () => {
      live = false;
      present.current = () => {};
      unsubscribe();
      resize.disconnect();
      dialogs.disconnect();
      document.removeEventListener('scroll', move, true);
      document.removeEventListener('toggle', move, true);
      window.removeEventListener('resize', move);
      void window.bridge.showLessonMaterial({ id: token, action: 'close' }, null).catch(() => {});
    };
  }, [id, html, error, invalidate]);

  if (error) return <Failure title="Couldn’t open this example" why={error} onRetry={() => setError(null)} />;
  return <div className="pg-material__frame" ref={element} data-native-view="" role="region" tabIndex={0}
    aria-label="Interactive example. Press Enter to explore and Escape to return to the lesson."
    onKeyDown={event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        present.current(true);
      }
    }} />;
}
