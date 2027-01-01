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
import { applied, CHAT_REPOSITORY, checkedChatAction, hiddenBy, MOST_FILE, NO_CHAT, receivedChat, SEAL_BYTES, type ChatAction, type ChatConversation, type ChatEvent, type ChatFile, type ChatFrame, type ChatLink,
  type ChatMemoDevice, type ChatMessage, type ChatOutgoing, type ChatSnapshot, type ChatState, type ChatUpdate, type ChatWork, workNews } from './chat';
import { ChatFiles, refusal, type ChatFilesHost } from './chatFiles';
import { chatMembership, chatMembershipId, type ChatMembership as Membership, type RemoteServerStatus } from './contracts';
import { Memo, sealedFile } from './memo';

/** How far the work these messages show was known to be, by message; null where none of them shows any. */
function workOf({ conversations }: ChatState, id: string, messages: ChatMessage[]): Map<string, ChatWork | undefined> | null {
  if (messages.every(({ work }) => work === undefined)) return null;
  const { messages: held = [], past } = conversations[id] ?? {};
  const known = new Map<string, ChatWork | undefined>();
  for (const message of messages) if (message.work !== undefined) known.set(message.id, undefined);
  for (const page of [held, past?.messages ?? []]) {
    for (const message of page) if (message.work !== undefined && known.has(message.id)) known.set(message.id, message.work);
  }
  return known;
}

export type ChatUnsent = Membership & { memo: string[]; messages: ChatOutgoing[] };

function belongsTo(saved: Partial<Membership>, current: Membership): boolean {
  return saved.server === current.server && saved.key === current.key && saved.from === current.from
    && saved.deviceID === current.deviceID && saved.joinedAt === current.joinedAt;
}

export type ChatFeedHost = {
  /** One operation on the helper that keeps the server connection. */
  helper: (operation: 'chatInbox' | 'chatSend' | 'serverStatus', payload?: object) => Promise<{ chat?: unknown; moreChanges?: boolean; server?: unknown }>;
  /** One request about files to the server. */
  fetchFile: ChatFilesHost['fetch'];
  /** Tells the window, which may be closed. */
  changed: (update: ChatUpdate) => void;
  /** The window asks where chat stands, so its page hears what it's told from here on. */
  listening?: () => void;
  /** The public repositories this Mac works in on GitHub, as owner/name, which the server counts for "people who share a repository". */
  repositories: () => Promise<string[]>;
  /** A new message for this person, with what they let a notification show, or what came of work that was for them. */
  notify: (message: ChatMessage, conversation: ChatConversation, showText: boolean, group?: string, news?: { from: string; text: string }) => void;
  /** Keeps on this Mac's disk what hasn't gone yet, as a crash gives no warning; it holds nothing when nothing waits. */
  unsent: { read: () => Partial<ChatUnsent>; write: (next: Partial<ChatUnsent>) => void };
};

/** How often chat is looked at without a hint, which a helper that stopped can't give; asking also starts it again. */
const LOOK_MS = 30_000;
/** A message or an edit the server hasn't sent back by now, while connected, didn't go: it gives no answer to one it won't take. */
const ECHO_MS = 20_000;
/** Whoever runs a server could send what takes minutes to apply, here and once more in the window. After so long both answer their person first. */
const TURN_MS = 50;
/** How often the window hears how far a file is. */
const PROGRESS_MS = 200;
const MOST_REPOSITORIES = 1000;
const LINKS: readonly unknown[] = ['off', 'connecting', 'connected', 'unsupported', 'suspended'] satisfies ChatLink[];

/**
 * Chat on this Mac's main side, which keeps the conversations while the app runs, with its window open or not: it takes what the
 * helper holds, asks the server for what it missed after each connection, and sends again what the server never answered.
 */
