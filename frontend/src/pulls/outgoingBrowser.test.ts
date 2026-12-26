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
import { testBrowserScenarios } from '../fixtures/browserScenarios';

testBrowserScenarios([{
  name: 'shows how the words you send are doing, in Chromium',
  expected: 36,
  timeout: 60_000,
  fixture: { prefix: 'shifting-outgoing-', entry: 'src/pulls/fixtures/outgoingBrowser.tsx', global: 'OutgoingTests', styles: true, width: 1300, height: 760,
    // The scenarios take about 20 s on a developer Mac, the fixture's default.
    timeoutMs: 50_000,
    setup: `
      // Pictures from another site that a scenario draws are not fetched.
      window.webContents.session.webRequest.onBeforeRequest({ urls: ['https://charts.example/*'] }, (_details, answer) => answer({ cancel: true }));
      window.webContents.on('console-message', details => {
        if (details.message.startsWith('input:')) window.webContents.sendInputEvent(JSON.parse(details.message.slice('input:'.length)));
      });
    `,
    body: `
      window.webContents.debugger.attach('1.3');
      await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      const results = await window.webContents.executeJavaScript('OutgoingTests.run()');
    ` },
}]);
