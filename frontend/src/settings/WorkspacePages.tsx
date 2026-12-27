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
import { Button } from '@shifting/ui/slate';
import { useRef, useState } from 'react';
import { clock } from '@shifting/ui/displayText';
import type {
  AgentModelType,
  ModelSettingsDto,
  WorkspaceDto,
  WorkspaceSettingsDto,
} from '../types';
import RepoAvatar from '../RepoAvatar';
import { providerName } from '../pulls/PullRequestWorkspace';
import { RelatedWorkspaceSettings } from '../workspaces/RelatedWorkspaces';
import AccountsCard from './AccountsCard';
import type { CliAccountActions } from './CliAccountDialogs';
import { AgentModelControls, typeLabel, type ModelChoice } from './ModelsPage';
import { Badge, NameField, SaveButton, SaveState, SettingsCard, SettingsRow, Toggle } from './primitives';
import { Unread } from './Unread';

/** Every workspace page says under its title which workspace it edits, because the picker can point anywhere. */
export function WorkspaceLine({ workspace }: { workspace: WorkspaceDto }) {
  return (
    <div className="setw-workspace-line">
      <RepoAvatar github={workspace.hostingServer.provider !== 'GITLAB'} owner={workspace.selectedOwner} repo={workspace.selectedRepo} size={17} />
      <span>{workspace.selectedOwner}/{workspace.selectedRepo}</span>
    </div>
  );
}

export function WorkspaceRepositoryPage({ workspace, settings, unread, onRead, onUnlinkUpstream, onSaveTarget, onResetTarget, onRename }: {
  workspace: WorkspaceDto;
  settings: WorkspaceSettingsDto | null;
  /** Why they could not be read. */
  unread: string | null;
  onRead: () => Promise<void>;
  onUnlinkUpstream: () => Promise<unknown>;
  onSaveTarget: (branch: string) => Promise<void>;
  onResetTarget: () => Promise<void>;
  onRename: (name: string) => Promise<unknown>;
}) {
  const target = settings?.commitsTarget;

  return (
    <div className="setw-page">
      <h1>Repository</h1>
      <WorkspaceLine workspace={workspace} />

      <SettingsCard>
        <SettingsRow title="Name">
          <NameField aria-label="Workspace name" style={{ width: 220 }} name={workspace.name} onSave={onRename} />
        </SettingsRow>
        <div className="setw-row">
          <div className="setw-row-label">Local checkout</div>
          {/* A managed path is long and unwrappable, so it gets the read-only field the tokens use. */}
          <div className="setw-token setw-mono is-wrap">{workspace.localRepositoryPath}</div>
        </div>
        {workspace.upstreamRepositoryId !== null && (
          <SettingsRow title="Linked upstream" badge={<Badge>PRs open here</Badge>}
            subtitle={<span className="setw-mono">{workspace.upstreamOwner}/{workspace.upstreamRepo}</span>}>
            <SaveButton variant="ghost" className="setw-btn is-quiet" unsaved="Not unlinked." onClick={onUnlinkUpstream}>Unlink</SaveButton>
          </SettingsRow>
        )}
      </SettingsCard>

      {workspace.capabilities?.forkWorkflows !== false && <RelatedWorkspaceSettings key={workspace.id} workspace={workspace} />}

      <div className="setw-section"><span className="setw-section-title">Commits</span></div>
      <SettingsCard>
        {target === undefined ? <Unread what="the target branch" error={unread} read={onRead} line /> : <SettingsRow
          title="Default target branch"
          badge={target.overridden ? undefined : <Badge>automatic</Badge>}
          subtitle={target.overridden
            ? 'Cherry-picks and commits land here'
            : `Following this repository's default branch on ${target.remote}`}
        >
          {/* The remote is not editable — it is upstream when one is linked and origin
              otherwise — so it reads as the fixed half of one field rather than a second value. */}
          <span className="setw-branch">
            <span className="setw-mono">{target.remote}/</span>
            <NameField className="setw-mono" aria-label="Default target branch" name={target.branch} onSave={onSaveTarget} />
          </span>
          {target.overridden && <SaveButton variant="link" className="px-1" onClick={onResetTarget}>Use automatic</SaveButton>}
        </SettingsRow>}
      </SettingsCard>
    </div>
  );
}

