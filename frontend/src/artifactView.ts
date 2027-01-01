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
import { ipcMain, protocol, View, WebContentsView, type BrowserWindow } from 'electron';
// eslint-disable-next-line import/no-unresolved -- Vite inlines the stylesheet's text; the resolver does not know ?raw.
import theme from './artifacts/theme.css?raw';
import { browserBounds } from './browserTabs';
import { parseArtifactTarget, type ArtifactReaderState, type ArtifactReaderTarget, type ArtifactTarget, type MaterialUpdate } from './artifacts/contracts';
import { materialPage, materialReader, materialValues } from './artifacts/material';
import { artifactReader, artifactReaderPage } from './artifacts/reader';
import { sealPage } from './sealedPage';

const SCHEME = 'shifting-artifact';

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true } }]);

const ID = /^[a-z0-9-]{1,64}$/;

// Inline scripts and styles only: a page brings everything it needs and reaches nothing.
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";
const pageHeaders = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': POLICY, 'X-DNS-Prefetch-Control': 'off' };
const readerHeaders = { ...pageHeaders, 'Content-Security-Policy': `${POLICY}; frame-src 'self'` };

/** The page base every page links as `theme.css`, so it matches Shifting and follows its light or dark choice. */
export const ARTIFACT_THEME = theme;

/** Each artifact is its own origin, so one page cannot read another page's storage. */
export function artifactUrl(target: ArtifactTarget): string {
  if (!ID.test(target.artifactId) || !ID.test(target.workspaceId)) throw new Error('Invalid artifact');
  return `${SCHEME}://${target.artifactId}/${target.workspaceId}/`;
}

/** Both readers use an app-controlled outer document and opaque child pages, without preloads or persistent storage. */
function sealedReader(partition: string, serve: (request: Request) => Response | Promise<Response>, allowPage: (url: string) => boolean) {
  const view = new WebContentsView({ webPreferences: {
    partition, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false, navigateOnDragDrop: false,
  } });
  const contents = view.webContents;
  const session = contents.session;
  if (!session.protocol.isProtocolHandled(SCHEME)) session.protocol.handle(SCHEME, serve);
  const proxied = sealPage(contents, url => /^(shifting-artifact|data|blob):/.test(url));
  contents.on('will-frame-navigate', event => {
    if (!event.isMainFrame && !(event.initiator === contents.mainFrame && event.frame?.parent === contents.mainFrame
      && allowPage(event.url))) event.preventDefault();
  });
  return { view, proxied };
}

/** Shows the book in one native view; each saved page runs in an opaque-origin sandbox without a bridge. */
export class ArtifactView {
  private view: WebContentsView | null = null;
  // The page and version this view shows; its HTML is read before loading so a failed read reports the backend's reason.
  private wanted: string | null = null;
  private loading: Promise<void> | undefined;
  private book: { url: string; key: string; target: ArtifactReaderTarget; html: Map<string, Promise<string>> } | null = null;
  private proxied: Promise<void> = Promise.resolve();
  private idle: ReturnType<typeof setTimeout> | undefined;
  private covered: string | null = null;
  private restoreFocus = false;

  constructor(private readonly window: () => BrowserWindow | null, private readonly readPage: (target: ArtifactTarget) => Promise<string>,
    private readonly onPresent: () => void = () => {}) {}

  register(): void {
    ipcMain.handle('artifacts:show', (event, target: unknown, bounds: unknown, allowFocusRestore: unknown = true) => {
      const window = this.window();
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Unknown artifact owner');
      if (typeof allowFocusRestore !== 'boolean') throw new Error('Invalid artifact focus restoration');
      return this.show(target === null ? null : parseArtifactTarget(target), bounds, allowFocusRestore);
    });
    ipcMain.handle('artifacts:index', event => {
      const window = this.window();
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Unknown artifact owner');
      return this.view?.webContents.executeJavaScript("window.dispatchEvent(new CustomEvent('artifact-index'))").then((): void => undefined);
    });
  }