export class ChatFeed {
  readonly files: ChatFiles;
  private readonly memo = new Memo();
  /** The messages whose files are on their way, each with what stops the one going now. */
  private readonly sending = new Map<string, { file: string; stop: AbortController }>();
  /** What went, or is going, with the connection there is now. */
  private readonly went = new Map<string, ReturnType<typeof setTimeout> | undefined>();
  private wanted = false;
  private delivering: Promise<void> | null = null;
  /** New words for a message, until the server sends them back. */
  private readonly edits = new Set<{ id: string; text: string; saved: () => void; cancel: () => void }>();
  private state: ChatState = NO_CHAT;
  private number = 0;
  private run: string | null = null;
  /** The server said so since this connection began: an older one drops a device that asks about files. */
  private takesFiles = false;
  /** The start of a frame whose end the next answer brings. */
  private readonly partial: Buffer[] = [];
  /** It caught up once since chat came on, so what comes now is new to this Mac's person. */
  private caughtUp = false;
  /** Whose messages are kept on disk, once what waited there from the last time is here. */
  private whose: Membership | null = null;
  private hinted = false;
  private draining: Promise<void> | null = null;
  /** Frames go out one at a time, in the order they were said. */
  private sent: Promise<unknown> = Promise.resolve();
  private readonly look: ReturnType<typeof setInterval>;

  constructor(private readonly host: ChatFeedHost) {
    this.files = new ChatFiles({
      server: async () => this.whose === null ? null : { host: this.whose.server, key: this.whose.key },
      fetch: host.fetchFile,
      askPass: () => this.send({ kind: 'pass' }),
      memo: id => this.memo.file(id),
    });
    this.look = setInterval(() => { if (this.state.link !== 'off') void this.hint(); }, LOOK_MS);
    this.look.unref?.();
  }

  close(): void {
    clearInterval(this.look);
    this.clearSends();
    for (const edit of this.edits) edit.cancel();
  }

  private clearSends(): void {
    for (const timer of this.went.values()) clearTimeout(timer);
    this.went.clear();
  }

  private forgetSend(id: string): void {
    clearTimeout(this.went.get(id));
    this.went.delete(id);
  }

  /** Where chat stands, as main itself looks at it. */
  get now(): ChatState {
    return this.state;
  }

  /** Work updates belong to the same enrollment as the outbox, even if another server lists the same conversation. */
  get membershipId(): string | null {
    return this.state.membership ?? null;
  }

  snapshot(): ChatSnapshot {
    this.host.listening?.();
    this.files.releaseAllBut(new Set(filesOf(this.state)));
    return { number: this.number, state: this.state };
  }

  /** The helper says frames wait, or that chat connected or dropped; settles once they're taken. */
  hint(): Promise<void> {
    this.hinted = true;
    return this.draining ??= this.drain().finally(() => {
      this.draining = null;
      if (this.hinted) void this.hint();
    });
  }

  private async drain(): Promise<void> {
    while (this.hinted) {
      this.hinted = false;
      for (let more = true; more;) {
        const reply = await this.host.helper('chatInbox').catch(() => null);
        if (reply === null) {
          // No helper, or none that answers: chat shows as off until one says otherwise, and a chat that was on as connecting.
          this.apply([{ kind: 'link', link: this.state.link === 'unknown' || this.state.link === 'off' ? 'off' : 'connecting' }]);
          return;
        }
        more = reply.moreChanges === true;
        await this.take(reply.chat);
      }
    }
  }

