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
import { CodeXml, History, MessageSquare, Search } from 'lucide-react';
import { PageIcon } from '../BrowserTiles';
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import '../css/recent.css';
import { relativeTime } from '@shifting/ui/relativeTime';
import { Failure, Spinner, useWaiting } from '@shifting/ui/slate';
import { findPages, foundKey, foundRows, useAnswer, useWork, type Found, type FoundRow, type GoMatch, type PageMatch } from '../search/everything';
import type { RailPlace } from '../RailPlaces';
import { findPlaces, type PlaceMatch } from '../search/places';
import { moveTab } from '../tabNavigation';
import type { Bookmark, InAppBrowserTab, RecentChangeDto, RecentRowDto, RecentWebPage, RecentWordHitDto, WorkspaceDto } from '../types';
import { copied } from '../said';
import { keptWords } from '../useFolds';
import { useModalDialog } from '../useModalDialog';
import { host } from '../webAddress';
import { groupForPalette, highlightParts, isoDay, rememberSearch, rowMarkdown } from './model';
import { WorkIcon, workState } from './WorkIcon';

type Mode = 'items' | 'words';
type Scope = 'ALL' | RecentWordHitDto['kind'];

const PAGE_LIMIT = 5;
// The backend's cap. Scope counts come from this one fetch, so they top out here.
const WORD_LIMIT = 50;
const NO_HITS: RecentWordHitDto[] = [];
const SEARCHES_KEY = 'shifting.recent.searches';

const SCOPES: Array<[Scope, string]> = [
  ['ALL', 'All'],
  ['COMMENT', 'Comments'],
  ['REVIEW_BODY', 'Reviews'],
  ['TASK_PROMPT', 'Task prompts'],
  ['DRAFT', 'Drafts'],
];

const findWords = (text: string) => window.bridge.searchRecentWords(text, WORD_LIMIT);

/**
 * Scrolls the pull-request view to the comment the user last wrote in. The
 * detail loads asynchronously after it zooms in, so this waits for the node
 * rather than threading a focus prop through the whole detail tree.
 */
