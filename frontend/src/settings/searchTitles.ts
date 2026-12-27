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
import { SETTINGS_ENTRIES, type SettingsEntry, type SettingsSection } from './routes';
import { SHORTCUTS } from './shortcutList';

/** A setting by the words its row or its heading has, and where to go instead while it is not shown, as when what it belongs to is off. */
type Title = string | [title: string, instead: string];

const FINISHED = 'When an agent finishes a task';

/**
 * What the search of the settings knows. `titles` are the settings themselves, and a press goes to the setting; `words` are other names people
 * look for, and open the page. Written by hand: searchTitles.test.ts fails when a page has a setting that is missing here, or no longer has one.
 */
export const SEARCHED: Record<SettingsSection, { titles: Title[]; words?: string[] }> = {
  profile: { titles: ['Signed in as you', 'Devices'], words: ['Name', 'Photo', 'Avatar'] },
  usage: { titles: ['Plan limits', 'Tokens', 'Daily learning'], words: ['Balance', 'Cost', 'Budget'] },
  resources: { titles: ['Tasks', 'Free up disk space'], words: ['CPU', 'Memory', 'Disk', 'Your time', 'Load', 'This Mac'] },
  general: {
    titles: ['Break reminders', ['Break companion', 'Break reminders'], ['Focus time', 'Break reminders'], ['Break time', 'Break reminders'], 'Quiet hours', 'Keep detailed task runtime',
      'When you close the lid', ['Sleep permission', 'When you close the lid'], 'Keep recent activity', 'Clear history', 'Where work runs', 'On this Mac', 'Engine', 'Setup guide'],
    words: ['Focus breaks', 'Background refresh', 'Chubby orange cat', 'Windows update', 'Tasks', 'Recent', 'Lid closed', 'Version'],
  },
  appearance: { titles: ['Theme', 'Open pages'], words: ['Dark', 'Light', 'Zoom', 'Full screen'] },
  'remote-access': {
    titles: ['Allow iPhone access', ['Pair an iPhone', 'Allow iPhone access'], ['iPhones', 'Allow iPhone access'], 'Mac name', ['iCloud connection', 'Allow iPhone access']],
    words: ['Remote access', 'Paired iPhones', 'Connection', 'Wi-Fi link', 'Synced storage'],
  },
  'remote-server': { titles: ['Invite codes', 'Your devices', 'People'], words: ['Remote server', 'Your own server', 'Server address', 'Invite someone', 'Waiting for you', 'Delete your account'] },
  chat: {
    titles: ['Rules', 'Pictures and files', 'Who can message you', 'Who can send you friend requests', 'Let people find you by GitHub username', 'Show when you’ve read a message',
      ['Cover offensive messages', 'Cover pictures'], 'Blocked', 'Direct messages', 'Mentions and replies in groups', 'Every message in groups', 'Show message text in notifications'],
    words: ['Turn on chat', 'Email the admins', 'Notifications', 'Privacy'],
  },
  browser: {
    titles: ['Default web browser', 'Sign-in spaces', 'Links open in', 'Groups', 'Saved passwords', 'Offer to save passwords', 'Import passwords', 'Passkeys', ['Check-up', 'Saved passwords'],
      'Site permissions', 'Websites', 'Save files to', 'Ask where to save each file', 'Page zoom', 'Sleep unused pages', 'Close unused pages', 'History', 'Bookmarks', 'Clear browsing data'],
    words: ['Downloads', 'Cookies', 'Camera', 'Tabs', 'Pages', 'Never saved', 'Leaked passwords', 'Password check-up'],
  },
  shortcuts: { titles: SHORTCUTS.flatMap(({ rows }) => rows.map(({ name }) => name)), words: ['Keys', 'Hotkeys'] },
  dictation: {
    titles: ['Enable dictation', ['Send when I stop talking', 'Enable dictation'], ['Countdown', 'Enable dictation'], ['Spoken language', 'Enable dictation'], ['Written language', 'Enable dictation']],
    words: ['Voice', 'Microphone'],
  },
  rules: {
    titles: [FINISHED, ['CI repair agent', FINISHED], ['Auto-merge delay', FINISHED], 'On', 'Watching', 'Answer your reviewers', 'Fix failing checks and conflicts', 'Rerun checks that failed by chance',
      'Merge approved pull requests', 'Prepare reviews', 'Today’s picks', 'Read what people ask', 'Decide for me', 'Quiet finishes', 'What makes a pull request good', 'How you work'],
    words: ['Workflow', 'Automation', 'Auto-Draft PR', 'Auto-CI fix', 'Auto-Review fix', 'Auto-merge', 'The Assistant, on its own', 'Write your own rule', 'Paste a rule file', 'Skills', 'Your instructions',
      'Brief', 'Removed rules'],
  },
  assistant: {
    titles: ['Enable Assistant', ['Start tasks', 'Enable Assistant'], ['Answer tasks', 'Enable Assistant'], ['Change Epics and work items', 'Enable Assistant'], ['Change pull requests', 'Enable Assistant'],
      'Working days', ['Use my calendar\'s busy times', 'Working days'], 'Focus window'],
    words: ['When you ask, it may', 'Today', 'Permissions', 'Features'],
  },
  models: { titles: ['Development', 'Review', 'Browser', 'Messages', 'Accounts'], words: ['Default models', 'Check all', 'Add Codex account', 'Add Claude account', 'Add Antigravity account', 'DeepSeek', 'API keys', 'Effort', 'Providers'] },
  mcp: { titles: [], words: ['Add server', 'Tools', 'Connectors'] },
  github: { titles: ['Account', 'PR details kept ready'], words: ['Token', 'Refresh', 'Sign in'] },
  gitlab: { titles: ['Accounts'], words: ['GitLab server', 'Access token', 'Permissions', 'Sign in'] },
  google: { titles: ['Connector', ['Accounts', 'Connector']], words: ['Gmail', 'Calendar', 'Install', 'Repair', 'Sign in'] },
  jira: { titles: ['Accounts', 'Sites'], words: ['API token', 'Repositories', 'Sign in'] },
  slack: { titles: ['Slack pages', 'Account', 'Agent', 'Remove Slack'], words: ['Channels', 'Direct messages', 'Multi-person DMs', 'Team mentions', 'Check now', 'Sign in'] },
  'ws-repository': { titles: ['Name', 'Local checkout', 'Related workspaces', 'Default target branch'], words: ['Commits', 'Linked upstream', 'Fork', 'Repo line'] },
  'ws-agents': { titles: ['Development', 'Review', 'Reviewer', 'Sign in before work', 'Accounts'], words: ['Overrides', 'Workflow', 'DeepSeek', 'Providers'] },
  'ws-account': { titles: [['GitHub account', 'GitLab account'], ['GitLab account', 'GitHub account']] },
  'ws-advanced': { titles: ['Unwatch workspace', 'Delete local data'], words: ['Remove'] },
};

