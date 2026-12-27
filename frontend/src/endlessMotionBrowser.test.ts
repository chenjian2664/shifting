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
import { expect, it } from 'vitest';
import { deadline, runBrowserFixture, type ScenarioResult } from './fixtures/browserFixture';

it('goes over the page only when something endless changes', async () => {
  const { passes, scenarios } = await runBrowserFixture<{ passes: Record<string, number>; scenarios: ScenarioResult[] }>({ prefix: 'shifting-endless-motion-', entry: 'src/fixtures/endlessMotionBrowser.tsx', global: 'EndlessMotion', styles: true, width: 600, height: 400,
    body: `
      const send = (method, params) => window.webContents.debugger.sendCommand(method, params);
      window.webContents.debugger.attach('1.3');
      await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await send('Performance.enable');
      const count = async () => (await send('Performance.getMetrics')).metrics.find(each => each.name === 'RecalcStyleCount').value;
      const passes = {};
      for (const part of ['light', 'plan', 'caret', 'scroller']) {
        await window.webContents.executeJavaScript('EndlessMotion.show("' + part + '")');
        const before = await count();
        await new Promise(resolve => setTimeout(resolve, 1000));
        passes[part] = await count() - before;
      }
      const results = { passes, scenarios: await window.webContents.executeJavaScript('EndlessMotion.run()') };
    ` });
  // Left to Chromium, each of them takes at least one pass for every frame, 60 to 120 a second.
  expect(passes.light).toBeLessThan(45);
  expect(passes.plan).toBeLessThan(45);
  expect(passes.caret).toBeLessThan(10);
  expect(passes.scroller).toBeLessThan(10);
  expect(scenarios).toEqual([{ name: 'moves, holds still and ends' }]);
}, deadline(60_000));
