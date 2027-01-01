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
import { createHash, X509Certificate } from 'node:crypto';
import { Notification, session, type BrowserWindow, type Session, type WebContents } from 'electron';
import { inShort, webAddress } from '@shifting/remote/contracts';
import { ChatFeed, type ChatFeedHost, type ChatUnsent } from '@shifting/remote/main';
import { PrivateJsonFile } from '../privateFile';
import type { RepositorySearchResultDto, WorkspaceDto } from '../types';
import { CAME } from './model';
import { SharedWorkFeed, type KeptWork, type SharedWorkHost } from './sharedWork';

const HOUR_MS = 3_600_000;

/**
 * What this Mac works in on GitHub that anyone can see: a fork's upstream, since that's what its people share. Whoever runs the server
 * reads these names, so a private repository's stays on this Mac, and so does one that GitHub didn't say is public.
 */
export function publicRepositories(find: (name: string) => Promise<RepositorySearchResultDto[]>): (workspaces: WorkspaceDto[]) => Promise<string[]> {
  // Asked again after an hour, not with each connection: a server that comes and goes would use up GitHub's limit.
  const asked = new Map<number, { at: number; name: string; open: boolean }>();
  const isPublic = async (id: number, name: string) => {
    const last = asked.get(id);
    if (last?.name === name && Date.now() - last.at < HOUR_MS) return last.open;
    try {
      const [found] = await find(name);
      const open = found?.id === id && found.visibility === 'public';
      asked.set(id, { at: Date.now(), name, open });
      return open;
    }
    // It may have turned private since GitHub was last asked, which the next connection does again.
    catch { return false; }
  };
  return async workspaces => {
    const here = workspaces.filter(each => each.hostingServer.provider === 'GITHUB' && each.hostingServer.webBaseUrl === 'https://github.com')
      .map(each => ({ id: each.monitoredRepositoryId, name: `${each.monitoredOwner}/${each.monitoredRepo}` }));
    const open = await Promise.all(here.map(each => isPublic(each.id, each.name)));
    return here.filter((_, index) => open[index]).map(each => each.name);
  };
}

/**
 * Files go to the server in a session of their own, which holds a private one to its key, as the connection to it is held, and any other
 * to a certificate this Mac trusts.
 */
export function fileRequests(): ChatFeedHost['fetchFile'] {
  let files: { origin: string; pin?: string; session: Session } | undefined;
  return ({ host, key }, path, init) => {
    const { origin, hostname } = new URL(key === undefined ? webAddress(host) : `https://${host}`);
    const pin = key?.toUpperCase();
    if (files?.origin !== origin || files.pin !== pin) {
      // Chromium caches certificate decisions and reuses open connections within a session.
      const partition = createHash('sha256').update(JSON.stringify([origin, pin])).digest('hex');
      const own = session.fromPartition(`chat-files-${partition}`, { cache: false });
      if (pin !== undefined) own.setCertificateVerifyProc((request, decide) => {
        if (request.hostname !== hostname) return decide(-2);
        try {
          const publicKey = new X509Certificate(request.certificate.data).publicKey.export({ type: 'spki', format: 'der' });
          decide(createHash('sha256').update(publicKey).digest('hex').toUpperCase() === pin ? 0 : -2);
        }
        catch { decide(-2); }
      });
      files = { origin, pin, session: own };
    }
    return files.session.fetch(`${origin}/v1/files/${path}`, { ...init, credentials: 'omit', redirect: 'error', cache: 'no-store' });
  };
}

/**
 * Chat for the app's one window, with a macOS notification for each new message while Shifting isn't in front. `open` shows a conversation,
 * or the group behind a link, as `join/` and its code.
 */
