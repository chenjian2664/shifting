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
import { CloudOff, SearchX, type LucideIcon } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import { cn } from 'cn';
import { Button } from './button';
import { WaitButton } from './wait-button';
import './failure.css';

/** A read that failed: what could not be read, why, and one way on. Its button waits while it tries again. */
export function Failure({ title, why, onRetry, line = false, className, children }: {
  /** What could not be read, such as "Couldn’t load your work". */
  title: string;
  /** What the server said, in its own words. */
  why?: string | null;
  onRetry: () => unknown;
  /** One line, for a part of a page that has other things to show. */
  line?: boolean;
  className?: string;
  /** Quieter ways on, such as Copy details. */
  children?: ReactNode;
}) {
  return <div className={cn('slate-state', line && 'is-line', className)} role="alert">
    <span className="slate-state__icon is-failed"><CloudOff size={line ? 14 : 16} aria-hidden="true" /></span>
    <div className="slate-state__words"><p className="slate-state__title">{title}</p>{why != null && why !== '' && <p className="slate-state__why">{why}</p>}</div>
    <div className="slate-state__do"><WaitButton variant="outline" size="sm" onClick={onRetry}>Try again</WaitButton>{children}</div>
  </div>;
}

/** Nothing here, said only once that is known, and a way on. */
export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return <div className="slate-state" role="status">
    <span className="slate-state__icon"><Icon size={16} aria-hidden="true" /></span>
    <p className="slate-state__title">{title}</p>
    <div className="slate-state__do">{children}</div>
  </div>;
}

/** One step back from a search that found nothing: a word alone, another view, or a filter let go, and how much that would show. */
export type WayOn = { label: string; count: number; run: () => void };

/** The words of a search to try alone; one that was looked for alone already is none. */
export const wordsAlone = (query: string): string[] => [...new Set(query.split(/\s+/))].filter(word => word.length > 2 && word !== query);

/**
 * What a list says when a search or its filters leave nothing: what hides the rest, and what each step back would bring, the three largest
 * first. Its rows are all in memory, so counting them costs nothing. A press takes back that one thing and gives the search the caret again.
 */
export function NothingFound({ title, ways, field, onClear }: { title: string; ways: (WayOn | false)[]; field: RefObject<HTMLInputElement | null>; onClear: () => void }) {
  const open = ways.filter((way): way is WayOn => way !== false && way.count > 0).sort((left, right) => right.count - left.count).slice(0, 3);
  const press = (run: () => void) => () => { run(); field.current?.focus(); };
  return <Empty icon={SearchX} title={title}>
    {open.map(way => <Button key={way.label} variant="outline" size="sm" type="button" onClick={press(way.run)}>{way.label}<span className="slate-state__count">{way.count}</span></Button>)}
    <Button variant={open.length === 0 ? 'outline' : 'ghost'} size="sm" type="button" onClick={press(onClear)}>Clear</Button>
  </Empty>;
}

/** The one line while a page, or a part of it, is read for the first time. Its words are as large as those around it. */
export function Loading({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cn('slate-loading', className)} role="status">{children}</span>;
}