  private async take(value: unknown): Promise<void> {
    const chat = (value ?? {}) as { state?: unknown; run?: unknown; frames?: unknown; memo?: { keys: string[]; devices: ChatMemoDevice[] } };
    if (!LINKS.includes(chat.state)) return;
    const link = chat.state as ChatLink;
    const run = link !== 'off' && typeof chat.run === 'string' ? chat.run : null;
    const events: ChatEvent[] = [{ kind: 'link', link }];
    const starts = run !== null && run !== this.run && link === 'connected';
    if (run !== this.run) {
      this.files.startOver();
      this.partial.length = 0;
      if (starts) events.push({ kind: 'run' });
      // Keep queued sends out of the new connection while the helper checks whose it is.
      this.run = null;
      this.takesFiles = false;
    }
    if (starts || this.whose === null && link === 'connected') {
      const current = await this.membership();
      if (current === null) {
        // A welcome can precede the account. Keep the sign-in prompt available, but don't adopt any frames until we know whose.
        this.run = null;
        this.apply([{ kind: 'link', link: this.whose === null ? 'connected' : 'connecting' }]);
        return;
      }
      if (this.whose !== null && !belongsTo(this.whose, current)) this.apply([{ kind: 'link', link: 'off' }]);
      if (this.whose === null) this.restore(current, await chatMembershipId(current));
    }
    if (starts) this.run = run;
    // The helper can still have bytes queued after sign-out or before it confirms a new connection.
    if (this.run === null) {
      this.apply(events);
      return;
    }
    const { keys, devices = [] } = chat.memo ?? {};
    if (JSON.stringify(devices) !== JSON.stringify(this.state.memoDevices)) events.push({ kind: 'memoDevices', devices });
    events.push(...this.memo.take(keys, this.state.conversations[this.state.people?.memo?.conversation ?? '']));
    if (typeof chat.frames === 'string') {
      const bytes = Buffer.from(chat.frames, 'base64');
      let start = 0;
      for (let end = bytes.indexOf(10); end >= 0; end = bytes.indexOf(10, start)) {
        // A large frame can span many answers. Join its bytes once, including a character split across answers.
        const last = bytes.subarray(start, end);
        const line = this.partial.length === 0 ? last : Buffer.concat([...this.partial, last]);
        this.partial.length = 0;
        start = end + 1;
        const frame = readFrame(line.toString('utf8'));
        if (frame?.kind === 'passed') this.files.passed(frame.token);
        else if (frame !== null) events.push(this.memo.opened(frame));
      }
      if (start < bytes.length) this.partial.push(bytes.subarray(start));
    }
    const unnamed = this.state.people === null;
    for (let rest = events; rest.length > 0;) {
      const started = performance.now();
      rest = this.apply(rest, started + TURN_MS);
      // As long again for everything else.
      if (rest.length > 0) await new Promise(resolve => { setTimeout(resolve, performance.now() - started); });
    }
    // The server passes over someone it has no GitHub name for, so they ask again once an admin gives it.
    if (starts || unnamed && this.state.people !== null) void this.begin();
  }

  /** Applies events until this moment, one at least, and gives back the rest. */
  private apply(events: ChatEvent[], until = Infinity): ChatEvent[] {
    const changes = events.filter(event => event.kind !== 'link' || event.link !== this.state.link);
    const own = new WeakSet<object>();
    let done = 0;
    while (done < changes.length && (done === 0 || performance.now() < until)) {
      const event = changes[done++];
      const before = this.state;
      const latest = event.kind === 'messages' ? before.conversations[event.conversation]?.latest ?? 0 : 0;
      const known = event.kind === 'messages' ? workOf(before, event.conversation, event.messages) : null;
      this.state = applied(before, event, own);
      if (event.kind === 'messages') {
        if (event.before === undefined) {
          this.announce(latest, event.conversation, event.messages);
          if (known !== null) this.announceWork(known, event.conversation, event.messages);
        }
        for (const edit of this.edits) {
          if (event.messages.some(({ id, text, from, deleted }) => !deleted && from.id === this.whose?.from && id === edit.id && text === edit.text)) edit.saved();
        }
      }
      if (event.kind === 'state') this.takesFiles = event.room !== undefined;
      if (event.kind === 'run' || event.kind === 'link' && event.link !== 'connected') this.clearSends();
      if (event.kind === 'link' && event.link === 'off') {
        this.caughtUp = false;
        for (const edit of this.edits) edit.cancel();
        // Someone turned it off; as Shifting starts, its helper may only not have answered yet.
        if (before.link !== 'unknown') this.keep({});
        this.whose = null;
        for (const { stop } of this.sending.values()) stop.abort();
        this.files.forget();
        this.memo.forget();
      }
      if (before.outbox !== this.state.outbox) {
        if (event.kind === 'unsent') this.forgetSend(event.id);
        if (this.went.size > 0 && before.outbox.length > this.state.outbox.length) {
          const pending = new Set(this.state.outbox.map(message => message.id));
          for (const id of this.went.keys()) if (!pending.has(id)) this.forgetSend(id);
        }
        const waiting = new Set(filesOf(this.state));
        this.files.release(filesOf(before).filter(file => !waiting.has(file)));
        if (event.kind !== 'uploaded') this.keepOutbox();
      }
      if (event.kind === 'caughtUp') {
        this.caughtUp = true;
        void this.deliverWaiting();
      }
    }
    if (done > 0) this.host.changed({ number: ++this.number, events: changes.slice(0, done) });
    return changes.slice(done);
  }

