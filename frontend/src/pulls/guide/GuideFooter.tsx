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
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { ArrowRight, Languages, Pause, Play } from 'lucide-react';
import { useState } from 'react';
import { guideLanguages, voiceId } from './narration';
import { isGuideLanguage } from './useGuideNarration';
import type { GuideNarration } from './useGuidePlayback';

export type GuideSpeed = 0.75 | 1 | 1.25 | 1.5;
const speeds: GuideSpeed[] = [0.75, 1, 1.25, 1.5];

function NarrationStatus({ narration }: { narration: GuideNarration }) {
  const { waiting, state, downloading, download, retry, failed } = narration;
  if (waiting) return <div className="pg-status" role="status">Translating on this Mac…</div>;
  if (state === 'missing') return <div className="pg-status" role="status">Download the languages to translate on this Mac.
    <Button variant="link" type="button" className="h-auto p-0 text-(length:--font-size-sm) text-brand-text" pending={downloading} onClick={download}>Download</Button>
  </div>;
  if (state === 'failed') return <div className="pg-status" role="status">Couldn’t translate this chapter.
    <button type="button" className="pg-link" onClick={retry}>Try again</button>
  </div>;
  if (state === 'unavailable') return <div className="pg-status" role="status">Translation is unavailable on this Mac. Choose Original language for narration.</div>;
  if (failed) return <div className="pg-status" role="status">This voice couldn’t play. Choose another voice in Narration.</div>;
  return null;
}

type Playback = { narration: GuideNarration; speed: GuideSpeed; setSpeed: (value: GuideSpeed) => void; still: boolean; toggleStill: () => void };

function NarrationMenu({ narration, speed, setSpeed, still, toggleStill, open, onOpen }: Playback & { open: boolean; onOpen: (open: boolean) => void }) {
  const close = () => { onOpen(false); narration.stopPreview(); };
  const dismiss = usePopoverDismiss(close);
  const { choice, choose, language, selected, options, speaker } = narration;
  const title = guideLanguages[language] + (selected ? ' · ' + selected.name : ' · No local voice');
  return <>
    <button type="button" className="pg-icon pg-language" aria-label="Narration settings" title={'Narration · ' + title}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => { if (open) close(); else onOpen(true); }}><Languages />{choice.language !== 'auto' && <span>{language.toUpperCase()}</span>}</button>
    {open && <div ref={dismiss} className="pg-narration slate-menu" data-soft="popover" popover="manual" role="dialog" aria-label="Narration">
      <div className="pg-between"><strong>Narration</strong>
        <button type="button" className="pg-link" disabled={!speaker || still} onClick={narration.preview}>
          {narration.previewing ? <><Pause />Stop preview</> : <><Play />Preview voice</>}
        </button>
      </div>
      <div className="pg-between"><span>Speed</span><span data-tabs="choice" data-size="sm" role="group" aria-label="Speed">{speeds.map(value =>
        <button type="button" key={value} aria-pressed={value === speed} onClick={() => setSpeed(value)}>{value}×</button>)}</span></div>
      <label>Language
        <select value={choice.language} onChange={event => {
          const value = event.target.value;
          narration.stopPreview();
          if (value === 'auto' || isGuideLanguage(value)) choose({ language: value, voice: '' });
        }}>
          <option value="auto">Original language</option>
          {Object.entries(guideLanguages).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </label>
      <label>Voice
        <select disabled={!selected} value={selected && voiceId(selected) === choice.voice ? choice.voice : ''}
          onChange={event => choose({ ...choice, voice: event.target.value })}>
          <option value="">{selected ? 'Automatic · ' + options[0].name : 'No local voice'}</option>
          {options.map(option => <option key={voiceId(option)} value={voiceId(option)}>{option.name} · {option.lang}</option>)}
        </select>
      </label>
      <NarrationStatus narration={narration} />
      <p>Add Enhanced or Premium voices in System Settings → Accessibility → Read &amp; Speak.</p>
      <label className="pg-still"><input type="checkbox" checked={still} onChange={toggleStill} />Still diagrams</label>
    </div>}
  </>;
}

export default function GuideFooter(props: Playback & { playing: boolean; onListen: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { narration, playing, still, onListen } = props;
  return <div className="pg-controls">
    <Button type="button" size="sm" variant="ghost" title={still ? 'Next idea (Space)' : 'Listen (Space)'} onClick={onListen}>
      {playing ? <><Pause />Pause</> : still ? <><ArrowRight />Next idea</> : <><Play />Listen</>}</Button>
    <NarrationMenu {...props} open={menuOpen} onOpen={setMenuOpen} />
    {!menuOpen && <NarrationStatus narration={narration} />}
  </div>;
}
