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
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { deadline, runBrowserFixture } from './fixtures/browserFixture';

const markup = /<body>([\s\S]*)<\/body>/.exec(readFileSync('index.html', 'utf8'))?.[1].replace(/<script[\s\S]*?<\/script>/, '') ?? '';
type Look = { words: string | null; classes: string | null; mounts: number };
type Shown = Record<'first' | 'after4s' | 'after10s' | 'failed' | 'again' | 'ready' | 'leaving', Look>
  & Record<'mark' | 'markWithWords' | 'lights' | 'buttons', number[]> & { light: string; pressed: string[]; gone: boolean; arriving: string; text: string };
const start = (updatedTo: string | null) => runBrowserFixture<Shown>({
  prefix: 'shifting-opening-', entry: 'src/fixtures/openingBrowser.tsx', global: 'opening', styles: true, width: 1200, height: 800,
  body: `const results = await window.webContents.executeJavaScript(${JSON.stringify(`opening.run(${JSON.stringify(markup)}, ${JSON.stringify(updatedTo)})`)});`,
});

it('shows the mark from the first frame, says more the longer it takes, and hands over to the app', async () => {
  const shown = await start(null);
  // The mark never moves, and the window's buttons take the exact place of the ones drawn first.
  expect(shown.mark[0] + shown.mark[2] / 2).toBe(600);
  expect(shown.markWithWords).toEqual(shown.mark);
  expect(shown.buttons).toEqual(shown.lights);
  expect(shown.first).toMatchObject({ words: null, mounts: 0 });
  expect(shown.after4s.words).toBe('Opening your work');
  expect(shown.after10s).toMatchObject({ words: 'Your Mac is busy, so this takes longer', mounts: 0 });
  expect(shown.failed).toMatchObject({ words: 'Shifting could not startIt stopped.Try againShow the log', classes: 'is-failed', mounts: 0 });
  expect(shown.light).toBe('none');
  expect(shown.pressed).toEqual(['log', 'again']);
  expect(shown.again).toMatchObject({ words: null, classes: '' });
  // The app mounts under it, and it stays until the app has a page.
  expect(shown.ready).toMatchObject({ classes: '', mounts: 1 });
  expect(shown.leaving).toMatchObject({ words: null, classes: 'is-leaving' });
  expect(shown).toMatchObject({ gone: true, arriving: '', text: 'Your work' });
}, deadline(40_000));

it('says at once that a new version is being finished', async () => {
  const shown = await start('0.7.0');
  expect([shown.first.words, shown.after10s.words]).toEqual(['Finishing the update to 0.7.0', 'Finishing the update to 0.7.0']);
}, deadline(40_000));
