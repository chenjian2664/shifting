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
import { randomUUID } from 'node:crypto';
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type Rectangle } from 'electron';
import { browserBounds } from '../browserTabs';
import type { BrowserBounds, BrowserControl, BrowserRequest, BrowserRequests, TaskBrowserState } from './contracts';
import { TaskPage } from './page';

type Desktop = {
  window(): BrowserWindow | null;
  raiseNotices(): void;
  backendPort(): string;
  requests(after: number, signal: AbortSignal): Promise<BrowserRequests>;
  answer(id: string, result: string): Promise<unknown>;
};

type Tab = {
  state: TaskBrowserState;
  page?: TaskPage;
  bounds?: Rectangle;
  turnId?: string | null;
  request?: BrowserRequest;
  expiry?: NodeJS.Timeout;
  idle?: NodeJS.Timeout;
};

const MANUAL = 'The person has control of the page. Stop browser actions until they give it back. Then take a fresh snapshot.';
const CANCELLED = 'Browser request interrupted. Do not retry the action. It may already have happened.';
const LOAD_FAILED = 'Could not load the page. Check the server and address.';

function newTab(taskId: string, origin: string, url: string, requestId?: string): Tab {
  return { state: {
    taskId, origin, url, id: requestId ?? randomUUID(), mode: requestId ? 'asking' : 'manual', message: '',
    loading: false, canGoBack: false, canGoForward: false,
  } };
}

