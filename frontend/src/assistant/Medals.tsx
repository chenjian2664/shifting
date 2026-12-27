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
import { shortDate } from '@shifting/ui/displayText';
import { Button } from '@shifting/ui/slate';
import { Fragment, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { StoryButton, storyOf } from '../artifacts/StoryButton';
import { IconButton } from '../cards/Card';
import { areaFolder, areaNames, subjectNumber } from '../home/today';
import { openTarget } from '../home/TodayList';
import type { LatelyAreaDto, MedalEarnedDto, MedalKind, MedalsDto } from '../types';
import { LevelRings } from './Lately';
import { MEDALS, Medal, medalHue } from './Medal';
import { newMedals } from './useMedals';
import '../css/medals.css';
import '../css/recap.css';

type Level = LatelyAreaDto['level'];

const LEVEL_MEDALS: Partial<Record<MedalKind, Level>> = { contrib: 'contributor', regular: 'regular', goto: 'go_to' };
const tint = (kind: MedalKind, percent: number) => `color-mix(in oklab, ${medalHue(kind)} ${percent}%, var(--popover))`;

function Count({ kind, count }: { kind: MedalKind; count: number }) {
  return count > 1 ? <span className="medal-count" style={{ background: MEDALS[kind].chip, color: MEDALS[kind].ink }}>×{count}</span> : null;
}

/** Each kind earned as a card, the newest first; one opens to say where and when. */
export function MedalCards({ medals, levels, opened, onOpen }: {
  medals: MedalsDto;
  /** Each area's level now. */
  levels: ReadonlyMap<string, Level>;
  opened: MedalKind | null;
  onOpen: (kind: MedalKind | null) => void;
}) {
  const seen = Date.parse(medals.seen);
  const open = medals.medals.find(medal => medal.kind === opened);
  return (
    <div className="medals">
      <div className="medals__grid" role="list" aria-label="Medals">
        {medals.medals.map(medal => {
          const latest = medal.earned[medal.earned.length - 1];
          const on = opened === medal.kind;
          return (
            <button key={medal.kind} type="button" role="listitem" className={`medal-card${on ? ' is-open' : ''}`} aria-pressed={on}
              title={`${MEDALS[medal.kind].name}${medal.earned.length > 1 ? ` ×${medal.earned.length}` : ''}: ${medal.earned.map(each => `${areaFolder(each.area)} ${shortDate(each.at)}`).join(', ')}. ${MEDALS[medal.kind].about}`}
              style={{ background: tint(medal.kind, on ? 22 : 12), borderColor: `color-mix(in oklab, ${medalHue(medal.kind)} 40%, var(--border))`, '--hue': medalHue(medal.kind) } as CSSProperties}
              onClick={() => onOpen(on ? null : medal.kind)}>
              {Date.parse(latest.at) > seen && <span className="medal-card__new">New</span>}
              <Medal kind={medal.kind} size={60} />
              <span className="medal-card__name"><span>{MEDALS[medal.kind].name}</span><Count kind={medal.kind} count={medal.earned.length} /></span>
              <span className="medal-card__latest">{shortDate(latest.at)}</span>
            </button>
          );
        })}
      </div>
      {open !== undefined && (
        <div className="medal-open">
          <div className="medal-open__head" style={{ background: tint(open.kind, 16) }}>
            <Medal kind={open.kind} size={72} />
            <div className="medal-open__text">
              <span className="medal-open__name">{MEDALS[open.kind].name}<Count kind={open.kind} count={open.earned.length} /></span>
              <span className="medal-open__about">{MEDALS[open.kind].about}</span>
            </div>
            <IconButton label="Close" onClick={() => onOpen(null)}><X size={14} aria-hidden="true" /></IconButton>
          </div>
          {[...open.earned].reverse().map(each => {
            const tip = `${MEDALS[open.kind].name} · ${areaFolder(each.area)} · ${shortDate(each.at)}${earnedBy(each) === '' ? '' : ` · ${earnedBy(each)}`}`;
            const row = <>
              <LevelRings level={levels.get(each.area) ?? 'new'} />
              <span className="medal-open__path">{areaFolder(each.area)}</span>
              {each.title !== null && <span className="medal-open__title">{each.title}</span>}
              <span className="medal-open__key">{subjectNumber(each.subject)}</span>
              <span className="medal-open__date">{shortDate(each.at)}</span>
            </>;
            const target = each.target;
            const line = target === null
              ? <div className="medal-open__row" title={tip}>{row}</div>
              : <button type="button" className="medal-open__row is-link" title={`Open ${earnedBy(each)}`} onClick={() => openTarget(target)}>
                {row}
              </button>;
            const story = storyOf(medals.stories, each.subject);
            // The story is a button of its own beside the row, which may be a button too.
            return story === undefined
              ? <Fragment key={`${each.area}:${each.at}`}>{line}</Fragment>
              : <div key={`${each.area}:${each.at}`} className="medal-open__line">{line}<StoryButton story={story} iconOnly /></div>;
          })}
        </div>
      )}
    </div>
  );
}

/** Every medal earned as a dated milestone, the newest first: a level's rings or a diamond, its name, the area and the day. */
export function MilestoneList({ medals }: { medals: MedalsDto }) {
  const rows = medals.medals.flatMap(({ kind, earned }) => earned.map(each => ({ kind, ...each }))).sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
  const named = areaNames([...new Set(rows.map(row => row.area))]);
  return (
    <div className="milestone-list" role="list" aria-label="Milestones">
      {rows.map(row => {
        const level = LEVEL_MEDALS[row.kind];
        const name = MEDALS[row.kind].name;
        return (
          <div key={`${row.kind}:${row.area}:${row.at}`} role="listitem" className="recap-milestone milestone-list__row" title={`${name} · ${named(row.area)} · ${shortDate(row.at)}`}>
            <span className="recap-milestone__mark">{level === undefined ? <span className="recap-diamond" /> : <LevelRings level={level} />}</span>
            <span className="recap-milestone__name">{name}</span>
            <span className="recap-milestone__area">{named(row.area)}</span>
            <span className="recap-milestone__date">{shortDate(row.at)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** The item that earned a medal, as its key and title, such as "#41 Push down LIKE predicates"; empty when neither is known. */
function earnedBy(earned: MedalEarnedDto): string {
  return [subjectNumber(earned.subject), earned.title ?? ''].filter(part => part !== '').join(' ');
}

/** The medal the pop-up's title is about: the newest level first, else the newest medal. */
function lead(fresh: ReturnType<typeof newMedals>): ReturnType<typeof newMedals>[number] {
  return fresh.find(medal => LEVEL_MEDALS[medal.kind] !== undefined) ?? fresh[0];
}

/** What a new medal says in the pop-up's title. */
function headline(fresh: ReturnType<typeof newMedals>): string {
  const medal = lead(fresh);
  const where = areaFolder(medal.area);
  switch (medal.kind) {
    case 'contrib': case 'regular': case 'goto': return `${where} reached ${MEDALS[medal.kind].name}`;
    case 'story': return `${subjectNumber(medal.subject) || where} keeps its story`;
    case 'first': return `First step in ${where}`;
    case 'merge': return `First merge in ${where}`;
    case 'asked': return `Asked to review in ${where}`;
    default: return `${MEDALS[medal.kind].name} in ${where}`;
  }
}

/** What earned the pop-up's medal, opening it when it opens in the app. */
function Why({ earned, onOpen }: { earned: MedalEarnedDto; onOpen: (target: NonNullable<MedalEarnedDto['target']>) => void }) {
  const by = earnedBy(earned);
  if (by === '') return null;
  const target = earned.target;
  return target === null
    ? <span className="medal-moment__why">Earned by {by}</span>
    : <button type="button" className="medal-moment__why is-link" title={`Open ${by}`} onClick={() => onOpen(target)}>Earned by {by}</button>;
}

/** The moment new medals arrive: a full-window card with turning rays and sparks, until Ack. With reduced motion nothing turns. */
export function useMedalMoment(medals: MedalsDto | null, see: () => Promise<void>, onGrowth: (medal: MedalKind) => void): { node: ReactNode } {
  const fresh = newMedals(medals);
  const kinds = [...new Set(fresh.map(medal => medal.kind))];
  const [acked, setAcked] = useState(false);
  const open = kinds.length > 0 && !acked;
  const ack = () => {
    setAcked(true);
    void see().catch(() => undefined).finally(() => setAcked(false));
  };

  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      ack();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  });

  const shown = kinds.slice(0, 3);
  const node = <>
    {open && createPortal(
      <div data-soft="dialog" className="medal-moment" role="presentation">
        <div className="medal-moment__card" role="dialog" aria-modal="true" aria-labelledby="medal-moment-title">
          <div className="medal-moment__stage">
            <div className="medal-moment__medals">
              {shown.map((kind, index) => (
                <span key={kind} className="medal-moment__medal">
                  <Medal kind={kind} size={index === 0 ? 96 : 84} />
                </span>
              ))}
            </div>
          </div>
          <div className="medal-moment__text">
            <span id="medal-moment-title" className="medal-moment__title">{headline(fresh)}</span>
            <span className="medal-moment__count">{kinds.length === 1 ? '1 new medal' : `${kinds.length} new medals`}</span>
            <Why earned={lead(fresh)} onOpen={target => { ack(); openTarget(target); }} />
            <div className="medal-moment__chips">
              {kinds.map(kind => {
                const latest = fresh.find(medal => medal.kind === kind);
                return (
                  <span key={kind} className="medal-moment__chip" style={{ background: MEDALS[kind].chip, color: MEDALS[kind].ink }}>
                    {MEDALS[kind].name}<span className="medal-moment__where">{latest === undefined ? '' : kind === 'story' ? subjectNumber(latest.subject) : areaFolder(latest.area)}</span>
                  </span>
                );
              })}
            </div>
          </div>
          <div className="medal-moment__actions">
            <Button variant="outline" size="sm" type="button" onClick={() => { ack(); onGrowth(shown[0]); }}>See in Growth</Button>
            <Button size="sm" type="button" onClick={ack}>Ack</Button>
          </div>
        </div>
      </div>,
      document.body,
    )}
  </>;
  return { node };
}
