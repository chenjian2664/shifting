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
import { setTimeout as wait } from 'node:timers/promises';
import { WebContentsView, type WebContents } from 'electron';
import { signInAddress } from '../webPageRules';
import type { BrowserCommand } from './contracts';
import { inspect } from './controls';

export function allowedRequest(origin: string, address: string, socket = false): boolean {
  const url = URL.parse(address);
  if (!url || url.username || url.password) return false;
  return socket ? url.protocol === 'ws:' && 'http://' + url.host === origin : url.protocol === 'http:' && url.origin === origin;
}

function restrict(contents: WebContents, origin: string): void {
  const session = contents.session;
  session.webRequest.onBeforeRequest(({ url, resourceType }, done) => done({ cancel: !allowedRequest(origin, url, resourceType === 'webSocket') }));
  session.setPermissionCheckHandler(() => false);
  session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  session.setDevicePermissionHandler(() => false);
  session.on('will-download', event => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.on('login', (event, _details, _authInfo, done) => { event.preventDefault(); done(); });
  contents.on('will-frame-navigate', event => { if (!allowedRequest(origin, event.url)) event.preventDefault(); });
  contents.on('will-redirect', event => { if (!allowedRequest(origin, event.url)) event.preventDefault(); });
}

function press(contents: WebContents, key: string): void {
  const keyCode = key.replace(/^Arrow/, '');
  contents.sendInputEvent({ type: 'keyDown', keyCode });
  if (key === 'Enter' || key === 'Space') contents.sendInputEvent({ type: 'char', keyCode: key === 'Enter' ? '\r' : ' ' });
  contents.sendInputEvent({ type: 'keyUp', keyCode });
}

export class TaskPage {
  readonly view: WebContentsView;
  private observed?: string;
  private generation = 0;

  constructor(private readonly origin: string) {
    this.view = new WebContentsView({ webPreferences: {
      partition: 'task-browser-' + randomUUID(), sandbox: true, nodeIntegration: false, contextIsolation: true, devTools: false,
      disableDialogs: true, navigateOnDragDrop: false, disableBlinkFeatures: 'WebAuth', spellcheck: false,
    } });
    restrict(this.view.webContents, origin);
  }

  async navigate(url: string): Promise<void> {
    if (!allowedRequest(this.origin, url)) throw new Error('Use only the approved local origin.');
    try { await this.view.webContents.loadURL(url); }
    catch { throw new Error('The local page could not load. Check the server and address.'); }
  }

  invalidate(): void {
    this.observed = undefined;
    this.generation++;
    // A slow navigation must not replace the page after the person takes over.
    const contents = this.view.webContents;
    if (contents && !contents.isDestroyed() && contents.isLoadingMainFrame()) contents.stop();
  }

  destroy(): void {
    this.invalidate();
    const contents = this.view.webContents;
    if (!contents || contents.isDestroyed()) return;
    const session = contents.session;
    contents.close();
    void session.clearData().catch(() => {});
  }

  async run(command: BrowserCommand, active: () => boolean): Promise<string> {
    const contents = this.view.webContents;
    const generation = this.generation;
    const check = () => {
      if (this.generation !== generation || !active() || !contents || contents.isDestroyed()) throw new Error('The task browser is paused or closed.');
    };
    const probe = async (id: string, operation: Parameters<typeof inspect>[2], target?: string) => {
      check();
      const url = contents.getURL();
      if (!allowedRequest(this.origin, url) || signInAddress(url)) throw new Error('Open a local page without a sign-in step.');
      const args = JSON.stringify([this.origin, id, operation, target]);
      const code = '(' + inspect.toString() + ')(...' + args + ')';
      const result: ReturnType<typeof inspect> = await contents.executeJavaScriptInIsolatedWorld(1201, [{ code }]);
      check();
      if (!result || url !== contents.getURL()) throw new Error('The page changed. Take a new snapshot.');
      if ('error' in result) throw new Error(result.error);
      return result;
    };

    check();
    const observed = this.observed;
    this.observed = undefined;
    if (command.action === 'open') await this.navigate(command.url);
    else if (command.action !== 'snapshot') {
      if (!observed) throw new Error('Take a fresh snapshot before interacting with this page.');
      // A button can open a hidden file input even when no file control is offered to the agent.
      if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
      await contents.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true });
      const at = await probe(observed, command.action, 'target' in command ? command.target : undefined);
      if ('snapshot' in at) throw new Error('Take a new snapshot.');
      check();
      if (command.action === 'scroll') {
        const direction = command.direction === 'down' ? -1 : 1;
        // At once: a smooth scroll is still on its way when a busy Mac reads the page below.
        contents.sendInputEvent({ type: 'mouseWheel', ...at, deltaY: direction * at.y, canScroll: true, hasPreciseScrollingDeltas: true });
      }
      else if (command.action === 'press') press(contents, command.key);
      else {
        // Queue both halves together, then wait for Chromium to finish the click before checking the new focus.
        await Promise.all(['mousePressed', 'mouseReleased'].map(type =>
          contents.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })));
        if (command.action === 'type') {
          await probe(observed, 'select', command.target);
          check();
          if (command.text) await contents.insertText(command.text);
          else press(contents, 'Backspace');
        }
      }
    }

    // Input and navigation are asynchronous. Give the page a chance to handle them before reading what changed.
    if (command.action !== 'snapshot') await wait(100);
    const id = randomUUID().slice(0, 8);
    const result = await probe(id, 'snapshot');
    check();
    if (!('snapshot' in result)) throw new Error('Unable to read the page.');
    this.observed = id;
    return result.snapshot;
  }
}
