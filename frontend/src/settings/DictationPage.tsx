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
import { Failure, Loading, WaitButton } from '@shifting/ui/slate';
import { plural } from '@shifting/ui/displayText';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { VoiceState, VoiceSupport } from '../dictation/contracts';
import { AUTO_SEND_SECONDS, saveAutoSend, useAutoSend } from '../dictation/useDictation';
import { errorMessage } from '../errorMessage';
import { SelectPill, SettingsCard, SettingsRow, Toggle } from './primitives';
import { useLoaded, useLoadedSettings } from './saves';
import { Unread } from './Unread';

type Needs = { footer?: ReactNode; note?: ReactNode };

/**
 * What stands under the switch: the first check this Mac fails, the one thing the user can do about it, and why that didn't work. A line with
 * something to do is the card's last one; one that only tells is a note under it.
 */
export function voiceNeeds({ support, on, fraction, written, translating, failed = null, onCheck, onPrivacy, onDownload, onTranslate }: {
  support: VoiceSupport | null;
  on: boolean;
  /** Download progress while Shifting fetches the speech model. */
  fraction: number | null;
  /** The name of the language the draft is written in, when it differs from the spoken one. */
  written?: string;
  /** Apple's translation download window is open. */
  translating: boolean;
  failed?: string | null;
  onCheck: () => unknown;
  onPrivacy: () => unknown;
  onDownload: () => void;
  onTranslate: () => void;
}): Needs {
  const why = failed !== null && <span className="setw-unsaved" role="alert">{failed}</span>;
  const tell = (text: ReactNode) => ({ note: <>{text}{why}</> });
  const offer = (text: string, action: string, act: () => unknown) => ({ footer: <div className="setw-foot-row">
    <span>{text}{why}</span>
    <WaitButton variant="ghost" size="sm" onClick={act}>{action}</WaitButton>
  </div> });
  if (support === null) return tell(<Loading className="inline p-0">Checking this Mac…</Loading>);
  if (translating) return tell('Finish the download in the window Apple opened.');
  const language = support.language ?? 'this Mac’s language';
  if (fraction !== null || support.state === 'downloading') {
    const percent = fraction === null ? null : Math.round(fraction * 100);
    return { footer: <div className="setw-foot-row">
      <span>Downloading the {language} speech model</span>
      <progress max={100} value={percent ?? undefined} aria-label="Speech model download" />
      {percent !== null && <span className="setw-foot-percent">{percent}%</span>}
    </div> };
  }
  switch (support.state) {
    case 'macos-too-old': return tell(`Needs macOS 26 or later. This Mac has ${support.macos}. Update macOS first.`);
    case 'unavailable': return tell('This Mac can’t run on-device dictation.');
    case 'language-unsupported': return tell(`Dictation doesn’t support ${language} yet.`);
    case 'no-microphone': return offer('No microphone found. Connect one, then check again.', 'Check again', onCheck);
    case 'microphone-denied': return offer('Shifting can’t use the microphone.', 'Open Privacy settings', onPrivacy);
    case 'needs-model': return offer(`${language} speech model needed.`, 'Download', onDownload);
    case 'needs-translation': return offer(`${language} to ${written ?? 'the chosen language'} translation needed.`, 'Download', onTranslate);
    case 'ready': return on || failed !== null ? tell(on && 'Hold right ⌥ in any composer to talk.') : {};
  }
}

/**
 * Progress moves only a download this card started, because only that download's end clears the bar. Turning dictation on
 * or choosing a language also reports progress while it reserves a model already on disk, and nothing would clear that.
 */
export function downloadProgress(current: number | null, fraction: number): number | null {
  return current === null ? null : fraction;
}

/** The switch always turns off; it turns on only on a Mac that passes every check. */
export function voiceSwitchDisabled(on: boolean, state: VoiceState | undefined, busy: boolean): boolean {
  return busy || state === undefined || !on && state !== 'ready';
}