  /**
   * The newest message to tell of: from the other in a direct conversation that isn't muted, or that they came with this person's code;
   * in a group, one that reaches this person, muted or not, or any other outside its threads when they asked for every message, but none of
   * someone they blocked. What waited before this Mac first caught up only counts as unread.
   */
  private announce(latest: number, id: string, messages: ChatMessage[]): void {
    const { people, conversations } = this.state;
    const conversation = conversations[id];
    if (!this.caughtUp || conversation === undefined || people === null || conversation.status !== 'open') return;
    const [me] = conversation.members;
    const { direct, mentions, groups } = people.notifications;
    const wanted = (each: ChatMessage) => each.work === undefined && (each.event === undefined || each.event === 'joined' && conversation.topic === undefined) && hiddenBy(people, conversation, each) !== 'blocked' && (conversation.topic === undefined ? direct && !conversation.muted
      : me !== undefined && each.reaches.includes(me.github.id) ? mentions : groups && !conversation.muted && each.thread === undefined);
    const seen = Math.max(latest, me?.read ?? 0);
    const message = messages.findLast(each => each.number > seen && !each.deleted && each.from.id !== me?.github.id && wanted(each));
    if (message !== undefined) this.host.notify(message, conversation, people.notifications.showText && hiddenBy(people, conversation, message) === null, this.state.groups[conversation.topic?.group ?? '']?.name);
  }

  /** Only the end of someone's work is told of, and only to whom it was for: in a group as what reaches them, else as a direct message is. */
  private announceWork(known: Map<string, ChatWork | undefined>, id: string, messages: ChatMessage[]): void {
    const { people, conversations, groups } = this.state;
    const conversation = conversations[id];
    if (!this.caughtUp || conversation === undefined || people === null || conversation.status !== 'open') return;
    const me = conversation.members[0]?.github.id ?? 0;
    const { topic, muted } = conversation;
    if (!(topic === undefined ? people.notifications.direct && !muted : people.notifications.mentions)) return;
    for (const message of messages) {
      const { work, from } = message;
      if (work === undefined || from.id === me || !work.whom.includes(me) || hiddenBy(people, conversation, message) !== null) continue;
      const news = workNews(from.login, known.get(message.id), work);
      if (news !== null) this.host.notify(message, conversation, true, groups[topic?.group ?? '']?.name, news);
    }
  }

  /** A connection asks for what this Mac missed, and says what it works in once that's known: GitHub may take its time. */
  private async begin(): Promise<void> {
    const run = this.run;
    void this.host.repositories().then(repositories => {
      if (run !== this.run) return;
      const names = [...new Set(repositories.map(name => name.toLowerCase()))].filter(name => CHAT_REPOSITORY.test(name)).slice(0, MOST_REPOSITORIES);
      return this.send({ kind: 'repositories', repositories: names });
    }).catch(() => undefined);
    const seen = Object.values(this.state.conversations).filter(held => held.change > 0).map(held => ({ conversation: held.id, change: held.change }));
    await this.send({ kind: 'catchUp', seen }).catch(() => undefined);
  }

