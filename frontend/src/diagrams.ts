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
import { ipcMain, WebContentsView, type WebContents } from 'electron';
import { sealPage } from './sealedPage';

/**
 * Draws Mermaid diagrams in a page of its own. Whoever comments on a pull request writes its diagrams, and one can take hours to lay out or
 * name pictures to load. Here it holds up no window, reaches no bridge and no network, and is given up after `most` milliseconds.
 */
export class Diagrams {
  private page: { view: WebContentsView; ready: Promise<void> } | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly address: () => string, private readonly most = 10_000) {}

  register(): void {
    ipcMain.handle('diagrams:draw', (_event, source: unknown, dark: unknown) => {
      if (typeof source !== 'string' || typeof dark !== 'boolean') throw new Error('Invalid diagram');
      return this.draw(source, dark);
    });
  }

  /** The diagram as SVG, or null for one with a mistake or one that takes too long. The window asks for one at a time. */
  async draw(source: string, dark: boolean): Promise<string | null> {
    clearTimeout(this.idle);
    const page = this.page ??= this.open();
    let late: ReturnType<typeof setTimeout> | undefined;
    try {
      await page.ready;
      const drawn: unknown = await Promise.race([
        page.view.webContents.executeJavaScript(`drawDiagram(${JSON.stringify(source)}, ${dark})`),
        new Promise((_resolve, reject) => { late = setTimeout(() => reject(new Error('This diagram takes too long')), this.most); }),
      ]);
      return typeof drawn === 'string' ? drawn : null;
    }
    catch (error) {
      console.warn('Unable to draw a diagram', error);
      this.close(page);
      return null;
    }
    finally {
      clearTimeout(late);
      // Mermaid stays loaded for the next one, but not for long: the page is a whole renderer.
      this.idle = setTimeout(() => this.close(this.page), 60_000);
      this.idle.unref();
    }
  }

  private open(): NonNullable<Diagrams['page']> {
    // No preload and no persist: prefix: the page gets no bridge, and nothing in it outlives the app.
    const view = new WebContentsView({ webPreferences: {
      partition: 'shifting-diagrams', sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false, backgroundThrottling: false,
    } });
    // Some diagrams are laid out for the width they find.
    view.setBounds({ x: 0, y: 0, width: 1200, height: 800 });
    return { view, ready: this.load(view.webContents) };
  }

  private async load(contents: WebContents): Promise<void> {
    const address = this.address();
    const own = new URL('.', address).href;
    // In development the page also listens for changes to its code.
    await sealPage(contents, url => url.replace(/^ws/, 'http').startsWith(own) || url.startsWith('data:'));
    await contents.loadURL(address);
  }

  private close(page: Diagrams['page']): void {
    if (this.page === page) this.page = undefined;
    const contents = page?.view.webContents;
    if (!contents || contents.isDestroyed()) return;
    // One that is still busy hears nothing else.
    contents.forcefullyCrashRenderer();
    contents.close();
  }
}