  async show(target: ArtifactReaderTarget | null, bounds: unknown, allowFocusRestore = true): Promise<void> {
    const window = this.window();
    clearTimeout(this.idle);
    if (target === null || !window || window.isDestroyed()) {
      this.covered = null;
      this.restoreFocus = false;
      this.view?.setVisible(false);
      // A hidden page keeps its renderer process and its timers; one hidden for a minute closes and loads again when shown.
      if (this.view) this.idle = setTimeout(() => this.closeHidden(), 60_000).unref();
      return;
    }
    const url = artifactUrl(target);
    const key = `${url} ${JSON.stringify(target.pages)} ${target.bare === true}`;
    const wanted = `${key} ${target.pageId}`;
    if (bounds === null) {
      if (this.covered !== wanted) this.restoreFocus = this.wanted === wanted && this.view?.webContents.isFocused() === true;
      if (!allowFocusRestore) this.restoreFocus = false;
      this.covered = wanted;
      // A modal covers the active page; keep its unsaved interactive state for the whole interruption.
      this.view?.setVisible(false);
      return;
    }
    const restoreFocus = allowFocusRestore && this.covered === wanted && this.restoreFocus;
    this.covered = null;
    this.restoreFocus = false;
    const view = this.view ?? this.create();
    view.setBounds(browserBounds(bounds, window));
    window.contentView.addChildView(view);
    view.setVisible(true);
    this.onPresent();
    if (restoreFocus && window.isFocused()) view.webContents.focus();
    if (this.wanted === wanted) return this.loading;
    this.wanted = wanted;
    // A covering dialog can hide the reader during a load; it still has to finish layout before its background is captured.
    view.webContents.setBackgroundThrottling(false);
    this.loading = (async () => {
      try {
        const book = this.book?.key === key ? this.book : { url, key, target, html: new Map<string, Promise<string>>() };
        await this.pageHtml(book, target.pageId);
        // Another page, or a newer save of this one, replaced it while it was read or loaded.
        await this.proxied;
        if (this.wanted !== wanted || this.view !== view) return;
        if (this.book === book) {
          // The app can jump from a transcript mark without discarding the other pages' interactive state.
          await view.webContents.executeJavaScript(`new Promise(resolve => {
            const id = ${JSON.stringify(target.pageId)};
            const ready = event => { if (event.detail === id) { window.removeEventListener('artifact-ready', ready); resolve(); } };
            window.addEventListener('artifact-ready', ready);
            window.dispatchEvent(new CustomEvent('artifact-select', { detail: id }));
          })`);
        }
        else {
          this.book = book;
          await view.webContents.loadURL(url);
        }
      }
      catch (error) {
        if (this.wanted !== wanted || this.view !== view) return;
        this.wanted = null;
        this.book = null;
        throw error;
      }
    })();
    const loading = this.loading;
    const settled = () => {
      if (this.loading !== loading) return;
      this.loading = undefined;
      if (this.view !== view || view.webContents.isDestroyed()) return;
      view.webContents.setBackgroundThrottling(true);
      // Page changes made in the reader while this load ran were set aside; take the page it shows now.
      this.track(view, view.webContents.getURL());
    };
    void loading.then(settled, settled);
    return loading;
  }

  /** Follows the page the reader reports in its address, so the app marks it and a click on it is not taken as already shown. */
  private track(view: WebContentsView, address: string): void {
    const book = this.book;
    if (!book || this.view !== view || !URL.canParse(address)) return;
    const url = new URL(address);
    const pageId = url.hash.slice(1);
    url.hash = '';
    if (url.href !== book.url || !book.target.pages.some(page => page.id === pageId)) return;
    const wanted = `${book.key} ${pageId}`;
    // While a requested page loads, the reader may still report the page it is replacing.
    if (this.loading !== undefined && this.wanted !== wanted) return;
    this.wanted = wanted;
    this.window()?.webContents.send('artifacts:reading', { workspaceId: book.target.workspaceId, artifactId: book.target.artifactId, pageId });
  }

