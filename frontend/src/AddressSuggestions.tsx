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
import { GitPullRequest, Search } from 'lucide-react';
import { refText } from '@shifting/ui/displayText';
import { PageIcon } from './BrowserTiles';
import { relativeTime } from '@shifting/ui/relativeTime';
import { WorkIcon, workState } from './recent/WorkIcon';
import { findPages, goTo, pullShortcut, type GoMatch, type PageMatch, type WebPages, type WorkMatch } from './search/everything';
import type { RecentRowDto } from './types';
import { host } from './webAddress';

export type Suggestion = NonNullable<ReturnType<typeof pullShortcut>> | PageMatch | WorkMatch | GoMatch;

const LIMITS = { open: 4, marks: 3, visits: 5 };

/** What the address bar offers for typed text: open pages, bookmarks, history and stored work, then the search or address itself. */
export function suggest(text: string, pages: WebPages, currentId: string, work: RecentRowDto[] = []): Suggestion[] {
  if (!text.trim()) return [];
  const go = goTo(text);
  const rest = go ? [go] : [];
  const pull = pullShortcut(text);
  if (pull) return [pull, ...rest];
  return [...findPages(text, { ...pages, tabs: pages.tabs.filter(tab => tab.id !== currentId) }, LIMITS), ...work.map(row => ({ kind: 'work' as const, row })), ...rest];
}

const HEADINGS: Partial<Record<Suggestion['kind'], string>> = { pull: 'Pull request', page: 'Open pages', mark: 'Bookmarks', visit: 'History', work: 'Work' };

function workPlace(row: RecentRowDto): string {
  const place = row.type === 'JIRA' ? row.subtitle : row.number === null ? row.repo : refText(`${row.repo}#${row.number}`);
  return [place, workState(row)?.label].filter(Boolean).join(' · ');
}

/** The list under the address bar; the field keeps focus and drives it with the arrow keys. */
export function SuggestionList({ id, items, active, text, onPick }: {
  id: string;
  items: Suggestion[];
  active: number;
  text: string;
  onPick: (item: Suggestion) => void;
}) {
  return <div className="address-suggest" id={id} role="listbox" aria-label="Suggestions">
    {items.map((item, index) => {
      const heading = items[index - 1]?.kind === item.kind ? undefined : HEADINGS[item.kind];
      const [icon, title, sub, note] = item.kind === 'pull'
        ? [<GitPullRequest key="icon" size={14} />, `#${item.number} in ${item.repo}`, 'Opens in Shifting', 'Open ↵']
        : item.kind === 'page'
        ? [<PageIcon key="icon" tab={item.tab} />, item.tab.name ?? (item.tab.title || item.tab.url), item.tab.url, 'Go to page']
        : item.kind === 'mark'
        ? [<PageIcon key="icon" tab={{ favicon: item.bookmark.favicon ?? null }} />, item.bookmark.title, item.bookmark.url ?? '', 'Bookmark']
        : item.kind === 'visit'
          ? [<PageIcon key="icon" tab={item.page} />, item.page.title || item.page.url, item.page.url, relativeTime(item.page.visitedAt, { suffix: true })]
          : item.kind === 'work'
          ? [<WorkIcon key="icon" row={item.row} />, item.row.title, workPlace(item.row), 'Opens in Shifting']
          : [<Search key="icon" size={14} />, item.search ? text.trim() : host(item.url, true), item.search ? null : item.url, item.search ? 'Search Google' : 'Go to address'];
      return <div key={`${item.kind} ${index}`}>
        {heading && <div className="address-suggest__heading" role="presentation">{heading}</div>}
        <div id={`${id}-${index}`} role="option" aria-selected={index === active} className={`address-suggest__row${index === active ? ' is-active' : ''}`}
          onMouseDown={event => event.preventDefault()} onClick={() => onPick(item)}>
          <span className="address-suggest__icon" aria-hidden="true">{icon}</span>
          <span className="address-suggest__text"><span className="address-suggest__title">{title}</span>{sub && <span className="address-suggest__sub">{sub}</span>}</span>
          <span className="address-suggest__note">{note}</span>
        </div>
      </div>;
    })}
  </div>;
}
