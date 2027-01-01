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
import { Button, WaitButton } from '@shifting/ui/slate';
import { ArrowLeft, ArrowRight, RotateCw } from 'lucide-react';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ipcFailure } from '../errorMessage';
import { useFocusBreakSurface } from '../focus/background';
import { placeCovered } from '../placeCovered';
import { say } from '../said';
import { LayerCovered } from '../Zoom';
import type { BrowserControl, TaskBrowserState } from './contracts';
import './taskBrowser.css';

type BrowserTab = { taskId: string; page: TaskBrowserState | null; selected: boolean };

export function useTaskBrowser(taskId?: string) {
  const enabled = !!taskId && typeof window !== 'undefined' && !!window.bridge?.onTaskBrowsers && !window.bridge.client;
  const [current, setCurrent] = useState<BrowserTab | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const update = (pages: TaskBrowserState[]) => setCurrent(previous => {
      const tab = previous?.taskId === taskId ? previous : null;
      const page = pages.find(page => page.taskId === taskId);
      // An empty tab has no native page yet. Only a new permission request should interrupt another tab.
      if (!page) return tab?.page ? null : tab;
      return { taskId, page, selected: !tab || tab.selected || (page.mode === 'asking' && page.id !== tab.page?.id) };
    });
    // A request can arrive between subscribing and the initial list coming back.
    let fresh = true;
    const stop = window.bridge.onTaskBrowsers(pages => { fresh = false; update(pages); });
    void window.bridge.taskBrowsers().then(pages => { if (fresh) update(pages); }).catch(() => {});
    return () => { fresh = false; stop(); };
  }, [enabled, taskId]);
  const tab = enabled && current?.taskId === taskId ? current : null;
  const close = () => {
    if (!tab?.page) setCurrent(null);
    else void window.bridge.controlTaskBrowser(tab.taskId, 'close', tab.page.id).catch(error => say(ipcFailure(error).message));
  };
  return {
    enabled, tab, shown: tab?.selected ? tab : null, close,
    hide: () => setCurrent(old => old?.selected ? { ...old, selected: false } : old),
    show: () => { if (enabled) setCurrent(old => ({ taskId, page: old?.taskId === taskId ? old.page : null, selected: true })); },
  };
}

