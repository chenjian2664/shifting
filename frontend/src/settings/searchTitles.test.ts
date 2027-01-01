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
import { globSync, readFileSync } from 'node:fs';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { SETTINGS_ENTRIES } from './routes';
import { findSettings, SEARCHED } from './searchTitles';

const found = (query: string) => findSettings(query).map(({ entry, title }) => title === undefined ? entry.label : `${entry.label}: ${title}`);

describe('the search of the settings', () => {
  it('finds a setting by its words, the nearest first, and its page beside it', () => {
    expect(found('quiet')).toEqual(['Rules: Quiet finishes', 'General: Quiet hours']);
    expect(found('clear browsing')).toEqual(['Browser: Clear browsing data']);
    expect(found('break')[0]).toBe('General: Break reminders');
    expect(found('people find you')).toEqual(['Chat: Let people find you by GitHub username']);
    expect(found('you\u2019ve read')).toEqual(found("you've read"));
    expect(found('  ')).toEqual([]);
    expect(found('zzz')).toEqual([]);
  });

  it('finds a page by its name, by what people call it, and by the name it had', () => {
    expect(found('dictat')[0]).toBe('Dictation');
    expect(found('voice')[0]).toBe('Dictation');
    expect(found('workflow')).toContain('Rules');
    expect(found('features')).toEqual(['Assistant']);
    expect(found('downloads')).toEqual(['Browser']);
    expect(found('integrations')).toEqual(['GitHub', 'GitLab', 'Google Workspace', 'Jira', 'Slack']);
  });

  it('finds keyboard shortcuts', () => {
    expect(found('bookmark')).toEqual(expect.arrayContaining(['Keyboard shortcuts: Bookmark this page', 'Keyboard shortcuts: Bookmarks', 'Browser: Bookmarks']));
    expect(found('new task')[0]).toBe('Keyboard shortcuts: New task');
  });

  it('goes to what a setting belongs to while that is off', () => {
    expect(findSettings('focus time')[0].names).toEqual(['Focus time', 'Break reminders']);
  });
});

/** Where the settings pages are drawn. */
const PAGES = ['src/settings/*.tsx', 'src/focus/FocusBreakSettings.tsx', 'src/usage/*.tsx', 'src/hosting/{GitLabSettings,WorkspaceHostingAccount}.tsx', 'src/slack/SlackConnections.tsx', 'src/chat/ChatSettings.tsx',
  'src/workspaces/RelatedWorkspaces.tsx', 'src/agents/AutomationControl.tsx', 'src/resources/*.tsx', 'plugins/{jira,google}/src/renderer/{JiraPage,GoogleSettings}.tsx',
  'plugins/remote/src/renderer/{RemoteServerSettings,InviteCodes}.tsx'];
/** Rows and headings that are no setting: what stands in for an empty list, a step of a question, a fact beside what is set. */
const NO_SETTING = ['No agent found yet', 'No server yet', 'No site has its own settings', 'No Slack page yet', 'Slack is not added', 'No GitLab account yet', 'No Jira account yet', 'No Google account yet',
  'No account yet', 'No related workspace yet', 'Chat is off', 'The server hasn’t confirmed these changes', 'Google Workspace connector', 'Memory learns by itself each day', 'Who gets in', 'What goes through it', 'What the server can see',
  'Where the work runs', 'Stopping', 'Your code', 'Invite or setup line', 'Your email', 'Agents', 'History and data', 'Passwords and passkeys', 'Allowed a password from another site'];

/** Every title of a row and of a section that the settings pages write out, by the file it stands in. */
function titlesDrawn(): { text: string; file: string }[] {
  return globSync(PAGES).filter(file => !/\.test\.|Browser\.tsx$/.test(file)).flatMap(file => {
    const titles: { text: string; file: string }[] = [], source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && /^(Settings|Tile|Field|Account)Row$/.test(node.tagName.getText())) {
        for (const each of node.attributes.properties) {
          if (ts.isJsxAttribute(each) && /^(title|label|name)$/.test(each.name.getText()) && each.initializer !== undefined && ts.isStringLiteral(each.initializer)) titles.push({ text: each.initializer.text, file });
        }
      }
      if (ts.isJsxElement(node) && (/"setw-section(-title)?"/.test(node.openingElement.attributes.getText()) || node.openingElement.tagName.getText() === 'Section')
        && node.children.length === 1 && ts.isJsxText(node.children[0])) titles.push({ text: node.children[0].text.trim(), file });
      ts.forEachChild(node, visit);
    };
    visit(source);
    return titles;
  });
}

describe('the list of settings', () => {
  const plain = (text: string) => text.toLowerCase().replaceAll('’', "'");

  it('has every setting the pages draw', () => {
    const drawn = titlesDrawn();
    expect(drawn.length).toBeGreaterThan(90);
    const known = Object.values(SEARCHED).flatMap(({ titles, words = [] }) => [...titles.map(title => typeof title === 'string' ? title : title[0]), ...words]).map(plain);
    expect(drawn.filter(({ text }) => !NO_SETTING.includes(text) && !known.includes(plain(text)))).toEqual([]);
  });

  it('names nothing the pages no longer draw', () => {
    // The backend names its own rules, and one switch's words are put together.
    const elsewhere = ['Answer your reviewers', 'Merge approved pull requests', 'Cover offensive messages', 'Cover pictures'];
    const sources = globSync([...PAGES, 'src/rules/*.ts*', 'src/settings/model.ts', 'src/onboarding/*.tsx']).filter(file => !/\.test\./.test(file)).map(file => plain(readFileSync(file, 'utf8'))).join('\n').replaceAll("\\'", "'");
    const names = SETTINGS_ENTRIES.filter(({ section }) => section !== 'shortcuts').flatMap(({ section }) => SEARCHED[section].titles.flatMap(title => title));
    expect(names.filter(name => !elsewhere.includes(name) && !sources.includes(plain(name)))).toEqual([]);
  });
});
