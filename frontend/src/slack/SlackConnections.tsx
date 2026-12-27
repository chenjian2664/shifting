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
import { Button, Failure, Loading, Spinner, WaitButton } from '@shifting/ui/slate';
import { LogOut, RefreshCw, Trash2 } from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { McpLaneDto, ModelSettingsDto, SlackAgentDto, SlackWorkspaceDto } from '../types';
import { ConfirmDialog } from '../ConfirmDialog';
import { errorMessage } from '../errorMessage';
import { ProviderIcon, providerBrand } from '../agents/ProviderIcon';
import { modelOptions } from '../settings/ModelsPage';
import { AccountRow, AddAction, AddMenu, MoreMenu, SelectPill, SettingsCard, SettingsRow, type MoreItem } from '../settings/primitives';
import { useMcpLanes } from '../settings/mcpLanes';
import { SlackMark } from './SlackMark';
import { publishSlackView, useSlackView } from './slackWorkspaces';
import '../css/slack-settings.css';
import { WorkspaceFace } from './SlackFace';

type SlackAction = 'Sign in' | 'Sign in again' | 'Sign out' | 'Remove' | 'Cancel' | 'Try again';

// Twin of SlackServer.MAX_WORKSPACES.
const MAX_WORKSPACES = 5;
// The agent picker's value for a workspace that uses the Messages model.
const DEFAULT_AGENT = '__default__';

export type SlackAccountRow = {
  /** Who is signed in, or where the sign-in stands. */
  name: string;
  /** What is wrong with it, if anything. */
  wrong?: string;
  whose: string;
  /** Something is on its way. */
  busy?: true;
  /** The one thing to do now. */
  action?: SlackAction;
  /** What else can be done. */
  more?: (keyof typeof MORE)[];
};

/** An agent as Settings → Models names it: the model, then the account. */
export function agentName(agent: SlackAgentDto): string {
  return `${agent.modelLabel} · ${agent.label}`;
}

/** Whether an agent account is a Codex one, which reaches Slack through the Slack app connected in the Codex app. */
export function codexLane(laneId: string): boolean {
  return laneId === 'codex' || laneId.startsWith('codex-account-');
}

/** What a Codex workspace's row says: Shifting signs in to nothing, so reading who the user is says whether Codex reaches Slack. */
export function codexAccountRow({ agent, profile }: SlackWorkspaceDto, failure: string | undefined): SlackAccountRow {
  if (profile !== null) {
    return { name: profile.name, whose: [profile.workspace, `with ${agent.label}`, 'Slack app in Codex'].filter(part => part !== '').join(' · '), more: ['Remove'] };
  }
  if (failure === undefined) return { name: 'Connecting', whose: `Reading Slack with ${agent.label}`, busy: true };
  return { name: 'Slack', wrong: 'Not connected in Codex', whose: `Connect Slack in the Codex app's Apps, then try again. ${failure}`, action: 'Try again', more: ['Remove'] };
}

/** What a Slack workspace's account row says for its agent's sign-in, before anything was checked too. */
export function slackAccountRow({ serverId, agent, profile }: SlackWorkspaceDto, lane: McpLaneDto | undefined, checking: boolean): SlackAccountRow {
  const name = profile?.name ?? 'Slack', workspace = profile?.workspace ?? '';
  if (!agent.claude) return { name, wrong: 'Needs a Claude account', whose: `${agent.label} can't sign in to Slack. Choose a Claude account below.`, more: ['Remove'] };
  if (lane?.unavailable != null) return { name, wrong: `${agent.label} is not ready`, whose: lane.unavailable, action: 'Try again' };
  const found = lane?.servers.find(server => server.serverId === serverId);
  if (checking || found === undefined) return { name: 'Checking Slack', whose: `With ${agent.label}`, busy: true };
  switch (found.state) {
    case 'CONNECTED':
      return profile === null ? { name: 'Signed in', whose: 'Reading who you are in Slack', busy: true, more: ['Sign in again', 'Sign out'] }
        : { name, whose: [workspace, `with ${agent.label}`].filter(part => part !== '').join(' · '), more: ['Sign in again', 'Sign out'] };
    case 'SIGN_IN_NEEDED':
      return profile === null ? { name: 'Not signed in', whose: `Sign in through ${agent.label} so @Slack can read this workspace.`, action: 'Sign in', more: ['Remove'] }
        : { name, wrong: 'Signed out', whose: workspace, action: 'Sign in', more: ['Sign out'] };
    case 'WAITING': return { name: 'Waiting for the browser', whose: 'Finish signing in to Slack on the page that opened.', busy: true, action: 'Cancel' };
    case 'FAILED': return { name, wrong: 'Could not be reached', whose: found.detail ?? 'Try again in a moment.', action: 'Try again' };
    case 'UNKNOWN': return { name: 'Not checked yet', whose: `With ${agent.label}`, action: 'Try again' };
  }
}

