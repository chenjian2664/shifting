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
import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import { TurnView } from '../agents/AgentConversation';
import contracts from '../agents/fixtures/agent-contracts-v1.json';
import { parseAgentTurn } from '../agents/contracts';
import type { TranscriptTurn } from '../agents/transcript';
import { AssistantRows } from '../assistant/AssistantLine';
import { TaskFacts } from '../assistant/Cards';
import Transcript from '../assistant/Transcript';
import { CardThread, DEV } from '../home/askInCard';
import type { AppNotice } from '../notices/contracts';
import { CardHeader } from '../pulls/PullOverview';
import { reviewFixture } from '../pulls/agent-review/fixtures/review';
import type { ReviewMessageDto } from '../pulls/agent-review/contracts';
import ReviewThread from '../pulls/agent-review/ReviewThread';
import WorkflowPage from '../settings/WorkflowPage';
import type { AgentTurnDto, AssistantDidDto, AssistantItemDto, AssistantQuietDto } from '../types';
import { createFixtureRoot } from './reactFixture';
import { assert, settle, until } from './harness';
import '../index.css';

const NOW = Date.parse('2026-12-24T10:00:00Z');
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const NOWHERE = { kind: 'TASK' as const, workspaceId: 'ws', repo: null, number: null, id: null, connectionId: null, cloudId: null };

const said = (id: string, kind: 'USER' | 'REPLY', text: string): AssistantItemDto => ({ id, conversationId: 'talk', at: at(5), kind, text, targets: {}, notReady: false, receipt: null, list: null, draft: null, report: null });
const did = (id: string, minutesAgo: number, title: string, why: string, decided: boolean): AssistantDidDto =>
  ({ id, title, key: 'harbor/mirror#482', why, steps: [], at: at(minutesAgo), target: null, rule: 'Merge when ready', level: 'Act', acts: null, decided, wrong: false, waitRemovedSeconds: null });
const bot = (number: number): AssistantQuietDto => ({ id: `pr:harbor/mirror#${number}`, title: `Change ${number}`, key: `harbor/mirror#${number}`, state: 'open', why: '', what: 'Coverage is up.', checked: [], notChecked: [], at: at(80),
  target: { ...NOWHERE, kind: 'PULL', repo: 'harbor/mirror', number }, bots: true, told: false });
const notice = (id: string, reviewId: string | null, minutesAgo: number): AppNotice => ({ id, reviewId, kind: 'QUESTION', taskId: id, workspaceId: 'ws', turnId: null, title: '', message: '', repository: 'harbor/mirror', laneId: 'claude',
  occurredAt: at(minutesAgo), delivery: 'INTERRUPT', deliveryReason: '', report: null, pullRequest: null, pullRequestTitle: null, changes: null });

const TURN = parseAgentTurn(contracts.turn);
const asked = (id: string, text: string, answer: string | null, outcome: TranscriptTurn['outcome']): TranscriptTurn => ({ turnId: id, ordinal: 2, blocks: [], answer: answer === null ? null : { id: `${id}-answer`, text: answer, complete: true },
  startedAt: at(4), endedAt: outcome === null ? null : at(2), outcome, users: [{ id: `${id}-request`, text, attachments: [], delivery: 'TURN', at: at(4) }] });
const durable: Record<string, AgentTurnDto> = {
  commit: { ...TURN, id: 'commit', developmentOrigin: { kind: 'AUTO_COMMIT', parentUserTurnId: 'one' } },
  ci: { ...TURN, id: 'ci', settings: TURN.settings && { ...TURN.settings, permissionPolicy: 'CI_AUTOFIX' } },
};
const review = reviewFixture();
const [FIRST] = review.messages;
const message = (id: string, minutesAgo: number, body: string, developerTaskId: string | null): ReviewMessageDto => ({ ...FIRST, id, author: 'AGENT', body, developerTaskId, createdAt: at(minutesAgo) });

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2 style={{ margin: '0 0 8px', color: 'var(--muted-foreground)', font: '600 12px/16px var(--font-sans)' }}>{title}</h2>
    <div className="part" data-part={title} style={{ boxSizing: 'border-box', padding: 16, border: '1px solid var(--border)', borderRadius: 12, background: 'var(--card)' }}>{children}</div></section>;
}

const turn = (value: TranscriptTurn, agent?: 'reviewer') => <TurnView turn={value} agent={agent} first={false} open={false} now={NOW} models={[]} durableTurns={durable} activityChoice={{}} previews={{}} agentLabels={{}}
  onToggle={() => undefined} onToggleActivity={() => undefined} />;
const nothing = () => undefined;