/** Settings → App → Dictation. */
export default function DictationPage() {
  const [support, setSupport] = useState<VoiceSupport | null>(null);
  const { value: settings, change, receive, ...unread } = useLoadedSettings(() => window.bridge.getVoiceSettings(), async ({ enabled, spoken, written }, part) => {
    const { support: now, ...saved } = await ('enabled' in part ? window.bridge.setVoiceEnabled(enabled) : window.bridge.setVoiceLanguages({ spoken, written }));
    setSupport(now);
    return saved;
  });
  const [fraction, setFraction] = useState<number | null>(null);
  const [translating, setTranslating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fail = useCallback((failure: unknown) => setError(errorMessage(failure)), []);
  const autoSend = useAutoSend();
  const loaded = settings !== null;
  const spoken = settings?.spoken ?? null;
  // Read again for another spoken language, since each one can be written in others.
  const { value: languages, ...listed } = useLoaded(() => window.bridge.getVoiceLanguages(spoken), loaded && (spoken ?? true));
  const [unchecked, setUnchecked] = useState<string | null>(null);
  const check = useCallback(() => window.bridge.checkVoice().then(now => { setSupport(now); setUnchecked(null); }, failure => setUnchecked(errorMessage(failure))), []);

  useEffect(() => {
    void check();
    const offChanged = window.bridge.onVoiceChanged(receive);
    const offProgress = window.bridge.onVoiceInstallProgress(progress => setFraction(current => downloadProgress(current, progress.fraction)));
    // Coming back from System Settings, where the microphone may just have been allowed.
    window.addEventListener('focus', check);
    return () => {
      offChanged();
      offProgress();
      window.removeEventListener('focus', check);
    };
  }, [check, receive]);

  const on = settings?.enabled === true;
  const translate = () => {
    setTranslating(true);
    setError(null);
    // Closing Apple's window is the user's answer, not a failure.
    window.bridge.downloadVoiceTranslation().catch(failure => { if (!errorMessage(failure).includes('cancelled')) fail(failure); }).finally(() => {
      setTranslating(false);
      void check();
    });
  };
  const download = () => {
    setFraction(0);
    setError(null);
    window.bridge.installVoiceModel().catch(fail).finally(() => {
      setFraction(null);
      void check();
    });
  };
  const written = settings?.written ?? null;
  const writtenName = languages?.written.find(language => language.id === written)?.name;
  const { footer, note }: Needs = unchecked !== null ? {} : voiceNeeds({
    support, on, fraction, written: writtenName, translating, failed: error, onCheck: check,
    onPrivacy: () => { setError(null); return window.bridge.openMicrophonePrivacy().catch(fail); }, onDownload: download, onTranslate: translate,
  });
  // Without on-device speech there is nothing to choose between.
  const chooses = settings !== null && support !== null && support.state !== 'macos-too-old' && support.state !== 'unavailable';
  const spokenName = languages?.spoken.find(language => language.id === spoken)?.name;

  return <div className="setw-page">
    <h1>Dictation</h1>
    <SettingsCard footer={footer}>
      {settings === null ? <Unread {...unread} what="your dictation settings" line /> : <SettingsRow title="Enable dictation" subtitle="Speech stays on this Mac.">
        <Toggle label="Enable dictation" on={on} disabled={voiceSwitchDisabled(on, fraction === null ? support?.state : 'downloading', translating)}
          onChange={enabled => change({ enabled }).then(now => now.enabled === enabled ? now : null)} />
      </SettingsRow>}
      {on && <SettingsRow title="Send when I stop talking">
        <Toggle label="Send when I stop talking" on={autoSend.on} onChange={value => saveAutoSend({ ...autoSend, on: value })} />
      </SettingsRow>}
      {on && autoSend.on && <SettingsRow title="Countdown">
        <SelectPill quiet ariaLabel="Countdown before sending" value={String(autoSend.seconds)} label={plural(autoSend.seconds, 'second')}
          options={AUTO_SEND_SECONDS.map(seconds => ({ value: String(seconds), label: plural(seconds, 'second') }))}
          onSelect={value => saveAutoSend({ ...autoSend, seconds: Number(value) })} />
      </SettingsRow>}
      {chooses && listed.error !== null && <Unread {...listed} what="the languages" line />}
      {chooses && languages !== null && <>
        <SettingsRow title="Spoken language">
          <SelectPill quiet ariaLabel="Spoken language" value={spoken ?? ''} label={spokenName ?? 'This Mac’s language'} disabled={translating}
            options={[{ value: '', label: 'This Mac’s language' }, ...languages.spoken.map(language => ({ value: language.id, label: language.name }))]}
            onSelect={value => change({ spoken: value === '' ? null : value })} />
        </SettingsRow>
        <SettingsRow title="Written language">
          <SelectPill quiet ariaLabel="Written language" value={written ?? ''} label={writtenName ?? 'Same as spoken'} disabled={translating}
            options={[{ value: '', label: 'Same as spoken' }, ...languages.written.map(language => ({ value: language.id, label: language.name }))]}
            onSelect={value => change({ written: value === '' ? null : value })} />
        </SettingsRow>
      </>}
      {unchecked !== null && <Failure line title="Couldn’t check this Mac" why={unchecked} onRetry={check} />}
    </SettingsCard>
    {note !== undefined && <div className="setw-footnote">{note}</div>}
  </div>;
}