function originOf(address: string, backendPort: string): string | null {
  const url = URL.parse(address);
  if (!url || !/^http:\/\/(localhost|127\.0\.0\.1):[1-9]\d{3,4}(?:[/?#]|$)/.test(address)
    || url.port === backendPort || Number(url.port) < 1024 || url.username || url.password || address.includes('\\')) return null;
  return url.origin;
}

/** Only the desktop can grant input, and only to a page mounted beside its own running task. */
export class TaskBrowserHost {
  private readonly tabs = new Map<string, Tab>();
  private readonly stop = new AbortController();

  constructor(private readonly desktop: Desktop) {}

  register(): void {
    const trusted = (event: IpcMainInvokeEvent) => {
      const window = this.desktop.window();
      if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
        throw new Error('Only the task window can control this page.');
      }
    };
    ipcMain.handle('task-browser:list', event => { trusted(event); return this.states(); });
    ipcMain.handle('task-browser:open', (event, taskId: string, address: string, id?: string) => {
      trusted(event);
      return this.open(taskId, address, id);
    });
    ipcMain.handle('task-browser:place', (event, taskId: string, turn: string | null, bounds: BrowserBounds | null, id: string) => {
      trusted(event);
      this.place(taskId, turn, bounds, id);
    });
    ipcMain.handle('task-browser:control', (event, taskId: string, action: BrowserControl, id: string) => {
      trusted(event);
      this.control(taskId, action, id);
    });
  }

  async start(): Promise<void> {
    const { signal } = this.stop;
    let version = -1;
    const received = new Set<string>();
    while (!signal.aborted) {
      try {
        const snapshot = await this.desktop.requests(version, signal);
        if (signal.aborted) return;
        const pending = new Set(snapshot.pending);
        for (const id of received) if (!pending.has(id)) received.delete(id);
        for (const tab of this.tabs.values()) {
          if (tab.request && !pending.has(tab.request.id)) this.interrupt(tab, 'Request cancelled');
        }
        for (const request of snapshot.requests) {
          if (received.has(request.id) || !pending.has(request.id)) continue;
          received.add(request.id);
          this.receive(request);
        }
        version = snapshot.version;
      }
      catch {
        if (signal.aborted) return;
        // We can no longer hear Stop from the backend.
        for (const tab of this.tabs.values()) {
          if (tab.request) this.interrupt(tab, 'Lost connection to the task');
        }
        await new Promise<void>(resolve => setTimeout(resolve, 2000).unref());
      }
    }
  }

  private states(): TaskBrowserState[] {
    return Array.from(this.tabs.values(), tab => tab.state);
  }

  private changed(): void {
    const window = this.desktop.window();
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('task-browser:changed', this.states());
  }

  /** The person can preview a server even between turns. Changing servers discards the old session and its grants. */
  open(taskId: string, address: string, id?: string): TaskBrowserState {
    if (typeof taskId !== 'string' || !taskId.trim() || typeof address !== 'string') throw new Error('Choose a task and a local address.');
    const current = this.tabs.get(taskId);
    if (current?.state.id !== id) throw new Error('This browser tab has changed.');
    if (current && current.state.mode !== 'manual') throw new Error('Take over the page before changing its address.');
    const input = address.trim();
    const url = /^(localhost|127\.0\.0\.1):/.test(input) ? 'http://' + input : input;
    const origin = originOf(url, this.desktop.backendPort());
    if (!origin) throw new Error('Enter a local development server, such as http://localhost:5173.');
    const tab = current?.state.origin === origin ? current : newTab(taskId, origin, url);
    if (tab !== current) {
      this.createPage(tab);
      if (current) this.release(current);
      this.tabs.set(taskId, tab);
      this.closeIfHidden(tab);
    }
    tab.state = { ...tab.state, url, loading: true, message: '' };
    this.changed();
    void tab.page?.navigate(url).catch(() => {
      if (this.tabs.get(taskId) !== tab || tab.state.url !== url || tab.state.mode !== 'manual') return;
      tab.state = { ...tab.state, loading: false, message: LOAD_FAILED };
      this.changed();
    });
    return tab.state;
  }

  private createPage(tab: Tab): void {
    const { taskId, origin } = tab.state;
    tab.page = new TaskPage(origin);
    const contents = tab.page.view.webContents;
    const setTitle = (text: string) => {
      const title = text.trim().slice(0, 160) || undefined;
      if (this.tabs.get(taskId) !== tab || contents.isDestroyed() || title === tab.state.title) return;
      tab.state = { ...tab.state, title };
      this.changed();
    };
    // Chromium can use the address as getTitle() for untitled pages. Only a new document loses the previous title.
    contents.on('did-navigate', () => setTitle(''));
    contents.on('page-title-updated', (_event, title, explicit) => setTitle(explicit ? title : ''));
    const update = (failure = false) => {
      if (this.tabs.get(taskId) !== tab || contents.isDestroyed()) return;
      const { navigationHistory: history } = contents;
      const url = contents.getURL();
      const loading = !failure && contents.isLoadingMainFrame();
      tab.state = {
        ...tab.state, loading, canGoBack: history.canGoBack(), canGoForward: history.canGoForward(),
        title: failure ? undefined : tab.state.title,
        url: !loading && url.startsWith(origin + '/') ? url : tab.state.url,
        message: tab.state.mode !== 'manual' ? tab.state.message : failure ? LOAD_FAILED : loading ? '' : tab.state.message,
      };
      this.changed();
    };
    contents.on('did-start-loading', () => update());
    contents.on('did-stop-loading', () => update());
    contents.on('did-navigate-in-page', (_event, _url, mainFrame) => { if (mainFrame) update(); });
    contents.on('did-fail-load', (_event, code, _reason, _url, mainFrame) => { if (mainFrame && code !== -3) update(true); });
    contents.once('render-process-gone', () => {
      if (this.tabs.get(taskId) === tab) this.close(taskId);
    });
  }

  private receive(request: BrowserRequest): void {
    const { taskId, command, id } = request;
    if (request.expiresAt <= Date.now()) return;
    const window = this.desktop.window();
    if (!window || window.isDestroyed()) return this.reply(id, 'Open the task in Shifting on this Mac first.');
    let tab = this.tabs.get(taskId);
    if (tab?.request) return this.reply(id, 'Wait until the previous browser action has finished.');
    if (tab?.state.mode === 'manual') return this.reply(id, MANUAL);
    if (command.action === 'open') {
      const origin = originOf(command.url, this.desktop.backendPort());
      if (!origin) return this.reply(id, 'Use the HTTP address of a local development server on an unprivileged port.');
      if (tab && origin !== tab.state.origin) return this.reply(id, 'Only the approved origin is available. Ask the person to close the page before changing servers.');
      if (!tab) {
        tab = newTab(taskId, origin, command.url, id);
        this.tabs.set(taskId, tab);
      }
    }
    if (!tab) return this.reply(id, 'No test page. Use open first.');
    tab.request = request;
    tab.expiry = setTimeout(() => this.interrupt(tab, 'Request timed out'), request.expiresAt - Date.now()).unref();
    if (tab.state.mode === 'asking') this.changed();
    else void this.run(tab, request);
  }

  private visible(tab: Tab): boolean {
    const window = this.desktop.window();
    return !!tab.bounds && !!window && !window.isDestroyed() && window.isVisible() && !window.isMinimized();
  }

  private async run(tab: Tab, request: BrowserRequest): Promise<void> {
    const { page } = tab;
    // Taking over removes the request. Giving control back cannot revive it, even during a slow navigation.
    const active = () => tab.request === request && this.visible(tab) && page?.view.getVisible() === true && request.turnId === tab.turnId
      && request.expiresAt > Date.now() && tab.state.mode === 'agent';
    if (!page || !active()) return this.interrupt(tab, 'The running task must be visible');
    const action = request.command.action;
    const message = { open: 'Opening page', snapshot: 'Reading page', click: 'Clicking', type: 'Typing', press: 'Pressing a key', scroll: 'Scrolling' }[action];
    tab.state = { ...tab.state, message };
    this.changed();
    let result: string;
    let failure = '';
    try {
      result = await page.run(request.command, active);
    }
    catch (error) {
      failure = action === 'open' ? 'Could not open the page' : 'Action failed';
      result = error instanceof Error ? error.message.slice(0, 500) : failure;
    }
    if (tab.request !== request) return;
    if (!active()) return this.interrupt(tab, 'Request interrupted');
    tab.state = { ...tab.state, message: failure };
    this.finish(tab, result);
    this.changed();
  }

  private reply(id: string, result: string): void {
    void this.desktop.answer(id, result).catch(() => console.warn('Unable to return a task browser result'));
  }

  private finish(tab: Tab, result: string): void {
    const request = tab.request;
    if (!request) return;
    clearTimeout(tab.expiry);
    tab.request = undefined;
    if (request.expiresAt > Date.now()) this.reply(request.id, result);
  }

  private interrupt(tab: Tab, message: string): void {
    if (tab.state.mode === 'asking') return this.close(tab.state.taskId);
    if (tab.state.mode === 'manual') return;
    tab.state = { ...tab.state, mode: 'manual', message };
    this.finish(tab, message ? CANCELLED : MANUAL);
    tab.page?.invalidate();
    this.changed();
  }

  control(taskId: string, action: BrowserControl, id: string): void {
    const tab = this.tabs.get(taskId);
    if (!tab || tab.state.id !== id) return;
    if (action === 'close') return this.close(taskId);
    if (action === 'takeOver') return this.interrupt(tab, '');
    if (!this.visible(tab)) throw new Error('Show the page in the task first.');
    if (action === 'back' || action === 'forward' || action === 'reload') {
      if (tab.state.mode !== 'manual' || !tab.page) throw new Error('Take over the page before navigating.');
      const contents = tab.page.view.webContents;
      const history = contents.navigationHistory;
      if (action === 'back' && history.canGoBack()) history.goBack();
      if (action === 'forward' && history.canGoForward()) history.goForward();
      if (action === 'reload') contents.reload();
      return;
    }
    if (action === 'resume' && tab.state.mode === 'manual') {
      tab.state = { ...tab.state, mode: 'agent', message: '' };
      this.changed();
    }
    if (action === 'allow' && tab.state.mode === 'asking' && tab.request) {
      if (tab.request.turnId !== tab.turnId || tab.request.expiresAt <= Date.now()) throw new Error('The requesting turn must be running.');
      try {
        this.createPage(tab);
        tab.state = { ...tab.state, mode: 'agent', message: '' };
        this.mount(tab);
      }
      catch (error) {
        this.close(taskId);
        throw error;
      }
      void this.run(tab, tab.request);
    }
  }

  private mount(tab: Tab): void {
    const window = this.desktop.window();
    if (!tab.page || !tab.bounds || !window || window.isDestroyed()) return;
    const { view } = tab.page;
    view.setBounds(tab.bounds);
    if (!window.contentView.children.includes(view)) {
      window.contentView.addChildView(view);
      view.setVisible(true);
      this.desktop.raiseNotices();
    }
  }

  place(taskId: string, turnId: string | null, bounds: BrowserBounds | null, id: string): void {
    const tab = this.tabs.get(taskId);
    const window = this.desktop.window();
    if (!tab || tab.state.id !== id || !window || window.isDestroyed()) return;
    const box = bounds && browserBounds(bounds, window);
    if (!box || box.width < 1 || box.height < 1) {
      tab.bounds = undefined;
      if (tab.page) {
        this.interrupt(tab, 'Paused when hidden');
        this.detach(tab);
        this.closeIfHidden(tab);
      }
      return;
    }
    clearTimeout(tab.idle);
    if (tab.turnId && tab.turnId !== turnId && tab.page) this.interrupt(tab, 'Turn ended');
    tab.turnId = turnId;
    tab.bounds = box;
    this.mount(tab);
  }

  private closeIfHidden(tab: Tab): void {
    clearTimeout(tab.idle);
    tab.idle = setTimeout(() => this.close(tab.state.taskId), 5 * 60_000).unref();
  }

  private detach(tab: Tab): void {
    const window = this.desktop.window();
    if (tab.page && window && !window.isDestroyed()) {
      tab.page.view.setVisible(false);
      window.contentView.removeChildView(tab.page.view);
    }
  }

  pause(turnId?: string): void {
    for (const tab of this.tabs.values()) {
      if (turnId ? tab.turnId === turnId || tab.request?.turnId === turnId : tab.page) this.interrupt(tab, turnId ? 'Turn stopped' : 'Paused when hidden');
    }
  }

  close(taskId: string): void {
    const tab = this.tabs.get(taskId);
    if (!tab) return;
    this.finish(tab, tab.page ? 'The person closed the test page. Stop browser actions.' : 'Browser access was not granted. Stop browser actions.');
    this.release(tab);
    this.changed();
  }

  private release(tab: Tab): void {
    this.tabs.delete(tab.state.taskId);
    clearTimeout(tab.idle);
    this.detach(tab);
    tab.page?.destroy();
  }

  releaseWindow(): void {
    for (const taskId of this.tabs.keys()) this.close(taskId);
  }

  dispose(): void {
    this.stop.abort();
    this.releaseWindow();
  }
}
