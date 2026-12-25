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
import { useListMotion, useStillRows } from '@shifting/ui/lists';
import { Button, Loading } from '@shifting/ui/slate';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { AlarmClock, ArrowUpRight, Bell, Check, CheckCheck, ChevronDown, ChevronUp, Ellipsis, Pin, Play } from 'lucide-react';
import Avatar from '../Avatar';
import { CardAge, SourceIcon } from '../cards/Card';
import { useTeams } from '../teams/useTeams';
import { ApprovedRow, ChoiceMenu, SNOOZE_OPTIONS, useLookedSince } from './AttentionList';
import { pinTarget } from './AttentionRow';
import { AskLine, CardHead } from './HomeCard';
import { useCardAsk } from './askInCard';
import { useFold } from './foldState';
import { ItemKey, ItemState } from './ItemKey';
import type { Acting, HoldWords } from './hold';
import { HoldSign } from './HoldSign';
import { setPinned, usePinnedItems } from './pinned';
import { StepNow } from './WorkStep';
import { useHandled, useSnoozeClock } from './useHandled';
import { useSnoozedAttention } from './useSnoozedAttention';
import {
  approvedPullRequestCards, attentionCards, attentionIsNew, attentionRank, attentionSource, attentionSummary, attentionTime, handledEntry, loadHandled, saveHandled,
  snoozeUntil, startsDevelopment, visibleAttention, type AttentionItem, type AttentionSummary, type HandledEntry, type SnoozeId,
} from './attention';

/** How many updates show under the first one before Older updates. */
const SHOWN = 4;
const MORE = 10;
const SNOOZE_WORDS: Record<SnoozeId, string> = { hour: 'for an hour', tomorrow: 'until tomorrow', monday: 'until next Monday' };
const THIS = /\bthis(?: pull request| issue| task)?\b|\bthese changes\b/;

/** One update as a sentence: who did what, its title in place of "this"; without a person, the item's key leads. */
export function updateText(item: AttentionItem, summary: Pick<AttentionSummary, 'actor' | 'verb'>): string {
  const title = `“${item.title}”`;
  if (summary.actor === null) return `${item.reference ?? `#${item.number}`} ${summary.verb.charAt(0).toLowerCase()}${summary.verb.slice(1)}: ${title}`;
  // "reviewed" names no object, but reads best taking the title as one: "sam reviewed “title”".
  const did = THIS.test(summary.verb) ? summary.verb.replace(THIS, title) : summary.verb === 'reviewed' ? `reviewed ${title}` : `${summary.verb} on ${title}`;
  return `${summary.actor.name} ${did}`;
}

/** Where an update's item lives, as its mark and key show it. */
const whereOf = (item: AttentionItem) => ({ kind: item.jira !== undefined ? 'JIRA' as const : item.type === 'pr' ? 'PULL' as const : item.type === 'task' ? 'WORK' as const : 'ISSUE' as const,
  repo: item.repo === '' ? null : item.repo, number: item.number, workspaceId: item.workspaceId, accountId: item.accountId ?? null });
const keyOf = (item: AttentionItem) => item.reference ?? (item.repo === '' ? `#${item.number}` : `${item.repo}#${item.number}`);

/** An item's state and where it lives, before what moved on it. */
function Where({ item }: { item: AttentionItem }) {
  return <span className="home-updates__where"><ItemState target={whereOf(item)} pull={item.pr} withWord={false} /><ItemKey target={whereOf(item)} text={keyOf(item)} /></span>;
}

/**
 * An update after the first, as a line: its item's state and key, who did what, and when. It opens in place to what was said and where,
 * with Open and Ask, and stays open as left.
 */
