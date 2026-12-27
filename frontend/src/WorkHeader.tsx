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
import { Button, RefreshMark, WorkStatus, type WorkStatusValue } from '@shifting/ui/slate';
import { PanelRight, RefreshCw } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type UIEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { usePointTarget, type PointTarget } from './assistant/pointTargets';
import { inShort } from './ErrorDetails';
import { errorMessage } from './errorMessage';
import { MoreMenu, type MoreChoice } from './home/MoreMenu';
import StarButton from './starred/StarButton';
import Toast from './Toast';
import type { StarCard } from './types';
import './css/work-head.css';

/** The details beside the page: shown or put away. */
export type DetailsToggle = {
  shown: boolean;
  /** They lie over the page instead. */
  over?: boolean;
  onToggle: () => void;
  /** What the task listed there is doing, while they are put away. */
  status?: WorkStatusValue | null;
};

/** A choice of the header's one menu, under the heading of what it is about. */
export type WorkChoice = MoreChoice & { section: 'Pull request' | 'Issue' | 'Ticket' | 'Work item' | 'Task'; title?: string };

/**
 * The header over a pull request or an issue, which stays put while the page scrolls. On a page of its own it says where the work is; the title
 * heads the page itself, and its name joins the header once that is out of sight. Beside a task the header holds the title too, and `compact`
 * folds it to that one line once the page is scrolled.
 *
 * Refresh is the last choice about the work in its menu. The menu's dots turn into the sign of how one asked for there goes; what the page reads
 * by itself shows none.
 */
export default function WorkHeader({ beside, compact, mark, lead, title, facts, act, star, menu, onRefresh, refreshing, details, actions, views, heading, point = null }: {
  beside: boolean;
  compact: boolean;
  /** What the work is at, which stays beside its name in one line. */
  mark: ReactNode;
  /** The work's place and name, or whose work it is. */
  lead: ReactNode;
  title: ReactNode;
  facts: ReactNode;
  /** What can be done to it now. */
  act?: ReactNode;
  star?: StarCard | null;
  menu: WorkChoice[];
  /** Reads the work again, and answers null or why it could not be read. */
  onRefresh: () => Promise<string | null>;
  /** It is being read already. */
  refreshing: boolean;
  /** On its own page the header has their button; beside a task the tabs above it do. */
  details?: DetailsToggle;
  /** A card's own controls, such as Close. */
  actions?: ReactNode;
  /** The page's views, in the header's last row. */
  views?: ReactNode;
  /** Where the page keeps its title, when the header does not: null on a view without one, undefined until the page has drawn it. */
  heading?: HTMLElement | null;
  point?: PointTarget | null;
}): React.JSX.Element {
  const head = useRef<HTMLElement>(null);
  usePointTarget(head, point);
  const small = beside && compact;
  const titled = useTitleGone(heading);
  const named = <>{title}<div className="work-head__facts">{facts}</div></>;
  const [asked, setAsked] = useState<{ reading: boolean; failed: string | null }>({ reading: false, failed: null });
  const refresh = async () => {
    setAsked({ reading: true, failed: null });
    setAsked({ reading: false, failed: await onRefresh().catch(errorMessage) });
  };
  const reading = refreshing || asked.reading;
  const aboutWork = menu.filter(choice => choice.section !== 'Task').length;
  const choices = menu.toSpliced(aboutWork, 0, { id: 'refresh', label: 'Refresh', icon: <RefreshCw aria-hidden="true" />, hint: reading ? 'Refreshing…' : '', disabled: reading,
    section: menu[0]?.section, run: () => { void refresh(); } });
  return <header ref={head} className={`work-head ${beside ? 'is-beside' : 'is-page'}${small ? ' is-compact' : ''}${titled ? ' is-titled' : ''}${details?.shown === true && !details.over ? ' has-aside' : ''}`}>
    <div className="work-head__row">
      {small ? <>{mark}{title}</> : lead}
      <div className="work-head__tools">
        {act}
        {star != null && <StarButton card={star} />}
        <MoreMenu options={choices} sign={<RefreshMark className="work-head__sign" reading={asked.reading} failed={asked.failed} />} />
        {!beside && details !== undefined && <DetailsButton {...details} />}
        {actions}
      </div>
    </div>
    {beside && !small && named}
    {views}
    {!beside && heading != null && createPortal(named, heading)}
    {asked.failed !== null && <Toast text={`Couldn’t refresh. ${inShort(asked.failed)}`} actionLabel="Try again" onUndo={() => { void refresh(); }} onDismiss={() => setAsked({ reading: false, failed: null })} />}
  </header>;
}