export function startChat({ helper, workspaces, find, window, reveal, unsent, work: { kept, ...facts } }: {
  helper: ChatFeedHost['helper'];
  workspaces: () => Promise<WorkspaceDto[]>;
  /** The GitHub repository with this owner/name, as GitHub says it is now. */
  find: (name: string) => Promise<RepositorySearchResultDto[]>;
  window: () => BrowserWindow | null;
  reveal: () => Promise<void>;
  /** The file for what hasn't gone yet. */
  unsent: string;
  /** How far this Mac's work is, and the file for what of it is shown where. */
  work: Pick<SharedWorkHost, 'progress' | 'activity'> & { kept: string };
}): { feed: ChatFeed; work: SharedWorkFeed; open: (what: string) => void } {
  // One for each conversation: a newer message takes its place. Kept here, since one that's collected no longer hears its click.
  const shown = new Map<string, { notification: Notification; message: string; change: number; sender: number; preview: boolean }>();
  const dismiss = (id: string) => {
    const current = shown.get(id);
    shown.delete(id);
    current?.notification.close();
  };
  let failed = false;
  const send = (channel: string, payload: unknown) => {
    const page = window();
    if (page !== null && !page.isDestroyed() && !page.webContents.isDestroyed()) page.webContents.send(channel, payload);
  };
  // A page listens once it has asked for the chats, which a new window's does only when the app in it has opened. Until then a link waits.
  let listener: WebContents | undefined;
  let opening: string | null = null;
  const tell = () => {
    if (opening !== null) send('chat:open', opening);
    opening = null;
  };
  const open = (what: string) => {
    opening = what;
    void reveal().then(() => {
      const page = window()?.webContents;
      if (page !== undefined && page === listener && !page.isLoading()) tell();
    }).catch(error => console.warn('Unable to open a chat', error));
  };
  const listening = () => {
    listener = window()?.webContents;
    tell();
  };
  const named = publicRepositories(find);
  const feed = new ChatFeed({
    helper,
    fetchFile: fileRequests(),
    listening,
    unsent: new PrivateJsonFile<Partial<ChatUnsent>>(() => unsent, 'unsent chat messages', value => Array.isArray(value.messages) ? value : {}),
    changed: update => {
      let check = false;
      for (const event of update.events) {
        if (event.kind === 'link' && event.link === 'off' && !opening?.startsWith('join/')) opening = null;
        if (shown.size === 0) continue;
        if (event.kind === 'messages') {
          const current = shown.get(event.conversation);
          if (current && event.messages.some(message => message.id === current.message && message.change > current.change)) dismiss(event.conversation);
        }
        if (event.kind === 'state' || event.kind === 'link' || event.kind === 'gone' || event.kind === 'caughtUp' || event.kind === 'conversation' && event.status === 'hidden') check = true;
      }
      if (check) {
        const { conversations, people } = feed.now;
        for (const [id, notice] of shown) {
          if (!conversations[id] || !people || notice.preview && !people.notifications.showText || people.blocked.some(person => person.github.id === notice.sender)
            || people.reported?.some(report => report.message === notice.message)) dismiss(id);
        }
      }
      send('chat:update', update);
      work.heard(update.events);
    },
    repositories: async () => named(await workspaces()),
    notify: (message, conversation, showText, group, news) => {
      if (failed || window()?.isFocused() === true || !Notification.isSupported()) return;
      const { id } = conversation;
      dismiss(id);
      const said = message.text === '' ? inShort(message.files ?? []) : message.text.slice(0, 300);
      const who = news?.from ?? message.from.login;
      const notification = new Notification({ title: group === undefined ? who : `${who} in ${group}`, body: news?.text ?? (message.event === 'joined' ? CAME : showText ? said : 'New message') });
      shown.set(id, { notification, message: message.id, change: message.change, sender: message.from.id, preview: showText && news === undefined && message.event !== 'joined' });
      notification.on('click', () => { if (shown.get(id)?.notification === notification) open(id); });
      notification.on('close', () => { if (shown.get(id)?.notification === notification) shown.delete(id); });
      notification.on('failed', (_event, error) => {
        // An unsigned build or a person's no: asking again for each message changes nothing.
        failed = true;
        console.warn('Chat notifications paused until restart. Use a signed build and allow notifications in System Settings.', error);
      });
      notification.show();
    },
  });
  const work = new SharedWorkFeed({
    ...facts,
    chat: feed,
    kept: new PrivateJsonFile<KeptWork>(() => kept, 'what’s shown of your work', value => ({
      membership: typeof value.membership === 'string' ? value.membership : undefined, shares: Array.isArray(value.shares) ? value.shares as KeptWork['shares'] : [],
    })),
    changed: shares => send('chat-work:changed', shares),
  });
  return { feed, work, open };
}