export function scrollToWrittenText(textId: string | null) {
  const remoteId = textId?.match(/(\d+)$/)?.[1];
  if (!remoteId) return;
  const deadline = Date.now() + 4000;
  const attempt = () => {
    // The zoomed pull request can sit over a page showing the same one; the top layer comes last. A page kept ready behind it is hidden.
    const anchor = [...document.querySelectorAll(`#pr-activity-${remoteId}`)].filter(each => each.checkVisibility()).at(-1);
    if (anchor) {
      anchor.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (Date.now() < deadline) window.setTimeout(attempt, 150);
  };
  window.setTimeout(attempt, 150);
}

/** ⌘K: searches places, work, web pages and Google in one list, or what you wrote. */
export default function RecentPalette({ tabs, places, onOpenPlace, onClose, onOpenRow, onOpenPage, onOpenWordHit }: {
  tabs: InAppBrowserTab[];
  /** The column's places, which a name typed here opens too. */
  places: RailPlace[];
  onOpenPlace: (place: PlaceMatch) => void;
  onClose: () => void;
  onOpenRow: (row: RecentRowDto) => void;
  onOpenPage: (page: PageMatch | GoMatch) => void;
  onOpenWordHit: (hit: RecentWordHitDto) => void;
}) {
  const panelId = useId();
  const [mode, setMode] = useState<Mode>('items');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('ALL');
  const [history, setHistory] = useState<RecentWebPage[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceDto[]>([]);
  const [changes, setChanges] = useState<Record<string, RecentChangeDto>>({});
  const [searches] = useState(() => keptWords(SEARCHES_KEY));
  const [searchCounts, setSearchCounts] = useState<Record<string, number>>({});
  // The row's own key, since results arrive one after another and move the rows below them; null is the first row.
  const [activeKey, setActiveKey] = useState<string | null>(null);
  /** Return was pressed before the answer was in, and nothing else since. */
  const entered = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const text = query.trim();
  const searching = text !== '';
  const idle = mode === 'words' && !searching;
  const work = useWork(mode === 'items' ? text : null);
  const words = useAnswer(mode === 'words' && searching ? text : null, findWords);
  const { answered, error, ready, again } = mode === 'items' ? work : words;
  const hits = words.found ?? NO_HITS;

  useEffect(() => {
    window.bridge.fetchRecentChanges()
      .then(list => setChanges(Object.fromEntries(list.map(change => [change.itemKey, change]))))
      // The dots are the one signal that leans on a provider refresh having
      // happened. Losing them must never blank the stream.
      .catch(() => setChanges({}));
    window.bridge.getRecentWebPages().then(setHistory).catch(() => {});
    window.bridge.listBookmarks().then(list => setBookmarks(list.items)).catch(() => {});
    window.bridge.listWorkspaces().then(setWorkspaces).catch(() => {});
  }, []);

  const mark = (key: string | null) => { entered.current = false; setActiveKey(key); };
  useEffect(() => mark(null), [mode, query, scope]);

  // Counts are re-run rather than stored, so a remembered search never shows a stale number.
  useEffect(() => {
    if (!idle || searches.length === 0) return;
    let live = true;
    void Promise.all(searches.map(text => findWords(text).then(found => [text, found.length] as const)))
      .then(entries => { if (live) setSearchCounts(Object.fromEntries(entries)); })
      .catch(() => {});
    return () => { live = false; };
  }, [idle, searches]);

  const today = isoDay(new Date());

  const itemRows = useMemo((): FoundRow[] => {
    // A private page leaves no trace outside itself.
    const open = tabs.filter(tab => tab.url && !tab.private);
    if (searching) {
      return foundRows(text, work.rows, findPages(text, { tabs: open, history, bookmarks }, { open: PAGE_LIMIT, marks: PAGE_LIMIT, visits: PAGE_LIMIT }).slice(0, PAGE_LIMIT),
        findPlaces(text, places, workspaces));
    }
    return [...groupForPalette(work.rows, row => row.touchedAt, today).map(({ group, item }) => ({ group: group as string, item: { kind: 'work', row: item } as Found })),
      ...open.map(tab => ({ group: 'Open pages', item: { kind: 'page', tab } as Found }))]
      .map(({ group, item }, index, all) => ({ heading: all[index - 1]?.group === group ? null : group, item }));
  }, [work.rows, tabs, history, bookmarks, searching, text, today, places, workspaces]);

  // Before you type, the answer to the last search is still held; it must not be openable.
  const wordEntries = useMemo(
    () => (searching ? groupForPalette(scope === 'ALL' ? hits : hits.filter(hit => hit.kind === scope), hit => hit.writtenAt, today) : []),
    [hits, scope, searching, today],
  );

  const keys = mode === 'items' ? itemRows.map(({ item }) => foundKey(item)) : wordEntries.map(({ item }) => item.id);
  const count = keys.length;
  const marked = activeKey === null ? 0 : keys.indexOf(activeKey);
  const active = Math.max(0, marked);

  useEffect(() => {
    listRef.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [active, count]);

  const copy = useCallback((value: string) => {
    void copied(value, /^https?:\/\//.test(value) ? 'Link copied' : 'Text copied');
    onClose();
  }, [onClose]);

  const remember = () => {
    try {
      window.localStorage.setItem(SEARCHES_KEY, JSON.stringify(rememberSearch(searches, query)));
    } catch {
      // Recent searches are a convenience; a blocked store just leaves the list as it was.
    }
  };
  const openHit = (hit: RecentWordHitDto) => {
    remember();
    onOpenWordHit(hit);
  };
  const copyHit = (hit: RecentWordHitDto) => {
    remember();
    copy(hit.body);
  };

  const openFound = (item: Found) => item.kind === 'place' ? onOpenPlace(item) : item.kind === 'work' ? onOpenRow(item.row) : onOpenPage(item);
  const openMarked = () => {
    const item = itemRows[active]?.item, hit = wordEntries[active]?.item;
    if (mode === 'items' && item !== undefined) openFound(item);
    if (mode === 'words' && hit !== undefined) openHit(hit);
  };
  // The Return that came first opens what the answer puts first, or what was marked and is still there. It never sends its words to Google.
  useEffect(() => {
    if (!entered.current || !ready) return;
    entered.current = false;
    const first = mode === 'items' ? itemRows[active]?.item : undefined;
    if (marked >= 0 && !(first?.kind === 'go' && first.search)) openMarked();
  });

  const dialog = useModalDialog();
  const handleKey = (event: React.KeyboardEvent) => {
    // Return and the arrows pick a word while an input method is composing.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || (event.key === 'n' && event.ctrlKey)) {
      event.preventDefault();
      mark(keys[(active + 1) % count] ?? null);
      return;
    }
    if (event.key === 'ArrowUp' || (event.key === 'p' && event.ctrlKey)) {
      event.preventDefault();
      mark(keys[(active - 1 + count) % count] ?? null);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (ready) openMarked();
      else entered.current = true;
      return;
    }
    if (!event.metaKey || event.key.toLowerCase() !== 'c') return;

    if (mode === 'items') {
      const item = itemRows[active]?.item;
      if (!item || item.kind === 'place') return;
      // The copy paths never navigate: the usual errand is getting the text
      // back without losing your place.
      event.preventDefault();
      copy(item.kind !== 'work' ? pageUrl(item)
        : event.shiftKey ? item.row.snippet ?? rowMarkdown(item.row) : item.row.htmlUrl ?? rowMarkdown(item.row));
      return;
    }
    const hit = wordEntries[active]?.item;
    if (!hit) return;
    event.preventDefault();
    copyHit(hit);
  };

  const activeHit = mode === 'words' ? wordEntries[active]?.item : undefined;
  const scopeCount = (key: Scope): number => (key === 'ALL' ? hits.length : hits.filter(hit => hit.kind === key).length);

  return (
    <dialog ref={dialog} className="rc-palette" onCancel={event => { event.preventDefault(); onClose(); }} onMouseDown={event => {
      if (event.target === event.currentTarget) onClose();
    }} role="dialog" aria-label="Search" aria-modal="true">
        <div className="rc-palette__head">
          <SearchMark key={query} waiting={!ready && !idle} />
          <input
            className="rc-palette__input"
            value={query}
            placeholder={mode === 'items' ? 'Search work, places and web pages…' : 'Search what you wrote…'}
            aria-label={mode === 'items' ? 'Search work, places and web pages' : 'Search your own words'}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={handleKey}
          />
          <span data-tabs="choice" role="tablist" aria-label="Search mode" onKeyDown={moveTab}>
            {([['items', 'Items'], ['words', 'Words']] as const).map(([key, label]) => (
              <button key={key} type="button" role="tab" id={`${panelId}-${key}`} aria-controls={panelId} aria-selected={mode === key}
                tabIndex={mode === key ? 0 : -1} onClick={() => setMode(key)}>{label}</button>
            ))}
          </span>
        </div>
        {mode === 'words' && (
          <div className="rc-scopes" data-tabs="page" data-size="sm" role="group" aria-label="What to search">
            {SCOPES.map(([key, label]) => {
              const found = searching ? scopeCount(key) : 0;
              return (
                <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)}>
                  {label}
                  {found > 0 && <span className="rc-scope__count">{found === WORD_LIMIT ? `${found}+` : found}</span>}
                </button>
              );
            })}
          </div>
        )}
        <div className="rc-palette__list" ref={listRef} id={panelId} role="tabpanel" aria-labelledby={`${panelId}-${mode}`}>
          {error !== null && !idle && <Failure line title={mode === 'words' ? 'Couldn’t search what you wrote' : answered === '' ? 'Couldn’t load your recent work' : 'Couldn’t search your work'} why={error} onRetry={again} />}
          {mode === 'items' && itemRows.map(({ heading, item }, index) => {
            const shared = { active: index === active, onHover: () => mark(keys[index]), onOpen: () => openFound(item) };
            return (
              <Fragment key={keys[index]}>
                {heading && <div className="rc-group">{heading}</div>}
                {item.kind === 'place' ? <PlaceRow place={item} {...shared} /> : item.kind === 'work' ? <ItemRow row={item.row} change={changes[item.row.itemKey]} {...shared} />
                  : item.kind === 'go' ? <GoRow go={item} text={text} {...shared} />
                  : <PageRow page={item} {...shared} />}
              </Fragment>
            );
          })}
          {mode === 'words' && wordEntries.map(({ group, item: hit }, index) => (
            <Fragment key={hit.id}>
              {wordEntries[index - 1]?.group !== group && <div className="rc-group">{group}</div>}
              <WordRow hit={hit} active={index === active} onHover={() => mark(hit.id)} onOpen={() => openHit(hit)} />
            </Fragment>
          ))}
          {idle && searches.length > 0 && (
            <>
              <div className="rc-group">Recent searches</div>
              {searches.map(text => (
                <button key={text} type="button" className="rc-item is-search" onClick={() => setQuery(text)}>
                  <History className="rc-glyph" size={14} aria-hidden="true" />
                  <span className="rc-item__title">{text}</span>
                  <span className="rc-item__end">{matchCount(searchCounts[text])}</span>
                </button>
              ))}
            </>
          )}
          {idle && <div className="rc-palette__hint">Searches the comments, reviews and task prompts you wrote in the last two weeks.</div>}
          {answered !== null && error === null && !idle && count === 0 && (
            <div className="rc-palette__empty">
              {mode === 'words' ? `Nothing you wrote matches “${answered}”` : answered === '' ? 'Nothing touched in the last two weeks.' : `Nothing matches “${answered}”`}
            </div>
          )}
        </div>
        <div className="rc-palette__foot">
          <span>↑↓ Navigate</span>
          <span>↵ {mode === 'items' ? 'Open' : activeHit?.kind === 'TASK_PROMPT' ? 'Open task' : 'Jump to comment'}</span>
          <span>⌘C Copy</span>
          <span>⇥ ←→ Mode</span>
          <span>{mode === 'words' && searching ? `${count} ${count === 1 ? 'result' : 'results'}` : 'esc Close'}</span>
        </div>
    </dialog>
  );
}

/** The glass, and the spinner in its place when the answer to the last letter typed takes a while. */
function SearchMark({ waiting }: { waiting: boolean }) {
  return <span className="rc-palette__mark">{useWaiting(waiting, 300) ? <Spinner size={14} label="Searching" /> : <Search size={16} aria-hidden="true" />}</span>;
}

function pageUrl(item: PageMatch | GoMatch): string {
  return item.kind === 'page' ? item.tab.url : item.kind === 'mark' ? item.bookmark.url ?? '' : item.kind === 'visit' ? item.page.url : item.url;
}

function matchCount(found: number | undefined): string {
  if (!found) return '';
  if (found >= WORD_LIMIT) return `${WORD_LIMIT}+ matches`;
  return found === 1 ? '1 match' : `${found} matches`;
}

/** Joins the present parts of a metadata line with dim separators. */
function withSeparators(parts: ReactNode[]): ReactNode[] {
  return parts.filter(Boolean).flatMap((part, index) => (index === 0 ? [part] : [<span key={`sep-${index}`} className="rc-row__sep">·</span>, part]));
}

/** `used` is when ⌃Tab's list last had it on screen, in place of the row's own time. */
type RowProps = { active: boolean; onHover: () => void; onOpen: () => void; used?: string };

export function ItemRow({ row, change, active, onHover, onOpen, used }: RowProps & { row: RecentRowDto; change: RecentChangeDto | undefined }) {
  const state = workState(row);
  const flagged = Boolean(change?.moved || change?.wantsYou);
  const activity = change?.moved && change.summary
    ? change.summary.replace(' since you read it', '')
    : change?.wantsYou ? 'Review requested' : row.reasonLabel;
  const source = row.type === 'JIRA' ? row.subtitle : row.repo;
  return (
    <button type="button" className={`rc-item${active ? ' is-active' : ''}`}
      onFocus={onHover} onMouseMove={onHover} onClick={onOpen}>
      <WorkIcon row={row} />
      <span className="rc-item__body">
        <span className="rc-item__title">{row.title}</span>
        <span className="rc-item__meta">
          {withSeparators([
            source && <span key="source" className="rc-item__source">{source}</span>,
            row.number !== null && <span key="number">#{row.number}</span>,
            state && <span key="state" className={`agt-pr-icon is-${state.state}`}>{state.label}</span>,
            activity && activity !== state?.label && <span key="activity" className={flagged ? 'rc-changed' : undefined}>{activity}</span>,
          ])}
        </span>
      </span>
      <span className="rc-item__end">
        {flagged && <span className="rc-dot is-moved" role="img" aria-label="New since you read it" />}
        <span className="rc-item__time">{used ?? relativeTime(row.touchedAt, { suffix: false })}</span>
      </span>
    </button>
  );
}

export function PageRow({ page, active, onHover, onOpen, used }: RowProps & { page: PageMatch }) {
  const url = pageUrl(page);
  const title = page.kind === 'page' ? page.tab.name ?? page.tab.title : page.kind === 'mark' ? page.bookmark.title : page.page.title;
  const icon = page.kind === 'page' ? page.tab : page.kind === 'mark' ? { favicon: page.bookmark.favicon ?? null, url } : page.page;
  return (
    <button type="button" className={`rc-item${active ? ' is-active' : ''}`} title={url}
      onFocus={onHover} onMouseMove={onHover} onClick={onOpen}>
      <PageIcon tab={icon} />
      <span className="rc-item__body">
        <span className="rc-item__title">{title || url}</span>
        <span className="rc-item__meta">
          {withSeparators([
            <span key="source" className="rc-item__source">{host(url, true)}</span>,
            page.kind !== 'visit' && <span key="kind">{page.kind === 'mark' ? 'Bookmark' : page.tab.private ? 'Private page' : 'Open page'}</span>,
          ])}
        </span>
      </span>
      <span className="rc-item__end">
        {(used !== undefined || page.kind === 'visit') && <span className="rc-item__time">{used ?? (page.kind === 'visit' && relativeTime(page.page.visitedAt, { suffix: false }))}</span>}
      </span>
    </button>
  );
}

function PlaceRow({ place, active, onHover, onOpen }: RowProps & { place: PlaceMatch }) {
  return (
    <button type="button" className={`rc-item is-search${active ? ' is-active' : ''}`} onFocus={onHover} onMouseMove={onHover} onClick={onOpen}>
      <span className="rc-item__place">{place.icon}</span>
      <span className="rc-item__title">{place.label}</span>
      <span className="rc-item__end">{place.note}</span>
    </button>
  );
}

function GoRow({ go, text, active, onHover, onOpen }: RowProps & { go: GoMatch; text: string }) {
  return (
    <button type="button" className={`rc-item is-search${active ? ' is-active' : ''}`} onFocus={onHover} onMouseMove={onHover} onClick={onOpen}>
      <Search className="rc-glyph" size={14} aria-hidden="true" />
      <span className="rc-item__title">{go.search ? `Search Google for “${text}”` : `Go to ${host(go.url, true)}`}</span>
      <span className="rc-item__end" />
    </button>
  );
}

function WordRow({ hit, active, onHover, onOpen }: RowProps & { hit: RecentWordHitDto }) {
  const Icon = hit.kind === 'TASK_PROMPT' ? CodeXml : MessageSquare;
  const where = hit.title ?? hit.repo;
  return (
    <button type="button" className={`rc-item${active ? ' is-active' : ''}`}
      onFocus={onHover} onMouseMove={onHover} onClick={onOpen}>
      <Icon className="rc-glyph" size={16} aria-hidden="true" />
      <span className="rc-item__body">
        <span className="rc-word__sentence">
          {highlightParts(hit.sentence, hit.highlights).map((part, index) => (
            part.match ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>
          ))}
        </span>
        <span className="rc-item__meta">
          {withSeparators([
            hit.neverPosted
              ? <span key="kind" className="rc-badge is-amber">Never posted</span>
              : <span key="kind" className="rc-item__source">{hit.kindLabel.charAt(0).toUpperCase() + hit.kindLabel.slice(1)}</span>,
            hit.number !== null && <span key="number">#{hit.number}</span>,
            where && <span key="where">{where}</span>,
          ])}
        </span>
      </span>
      <span className="rc-item__end">
        <span className="rc-item__time">{relativeTime(hit.writtenAt, { suffix: false })}</span>
      </span>
    </button>
  );
}