  private async membership(): Promise<Membership | null> {
    const now = (await this.host.helper('serverStatus').catch(() => null))?.server as RemoteServerStatus | undefined;
    return chatMembership(now);
  }

  /**
   * What hadn't gone when Shifting last ran is back in the outbox before this Mac hears what it missed, which takes out what did arrive. Files
   * were only in memory, so a message with some waits for its person.
   */
  private restore(current: Membership, membership: string): void {
    const saved = this.host.unsent.read();
    const { memo, messages = [] } = saved;
    if (belongsTo(saved, current) && Array.isArray(memo)) {
      // A server needn't name the memo again. Restoring its notes as ordinary chat would send their words in the clear.
      this.memo.remember(memo);
      this.apply(messages.flatMap(({ unsent, why, there: _there, ...message }): ChatEvent[] =>
        [{ kind: 'sending', message }, ...unsent || message.files !== undefined ? [{ kind: 'unsent', id: message.id, why, missingFiles: message.files !== undefined } as const] : []]));
    }
    this.whose = current;
    this.apply([{ kind: 'membership', id: membership }]);
    this.keepOutbox();
  }

  private keepOutbox(): void {
    if (this.whose === null) return;
    const messages = this.state.outbox;
    const memo = [...new Set(messages.flatMap(({ conversation }) => conversation !== undefined && this.memo.is(conversation) ? [conversation] : []))];
    this.keep(messages.length === 0 ? {} : { ...this.whose, memo, messages });
  }

  /** A full disk costs only this. */
  private keep(next: Partial<ChatUnsent>): void {
    try { this.host.unsent.write(next); }
    catch (error) { console.warn('Unable to keep what chat hasn’t sent yet', error); }
  }

  /** One thing the window asks for. A message goes to the outbox first, and stays there until the server sends it back; an edit settles once it does. */
  async act(value: unknown, guard?: unknown): Promise<void> {
    if (guard !== undefined && (typeof guard !== 'object' || guard === null || !('membership' in guard) || this.whose === null || guard.membership !== this.membershipId)) {
      throw new Error('The chat account changed.');
    }
    const action = checkedChatAction(value);
    if (action === null || this.state.link === 'off' || this.state.link === 'unknown') throw new Error('Chat can’t send that.');
    if (action.kind === 'send') {
      if (this.whose === null) throw new Error('Wait for chat to confirm your account.');
      const { kind: _kind, ...message } = action;
      const previous = this.waiting(message.id);
      if (guard !== undefined && 'retry' in guard && guard.retry === true && (!previous?.unsent || previous.conversation !== message.conversation
        || previous.githubID !== message.githubID || previous.thread !== message.thread || previous.replyTo !== message.replyTo)) throw new Error('This message is no longer waiting.');
      const { files = [] } = message;
      if (!files.every(file => this.files.has(file))) throw new Error('Those files aren’t here any more. Add them again.');
      if (this.memo.is(message.conversation)) {
        if (files.some(({ size }) => size > MOST_FILE - SEAL_BYTES)) throw new Error('A file can be up to 20 MB.');
        this.memo.add(files);
      }
      this.apply([{ kind: 'sending', message: { ...message, sentAt: Date.now() } }]);
      this.forgetSend(message.id);
      void this.deliverWaiting();
      return;
    }
    if (action.kind === 'older') {
      const run = this.run;
      const { conversation, thread, before } = action;
      this.apply([{ kind: 'loading', conversation, thread }]);
      try { await this.send(action); }
      catch (error) {
        if (this.run === run) this.apply([{ kind: 'loadFailed', conversation, thread, before }]);
        throw error;
      }
      return;
    }
    if (action.kind !== 'edit') return this.send(action);
    const { id, text } = action;
    const sealed = this.memo.edited(id, text);
    const edit = { id, text, saved: () => {}, cancel: () => {} };
    let late: ReturnType<typeof setTimeout> | undefined;
    const back = new Promise<void>((resolve, reject) => {
      edit.saved = resolve;
      edit.cancel = () => reject(new Error('The chat account changed.'));
      late = setTimeout(() => reject(new Error('The server didn’t save your change.')), ECHO_MS);
    });
    this.edits.add(edit);
    try { await Promise.all([this.send(sealed === null ? action : { ...action, ...sealed }), back]); }
    finally {
      clearTimeout(late);
      this.edits.delete(edit);
    }
  }