  private create(): WebContentsView {
    const { view, proxied } = sealedReader('shifting-artifacts', request => this.serve(request),
      url => this.book?.target.pages.some(page => url === `${this.book?.url}pages/${encodeURIComponent(page.id)}/`) === true);
    this.proxied = proxied;
    const contents = view.webContents;
    contents.on('did-navigate-in-page', (_event, address, isMainFrame) => { if (isMainFrame) this.track(view, address); });
    // The reader has no bridge; it reports what its host's bar shows through its title.
    contents.on('page-title-updated', (_event, title) => {
      let state: Partial<ArtifactReaderState>;
      try { state = JSON.parse(title) as Partial<ArtifactReaderState>; } catch { return; }
      if (this.view !== view || typeof state?.section !== 'string' || typeof state.index !== 'boolean') return;
      this.window()?.webContents.send('artifacts:reader', { section: state.section.slice(0, 200), index: state.index } satisfies ArtifactReaderState);
    });
    contents.on('render-process-gone', () => { this.wanted = null; this.book = null; });
    contents.on('destroyed', () => { if (this.view === view) this.closeHidden(); });
    this.view = view;
    return view;
  }

  private pageHtml(book: NonNullable<ArtifactView['book']>, pageId: string): Promise<string> {
    let html = book.html.get(pageId);
    if (!html) {
      html = this.readPage({ ...book.target, pageId }).catch(error => { book.html.delete(pageId); throw error; });
      book.html.set(pageId, html);
    }
    return html;
  }

  private async serve(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/theme.css')) return new Response(ARTIFACT_THEME, { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
    const book = this.book;
    if (book === null) return new Response('Not found', { status: 404 });
    if (url.href === book.url) return new Response(artifactReader(book.target), { headers: readerHeaders });
    const page = book.target.pages.find(page => url.href === `${book.url}pages/${encodeURIComponent(page.id)}/`);
    if (!page) return new Response('Not found', { status: 404 });
    try {
      return new Response(artifactReaderPage(await this.pageHtml(book, page.id), page.id), { headers: pageHeaders });
    }
    catch {
      return new Response(artifactReaderPage('<!doctype html><link rel="stylesheet" href="theme.css"><p role="alert">This page could not be opened.</p><button data-artifact-retry>Try again</button>', page.id), { headers: pageHeaders });
    }
  }

  private closeHidden(): void {
    const window = this.window();
    if (this.view && window && !window.isDestroyed()) window.contentView.removeChildView(this.view);
    this.releaseWindow();
  }

  /** The page belongs to the window; a new window opens it again. */
  releaseWindow(): void {
    clearTimeout(this.idle);
    const contents = this.view?.webContents;
    this.view = null;
    this.wanted = null;
    this.loading = undefined;
    this.book = null;
    this.covered = null;
    this.restoreFocus = false;
    if (contents && !contents.isDestroyed()) contents.close();
  }
}

type Material = { view: WebContentsView; clip: View; page: string; wasFocused: boolean };

/** A lesson dialog can open above another reader. Each mounted example owns its view until that mount closes. */
export class LessonMaterials {
  private readonly open = new Map<string, Material>();

  constructor(private readonly window: () => BrowserWindow | null, private readonly onPresent: () => void) {}