/**
 * The part of the page a header draws its title into, and the ref that finds it. A page kept hidden loses its refs: without the part it
 * had, its title would come back a moment after the page and push what it shows down.
 */
export function useHeading(): [HTMLElement | undefined, (part: HTMLElement | null) => void] {
  const [heading, setHeading] = useState<HTMLElement>();
  return [heading, useCallback(part => { if (part !== null) setHeading(part); }, [])];
}

/** Shows or puts away the details beside a pull request. */
export function DetailsButton({ shown, onToggle, status = null }: DetailsToggle) {
  const label = shown ? 'Hide details' : 'Show details';
  return <span className="work-head__details">
    <Button variant="ghost" size="icon-sm" type="button" aria-label={label} title={label} aria-pressed={shown} onClick={onToggle}><PanelRight aria-hidden="true" /></Button>
    {!shown && status !== null && <WorkStatus className="work-head__status" status={status} />}
  </span>;
}

const PAGE_SCROLLERS = '.pull-detail__body, .review-comment-scroll';
/** How far the line under the title is from the header when the last letters of the title have gone under it. */
const LAST_LETTERS = 14;

/** Whether the page's own title is out of sight under the header, or this view has none, so that the header has to name the work. */
function useTitleGone(heading: HTMLElement | null | undefined): boolean {
  const [gone, setGone] = useState(false);
  useLayoutEffect(() => {
    const facts = heading?.querySelector('.work-head__facts'), scroller = heading?.closest(PAGE_SCROLLERS);
    if (facts == null || scroller == null) return;
    const look = () => setGone(facts.getBoundingClientRect().top < scroller.getBoundingClientRect().top + LAST_LETTERS);
    // Once before it is painted, as a page can come back where it was left. That waits for the frame's own layout: beside a long list one more is slow.
    const first = new ResizeObserver(() => { first.disconnect(); flushSync(look); });
    first.observe(facts);
    const sight = new IntersectionObserver(look, { root: scroller, rootMargin: `-${LAST_LETTERS}px 0px 0px`, threshold: [0, 1] });
    sight.observe(facts);
    return () => { first.disconnect(); sight.disconnect(); };
  }, [heading]);
  return heading === null || gone;
}

/**
 * Whether the pull request under the header is scrolled past its top. Scroll events do not bubble, so this listens as they go down. `view`
 * names what is shown, and `page` the pull request whose views stay where they were left. Another one's start at their own tops, which no
 * scroll event says.
 */
export function useScrolled(view: string, page = view): { scrolled: boolean; onScrollCapture: (event: UIEvent<HTMLElement>) => void } {
  const [past, setPast] = useState<{ page: string; views: readonly string[] }>({ page, views: [] });
  return {
    scrolled: past.page === page && past.views.includes(view),
    onScrollCapture: event => {
      // A wide code block scrolls too, and says nothing about the page.
      if (!(event.target instanceof Element) || !event.target.matches(PAGE_SCROLLERS)) return;
      const { scrollTop, scrollHeight, clientHeight } = event.target;
      // Folding gives the header's height to the page. A page with less than that to scroll would then fit, land back at its top and unfold it.
      const keepsPlace = scrollHeight - clientHeight > (event.currentTarget.querySelector<HTMLElement>('.work-head')?.offsetHeight ?? 0);
      // The two bounds differ, so the header's own change of height cannot send it back and forth.
      setPast(current => {
        const views = current.page === page ? current.views : [];
        const was = views.includes(view), is = was ? scrollTop > 4 : scrollTop > 24 && keepsPlace;
        return was === is ? current : { page, views: is ? [...views, view] : views.filter(each => each !== view) };
      });
    },
  };
}
