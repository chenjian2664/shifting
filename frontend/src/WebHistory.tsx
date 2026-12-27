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
import { Button } from '@shifting/ui/slate';
import { Search } from 'lucide-react';
import { clock, weekdayDate } from '@shifting/ui/displayText';
import { useState } from 'react';
import { PageIcon, SpaceTile } from './BrowserTiles';
import { ItemRow } from './cards/Card';
import ClearBrowsingData from './ClearBrowsingData';
import WebChoices from './WebChoices';
import { useLoaded } from './settings/saves';
import { Unread } from './settings/Unread';
import type { BrowserSpace, RecentWebPage } from './types';

const EVERY_SPACE = 'every';

/** Today, Yesterday, or the weekday and date on this Mac's calendar. */
export function dayLabel(at: string, now = new Date()): string {
  const day = new Date(at);
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(day.toDateString()).getTime()) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return weekdayDate(day);
}

/** Shifting's History page: the last 30 days of pages, searchable, by day. */
export default function WebHistory({ spaces, run }: { spaces: BrowserSpace[]; run: (action: Promise<void>) => void }) {
  const { value: pages, error, read } = useLoaded(() => window.bridge.getRecentWebPages());
  const [query, setQuery] = useState('');
  const [space, setSpace] = useState(EVERY_SPACE);
  const [clearing, setClearing] = useState(false);

  const words = query.trim().toLowerCase();
  const shown = (pages ?? []).filter(page => (space === EVERY_SPACE || page.spaceId === space)
    && (!words || `${page.title} ${page.url}`.toLowerCase().includes(words)));
  const days: { label: string; pages: RecentWebPage[] }[] = [];
  for (const page of shown) {
    const label = dayLabel(page.visitedAt);
    if (days.at(-1)?.label === label) days.at(-1)?.pages.push(page);
    else days.push({ label, pages: [page] });
  }
  return (
    <div className="web-recent web-history">
      <section className="web-recent__content" aria-labelledby="web-history-title">
        <div className="web-recent__head">
          <h1 id="web-history-title">History</h1>
          <Button variant="ghost" size="sm" type="button" className="sh-button sh-button--ghost" disabled={!pages?.length}
            onClick={() => setClearing(true)}>Clear history…</Button>
        </div>
        <div className="web-history__tools">
          <label className="web-history__search">
            <Search size={14} aria-hidden="true" />
            <input type="search" className="sh-input" placeholder="Search history" aria-label="Search history" value={query} autoFocus
              onChange={event => setQuery(event.target.value)} />
          </label>
          {spaces.length > 1 && <WebChoices label="Show" value={space} onChange={setSpace} options={[
            { value: EVERY_SPACE, label: 'All' },
            ...spaces.map(option => ({ value: option.id, label: <><SpaceTile space={option} spaces={spaces} />{option.name}</> })),
          ]} />}
        </div>
        <p className="web-history__note">Kept for 30 days on this Mac. Sign-in pages and addresses with one-time codes are never kept.</p>
        {pages === null ? <Unread what="your history" error={error} read={read} />
          : shown.length === 0 && <p className="web-history__empty">{pages.length === 0 ? 'No pages yet.' : 'No pages match.'}</p>}
        {days.map(day => <section key={day.label} className="web-history__day" aria-label={day.label}>
          <h2>{day.label}</h2>
          <div className="item-list" role="list">
            {day.pages.map(page => {
              const host = new URL(page.url).host.replace(/^www\./, '');
              const title = page.title || page.url;
              // The first space is where pages are by default, so only another one is worth a word.
              const elsewhere = space === EVERY_SPACE ? spaces.slice(1).find(option => option.id === page.spaceId) : undefined;
              return <div role="listitem" key={`${page.spaceId} ${page.visitedAt} ${page.url}`}>
                <ItemRow label={`${title}, ${host}`} onOpen={() => run(window.bridge.openInAppBrowser(page.url, page.spaceId))} icon={<PageIcon tab={page} />}
                  title={title} meta={<span className="web-recent__host" title={page.url}>{host}</span>}
                  age={<span className="web-recent__end">{elsewhere && <SpaceTile space={elsewhere} spaces={spaces} />}<time className="card-age" dateTime={page.visitedAt}>{clock(page.visitedAt)}</time></span>} />
              </div>;
            })}
          </div>
        </section>)}
      </section>
      {clearing && <ClearBrowsingData spaces={spaces} onCancel={() => setClearing(false)} onDone={() => { setClearing(false); void read(); }} />}
    </div>
  );
}