export function TaskBrowserPanel({ tab: { taskId, page }, turnId }: { tab: BrowserTab; turnId: string | null }) {
  const id = page?.id;
  const asking = page?.mode === 'asking';
  const agent = page?.mode === 'agent';
  const owner = !agent ? 'You’re in control' : turnId === null ? 'Ready for the agent' : 'Agent in control';
  const status = page?.message ? `${owner} · ${page.message}` : owner;
  const [draft, setDraft] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const address = draft ?? page?.url ?? '';
  const controlled = useRef(false);
  controlled.current ||= agent;
  const covered = useContext(LayerCovered);
  const slot = useRef<HTMLDivElement>(null);
  const sent = useRef<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useFocusBreakSurface(covered || asking ? null : id ?? null);

  useLayoutEffect(() => {
    const place = slot.current;
    if (!place || !id) return;
    const layout = () => {
      const { x, y, width, height } = place.getBoundingClientRect();
      const visible = !covered && !document.hidden && width > 0 && height > 0 && place.checkVisibility() && !placeCovered(place);
      const bounds = visible ? { x, y, width, height } : null;
      const key = visible ? JSON.stringify([turnId, bounds]) : null;
      if (sent.current === key) return;
      sent.current = key;
      void window.bridge.placeTaskBrowser(taskId, turnId, bounds, id).catch(error => setFailure(ipcFailure(error).message));
    };
    const resize = new ResizeObserver(layout);
    resize.observe(place);
    const dialogs = new MutationObserver(layout);
    dialogs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'data-focus-break-entrance'] });
    document.addEventListener('visibilitychange', layout);
    window.addEventListener('resize', layout);
    layout();
    return () => {
      resize.disconnect();
      dialogs.disconnect();
      document.removeEventListener('visibilitychange', layout);
      window.removeEventListener('resize', layout);
    };
  }, [taskId, id, turnId, covered]);

  // Changing turns keeps the tab mounted. Only leaving the task or putting its page away detaches it.
  useLayoutEffect(() => () => {
    if (id && sent.current !== null) void window.bridge.placeTaskBrowser(taskId, null, null, id).catch(() => {});
    sent.current = null;
  }, [taskId, id]);

  const control = async (action: BrowserControl) => {
    if (!id) return;
    setFailure(null);
    setDraft(null);
    try { await window.bridge.controlTaskBrowser(taskId, action, id); }
    catch (error) { setFailure(ipcFailure(error).message); }
  };
  const open = async () => {
    if (agent || asking || opening || !address.trim()) return;
    setOpening(true);
    setFailure(null);
    try {
      await window.bridge.openTaskBrowser(taskId, address.trim(), id);
      setDraft(null);
    }
    catch (error) { setFailure(ipcFailure(error).message); }
    finally { setOpening(false); }
  };
  return <section className="task-browser" aria-label="Task browser">
    {!asking && <header className="task-browser__bar">
      <div className="task-browser__nav" role="group" aria-label="Browser navigation">
        <WaitButton variant="ghost" size="icon-sm" aria-label="Back" title="Back" disabled={agent || !page?.canGoBack} onClick={() => control('back')}><ArrowLeft /></WaitButton>
        <WaitButton variant="ghost" size="icon-sm" aria-label="Forward" title="Forward" disabled={agent || !page?.canGoForward} onClick={() => control('forward')}><ArrowRight /></WaitButton>
        <WaitButton variant="ghost" size="icon-sm" aria-label="Reload" title="Reload" disabled={agent || !page || page.loading} onClick={() => control('reload')}><RotateCw /></WaitButton>
      </div>
      <form onSubmit={event => { event.preventDefault(); void open(); }}>
        <input aria-label="Local address" placeholder="localhost:3000" autoFocus={!page} autoComplete="off" spellCheck={false}
          value={address} title={address} readOnly={agent || opening} onChange={event => { setDraft(event.target.value); setFailure(null); }}
          onFocus={event => event.currentTarget.select()}
          onKeyDown={event => { if (event.key === 'Escape') { setDraft(null); setFailure(null); } }} />
        {!agent && (!page || draft !== null) && <Button type="submit" size="icon-sm" variant="ghost" aria-label="Open" title="Open" pending={opening} disabled={!address.trim()}><ArrowRight /></Button>}
      </form>
      {page && <div className="task-browser__owner">
        <div role="status" title={status}>{status}</div>
        <WaitButton key={page.mode} variant="outline" size="xs" disabled={!agent && (opening || address !== page.url)}
          title={agent ? 'Take control of the page' : address !== page.url ? 'Open the address or press Escape to cancel editing' : `Give the agent control of ${page.origin}`}
          onClick={() => control(agent ? 'takeOver' : 'resume')}>
          {agent ? 'Take over' : controlled.current ? 'Give back' : 'Give agent control'}
        </WaitButton>
      </div>}
    </header>}
    {failure && <p className="task-browser__hint" role="alert">{failure}</p>}
    <div className="task-browser__slot" ref={slot} data-native-view={!page || asking ? undefined : ''}>
      {!page && <div className="task-browser__ask" data-soft="">
        <h2>Open a local frontend</h2>
        <p>Enter your development server’s localhost address above. This tab starts signed out and stays private to this task.</p>
        <p>You control the page until you give the agent access to read it, click buttons and submit forms. Use test data only.</p>
      </div>}
      {asking && <div className="task-browser__ask" data-soft="">
        <h2>Let the agent test this site?</h2>
        <p>Check that <strong>{page.origin}</strong> is your development server. The agent can read the page, click buttons and submit forms on this site.</p>
        <p>This tab starts signed out. Use test data only. You can take over at any time.</p>
        <div className="task-browser__actions">
          <WaitButton variant="outline" size="sm" onClick={() => control('close')}>Decline</WaitButton>
          <WaitButton size="sm" disabled={turnId === null} onClick={() => control('allow')}>Allow</WaitButton>
        </div>
      </div>}
    </div>
  </section>;
}
