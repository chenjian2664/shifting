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
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { VoiceState } from '../dictation/contracts';
import { downloadProgress, voiceNeeds, voiceSwitchDisabled } from './DictationPage';

describe('Dictation page', () => {
  const needs = (state: VoiceState | null, on = false, fraction: number | null = null, translating = false, failed: string | null = null) => voiceNeeds({
    support: state === null ? null : { state, macos: '15.6', language: 'Chinese (China mainland)' },
    on, fraction, written: 'English', translating, failed, onCheck: () => {}, onPrivacy: () => {}, onDownload: () => {}, onTranslate: () => {},
  });
  const html = (part: ReactNode) => renderToStaticMarkup(<>{part}</>);

  it.each([
    [null, 'Checking this Mac…', null],
    ['macos-too-old', 'Needs macOS 26 or later. This Mac has 15.6. Update macOS first.', null],
    ['unavailable', 'This Mac can’t run on-device dictation.', null],
    ['language-unsupported', 'Dictation doesn’t support Chinese (China mainland) yet.', null],
    ['no-microphone', 'No microphone found. Connect one, then check again.', 'Check again'],
    ['microphone-denied', 'Shifting can’t use the microphone.', 'Open Privacy settings'],
    ['needs-model', 'Chinese (China mainland) speech model needed.', 'Download'],
    ['needs-translation', 'Chinese (China mainland) to English translation needed.', 'Download'],
  ] as const)('says what %s needs', (state, text, action) => {
    const { footer, note } = needs(state);
    // A line with something to do is in the card; one that only tells is a note under it.
    expect(html(action === null ? note : footer)).toContain(text);
    expect(html(action === null ? footer : note)).toBe('');
    if (action !== null) expect(html(footer)).toContain(`>${action}</span>`);
  });

  it('says why what was tried did not work, wherever its line stands', () => {
    expect(html(needs('needs-model', false, null, false, 'The network is down').footer)).toContain('role="alert">The network is down<');
    expect(html(needs('ready', false, null, false, 'The network is down').note)).toContain('role="alert">The network is down<');
  });

  it('shows download progress, and the hold hint only once on', () => {
    expect(html(needs('needs-model', false, 0.38).footer)).toContain('value="38"');
    expect(html(needs('needs-model', false, 0.38).footer)).toContain('38%');
    expect(html(needs('downloading').footer)).toContain('Downloading the Chinese (China mainland) speech model');
    expect(needs('ready')).toEqual({});
    expect(html(needs('ready', true).note)).toContain('Hold right ⌥ in any composer to talk.');
  });

  it('moves the bar only for a download the card started', () => {
    expect(downloadProgress(0, 0.38)).toBe(0.38);
    expect(downloadProgress(null, 0)).toBeNull();
  });

  it('waits on Apple’s download window without offering another download', () => {
    const { footer, note } = needs('needs-translation', false, null, true);
    expect(html(note)).toContain('Finish the download in the window Apple opened.');
    expect(footer).toBeUndefined();
  });

  it('turns on only when every check passes and no download runs, and always turns off', () => {
    expect(voiceSwitchDisabled(false, 'ready', false)).toBe(false);
    expect(voiceSwitchDisabled(false, 'needs-model', false)).toBe(true);
    expect(voiceSwitchDisabled(false, undefined, false)).toBe(true);
    expect(voiceSwitchDisabled(true, 'microphone-denied', false)).toBe(false);
    expect(voiceSwitchDisabled(false, 'ready', true)).toBe(true);
  });
});