/** Everyone who isn't a person, each with its face, drawn by the app's own parts. */
export async function run(): Promise<{ passed: true }> {
  Date.now = () => NOW;
  Object.assign(window, { bridge: new Proxy({}, { get: (_, name) => String(name).startsWith('on') ? () => () => undefined : async () => { throw new Error(`No ${String(name)}`); } }) });
  const { host, root } = createFixtureRoot();
  host.style.cssText = 'display:grid;grid-template-columns:repeat(3,448px);gap:24px;padding:24px;align-items:start;background:var(--background)';
  const column = { display: 'grid', gap: 24 } as const;
  flushSync(() => root.render(<>
    <div style={column}>
      <Part title="Ask the Assistant"><div className="home-chat" style={{ display: 'grid', gap: 16 }}><Transcript conversation="talk" chat={{ assessing: 0, id: 'talk', model: null, running: false, waiting: [], rows: {},
        items: [said('1', 'USER', 'What changed in the retry work since Friday?'), said('2', 'REPLY', 'Two things. The wait is capped at 30 seconds, and kenji-mori opened a draft for the docs. Nothing waits for you.'),
          said('3', 'USER', 'Start the cache task then.'), said('4', 'REPLY', 'Started “Cache the mirror list” in harbor/mirror.')] }} notices={[]} chatEnabled turns typing onShow={nothing} onOpenReceipt={nothing} onSettings={nothing}
      onRetry={nothing} onRefresh={nothing} onAnswered={nothing} onOpenNotice={nothing} onClearNotice={nothing} onFailure={nothing} /></div></Part>
      <Part title="What was handled for you"><div className="handled" style={{ margin: -16 }}><AssistantRows now={NOW} day={{ did: [did('a', 48, 'Answered the dev agent: keep the old flag', 'You said so on #455.', true), did('b', 65, 'Merged #482 after the checks passed', 'Auto-merge is on.', false)],
        quiet: [bot(482), bot(491), bot(495)] }} /></div></Part>
      <Part title="In a card’s talk"><CardThread messages={[{ id: '1', mine: false, text: 'I can say so in the docs, or try uploads again too. Which one?', at: at(3), failed: false }]} waiting={null} only={DEV} /></Part>
    </div>
    <div style={column}>
      <Part title="In a task">{turn(asked('commit', 'Shifting · Commit the working changes.', null, 'completed'))}
        {turn(asked('ci', `Verified current CI context:\n- Pull request: harbor/mirror#482\n- Remote head: ${'a'.repeat(40)}`, 'The test waits for a second that the slow machine never gives it. I’ll wait for the retry itself instead.', null))}</Part>
      <Part title="In a review"><ReviewThread review={{ ...review, task: { ...review.task, laneId: 'codex' } }} viewerLogin="dana-lee" viewerAvatarUrl={null} messages={[
        message('one', 4, '`src/retry.ts:41` waits as long as the server says. A mirror that answers `Retry-After: 86400` hangs the job for a day.', null), message('two', 1, 'Right. I capped the wait at 30 seconds and added a test with that header.', 'task')]} /></Part>
    </div>
    <div style={column}>
      <Part title="On a card on Home"><div className="home-facts"><TaskFacts notice={notice('one', null, 4)} who="Dev agent" when="4 min ago" /></div>
        <div className="home-facts" style={{ marginTop: 8 }}><TaskFacts notice={notice('two', 'review', 12)} who="Reviewer" when="12 min ago" /></div></Part>
      <Part title="In a pull request, for a bot GitHub has no picture of"><CardHeader actor="mirror-status" avatarUrl="data:image/png;base64,AAAA" bot timestamp={at(20)} /></Part>
      <Part title="Settings → Workflow"><div style={{ margin: -16 }}><WorkflowPage value={{ level: 'CI_FIX', ciLaneId: null }} providers={[]} preferences={null} error={null} onChange={nothing} onPreferences={nothing} /></div></Part>
    </div>
  </>));
  const faces = (part: string) => [...host.querySelectorAll<HTMLImageElement>(`[data-part="${part}"] .bot-face`)];
  await until(() => faces('In a pull request, for a bot GitHub has no picture of').length === 1, 'A bot without a picture has the silver one');
  await until(() => [...host.querySelectorAll<HTMLImageElement>('.bot-face')].every(face => face.complete && face.naturalWidth > 0), 'Every face is drawn');
  await settle();
  const shown = (part: string) => faces(part).map(face => `${face.dataset.bot} ${Math.round(face.getBoundingClientRect().width)}`).join(', ');
  for (const [part, expected] of [['Ask the Assistant', 'assistant 24, assistant 24'], ['What was handled for you', 'assistant 24, automation 24, bot 24'], ['In a card’s talk', 'dev 24'], ['In a task', 'automation 20, dev 20, automation 20, dev 20'],
    ['In a review', 'reviewer 24, dev 24'], ['On a card on Home', 'dev 16, reviewer 16'], ['In a pull request, for a bot GitHub has no picture of', 'bot 20'], ['Settings → Workflow', 'automation 40']]) assert(shown(part) === expected, `${part}: ${shown(part)}`);
  // The model behind an agent keeps its logo on the corner, over the face and not cut by it.
  const [reviewer] = faces('In a review');
  const badge = reviewer.parentElement?.querySelector('.slate-agentav-badge');
  assert(badge != null && badge.querySelector('[data-brand=openai]') !== null && getComputedStyle(badge.closest('.sm-avatar') ?? badge).overflow === 'visible', 'Its logo');
  return { passed: true };
}
