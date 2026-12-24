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
import { useCallback, useEffect, useLayoutEffect, useState, type CSSProperties, type HTMLAttributes, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { CircleDot, Copy, GitPullRequest, SquareCheck } from 'lucide-react';
import Avatar from './Avatar';
import type { AttentionSource, AttentionTone } from './home/attention';
import { JiraIcon } from '@shifting/jira/renderer';
import RepoAvatar from './RepoAvatar';
import { copied } from './said';
import { ago } from '@shifting/ui/relativeTime';
import { useHoverCard, type HoverCard } from '@shifting/ui/slate';

export { useHoverCard, type HoverCard };

/** The tallest a card opens; its anchor may leave less room, and then the description scrolls. */
const CARD_MAX_HEIGHT = 720;
const KINDS: Record<AttentionSource, string> = { pr: 'Pull request', issue: 'Issue', jira: 'Jira ticket', task: 'Agent task' };
/** How far from the bottom right corner the browser's own resize grip takes a press. */
const RESIZE_GRIP = 18;

export type ReferenceCardChip = { label: string; color: string; background: string };

/** The one shape every hover card renders, whichever surface opened it: an issue, a pull request, a Jira ticket or an agent task. */
export type ReferenceCardItem = {
  type: AttentionSource;
  /** owner/repo; empty for a Jira ticket. */
  repo: string;
  number: number;
  /** Replaces "owner/repo #n" in the head, such as a ticket's key. */
  reference?: string;
  /** What the copy button copies; GitHub's page when absent, and no button when null. */
  url?: string | null;
  title: string;
  author: string | null;
  authorAvatarUrl?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  labels?: string[];
  chip?: ReferenceCardChip | null;
  /** Replaces the default "author · opened X · updated Y" line. */
  byline?: string;
};

/** The pill tones of cards.css, for a chip drawn with inline colours; keep the two in step. */
const TONES: Record<AttentionTone, Pick<ReferenceCardChip, 'color' | 'background'>> = {
  blue: { color: 'var(--info-text)', background: 'var(--info-subtle)' },
  amber: { color: 'var(--warning-text)', background: 'var(--warning-subtle)' },
  red: { color: 'var(--destructive)', background: 'var(--destructive-subtle)' },
  green: { color: 'var(--success-text)', background: 'var(--success-subtle)' },
  neutral: { color: 'var(--foreground)', background: 'var(--muted)' },
  orange: { color: 'var(--warning-text)', background: 'var(--warning-subtle)' },
  purple: { color: 'var(--merged-text)', background: 'var(--merged-subtle)' },
};

const STATE_CHIPS: Record<string, ReferenceCardChip> = {
  open: { label: 'Open', ...TONES.green },
  draft: { label: 'Draft', ...TONES.neutral },
  merged: { label: 'Merged', ...TONES.purple },
  closed: { label: 'Closed', ...TONES.red },
};

/** A chip in one of the pill tones. */
export function toneChip(label: string, tone: AttentionTone): ReferenceCardChip {
  return { label, ...TONES[tone] };
}

/** Where an issue or pull request lives on GitHub. */
export function referenceUrl(item: Pick<ReferenceCardItem, 'type' | 'repo' | 'number'>): string {
  return `https://github.com/${item.repo}/${item.type === 'pr' ? 'pull' : 'issues'}/${item.number}`;
}

/** The chip for a card whose surface has no reason of its own to show, such as a Markdown reference. */
export function stateChip(state: string | null | undefined, draft = false): ReferenceCardChip | null {
  const named = (state ?? '').toLowerCase();
  return STATE_CHIPS[draft && named === 'open' ? 'draft' : named] ?? null;
}

/**
 * A body ready for a card: still Markdown, minus the parts that don't belong in a few clamped
 * lines. HTML comments carry issue-template instructions, and images cannot be read at card scale.
 */
export function previewMarkdown(body: string | null | undefined): string {
  if (!body) return '';
  return body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

type PanelAnchor = { top: number; bottom: number; left: number; right: number };

/**
 * Places a floating panel under its anchor, flipping it above and clamping it
 * inside the viewport when it would otherwise be cut off at an edge. Both the
 * hover card and the snooze menu open from rows that can sit anywhere in a
 * scrolled list, so neither can assume there is room below.
 */
export function anchorPanel(
  anchor: PanelAnchor,
  width: number,
  height: number,
  desiredLeft: number,
  viewport: { width: number; height: number } = {
    width: window.innerWidth,
    height: window.innerHeight,
  },
): { top: number; left: number } {
  const below = anchor.bottom + 6;
  const top = below + height > viewport.height - 10
    ? Math.max(10, anchor.top - height - 6)
    : below;
  return {
    top,
    left: Math.max(12, Math.min(desiredLeft, viewport.width - width - 12)),
  };
}

/** Holds the page still under a panel placed where its button was when it opened: the wheel scrolls only the panel itself. */
export function useStillPage(panel: string): void {
  useEffect(() => {
    const hold = (event: WheelEvent) => { if (!(event.target instanceof Element && event.target.closest(panel) !== null)) event.preventDefault(); };
    window.addEventListener('wheel', hold, { capture: true, passive: false });
    return () => window.removeEventListener('wheel', hold, { capture: true });
  }, [panel]);
}

/** A moved card may leave at most half its width past the right edge and 30% of its height past the bottom. */
export function clampCardOrigin(
  left: number,
  top: number,
  card: { width: number; height: number },
  view: { width: number; height: number },
) {
  return {
    left: Math.max(0, Math.min(left, view.width - card.width / 2)),
    top: Math.max(0, Math.min(top, view.height - card.height * 0.7)),
  };
}

/** A small popover that shows while its host is pointed at, and once pressed stays until it is pressed again or dismissed. */
export function useHoverPopover(): { open: boolean; toggle: () => void; close: () => void; host: Pick<HTMLAttributes<HTMLElement>, 'onMouseEnter' | 'onMouseLeave'> } {
  const { anchor, show, hide, close: leave } = useHoverCard();
  const [pressed, setPressed] = useState(false);
  const close = useCallback(() => { setPressed(false); leave(); }, [leave]);
  return {
    open: pressed || anchor !== null,
    toggle: () => { if (pressed) close(); else setPressed(true); },
    close,
    host: { onMouseEnter: event => show(event.currentTarget), onMouseLeave: () => hide() },
  };
}

function defaultByline(item: ReferenceCardItem): string {
  const opened = ago(item.createdAt);
  const updated = ago(item.updatedAt);
  return [item.author, opened && `opened ${opened}`, updated && `updated ${updated}`]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The hover card for one issue or pull request. The reader can drag it by its head and resize it
 * from the browser's own corner grip; either one pins it until Escape or a press elsewhere.
 */
export default function ReferenceCard({ id, hover, item, body, actions }: {
  id?: string;
  hover: HoverCard;
  item: ReferenceCardItem;
  body: ReactNode;
  actions?: ReactNode;
}) {
  const [moved, setMoved] = useState<CSSProperties | null>(null);
  const [sized, setSized] = useState<CSSProperties | null>(null);
  const [width, setWidth] = useState(500);
  const [height, setHeight] = useState(0);
  const { anchor, pinned, close, hide, hold, pin, restoreFocus, card } = hover;

  useLayoutEffect(() => {
    if (anchor === null || card.current === null) return;
    const element = card.current;
    // Its whole size, not what is drawn of it while it arrives.
    const measure = () => {
      setWidth(element.offsetWidth);
      setHeight(element.offsetHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [anchor, card]);

  // Every fresh hover hands over a new rectangle, which drops whatever the reader did to the last card.
  useEffect(() => {
    setMoved(null);
    setSized(null);
  }, [anchor]);

  useLayoutEffect(() => {
    if (anchor === null) return;
    const outside = (event: Event) => !(event.target instanceof Node) || !card.current?.contains(event.target);
    // A card left on a stale rectangle is worse than no card, but a moved card has left its anchor on purpose.
    const scrolled = (event: Event) => { if (!pinned && outside(event)) close(); };
    const resized = () => { if (!pinned) close(); };
    const escaped = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // The card consumes the key, so what else is open stays; a reader inside it gets the trigger back rather than the document.
      event.preventDefault();
      event.stopPropagation();
      if (card.current?.contains(document.activeElement)) restoreFocus();
      close();
    };
    window.addEventListener('scroll', scrolled, true);
    window.addEventListener('resize', resized);
    document.addEventListener('keydown', escaped);
    return () => {
      window.removeEventListener('scroll', scrolled, true);
      window.removeEventListener('resize', resized);
      document.removeEventListener('keydown', escaped);
    };
  }, [anchor, card, close, pinned, restoreFocus]);

  if (anchor === null) return null;

  const startDrag = (event: MouseEvent<HTMLElement>) => {
    const rect = card.current?.getBoundingClientRect();
    // The head holds controls of its own; pressing one is a click on it, not a grab of the card.
    if (!rect || event.button !== 0 || (event.target as Element).closest('button, a') !== null) return;
    event.preventDefault();
    const grabX = event.clientX - rect.left;
    const grabY = event.clientY - rect.top;
    const move = (next: globalThis.MouseEvent) => setMoved(clampCardOrigin(
      next.clientX - grabX,
      next.clientY - grabY,
      rect,
      { width: window.innerWidth, height: window.innerHeight },
    ));
    const stop = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', stop);
      document.body.style.userSelect = '';
    };
    document.body.style.userSelect = 'none';
    pin();
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', stop);
  };

  const startResize = (event: MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.right - event.clientX > RESIZE_GRIP || box.bottom - event.clientY > RESIZE_GRIP) return;
    pin();
    // The browser's own grip writes width and height from here, so the height that fitted the placement has to give way.
    setSized({ height: box.height, maxHeight: 'none' });
  };

  const [owner, repo] = item.repo.split('/');
  const KindIcon = item.type === 'jira' ? JiraIcon : item.type === 'pr' ? GitPullRequest : item.type === 'task' ? SquareCheck : CircleDot;
  const github = item.type === 'pr' || item.type === 'issue';
  const url = item.url === undefined ? referenceUrl(item) : item.url;
  const byline = item.byline ?? defaultByline(item);
  const place = anchorPanel(anchor, width, height, anchor.left + 40);
  const style: CSSProperties = {
    // No taller than the roomier side of the anchor past anchorPanel's gap and margin, so the card never covers its row.
    maxHeight: Math.min(CARD_MAX_HEIGHT, Math.max(window.innerHeight - anchor.bottom, anchor.top) - 16),
    ...place,
    ...moved,
    ...sized,
  };

  return createPortal(
    <div
      ref={card as RefObject<HTMLDivElement | null>}
      id={id}
      className="ref-card slate-menu"
      data-soft="popover"
      data-from={place.top < anchor.top ? 'bottom left' : 'top left'}
      style={style}
      role="dialog"
      aria-label={`${KINDS[item.type]} preview`}
      onMouseDown={startResize}
      onMouseEnter={hold}
      onMouseLeave={() => hide()}
    >
      <div className="ref-card__head" onMouseDown={startDrag}>
        <div className="ref-card__ref">
          <KindIcon
            className="ref-card__kind"
            size={16}
            style={item.chip ? { color: item.chip.color } : undefined}
            aria-hidden="true"
          />
          {owner !== '' && <RepoAvatar owner={owner} repo={repo ?? ''} size={16} radius={4} />}
          <span className="ref-card__meta">{item.reference ?? `${item.repo} #${item.number}`}</span>
          {item.chip && (
            <span className="ref-card__chip" style={{ color: item.chip.color, background: item.chip.background }}>
              {item.chip.label}
            </span>
          )}
          {url !== null && <button type="button" className="ref-card__copy" title="Copy link" aria-label={`Copy ${KINDS[item.type].toLowerCase()} link`} onClick={() => void copied(url)}>
            <Copy size={14} aria-hidden="true" /></button>}
        </div>
        <div className="ref-card__title">{item.title}</div>
        {byline !== '' && (
          <div className="ref-card__byline">
            <Avatar login={item.author ?? ''} avatarUrl={item.authorAvatarUrl} size={19} allowGitHubFallback={github} />
            <span>{byline}</span>
          </div>
        )}
      </div>

      <div className="ref-card__foot">
        <div className="ref-card__body">{body}</div>
        <div className="ref-card__actions" role="group" aria-label={`Actions for ${item.reference ?? `#${item.number}`}`}>
          {(item.labels ?? []).slice(0, 3).map(label => (
            <span className="ref-card__tag" key={label}>{label}</span>
          ))}
          <div className="ref-card__spacer" />
          {actions !== undefined && <div className="ref-card__buttons">{actions}</div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
