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
import { describe, expect, it } from 'vitest';
import type { McpLaneDto, McpLaneState, SlackWorkspaceDto } from '../types';
import { codexAccountRow, slackAccountRow } from './SlackConnections';

const AGENT = { laneId: 'claude', label: 'Claude', model: 'haiku', modelLabel: 'Haiku', explicit: false, claude: true };
const WORKSPACE: SlackWorkspaceDto = { serverId: 'slack-1', profile: null, agent: AGENT, codex: false };
const PROFILE = { userId: 'U0DEMO7', name: 'Sam Rivera', workspace: 'Platform Co' };

function lane(state: McpLaneState, detail: string | null = null): McpLaneDto {
  return { laneId: 'claude', label: 'Claude', agent: 'CLAUDE', unavailable: null, servers: [{ serverId: 'slack-1', state, detail, tools: [] }] };
}

describe('codexAccountRow', () => {
  const codex: SlackWorkspaceDto = { ...WORKSPACE, serverId: 'codex-slack-1', codex: true, agent: { ...AGENT, laneId: 'codex', label: 'Codex', claude: false } };

  it('connects, then names who is signed in and offers only Remove', () => {
    expect(codexAccountRow(codex, undefined)).toEqual({ name: 'Connecting', whose: 'Reading Slack with Codex', busy: true });
    expect(codexAccountRow({ ...codex, profile: PROFILE }, undefined)).toEqual({ name: 'Sam Rivera', whose: 'Platform Co · with Codex · Slack app in Codex', more: ['Remove'] });
  });

  it('says to connect Slack in the Codex app when the read failed', () => {
    expect(codexAccountRow(codex, 'Slack returned nothing')).toMatchObject({ wrong: 'Not connected in Codex', action: 'Try again', more: ['Remove'] });
  });
});

describe('slackAccountRow', () => {
  it('offers a sign-in before the account ever signed in', () => {
    expect(slackAccountRow(WORKSPACE, lane('SIGN_IN_NEEDED'), false)).toEqual({
      name: 'Not signed in', whose: 'Sign in through Claude so @Slack can read this workspace.', action: 'Sign in', more: ['Remove'],
    });
  });

  it('says of an ended sign-in with a known profile first that it is signed out', () => {
    expect(slackAccountRow({ ...WORKSPACE, profile: PROFILE }, lane('SIGN_IN_NEEDED'), false))
      .toEqual({ name: 'Sam Rivera', wrong: 'Signed out', whose: 'Platform Co', action: 'Sign in', more: ['Sign out'] });
  });

  it('names the agent the workspace uses', () => {
    expect(slackAccountRow({ ...WORKSPACE, profile: PROFILE, agent: { ...AGENT, laneId: 'claude-account-work', label: 'Claude · Work', explicit: true } },
      { ...lane('CONNECTED'), laneId: 'claude-account-work' }, false)).toMatchObject({ name: 'Sam Rivera', whose: 'Platform Co · with Claude · Work' });
  });

  it('names who is signed in once the profile is read, and has no button while all is well', () => {
    expect(slackAccountRow(WORKSPACE, lane('CONNECTED'), false)).toMatchObject({ name: 'Signed in', busy: true });
    expect(slackAccountRow({ ...WORKSPACE, profile: PROFILE }, lane('CONNECTED'), false))
      .toEqual({ name: 'Sam Rivera', whose: 'Platform Co · with Claude', more: ['Sign in again', 'Sign out'] });
  });

  it('waits, fails and checks in words', () => {
    expect(slackAccountRow(WORKSPACE, lane('WAITING'), false)).toMatchObject({ name: 'Waiting for the browser', busy: true, action: 'Cancel' });
    expect(slackAccountRow(WORKSPACE, lane('FAILED', 'connection refused'), false)).toMatchObject({ wrong: 'Could not be reached', whose: 'connection refused', action: 'Try again' });
    expect(slackAccountRow(WORKSPACE, lane('CONNECTED'), true)).toEqual({ name: 'Checking Slack', whose: 'With Claude', busy: true });
    expect(slackAccountRow(WORKSPACE, undefined, false)).toMatchObject({ name: 'Checking Slack' });
  });

  it('asks for a Claude account before anything else', () => {
    expect(slackAccountRow({ ...WORKSPACE, agent: { ...AGENT, laneId: 'codex', label: 'Codex', claude: false } }, undefined, false))
      .toMatchObject({ wrong: 'Needs a Claude account', whose: "Codex can't sign in to Slack. Choose a Claude account below.", more: ['Remove'] });
    expect(slackAccountRow(WORKSPACE, { ...lane('UNKNOWN'), unavailable: 'Claude is not signed in' }, false))
      .toMatchObject({ wrong: 'Claude is not ready', whose: 'Claude is not signed in', action: 'Try again' });
  });
});