  /** The server is there, this Mac caught up with it, and it takes how far work is. */
  get takesWork(): boolean {
    return this.state.link === 'connected' && !this.state.catching && this.state.people?.work === true;
  }

  /** How far this person's work is, in the message with this ID. It fails while the server can't take it, and nothing here sends it again. */
  share(id: string, conversation: string, work: ChatWork): Promise<void> {
    return this.takesWork ? this.send({ kind: 'share', id, conversation, work }) : Promise.reject(new Error('The server takes no work now.'));
  }

  /** Takes a message that didn't go off the outbox, and its files off the server. */
  discard(id: unknown): void {
    const waiting = this.state.outbox.find(each => each.id === id);
    if (waiting === undefined) return;
    this.sending.get(waiting.id)?.stop.abort();
    this.apply([{ kind: 'discard', id: waiting.id }]);
    for (const file of waiting.files ?? []) this.drop(file.id);
  }

  /** Leaves one file out of a message that's on its way. */
  leaveOut(id: unknown, file: unknown): void {
    if (typeof id !== 'string' || typeof file !== 'string' || !this.state.outbox.some(each => each.id === id && each.files?.some(one => one.id === file) === true)) return;
    const going = this.sending.get(id);
    this.apply([{ kind: 'leftOut', id, file }]);
    if (going?.file === file) going.stop.abort();
    this.drop(file);
  }

  private drop(file: string): void {
    void this.send({ kind: 'dropFile', id: file }).catch(() => undefined);
  }

  /** Something isn't on the server yet, and only this Mac has it. */
  get sendingStill(): boolean {
    return this.state.outbox.some(waiting => !waiting.unsent);
  }

  /** What's still on its way has files, which a quit loses: words are kept. */
  get sendingFiles(): boolean {
    return this.state.outbox.some(waiting => !waiting.unsent && waiting.files !== undefined);
  }

  private waiting(id: string): ChatOutgoing | undefined {
    return this.state.outbox.find(each => each.id === id);
  }

  /**
   * Sends all that waits, one after another as it was written. A message written while a connection is new would otherwise overtake what
   * waited for that connection, for everyone and for good.
   */
  private deliverWaiting(): Promise<void> {
    this.wanted = true;
    return this.delivering ??= this.deliverAll().finally(() => {
      this.delivering = null;
      if (this.wanted) void this.deliverWaiting();
    });
  }

  private async deliverAll(): Promise<void> {
    const next = () => this.run === null || this.state.link !== 'connected' ? undefined
      : this.state.outbox.find(({ id, unsent, conversation }) => !unsent && !this.went.has(id) && (this.memo.ready || !this.memo.is(conversation)));
    while (this.wanted) {
      this.wanted = false;
      for (let waiting = next(); waiting !== undefined; waiting = next()) {
        const { id, files } = waiting;
        this.went.set(id, undefined);
        const waits = this.deliver(id).then(gone => {
          // Not connected: it goes once this Mac caught up, or before the next one written.
          if (gone || this.state.link === 'connected') return false;
          this.forgetSend(id);
          return true;
        });
        // Files take their time, and what's written after them goes on.
        if (files === undefined && await waits) break;
      }
    }
  }

