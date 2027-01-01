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
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ArrowDown, Check, Copy, Download, Ellipsis, Flag, ImagePlus, MessagesSquare, Pencil, Pin, PinOff, Reply, SmilePlus, Trash2, UserMinus, UserPlus, X } from 'lucide-react';
import { CHAT_PAGE, MOST_PINS, MOST_TEXT, NEWEST, type ChatConversation, type ChatFile, type ChatMessage, type ChatOutgoing, type ChatPin, type ChatSharedFile, type RemoteGitHubUser } from '@shifting/remote/contracts';
import { badgeCount, clock, plural, shortClock } from '@shifting/ui/displayText';
import { Button, Loading, Message, MessageAction, MessageActions, MessageDivider, MessageList, Reaction, Reactions, Spinner, SystemMessage, ThreadSummary, useWaiting } from '@shifting/ui/slate';
import { AttachButton } from '../agents/AddWork';
import { comeBack } from '../assistant/model';
import Avatar from '../Avatar';
import Composer from '../Composer';
import { errorMessage } from '../errorMessage';
import { keptMap } from '../home/keptMap';
import { caretAtEnd } from '../home/ReplyBox';
import MarkdownBody, { PeopleInChat } from '../pulls/MarkdownBody';
import { REACTION_CHOICES } from '../pulls/PullReactions';
import UserAvatar from '../UserAvatar';
import { fileSize } from '../WebDownloads';
import { RowMenu, useMenuUnder, type OpenRowMenu, type RowMenuItem } from '../WorkRowMenu';
import { AskedDialog, type Asked } from './AskedDialog';
import { chatSession, useChat, useChatAct } from './chatStore';
import { copyPicture, FileIcon, FileName, MessageFiles, sharedFile, SmallPicture, useCovered } from './Files';
import { GitHubReplyLine, sendWithReview, type Review } from './githubReplies';
import { arrived, jumpToMessage, useJump } from './jump';
import LinkCards from './LinkCards';
import { mentions } from './links';
import { MergeNext } from './MergeNext';
import { canReport, cleaned, eventText, firstLinks, keptFor, keptWords, listTime, logRows, openPins, quoteOf, type LogRow } from './model';
import { LockedNotes, NoteRow, type NoteActs } from './Notes';
import NotSent, { Discarded, useDiscarded } from './NotSent';
import PictureViewer from './PictureViewer';
import { usePreviews, useReadBack, useReads } from './previews';
import { Kept, ReportDialog } from './Report';
import { cardsIn, nextSteps, ReviewRow, reviewLines, saidBy, type ReviewLine } from './reviewLines';
import { markIn } from './search';
import { copied } from '../said';
import SentFiles from './SentFiles';
import type { SharedWork } from './sharedWork';
import { useShares } from './shares';
import { useItemPicker } from './useItemPicker';
import { useNear } from './useNear';
import WorkCard from './WorkCard';
import { readersOf, showsWork, type Readers } from './work';
import { addFiles, addToMemo, leaveOut, pastedFiles, takeFiles, useAdding, useWaitingFiles, type FileTrouble, type WaitingFile } from './waitingFiles';

/** Words not sent yet, by who or what they're for, and those of an edit not saved yet, kept on this Mac. */
const drafts = keptMap('shifting.chat-drafts', 50, (value): value is string => typeof value === 'string');

/** Keep early typing in the box until the account is known. A failed send can restore its draft after the user navigates away. */
function useDraft(key: string | null) {
  const [early, setEarly] = useState('');
  const saved = useSyncExternalStore(drafts.subscribe, () => key === null ? '' : drafts.get(key) ?? '', () => '');
  useLayoutEffect(() => {
    if (key !== null && early !== '') {
      drafts.set(key, comeBack(saved, early));
      setEarly('');
    }
  }, [key, early, saved]);
  const keep = (text: string) => {
    if (key === null) setEarly(text);
    else if (text === '') drafts.delete(key);
    else drafts.set(key, text);
  };
  const restore = (text: string) => {
    if (key === null) setEarly(now => comeBack(text, now));
    else keep(comeBack(text, drafts.get(key) ?? ''));
  };
  return { draft: early || saved, keep, restore };
}

/** This near the newest message counts as reading it. */
const NEAR = 80;
/** What was approved or merged is kept up to date for this many of the pull requests last brought up; their cards on screen see to the others. */
const FOLLOWED = 3;
/** This many messages are drawn at first, and as many more each time: a busy chat holds thousands by the end of a day, and drawing all took a second. */
const DRAWN = 100;
const NO_MESSAGES: ChatMessage[] = [];
/** What the log and the box say, and what they say of a memo, which has nobody to send to. */
const IN_CHAT = { earlier: 'Loading earlier messages…', latest: 'Latest messages', drop: 'Drop to add to your message', goes: 'Goes with your message', send: 'Send', edit: 'Edit message' };
const IN_MEMO: typeof IN_CHAT = { earlier: 'Loading earlier notes…', latest: 'Latest notes', drop: 'Drop to add to your memo', goes: 'Goes with your note', send: 'Add to your memo', edit: 'Edit note' };

