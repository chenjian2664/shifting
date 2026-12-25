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
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { Plus, RefreshCw, Sparkle, X } from 'lucide-react';
import { Button, Failure, Loading } from '@shifting/ui/slate';
import { plural } from '@shifting/ui/displayText';
import { errorMessage } from '../errorMessage';
import RepoAvatar from '../RepoAvatar';
import { Dialog } from '../settings/primitives';
import type { AgendaItemDto, AimPartDto, AreaOfferDto, PicksDto } from '../types';
import { keptMap } from './keptMap';
import { areaNames } from './today';
import { AGENDA_CHANGED } from './useTodayAgenda';
import '../css/settings-window.css';
import '../css/today-card.css';

/** As many aims, and as many parts of one, as the backend keeps. */
export const MAX_AIMS = 3;
const MAX_PARTS = 12;

/** The areas the user does not want to make an aim, and ALL once they want no aims at all, kept on this Mac. */
const declined = keptMap('shifting.aims-declined', 50, (value): value is true => value === true);
const ALL = '*';

/** For tests: forget what was read from storage. */
export const resetDeclined = declined.reset;

/** The offers the user has not turned down. */
export function openOffers(offers: readonly AreaOfferDto[], no: (area: string) => boolean): AreaOfferDto[] {
  return no(ALL) ? [] : offers.filter(offer => !no(offer.area));
}

/** Suggestions still on their way, by area, so a dialog closed and opened again waits for the same one. */
const asking = new Map<string, Promise<AimPartDto[]>>();

function askParts(area: string, sentence: string): Promise<AimPartDto[]> {
  const running = asking.get(area);
  if (running !== undefined) return running;
  const asked = window.bridge.suggestAimParts(area, sentence).finally(() => asking.delete(area));
  asking.set(area, asked);
  return asked;
}

const ownerOf = (area: string) => area.split(':')[0].split('/');

const didThere = ({ merged, reviews }: AreaOfferDto) =>
  [reviews > 0 ? plural(reviews, 'review') : '', merged > 0 ? `${merged} merged` : ''].filter(Boolean).join(', ');

/** What the user wants to get better at: the words, the area, and the parts there are to know, which the model proposes and the user changes. */
export function AimDialog({ area: start, onClose, onSaved }: {
  /** The area it opens on; null opens on the busiest one that is no aim yet. */
  area: string | null;
  onClose: () => void;
  onSaved?: (picks: PicksDto) => void;
}) {
  const id = useId();
  const [picks, setPicks] = useState<PicksDto | null>(null);
  const [area, setArea] = useState(start ?? '');
  const [sentence, setSentence] = useState('');
  const [parts, setParts] = useState<AimPartDto[]>([]);
  const [reading, setReading] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  // The aim is being saved, or taken away.
  const [saving, setSaving] = useState<'aim' | 'gone' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  // The area the newest suggestion is for; an older one that answers later is dropped.
  const wanted = useRef('');
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const suggest = async (of: string, words: string) => {
    wanted.current = of;
    setReading(true);
    setError(null);
    try {
      const found = await askParts(of, words);
      if (live.current && wanted.current === of) setParts(found);
    }
    catch (failure) { if (live.current && wanted.current === of) setError(errorMessage(failure)); }
    finally { if (live.current && wanted.current === of) setReading(false); }
  };
  const choose = (from: PicksDto, key: string) => {
    const saved = from.aims.find(aim => aim.area === key);
    const { name, folder } = from.areas.find(each => each.key === key) ?? { name: null, folder: areaNames([key])(key) };
    const words = saved?.sentence ?? `Know everything about ${name === null ? folder : `the ${name.charAt(0).toLowerCase()}${name.slice(1)}`}`;
    setArea(key);
    setSentence(words);
    setParts(saved?.parts ?? []);
    wanted.current = key;
    setReading(false);
    if (saved === undefined) void suggest(key, words);
  };
  const open = useRef(choose);
  open.current = choose;
  const read = useCallback(async () => {
    try {
      const found = await window.bridge.getPicks();
      if (!live.current) return;
      setPicks(found);
      setUnread(null);
      const key = start ?? found.areas.find(each => found.aims.every(aim => aim.area !== each.key))?.key;
      if (key !== undefined) open.current(found, key);
    }
    catch (failure) { setUnread(errorMessage(failure)); }
  }, [start]);
  useEffect(() => { void read(); }, [read]);

  const saved = picks?.aims.find(aim => aim.area === area);
  const save = async (aims: PicksDto['aims'], what: 'aim' | 'gone') => {
    if (picks === null) return;
    setSaving(what);
    setError(null);
    try {
      const next = await window.bridge.savePicks(aims, picks.areas.filter(each => each.muted).map(each => each.key), picks.personalized);
      window.dispatchEvent(new Event(AGENDA_CHANGED));
      onSaved?.(next);
      onClose();
    }
    catch (failure) { setError(errorMessage(failure)); setSaving(null); }
  };
  const others = picks?.aims.filter(aim => aim.area !== area) ?? [];
  const add = (event: FormEvent) => {
    event.preventDefault();
    const name = adding?.trim() ?? '';
    if (name !== '' && parts.every(part => part.name.toLowerCase() !== name.toLowerCase())) setParts([...parts, { name, paths: [] }]);
    setAdding(null);
  };
  const names = areaNames(picks?.areas.map(each => each.key) ?? []);
  return (
    <Dialog title="Your aim" confirmLabel="Save" pending={saving === 'aim'} error={error} confirmDisabled={area === '' || sentence.trim() === '' || saving === 'gone'} onCancel={onClose}
      onConfirm={() => void save([...others, { area, sentence: sentence.trim(), parts }], 'aim')}
      destructive={saved === undefined ? undefined : <Button variant="ghost" type="button" pending={saving === 'gone'} disabled={saving === 'aim'} onClick={() => void save(others, 'gone')}>Remove aim</Button>}>
      {unread !== null && <Failure line className="px-0" title="Couldn’t load your areas" why={unread} onRetry={read} />}
      <label className="setw-field-label" htmlFor={`${id}-words`}>What do you want to be able to do?</label>
      <input id={`${id}-words`} value={sentence} maxLength={120} placeholder="Know everything about the query planner" onChange={event => setSentence(event.target.value)} />
      <label className="setw-field-label" htmlFor={`${id}-area`}>Where that lives</label>
      <select id={`${id}-area`} value={area} disabled={picks === null} onChange={event => { if (picks !== null) choose(picks, event.target.value); }}>
        {picks?.areas.filter(each => each.key === area || others.every(aim => aim.area !== each.key))
          .map(each => <option key={each.key} value={each.key}>{ownerOf(each.key)[1]}, {each.name ?? names(each.key)}</option>)}
      </select>
      <div className="aim-parts__head">
        <span>Its parts</span><Sparkle size={14} className="home-today__ai" role="img" aria-label="Suggested by AI" />
        <Button variant="ghost" size="sm" type="button" pending={reading} disabled={area === ''} title="Reads the names of the area’s files and suggests parts again"
          onClick={() => void suggest(area, sentence)}><RefreshCw size={14} aria-hidden="true" />Suggest again</Button>
      </div>
      {reading ? <Loading className="mt-3 p-0">Reading the names of its files…</Loading> : (
        <ul className="aim-parts" aria-label="Its parts">
          {parts.map(part => (
            <li key={part.name} title={part.paths.length === 0 ? `Files named like “${part.name}”` : part.paths.join('\n')}>
              {part.name}
              <button type="button" aria-label={`Remove ${part.name}`} onClick={() => setParts(parts.filter(each => each !== part))}><X size={12} aria-hidden="true" /></button>
            </li>
          ))}
          {parts.length < MAX_PARTS && <li className="is-add">{adding === null
            ? <Button variant="ghost" size="sm" type="button" onClick={() => setAdding('')}><Plus size={14} aria-hidden="true" />Add</Button>
            : <form onSubmit={add}><input autoFocus aria-label="A part’s name" placeholder="Sort order" maxLength={40} value={adding} onChange={event => setAdding(event.target.value)}
              onBlur={add} onKeyDown={event => {
                if (event.key !== 'Escape') return;
                // Escape leaves the field, not the dialog.
                event.preventDefault();
                event.stopPropagation();
                setAdding(null);
              }} /></form>}</li>}
        </ul>
      )}
      <p className="aim-parts__note">Today favors changes here. Your own work still comes first.</p>
    </Dialog>
  );
}

