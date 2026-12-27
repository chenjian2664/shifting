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
import { useAsyncAction } from '../useAsyncAction';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, FolderGit2, Pencil, Trash2 } from 'lucide-react';
import type { RelatedWorkspaceDto, RepoLineNodeDto, WorkspaceDto, WorkspaceRelationshipDto, WorkspaceRelationshipsDto } from '../types';
import { AccountLine, AddAction, Badge, MoreMenu, Segmented, SelectPill, SettingsCard, SettingsRow } from '../settings/primitives';
import { Unread } from '../settings/Unread';
import RepoAvatar from '../RepoAvatar';
import { relatedWorkspaceRoute, workspaceHasReadableCode } from './model';
import { errorMessage } from '../errorMessage';
import '../css/related-workspaces.css';

const changed = 'shifting:relationships-changed';
const tellChanged = () => { window.dispatchEvent(new Event(changed)); };

export function useRelationships(workspaceId: string) {
  const [data, setData] = useState<WorkspaceRelationshipsDto & { workspaces: WorkspaceDto[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const read = useCallback(() => {
    const current = ++request.current;
    return Promise.resolve().then(() => Promise.all([window.bridge.getWorkspaceRelationships(workspaceId), window.bridge.listWorkspaces()]))
      .then(([relationships, workspaces]) => { if (current === request.current) { setData({ ...relationships, workspaces }); setError(null); } })
      .catch(failure => { if (current === request.current) setError(errorMessage(failure)); });
  }, [workspaceId]);
  useEffect(() => {
    setData(null);
    setError(null);
    const refresh = () => { void read(); };
    refresh();
    window.addEventListener(changed, refresh);
    return () => { request.current += 1; window.removeEventListener(changed, refresh); };
  }, [read]);
  return { data, error, read };
}

export function unavailableReason(link: { unavailableReason?: string | null }, workspace?: WorkspaceDto) {
  return link.unavailableReason ?? (!workspace ? 'Workspace unavailable' : !workspaceHasReadableCode(workspace) ? 'Workspace code is not ready' : null);
}

export const positionLabel: Record<RelatedWorkspaceDto['position'], string> = {
  UPSTREAM: 'Upstream', DOWNSTREAM: 'Downstream', DEPENDENCY: 'Dependency', DEPENDENT: 'Dependent',
};

export function workspaceName(workspaces: WorkspaceDto[], id: string) {
  return workspaces.find(item => item.id === id)?.name ?? id;
}

/** True when the node continues from the one before it; a downstream branch instead names its parent. */
export function continuesLine(line: RepoLineNodeDto[], index: number) {
  return index > 0 && line[index].parentWorkspaceId === line[index - 1].workspaceId;
}

/** The repo line oldest upstream first, with the current workspace marked. */
export function RepoLine({ line, workspaces, current }: { line: RepoLineNodeDto[]; workspaces: WorkspaceDto[]; current: string }) {
  return <ol className="related-line" aria-label="Repo line">
    {line.map((node, index) => <li key={node.workspaceId} className={continuesLine(line, index) ? 'is-joined' : undefined}>
      {continuesLine(line, index) && <ArrowRight size={12} aria-hidden="true" />}
      {index > 0 && !continuesLine(line, index) && node.parentWorkspaceId !== null
        && <span className="related-line-branch">{workspaceName(workspaces, node.parentWorkspaceId)}<ArrowRight size={12} aria-hidden="true" /></span>}
      <span className="related-line-repo" aria-current={node.workspaceId === current ? 'true' : undefined}>{workspaceName(workspaces, node.workspaceId)}</span>
    </li>)}
  </ol>;
}

function ViewLinks({ workspaceId, relatedWorkspaceId, unavailable }: {
  workspaceId: string; relatedWorkspaceId: string; unavailable: string | null;
}) {
  return <span className="related-links">{(['commits', 'context'] as const).map(view => unavailable
    ? <span key={view} role="link" aria-disabled="true" title={unavailable}>{view === 'commits' ? 'Commits' : 'Memory'}</span>
    : <a key={view} href={relatedWorkspaceRoute(workspaceId, relatedWorkspaceId, view)}>
      {view === 'commits' ? 'Commits' : 'Memory'}</a>)}</span>;
}

type Draft = Omit<WorkspaceRelationshipDto, 'kind'> & { kind: WorkspaceRelationshipDto['kind'] | '' };

export function RelatedWorkspaceSettings({ workspace }: { workspace: WorkspaceDto }) {
  const { data, error: loadError, read } = useRelationships(workspace.id);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [existing, setExisting] = useState(false);
  const { busy, error, setError, run } = useAsyncAction();
  const guidanceId = useId();
  const start = () => { setEditing({ workspaceId: '', kind: '', guidance: '', backportByDefault: false }); setExisting(false); setError(null); };
  // Links other workspaces saved to this one; deeper downstream repos only show in the line.
  const linkedHere = data?.related.filter(item => (item.position === 'DOWNSTREAM' || item.position === 'DEPENDENT')
    && (data.line.find(node => node.workspaceId === item.workspaceId)?.parentWorkspaceId ?? workspace.id) === workspace.id) ?? [];
  const linked = (data?.links.length ?? 0) + linkedHere.length > 0;
  const face = (other: WorkspaceDto | undefined) => other === undefined ? <span className="setw-tile"><FolderGit2 size={16} aria-hidden="true" /></span>
    : <RepoAvatar owner={other.monitoredOwner} repo={other.monitoredRepo} size={32} />;
  const trouble = (why: string | null) => why !== null && <div><AccountLine wrong={`${why}. New work there won’t start.`} /></div>;
  return <div className="related-settings">
    <div className="setw-section"><span className="setw-section-title">Related workspaces</span><span className="setw-section-note">Where agents here also look</span></div>
    <SettingsCard footer={linked && editing === null ? <AddAction label="Add a related workspace" onClick={start} /> : undefined}>
      {data !== null && data.line.length > 1 && <RepoLine line={data.line} workspaces={data.workspaces} current={workspace.id} />}
      {(data === null || loadError !== null) && <Unread what="related workspaces" error={loadError} read={read} line />}
      {error !== null && <div className="setw-error" role="alert">{error}</div>}
      {data !== null && !linked && editing === null && <SettingsRow icon={face(undefined)} title="No related workspace yet"
        subtitle={`Add a fork or a dependency, so agents in ${workspace.name} know where else to look.`}>
        <Button variant="outline" type="button" className="setw-btn" onClick={start}>Add workspace</Button>
      </SettingsRow>}
      {data?.links.filter(link => !existing || link.workspaceId !== editing?.workspaceId).map(link => {
        const destination = data.workspaces.find(item => item.id === link.workspaceId);
        const unavailable = unavailableReason(link, destination);
        const name = destination?.name ?? link.workspaceId;
        return <SettingsRow key={link.workspaceId} icon={face(destination)} title={name} badge={<Badge>{link.kind === 'FORK' ? 'Fork' : 'Dependency'}</Badge>} subtitle={unavailable === null && !link.backportByDefault && !link.guidance ? undefined : <>
          {trouble(unavailable)}
          {link.backportByDefault && <div>Upstream in {workspace.name}’s repo line</div>}
          {link.guidance && <div className="related-guidance">{link.guidance}</div>}
        </>}>
          <ViewLinks workspaceId={workspace.id} relatedWorkspaceId={link.workspaceId} unavailable={unavailable} />
          <MoreMenu label={`More for ${name}`} busy={busy} items={[
            { label: 'Edit…', icon: <Pencil aria-hidden="true" />, run: () => { setEditing(link); setExisting(true); setError(null); } },
            { label: 'Remove', icon: <Trash2 aria-hidden="true" />, destructive: true, unsaved: 'Not removed.', run: () => window.bridge.removeWorkspaceRelationship(workspace.id, link.workspaceId).then(tellChanged) },
          ]} />
        </SettingsRow>;
      })}
      {linkedHere.map(link => {
        const other = data?.workspaces.find(item => item.id === link.workspaceId);
        const unavailable = unavailableReason(link, other);
        const name = other?.name ?? link.workspaceId;
        return <SettingsRow key={link.workspaceId} icon={face(other)} title={name} badge={<Badge>{positionLabel[link.position]}</Badge>} subtitle={<>
          {trouble(unavailable)}
          <div>{link.position === 'DOWNSTREAM' ? `Takes changes from ${workspace.name}` : `Uses ${workspace.name}`}. Edit it in {name}.</div>
        </>}>
          <ViewLinks workspaceId={workspace.id} relatedWorkspaceId={link.workspaceId} unavailable={unavailable} />
        </SettingsRow>;
      })}
      {editing !== null && <form className="related-form" onSubmit={event => {
        event.preventDefault();
        if (editing.workspaceId && editing.kind && !busy) void run(async () => {
          await window.bridge.saveWorkspaceRelationship(workspace.id,
            { workspaceId: editing.workspaceId, kind: editing.kind as WorkspaceRelationshipDto['kind'], guidance: editing.guidance, backportByDefault: editing.backportByDefault });
          setEditing(null);
          tellChanged();
        });
      }}>
        <span className="related-field-label">Workspace</span>
        <SelectPill ariaLabel="Related workspace" value={editing.workspaceId} disabled={busy || existing} align="left" wide
          label={data?.workspaces.find(candidate => candidate.id === editing.workspaceId)?.name ?? (editing.workspaceId || 'Choose a watched workspace')}
          options={(data?.workspaces ?? []).map(candidate => {
            const same = candidate.id === workspace.id || candidate.monitoredRepositoryId === workspace.monitoredRepositoryId;
            const linked = data?.links.some(link => link.workspaceId === candidate.id) && candidate.id !== editing.workspaceId;
            const unavailable = !workspaceHasReadableCode(candidate);
            const reason = same ? 'Same project' : linked ? 'Already related' : unavailable ? 'Code unavailable' : undefined;
            return { value: candidate.id, label: candidate.name, disabled: !!reason, note: reason, disabledReason: reason };
          })} onSelect={value => setEditing({ ...editing, workspaceId: value })} />
        <span className="related-field-label">Type</span><div>
          <Segmented label="Relationship type" value={editing.kind}
            options={[{ value: 'FORK', label: 'Fork', disabled: busy }, { value: 'DEPENDENCY', label: 'Dependency', disabled: busy }]}
            onChange={kind => setEditing({ ...editing, kind: kind as Draft['kind'], backportByDefault: kind === 'FORK' && editing.backportByDefault })} />
          <p className="related-hint">{editing.kind === 'FORK' ? 'Our code builds on this project. Read, investigate, and backport when requested.'
            : editing.kind === 'DEPENDENCY' ? 'We use this library. Read and investigate; no cherry-picks or backports between these projects.'
              : `Choose how ${workspace.name} relates to it.`}</p>
        </div>
        {editing.kind === 'FORK' && <><span className="related-field-label">Repo line</span><div>
          <label><input type="checkbox" checked={editing.backportByDefault} disabled={busy}
            onChange={event => setEditing({ ...editing, backportByDefault: event.target.checked })} /> Use as {workspace.name}’s upstream</label>
          <p className="related-hint">Commits and backports follow the repo line: changes flow from here into {workspace.name}, then to the repos that take
            changes from {workspace.name}. With only one Fork, it’s the upstream automatically. Saving this setting does not start work.</p>
        </div></>}
        <label className="related-field-label" htmlFor={guidanceId}>Guidance</label><div>
          <textarea id={guidanceId} className="setw-input" aria-label="Relationship guidance" maxLength={500} rows={3}
            placeholder={'When should the agent consult it? Add version hints, e.g. “The dependency version is declared in pom.xml.”'}
            value={editing.guidance} disabled={busy} onChange={event => setEditing({ ...editing, guidance: event.target.value })} />
          <div className="related-guidance-help"><span>Read by the agent every turn.</span><span>{editing.guidance.length}/500</span></div>
        </div>
        <div className="related-form-actions">
          <Button variant="outline" type="button" className="setw-btn" disabled={busy} onClick={() => { setEditing(null); setError(null); }}>Cancel</Button>
          <Button type="submit" className="setw-btn-primary" pending={busy} disabled={!editing.workspaceId || !editing.kind}>{existing ? 'Save' : 'Add'}</Button>
        </div>
      </form>}
    </SettingsCard>
    {linked && <div className="setw-footnote">A link also shows in the other workspace. From a fork, Commits can read and cherry-pick.</div>}
  </div>;
}