/** What people wrote and the box for the next words: in a direct chat, a group's topic, your memo, or, given `under`, the thread of that message. */
export function Talk({ name, conversation, githubID, topicID, early = false, under, empty, instead, people, admin = false, deleting, openThread, onThread, review, end, placeholder = `Message ${name}` }: {
  /** Who or what it's with, as the log and the box say it. */
  name: string;
  conversation: ChatConversation | undefined;
  /** Whom a first message goes to, before there's a conversation. */
  githubID?: number;
  /** The topic it's in, before anything is known of it. */
  topicID?: string;
  /** Nothing is known of it yet, so what's written waits in the box. */
  early?: boolean;
  under?: ChatMessage;
  empty: ReactNode;
  /** Stands in the box's place, saying why there's none. */
  instead?: ReactNode;
  /** Everyone in the group, for `@`. */
  people?: RemoteGitHubUser[];
  /** Whether you may delete what others wrote. */
  admin?: boolean;
  /** What deleting a message does to the others. */
  deleting: string;
  /** The message whose thread is open beside it. */
  openThread?: string;
  onThread?: (message: string) => void;
  /** The review thread explicitly selected for a copy of these words. */
  review?: Review;
  /** Under the box: what else can be done with the words. */
  end?: ReactNode;
  placeholder?: string;
}) {
  const state = useChat(all => all);
  const now = Date.now();
  const own = conversation?.memo === true;
  const say = own ? IN_MEMO : IN_CHAT;
  const kept = under?.id ?? topicID ?? (githubID === undefined ? conversation?.id ?? '' : String(githubID));
  const session = useChat(chatSession);
  const key = state.membership === undefined ? null : `${state.membership} ${kept}`;
  const editKey = (id: string) => `${state.membership} edit ${id}`;
  const { draft, keep, restore } = useDraft(key);
  const [replyTo, setReplyTo] = useState<LogRow['message'] | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  /** The message whose new words are on their way. */
  const [saving, setSaving] = useState<string | null>(null);
  const goes = editing !== null && saving === editing.id;
  const waits = useWaiting(goes);
  const [menu, setMenu] = useState<OpenRowMenu | null>(null);
  const [reacting, setReacting] = useState<{ message: ChatMessage; anchor: HTMLElement } | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [reporting, setReporting] = useState<ChatMessage | null>(null);
  // The threads opened here, and the last message there was as each was: what's up to there isn't new any more.
  const [opened, setOpened] = useState<Record<string, number>>({});
  const { act, error } = useChatAct();
  // Files wait over the words, and go only where they'd arrive: a request holds words alone, and an older server none.
  const arrives = conversation === undefined ? state.people?.friends.some(friend => friend.github.id === githubID) === true : conversation.status === 'open';
  const room = arrives && instead === undefined ? state.people?.room : undefined;
  const waiting = useWaitingFiles(kept);
  const files = room === undefined ? [] : waiting;
  const [troubles, setTroubles] = useState<FileTrouble[]>([]);
  const adding = useAdding();
  const [dropping, setDropping] = useState(false);
  const [viewing, setViewing] = useState<ChatSharedFile | null>(null);
  const [sentOpen, setSentOpen] = useState(false);
  const picks = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // Around a message jumped to that's further back than the newest ones held: those instead, until they meet or you go back down.
  const [back, setBack] = useState(false);
  const [away, setAway] = useState(false);
  const [shown, setShown] = useState<{ id: string; query?: string } | null>(null);
  const jump = useJump();

  const thread = under === undefined ? undefined : conversation?.threads[under.id];
  const past = back && under === undefined ? conversation?.past ?? null : null;
  const held = under === undefined ? past ?? conversation : thread;
  const current = under === undefined ? conversation : thread;
  const loading = current?.loading === true;
  const failedBefore = current?.failedBefore;
  const me = conversation?.members[0];
  const unread = under === undefined ? conversation?.unread ?? 0 : 0;
  // A topic is read to its last message, in a thread or not: the message it's under says when a thread has a new reply.
  const newest = conversation?.topic?.last ?? conversation?.messages.at(-1)?.number;
  const readTo = useNewSince(conversation?.id, me?.read ?? 0, unread, newest);

  // Seen once it's on screen in front of you; a request stays unread, so its sender isn't told until you accept.
  const conversationID = conversation?.status === 'request' ? undefined : conversation?.id;
  const markRead = useCallback(() => {
    if (conversationID === undefined || newest === undefined || unread === 0 || past !== null || !document.hasFocus() || Math.abs(log.current?.scrollTop ?? 0) > NEAR) return;
    void window.bridge.chat({ kind: 'read', conversation: conversationID, number: newest }).catch(() => undefined);
  }, [conversationID, newest, unread, past]);
  useEffect(() => {
    markRead();
    window.addEventListener('focus', markRead);
    return () => window.removeEventListener('focus', markRead);
  }, [markRead]);

  const ready = conversation !== undefined && !state.catching && state.link === 'connected';
  // A thread is asked for as it opens, and again when a long time away left what's held of it behind.
  const missing = ready && under !== undefined && thread === undefined ? { conversation: conversation.id, thread: under.id } : null;
  const missingIn = missing?.conversation;
  const missingID = missing?.thread;
  useEffect(() => {
    if (missingIn !== undefined && missingID !== undefined) void window.bridge.chat({ kind: 'older', conversation: missingIn, thread: missingID, before: NEWEST }).catch(() => undefined);
  }, [missingIn, missingID]);

  // Of the newest messages held, only the last ones are drawn, and more each time their start comes near. Once all are, older ones load
  // then, and the ones after a stretch further back as its end comes near.
  const [drawn, setDrawn] = useState(DRAWN);
  const all = held?.messages ?? NO_MESSAGES;
  const undrawn = past === null ? Math.max(0, all.length - drawn) : 0;
  const start = useRef<HTMLDivElement>(null);
  const finish = useRef<HTMLDivElement>(null);
  const first = held?.messages[0]?.number;
  const older = ready && failedBefore === undefined && held !== undefined && !held.whole && !loading && first !== undefined && first > 1 ? first : null;
  // How long chat is kept is said above the first message there is.
  const days = own || under !== undefined || undrawn > 0 || held?.whole !== true && first !== 1 ? undefined : state.people?.chatDays;
  const newer = ready && failedBefore === undefined && past !== null && !loading ? past.end + CHAT_PAGE : null;
  const underID = under?.id;
  const load = useCallback((before: number) => {
    if (conversationID !== undefined) void window.bridge.chat({ kind: 'older', conversation: conversationID, thread: underID, before }).catch(() => undefined);
  }, [conversationID, underID]);
  useNear(start, log, undrawn > 0 ? `${conversationID} drawn ${drawn}` : older === null ? null : `${conversationID} ${older}`, () => {
    if (undrawn > 0) setDrawn(drawn + DRAWN);
    else if (older !== null) load(older);
  });
  useNear(finish, log, newer === null ? null : `${conversationID} ${newer}`, () => { if (newer !== null) load(newer); });

  // At the very end the browser stays there as newer ones come in under it, which would run through all of them: here the place stays.
  const lowest = useRef<string | undefined>(undefined);
  const bottom = past?.messages.at(-1)?.id;
  useLayoutEffect(() => {
    const before = lowest.current;
    lowest.current = bottom;
    const view = log.current;
    const row = before === undefined || before === bottom ? null : view?.querySelector(`[id="${before}"]`);
    if (view !== null && row != null && Math.abs(view.scrollTop) <= 1) view.scrollTop = row.getBoundingClientRect().bottom - view.getBoundingClientRect().bottom;
  }, [bottom]);

  // A message to go to: here, or in a thread, which opens beside the message it's under. One further back is asked for with those around it.
  const target = jump === null || jump.conversation !== conversation?.id ? null : under !== undefined ? jump.thread?.id === under.id ? jump : null
    : jump.thread === undefined ? jump : jump.thread.id === openThread ? null : jump.thread;
  const targetID = target?.id;
  const has = (messages: ChatMessage[] | undefined) => messages?.some(message => message.id === targetID) === true;
  const place = target === null ? null : under?.id === targetID || has(under === undefined ? conversation?.messages : thread?.messages) ? 'here' : under === undefined && has(conversation?.past?.messages) ? 'back' : null;
  const wanted = !ready || target === null || place !== null ? null : under === undefined ? target.number + CHAT_PAGE / 2 + 1 : older;
  useEffect(() => { if (wanted !== null) load(wanted); }, [jump, wanted, load]);
  const opens = useRef(onThread);
  opens.current = onThread;
  const newestHeld = useRef(NO_MESSAGES);
  newestHeld.current = (under === undefined ? conversation : thread)?.messages ?? NO_MESSAGES;
  useLayoutEffect(() => {
    if (jump === null || targetID === undefined || place === null) return;
    const inThread = underID === undefined && jump.thread !== undefined;
    // From a stretch further back on everything is drawn, so nothing goes from the screen as it meets the newest messages.
    const at = newestHeld.current.findIndex(message => message.id === targetID);
    setDrawn(now => place === 'back' ? Infinity : at < 0 ? now : Math.max(Number.isFinite(now) ? now : DRAWN, newestHeld.current.length - at + DRAWN / 2));
    setBack(place === 'back');
    setShown({ id: targetID, query: inThread ? undefined : jump.query });
    if (inThread) opens.current?.(targetID);
    else arrived(jump);
  }, [jump, targetID, place, underID]);
  useLayoutEffect(() => {
    const row = shown === null ? null : log.current?.querySelector(`[id="${shown.id}"]`);
    if (row == null) return;
    row.scrollIntoView({ block: 'center' });
    row.animate([{ backgroundColor: 'var(--chat-lit)' }, { backgroundColor: 'var(--chat-lit)', offset: 0.8 }, {}], 4000);
    return shown?.query === undefined ? undefined : markIn(row, shown.query);
  }, [shown]);

  const toLatest = () => {
    log.current?.scrollTo({ top: 0, behavior: past === null && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
    if (past !== null) setDrawn(DRAWN);
    setBack(false);
    setShown(null);
  };

  useEffect(() => caretAtEnd(input), []);

  const typed = editing?.text ?? draft;
  const type = (text: string) => {
    if (editing === null) { keep(text); return; }
    setEditing({ ...editing, text });
    if (state.membership !== undefined) drafts.set(editKey(editing.id), text);
  };
  const leaveEdit = () => {
    // Words on their way stay kept until they're saved.
    if (editing !== null && !goes) drafts.delete(editKey(editing.id));
    setEditing(null);
  };
  // Your first message ever has no conversation yet to say who you are.
  const you: RemoteGitHubUser = (me ?? Object.values(state.conversations)[0]?.members[0])?.github ?? { id: 0, login: 'You' };
  const picker = useItemPicker(typed, type, input, people?.filter(each => each.id !== you.id));
  const named = useMemo(() => people === undefined ? null : { names: new Set(people.map(each => each.login.toLowerCase())), you: you.login.toLowerCase() }, [people, you.login]);
  const outbox = useMemo(() => state.outbox.filter(waiting => (waiting.githubID !== undefined && waiting.githubID === githubID || waiting.conversation === conversation?.id && waiting.conversation !== undefined)
    && waiting.thread === underID), [state.outbox, githubID, conversation?.id, underID]);
  const messages = useMemo(() => undrawn > 0 ? all.slice(undrawn) : all, [all, undrawn]);
  const topic = conversation?.topic?.name;
  const whyKept = useCallback((message: LogRow['message'] | undefined) => conversation === undefined || message === undefined ? null : keptWords(state.people, conversation, message), [conversation, state.people]);
  const mentioned = useMemo(() => mentions(underID === undefined && !own ? all.filter(message => whyKept(message) === null) : NO_MESSAGES, topic), [all, topic, underID, own, whyKept]);
  useReads([...mentioned.values()].slice(-FOLLOWED).map(each => each.reference), log);
  useReadBack();
  const previewOf = usePreviews();
  const happened = reviewLines(mentioned, previewOf, past?.messages.at(-1)?.sentAt).filter(line => undrawn === 0 || line.at >= messages[0].sentAt);
  const nexts = nextSteps(happened);
  const next = (line: ReviewLine) => {
    const preview = nexts.has(line.id) ? previewOf(line.reference) : null;
    return preview?.kind === 'pull' && <MergeNext approval={line} detail={preview.detail} />;
  };
  // What a card says of someone's work isn't said again; what comes after it stands under the card then.
  const works = useMemo(() => cardsIn(messages).filter(message => whyKept(message) === null), [messages, whyKept]);
  const approvals = new Map<string, ReviewLine>();
  const lines = happened.filter(line => {
    const card = saidBy(line, works);
    if (card !== undefined && nexts.has(line.id)) approvals.set(card.id, line);
    return card === undefined;
  });
  const group = state.groups[conversation?.topic?.group ?? ''];
  const members = conversation?.members;
  const readers = useMemo(() => readersOf({ members: members ?? [] }, group), [members, group]);
  const shares = useShares();
  const locked = own ? all.filter(note => note.sealed !== undefined).length : 0;
  const pins = conversation === undefined ? [] : openPins(conversation);
  // What was deleted leaves nothing behind where nobody else was told of it.
  const told = own ? messages.filter(note => !note.deleted && note.sealed === undefined) : messages;
  const rows = logRows(under === undefined ? told : [under, ...told], past === null ? outbox : [], you, readTo, now, lines);
  const byID = useMemo(() => {
    const held = new Map<string, LogRow['message']>();
    for (const pin of conversation?.pins ?? []) held.set(pin.message.id, pin.message);
    for (const message of all) held.set(message.id, message);
    if (under !== undefined) held.set(under.id, under);
    return held;
  }, [conversation?.pins, all, under]);
  const direct = conversation?.topic === undefined ? conversation : undefined;
  const theirRead = direct?.members[1]?.read ?? 0;
  const lastMine = direct?.messages.findLast(message => message.from.id === you.id && message.event === undefined && message.work === undefined);

  const failed = (failure: unknown) => setTroubles([{ words: errorMessage(failure) }]);
  const text = cleaned(typed);
  const over = text.length - MOST_TEXT;
  const submit = () => {
    if (editing !== null) {
      const { id } = editing;
      if (text === byID.get(id)?.text) { leaveEdit(); return; }
      setSaving(id);
      void act({ kind: 'edit', id, text }).then(saved => {
        setSaving(now => now === id ? null : now);
        if (!saved) return;
        drafts.delete(editKey(id));
        setEditing(now => now?.id === id ? null : now);
      });
      return;
    }
    const id = crypto.randomUUID();
    const taken = room === undefined ? null : takeFiles(kept);
    const send = async () => {
      if (session !== chatSession()) return false;
      const action = { kind: 'send' as const, id, ...(conversation === undefined ? { githubID } : { conversation: conversation.id }), text,
        ...(taken === null || taken.files.length === 0 ? {} : { files: taken.files }), ...(replyTo === null ? {} : { replyTo: replyTo.id }), ...(under === undefined ? {} : { thread: under.id }) };
      return review !== undefined && text !== '' ? sendWithReview(action, review, act) : act(action);
    };
    // What didn't leave comes back, above what you wrote meanwhile. At once: a letter typed before it is drawn would take its place.
    const back = () => {
      if (session !== chatSession()) return;
      flushSync(() => restore(text));
      taken?.back();
    };
    void (taken === null || taken.files.length === 0 ? send() : taken.given().then(send)).then(went => { if (!went) back(); }, (failure: unknown) => { failed(failure); back(); });
    keep('');
    setReplyTo(null);
    setTroubles([]);
    // Your own words are where you look next.
    toLatest();
  };

  const add = (given: File[]) => {
    if (room === undefined || given.length === 0) return;
    setTroubles([]);
    void addFiles(kept, given, room, own).then(setTroubles);
    input.current?.focus();
  };
  // Nobody else is there to see it too early, so what's dropped on the memo is in it at once.
  const drop = (given: File[]) => {
    if (!own || room === undefined || given.length === 0) { add(given); return; }
    setTroubles([]);
    void addToMemo(kept, given, room).then(setTroubles, failed);
    toLatest();
  };
  const edit = (message: ChatMessage) => { setReplyTo(null); setEditing({ id: message.id, text: drafts.get(editKey(message.id)) ?? message.text }); input.current?.focus(); };
  const remove = (message: ChatMessage) => setAsked({ title: own ? 'Delete this note?' : message.from.id === you.id ? 'Delete this message?' : `Delete this message from ${message.from.login}?`,
    body: deleting, confirm: 'Delete', action: { kind: 'delete', id: message.id } });
  const fileItems = (carried: ChatFile[]): RowMenuItem[] => [
    ...(carried.length === 1 && carried[0].picture !== undefined ? [{ label: 'Copy picture', icon: <Copy aria-hidden="true" />, run: () => void copyPicture(carried[0]).catch(failed) }] : []),
    ...(carried.length === 0 ? [] : [{ label: carried.length === 1 ? 'Save to Downloads' : 'Save all to Downloads', icon: <Download aria-hidden="true" />, run: () => { for (const file of carried) void window.bridge.saveChatFile(file).catch(failed); } }, 'separator'] satisfies RowMenuItem[]),
  ];
  const messageMenu = (message: ChatMessage, anchor: HTMLElement) => setMenu({ label: message.work === undefined ? 'Message' : 'Progress', anchor, items: [
    ...(message.text === '' ? [] : [{ label: 'Copy text', icon: <Copy aria-hidden="true" />, run: () => void copied(message.text, 'Text copied') }]),
    ...fileItems(message.files ?? []),
    ...(conversation?.status !== 'open' || instead !== undefined || message.thread !== undefined ? [] : [conversation.pins.some(pin => pin.message.id === message.id)
      ? { label: 'Unpin message', icon: <PinOff aria-hidden="true" />, run: () => void act({ kind: 'pin', id: message.id, pinned: false }) }
      : { label: 'Pin message', icon: <Pin aria-hidden="true" />, run: () => void act({ kind: 'pin', id: message.id, pinned: true }),
        disabled: conversation.pins.length < MOST_PINS ? undefined : `${MOST_PINS} messages are pinned here already. Unpin one first.` }] satisfies RowMenuItem[]),
    ...(message.from.id !== you.id && message.work === undefined && canReport(state.people, message.from, message.id) ? [{ label: 'Report message', icon: <Flag aria-hidden="true" />, run: () => setReporting(message) }] : []),
    // What a request asks with stays as it was sent.
    ...(message.from.id === you.id && message.work === undefined && conversation?.status !== 'waiting' ? [
      { label: 'Edit', icon: <Pencil aria-hidden="true" />, run: () => edit(message) },
    ] satisfies RowMenuItem[] : []),
    ...(message.from.id === you.id || admin ? [
      { label: 'Delete', icon: <Trash2 aria-hidden="true" />, destructive: true, run: () => remove(message) },
    ] satisfies RowMenuItem[] : []),
  ] });
  const open = onThread && ((message: string) => { setOpened(before => ({ ...before, [message]: newest ?? 0 })); onThread(message); });
  const keepAtTop = (note: ChatMessage, on: boolean) => {
    if (on && (conversation?.pins.length ?? 0) >= MOST_PINS) failed(new Error(`${MOST_PINS} notes are kept at the top already. Take one off first.`));
    else void act({ kind: 'pin', id: note.id, pinned: on });
  };
  const actions: RowActs = { act, edit, remove, keepAtTop, failed, reply: message => { leaveEdit(); setReplyTo(message); input.current?.focus(); }, open,
    jump: (id, number) => { if (conversation !== undefined) jumpToMessage(conversation.id, { id, number }, under); },
    look: (message, file) => { if (conversation !== undefined) setViewing(sharedFile(conversation, message, file, under?.number)); },
    react: (message, anchor) => setReacting(reacting === null ? { message, anchor } : null), menu: (message, anchor) => menu === null ? messageMenu(message, anchor) : setMenu(null) };
  const acts = useRef(actions);
  acts.current = actions;
  // By all that's held, so a card stays where it is as more of it is drawn.
  const cards = useMemo(() => firstLinks<ChatMessage | ChatOutgoing>([...under === undefined ? [] : [under], ...all, ...outbox], topic, message => 'from' in message && whyKept(message) !== null),
    [under, all, outbox, topic, whyKept]);
  const row = (each: LogRow) => own ? <NoteRow key={each.message.id} row={each} atTop={conversation.pins.some(pin => pin.message.id === each.message.id)} acts={acts} /> : each.line !== undefined ? <Fragment key={each.message.id}><Dividers row={each} /><ReviewRow line={each.line} you={you.login} />{next(each.line)}</Fragment> : <Fragment key={each.message.id}><MessageRow row={each} you={you} readers={readers} share={shares.find(({ id }) => id === each.message.id)} conversation={conversation?.id ?? ''} between={conversation?.topic === undefined} now={now}
    quoted={each.message.replyTo === undefined ? undefined : byID.get(each.message.replyTo) ?? null}
    kept={whyKept(each.message)} quotedKept={whyKept(byID.get(each.message.replyTo ?? ''))}
    read={each.message.id === lastMine?.id && theirRead >= lastMine.number}
    open={menu !== null && menu.anchor.closest(`[id="${each.message.id}"]`) !== null || reacting?.message.id === each.message.id}
    picked={openThread === each.message.id} newReply={each.message.replies !== undefined && openThread !== each.message.id
      && each.message.replies.lastNumber > Math.max(readTo, opened[each.message.id] ?? 0) && each.message.replies.people[0]?.id !== you.id}
    canAct={conversation?.status === 'open'} cards={cards.get(each.message.id)} acts={acts} />{approvals.has(each.message.id) && next(approvals.get(each.message.id) as ReviewLine)}</Fragment>;
  const [root, ...replies] = rows;

  return <PeopleInChat.Provider value={named}><div className={`chat-talk${own ? ' chat-memo' : ''}`} onDragEnter={event => { if (room !== undefined && event.dataTransfer.types.includes('Files')) setDropping(true); }}
    onDragOver={event => { if (dropping) event.preventDefault(); }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }}
    onDrop={event => { if (!dropping) return; event.preventDefault(); setDropping(false); drop([...event.dataTransfer.files]); }}>
    {under === undefined && conversation !== undefined && pins.length > 0 && <PinBar key={pins[0].message.id} pins={pins} own={own} readers={readers} whyKept={whyKept} onOpen={message => jumpToMessage(conversation.id, message)} />}
    <div className="chat-log" ref={log} onScroll={event => { markRead(); setAway(Math.abs(event.currentTarget.scrollTop) > event.currentTarget.clientHeight); }}>
      <MessageList aria-label={under === undefined ? own ? 'Your notes' : `Messages ${conversation?.topic === undefined ? 'with' : 'in'} ${name}` : 'Replies in the thread'}>
        {under !== undefined && <>{row(root)}{under.replies !== undefined && <MessageDivider>{plural(under.replies.count, 'reply', 'replies')}</MessageDivider>}</>}
        <div ref={start} className="chat-log__start" role={loading ? 'status' : undefined}>
          {failedBefore !== undefined ? <Button type="button" variant="ghost" size="sm" disabled={!ready} onClick={() => load(failedBefore)}>Couldn’t load {under ? 'replies' : 'messages'}. Try again</Button>
            : loading ? under === undefined ? say.earlier : <Loading className="p-0">Loading replies…</Loading> : rows.length === (under === undefined ? 0 : 1) && (under === undefined || thread !== undefined) && locked === 0 ? empty
            : days !== undefined ? `Messages are deleted after ${keptFor(days)}, unless they’re pinned.` : null}</div>
        {locked > 0 && <LockedNotes count={locked} />}
        {under === undefined ? rows.map(row) : replies.map((each, index) => row(index === 0 ? { ...each, continued: false } : each))}
        {past !== null && <div ref={finish} />}
      </MessageList>
    </div>
    {under === undefined && (past !== null || away) && <div className="chat-latest"><Button type="button" variant="outline" size="sm" className="dark:bg-popover" onClick={toLatest}>
      <ArrowDown size={16} aria-hidden="true" />{say.latest}{unread > 0 && <span className="slate-convo-unread" aria-label={`${unread} unread`}>{badgeCount(unread)}</span>}</Button></div>}
    <div className="chat-foot" data-main-composer="">
      {error !== null && <p className="chat-error" role="alert">{error}</p>}
      {troubles.map(({ words, room: full }) => <p key={words} className="chat-error" role="alert">{words}{full === true && <> <button type="button" className="slate-msg-link" onClick={() => setSentOpen(true)}>See what you sent</button></>}</p>)}
      {own && adding > 0 && <p className="chat-muted chat-small" role="status">Getting {plural(adding, 'file')} ready…</p>}
      {instead ?? <Composer variant="thin" toPeople inputRef={input} aria-label={placeholder}
        placeholder={under !== undefined || early ? placeholder : `${placeholder} · ${people === undefined ? '' : '@ for people, '}# for pull requests`}
        value={typed} readOnly={goes} onChange={event => { type(event.target.value); picker.follow(event.target); }} onBlur={picker.close} {...picker.inputProps}
        notice={<>{picker.list}{over > 0 ? <span className="chat-foot__end chat-error chat-small" role="status">Too long by {plural(over, 'character')}</span> : end !== undefined && <div className="chat-foot__end">{end}</div>}</>}
        onKeyDown={event => { if (!picker.keyDown(event) && event.key === 'Escape' && (editing !== null || replyTo !== null)) { event.preventDefault(); leaveEdit(); setReplyTo(null); } }}
        onPaste={event => { const pasted = room === undefined ? [] : pastedFiles(event.clipboardData); if (pasted.length > 0) { event.preventDefault(); add(pasted); } }}
        add={(early || room !== undefined) && editing === null && <AttachButton title="Add pictures or files (⌘U)" enabled={!early} onAttach={() => picks.current?.click()} />}
        onSubmit={submit} submitEnabled={!early && !goes && over <= 0 && (editing !== null ? text !== '' : (text !== '' || files.length > 0) && files.every(file => file.ready !== null))} submitLabel={editing === null ? say.send : 'Save'} submitTitle={`${editing === null ? say.send : 'Save'} (Enter)`}
        header={<>{(editing !== null || replyTo !== null) && <div className="chat-quote chat-quote--composer">
          <span className="chat-two"><span>{editing === null ? `Reply to ${replyTo?.from.id === you.id ? 'yourself' : replyTo?.from.login}` : waits ? 'Saving…' : say.edit}</span>
            <span className="chat-cut">{whyKept(replyTo ?? undefined) ?? quoteOf(replyTo ?? byID.get(editing?.id ?? '') ?? { text: '' }, readers)}</span></span>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel" title="Cancel (Esc)" onClick={() => { leaveEdit(); setReplyTo(null); }}><X size={16} aria-hidden="true" /></Button>
        </div>}{editing === null && files.length > 0 && <Waiting files={files} label={say.goes} onLeaveOut={id => { leaveOut(kept, id); setTroubles([]); input.current?.focus(); }} />}</>} />}
      <input ref={picks} type="file" multiple hidden aria-label="Pictures and files" onChange={event => { add([...event.target.files ?? []]); event.target.value = ''; }} />
    </div>
    {dropping && <div className="chat-drop"><ImagePlus size={20} aria-hidden="true" /><b>{say.drop}</b><span className="chat-muted">Pictures and files, up to 20 MB each</span></div>}
    </div>
    <RowMenu menu={menu} onClose={() => setMenu(null)} />
    {reacting !== null && <ReactionMenu anchor={reacting.anchor} mine={reacting.message.reactions.find(each => each.people.some(someone => someone.id === you.id))?.emoji}
      onPick={(emoji, on) => void act({ kind: 'react', id: reacting.message.id, emoji, on })} onClose={() => setReacting(null)} />}
    <AskedDialog asked={asked} onClose={() => setAsked(null)} />
    {viewing !== null && <PictureViewer start={viewing} onClose={() => setViewing(null)} />}
    {sentOpen && <SentFiles onClose={() => { setSentOpen(false); setTroubles([]); }} />}
    {reporting !== null && <ReportDialog reported={{ person: reporting.from, message: reporting }} onClose={() => setReporting(null)} />}
  </PeopleInChat.Provider>;
}

/** What goes with the next words: a picture as it is, and a file by its name. */
function Waiting({ files, label, onLeaveOut }: { files: readonly WaitingFile[]; label: string; onLeaveOut: (id: string) => void }) {
  return <div className="agt-drafts" aria-label={label}>
    {files.map(({ id, name, size, ready, url }) => <span key={id} className={`agt-draft${url === undefined ? ' chat-waiting' : ''}`} title={name}>
      {url !== undefined ? <img src={url} alt={name} /> : <><span className="chat-file__icon">{ready === null ? <Spinner size={16} label="Getting it ready" /> : <FileIcon name={name} />}</span>
        <span className="chat-two"><FileName name={name} /><span className="chat-muted chat-small">{fileSize(size)}</span></span></>}
      <button type="button" className="agt-draft__remove" aria-label={`Leave out ${name}`} title="Leave it out" onClick={() => onLeaveOut(id)}><X aria-hidden="true" /></button>
    </span>)}
  </div>;
}

/** What's pinned here, one at a time: a click goes to it and shows the one pinned before it. */
function PinBar({ pins, own, readers, whyKept, onOpen }: { pins: ChatPin[]; own: boolean; readers: Readers; whyKept: (message: ChatMessage) => string | null; onOpen: (message: ChatMessage) => void }) {
  const [next, setNext] = useState(0);
  const at = next % pins.length;
  const { message } = pins[at];
  return <button type="button" className="chat-pin" title={own ? 'Go to this note' : 'Go to this message'} onClick={() => { onOpen(message); setNext(at + 1); }}>
    <Pin size={14} aria-hidden="true" />{!own && <span className="chat-muted">Pinned</span>}<span className="chat-cut">{whyKept(message) ?? quoteOf(message, readers)}</span>
    {pins.length > 1 && <span className="chat-pin__at chat-muted chat-small">{at + 1} of {pins.length}</span>}
  </button>;
}

/** Where the New line goes: over what you hadn't read as you opened the chat, or what came while another app was in front. */
function useNewSince(conversation: string | undefined, read: number, unread: number, newest: number | undefined): number {
  const [since, setSince] = useState<{ conversation: string; number: number } | null>(null);
  if (conversation !== undefined && since?.conversation !== conversation) setSince({ conversation, number: unread > 0 ? read : Infinity });
  const last = useRef(newest);
  useLayoutEffect(() => { last.current = newest; }, [newest]);
  useEffect(() => {
    const away = () => setSince(now => now === null ? null : { ...now, number: last.current ?? 0 });
    // Nothing came meanwhile, so what comes now is read as it comes.
    const back = () => setSince(now => now === null || (last.current ?? 0) > now.number ? now : { ...now, number: Infinity });
    window.addEventListener('blur', away);
    window.addEventListener('focus', back);
    return () => {
      window.removeEventListener('blur', away);
      window.removeEventListener('focus', back);
    };
  }, []);
  return since?.number ?? Infinity;
}

const EVENT_ICONS = { joined: <UserPlus />, added: <UserPlus />, left: <UserMinus />, removed: <UserMinus />, renamed: <Pencil />, pinned: <Pin /> };

type RowProps = {
  row: LogRow;
  you: RemoteGitHubUser;
  readers: Readers;
  /** Where the work it shows runs, on this Mac. */
  share: SharedWork | undefined;
  conversation: string;
  /** In a chat of two, not a group's. */
  between: boolean;
  now: number;
  /** What it answers; null when that isn't held here. */
  quoted: LogRow['message'] | null | undefined;
  /** Why it's kept from you, and why what it answers is. */
  kept: string | null;
  quotedKept: string | null;
  read: boolean;
  open: boolean;
  /** Its thread is open beside it. */
  picked: boolean;
  /** Its thread has replies you haven't seen. */
  newReply: boolean;
  canAct: boolean;
  /** What of its links gets a card, a key a line; undefined where nothing does. */
  cards: string | undefined;
  acts: RefObject<RowActs>;
};

/** What a row can do, looked up at the click: a row that isn't drawn again would go by how things stood when it was. */
type RowActs = NoteActs & {
  reply: (message: LogRow['message']) => void;
  /** Opens its thread; left out where there are none. */
  open: ((message: string) => void) | undefined;
  /** Goes to a message it answers or pinned. */
  jump: (id: string, number: number) => void;
  react: (message: ChatMessage, anchor: HTMLElement) => void;
  menu: (message: ChatMessage, anchor: HTMLElement) => void;
};

const Dividers = ({ row }: { row: LogRow }) => <>
  {row.day !== undefined && <MessageDivider>{row.day}</MessageDivider>}
  {row.isNew && <MessageDivider tone="new">New</MessageDivider>}
</>;

function MessageRowView({ row, you, readers, share, conversation, between, now, quoted, kept, quotedKept, read, open, picked, newReply, canAct, cards, acts }: RowProps) {
  // What it was shown in spite of: once it's kept for another reason, such as a report, it's hidden again.
  const [shown, setShown] = useState<string | null>(null);
  const discarded = useDiscarded(row.message.id);
  const why = kept === shown ? null : kept;
  const { message, outgoing } = row;
  const sent = outgoing === undefined ? message as ChatMessage : null;
  const mine = message.from.id === you.id;
  const names = (people: RemoteGitHubUser[]) => people.map(each => each.id === you.id ? 'you' : each.login).join(', ');
  // One on its way has no number to go to yet.
  const goTo = quoted?.number === undefined ? undefined : () => acts.current.jump(quoted.id, quoted.number ?? 0);
  if (sent?.event !== undefined) return <><Dividers row={row} /><SystemMessage icon={EVENT_ICONS[sent.event]} time={clock(sent.sentAt)} dateTime={new Date(sent.sentAt).toISOString()}>
    {goTo === undefined ? eventText(sent, you, between) : <button type="button" className="chat-event" title="Go to this message" onClick={goTo}>{eventText(sent, you, between)}</button>}</SystemMessage></>;
  return <>
    <Dividers row={row} />
    <Message id={message.id} className={mine ? 'is-mine' : undefined} avatar={mine ? undefined : <UserAvatar login={message.from.login} size={32} />} author={mine ? <span className="sr-only">You</span> : message.from.login} time={row.continued ? shortClock(message.sentAt) : clock(message.sentAt)} dateTime={new Date(message.sentAt).toISOString()}
      continued={row.continued} highlighted={picked} edited={message.editedAt !== undefined && message.deleted !== true && message.work === undefined} status={outgoing === undefined || discarded ? undefined : outgoing.unsent ? 'failed' : 'sending'}
      failure={outgoing !== undefined && <NotSent outgoing={outgoing} act={acts.current.act} />}
      actionsOpen={open} actions={sent === null || sent.deleted || why !== null ? undefined : <MessageActions>
        {canAct && <><MessageAction icon={<SmilePlus aria-hidden="true" />} label="Add reaction" aria-haspopup="menu" onClick={event => acts.current.react(sent, event.currentTarget)} />
          <MessageAction icon={<Reply aria-hidden="true" />} label="Reply" onClick={() => acts.current.reply(message)} />
          {acts.current.open !== undefined && <MessageAction icon={<MessagesSquare aria-hidden="true" />} label="Reply in thread" onClick={() => acts.current.open?.(message.id)} />}</>}
        <MessageAction icon={<Ellipsis aria-hidden="true" />} label="More" aria-haspopup="menu" onClick={event => acts.current.menu(sent, event.currentTarget)} />
      </MessageActions>}
      reactions={sent === null || sent.reactions.length === 0 ? undefined : <Reactions>{sent.reactions.map(({ emoji, people }) => {
        const active = people.some(each => each.id === you.id);
        return <Reaction key={emoji} emoji={emoji} count={people.length} active={active} label={names(people)} disabled={!canAct}
          onClick={() => void acts.current.act({ kind: 'react', id: message.id, emoji, on: !active })} />;
      })}</Reactions>}
      thread={sent?.replies === undefined || acts.current.open === undefined ? undefined : <ThreadSummary count={sent.replies.count} lastReply={listTime(sent.replies.lastAt, now)} isNew={newReply}
        avatars={sent.replies.people.map(each => <Avatar key={each.id} login={each.login} size={20} />)} onClick={() => acts.current.open?.(message.id)} />}>
      {message.deleted === true ? <div className="chat-bubble is-gone">Message deleted</div> : why !== null ? <Kept why={why} className="chat-bubble is-gone" onShow={() => setShown(why)} /> : showsWork(message) ? <WorkCard message={message} readers={readers} share={share} conversation={conversation} /> : <>{(message.text !== '' || quoted !== undefined) && <div className="chat-bubble">
        {quoted !== undefined && <button type="button" className="chat-quote" disabled={goTo === undefined} title={goTo && 'Go to this message'} onClick={goTo}>
          {quoted !== null && quotedKept === null && <QuotedPicture message={quoted} />}<span>{quoted === null ? 'An earlier message' : quoted.from.login}</span>
          {quoted !== null && <span className="chat-cut">{quotedKept ?? quoteOf(quoted, readers)}</span>}</button>}
        {message.text !== '' && <MarkdownBody typed body={message.text} />}</div>}
        {message.files !== undefined && <MessageFiles files={message.files} from={message.from} onOpen={sent === null ? undefined : file => acts.current.look(sent, file)}
          going={outgoing === undefined || outgoing.unsent ? undefined : { there: outgoing.there ?? {}, stop: file => void window.bridge.leaveOutChatFile(outgoing.id, file.id) }} />}
        <LinkCards text={message.text} keys={cards ?? ''} conversation={conversation} /></>}
      {read && <span className="chat-read"><Check size={12} aria-hidden="true" />Read</span>}
      {outgoing !== undefined && discarded && <Discarded id={message.id} />}
    </Message>
    {why === null && (message.thread !== undefined || outgoing?.thread !== undefined || message.posted !== undefined) && <GitHubReplyLine message={message} you={you.id} />}
  </>;
}

/** The first picture of a message that's answered. */
function QuotedPicture({ message: { files, from } }: { message: LogRow['message'] }) {
  const picture = files?.find(file => file.picture !== undefined);
  const covered = useCovered(from);
  return picture !== undefined && !covered && <SmallPicture file={picture} />;
}

/** A long chat draws again on every keystroke; a row whose message, neighbors and state are the same doesn't. ponytail: a thread's "Last reply" day turns with its next change. */
const MessageRow = memo(MessageRowView, (one, next) => one.row.message === next.row.message && one.row.day === next.row.day && one.row.isNew === next.row.isNew
  && one.row.continued === next.row.continued && one.row.outgoing === next.row.outgoing && one.quoted === next.quoted && one.kept === next.kept && one.quotedKept === next.quotedKept && one.read === next.read && one.open === next.open
  && one.picked === next.picked && one.newReply === next.newReply && one.canAct === next.canAct && one.cards === next.cards && one.you.id === next.you.id && one.readers === next.readers && one.share === next.share);

/** GitHub's reactions in a row over the page; the one you chose takes it back. */
function ReactionMenu({ anchor, mine, onPick, onClose }: { anchor: HTMLElement; mine: string | undefined; onPick: (emoji: string, on: boolean) => void; onClose: () => void }) {
  return <div ref={useMenuUnder(anchor, onClose)} className="work-menu chat-reactions slate-menu" data-soft="menu" role="menu" aria-orientation="horizontal" aria-label="Choose a reaction" popover="manual">
    {REACTION_CHOICES.map(([content, emoji, label]) => <button key={content} type="button" role="menuitemcheckbox" className="slate-menu__item" aria-checked={emoji === mine} aria-label={label} title={label}
      onClick={() => { onClose(); onPick(emoji, emoji !== mine); }}>{emoji}</button>)}
  </div>;
}