/** A setting, or a page as a whole, which has no title of its own. */
export type Found = { entry: SettingsEntry; title?: string; /** Where to land, the first that is there. */ names: string[] };
/** As many as fit above the fold of a small window. */
const MOST = 9;

const plain = (text: string) => text.toLowerCase().replaceAll('’', "'");
/** 0 when a name begins with what was asked, 1 when one of its words does, 2 when it is somewhere in it, 3 when it is not. */
function distance(name: string, asked: string): number {
  const text = plain(name);
  return text.startsWith(asked) ? 0 : text.includes(` ${asked}`) || text.includes(`-${asked}`) ? 1 : text.includes(asked) ? 2 : 3;
}

/** The settings and pages that match, the nearest first; of two as near, a page before a setting, and before a page known by another word. */
export function findSettings(query: string, entries: readonly SettingsEntry[] = SETTINGS_ENTRIES): Found[] {
  const asked = plain(query.trim());
  if (asked === '') return [];
  return entries.flatMap(entry => {
    const { titles, words = [] } = SEARCHED[entry.section];
    const own = titles.map(each => typeof each === 'string' ? [each] : each)
      .map(names => ({ entry, title: names[0], names, at: distance(names[0], asked) + 0.1 })).filter(({ at }) => at < 3);
    // Its other words count only where no setting of its own does, and its group's name last.
    const page = Math.min(distance(entry.label, asked), ...own.length > 0 ? [] : [...words.map(word => distance(word, asked) + 0.2), distance(entry.group, asked) + 2.3]);
    return [...page < 3 ? [{ entry, names: [], at: page }] : [], ...own];
  }).toSorted((left, right) => left.at - right.at).slice(0, MOST).map(({ at: _, ...found }) => found);
}
