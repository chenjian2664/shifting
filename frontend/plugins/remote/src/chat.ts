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
import type { RemoteGitHubUser } from './contracts';

// Chat as the Remote server speaks it (remote/protocol's ChatFrame), and what an app keeps of it. Main and the window each keep
// a ChatState and apply the same events to it, so both see the same conversations.

export type ChatWho = 'friends' | 'shared' | 'anyone';
/**
 * Who may message a person, who may ask to be their friend, whether a search finds them, whether others see what they've read, and whether
 * offensive messages from people who aren't their friends are covered, which they are unless this says no.
 */
export type ChatPrivacy = { messages: ChatWho; requests: Exclude<ChatWho, 'friends'>; findable: boolean; receipts: boolean; cover?: boolean };
/** Direct messages; what reaches you in a group by naming or answering you, or in a thread you're in; every other message of groups you didn't mute. */
export type ChatNotifications = { direct: boolean; mentions: boolean; groups: boolean; showText: boolean };
/** Someone here, and how many repositories you share. */
export type ChatPerson = { github: RemoteGitHubUser; shared: number };
export type ChatRequest = { id: string; person: ChatPerson; note?: string; askedAt: number; offensive?: boolean };
export type ChatReason = 'spam' | 'insult' | 'sexual' | 'other';
/** A message you reported that's still there: an admin hasn't looked yet, left it, or suspended who wrote it. */
export type ChatReported = { message: string; standing: 'waiting' | 'left' | 'suspended' };
/**
 * What people reported, as the server's admins read it: a message, `deleted` since or not, someone's friend request, or just the person. `said`
 * is what it's about, last, after what came before it. `where` is for a message in a group.
 */
export type ChatReport = {
  id: string;
  about: RemoteGitHubUser;
  joinedAt: number;
  groups: number;
  suspended: boolean;
  subject: 'message' | 'deleted' | 'request' | 'person';
  where?: { group: string; topic: string };
  said: { from: RemoteGitHubUser; text: string; files?: ChatFile[]; sentAt: number }[];
  by: { github: RemoteGitHubUser; reason: ChatReason; note?: string; at: number }[];
};
export type ChatVerdict = 'delete' | 'suspend' | 'dismiss';
export type ChatJudged = { id: string; about: RemoteGitHubUser; verdict: ChatVerdict; by: RemoteGitHubUser; at: number; suspended: boolean };
export type ChatMatch = ChatPerson & { askable: boolean };
export type ChatPeople = {
  privacy: ChatPrivacy;
  notifications: ChatNotifications;
  friends: ChatPerson[];
  incoming: ChatRequest[];
  outgoing: ChatRequest[];
  blocked: ChatPerson[];
  /** The GitHub user IDs of the server's admins, who judge what's reported. */
  admins?: number[];
  /** Where to email them. */
  contact?: string;
  reported?: ChatReported[];
  /** For an admin alone, the newest first. */
  reports?: { waiting: ChatReport[]; done: ChatJudged[]; remaining?: number };
  /** The bytes your files take on the server, and the most they may. A server without it takes no files. */
  room?: { used: number; most: number };
  /** The conversation you're alone in, for what you keep for yourself. Your devices seal what's in it, so the server can't read it. */
  memo?: { conversation: string; github: RemoteGitHubUser };
  /** After how many days what's said here is deleted, but for what's pinned and your memo. A server without it keeps chat for good. */
  chatDays?: number;
  /** The server takes how far work is. */
  work?: boolean;
};
/**
 * A device of yours, and whether it's known to have all the keys that open your memo. One without `hasKeys` this Mac doesn't talk to, as a
 * phone that's paired with another Mac: it gets them from another of your devices, and this Mac never hears that it did.
 */
export type ChatMemoDevice = { name: string; kind: 'mac' | 'client' | 'phone'; thisDevice: boolean; hasKeys?: boolean };
/**
 * A file in a message. One that's a picture has a small one beside it on the server for the chat to show, and one that's words, such as a
 * log, has the first of them here, and how many lines it has.
 */
export type ChatFile = { id: string; name: string; size: number; picture?: { width: number; height: number }; words?: { start: string; lines: number } };
/** What was done, or is: it started, read files, changed some, ran the tests or something else, waited for its person, checked what it found, left the rest to its person, pushed, or posted a review. */
export type ChatWorkWhat = 'start' | 'read' | 'change' | 'test' | 'run' | 'wait' | 'check' | 'person' | 'push' | 'post';
/** All that was done of one kind, since when: how many files, runs, waits, commits or comments, the lines added and removed, how long it waited in milliseconds, whether the last tests passed, the last commit, or what the review said. */
export type ChatWorkStep = { what: ChatWorkWhat; at: number; count?: number; added?: number; removed?: number; took?: number; passed?: boolean; commit?: string; verdict?: 'approved' | 'changes' | 'commented' };
/**
 * One piece of work on a pull request and how far it is, as its person shows it: the review comments it answers and `whom` it's for, by their IDs on
 * GitHub; whether an agent does it, and for a review whether it's only of what changed since the last one. Then its steps, each kind once, and what
 * goes on `now` or how it ended; the server adds since when the computer it runs on is away. There are no words in it: each app says it in its own.
 */
export type ChatWork = {
  kind: 'fix' | 'check' | 'review' | 'task';
  /** As owner/repo#12. */
  pull: string;
  comments: number[];
  whom: number[];
  agent: boolean;
  again: boolean;
  steps: ChatWorkStep[];
  now?: { what: ChatWorkWhat; since: number };
  end?: { how: 'done' | 'failed' | 'stopped' | 'unshared'; at: number };
  awaySince?: number;
};
/** A message as it stands: its place in the conversation, and the conversation's change that last touched it. */
export type ChatMessage = {
  id: string;
  number: number;
  change: number;
  from: RemoteGitHubUser;
  /** Empty where files say it all. */
  text: string;
  files?: ChatFile[];
  /** Its words may be. */
  offensive?: boolean;
  replyTo?: string;
  /** The message whose thread it's in. */
  thread?: string;
  /** What its own thread holds, with whoever wrote the latest, last first. */
  replies?: { count: number; lastNumber: number; lastAt: number; people: RemoteGitHubUser[] };
  /** The GitHub user IDs of whom it names or answers, or who's in its thread. */
  reaches: number[];
  /** The review comment on GitHub its sender posted it as, too. */
  posted?: string;
  /** What `from` did instead of saying something: `text` is whose link they joined by, whom they added or removed, or the new name; `replyTo` is what they pinned. */
  event?: 'joined' | 'added' | 'left' | 'removed' | 'renamed' | 'pinned';
  sentAt: number;
  editedAt?: number;
  deleted: boolean;
  reactions: { emoji: string; people: RemoteGitHubUser[] }[];
  /** A note in your memo that this Mac has no key for yet, as the server keeps it. */
  sealed?: string;
  /** How far `from`'s work is, which it shows instead of words. */
  work?: ChatWork;
};
/** A message pinned for everyone in its conversation, and who pinned it when. */
export type ChatPin = { message: ChatMessage; by: RemoteGitHubUser; at: number };
/** A message a search found, where it is, and for one in a thread the number of the message it's `under`. */
export type ChatHit = { conversation: string; message: ChatMessage; under?: number };
/**
 * A file and the message it's in: for one in a `thread`, the message that thread is of and the number it's `under`. One of yours says whom
 * or which group it went `to`.
 */
