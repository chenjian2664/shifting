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
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AgentPendingApprovalDto } from '../types';
import { PendingApprovalCard } from './AgentConversation';
import { askedLine, writeAsked, type WriteAsked } from './WriteCard';

const COMMENT = 'DEMO-7 · https://demo.example/browse/DEMO-7 as Dan Demo\n\nThe app stops at 10 MB, not the proxy.\n\nThe fix reads the limit from the settings.';

const html = (title: string, detail: string, approvalKind = 'TOOL'): string => renderToStaticMarkup(<PendingApprovalCard onDecide={async () => {}} approval={{ approvalId: 'approval-1', taskId: 'task-1', turnId: 'turn-1',
  source: { logicalAgentPath: null } as AgentPendingApprovalDto['source'], occurredAt: '2026-12-25T10:00:00Z', expiresAt: '2026-12-25T10:30:00Z', title, detail, approvalKind, scope: [], sandboxed: true,
  availableDecisions: ['ALLOW_ONCE', 'DENY'], actionable: true }} />);

describe('the card that asks before an agent writes as the user', () => {
  it('names the place, shows the words to the letter, and says what its button does', () => {
    expect(writeAsked({ title: 'Comment on Jira ticket', detail: COMMENT })).toMatchObject({
      question: 'Comment on DEMO-7?', facts: 'demo.example', words: 'The app stops at 10 MB, not the proxy.\n\nThe fix reads the limit from the settings.', does: 'Post comment', as: 'As Dan Demo, in Jira' });
    expect(writeAsked({ title: 'Send email', detail: 'From: dan@demo.example\nTo: cleo@demo.example, ben@demo.example\nCc: ana@demo.example\nSubject: Upload limits\n\nCc: nobody\nIt works.' })).toMatchObject({
      question: 'Email cleo@demo.example, ben@demo.example?', facts: 'Copy to ana@demo.example', words: 'Subject: Upload limits\n\nCc: nobody\nIt works.', does: 'Send email', as: 'From dan@demo.example' });
    expect(writeAsked({ title: 'Write in Slack', detail: 'ana in #uploads · Demo\n\nIt works with 20 MB now.' })).toMatchObject({ question: 'Tell ana in #uploads?', facts: 'Demo', words: 'It works with 20 MB now.' });
    expect(askedLine(writeAsked({ title: 'Comment on Jira ticket', detail: COMMENT }) as WriteAsked)).toBe('Comment on DEMO-7 · demo.example');
    const card = html('Comment on Jira ticket', COMMENT);
    expect(card).toContain('Post comment');
    expect(card).toContain('Not now');
    expect(card).not.toContain('Allow once');
  });

  it('leaves every other card as it is', () => {
    expect(writeAsked({ title: 'Push task branch', detail: 'owner/repo upload-limit' })).toBeNull();
    // Words that are not laid out as the tool lays them out are shown raw rather than read wrongly.
    expect(html('Comment on Jira ticket', 'something else')).toContain('Allow once');
    // A tool of the provider's may have the same name.
    expect(html('Send email', 'From: dan@demo.example\nTo: cleo@demo.example\nSubject: Hi\n\nHello', 'COMMAND')).toContain('Allow once');
  });
});