function UpdateRow({ item, marked, viewerLogin, asks, buttons, asked, onOpen }: {
  item: AttentionItem;
  /** Read or put off, or about to be: it keeps its place, dimmed, until the list closes up. */
  marked: boolean;
  viewerLogin: string | null;
  asks: boolean;
  /** Mark as read and the row's menu. */
  buttons: React.ReactNode;
  asked: (text: string) => React.ReactNode;
  onOpen: (item: AttentionItem) => void;
}) {
  const [open, setOpen] = useFold(`update:${item.key}`, 'open');
  const summary = attentionSummary(item, viewerLogin);
  const text = updateText(item, summary);
  const said = summary.detail?.kind === 'quote' || summary.detail?.kind === 'text' ? summary.detail : null;
  const file = said?.kind === 'quote' ? said.file : null;
  return (
    <div role="listitem" className={`home-updates__row${open ? ' is-open' : ''}${marked ? ' is-marked' : ''}`} data-row={item.key}>
      <div className="home-updates__line">
        <Where item={item} />
        {asks && <span className="home-updates__ask">{summary.tag.label}</span>}
        <button type="button" className="home-updates__text" title={text} aria-expanded={open} onClick={() => setOpen(!open)}>{text}</button>
        <CardAge at={happened(item)} />
        {buttons}
      </div>
      {open && (
        <div className="home-updates__opened">
          {said !== null && <p className="home-updates__quote">{said.kind === 'quote' ? `“${said.text}”` : said.text}</p>}
          {file !== null && <span className="home-updates__path" title={file}>{file}</span>}
          <div className="home-updates__actions">
            <Button variant="ghost" size="sm" type="button" className="upfront-button" onClick={() => onOpen(item)}>Open<ArrowUpRight size={14} aria-hidden="true" /></Button>
            {asked(said === null ? text : `${text}: ${said.text}`)}
          </div>
        </div>
      )}
    </div>
  );
}

/** When the update itself happened, which a pull request's or ticket's latest event says; otherwise when the item last moved. */
export const happened = (item: AttentionItem): string => item.pr?.latestActivity?.timestamp ?? item.jira?.latestActivity?.at ?? attentionTime(item);

type Menu = { item: AttentionItem; anchor: DOMRect };
type Choice = { id: string; label: string; icon: React.ReactNode; run: () => void };

/**
 * Updates: what moved on the items that involve you, newest news since your last visit first, and until issues reach Decide, what asks
 * something of you first, with what it asks. The first shows in full; each opens its item, asks about it, or is pinned, snoozed or started
 * from its menu. Mark as read clears one, Mark all read all of them, with the marks Needs attention used, five seconds after the click. What
 * is marked keeps its place until then, and while a hand is at work in the list, so the next update never comes up under it.
 */