export type ChatSharedFile = { file: ChatFile; conversation: string; message: string; number: number; thread?: string; under?: number; from: RemoteGitHubUser; sentAt: number; to?: string };
/**
 * The pictures or the other files `in` a chat or all of a group's topics, the newest first, or all the files you sent, the largest first, up
 * to its `page`; `count` is how many there are.
 */
export type ChatFileList = { which: 'pictures' | 'others' | 'mine'; in?: string; page: number; files: ChatSharedFile[]; count: number };
/** You come first of its members; the other's `read` is left out while they don't show it. A group's topic names only you. */
type ConversationFrame = {
  id: string;
  status: 'open' | 'request' | 'waiting' | 'hidden';
  members: { github: RemoteGitHubUser; read?: number }[];
  /** `last` is the number of its last message, in a thread or not. */
  topic?: { group: string; name: string; last: number };
  unread: number;
  /** The unread messages that reach you, which `unread` counts too. */
  mentions: number;
  /** A topic is muted and pinned as its group is. */
  muted: boolean;
  pinned: boolean;
};
/** A group you're in, with everyone in it, first come first. An admin also sees until when its link works, and for how many more people. */
type GroupFrame = {
  id: string;
  name: string;
  general: string;
  people: { github: RemoteGitHubUser; admin: boolean }[];
  muted: boolean;
  pinned: boolean;
  link?: { from: RemoteGitHubUser; expiresAt: number; uses?: number };
};
/** The group behind a link, and which of the people in it are your friends. */
export type ChatInvite = {
  group: string;
  name: string;
  people: number;
  friends: RemoteGitHubUser[];
  admins: RemoteGitHubUser[];
  from: RemoteGitHubUser;
  expiresAt: number;
  joined: boolean;
};

/** What the window asks of the server; each change comes back to every device of the person as a frame. */
export type ChatAction =
  | { kind: 'settings'; privacy: ChatPrivacy; notifications: ChatNotifications }
  | { kind: 'find'; query: string }
  | { kind: 'ask'; githubID: number; note?: string }
  | { kind: 'answer'; request: string; choice: 'accept' | 'decline' }
  | { kind: 'cancel'; request: string }
  | { kind: 'unfriend' | 'block' | 'unblock'; githubID: number }
  /** A message, or a person, to the server's admins. */
  | { kind: 'report'; message?: string; githubID?: number; reason: ChatReason; note?: string; block: boolean }
  /** An admin's word on a report; `letIn` ends a suspension. */
  | { kind: 'judge'; report: string; verdict: ChatVerdict | 'letIn' }
  | { kind: 'listSuspensions'; after: string }
  /** To a conversation, or to a person you have none with yet, who gets no files. */
  | { kind: 'send'; id: string; conversation?: string; githubID?: number; text: string; files?: ChatFile[]; replyTo?: string; thread?: string }
  | { kind: 'edit'; id: string; text: string }
  | { kind: 'delete'; id: string }
  | ({ kind: 'listFiles' } & Pick<ChatFileList, 'which' | 'in' | 'page'>)
  /** Takes back a file of yours, and its message where nothing else is in it. */
  | { kind: 'dropFile'; id: string }
  | { kind: 'react'; id: string; emoji: string; on: boolean }
  | { kind: 'read'; conversation: string; number: number }
  /** A direct conversation, or a whole group by its ID. */
  | { kind: 'mute'; conversation: string; muted: boolean }
  /** The same, to the top of your own list. */
  | { kind: 'pinChat'; conversation: string; pinned: boolean }
  /** A message, for everyone in its conversation. */
  | { kind: 'pin'; id: string; pinned: boolean }
  /** Everywhere, or `in` one conversation or all of a group's topics. */
  | { kind: 'search'; query: string; in?: string; page: number }
  | { kind: 'accept' | 'hide'; conversation: string }
  | { kind: 'older'; conversation: string; thread?: string; before: number }
  /** Your message in a thread also went to GitHub, as this review comment. */
  | { kind: 'posted'; id: string; url: string }
  | { kind: 'newGroup'; id: string; name: string; githubIDs: number[] }
  | { kind: 'newTopic'; id: string; group: string; name: string }
  /** A group, or one of its topics. */
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'addPeople'; group: string; githubIDs: number[] }
  /** Yourself, to leave. */
  | { kind: 'removePerson'; group: string; githubID: number }
  | { kind: 'admin'; group: string; githubID: number; on: boolean }
  | { kind: 'link'; group: string; days: number; uses?: number }
  | { kind: 'unlink'; group: string }
  | { kind: 'look' | 'join'; code: string };

/** What the server says. */
export type ChatFrame =
  | { kind: 'found'; query: string; people: ChatMatch[] }
  | ({ kind: 'state' } & ChatPeople)
  | ({ kind: 'conversation' } & ConversationFrame)
  /** A `thread` names whose older messages these are; news of a thread comes with the topic's. `skipped` is how many more came that this version can't read. */
  | { kind: 'messages'; conversation: string; thread?: string; messages: ChatMessage[]; gap: boolean; /** The older page asked for with it. */ before?: number; skipped?: number }
  /** All of them, the last pinned first. */
  | { kind: 'pins'; conversation: string; pins: ChatPin[] }
  | ({ kind: 'searched' } & ChatSearched)
  | { kind: 'suspensions'; after: string; done: ChatJudged[]; remaining: number }
  | ({ kind: 'listedFiles' } & ChatFileList)
  /** What this Mac shows the server with each file it sends or gets, which main keeps to itself. */
  | { kind: 'passed'; token: string }
  | { kind: 'caughtUp' }
  | ({ kind: 'group' } & GroupFrame)
  | { kind: 'gone'; group: string }
  | { kind: 'linked'; group: string; code: string }
  /** No invite where a link doesn't work. */
  | { kind: 'looked'; code: string; invite?: ChatInvite };

/** What a search found so far, the newest first, up to its `page`. */
export type ChatSearched = { query: string; in?: string; page: number; hits: ChatHit[]; more: boolean };
/** Why files didn't go: no room left for you, a full disk, or more in a day than the server takes. */
export type ChatRefusal = 'room' | 'disk' | 'day';
/** A message of yours the server hasn't sent back yet; `unsent` once it should have. `there` says how much of each of its files has got there. */
export type ChatOutgoing = { id: string; conversation?: string; githubID?: number; text: string; files?: ChatFile[]; replyTo?: string; thread?: string; sentAt: number; unsent: boolean;
  there?: Record<string, number>; why?: ChatRefusal; missingFiles?: boolean };
export type ChatLink = 'unknown' | 'off' | 'connecting' | 'connected' | 'unsupported' | 'suspended';

