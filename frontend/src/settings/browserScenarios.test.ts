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

testBrowserScenarios([
  {
    name: 'says what could not be read and on each row whether its change was saved, keeps what was typed until it was, and saves in order',
    expected: 21, timeout: 45_000,
    fixture: { prefix: 'shifting-settings-saves-', entry: 'src/settings/fixtures/settingsSavesBrowser.tsx', global: 'SettingsSavesTests', styles: true, width: 1000, height: 900, timeoutMs: 40_000,
      body: `
        const saves = await window.webContents.executeJavaScript('SettingsSavesTests.run()');
        window.webContents.debugger.attach('1.3');
        await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        const results = [...saves, ...await window.webContents.executeJavaScript('SettingsSavesTests.runReduced()')];
      `,
    },
  },
  {
    name: 'adds and edits instructions, and shows and switches built-in ones, on the Rules page through the Settings controls in Chromium',
    expected: 3, timeout: 30_000,
    fixture: {
      prefix: 'shifting-skill-scopes-',
      entry: 'src/settings/fixtures/skillScopesBrowser.tsx',
      global: 'SkillScopesTests',
    },
  },
  {
    name: 'turns rules on and off, removes and brings them back, counts what it watches, adds, pastes, checks and edits rules, keeps pull request rules, and shows records, through the Settings controls in Chromium',
    expected: 22, timeout: 30_000,
    fixture: { prefix: 'shifting-rules-', entry: 'src/settings/fixtures/rulesBrowser.tsx', global: 'RulesTests', styles: true, width: 1040, height: 1500,
      // With a folder, the page is also written there as the user finds it, in light and dark.
      body: `
        const results = await window.webContents.executeJavaScript('RulesTests.run()');
        const folder = process.env.SHIFTING_RULES_SCREENSHOTS;
        if (folder) {
          const { writeFileSync } = require('node:fs');
          for (const [theme, opened] of [['light', false], ['dark', false], ['light', true]]) {
            nativeTheme.themeSource = theme;
            await window.webContents.executeJavaScript('RulesTests.showPreview(' + opened + ')');
            writeFileSync(folder + '/rules-' + theme + (opened ? '-open' : '') + '.png', (await window.webContents.capturePage()).toPNG());
          }
        }
      `,
    },
  },
  {
    name: 'keeps workspace settings loaded when the picker is used in Chromium',
    expected: 6, timeout: 30_000,
    fixture: {
      prefix: 'shifting-workspace-picker-',
      entry: 'src/settings/fixtures/workspacePickerBrowser.tsx',
      global: 'WorkspacePickerTests',
      styles: true,
    },
  },
]);
