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
import { spendKey } from '@shifting/ui/usePopoverDismiss';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { SuggestionList, suggest, type Suggestion } from './AddressSuggestions';
import { foundKey, pullShortcut, useWork } from './search/everything';
import type { Bookmark, InAppBrowserTab, RecentRowDto, RecentWebPage } from './types';
import { readAddress, typedWebAddress } from './webAddress';

type Props = {
  url?: string;
  newPage: boolean;
  placeholder?: string;
  onNavigate: (url: string) => Promise<void>;
  /** Offers open pages, history and stored work while typing; picking an open page shows it, and work opens in Shifting. */
  pages?: { tabs: InAppBrowserTab[]; currentId: string; onSelect: (id: string) => void; onOpenWork: (row: RecentRowDto) => void };
  /** Says when suggestions cover what's under the field, so the browser can picture the page. */
  onSuggesting?: (open: boolean) => void;
  /** Small buttons at the end of the field, such as the zoom level; hidden while an address is typed. */
  children?: ReactNode;
  /** The site button at the start of the field. */
  lead?: ReactNode;
};

export default function WebAddressForm({ url = '', newPage, placeholder = 'Search Google or enter a web address', onNavigate, pages, onSuggesting, children, lead }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const listId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [focused, setFocused] = useState(false);
  const [history, setHistory] = useState<RecentWebPage[] | null>(null);
  const [marks, setMarks] = useState<Bookmark[] | null>(null);
  // The row's own key, since work arrives after the pages and moves the rows below it.
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const tabId = pages?.currentId;
  useEffect(() => {
    if (newPage) input.current?.select();
  }, [newPage]);
  useEffect(() => window.bridge.onInAppBrowserAddress?.(id => {
    if (id !== tabId) return;
    spendKey();
    input.current?.select();
  }), [tabId]);

  // The tools beside the address change with the page (zoom, key, star, a blocked pop-up), so the text stops where they start.
  const extras = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState(0);
  const hasExtras = draft === null && Boolean(children);
  useEffect(() => {
    const node = extras.current;
    if (!hasExtras || !node) {
      setRoom(0);
      return;
    }
    const observer = new ResizeObserver(() => setRoom(node.getBoundingClientRect().width));
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasExtras]);

  useEffect(() => {
    // Redirects update the address, but must not replace text being edited.
    if (document.activeElement !== input.current) setDraft(null);
  }, [url]);

  const typing = pages !== undefined && focused && draft !== null && draft.trim() !== '' && draft !== url;
  // owner/repo#12 names one pull request already.
  const work = useWork(typing && !pullShortcut(draft) ? draft.trim() : null);
  const items = typing ? suggest(draft, { tabs: pages.tabs, history: history ?? [], bookmarks: marks ?? [] }, pages.currentId, work.rows) : [];
  const showing = items.length > 0;
  // -1 is the typed text itself.
  const active = activeKey === null ? -1 : items.findIndex(item => suggestionKey(item) === activeKey);
  useEffect(() => {
    if (!typing || history !== null) return;
    let current = true;
    window.bridge.getRecentWebPages().catch((): RecentWebPage[] => []).then(next => { if (current) setHistory(next); });
    return () => { current = false; };
  }, [typing, history]);
  useEffect(() => {
    if (!typing || marks !== null) return;
    let current = true;
    window.bridge.listBookmarks().then(next => next.items, (): Bookmark[] => []).then(next => { if (current) setMarks(next); });
    return () => { current = false; };
  }, [typing, marks]);
  useEffect(() => { onSuggesting?.(showing); }, [showing, onSuggesting]);
  useEffect(() => () => { onSuggesting?.(false); }, [onSuggesting]);
  useEffect(() => setActiveKey(null), [draft]);

  async function open(target: string) {
    if (opening) return;
    setError(null);
    try {
      setDraft(target);
      input.current?.blur();
      setOpening(true);
      await onNavigate(target);
      setDraft(current => current === target ? null : current);
    }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to open this web page.');
    }
    finally {
      setOpening(false);
    }
  }

  function pick(item: Suggestion) {
    if (item.kind === 'page') {
      setDraft(null);
      input.current?.blur();
      pages?.onSelect(item.tab.id);
    }
    // A pull request opens on Shifting's page, which the browser hands to the app.
    else if (item.kind === 'pull') {
      setDraft(null);
      input.current?.blur();
      void window.bridge.openInAppBrowser(item.url).catch(cause => setError(cause instanceof Error ? cause.message : 'Unable to open this pull request.'));
    }
    else if (item.kind === 'work') {
      setDraft(null);
      input.current?.blur();
      pages?.onOpenWork(item.row);
    }
    else void open(item.kind === 'visit' ? item.page.url : item.kind === 'mark' ? item.bookmark.url ?? '' : item.url);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (showing && active >= 0) return pick(items[active]);
    const pull = pullShortcut(draft ?? '');
    if (pull) return pick(pull);
    try { await open(typedWebAddress(draft ?? url)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to open this web page.'); }
  }

  // At rest the site leads; in use the field has its own whole address.
  const read = !focused && draft === null ? readAddress(url) : null;
  return (
    <div className="web-address">
      <form className={`web-address__form${read === null ? '' : ' is-read'}`} onSubmit={event => { void submit(event); }} aria-label="Open web page">
        {lead && <span className="web-address__lead">{lead}</span>}
        <input
          ref={input}
          data-main-composer=""
          className="sh-input web-address__input"
          style={room ? { paddingRight: room + 8 } : undefined}
          aria-label="Web address"
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          aria-autocomplete={pages ? 'list' : undefined}
          aria-controls={showing ? listId : undefined}
          aria-expanded={pages ? showing : undefined}
          aria-activedescendant={showing && active >= 0 ? `${listId}-${active}` : undefined}
          role={pages ? 'combobox' : undefined}
          type="text"
          inputMode="url"
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          value={draft ?? url}
          onFocus={event => { setFocused(true); event.currentTarget.select(); }}
          onBlur={() => setFocused(false)}
          onChange={event => { setDraft(event.target.value); setError(null); setFocused(true); }}
          onKeyDown={event => {
            if (showing && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              // The arrows cycle through the typed text and the suggestions.
              const next = event.key === 'ArrowDown' ? (active + 1 >= items.length ? -1 : active + 1) : (active - 1 < -1 ? items.length - 1 : active - 1);
              setActiveKey(next < 0 ? null : suggestionKey(items[next]));
              return;
            }
            if (event.key !== 'Escape') return;
            if (event.nativeEvent.isComposing) { event.stopPropagation(); return; }
            // With nothing to cancel, Escape can take the user straight back to the app.
            if (newPage && !event.currentTarget.value && !error) return;
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
            setError(null);
            event.currentTarget.blur();
          }}
        />
        {read !== null && <span className="web-address__read" aria-hidden="true" style={room ? { right: room + 8 } : undefined}>{read.site}<span>{read.rest}</span></span>}
        {hasExtras && <span ref={extras} className="web-address__extras">{children}</span>}
        {showing && <SuggestionList id={listId} items={items} active={active} text={draft ?? ''} onPick={pick} />}
      </form>
      {error && <div className="web-address__error" id={errorId} role="alert">{error}</div>}
    </div>
  );
}

const suggestionKey = (item: Suggestion): string => item.kind === 'pull' ? 'pull' : foundKey(item);