  register(): void {
    ipcMain.handle('lessons:material', async (event, target: unknown, bounds: unknown) => {
      const window = this.window();
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Unknown lesson owner');
      if (!target || typeof target !== 'object') throw new Error('Invalid lesson material');
      const { id, action, html, values } = target as Record<string, unknown>;
      if (typeof id !== 'string' || !ID.test(id)) throw new Error('Invalid lesson material id');
      if (action === 'close') return this.close(id);
      if (action === 'place' || action === 'focus') {
        const material = this.open.get(id);
        if (material) this.place(window, material, bounds, action === 'focus');
        return;
      }
      if (typeof html !== 'string' || Buffer.byteLength(html) > 256 * 1024 || this.open.has(id)) throw new Error('Invalid lesson material');
      const url = `${SCHEME}://${id}/`;
      const { view, proxied } = sealedReader('shifting-lesson-materials', request => this.serve(request), address => address === url + 'page/');
      const material = { view, clip: new View(), page: materialPage(html, values), wasFocused: false };
      this.open.set(id, material);
      material.clip.setVisible(false);
      material.clip.addChildView(view);
      const contents = view.webContents;
      const notify = (update: MaterialUpdate) => {
        if (this.open.get(id) === material && !window.isDestroyed()) window.webContents.send('lessons:values', update);
      };
      contents.on('page-title-updated', (_event, title) => {
        if (/^height:\d+$/.test(title)) return notify({ id, height: Number(title.split(':')[1]) });
        if (/^scroll-\d+:-?\d+(\.\d+)?$/.test(title)) return notify({ id, scrollBy: Number(title.split(':')[1]) });
        if (!/^lesson-\d+$/.test(title)) return;
        void contents.executeJavaScript('JSON.parse(document.body.dataset.values)').then((value: unknown) => {
          notify({ id, values: materialValues(value) });
        }).catch(() => {}); // The mount may already have been closed.
      });
      contents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key === 'Escape') {
          event.preventDefault();
          window.webContents.focus();
        }
      });
      try {
        this.place(window, material, bounds, false);
        await proxied;
        if (this.open.get(id) === material) await contents.loadURL(url);
      }
      catch (error) {
        if (this.open.get(id) !== material) return;
        this.close(id);
        throw error;
      }
    });
  }

  private serve(request: Request): Response {
    const url = new URL(request.url);
    const material = this.open.get(url.hostname);
    if (material) {
      if (url.pathname === '/') return new Response(materialReader(), { headers: readerHeaders });
      if (url.pathname === '/page/') return new Response(material.page, { headers: pageHeaders });
      if (url.pathname === '/page/theme.css') return new Response(ARTIFACT_THEME + '\nbody{padding:16px}', { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
    }
    return new Response('Not found', { status: 404 });
  }

  private place(window: BrowserWindow, material: Material, bounds: unknown, focus: boolean) {
    const { clip, view } = material;
    if (bounds === null) {
      if (clip.getVisible()) material.wasFocused = view.webContents.isFocused();
      clip.setVisible(false);
      return;
    }
    const box = browserBounds(bounds, window);
    const { clippedTop, clippedBottom } = bounds as Record<string, unknown>;
    const offset = (size: unknown) => {
      if (typeof size !== 'number' || !Number.isFinite(size) || size < 0 || size > 4096) throw new Error('Invalid lesson offset');
      return Math.round(size * window.webContents.getZoomFactor());
    };
    // Moving the full-size child inside the visible slice keeps controls still and preserves its own scroll position.
    const top = offset(clippedTop);
    view.setBounds({ x: 0, y: -top, width: box.width, height: box.height + top + offset(clippedBottom) });
    clip.setBounds(box);
    if (!clip.getVisible()) {
      window.contentView.addChildView(clip);
      clip.setVisible(true);
      this.onPresent();
    }
    if ((focus || material.wasFocused) && window.isFocused()) view.webContents.focus();
    material.wasFocused = false;
  }

  private close(id: string) {
    const material = this.open.get(id);
    if (!material) return;
    this.open.delete(id);
    const window = this.window();
    if (window && !window.isDestroyed()) window.contentView.removeChildView(material.clip);
    const contents = material.view.webContents;
    if (contents && !contents.isDestroyed()) contents.close();
  }

  releaseWindow(): void {
    for (const id of this.open.keys()) this.close(id);
  }
}