/** With no aim yet, the areas the user works in most, each to make one of. */
export function FirstAims({ offers, onAim }: { offers: AreaOfferDto[]; onAim: (area: string | null) => void }) {
  useSyncExternalStore(declined.subscribe, () => declined.get(ALL) ?? false);
  const open = openOffers(offers, area => declined.get(area) === true).slice(0, 2);
  if (open.length === 0) return null;
  return (
    <section aria-label="What do you want to get better at?">
      <div className="home-plan__head">What do you want to get better at?<small>Pick an area, and Today plans small steps toward it.</small></div>
      <ul>{open.map(offer => {
        const [owner, repo] = ownerOf(offer.area);
        return (
          <li key={offer.area} className="home-plan__idea">
            <RepoAvatar owner={owner} repo={repo} size={16} />
            <span title={offer.area}>{offer.name}<small>{didThere(offer)}</small></span>
            <Button variant="outline" size="sm" type="button" aria-label={`Choose ${offer.name}`} onClick={() => onAim(offer.area)}>Choose</Button>
          </li>
        );
      })}</ul>
      <div className="home-plan__answers">
        <Button variant="ghost" size="sm" type="button" onClick={() => onAim(null)}><Plus size={14} aria-hidden="true" />Another area</Button>
        <Button variant="ghost" size="sm" type="button" title="You can set an aim later from Aims and picks" onClick={() => declined.set(ALL, true)}>Not now</Button>
      </div>
    </section>
  );
}

/** Under a pick outside every aim, its area as one more, when the user works there on their own. */
export function MakeAim({ offers, picks, onAim }: { offers: AreaOfferDto[]; picks: AgendaItemDto[]; onAim: (area: string) => void }) {
  useSyncExternalStore(declined.subscribe, () => offers.filter(offer => declined.get(offer.area) === true).length);
  const offer = openOffers(offers, area => declined.get(area) === true).find(each => picks.some(pick => pick.area === each.area));
  if (offer === undefined) return null;
  return (
    <div className="home-plan__offer">
      <p>Make {offer.name} an aim?<small>{didThere(offer)} in the last two weeks</small></p>
      <div className="home-plan__answers">
        <Button variant="outline" size="sm" type="button" onClick={() => onAim(offer.area)}>Make it an aim</Button>
        <Button variant="ghost" size="sm" type="button" onClick={() => declined.set(offer.area, true)}>No</Button>
      </div>
    </div>
  );
}