const MORE: Record<'Sign in again' | 'Sign out' | 'Remove', Pick<MoreItem, 'icon' | 'destructive'>> = {
  'Sign in again': { icon: <RefreshCw aria-hidden="true" /> },
  'Sign out': { icon: <LogOut aria-hidden="true" />, destructive: true },
  Remove: { icon: <Trash2 aria-hidden="true" />, destructive: true },
};

/** Settings → Slack: every Slack workspace `@Slack` reads, each with its sign-in and its agent, plus Add and Remove. */
export function SlackConnections({ onOpenModels }: { onOpenModels: () => void }) {
  const view = useSlackView();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [models, setModels] = useState<ModelSettingsDto | null>(null);
  const { lanes, error: laneError, act, recheck, isChecking } = useMcpLanes(null);
  const checked = useRef(new Set<string>());
  const reading = useRef(new Set<string>());
  // A Codex workspace's last failed read, by workspace: it shows on the row rather than over the page.
  const [codexFailures, setCodexFailures] = useState<Record<string, string>>({});

  const read = useCallback(() => window.bridge.getSlack().then(next => { setError(null); publishSlackView(next); }, failure => setError(errorMessage(failure))), []);
  useEffect(() => {
    void read();
    window.bridge.getModelSettings().then(setModels, () => {});
  }, [read]);

  // Each workspace's sign-in is its own agent's: check each pair once, as it first appears.
  const pairs = view?.workspaces.filter(workspace => workspace.agent.claude).map(workspace => `${workspace.serverId} ${workspace.agent.laneId}`).join(',') ?? '';
  useEffect(() => {
    pairs.split(',').filter(pair => pair !== '' && !checked.current.has(pair)).forEach(pair => {
      checked.current.add(pair);
      const [serverId, laneId] = pair.split(' ');
      void recheck([serverId], laneId);
    });
  }, [pairs, recheck]);

  const laneOf = (workspace: SlackWorkspaceDto) => lanes?.find(entry => entry.laneId === workspace.agent.laneId);
  const unread = view?.workspaces
    .filter(workspace => workspace.profile === null && (workspace.codex
      ? codexFailures[workspace.serverId] === undefined
      : laneOf(workspace)?.servers.find(server => server.serverId === workspace.serverId)?.state === 'CONNECTED'))
    .map(workspace => workspace.serverId).join(' ') ?? '';
  const codexIds = view?.workspaces.filter(workspace => workspace.codex).map(workspace => workspace.serverId) ?? [];
  // A sign-in that just finished names no one yet; Slack's own profile says who it is.
  useEffect(() => {
    unread.split(' ').filter(id => id !== '' && !reading.current.has(id)).forEach(serverId => {
      reading.current.add(serverId);
      void readProfile(serverId);
    });
    // readProfile only reads the bridge and sets state, so the ids that need it are the effect's whole input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread]);

  function readProfile(serverId: string): Promise<void> {
    const codex = codexIds.includes(serverId);
    return window.bridge.readSlackProfile(serverId).then(next => {
      publishSlackView(next);
      if (codex) setCodexFailures(({ [serverId]: _, ...rest }) => rest);
    }, failure => {
      if (codex) setCodexFailures(failures => ({ ...failures, [serverId]: errorMessage(failure) }));
      else setError(errorMessage(failure));
    }).finally(() => { reading.current.delete(serverId); });
  }

  if (view === null) return error === null ? <Loading>Loading Slack…</Loading> : <Failure title="Couldn’t load Slack" why={error} onRetry={read} />;

  const step = async (work: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await work();
    }
    catch (failure) {
      setError(errorMessage(failure));
    }
    finally {
      setBusy(false);
    }
  };

  const run = (action: SlackAction, workspace: SlackWorkspaceDto) => step(async () => {
    const { serverId, agent } = workspace;
    if (action === 'Remove') publishSlackView(await window.bridge.removeSlackWorkspace(serverId));
    else if (workspace.codex) {
      reading.current.add(serverId);
      await readProfile(serverId);
    }
    else if (action === 'Sign out') {
      publishSlackView(await window.bridge.signOutSlack(serverId));
      await recheck([serverId], agent.laneId);
    }
    // The account is asked anew, and its row keeps what it says until then.
    else if (action === 'Try again') await act(serverId, agent.laneId, 'Reconnect');
    else await act(serverId, agent.laneId, action === 'Cancel' ? 'Cancel' : 'Sign in');
  });

  // A new Slack workspace starts its sign-in at once; Slack's page asks which workspace.
  const add = () => step(async () => {
    const next = await window.bridge.addSlackWorkspace();
    publishSlackView(next);
    const added = next.workspaces.find(workspace => !view.workspaces.some(known => known.serverId === workspace.serverId));
    if (added !== undefined && added.agent.claude) await act(added.serverId, added.agent.laneId, 'Sign in');
  });

  const addCodex = (value: string) => step(async () => {
    const separator = value.indexOf('::');
    publishSlackView(await window.bridge.addSlackCodexWorkspace({ configId: value.slice(0, separator), model: value.slice(separator + 2) }));
  });

  const choose = async (workspace: SlackWorkspaceDto, value: string) => {
    const separator = value.indexOf('::');
    const next = await window.bridge.chooseSlackAgent(workspace.serverId,
      value === DEFAULT_AGENT ? null : { configId: value.slice(0, separator), model: value.slice(separator + 2) });
    publishSlackView(next);
    if (workspace.codex) setCodexFailures(({ [workspace.serverId]: _, ...rest }) => rest);
    const chosen = next.workspaces.find(entry => entry.serverId === workspace.serverId);
    if (chosen !== undefined && chosen.agent.claude) void recheck([chosen.serverId], chosen.agent.laneId);
  };

  const removeAll = () => step(async () => {
    publishSlackView(await window.bridge.removeSlack());
    setRemoving(false);
  });

  // A Claude account signs in to Slack here; a Codex account reaches the Slack app connected in the Codex app, one workspace each.
  const laneOfOption = (value: string) => value.slice(0, value.indexOf('::'));
  const claudeOptions = models === null ? [] : modelOptions(models).filter(option => providerBrand(laneOfOption(option.value)) === 'claude');
  const codexOptions = models === null ? [] : modelOptions(models).filter(option => codexLane(laneOfOption(option.value)));
  const codexTaken = (except: string | null) => new Set(view.workspaces.filter(workspace => workspace.codex && workspace.serverId !== except).map(workspace => workspace.agent.laneId));
  const freeCodex = codexOptions.filter(option => !codexTaken(null).has(laneOfOption(option.value)));
  // The Messages model's Codex account first, when it is one.
  const nextCodex = freeCodex.find(option => laneOfOption(option.value) === view.laneId) ?? freeCodex[0];
  const canAddCodex = nextCodex !== undefined && view.workspaces.length < MAX_WORKSPACES;
  const adds: { label: string; icon: ReactNode; run: () => Promise<void> }[] = [
    ...view.claude && view.workspaces.length < MAX_WORKSPACES ? [{ label: 'Sign in with Claude', icon: <ProviderIcon id="claude" size={16} />, run: add }] : [],
    ...canAddCodex ? [{ label: 'Through the Codex app', icon: <ProviderIcon id="codex" size={16} />, run: () => addCodex(nextCodex.value) }] : [],
  ];
  const addAnother = adds.length > 1 ? <AddMenu label="Add a Slack workspace" busy={busy} items={adds} />
    : adds.length === 1 ? <AddAction pictures label="Add a Slack workspace" busy={busy} onClick={adds[0].run} /> : undefined;
  const problem = error ?? laneError;
  return (
    <>
      {problem !== null && <div className="setw-error" role="alert">{problem}</div>}

      {view.workspaces.length === 0 && (
        <SettingsCard>
          <SettingsRow icon={<span className="setw-tile"><SlackMark size={16} /></span>} title="Slack is not added"
            subtitle={view.claude || canAddCodex ? 'Add Slack so @Slack in the Assistant can read it. Home\'s Slack cards come from Slack pages in the browser.'
              : `Messages uses ${view.laneLabel}. Slack works with Claude or Codex accounts, so choose one for Messages first.`}>
            {view.claude && <WaitButton variant="outline" className="setw-btn" busy={busy} onClick={add}>Add Slack</WaitButton>}
            {canAddCodex && <WaitButton variant="outline" className="setw-btn" busy={busy} onClick={() => addCodex(nextCodex.value)}>Add with Codex</WaitButton>}
            {!view.claude && !canAddCodex && <Button type="button" variant="outline" className="setw-btn" onClick={onOpenModels}>Open Models</Button>}
          </SettingsRow>
        </SettingsCard>
      )}

      {view.workspaces.map((workspace, index) => {
        const row = workspace.codex
          ? codexAccountRow(workspace, codexFailures[workspace.serverId])
          : slackAccountRow(workspace, laneOf(workspace), isChecking(workspace.serverId, workspace.agent.laneId));
        // Each Slack workspace goes by its own name once there are two.
        const name = view.workspaces.length < 2 ? 'Account' : workspace.profile?.workspace || 'New Slack workspace';
        const agentValue = workspace.agent.explicit ? `${workspace.agent.laneId}::${workspace.agent.model}` : DEFAULT_AGENT;
        const { action, more = [] } = row;
        return (
          <Fragment key={workspace.serverId}>
            <div className="setw-section"><span className="setw-section-title">{name}</span></div>
            <SettingsCard footer={index === view.workspaces.length - 1 ? addAnother : undefined}>
              <AccountRow name={row.name} wrong={row.wrong} whose={row.whose}
                picture={workspace.profile?.workspace && !row.busy ? <WorkspaceFace name={workspace.profile.workspace} /> : <span className="setw-tile">{row.busy ? <Spinner size={16} /> : <SlackMark size={16} />}</span>}>
                {action !== undefined && <WaitButton variant="outline" className="setw-btn" busy={busy} onClick={() => run(action, workspace)}>{action}</WaitButton>}
                {more.length > 0 && <MoreMenu label="More for this Slack account" busy={busy} items={more.map(each => ({ label: each, ...MORE[each], run: () => run(each, workspace) }))} />}
              </AccountRow>
              <SettingsRow title="Agent" subtitle={workspace.codex ? 'Reads this workspace for @Slack through its Slack app' : 'Signs in to this workspace and reads it for @Slack'}>
                <SelectPill wide ariaLabel={`Agent for ${name === 'Account' ? 'Slack' : name}`} value={agentValue}
                  label={workspace.agent.explicit ? agentName(workspace.agent) : `Default · ${agentName(workspace.agent)}`}
                  icon={<ProviderIcon id={workspace.agent.laneId} />}
                  options={workspace.codex
                    ? codexOptions.filter(option => !codexTaken(workspace.serverId).has(laneOfOption(option.value)))
                    : [{ value: DEFAULT_AGENT, label: 'Default', note: 'Messages in Settings → Models' }, ...claudeOptions]}
                  onSelect={value => choose(workspace, value)} />
              </SettingsRow>
            </SettingsCard>
          </Fragment>
        );
      })}

      {view.workspaces.length > 0 && (
        <SettingsCard>
          <SettingsRow title="Remove Slack" subtitle="Signs out of every Slack workspace @Slack reads. A Slack group in the browser keeps its own sign-ins.">
            <Button type="button" variant="outline" className="setw-btn" disabled={busy} onClick={() => { setError(null); setRemoving(true); }}>Remove</Button>
          </SettingsRow>
        </SettingsCard>
      )}
      {removing && (
        <ConfirmDialog title="Remove Slack?" confirmLabel="Remove" destructive pending={busy} error={error} onConfirm={() => void removeAll()} onCancel={() => setRemoving(false)}>
          Shifting signs out of every Slack workspace @Slack reads. Slack itself keeps everything.
        </ConfirmDialog>
      )}
    </>
  );
}
