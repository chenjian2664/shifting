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
import { Timeline, TimelineItem, WaitButton } from '@shifting/ui/slate';
import { Clock } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { PullRequestDto } from '../types';
import { CardHeader } from './PullOverview';
import { useProviderName } from './PullRequestWorkspace';
import '../css/pulls.css';

/** A wait this long says who it waits for. */
const LONG_MS = 10_000;

const Bar = ({ width }: { width: string }) => <span className="pull-wait__bar" style={{ width }} />;

/** Where the events will be: thin lines on the timeline's own rail. Belongs directly inside a `.pr-timeline`. */
export function SkeletonTimeline({ label, children }: { label: string; children?: ReactNode }) {
  return <Timeline className="pr-events pull-wait__events" role="status" aria-label={label}>
    {['46%', '34%', '52%'].map(width => <TimelineItem key={width} icon={<i className="pull-wait__dot" />} action={<Bar width={width} />} />)}
    {children}
  </Timeline>;
}

function LongWait({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const provider = useProviderName();
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLong(true), LONG_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return long && <TimelineItem className="pull-wait__long" icon={<Clock />} action={`Still waiting for ${provider}`} link={<WaitButton variant="ghost" size="sm" onClick={onRetry}>Try again</WaitButton>} />;
}

/**
 * A pull request's page before its detail is read: what the list knows of it, in its final place, then quiet lines in the page's own shape.
 * The header draws the title into `onHeading`, as on the page itself.
 */
export default function DetailSkeleton({ pr, lines, overview = true, onHeading, onRetry, children }: {
  /** What the list knows; null while even that is being read. */
  pr: Pick<PullRequestDto, 'repo' | 'number' | 'author' | 'authorAvatarUrl' | 'createdAt'> | null;
  /** The wait has lasted long enough to be worth a sign. */
  lines: boolean;
  /** Overview has a description and events; another view waits as one plain card. */
  overview?: boolean;
  onHeading?: (heading: HTMLElement | null) => void;
  /** Asks once more, for a wait that has become long. */
  onRetry: () => Promise<unknown>;
  /** What could not be read, in place of the lines. */
  children?: ReactNode;
}): React.JSX.Element {
  // The page's own boxes, so its scrollbar and its margins are the same and nothing moves when it lands.
  return <div className="pull-detail__body"><div className="pr-overview pull-request-overview review-comment-layout">
    <div className="review-comment-scroll"><div className="review-comment-content">
      {pr === null ? <div className="work-heading pull-wait__heading">{lines && <><Bar width="62%" /><Bar width="28%" /></>}</div>
        : onHeading !== undefined && <div className="work-heading" ref={onHeading} />}
      {children}
      {lines && <section className={`pr-timeline pull-wait${overview ? '' : ' is-plain'}`}>
        <article className="pr-card pr-description">
          {!overview || pr?.author == null ? <header className="pr-card__header" /> : <CardHeader actor={pr.author} avatarUrl={pr.authorAvatarUrl} timestamp={pr.createdAt} />}
          <div className="pull-wait__lines"><Bar width="92%" /><Bar width="78%" /><Bar width="44%" /></div>
        </article>
        <SkeletonTimeline label="Loading the pull request"><LongWait key={pr === null ? '' : `${pr.repo}#${pr.number}`} onRetry={onRetry} /></SkeletonTimeline>
      </section>}
    </div></div>
  </div></div>;
}

/** The place of the details while there is nothing to put in them, so the page beside them keeps its width when they land. */
export function DetailsSkeleton({ lines, over }: { lines: boolean; over: boolean }) {
  return <aside className={`pull-details${over ? ' is-over' : ''}`} aria-hidden="true">
    {lines && ['72%', '58%', '64%'].map(width => <div className="pull-wait pull-wait__details" key={width}><Bar width="32%" /><Bar width={width} /></div>)}
  </aside>;
}
