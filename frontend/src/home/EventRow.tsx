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
import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, CircleCheck, CircleDot, CircleQuestionMark, CircleX, CornerDownRight, ListChecks, Lock, Mail, MessageSquare, ShieldCheck, SquareTerminal } from 'lucide-react';
import { JiraIcon } from '@shifting/jira/renderer';
import { RowLink, TimelineCode, TimelineDecision, TimelineItem, TimelineQuote } from '@shifting/ui/slate';
import { plural } from '@shifting/ui/displayText';
import { renderMarkdown } from '../agents/markdown';
import BotFace from '../BotFace';
import { SlackMark } from '../slack/SlackMark';
import type { TimelineEntry } from '../types';
import { workRefNode, type RefPage } from '../workRef';
import { eventTime } from './HomeCard';
import { ReviewComments } from './PrivateComments';
import { isPrivate, timelineEvent, type EventAttachment, type EventIcon, type TimelineEventView } from './timelineEvent';
import '../css/decision-timeline.css';

const ICONS: Record<EventIcon, ReactNode> = {
  ask: <MessageSquare />, agent: <BotFace who="dev" size={16} />, reviewer: <BotFace who="reviewer" size={16} />, assistant: <BotFace who="assistant" size={16} />, question: <CircleQuestionMark />, approval: <ShieldCheck />, decided: <CircleCheck />,
  denied: <CircleX />, stopped: <CircleX />, review: <BotFace who="reviewer" size={16} />, commands: <SquareTerminal />, plan: <ListChecks />, notice: <CircleDot />,
  slack: <SlackMark />, ticket: <JiraIcon size={16} />, mail: <Mail />, started: <CornerDownRight />,
};

/** What the pill that opens clamped words whole calls them in its tooltip, by the event's kind; anything else's are a comment. */
const WHOLE: Partial<Record<EventIcon, string>> = {
  review: 'Show the whole review', plan: 'Show the whole plan', agent: 'Show the whole message', reviewer: 'Show the whole message', assistant: 'Show the whole message', ask: 'Show the whole message',
  slack: 'Show the whole message', mail: 'Show the whole message', approval: 'Show the whole text',
};

function Attachment({ value, icon, repo }: { value: EventAttachment; icon: EventIcon; repo?: string }) {
  switch (value.kind) {
    case 'quote': return <TimelineQuote more={WHOLE[icon] ?? 'Show the whole comment'}>{renderMarkdown(value.text, repo)}</TimelineQuote>;
    case 'code': return <TimelineCode>{value.text}</TimelineCode>;
    case 'decision': return <TimelineDecision answer={value.answer} />;
    case 'commands': return <div className="decision-timeline__steps">{value.lines.map((line, index) => <TimelineCode key={index}>{line}</TimelineCode>)}</div>;
  }
}

/** The sentence with the thing it names at its end, or nearly, as a link that opens it. */
function sentence(action: string, { links }: TimelineEntry, page?: RefPage): ReactNode {
  const { label = '', href, onOpen } = links?.[0] === undefined ? {} : workRefNode(links[0], page);
  const at = action.lastIndexOf(label);
  if (label === '' || at < 0) return action;
  return <>{action.slice(0, at)}{href === undefined ? <strong>{label}</strong> : <RowLink href={href} onSelect={onOpen} className="">{label}</RowLink>}{action.slice(at + label.length)}</>;
}

/**
 * One of Shifting's own events on the rail; a run of steps, or a review's comments, folds behind its link. `mixed` with the pull request's, what
 * only the user sees has a lock. `page` is where it names things.
 */
export function EventRow({ row, view = timelineEvent(row), repo, page, current = false, mixed = false }: {
  row: TimelineEntry; view?: TimelineEventView; repo?: string; page?: RefPage; current?: boolean; mixed?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { attachment } = view;
  const steps = attachment?.kind === 'commands' ? attachment.lines.length : null;
  const review = view.icon === 'review' ? row.reviewId ?? null : null;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <TimelineItem icon={ICONS[view.icon]} tone={view.tone} actor={view.actor} action={sentence(view.action, row, page)} time={eventTime(row.at)} dateTime={row.at} current={current}
      aside={mixed && isPrivate(row) ? <span className="only-you" title="Only you see this; it is not on the pull request"><Lock size={14} aria-label="Only you see this" /></span> : undefined}
      link={<>
        {steps !== null && <button type="button" className="slate-tl-link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide steps' : `Show ${plural(steps, 'step')}`}<Chevron aria-hidden="true" />
        </button>}
        {review !== null && <button type="button" className="slate-tl-link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide its comments' : 'Show its comments'}<Chevron aria-hidden="true" />
        </button>}
      </>}>
      {attachment !== undefined && (steps === null || open) && <Attachment value={attachment} icon={view.icon} repo={repo} />}
      {review !== null && open && <div className="activity-review"><ReviewComments reviewId={review} /></div>}
    </TimelineItem>
  );
}
