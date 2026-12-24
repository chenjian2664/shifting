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
import { Button, Failure, RefreshButton, Skeleton, WaitButton } from '@shifting/ui/slate';
import { useMenu } from '@shifting/ui/useMenu';
import {
  Archive, Check, ChevronDown, Download, Ellipsis, EyeOff, File, FileImage, Forward, Inbox, Mail, MailPlus, Paperclip, PenLine, Reply, ReplyAll, Search,
  Settings, Sparkle, Star, SquareArrowOutUpRight, X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { OPENABLE_ATTACHMENT, type GoogleAccount, type GoogleAttachment, type GoogleMailPage, type GoogleMailSummary, type GoogleMessage } from '../contracts';
import { draftKey, keepWriting, useDrafts, writingAt, type Writing } from './drafts';
import { errorText } from './EventLayer';
import { useGoogleHost } from './host';
import MailComposer, { MailReply, wasRefused } from './MailComposer';
import MailHtml, { cleanMail } from './MailHtml';
import {
  display, draftFor, draftNoun, FILTERS, fileSize, fullTime, gmailLink, listTime, searchQuery, sentBody, written, type DraftKind, type MailFilter,
} from './mailFormat';
import PersonMark, { SenderMark } from './PersonMark';
import { useGoogle } from './useGoogle';

// Mail stays in memory while Shifting runs, so coming back shows the last page at once and reads it again quietly.
const pages = new Map<string, GoogleMailPage>();
// An opened email keeps its body, which Gmail never changes, so opening it again needs no read; its star and unread come from the list row.
// ponytail: the 50 latest, oldest dropped first; an LRU if people reopen old mail often.
const opened = new Map<string, GoogleMessage>();
const KEPT = 50;
let rememberedProfile: string | null = null;

type Sent = { threadId: string; text: string; to: string };
/** A mail the user just discarded and may want back, and its key among the drafts. */
type Gone = { id: string; target: string; mail: Writing };

export default function GmailScreen() {
  const host = useGoogleHost();
  const { bridge } = host;
  const { status } = useGoogle(bridge);
  const accounts = useMemo(() => status?.accounts ?? [], [status]);
  const [profile, setProfile] = useState<string | null>(rememberedProfile);
  const account: GoogleAccount | null = accounts.find(item => item.profile === profile) ?? accounts[0] ?? null;
  const [filter, setFilter] = useState<MailFilter>('Inbox');
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const key = account ? `${account.profile}\n${searchQuery(filter, query)}` : '';
  const [page, setPage] = useState<GoogleMailPage | null>(() => pages.get(key) ?? null);
  // The whole list, or the page after what it shows.
  const [loading, setLoading] = useState<'list' | 'next' | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState<GoogleMessage | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [images, setImages] = useState<Set<string>>(() => new Set());
  const [quoted, setQuoted] = useState(false);
  const drafts = useDrafts();
  // The mail being written on screen; the others wait for their email, or for Compose, to come up again.
  const [writing, setWriting] = useState<string | null>(null);
  const [gone, setGone] = useState<Gone | null>(null);
  const [sent, setSent] = useState<Sent[]>([]);
  const [menu, setMenu] = useState(false);
  const menuRef = useMenu(() => setMenu(false), true);
  const generation = useRef(0);
  const reading = useRef('');

  /** False when it could not be read. */
  const load = useCallback(async (user: boolean, pageToken = ''): Promise<boolean> => {
    if (!account) return true;
    const current = ++generation.current;
    const cacheKey = key;
    setLoading(pageToken === '' ? 'list' : 'next');
    if (user) setListError(null);
    try {
      const next = await bridge.searchGoogleMail(account.profile, searchQuery(filter, query), pageToken);
      if (current !== generation.current) return true;
      const merged = pageToken ? { mail: [...(pages.get(cacheKey)?.mail ?? []), ...next.mail], nextPageToken: next.nextPageToken } : next;
      pages.set(cacheKey, merged);
      setPage(merged);
      setListError(null);
      return true;
    } catch (cause) {
      // Only a load the user started, or one with nothing on screen, says it failed; a quiet refresh keeps what is there.
      if (current === generation.current && (user || !pages.has(cacheKey))) setListError(errorText(cause, 'Gmail could not be read.'));
      return false;
    } finally {
      if (current === generation.current) setLoading(null);
    }
  }, [account, bridge, filter, key, query]);

  useEffect(() => {
    setPage(pages.get(key) ?? null);
    setListError(null);
    void load(false);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- reload when the account or the search changes

  const keyOf = (source: string | null) => draftKey(account?.profile ?? '', source);
  /** What is written and not sent yet, to this email or as a new one. */
  const unsent = (source: string | null): Writing | null => {
    const found = writingAt(keyOf(source));
    return found !== undefined && written(found.draft, account?.email ?? '') ? found : null;
  };
  // A new mail left unsent has no row to wait on, so it is there again when its account comes up.
  useLayoutEffect(() => setWriting(unsent(null) === null ? null : keyOf(null)), [account?.profile]); // eslint-disable-line react-hooks/exhaustive-deps -- only as the account comes up

  const patch = (id: string, change: Partial<GoogleMailSummary>) => {
    const apply = (value: GoogleMailPage | null) => value && { ...value, mail: value.mail.map(row => row.id === id ? { ...row, ...change } : row) };
    setPage(value => { const next = apply(value); if (next) pages.set(key, next); return next; });
  };

  const open = async (id: string) => {
    if (!account) return;
    const cacheKey = `${account.profile}\n${id}`;
    const row = page?.mail.find(item => item.id === id);
    const kept = opened.get(cacheKey);
    reading.current = id;
    setSelected(id); setReadError(null); setQuoted(false); setWriting(unsent(id) === null ? null : keyOf(id));
    // An unread row is read again: that read is what marks it read in Gmail.
    if (kept && !row?.unread) { setMessage(row ? { ...kept, starred: row.starred } : kept); return; }
    setMessage(null);
    try {
      const read = await bridge.openGoogleMail(account.profile, id);
      opened.set(cacheKey, read);
      if (opened.size > KEPT) opened.delete(opened.keys().next().value ?? '');
      patch(id, { unread: false });
      if (reading.current === id) setMessage(read);
    } catch (cause) {
      if (reading.current === id) setReadError(errorText(cause, 'The message could not be read.'));
    }
  };

  const close = () => { setSelected(null); setMessage(null); setWriting(null); };
  const act = async (run: () => Promise<void>, undo: () => void) => {
    try { await run(); } catch (cause) { undo(); setListError(errorText(cause, 'Gmail did not take that change.')); }
  };
  const star = (row: GoogleMailSummary) => {
    if (!account) return;
    patch(row.id, { starred: !row.starred });
    if (message?.id === row.id) setMessage({ ...message, starred: !row.starred });
    void act(() => bridge.starGoogleMail(account.profile, row.id, !row.starred), () => patch(row.id, { starred: row.starred }));
  };
  const archive = (id: string) => {
    if (!account || !page) return;
    const before = page;
    const next = { ...page, mail: page.mail.filter(row => row.id !== id) };
    pages.set(key, next); setPage(next);
    // The mark of an unsent reply goes with the row, so the email stays open with it.
    if (unsent(id) === null) close();
    void act(() => bridge.archiveGoogleMail(account.profile, id), () => { pages.set(key, before); setPage(before); });
  };
  const markUnread = (id: string) => {
    if (!account) return;
    patch(id, { unread: true }); close();
    void act(() => bridge.markGoogleMailUnread(account.profile, id), () => patch(id, { unread: false }));
  };

  const { draft, send } = (writing === null ? undefined : drafts.get(writing)) ?? { draft: null, send: null };
  // A reply is written under its message; a new or forwarded one, and the review of any, takes the pane.
  const replying = send?.state === 'editing' && (draft?.kind === 'reply' || draft?.kind === 'replyAll');
  const compose = (kind: DraftKind) => {
    if (!account) return;
    const source = kind === 'new' ? null : message;
    const target = keyOf(source?.id ?? null);
    const found = writingAt(target);
    // The words stay when a reply becomes one to everybody, or a forward. A mail on its way out stays as it goes.
    if (found === undefined || (found.draft.kind !== kind && found.send.state !== 'sending')) {
      keepWriting(target, { draft: { ...draftFor(kind, source, account.email), body: found?.draft.body ?? '' }, send: { state: 'editing' } });
    }
    if (source === null) { setSelected(null); setMessage(null); }
    setWriting(target);
  };
  // What is changed on the way out of a mail that was just discarded does not bring it back.
  const change = (next: Partial<Writing>) => { if (writing !== null && draft !== null && writingAt(writing) !== undefined) keepWriting(writing, { draft, send, ...next }); };
  const discard = () => {
    if (writing === null || draft === null) return;
    keepWriting(writing, null); setWriting(null);
    if (written(draft, account?.email ?? '')) setGone({ id: crypto.randomUUID(), target: writing, mail: { draft, send } });
  };
  /** Brings a mail being written on screen: under the email it answers, or as the new one. */
  const show = ({ draft: { source } }: Writing) => { if (source === null) compose('new'); else void open(source.id); };
  const bringBack = ({ target, mail }: Gone) => {
    // Anything written there since stays, after the words that come back.
    keepWriting(target, { ...mail, draft: { ...mail.draft, body: [mail.draft.body, writingAt(target)?.draft.body].filter(Boolean).join('\n\n') } });
    setGone(null); show(mail);
  };
  const submit = async (target: string, profile: string): Promise<void> => {
    const mail = writingAt(target);
    if (mail === undefined) return;
    const { draft } = mail;
    const going: Writing = { draft, send: { state: 'sending', reason: mail.send.reason } };
    // How it went belongs to this mail alone, whatever is written or shown by then.
    const ended = (left: Writing | null) => { if (writingAt(target) === going) keepWriting(target, left); };
    keepWriting(target, going);
    try {
      await bridge.sendGoogleMail(profile, {
        to: draft.to, cc: draft.cc, subject: draft.subject, body: sentBody(draft),
        inReplyTo: draft.kind === 'reply' || draft.kind === 'replyAll' ? draft.source?.id ?? null : null,
        forwarding: draft.kind === 'forward' ? draft.source?.id ?? null : null,
      });
      setSent(list => [...list, { threadId: draft.source?.threadId ?? '', text: draft.body.trim().split('\n')[0], to: draft.to.join(', ') }]);
      ended(null);
    } catch (cause) {
      ended({ draft, send: { state: 'failed', reason: errorText(cause, 'Gmail did not send it.') } });
    }
  };

  const search = (event: FormEvent) => { event.preventDefault(); setQuery(typed); };
  const clear = () => { setTyped(''); setQuery(''); };
  const choose = (next: GoogleAccount) => {
    rememberedProfile = next.profile; setProfile(next.profile); setMenu(false); setGone(null); close();
  };

  if (status !== null && account === null) {
    return <main className="gw-page" aria-label="Gmail"><div className="gw-empty gw-center">
      <span className="gw-tile"><Mail aria-hidden="true" /></span><p>No Google account is signed in.</p>
      <a className="gw-link" href={host.settingsUrl}>Open Google Workspace settings</a>
    </div></main>;
  }

  const rows = page?.mail ?? [];
  const thread = message ? rows.filter(row => row.threadId === message.threadId && row.id !== message.id)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')) : [];
  const threadSent = message ? sent.filter(item => item.threadId === message.threadId) : [];
  const lastSent = sent.at(-1);
  const clean = message?.html ? cleanMail(message.html) : null;
  const pickRow = (row: GoogleMailSummary) => { void open(row.id); };
  // A mail that was not sent after the user had gone on to something else: its row may not be in this list, and a new one has none.
  const notSent = [...drafts].map(([target, mail]) => {
    const from = accounts.find(item => target.startsWith(draftKey(item.profile, null)));
    const named = `${draftNoun[mail.draft.kind]} to ${mail.draft.to[0]}${from === account ? '' : ` from ${from?.email}`}`;
    return from && target !== writing && mail.send.reason !== undefined && <Failure line key={target} why={mail.send.reason} onRetry={() => submit(target, from.profile)}
      title={wasRefused(mail.send.reason) ? `Couldn’t send your ${named}` : `Your ${named} is still here`}>
      {from === account && <button type="button" className="gw-link" onClick={() => show(mail)}>Open</button>}</Failure>;
  });

  return <main className="gw-page" aria-label="Gmail">
    <header className="gw-head">
      <h1>Gmail</h1>
      {host.StarButton && account && <host.StarButton account={account.name || account.email} />}
      {accounts.length > 1 && account && <div className="gw-switch">
        <Button variant="ghost" size="sm" type="button" className="gw-switch-btn" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(value => !value)}>
          <PersonMark size={24} /><span className="gw-cut">{account.email}</span><ChevronDown aria-hidden="true" className="gw-muted" />
        </Button>
        {menu && <div ref={menuRef} className="gw-menu slate-menu" data-soft="menu" role="menu" aria-label="Accounts">
          {accounts.map(item => <button type="button" role="menuitemradio" aria-checked={item.profile === account.profile} className="slate-menu__item" key={item.profile}
            onClick={() => choose(item)}>
            <PersonMark size={32} /><span className="gw-mi-text"><span className="gw-cut">{item.name || item.email}</span><span className="gw-cap gw-cut">{item.email}</span></span>
            <span className="slate-menu__check">{item.profile === account.profile && <Check aria-hidden="true" />}</span>
          </button>)}
          <hr className="slate-menu__line" />
          <a className="slate-menu__item" role="menuitem" href={host.settingsUrl} onClick={() => setMenu(false)}><Settings aria-hidden="true" />Google Workspace settings</a>
        </div>}
      </div>}
      <span className="gw-grow" />
      <RefreshButton className="gw-quiet" aria-label="Refresh" title="Refresh" onRefresh={() => load(true)} />
      <Button size="sm" type="button" onClick={() => compose('new')}><PenLine aria-hidden="true" />Compose</Button>
    </header>

    <div className="gw-toolbar">
      <form className="gw-search" role="search" onSubmit={search}>
        <Search aria-hidden="true" />
        <input aria-label="Search mail" placeholder="Search mail" value={typed} className={query ? 'is-query' : ''} onChange={event => setTyped(event.target.value)} />
        {typed && <button type="button" className="gw-clear" aria-label="Clear search" onClick={clear}><X aria-hidden="true" /></button>}
      </form>
      <div data-tabs="choice" role="group" aria-label="Show">
        {FILTERS.map(item => <button type="button" key={item.label} aria-pressed={filter === item.label} onClick={() => setFilter(item.label)}>{item.label}</button>)}
      </div>
    </div>

    <div className="gw-panes">
      <section className="gw-list" aria-label="Messages" aria-busy={loading !== null}>
        <div className="gw-refused">{notSent}</div>
        {listError && <div className="gw-list-error" role="alert"><span className="gw-wrap">{listError}</span>
          {/ended|Reconnect/.test(listError) ? <a className="gw-link" href={host.settingsUrl}>Settings</a>
            : <button type="button" className="gw-link" onClick={() => { void load(true); }}>Try again</button>}</div>}
        {page === null && !listError && <div aria-hidden="true">
          {[40, 55, 35, 50, 45, 30, 50].map((width, index) => <div className="gw-row gw-row-skel" key={index}>
            <Skeleton className="gw-skel-ph" /><Skeleton style={{ width: `${width}%`, height: 14 }} /><Skeleton style={{ width: `${90 - width / 2}%`, height: 14 }} />
            <Skeleton style={{ width: '90%', height: 12 }} />
          </div>)}
        </div>}
        {page !== null && rows.length === 0 && <div className="gw-empty">
          <span className="gw-tile is-lg">{query ? <Search aria-hidden="true" /> : <Inbox aria-hidden="true" />}</span>
          <p>{query ? 'No mail matches' : `Nothing in ${filter}`}</p>
          {query && <><p className="gw-cap gw-mono gw-wrap">{query}</p><Button variant="outline" size="sm" type="button" onClick={clear}>Clear search</Button></>}
        </div>}
        {rows.length > 0 && <ul className="gw-rows">
          {rows.map(row => <MailRow key={row.id} row={row} on={row.id === selected} left={unsent(row.id)} onOpen={() => pickRow(row)} onStar={() => star(row)} />)}
        </ul>}
        {page?.nextPageToken && <div className="gw-next"><Button variant="outline" size="sm" type="button" pending={loading === 'next'} disabled={loading === 'list'}
          onClick={() => { void load(true, page.nextPageToken ?? ''); }}>Next page</Button></div>}
      </section>

      <section className="gw-reader" aria-label="Message">
        {draft && account && !replying ? <MailComposer key={writing} draft={draft} from={account.email} send={send} onChange={next => change({ draft: next })}
          onReview={() => change({ send: { state: 'review' } })} onEdit={() => change({ send: { state: 'editing' } })} onSend={() => { if (writing !== null) void submit(writing, account.profile); }}
          onBack={() => setWriting(null)} onDiscard={discard} />
          : selected === null ? <div className="gw-empty gw-center gw-muted">
            {lastSent && lastSent.threadId === '' ? <><Check aria-hidden="true" className="gw-good" /><p className="gw-sm">Sent to {lastSent.to}</p></>
              : <><Mail aria-hidden="true" /><p className="gw-sm">No message open</p></>}
          </div>
          : readError ? <div className="gw-empty gw-center"><p className="gw-wrap">{readError}</p>
            <Button variant="outline" size="sm" type="button" onClick={() => { void open(selected); }}>Try again</Button></div>
          : message === null ? <div className="gw-read-skel" aria-busy="true"><Skeleton style={{ width: '60%', height: 24 }} /><Skeleton style={{ width: '40%', height: 16 }} />
            <Skeleton style={{ width: '100%', height: 160 }} /></div>
          : <>
            <div className="gw-actions">
              <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Reply" title="Reply" onClick={() => compose('reply')}><Reply aria-hidden="true" /></Button>
              <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Reply all" title="Reply all" onClick={() => compose('replyAll')}><ReplyAll aria-hidden="true" /></Button>
              <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Forward" title="Forward" onClick={() => compose('forward')}><Forward aria-hidden="true" /></Button>
              <span className="gw-vrule" />
              <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Archive" title="Archive" onClick={() => archive(message.id)}><Archive aria-hidden="true" /></Button>
              <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Mark unread" title="Mark unread" onClick={() => markUnread(message.id)}><MailPlus aria-hidden="true" /></Button>
              <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label={message.starred ? 'Unstar' : 'Star'} title={message.starred ? 'Unstar' : 'Star'}
                aria-pressed={message.starred} onClick={() => { const row = rows.find(item => item.id === message.id); if (row) star(row); else setMessage({ ...message, starred: !message.starred }); }}>
                <Star aria-hidden="true" className={message.starred ? 'is-starred' : ''} /></Button>
              <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Open in Gmail" title="Open in Gmail"
                onClick={() => { if (account) void host.openExternal(gmailLink(account.email, message.threadId || message.id)); }}><SquareArrowOutUpRight aria-hidden="true" /></Button>
              <span className="gw-grow" />
              {host.askAbout && <Button variant="outline" size="sm" type="button" aria-disabled={host.askBlocked !== undefined}
                className={host.askBlocked ? 'gw-blocked' : ''} title={host.askBlocked ?? 'Start a task with your default agent, with Google Workspace picked and this email named'}
                onClick={() => !host.askBlocked && host.askAbout?.({ kind: 'mail', profile: account?.profile ?? '', id: message.id, threadId: message.threadId || message.id,
                  title: message.subject, detail: `from ${display(message.from)}, ${fullTime(message.date)}` })}>
                <Sparkle aria-hidden="true" className="gw-ai" />Ask about this</Button>}
            </div>
            <div className="gw-read">
              <h2 className="gw-subject">{message.subject || '(no subject)'}</h2>
              {thread.length > 0 && <Thread rows={thread} onOpen={pickRow} />}
              <div className="gw-sender">
                <SenderMark email={message.from.email} size={36} />
                <div className="gw-grow gw-min">
                  <div className="gw-line"><span className="gw-cut">{display(message.from)}</span>{message.from.name && <span className="gw-cut gw-muted gw-sm">{message.from.email}</span>}</div>
                  <Recipients message={message} me={account?.email ?? ''} />
                </div>
                <span className="gw-cap" title={fullTime(message.date)}>{listTime(message.date)}</span>
              </div>
              {clean ? <>
                {clean.remoteImages && !images.has(message.id) && <div className="gw-images gw-muted gw-sm"><EyeOff aria-hidden="true" />Images are off for this sender
                  <button type="button" className="gw-link" onClick={() => setImages(value => new Set(value).add(message.id))}>Show images</button></div>}
                <MailHtml body={clean.body} images={images.has(message.id)} quoted={quoted} />
                {clean.quotes && <QuoteToggle open={quoted} onToggle={() => setQuoted(value => !value)} />}
              </> : <>
                <div className="gw-text">{message.text}</div>
                {message.quoted && <QuoteToggle open={quoted} onToggle={() => setQuoted(value => !value)} />}
                {message.quoted && quoted && <div className="gw-quote gw-text">{message.quoted}</div>}
              </>}
              {message.attachments.length > 0 && account && <Attachments files={message.attachments} profile={account.profile} messageId={message.id} />}
              {threadSent.map((item, index) => <div className="gw-thread-row is-sent" key={index}>
                <PersonMark size={24} /><span className="gw-cut">me</span><span className="gw-cut gw-muted">{item.text}</span>
                <span className="gw-cap" title={`Sent to ${item.to}`}><Check aria-hidden="true" className="gw-good" />Just now</span>
              </div>)}
            </div>
            {draft && account && <MailReply key={writing} draft={draft} from={account.email} onChange={next => change({ draft: next })} onReview={() => change({ send: { state: 'review' } })}
              onDiscard={discard} />}
          </>}
      </section>
    </div>
    {gone && <host.Toast key={gone.id} text={`Your ${draftNoun[gone.mail.draft.kind]} was discarded`} onUndo={() => bringBack(gone)} onDismiss={() => setGone(null)} />}
  </main>;
}

/** `left` is what the user wrote about this email and did not send yet. */
function MailRow({ row, on, left, onOpen, onStar }: { row: GoogleMailSummary; on: boolean; left: Writing | null; onOpen: () => void; onStar: () => void }) {
  const failure = left?.send.state === 'failed' ? left.send.reason : undefined;
  const waits = left === null ? null : `Your ${draftNoun[left.draft.kind]} ${failure === undefined ? 'is not sent yet' : `${wasRefused(failure) ? 'was not sent' : 'is still here'}. ${failure}`}`;
  return <li className={`gw-row${on ? ' is-on' : ''}`}>
    <button type="button" className="gw-hit" aria-label={`${display(row.from)}, ${row.subject || '(no subject)'}${row.unread ? ', unread' : ''}${waits === null ? '' : `. ${waits}`}`}
      title={waits ?? undefined} aria-current={on ? 'true' : undefined} onClick={onOpen} />
    <SenderMark email={row.from.email} size={32} />
    <span className="gw-line">{row.unread && <span className="gw-udot" title="Unread" />}
      <span className={`gw-cut gw-grow${row.unread ? ' is-unread' : ''}`}>{display(row.from)}</span>
      <span className="gw-cap" title={fullTime(row.date)}>{listTime(row.date)}</span></span>
    <span className="gw-line"><span className={`gw-cut gw-grow${row.unread ? ' is-unread' : ''}`}>{row.subject || '(no subject)'}</span>
      {left !== null && <PenLine className={`gw-icon-14 ${failure === undefined ? 'gw-muted' : 'gw-bad'}`} aria-hidden="true" />}
      {row.attachments && <Paperclip className="gw-icon-14 gw-muted" role="img" aria-label="Has attachments" />}
      <button type="button" className="gw-star gw-on-top" aria-label={row.starred ? 'Unstar' : 'Star'} aria-pressed={row.starred} onClick={onStar}>
        <Star aria-hidden="true" className={row.starred ? 'is-starred' : ''} />
      </button></span>
    <span className="gw-cut gw-snippet">{row.snippet}</span>
  </li>;
}

function Thread({ rows, onOpen }: { rows: GoogleMailSummary[]; onOpen: (row: GoogleMailSummary) => void }) {
  const [all, setAll] = useState(false);
  const shown = all || rows.length <= 2 ? rows : [rows[0], rows[rows.length - 1]];
  const row = (item: GoogleMailSummary) => <button type="button" className="gw-thread-row" key={item.id} onClick={() => onOpen(item)}>
    <SenderMark email={item.from.email} size={24} /><span className="gw-cut">{display(item.from)}</span><span className="gw-cut gw-muted">{item.snippet}</span>
    <span className="gw-cap">{listTime(item.date)}</span></button>;
  return <div className="gw-thread">
    {row(shown[0])}
    {!all && rows.length > 2 && <button type="button" className="gw-fold gw-thread-fold" aria-expanded={false} onClick={() => setAll(true)}>
      <span className="gw-num">{rows.length - 2}</span><span className="gw-muted">earlier messages</span></button>}
    {shown.slice(1).map(row)}
  </div>;
}

function Recipients({ message, me }: { message: GoogleMessage; me: string }) {
  const [open, setOpen] = useState(false);
  const name = (email: string, label: string) => email.toLowerCase() === me.toLowerCase() ? 'me' : label;
  const short = [...message.to, ...message.cc].map(address => name(address.email, address.email)).join(', ');
  return <>
    <button type="button" className="gw-recipients gw-muted gw-sm" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span className="gw-cut">to {short || 'undisclosed recipients'}</span><ChevronDown aria-hidden="true" />
    </button>
    {open && <dl className="gw-details gw-sm">
      <dt>To</dt><dd>{message.to.map(address => address.name ? `${address.name} <${address.email}>` : address.email).join(', ') || '—'}</dd>
      {message.cc.length > 0 && <><dt>Cc</dt><dd>{message.cc.map(address => address.name ? `${address.name} <${address.email}>` : address.email).join(', ')}</dd></>}
      <dt>Date</dt><dd>{fullTime(message.date)}</dd>
    </dl>}
  </>;
}

function QuoteToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return <button type="button" className="gw-dots" aria-label={open ? 'Hide quoted text' : 'Show quoted text'} title={open ? 'Hide quoted text' : 'Show quoted text'}
    aria-expanded={open} onClick={onToggle}><Ellipsis aria-hidden="true" /></button>;
}

function Attachments({ files, profile, messageId }: { files: GoogleAttachment[]; profile: string; messageId: string }) {
  const { bridge } = useGoogleHost();
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>, otherwise: string) => async () => {
    setError(null);
    try { await action(); } catch (cause) { setError(errorText(cause, otherwise)); }
  };
  return <div className="gw-files">
    <span className="gw-cap">{files.length === 1 ? '1 attachment' : `${files.length} attachments`}</span>
    <div className="gw-file-list">
      {files.map(file => <div className="gw-file" key={file.id}>
        <span className={`gw-tile ${file.type === 'application/pdf' ? 'is-bad' : file.type.startsWith('image/') ? 'is-info' : ''}`}>
          {file.type.startsWith('image/') ? <FileImage aria-hidden="true" /> : <File aria-hidden="true" />}</span>
        <span className="gw-file-text"><span className="gw-cut" title={file.name}>{file.name}</span><span className="gw-cap">{fileSize(file.size)}</span></span>
        {OPENABLE_ATTACHMENT.test(file.name) && <WaitButton variant="ghost" size="icon-sm" className="gw-quiet" aria-label={`Open ${file.name}`} title="Open"
          onClick={run(() => bridge.openGoogleAttachment(profile, messageId, file.id), 'The attachment could not be opened.')}><SquareArrowOutUpRight aria-hidden="true" /></WaitButton>}
        <WaitButton variant="ghost" size="icon-sm" className="gw-quiet" aria-label={`Save ${file.name}`} title="Save"
          onClick={run(() => bridge.saveGoogleAttachment(profile, messageId, file.id), 'The attachment could not be saved.')}><Download aria-hidden="true" /></WaitButton>
      </div>)}
    </div>
    {error && <p className="gw-sm gw-bad" role="alert">{error}</p>}
  </div>;
}