export default function UpdatesCard({ attention, missing, skip, viewerLogin, marking, finished, onMark, onOpen, onStart }: {
  attention: readonly AttentionItem[];
  /** It is still being read, or could not be, which the page says itself. */
  missing?: 'reading' | 'unread';
  /** What the window lists elsewhere, such as the user's own work. */
  skip: (item: AttentionItem) => boolean;
  viewerLogin: string | null;
  /** What marks each update as read or puts it off, by its key, and how many it does that to. */
  marking: ReadonlyMap<string, { acting: Acting; all: number }>;
  /** What was finished in the last day, folded last. */
  finished?: ReactNode;
  onMark: (items: readonly AttentionItem[], words: HoldWords, run: () => Promise<void>) => void;
  onOpen: (item: AttentionItem) => void;
  onStart?: (item: AttentionItem) => void;
}) {
  const handled = useHandled();
  const clock = useSnoozeClock(handled);
  const reminders = useSnoozedAttention([...attention], handled, Math.max(clock, Date.now()));
  const directories = useTeams().directories;
  const since = useLookedSince('home');
  const pinned = usePinnedItems();
  const [shown, setShown] = useState(SHOWN);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [approvedOpen, setApprovedOpen] = useState(false);
  const ask = useCardAsk({ id: 'updates', itemRef: 'updates', visible: 'updates', agents: [],
    about: 'these updates' });
  const { items: listed, more, approved } = useMemo(() => {
    const at = Math.max(clock, Date.now());
    const team = { directories: directories ?? [], viewerLogin };
    const live = visibleAttention(reminders, handled, at).filter(item => !skip(item));
    const cards = attentionCards(live, 'all', shown + 2, team, at, since);
    // Until issues and tickets reach Decide, what asks something of the user comes first.
    const asks = (item: AttentionItem) => attentionRank(item, team.directories, viewerLogin) === 1;
    const ordered = [...cards.filter(asks), ...cards.filter(item => !asks(item))];
    return { items: ordered.slice(0, shown + 1), more: ordered.length > shown + 1,
      approved: approvedPullRequestCards(reminders, handled, viewerLogin, at).filter(item => !skip(item)) };
  }, [clock, directories, viewerLogin, reminders, handled, skip, shown, since]);
  const marks = [...marking.values()], waits = marks.some(({ acting }) => acting.phase !== 'done');
  const list = useRef<HTMLDivElement>(null);
  const [{ items }] = useStillRows(list, [{ id: 'updates', items: listed }], { keyOf: item => item.key, hold: waits || menu !== null || undefined });
  useListMotion(list);
  /** An update's mark; one that ran says so only on the row that has not left yet. */
  const markOf = (item: AttentionItem) => {
    const mark = marking.get(item.key);
    return mark?.acting.phase === 'done' && listed.some(({ key }) => key === item.key) ? undefined : mark;
  };
  const unread = items.filter(item => markOf(item) === undefined);
  const whole = marks.find(({ acting, all }) => all > 1 && acting.phase !== 'done');
  const fresh = items.some(item => attentionIsNew(item, since));
  const fresher = items.filter(item => attentionIsNew(item, since)).length;
  const [lead, ...rest] = items;

  const choices = (item: AttentionItem): Choice[] => {
    const target = pinTarget(item);
    const reference = item.reference ?? `#${item.number}`;
    const isPinned = pinned.some(each => each.key === item.key);
    return [
      ...target === null ? [] : [{ id: 'pin', label: isPinned ? 'Unpin from the sidebar' : 'Pin to the sidebar', icon: <Pin size={14} aria-hidden="true" />,
        run: () => setPinned({ key: item.key, title: item.title, reference, target }, !isPinned) }],
      ...SNOOZE_OPTIONS.map(option => ({ id: `snooze:${option.id}`, label: `Snooze ${SNOOZE_WORDS[option.id]}`, icon: option.icon, run: () => {
        const entry = handledEntry(item, 'snooze', snoozeUntil(option.id, Date.now()), option.label.toLowerCase());
        mark([item], { pending: `Snoozing ${SNOOZE_WORDS[option.id]}`, done: `Snoozed ${SNOOZE_WORDS[option.id]}`, icon: AlarmClock, tone: 'muted' }, () => entry);
      } })),
      ...onStart !== undefined && startsDevelopment(item) ? [{ id: 'start', label: 'Start development', icon: <Play size={14} aria-hidden="true" />, run: () => onStart(item) }] : [],
    ];
  };
  const menuButton = (item: AttentionItem) => (
    <Button variant="ghost" size="icon-sm" type="button" aria-label="More for this update" title="More" aria-haspopup="menu" aria-expanded={menu?.item.key === item.key}
      onClick={event => setMenu(menu?.item.key === item.key ? null : { item, anchor: event.currentTarget.getBoundingClientRect() })}>
      <Ellipsis size={16} aria-hidden="true" />
    </Button>
  );
  const asked = (text: string) => ask.quote === undefined ? null : <AskLine label="Ask about this update" onAsk={() => ask.quote?.(text)} />;
  // The marks as they are when the hold ends, so another mark made meanwhile is kept.
  const mark = (marked: readonly AttentionItem[], words: HoldWords, entryOf: (item: AttentionItem) => HandledEntry) =>
    onMark(marked, words, async () => saveHandled({ ...loadHandled(), ...Object.fromEntries(marked.map(item => [item.key, entryOf(item)])) }));
  const markRead = (marked: readonly AttentionItem[]) => {
    const many = marked.length === 1 ? '' : `${marked.length} `;
    mark(marked, { pending: `Marking ${many}as read`, done: `Marked ${many}as read`, icon: CheckCheck, tone: 'muted' }, item => handledEntry(item, 'ack', null, 'acknowledged'));
  };
  /** Its two buttons, or in their place what marks it, so nothing in the row moves. */
  const buttons = (item: AttentionItem) => {
    const marked = markOf(item);
    if (marked === undefined) return <span className="home-updates__marks">
      <Button variant="ghost" size="icon-sm" type="button" aria-label="Mark as read" title="Mark as read" onClick={() => markRead([item])}>
        <Check size={16} aria-hidden="true" />
      </Button>
      {menuButton(item)}
    </span>;
    const { acting, all } = marked;
    return <span className="home-updates__marks" role="status" aria-label={acting.label}>{acting.phase === 'done' || all > 1 ? <Check size={16} aria-hidden="true" />
      : <Button variant="ghost" size="sm" type="button" className="mw-step" data-phase={acting.phase} aria-label="Undo" title="Keep it here" onClick={acting.onUndo}><StepNow key={acting.at} acting={acting} /></Button>}</span>;
  };

  const leadSummary = lead === undefined ? null : attentionSummary(lead, viewerLogin);
  const leadText = lead === undefined || leadSummary === null ? '' : updateText(lead, leadSummary);
  const said = leadSummary?.detail?.kind === 'quote' || leadSummary?.detail?.kind === 'text' ? leadSummary.detail : null;
  const file = said?.kind === 'quote' ? said.file : null;
  return (
    <article className={`home-updates${ask.active ? ' is-asking' : ''}`} aria-label="Updates">
      <CardHead kind={{ label: 'Updates', icon: Bell }} lead={lead !== undefined && <>
        <span className="home-updates__since">{fresh ? 'Since your last visit' : 'Nothing new since your last visit'}</span>
        {fresher > 0 && <span className="home-updates__new" title={`${fresher} new since your last visit`}>{fresher} new</span>}
      </>}
        meta={ask.back ?? (whole !== undefined ? <span className="card-acting" role="status"><HoldSign acting={whole.acting} /></span>
          : unread.length > 0 && <Button variant="ghost" size="sm" type="button" className="upfront-button" onClick={() => markRead(unread)}>
            <CheckCheck size={14} aria-hidden="true" />Mark all read</Button>)} />
      {ask.active ? <div className="home-updates__talk">{ask.thread}</div> : (
        <div className="home-updates__body" ref={list}>
          {lead === undefined || leadSummary === null ? missing === 'reading' ? <Loading className="p-0">Loading updates…</Loading> : missing === undefined && <div className="upfront-note" role="status">No updates right now.</div> : <>
          <div key={lead.key} className={`home-updates__lead${markOf(lead) === undefined ? '' : ' is-marked'}`} data-row={lead.key}>
            {leadSummary.actor !== null ? <Avatar login={leadSummary.actor.name} avatarUrl={leadSummary.actor.avatarUrl} size={28} />
              : <span className="home-updates__icon"><SourceIcon source={attentionSource(lead)} size={16} /></span>}
            <div className="home-updates__said">
              <Where item={lead} />
              {asksYou(lead, viewerLogin, directories ?? []) && <span className="home-updates__ask">{leadSummary.tag.label}</span>}
              <button type="button" className="home-updates__title" title={leadText} onClick={() => onOpen(lead)}>{leadText}</button>
              {said !== null && <p className="home-updates__quote">{said.kind === 'quote' ? `“${said.text}”` : said.text}</p>}
              {file !== null && (
                <button type="button" className="home-updates__file" title={file} onClick={() => onOpen(lead)}>{file.slice(file.lastIndexOf('/') + 1)}</button>
              )}
            </div>
            <CardAge at={happened(lead)} />
            {asked(said === null ? leadText : `${leadText}: ${said.text}`)}
            {buttons(lead)}
          </div>
          <div className="home-updates__list" role="list" aria-label="More updates">
            {rest.map(item => <UpdateRow key={item.key} item={item} marked={markOf(item) !== undefined} viewerLogin={viewerLogin} asks={asksYou(item, viewerLogin, directories ?? [])}
              buttons={buttons(item)} asked={asked} onOpen={onOpen} />)}
          </div>
          </>}
          <div className="home-updates__rest" data-row="rest">{approved.length > 0 && <>
            <button type="button" className="home-updates__approved" aria-expanded={approvedOpen} onClick={() => setApprovedOpen(open => !open)}
              title="Pull requests you approved that wait to merge">
              <span>Approved by me</span><span className="home-updates__count">{approved.length}</span><span className="upfront__spacer" />
              {approvedOpen ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
            </button>
            {approvedOpen && <div className="item-list" role="list" aria-label="Approved by me, waiting to merge">
              {approved.map(item => <ApprovedRow key={item.key} item={item} onOpen={() => onOpen(item)} />)}
            </div>}
          </>}
          {finished}</div>
        </div>
      )}
      {!ask.active && ask.line}
      {!ask.active && more && (
        <footer className="home-updates__foot">
          <Button variant="ghost" size="sm" type="button" onClick={() => setShown(count => count + MORE)}>Older updates</Button>
        </footer>
      )}
      {menu !== null && (
        <ChoiceMenu anchor={menu.anchor} label="This update" options={choices(menu.item)} onClose={() => setMenu(null)}
          onPick={choice => { setMenu(null); choice.run(); }} />
      )}
    </article>
  );
}

/** Whether an update asks something of the user, which leads with what it asks. */
function asksYou(item: AttentionItem, viewerLogin: string | null, directories: Parameters<typeof attentionRank>[1]): boolean {
  return attentionRank(item, directories, viewerLogin) === 1;
}
