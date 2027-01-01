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
import { LockKeyhole } from 'lucide-react';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { ThinComposer } from '../../Composer';
import { forgetCached, getCached, setCached } from '../../dataCache';
import { useAsyncAction } from '../../useAsyncAction';
import type { GuideLesson, GuideMoment, GuideRecall } from './contracts';
import { placeName, practiceChecks } from './pages';

export type Reading = { lesson: GuideLesson; closed: boolean; jump: (moment: GuideMoment) => void };

export type Save = (memory: Omit<GuideRecall, 'version'>) => Promise<boolean>;

/** A box for the reader's own words, which wait in it until they are saved. */
function Words({ cacheKey, initial, label, placeholder, limit, big = false, disabled, action, end, save }: {
  cacheKey: string; initial: string; label: string; placeholder: string; limit: number; big?: boolean; disabled: boolean; action: string;
  end?: (value: string, saved: boolean) => ReactNode; save: (value: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState(() => getCached<string>(cacheKey) ?? initial);
  const [saved, setSaved] = useState(false);
  const saving = useAsyncAction();
  const ready = !disabled && value.length <= limit && (big ? value !== initial : value.trim() !== '');
  const change = (next: string) => { setValue(next); setSaved(false); setCached(cacheKey, next); };
  const submit = () => saving.run(async () => {
    if (!await save(big ? value : value.trim())) return;
    forgetCached(cacheKey);
    setSaved(true);
    if (!big) setValue('');
  });
  return <ThinComposer className={big ? 'pg-keep' : undefined} field={<textarea className="agt-compose__input" aria-label={label} placeholder={placeholder} rows={1} value={value} maxLength={limit} disabled={disabled && !saving.busy} readOnly={saving.busy}
    onChange={event => change(event.target.value)} onKeyDown={(event: KeyboardEvent) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); if (ready) void submit(); }
    }} />} end={end && <span className="pg-quiet pg-note" role="status">{end(value, saved)}</span>}>
    <Button type="button" size="sm" pending={saving.busy} disabled={!ready && !saving.busy} onClick={() => void submit()}>{action}</Button>
  </ThinComposer>;
}

export function NotesPage({ reading, moment, scope, busy, save }: { reading: Reading; moment: GuideMoment; scope: string; busy: boolean; save: Save }) {
  const { lesson, closed, jump } = reading;
  const earlier = lesson.earlier?.notes.filter(text => !lesson.notes.some(note => note.text === text)) ?? [];
  const keep = (texts: string[]) => save({ recall: lesson.recall, notes: [...lesson.notes, ...texts.map(text => ({ text, moment }))] });
  const keeping = useAsyncAction();
  return <section className="pg-stack">
    <h2>Your notes</h2>
    <p className="pg-quiet pg-private"><LockKeyhole />Only on this Mac. The guide never reads them.</p>
    {!closed && <Words cacheKey={`guide-entry:${scope}:note`} initial="" label="Private note" placeholder="Write a private thought…" limit={3000} disabled={busy} action="Save note"
      end={(_value, saved) => saved ? 'Saved' : placeName(lesson, moment)} save={text => keep([text])} />}
    {lesson.notes.toReversed().map((note, index) => <article className="pg-part" key={index}><p className="pg-lead pg-words">{note.text}</p>
      <div><button type="button" className="pg-link" onClick={() => jump(note.moment)}>{placeName(lesson, note.moment)}</button></div></article>)}
    {earlier.length > 0 && !closed && <div className="pg-part"><h3>From your last guide</h3>{earlier.map((text, index) => <p className="pg-quiet pg-words" key={index}>{text}</p>)}
      <div><Button type="button" size="sm" variant="outline" pending={keeping.busy} disabled={busy && !keeping.busy} onClick={() => void keeping.run(() => keep(earlier))}>Keep these</Button></div></div>}
  </section>;
}

/** An editable suggestion from the written chapters. Only saving it gives it to the agent. */
export function recap(lesson: GuideLesson) {
  const lines: string[] = [];
  for (const [index, { key }] of lesson.chapters.entries()) {
    const scene = lesson.scenes.find(item => item.key === key);
    const cue = scene?.cues.at(-1);
    if (!cue) continue;
    const line = (index + 1) + ' · ' + (scene?.takeaway ?? cue.caption);
    if ([...lines, line].join('\n\n').length <= RECALL_LIMIT) lines.push(line);
  }
  return lines.join('\n\n');
}

// Enough for all 24 takeaways, including older topics that use the final caption.
export const RECALL_LIMIT = 8000;

export const recallKey = (scope: string) => `guide-entry:${scope}:recall`;

export function RecallPage({ reading, scope, busy, save }: { reading: Reading; scope: string; busy: boolean; save: Save }) {
  const { lesson, closed } = reading;
  const key = recallKey(scope);
  const [used, setUsed] = useState(0);
  const [problem, setProblem] = useState('');
  const practice = practiceChecks(lesson);

  const earlier = lesson.earlier?.recall ?? '';
  const draft = getCached<string>(key) ?? lesson.recall;
  const add = (text: string) => {
    const next = [getCached<string>(key) ?? lesson.recall, text].filter(Boolean).join('\n\n');
    if (next.length > RECALL_LIMIT) {
      setProblem('Shorten your recap to make room for this point.');
      return;
    }
    setProblem('');
    setCached(key, next);
    setUsed(now => now + 1);
  };
  const takeaways = [...lesson.scenes, ...lesson.exchanges].flatMap(item => item.takeaway && !draft.includes(item.takeaway) ? [item.takeaway] : []);
  return <section className="pg-stack">
    <h2>What to keep</h2>
    <p className="pg-quiet">Saved points stay with this lesson and help the teacher answer your next question.</p>
    <Words key={`${used}:${lesson.recall}`} cacheKey={key} initial={lesson.recall} big label="What to keep" placeholder="What changed? What should I check again?" limit={RECALL_LIMIT} disabled={busy || closed}
      action="Save" end={(value, saved) => saved || (value === lesson.recall && value !== '') ? 'Saved' : value === '' ? '' : `${value.length} of 8,000`} save={recall => save({ recall })} />
    {problem && <p role="status">{problem}</p>}
    {practice.length > 0 && <details className="pg-more">
      <summary>Check your understanding · {practice.filter(item => item.status !== 'Try it').length} of {practice.length} tried</summary>
      {practice.map(({ title, status, index, moment }) => <button type="button" className="pg-row" key={moment.scene + ':' + moment.cue}
        onClick={() => reading.jump(moment)}>
        <small>{index + 1}</small><span>{title}</span><small>{status}</small>
      </button>)}
    </details>}
    {!closed && <>
      {draft === '' && <div><Button type="button" size="sm" variant="outline" onClick={() => add(recap(lesson))}>Suggest a recap</Button></div>}
      {takeaways.length > 0 && <div className="pg-part"><h3>From this lesson</h3>{takeaways.map((text, index) => <div className="pg-between" key={index}><p className="pg-quiet">{text}</p>
        <button type="button" className="pg-link" onClick={() => add(text)}>Add</button></div>)}</div>}
      {earlier !== '' && !draft.includes(earlier) && <div className="pg-part"><h3>From your last guide</h3><p className="pg-quiet pg-words">{earlier}</p>
        <div><Button type="button" size="sm" variant="outline" onClick={() => add(earlier)}>Use this again</Button></div></div>}
    </>}
  </section>;
}