  /** Whether it went. */
  private async deliver(id: string): Promise<boolean> {
    if (this.waiting(id)?.files !== undefined && !await this.sendFiles(id)) return false;
    const message = this.waiting(id);
    if (message === undefined) return false;
    const { conversation, githubID, text, files, replyTo, thread } = message;
    const frame = { kind: 'send', id, conversation, githubID, text, files, replyTo, thread } as const;
    const run = this.run;
    const fail = () => {
      if (this.run === run && this.state.link === 'connected' && this.waiting(id) === message) this.apply([{ kind: 'unsent', id }]);
    };
    try { await this.send(this.memo.is(conversation) ? { ...frame, ...this.memo.words(message), files: files?.map(sealedFile) } : frame); }
    catch {
      // A dropped connection can reach the helper before its notice reaches us. Reconnect retries those sends.
      await this.hint();
      fail();
      return false;
    }
    if (this.run === run && this.state.link === 'connected' && this.waiting(id) === message) {
      const timer = setTimeout(fail, ECHO_MS);
      timer.unref?.();
      this.went.set(id, timer);
    }
    return true;
  }

  /** Puts a message's files on the server, one after another, and says whether the message can follow; not while an earlier try still goes. */
  private async sendFiles(id: string): Promise<boolean> {
    if (this.sending.has(id)) return false;
    // One left out meanwhile isn't in the message any more, and the others go on without it.
    const each = async (work: (file: ChatFile, stop: AbortSignal) => Promise<unknown>) => {
      const done = new Set<string>();
      const next = () => this.waiting(id)?.files?.find(file => !done.has(file.id));
      for (let file = next(); file !== undefined; file = next()) {
        done.add(file.id);
        const stop = new AbortController();
        this.sending.set(id, { file: file.id, stop });
        try { await work(file, stop.signal); }
        catch (error) { if (!stop.signal.aborted) throw error; }
      }
    };
    try {
      // Room is made for all of them first, so one too many shows before any has gone.
      const from = new Map<string, number>();
      await each(async (file, stop) => { from.set(file.id, await this.files.start(file, stop)); });
      await each((file, stop) => {
        let told = 0;
        return this.files.send(file, from.get(file.id) ?? 0, stop, there => {
          if (stop.aborted || there < file.size && Date.now() - told < PROGRESS_MS) return;
          told = Date.now();
          this.apply([{ kind: 'uploaded', id, file: file.id, there }]);
        });
      });
      return true;
    }
    catch (error) {
      // Not connected: they go on once this Mac caught up.
      if (this.state.link === 'connected' && this.waiting(id) !== undefined) this.apply([{ kind: 'unsent', id, why: refusal(error) }]);
      return false;
    }
    finally { this.sending.delete(id); }
  }

  private send(frame: ChatAction & { sealed?: string } | { kind: 'share'; id: string; conversation: string; work: ChatWork } | { kind: 'pass' } | { kind: 'repositories'; repositories: string[] } | { kind: 'catchUp'; seen: { conversation: string; change: number }[] }): Promise<void> {
    if (!this.takesFiles && (frame.kind === 'pass' || frame.kind === 'listFiles' || frame.kind === 'dropFile')) return Promise.reject(new Error('The server takes no files now.'));
    const run = this.run;
    const next = this.sent.then(() => {
      if (run === null || this.run !== run || this.state.link !== 'connected') throw new Error('Chat isn’t connected now.');
      return this.host.helper('chatSend', { frame: JSON.stringify({ type: 'chat', frame }) });
    });
    this.sent = next.catch(() => undefined);
    return next.then(() => undefined);
  }
}

const filesOf = ({ outbox }: ChatState): string[] => outbox.flatMap(waiting => waiting.files ?? []).map(file => file.id);

function readFrame(line: string): ChatFrame | null {
  let frame: ReturnType<typeof receivedChat> = null;
  try { frame = receivedChat((JSON.parse(line) as { frame?: unknown } | null)?.frame); }
  catch { /* not JSON */ }
  if (frame === null) console.warn('Chat left out a frame it can’t read.');
  return frame;
}