/** What happens to a chat: a frame, or this Mac's own part. A `run` starts with each connection, after which the server says what was missed. */
export type ChatEvent = Exclude<ChatFrame, { kind: 'passed' }>
  | { kind: 'link'; link: ChatLink }
  | { kind: 'membership'; id: string }
  | { kind: 'run' }
  | { kind: 'loading'; conversation: string; thread?: string }
  | { kind: 'loadFailed'; conversation: string; thread?: string; before: number }
  | { kind: 'sending'; message: Omit<ChatOutgoing, 'unsent'> }
  | { kind: 'uploaded'; id: string; file: string; there: number }
  /** A message left with nothing goes with its last file. */
  | { kind: 'leftOut'; id: string; file: string }
  | { kind: 'unsent'; id: string; why?: ChatRefusal; missingFiles?: boolean }
  | { kind: 'discard'; id: string }
  | { kind: 'memoDevices'; devices: ChatMemoDevice[] };

export type ChatConversation = ConversationFrame & {
  /** In order; older ones wait on the server until they're asked for. */
  messages: ChatMessage[];
  /** The conversation starts with the first message held. */
  whole: boolean;
  loading: boolean;
  failedBefore?: number;
  /** Messages around one jumped to, further back than `messages` goes. */
  past: ChatPast | null;
  pins: ChatPin[];
  /** The threads opened here, by the message each is under; `messages` leaves out what's in a thread. */
  threads: Record<string, ChatThread>;
  /** Lists have no revision. Remember the file IDs a message still carries even if its thread isn't open. */
  fileUpdates?: Record<string, { change: number; files: string[] }>;
  fileRevision?: number;
  /** The highest message number heard, in a thread or not. */
  latest: number;
  /** Every change up to here is held, so a catch-up asks for what's after it. */
  change: number;
  /** The latest change heard, which may come before earlier ones while catching up. */
  heard: number;
  /** The server listed it since this run started. */
  listed: boolean;
  /** Your memo, which has no one else in it. */
  memo?: true;
};
export type ChatThread = Pick<ChatConversation, 'messages' | 'whole' | 'loading' | 'failedBefore'>;
/** Every message from its first one up to number `end`, which isn't in it. */
export type ChatPast = Pick<ChatConversation, 'messages' | 'whole'> & { end: number };
export type ChatGroup = GroupFrame & { listed: boolean };
export type ChatState = {
  link: ChatLink;
  /** Opaque device enrollment for local data. Never supplied by a chat frame. */
  membership?: string;
  /** Until the first run's frames are all in. */
  catching: boolean;
  /** Null until the server says; it never does to someone without a GitHub username on their account. */
  people: ChatPeople | null;
  conversations: Record<string, ChatConversation>;
  groups: Record<string, ChatGroup>;
  outbox: ChatOutgoing[];
  found: { query: string; people: ChatMatch[] } | null;
  /** The last search in every chat, and the last one in one of them. */
  searched: { everywhere: ChatSearched | null; within: ChatSearched | null };
  /** The files listed here, by which and where: see `filesKey`. */
  files: Record<string, ChatFileList>;
  /** The last link looked at, and the last one made here, whose code the server doesn't tell again. */
  looked: { code: string; invite?: ChatInvite } | null;
  linked: { group: string; code: string } | null;
  /** The devices that can open your memo, or will. */
  memoDevices: ChatMemoDevice[];
};
/** What main tells the window, numbered so the window drops what the state it started from already has. */
export type ChatUpdate = { number: number; events: ChatEvent[] };
export type ChatSnapshot = { number: number; state: ChatState };