export function WorkspaceAgentsPage({
  workspace, settings, models, checking, unread, unchecked, onRead, onChoose, onUseGlobal, onCheck, onSignIn, accountActions,
  onAddAntigravityAccount, onRemoveAntigravityAccount, onRestrictAntigravityAccount, onSetReviewer, onSaveSignIn, onRunSignIn,
}: {
  workspace: WorkspaceDto;
  settings: WorkspaceSettingsDto | null;
  models: ModelSettingsDto | null;
  checking: boolean;
  /** Why the settings or the models could not be read. */
  unread: string | null;
  /** Why the check the user asked for failed. */
  unchecked: string | null;
  onRead: () => Promise<void>;
  onChoose: (type: AgentModelType, choice: ModelChoice) => Promise<void>;
  onUseGlobal: (type: AgentModelType) => Promise<void>;
  onCheck: () => Promise<void>;
  /** Opens that lane's sign-in terminal; this is where a blocked composer sends the user. */
  onSignIn?: (providerId: string) => void;
  accountActions?: CliAccountActions;
  onAddAntigravityAccount?: (label: string) => Promise<void>;
  onRemoveAntigravityAccount?: (laneId: string) => Promise<void>;
  onRestrictAntigravityAccount?: (laneId: string) => Promise<void>;
  onSetReviewer?: (on: boolean) => Promise<void>;
  onSaveSignIn?: (command: string, hours: number) => Promise<void>;
  onRunSignIn?: () => Promise<void>;
}) {
  return (
    <div className="setw-page">
      <h1>Model overrides</h1>
      <WorkspaceLine workspace={workspace} />

      <SettingsCard>
        {settings === null || models === null
          ? <Unread what="this workspace’s models" error={unread} read={() => Promise.all([onRead(), models === null && onCheck()])} line />
          : settings.agents.map(agent => (
            <SettingsRow key={agent.type} title={typeLabel(agent.type)}
              subtitle={`${agent.explicit ? 'For this repository' : 'Global default'} · ${agent.label}`}>
              <AgentModelControls agent={agent} settings={models} inheritLink="Use global" onChoose={choice => onChoose(agent.type, choice)} onInherit={() => onUseGlobal(agent.type)} />
            </SettingsRow>
          ))}
      </SettingsCard>

      <div className="setw-footnote">Overrides apply to new tasks in this workspace. Existing tasks keep their original account.</div>
      {settings !== null && <>
        <div className="setw-section"><span className="setw-section-title">Workflow</span></div>
        <SettingsCard>
          <SettingsRow title="Reviewer" subtitle="Reviews each task once before it publishes using the Review model.">
            <Toggle on={settings.reviewer} label="Review each task once before it publishes" disabled={onSetReviewer === undefined}
              onChange={on => onSetReviewer?.(on)} />
          </SettingsRow>
          <SignInRow setting={settings.signIn} onSave={onSaveSignIn} onRun={onRunSignIn} />
        </SettingsCard>
      </>}
      {models !== null && <>
        <AccountsCard repository providers={models.providers} checkedAt={models.checkedAt} checking={checking} unchecked={unchecked} onCheck={onCheck} onSignIn={onSignIn}
          accountActions={accountActions} onAddAntigravityAccount={onAddAntigravityAccount} onRemoveAntigravityAccount={onRemoveAntigravityAccount} onRestrictAntigravityAccount={onRestrictAntigravityAccount} />
        <div className="setw-footnote">An account added here works only in this repository. A Claude account is then used here at once; choose any other above.</div>
      </>}
    </div>
  );
}

const DEFAULT_SIGN_IN_HOURS = 12;

/**
 * The command a turn runs first, outside the agent, when this repository's last sign-in is too old: a company package
 * server's daily browser login, for example.
 */
function SignInRow({ setting, onSave, onRun }: {
  setting: WorkspaceSettingsDto['signIn'];
  onSave?: (command: string, hours: number) => Promise<void>;
  onRun?: () => Promise<void>;
}) {
  const [command, setCommand] = useState<string | null>(null);
  const [hours, setHours] = useState<string | null>(null);
  const commandValue = command ?? setting?.command ?? '';
  const hoursValue = hours ?? String(setting?.hours ?? DEFAULT_SIGN_IN_HOURS);
  const parsedHours = Number(hoursValue);
  const validHours = Number.isInteger(parsedHours) && parsedHours >= 1 && parsedHours <= 720;
  const changed = commandValue.trim() !== (setting?.command ?? '') || (setting !== null && parsedHours !== setting.hours);
  const field = useRef<HTMLInputElement>(null);
  const save = () => onSave?.(commandValue.trim(), parsedHours).then(() => {
    setCommand(now => now === command ? null : now);
    setHours(now => now === hours ? null : now);
    // Save goes now, and the keyboard with it.
    if (field.current?.parentElement?.contains(document.activeElement)) field.current.focus();
  });
  return <>
    <SettingsRow title="Sign in before work" subtitle={setting === null ? 'A command that runs before an agent starts, such as a package server’s login'
      : setting.signedInAt === null ? 'Not signed in yet' : `Last signed in ${clock(setting.signedInAt)}`}>
      {setting !== null && onRun !== undefined && <SaveButton variant="outline" className="setw-btn" unsaved="Not signed in." busy={changed} onClick={onRun}>Run now</SaveButton>}
    </SettingsRow>
    <SaveState>{({ mark, failure }) => <div className="setw-row setw-signin">
      <input ref={field} className="setw-input setw-mono" aria-label="Sign-in command" placeholder="./scripts/login.sh" value={commandValue} onChange={event => setCommand(event.target.value)} />
      <label className="setw-row-sub">every
        <input className="setw-input" type="number" min={1} max={720} aria-label="Sign in again after this many hours" value={hoursValue} onChange={event => setHours(event.target.value)} />
        hours</label>
      {mark}
      <span hidden={!changed}><SaveButton className="setw-btn-primary" tells disabled={onSave === undefined || !changed || !validHours} onClick={save}>Save</SaveButton></span>
      {failure}
    </div>}</SaveState>
  </>;
}

export function WorkspaceAdvancedPage({ workspace, onUnwatch, onDelete }: {
  workspace: WorkspaceDto;
  onUnwatch: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="setw-page">
      <h1>Advanced</h1>
      <WorkspaceLine workspace={workspace} />
      <SettingsCard>
        <SettingsRow title="Unwatch workspace" subtitle="Moves it to Retired and keeps local data">
          <Button variant="outline" type="button" className="setw-btn" onClick={onUnwatch}>Unwatch</Button>
        </SettingsRow>
        <SettingsRow title="Delete local data" subtitle={`Keeps everything on ${providerName(workspace.hostingServer)}`}>
          <Button variant="outline" type="button" className="setw-btn" onClick={onDelete}>Delete…</Button>
        </SettingsRow>
      </SettingsCard>
    </div>
  );
}
