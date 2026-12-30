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
import { APP_NAVIGATION_SHORTCUTS } from '../appNavigation';

/** One shortcut: its name, its chords with a space between keys, and only what limits it, such as "with the IDEA keymap". `more` is for its tip. */
export type Shortcut = { name: string; keys: string[]; when?: string; more?: string };

const app = (page: (typeof APP_NAVIGATION_SHORTCUTS)[number]['page'], name: string, more?: string): Shortcut => {
  const hint = APP_NAVIGATION_SHORTCUTS.find(each => each.page === page)?.hint ?? '';
  return { name, more, keys: hint.split(' / ').map(chord => [...chord].join(' ')) };
};

/** Every shortcut of Shifting's own, by where it works. The settings search knows them by name. */
export const SHORTCUTS: { title: string; note?: string; rows: Shortcut[] }[] = [
  { title: 'Everywhere', note: 'Also from web pages and the code editor', rows: [
    { name: 'Search work, places and web pages', keys: ['⌘ K'], when: 'not in the code editor', more: 'A site that uses ⌘K itself keeps it.' },
    app('new-task', 'New task', 'In the current workspace. Send creates the task.'),
    app('switch-task', 'Switch task', 'Either one. Running tasks first; arrow keys select, ↵ opens.'),
    { name: 'Next waiting task', keys: ['⇧ ⌘ J'] },
    { name: 'Assistant', keys: ['⌘ J'] },
    { name: 'Assistant from any app', keys: ['⌥ Space'] },
    app('home', 'Home'),
    app('work', 'My work'),
    { name: 'Place in the column, by number', keys: ['⌘ 1–9'], more: '⌘1 is the first place from the top.' },
    app('work-list', 'Show or hide your work'),
    { name: 'Starred pages', keys: ['⌘ L'] },
    { name: 'What you used last', keys: ['⌃ Tab'], more: 'Hold ⌃ to see the list, press Tab to move, and let go to open.' },
    { name: 'Back, forward', keys: ['⌥ ⌘ ←', '⌥ ⌘ →'], when: 'not in the code editor', more: 'Also ⌘[ and ⌘].' },
    app('settings', 'Settings', 'In a workspace, its own settings.'),
  ] },
  { title: 'On a page', rows: [
    { name: 'Write in the page’s main box', keys: ['I'], when: 'not while typing', more: 'A comment, or a message to an agent, the Assistant or a chat.' },
    { name: 'Find', keys: ['⌘ F'], more: 'On a list of pull requests, its search.' },
    { name: 'Next match, previous match', keys: ['↵', '⇧ ↵'] },
    { name: 'View of the pull requests, by number', keys: ['⌥ ⌘ 1–6'] },
    { name: 'Tab of a Circle, by number', keys: ['⌥ ⌘ 1–4'] },
    { name: 'Send a comment', keys: ['⌘ ↵'] },
  ] },
  { title: 'Tasks and the Assistant', rows: [
    { name: 'Send, new line', keys: ['↵', '⇧ ↵'] },
    { name: 'Dictate', keys: ['Right ⌥'], when: 'hold it while you talk', more: 'Where dictation is on. Let go to stop, Escape cancels.' },
    { name: 'Edit a queued message', keys: ['↑'], when: 'in an empty composer' },
    { name: 'New conversation', keys: ['⌘ N'], when: 'in the Assistant' },
    { name: 'Previous card, next card', keys: ['←', '→'], when: 'in the Assistant' },
  ] },
  { title: 'Search results', rows: [
    { name: 'Items or words', keys: ['←', '→'], when: 'after Tab' },
    { name: 'Choose a result', keys: ['↑', '↓'] },
    { name: 'Open it', keys: ['↵'] },
    { name: 'Copy its link or text', keys: ['⌘ C'] },
    { name: 'Copy its snippet', keys: ['⇧ ⌘ C'] },
  ] },
  { title: 'Web pages', rows: [
    app('new-page', 'New web page'),
    { name: 'Select the web address', keys: ['I'], when: 'not while typing', more: 'A site that uses I itself keeps it.' },
    { name: 'New private page', keys: ['⇧ ⌘ P'], more: 'Nothing about it is kept once the last one closes.' },
    { name: 'Close page', keys: ['⌘ W'] },
    { name: 'Reopen the last closed page', keys: ['⇧ ⌘ T'] },
    { name: 'Page, by number', keys: ['⌥ ⌘ 1–9'], more: '⌥⌘9 is the last one.' },
    { name: 'Move a page up, down', keys: ['⌥ ↑', '⌥ ↓'], when: 'in the column' },
    { name: 'Reload, without the cache', keys: ['⌘ R', '⇧ ⌘ R'] },
    { name: 'Zoom in, out, reset', keys: ['⌘ +', '⌘ −', '⌘ 0'] },
    { name: 'Ask about this page', keys: ['⇧ ⌘ A'] },
    { name: 'Fill a saved password', keys: ['⌥ ⌘ \\'], more: 'Touch ID comes first.' },
    { name: 'Copy the page’s link', keys: ['⇧ ⌘ C'] },
    { name: 'Bookmark this page', keys: ['⌘ D'] },
    { name: 'Bookmarks', keys: ['⌥ ⌘ B'] },
    { name: 'History', keys: ['⌘ Y'] },
    { name: 'Print or save as PDF', keys: ['⌘ P'] },
    { name: 'Inspect the page', keys: ['⌥ ⌘ I'] },
  ] },
  { title: 'Code editor', note: 'With the IDEA keymap', rows: [
    { name: 'Search everywhere', keys: ['⇧ ⇧', '⇧ ⌘ F'] },
    { name: 'Search the current file', keys: ['⌘ F'] },
    { name: 'Go to definition', keys: ['⌘ B'] },
    { name: 'Find usages', keys: ['⌥ F7'] },
    { name: 'Call hierarchy', keys: ['⌃ ⌥ H'] },
    { name: 'Find a symbol, a file', keys: ['⌘ O', '⇧ ⌘ O'] },
    { name: 'Find a symbol in this file', keys: ['⌘ F12'] },
    { name: 'Back, forward to a place in the code', keys: ['⌥ ⌘ ←', '⌥ ⌘ →'] },
  ] },
  { title: 'Jira and mail', rows: [
    { name: 'Search tickets', keys: ['/'], when: 'on the Jira list' },
    { name: 'Save a comment or a field', keys: ['⌘ ↵'] },
    { name: 'Reply', keys: ['R'], when: 'in a mail' },
  ] },
];