export const MOST_NOTE = 280;
export const MOST_TEXT = 8000;
export const MOST_NAME = 100;
/** In a group. */
export const MOST_PEOPLE = 200;
export const CHAT_PAGE = 50;
const MOST_LISTED = 2000;
const MOST_HITS = 30;
const MOST_FILES_LISTED = 100;
export const MOST_SEARCH = 100;
/** In one conversation. */
export const MOST_PINS = 50;
/** In one message. */
export const MOST_FILES = 10;
export const MOST_FILE = 20 * 1024 * 1024;
/** What sealing something for your memo adds to it. */
export const SEAL_BYTES = 37;
export const MOST_FILE_NAME = 255;
/** No picture is longer than this on a side; a longer one goes as any other file. */
export const MOST_SIDE = 100_000;
/** A picture's small one. */
export const MOST_SMALL = 256 * 1024;
/** Of what a file says, in its message. */
export const MOST_START = 1000;
/** Review comments one piece of work answers, and people it's for. */
export const MOST_WORK_FOR = 20;
/** What a file's name can't have: a path, what can't be read, and marks that turn the reading order around, by which a program can pass for a picture. */
export const UNNAMEABLE = /[/\\\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
export const CHAT_CODE = /^[A-Za-z0-9_-]{22}$/;
/** Messages in no thread come after every one asked for from here. */
export const NEWEST = Number.MAX_SAFE_INTEGER;
export const CHAT_QUERY = /^[A-Za-z0-9-]{1,39}$/;
export const CHAT_REPOSITORY = /^[a-z0-9_.-]{1,100}\/[a-z0-9_.-]{1,100}$/;
export const NO_CHAT: ChatState = { link: 'unknown', catching: false, people: null, conversations: {}, groups: {}, outbox: [], found: null, searched: { everywhere: null, within: null }, files: {}, looked: null, linked: null, memoDevices: [] };

const counted = (count: number, what: string): string => `${count} ${what}${count === 1 ? '' : 's'}`;
const came = ({ end, steps }: ChatWork): ChatWorkStep | undefined => end?.how === 'done' ? steps.find(({ what }) => what === 'push' || what === 'post') : undefined;

/** What came of work since it was told of `before`, for whom it was: who did what, as the server's notifications say it. Null while it goes on, and where nothing was pushed or posted. */
export function workNews(login: string, before: ChatWork | undefined, work: ChatWork): { from: string; text: string } | null {
  const step = came(work);
  if (step === undefined || before !== undefined && JSON.stringify(came(before)) === JSON.stringify(step)) return null;
  const pull = work.pull.slice(work.pull.indexOf('#'));
  if (step.what === 'post') return { from: login, text: `${step.verdict === 'approved' ? 'Approved' : step.verdict === 'changes' ? 'Asked for changes on' : 'Reviewed'} ${pull}${step.count === undefined ? '' : `: ${counted(step.count, 'comment')}`}` };
  const pushed = `ushed ${step.count === undefined ? 'new commits' : counted(step.count, 'commit')} to ${pull}`;
  return { from: work.agent ? `${login}’s agent` : login,
    text: work.kind !== 'fix' ? `P${pushed}` : `${work.comments.length > 1 ? `Fixed ${work.comments.length} comments` : 'Fixed your comment'} and p${pushed}` };
}

export const filesKey = ({ which, in: where = '' }: Pick<ChatFileList, 'which' | 'in'>): string => `${which} ${where}`;

/** What files are where there's no room to show them, as the server's notifications say it: "Picture", "ci-retry.log", "2 pictures and a file". */
export function inShort(files: ChatFile[]): string {
  const pictures = files.filter(each => each.picture !== undefined).length;
  const others = files.length - pictures;
  const shown = pictures === 1 ? 'Picture' : `${pictures} pictures`;
  if (others === 0) return shown;
  return pictures > 0 ? `${shown} and ${others === 1 ? 'a file' : `${others} files`}` : others === 1 ? files[0].name : `${others} files`;
}

/** Where the window finds a picture's small one, or a file to save. */
export const chatFileAddress = (how: 'small' | 'save', { id, name, size }: Pick<ChatFile, 'id' | 'name' | 'size'>): string =>
  `shifting-chat:${how}/${id}${how === 'small' ? '' : `?${new URLSearchParams({ size: String(size), name })}`}`;

/** What kind of picture bytes are by how they start, whatever their name says; nothing else is ever drawn. */
export function pictureType(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null {
  const start = String.fromCharCode(...bytes.subarray(0, 12));
  return start.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png' : start.startsWith('\xff\xd8\xff') ? 'image/jpeg' : /^GIF8[79]a/.test(start) ? 'image/gif' : /^RIFF[^]{4}WEBP/.test(start) ? 'image/webp' : null;
}

export const applyChat = (state: ChatState, event: ChatEvent): ChatState => applied(state, event, new WeakSet());

/**
 * One of the events that come at once. `own` holds the records only they have seen, each copied when the first of them changes it: with a copy
 * for every event, thousands take minutes.
 */
export function applied(state: ChatState, event: ChatEvent, own: WeakSet<object>): ChatState {
  switch (event.kind) {
    case 'link':
      return event.link === 'off' ? { ...NO_CHAT, link: 'off' } : { ...state, link: event.link };
    case 'membership':
      return { ...state, membership: event.id };
    case 'run':
      return { ...state, catching: true, groups: each(state.groups, group => ({ ...group, listed: false })), conversations: each(state.conversations, held =>
        // A thread whose page the last connection didn't bring is asked for again.
        ({ ...held, listed: false, loading: false, failedBefore: undefined, threads: Object.fromEntries(Object.entries(held.threads).filter(([, thread]) => !thread.loading && thread.failedBefore === undefined)) })) };
    case 'state': {
      const { kind: _kind, ...people } = event;
      const { memo } = people;
      if (memo === undefined) return { ...state, people };
      // What came in it before it was named wasn't sealed, so it isn't theirs.
      const held = state.conversations[memo.conversation];
      return put({ ...state, people }, { ...(held?.memo === true ? held : EMPTY), id: memo.conversation, memo: true, status: 'open',
        members: [{ github: memo.github }], unread: 0, mentions: 0, muted: false, pinned: false, listed: true }, own);
    }
    case 'suspensions': {
      const { people } = state;
      const reports = people?.reports;
      // A fresh state replaces all pages, including when this person is no longer an admin.
      if (!people || !reports?.remaining || reports.done.at(-1)?.id !== event.after) return state;
      const known = new Set(reports.done.map(each => each.about.id));
      const older = event.done.filter(each => each.suspended && !known.has(each.about.id));
      return { ...state, people: { ...people, reports: { ...reports, done: [...reports.done, ...older], remaining: older.length ? event.remaining : 0 } } };
    }
    case 'found':
      return { ...state, found: { query: event.query, people: event.people } };
    case 'conversation': {
      const { kind: _kind, ...stands } = event;
      if (stands.status === 'hidden') {
        const conversations = owned(state.conversations, own);
        delete conversations[stands.id];
        // Without members it's over: who left the server isn't to be found there any more either.
        return visibleResults({ ...state, conversations, found: stands.members.length === 0 ? null : state.found });
      }
      return put(state, { ...(state.conversations[stands.id] ?? EMPTY), ...stands, listed: true }, own);
    }
    case 'messages': {
      const held = state.conversations[event.conversation];
      if (held === undefined) return state;
      const outbox = acknowledged(state.outbox, held, event.messages);
      const searched = updateSearch(state.searched, event);
      const next = received(held, event, state.catching, own);
      return updateFiles(put({ ...state, outbox, searched }, next, own), held, event, own);
    }
    case 'pins': {
      const held = state.conversations[event.conversation];
      return held === undefined ? state : put(state, { ...held, pins: event.pins }, own);
    }
    case 'searched': {
      const { kind: _kind, ...page } = event;
      // A search started before an edit can still arrive after it.
      page.hits = page.hits.flatMap(hit => {
        const held = state.conversations[hit.conversation];
        if (held === undefined || held.memo) return [];
        const { id, thread } = hit.message;
        const current = thread === undefined
          ? held.messages.find(message => message.id === id) ?? held.past?.messages.find(message => message.id === id)
          : held.threads[thread]?.messages.find(message => message.id === id);
        return updatedHit(hit, current, page.query);
      });
      const where = page.in === undefined ? 'everywhere' : 'within';
      const held = state.searched[where];
      if (page.page === 0) return { ...state, searched: { ...state.searched, [where]: page } };
      // A page of words typed before these. A message that came meanwhile moves the rest on, so one can come twice.
      if (held === null || held.query !== page.query || held.in !== page.in || held.page + 1 !== page.page) return state;
      const known = new Set(held.hits.map(hit => hit.message.id));
      return { ...state, searched: { ...state.searched, [where]: { ...page, hits: [...held.hits, ...page.hits.filter(hit => !known.has(hit.message.id))] } } };
    }
    case 'listedFiles': {
      const { kind: _kind, ...page } = event;
      if (page.in !== undefined && !state.conversations[page.in] && !state.groups[page.in]) return state;
      const key = filesKey(page);
      const held = state.files[key];
      if (page.page > 0 && held?.page !== page.page - 1) return state;
      // As with a search, one that came meanwhile moves the rest on.
      const known = new Set(page.page === 0 ? [] : held.files.map(each => each.file.id));
      const files = [...page.page === 0 ? [] : held.files, ...page.files.filter(each => !known.has(each.file.id))];
      // Past the last page there's no more to ask for, whatever came or went meanwhile.
      const lists = owned(state.files, own);
      lists[key] = visibleFiles(state, { ...page, count: page.files.length === 0 ? files.length : page.count, files });
      return { ...state, files: lists };
    }
    case 'caughtUp':
      if (!state.catching) return state;
      return visibleResults({ ...state, catching: false, groups: each(state.groups, group => group.listed ? group : null), conversations: each(state.conversations, held =>
        // One that nothing came of has nothing: the server doesn't say so.
        held.listed ? { ...held, whole: held.whole || held.messages.length === 0, change: held.heard, latest: Math.max(held.latest, held.topic?.last ?? 0) } : null) });
    case 'group': {
      const { kind: _kind, ...group } = event;
      const groups = owned(state.groups, own);
      groups[group.id] = { ...group, listed: true };
      return { ...state, groups };
    }
    case 'gone': {
      // Once caught up, the group of each topic here is here too.
      if (!state.catching && !Object.hasOwn(state.groups, event.group)) return state;
      const [groups, conversations] = [owned(state.groups, own), owned(state.conversations, own)];
      delete groups[event.group];
      for (const { id, topic } of Object.values(conversations)) if (topic?.group === event.group) delete conversations[id];
      return visibleResults({ ...state, groups, conversations });
    }
    case 'linked':
      return { ...state, linked: { group: event.group, code: event.code } };
    case 'looked':
      return { ...state, looked: { code: event.code, invite: event.invite } };
    case 'loading':
    case 'loadFailed': {
      const held = state.conversations[event.conversation];
      if (held === undefined) return state;
      const progress = { loading: event.kind === 'loading', failedBefore: event.kind === 'loadFailed' ? event.before : undefined };
      if (event.thread === undefined) return put(state, { ...held, ...progress }, own);
      const thread = held.threads[event.thread] ?? { messages: [], whole: false };
      return put(state, { ...held, threads: { ...held.threads, [event.thread]: { ...thread, ...progress } } }, own);
    }
    case 'sending':
      return { ...state, outbox: [...state.outbox.filter(waiting => waiting.id !== event.message.id), { ...event.message, unsent: false }] };
    case 'uploaded':
      return { ...state, outbox: state.outbox.map(waiting => waiting.id === event.id ? { ...waiting, there: { ...waiting.there, [event.file]: event.there } } : waiting) };
    case 'leftOut':
      return { ...state, outbox: state.outbox.flatMap(waiting => {
        if (waiting.id !== event.id) return [waiting];
        const files = waiting.files?.filter(file => file.id !== event.file) ?? [];
        return files.length > 0 ? [{ ...waiting, files }] : waiting.text === '' ? [] : [{ ...waiting, files: undefined }];
      }) };
    case 'unsent':
      return { ...state, outbox: state.outbox.map(waiting => waiting.id === event.id ? { ...waiting, unsent: true, why: event.why, missingFiles: event.missingFiles } : waiting) };
    case 'discard':
      return { ...state, outbox: state.outbox.filter(waiting => waiting.id !== event.id) };
    case 'memoDevices':
      return { ...state, memoDevices: event.devices };
  }
}

function acknowledged(outbox: ChatOutgoing[], held: ChatConversation, messages: ChatMessage[]): ChatOutgoing[] {
  if (outbox.length === 0) return outbox;
  const [me, other] = held.members;
  const sent = new Map(messages.filter(message => message.from.id === me?.github.id).map(message => [message.id, message]));
  if (sent.size === 0) return outbox;
  const rest = outbox.filter(waiting => {
    const echo = sent.get(waiting.id);
    if (echo === undefined || echo.thread !== waiting.thread) return true;
    return waiting.conversation !== undefined ? waiting.conversation !== held.id : held.topic !== undefined || waiting.githubID !== other?.github.id;
  });
  return rest.length === outbox.length ? outbox : rest;
}

/** A live message can remove files even from a thread whose replies aren't held. Apply that news to all three lists. */
function updateFiles(state: ChatState, before: ChatConversation, event: Extract<ChatFrame, { kind: 'messages' }>, own: WeakSet<object>): ChatState {
  let updates = before.fileUpdates;
  let updated = false;
  let changed = false;
  for (const message of event.messages) {
    const { id, change, deleted, thread, files } = message;
    const prior = updates?.[id];
    if (prior !== undefined && prior.change >= change || message.sealed !== undefined) continue;
    if (!deleted && files === undefined && prior === undefined && (event.before !== undefined || thread === undefined && message.number > before.latest)) continue;
    const remaining = deleted ? [] : files?.map(file => file.id) ?? [];
    updates = owned(updates ?? {}, own);
    updates[id] = { change, files: remaining };
    updated = true;
    if (thread !== undefined && (prior === undefined || prior.files.join() !== remaining.join())) changed = true;
  }
  if (!updated) return state;
  const held = state.conversations[before.id];
  const next = put(state, { ...held, fileUpdates: updates, fileRevision: (held.fileRevision ?? 0) + Number(changed) }, own);
  let files = next.files;
  for (const which of ['pictures', 'others', 'mine'] as const) {
    const key = filesKey({ which, in: which === 'mine' ? undefined : held.topic?.group ?? held.id });
    const list = files[key];
    if (list === undefined) continue;
    const visible = visibleFiles(next, list);
    if (visible === list) continue;
    files = owned(files, own);
    files[key] = visible;
  }
  return { ...next, files };
}

export const fileRemoved = (held: ChatConversation | undefined, { message, file }: ChatSharedFile): boolean => held?.fileUpdates?.[message]?.files.includes(file.id) === false;

/** A group list may include a topic hidden since the list was requested. Sent Files belongs to the sender even after leaving. */
function visibleFiles(state: ChatState, list: ChatFileList): ChatFileList {
  const files = list.files.filter(each => {
    const held = state.conversations[each.conversation];
    return !fileRemoved(held, each) && (list.which === 'mine' || held && !held.memo && (held.id === list.in || held.topic?.group === list.in));
  });
  return files.length === list.files.length ? list : { ...list, files, count: files.length + Math.max(0, list.count - list.files.length) };
}

/** No edits or deletions arrive after a conversation disappears. Drop independent copies too, including replies in unloaded threads. */
function visibleResults(state: ChatState): ChatState {
  const search = (page: ChatSearched | null) => page && { ...page, hits: page.hits.filter(hit => state.conversations[hit.conversation]) };
  const files = Object.fromEntries(Object.entries(state.files)
    .filter(([, list]) => list.in === undefined || state.conversations[list.in] || state.groups[list.in])
    .map(([key, list]) => [key, visibleFiles(state, list)]));
  return { ...state, files, searched: { everywhere: search(state.searched.everywhere), within: search(state.searched.within) },
    linked: state.linked && state.groups[state.linked.group] ? state.linked : null };
}

function updatedHit(hit: ChatHit, message: ChatMessage | undefined, query: string): ChatHit[] {
  if (message === undefined || message.change <= hit.message.change) return [hit];
  const text = message.text.toLowerCase();
  return message.deleted || !query.toLowerCase().split(/\s+/).every(word => text.includes(word)) ? [] : [{ ...hit, message }];
}

/** Search hits have their own copies, including replies whose thread has never been opened. */
function updateSearch(searched: ChatState['searched'], { conversation, messages, gap }: Pick<Extract<ChatFrame, { kind: 'messages' }>, 'conversation' | 'messages' | 'gap'>): ChatState['searched'] {
  if (searched.everywhere === null && searched.within === null) return searched;
  const changes = new Map(messages.map(message => [message.id, message]));
  const refresh = (page: ChatSearched | null) => {
    if (!page?.hits.some(hit => hit.conversation === conversation && (gap || changes.has(hit.message.id)))) return page;
    const hits = page.hits.flatMap(hit => {
      if (hit.conversation !== conversation) return [hit];
      const message = changes.get(hit.message.id);
      return gap && message === undefined ? [] : updatedHit(hit, message, page.query);
    });
    return { ...page, hits };
  };
  const everywhere = refresh(searched.everywhere), within = refresh(searched.within);
  return everywhere === searched.everywhere && within === searched.within ? searched : { everywhere, within };
}

/** A conversation nothing came of yet. */
const EMPTY = { messages: [], whole: false, loading: false, past: null, pins: [], threads: {}, latest: 0, change: 0, heard: 0 };

/** Why a message is kept from this person until they ask to see it: what became of their report of it, their block of someone in a group, or its words. */
export function hiddenBy(people: ChatPeople | null, { topic, members }: Pick<ConversationFrame, 'topic' | 'members'>, message: Pick<ChatMessage, 'id' | 'from'> & Partial<ChatMessage>):
  ChatReported['standing'] | 'blocked' | 'offensive' | null {
  const { id } = message.from;
  if (people === null || message.deleted === true || message.event !== undefined || id === members[0]?.github.id) return null;
  const is = (each: ChatPerson) => each.github.id === id;
  return people.reported?.find(each => each.message === message.id)?.standing ?? (topic !== undefined && people.blocked.some(is) ? 'blocked'
    : message.offensive === true && people.privacy.cover !== false && !people.friends.some(is) ? 'offensive' : null);
}

function each<T extends { id: string }>(all: Record<string, T>, change: (held: T) => T | null): Record<string, T> {
  return Object.fromEntries(Object.values(all).flatMap(held => {
    const next = change(held);
    return next === null ? [] : [[held.id, next]];
  }));
}

function owned<T extends object>(record: T, own: WeakSet<object>): T {
  if (own.has(record)) return record;
  const copy = { ...record };
  own.add(copy);
  return copy;
}

function put(state: ChatState, conversation: ChatConversation, own: WeakSet<object>): ChatState {
  const conversations = owned(state.conversations, own);
  conversations[conversation.id] = conversation;
  return { ...state, conversations };
}

/**
 * Messages of a conversation: the older page this Mac asked for, or news. A page says nothing about what was heard, since it can hold
 * changes whose news never came or is still on its way. News of a message older than the first held is left out, since the ones between
 * aren't held; its page comes as it stands then.
 */
function received(held: ChatConversation, { thread, messages: all, gap, before, skipped = 0 }: Extract<ChatFrame, { kind: 'messages' }>, catching: boolean, own: WeakSet<object>): ChatConversation {
  // A restored topic's history precedes the updated parent. Only the new reply can notify.
  const latest = Math.max(held.latest, ...all.map(message => message.number));
  // A page that isn't full is the first one there is.
  const starts = (page: ChatMessage[]) => page.length + skipped < CHAT_PAGE;
  if (before !== undefined) {
    if (thread === undefined) return paged({ ...held, latest }, { messages: all, whole: starts(all), end: before });
    const asked = held.threads[thread];
    return asked === undefined ? held : { ...held, latest, threads: { ...held.threads, [thread]: { messages: merged(asked.messages, all), whole: starts(all), loading: false } } };
  }
  const change = Math.max(held.heard, ...all.map(message => message.change));
  const heard = { ...held, heard: change, change: catching ? held.change : change, latest, pins: held.pins.flatMap(pin => {
    const now = all.find(message => message.id === pin.message.id && message.change >= pin.message.change);
    return now === undefined ? [pin] : now.deleted ? [] : [{ ...pin, message: now }];
  }), threads: gap ? {} : threaded(held.threads, all, own) };
  const messages = all.filter(message => message.thread === undefined);
  if (gap) return { ...heard, messages: merged(held.messages.filter(message => message.number >= (messages[0]?.number ?? 0)), messages), whole: starts(messages), past: null };
  const { past } = held;
  return { ...heard, messages: merged(held.messages, messages.filter(message => message.number >= startOf(held)), own),
    past: past && { ...past, messages: merged(past.messages, messages.filter(message => message.number >= startOf(past) && message.number < past.end), own) } };
}

/** The first number a run of messages covers. */
const startOf = ({ messages, whole }: Pick<ChatConversation, 'messages' | 'whole'>): number => whole ? 0 : messages[0]?.number ?? 0;

/** An older page joins the newest messages where it reaches them, or the ones around a message jumped to, or it takes the place of those. */
function paged(held: ChatConversation, page: ChatPast): ChatConversation {
  const { past } = held;
  const joins = past !== null && page.end >= startOf(past) && startOf(page) <= past.end;
  const run = joins ? { messages: merged(past.messages, page.messages), whole: past.whole || page.whole, end: Math.max(past.end, page.end) } : page;
  return run.end < startOf(held) ? { ...held, past: run, loading: false }
    // All of a memo comes, whatever shows of it: the ones around a note jumped to stay until it reaches them.
    : { ...held, messages: merged(held.messages, run.messages), whole: held.whole || run.whole, past: joins ? null : past, loading: false };
}

/** News for the threads opened here; the rest of a thread is asked for as it opens. */
function threaded(held: ChatConversation['threads'], messages: ChatMessage[], own: WeakSet<object>): ChatConversation['threads'] {
  let next = held;
  for (const message of messages) {
    const id = message.thread;
    if (id === undefined || !next[id]) continue;
    const thread = next[id];
    const first = thread.messages[0]?.number ?? 0;
    if (!thread.loading && message.number < first) continue;
    next = owned(next, own);
    next[id] = { ...thread, messages: merged(thread.messages, [message], own) };
  }
  return next;
}

/** Each message once, as its latest change left it, by its number, which it keeps; numbers may skip. */
function merged(held: ChatMessage[], messages: ChatMessage[], own?: WeakSet<object>): ChatMessage[] {
  if (messages.length === 0) return held;
  if (held.length > 0 && messages[messages.length - 1].number < held[0].number &&
    messages.every((message, at) => at === 0 || messages[at - 1].number < message.number)) return [...messages, ...held];
  // Copy a long transcript only once per batch. Neither a previous snapshot nor a frame's own array may be mutated.
  const all = own?.has(held) ? held : [...held];
  own?.add(all);
  for (const message of messages) {
    let [at, end] = [0, all.length];
    while (at < end) {
      const middle = Math.floor((at + end) / 2);
      if (all[middle].number < message.number) at = middle + 1;
      else end = middle;
    }
    if (all[at]?.id !== message.id) all.splice(at, 0, message);
    else if (all[at].change <= message.change) all[at] = message;
  }
  return all;
}

// The server closes a device that says anything else, so what the window sends is checked by the same rules first; what the server
// says is checked for the fields read here, and may have more.

type Check = (value: unknown) => unknown;
class Refused extends Error {}
const kept = (value: unknown, holds: boolean): unknown => {
  if (!holds) throw new Refused();
  return value;
};
const pattern = (expression: RegExp): Check => value => kept(value, typeof value === 'string' && expression.test(value));
const oneOf = (...values: string[]): Check => value => kept(value, typeof value === 'string' && values.includes(value));
/** The last moment a Date holds, and more than anything counted here: one that's later would break the page that shows it. */
const LAST = 8.64e15;
const whole = (least: number, most = LAST): Check => value => kept(value, Number.isInteger(value) && (value as number) >= least && (value as number) <= most);
const pageNumber = whole(0, MOST_LISTED);
// A thread starts at NEWEST, a sequence number beyond the range of a Date.
const cursor: Check = value => kept(value, Number.isSafeInteger(value) && (value as number) > 0);
const atMost = (most: number): Check => whole(1, most);
const flag: Check = value => kept(value, typeof value === 'boolean');
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuid: Check = value => (pattern(UUID)(value) as string).toLowerCase();
/** No control characters but line breaks and tabs. */
const text = (most: number): Check => value => kept(value, typeof value === 'string' && value.length <= most && !/[^\P{Cc}\n\t]|\p{Cs}/u.test(value));
/** Words a person wrote: text that isn't blank. */
const hasWords = (value: string): boolean => /[^\s\u200b\u2060]/.test(value);
const words = (most: number): Check => value => kept(text(most)(value), hasWords(value as string));
const list = (check: Check, most = Infinity): Check => value => (kept(value, Array.isArray(value) && value.length <= most) as unknown[]).map(check);
/** What a check gives, or null where it refuses. */
const passed = (check: Check, value: unknown): unknown => {
  try { return check(value); }
  catch (failure) {
    if (failure instanceof Refused) return null;
    throw failure;
  }
};
/** A list of things that stand alone: one this version can't read is left out, and never costs the others that came with it. */
const readable = (check: Check, most?: number): Check => value => (list(each => passed(check, each), most)(value) as unknown[]).filter(each => each !== null);
const maybe = (check: Check): Check => value => value === undefined ? undefined : check(value);
const fields = (shape: Record<string, Check>, strict = false): Check => value => {
  const given = kept(value, typeof value === 'object' && value !== null && !Array.isArray(value)) as Record<string, unknown>;
  kept(given, !strict || Object.keys(given).every(key => key in shape));
  return Object.fromEntries(Object.entries(shape).map(([key, check]) => [key, check(given[key])]).filter(([, field]) => field !== undefined));
};

const emoji = pattern(/^[^\p{Cc}\p{Z}]{1,32}$/u);
const privacy = { messages: oneOf('friends', 'shared', 'anyone'), requests: oneOf('shared', 'anyone'), findable: flag, receipts: flag, cover: maybe(flag) };
const notifications = { direct: flag, mentions: flag, groups: flag, showText: flag };
const person = { githubID: whole(1) };
const group = { group: uuid };
const people = list(whole(1), MOST_PEOPLE);
/** One line, without space at its ends. */
const name: Check = value => kept(words(MOST_NAME)(value), !/^[\s\u200b\u2060]|[\s\u200b\u2060]$|[\n\t]/.test(value as string));
const code = { code: pattern(CHAT_CODE) };
const comment = pattern(/^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/[1-9]\d{0,9}#discussion_r[1-9]\d{0,18}$/);
const conversation = { conversation: uuid };
const reason = oneOf('spam', 'insult', 'sexual', 'other');
const file = (strict: boolean): Check => value => {
  const read = fields({ id: uuid, name: named => kept(named, typeof named === 'string' && named.length <= MOST_FILE_NAME && /[^\s\u200b\u2060]/.test(named) && named.search(UNNAMEABLE) < 0),
    size: atMost(MOST_FILE), picture: maybe(fields({ width: atMost(MOST_SIDE), height: atMost(MOST_SIDE) }, strict)), words: maybe(fields({ start: words(MOST_START), lines: whole(1) }, strict)) }, strict)(value) as ChatFile;
  return kept(read, read.picture === undefined || read.words === undefined);
};
const files = maybe(readable(file(false)));
/** The most a note takes once it's sealed. */
const MOST_SEALED = 64 * 1024;
const which = oneOf('pictures', 'others', 'mine');
const ACTIONS: Record<ChatAction['kind'], Record<string, Check>> = {
  settings: { privacy: fields(privacy, true), notifications: fields(notifications, true) },
  find: { query: pattern(CHAT_QUERY) },
  ask: { ...person, note: maybe(words(MOST_NOTE)) },
  answer: { request: uuid, choice: oneOf('accept', 'decline') },
  cancel: { request: uuid },
  unfriend: person,
  block: person,
  unblock: person,
  report: { message: maybe(uuid), githubID: maybe(whole(1)), reason, note: maybe(words(MOST_NOTE)), block: flag },
  judge: { report: uuid, verdict: oneOf('delete', 'suspend', 'dismiss', 'letIn') },
  listSuspensions: { after: uuid },
  send: { id: uuid, conversation: maybe(uuid), githubID: maybe(whole(1)), text: text(MOST_TEXT), files: maybe(list(file(true), MOST_FILES)), replyTo: maybe(uuid), thread: maybe(uuid) },
  edit: { id: uuid, text: words(MOST_TEXT) },
  delete: { id: uuid },
  listFiles: { which, in: maybe(uuid), page: pageNumber },
  dropFile: { id: uuid },
  react: { id: uuid, emoji, on: flag },
  read: { ...conversation, number: whole(1) },
  mute: { ...conversation, muted: flag },
  pinChat: { ...conversation, pinned: flag },
  pin: { id: uuid, pinned: flag },
  search: { query: words(MOST_SEARCH), in: maybe(uuid), page: pageNumber },
  accept: conversation,
  hide: conversation,
  older: { ...conversation, thread: maybe(uuid), before: cursor },
  posted: { id: uuid, url: comment },
  newGroup: { id: uuid, name, githubIDs: people },
  newTopic: { id: uuid, ...group, name },
  rename: { id: uuid, name },
  addPeople: { ...group, githubIDs: value => kept(people(value), (value as unknown[]).length > 0) },
  removePerson: { ...group, ...person },
  admin: { ...group, ...person, on: flag },
  link: { ...group, days: atMost(30), uses: maybe(atMost(MOST_PEOPLE)) },
  unlink: group,
  look: code,
  join: code,
};

const what = oneOf('start', 'read', 'change', 'test', 'run', 'wait', 'check', 'person', 'push', 'post');
const ids: Check = value => {
  const read = list(whole(1), MOST_WORK_FOR)(value) as number[];
  return kept(read, new Set(read).size === read.length);
};
const work = (strict: boolean): Check => value => {
  const step = fields({ what, at: whole(1), count: maybe(whole(1)), added: maybe(whole(0)), removed: maybe(whole(0)), took: maybe(whole(0)), passed: maybe(flag), commit: maybe(pattern(/^[0-9a-f]{7,64}$/)),
    verdict: maybe(oneOf('approved', 'changes', 'commented')) }, strict);
  const read = fields({ kind: oneOf('fix', 'check', 'review', 'task'), pull: pattern(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}#[1-9]\d{0,9}$/), comments: ids, whom: ids, agent: flag, again: flag, steps: list(step),
    now: maybe(fields({ what, since: whole(1) }, strict)), end: maybe(fields({ how: oneOf('done', 'failed', 'stopped', 'unshared'), at: whole(1) }, strict)), awaySince: maybe(whole(1)) }, strict)(value) as ChatWork;
  return kept(read, read.steps[0]?.what === 'start' && new Set(read.steps.map(each => each.what)).size === read.steps.length && (read.now === undefined) !== (read.end === undefined));
};
const user = fields({ id: whole(1), login: pattern(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/) });
const someone = { github: user, shared: whole(0) };
// Blank text is fine here: what counts as blank is up to the server, and older messages are asked for from the first one read.
const message = fields({ id: uuid, number: whole(1), change: whole(1), from: user, text: text(MOST_TEXT), files, offensive: maybe(flag), replyTo: maybe(uuid), thread: maybe(uuid),
  replies: maybe(fields({ count: whole(1), lastNumber: whole(1), lastAt: whole(0), people: list(user) })), reaches: list(whole(1)), posted: maybe(comment),
  event: maybe(oneOf('joined', 'added', 'left', 'removed', 'renamed', 'pinned')), sentAt: whole(0), editedAt: maybe(whole(0)), deleted: flag,
  reactions: list(fields({ emoji, people: list(user) })), work: maybe(work(false)), sealed: maybe(sealed => kept(pattern(/^[A-Za-z0-9+/]+={0,2}$/)(sealed), (sealed as string).length <= MOST_SEALED)) });
const listed = readable(fields(someone), MOST_LISTED);
const requests = readable(fields({ id: uuid, person: fields(someone), note: maybe(words(MOST_NOTE)), askedAt: whole(0), offensive: maybe(flag) }), MOST_LISTED);
// A report always has someone behind it.
const reporters: Check = value => {
  const read = readable(fields({ github: user, reason, note: maybe(text(MOST_NOTE)), at: whole(0) }))(value) as unknown[];
  return kept(read, read.length > 0);
};
const judged = fields({ id: uuid, about: user, verdict: oneOf('delete', 'suspend', 'dismiss'), by: user, at: whole(0), suspended: flag });
const reports = fields({
  waiting: readable(fields({ id: uuid, about: user, joinedAt: whole(0), groups: whole(0), suspended: flag,
    subject: oneOf('message', 'deleted', 'request', 'person'), where: maybe(fields({ group: name, topic: name })),
    said: list(fields({ from: user, text: text(MOST_TEXT), files, sentAt: whole(0) })), by: reporters })),
  done: readable(judged), remaining: maybe(whole(0)),
});
const FRAMES: Record<ChatFrame['kind'], Record<string, Check>> = {
  found: { query: pattern(CHAT_QUERY), people: list(fields({ ...someone, askable: flag })) },
  state: { privacy: fields(privacy), notifications: fields(notifications), friends: listed, incoming: requests, outgoing: requests, blocked: listed,
    admins: maybe(list(whole(1))), contact: maybe(pattern(/^[^@\s]+@[^@\s]+$/)), reported: maybe(readable(fields({ message: uuid, standing: oneOf('waiting', 'left', 'suspended') }))), reports: maybe(reports),
    room: maybe(fields({ used: whole(0), most: whole(1) })), memo: maybe(fields({ ...conversation, github: user })), chatDays: maybe(whole(1)), work: maybe(flag) },
  conversation: { id: uuid, status: oneOf('open', 'request', 'waiting', 'hidden'), members: list(fields({ github: user, read: maybe(whole(0)) })),
    topic: maybe(fields({ ...group, name, last: whole(0) })), unread: whole(0), mentions: whole(0), muted: flag, pinned: flag },
  messages: { ...conversation, thread: maybe(uuid), gap: flag, before: maybe(cursor), messages: readable(message, CHAT_PAGE) },
  pins: { ...conversation, pins: readable(fields({ message, by: user, at: whole(0) }), MOST_PINS) },
  searched: { query: words(MOST_SEARCH), in: maybe(uuid), page: pageNumber, hits: readable(fields({ ...conversation, message, under: maybe(whole(1)) }), MOST_HITS), more: flag },
  suspensions: { after: uuid, done: readable(judged, 100), remaining: whole(0) },
  listedFiles: { which, in: maybe(uuid), page: pageNumber, count: whole(0),
    files: readable(fields({ file: file(false), ...conversation, message: uuid, number: whole(1), thread: maybe(uuid), under: maybe(whole(1)), from: user, sentAt: whole(0), to: maybe(words(MOST_NAME)) }), MOST_FILES_LISTED) },
  passed: { token: pattern(/^[A-Za-z0-9_-]{43}$/) },
  caughtUp: {},
  group: { id: uuid, name, general: uuid, people: list(fields({ github: user, admin: flag })), muted: flag, pinned: flag, link: maybe(fields({ from: user, expiresAt: whole(0), uses: maybe(whole(1)) })) },
  gone: group,
  linked: { ...group, ...code },
  looked: { ...code, invite: maybe(fields({ ...group, name, people: whole(1), friends: list(user), admins: list(user), from: user, expiresAt: whole(0), joined: flag })) },
};

function checked<T>(shapes: Record<string, Record<string, Check>>, value: unknown, strict: boolean): T | null {
  const kind = (value as { kind?: unknown } | null)?.kind;
  return typeof kind !== 'string' || !Object.hasOwn(shapes, kind) ? null : passed(fields({ kind: oneOf(kind), ...shapes[kind] }, strict), value) as T | null;
}

/** A file as the window names it, or null. */
export const checkedChatFile = (value: unknown): ChatFile | null => passed(file(true), value) as ChatFile | null;

/** What a note of the memo said before it was sealed, or null. */
export const readNote = (value: unknown): Pick<ChatMessage, 'text' | 'files'> | null => passed(fields({ text: text(MOST_TEXT), files }), value) as Pick<ChatMessage, 'text' | 'files'> | null;

/** How far work is, as this Mac says it, or null where the server would turn it away. */
export const checkedChatWork = (value: unknown): ChatWork | null => {
  const read = passed(work(true), value) as ChatWork | null;
  return read?.awaySince === undefined ? read : null;
};

/** One thing the window asks for, or null when the server would turn it away. */
export function checkedChatAction(value: unknown): ChatAction | null {
  const action = checked<ChatAction>(ACTIONS, value, true);
  switch (action?.kind) {
    case 'send': {
      const { text: said, files: carried = [] } = action;
      // A message with files needs no words.
      const says = said === '' ? carried.length > 0 : hasWords(said);
      return says && (action.conversation === undefined) !== (action.githubID === undefined) && new Set(carried.map(each => each.id)).size === carried.length ? action : null;
    }
    case 'report':
      return (action.message === undefined) === (action.githubID === undefined) ? null : action;
    case 'listFiles':
      return (action.which === 'mine') === (action.in === undefined) ? action : null;
    default:
      return action;
  }
}

/** One frame the server says, or null for one this version doesn't read. */
export function receivedChat(value: unknown): ChatFrame | null {
  const frame = checked<ChatFrame>(FRAMES, value, false);
  if (frame?.kind !== 'messages') return frame;
  const skipped = (value as typeof frame).messages.length - frame.messages.length;
  return skipped === 0 ? frame : { ...frame, skipped };
}
