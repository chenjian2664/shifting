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
import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { SpaceTile } from '../BrowserTiles';
import { GroupMark, NewGroupDialog } from '../BrowserGroup';
import { GROUP_LIMIT } from '../browserGroups';
import type { BrowserSpace } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { AddAction, Dialog, SelectPill, SettingsCard, SettingsRow } from './primitives';
import { useBrowserState } from './useBrowserState';

const LAST_USED = 'last';

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Unable to update spaces.';
}

/** Names a new space or renames one. */
function NameDialog({ space, onSave, onCancel }: { space: BrowserSpace | null; onSave: (name: string) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(space?.name ?? '');
  const { busy, error, run } = useAsyncAction(message);
  return <Dialog title={space ? `Rename ${space.name}` : 'Add a space'} confirmLabel={space ? 'Rename' : 'Add space'} pending={busy} error={error}
    confirmDisabled={name.trim() === ''} onConfirm={() => void run(() => onSave(name))} onCancel={onCancel}>
    <label className="setw-field-label" htmlFor="browser-space-name">Name</label>
    <input id="browser-space-name" placeholder="Work or Personal" maxLength={40} value={name} disabled={busy}
      onChange={event => setName(event.target.value)} />
    {!space && <div className="setw-dialog-hint">A new space starts signed out of every site, so a second account on a site can stay signed in beside the first.</div>}
  </Dialog>;
}

function DeleteDialog({ space, pages, onDone, onCancel }: { space: BrowserSpace; pages: number; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useAsyncAction(message);
  return <Dialog title={`Delete the ${space.name} ${space.group ? 'group' : 'space'}?`} confirmLabel={space.group ? 'Delete group' : 'Delete space'} danger pending={busy} error={error}
    onCancel={onCancel} onConfirm={() => void run(async () => { await window.bridge.removeBrowserSpace(space.id); onDone(); })}>
    <p>{pages === 0 ? 'It has no open pages.' : `Its ${pages === 1 ? 'page closes' : `${pages} pages close`}.`} You're signed out of every site in it, and its site data is deleted.</p>
  </Dialog>;
}

/** Settings → Browser → Sign-in spaces: each space keeps its own sign-ins. */
export function BrowserSpacesCard() {
  const [naming, setNaming] = useState<BrowserSpace | 'new' | null>(null);
  const [removing, setRemoving] = useState<BrowserSpace | null>(null);
  const [makingGroup, setMakingGroup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = useBrowserState(cause => setError(message(cause)));

  if (state === null) return null;
  // Groups have their own section, and links never open in one.
  const spaces = state.spaces.filter(space => !space.group);
  const groups = state.spaces.filter(space => space.group);
  const { tabs } = state;
  const pagesIn = (space: BrowserSpace) => tabs.filter(tab => tab.spaceId === space.id && tab.url).length;
  const act = (action: Promise<void>) => {
    setError(null);
    void action.catch(cause => setError(message(cause)));
  };
  return <>
    <div className="setw-section">
      <span className="setw-section-title">Sign-in spaces</span>
      <span className="setw-section-note">Each space keeps its own sign-ins, so two accounts on one site can stay signed in.</span>
    </div>
    <SettingsCard footer={<AddAction label="Add a space" onClick={() => setNaming('new')} />}>
      {spaces.map(space => {
        const count = pagesIn(space);
        return <SettingsRow key={space.id} title={<span className="setw-space-name"><SpaceTile space={space} spaces={spaces} />{space.name}</span>}
          subtitle={count === 1 ? '1 page' : `${count} pages`}>
          <Button variant="ghost" size="icon" type="button" aria-label={`Rename ${space.name}`} title="Rename" onClick={() => setNaming(space)}><Pencil size={16} /></Button>
          {spaces.length > 1 && <Button variant="ghost" size="icon" type="button" aria-label={`Delete ${space.name}`} title="Delete"
            onClick={() => setRemoving(space)}><Trash2 size={16} /></Button>}
        </SettingsRow>;
      })}
      <SettingsRow title="Links open in" subtitle="Links from Shifting and from other apps. Links on a page stay in its space.">
        <SelectPill ariaLabel="Links open in" value={state.linksSpace ?? LAST_USED}
          label={spaces.find(space => space.id === state.linksSpace)?.name ?? 'Last space used'}
          options={[{ value: LAST_USED, label: 'Last space used' }, ...spaces.map(space => ({ value: space.id, label: space.name }))]}
          onSelect={value => act(window.bridge.setBrowserLinksSpace(value === LAST_USED ? null : value))} />
      </SettingsRow>
    </SettingsCard>
    <div className="setw-section">
      <span className="setw-section-title">Groups</span>
      <span className="setw-section-note">A group is one entry in the column with up to 8 pages. Its pages stay pinned and keep their own sign-ins; a Slack page is read for Home.</span>
    </div>
    <SettingsCard footer={groups.length < GROUP_LIMIT && <AddAction label="Add a group" onClick={() => setMakingGroup(true)} />}>
      {groups.map(group => {
        const count = pagesIn(group);
        return <SettingsRow key={group.id} title={<span className="setw-space-name"><GroupMark />{group.name}</span>}
          subtitle={count === 1 ? '1 page' : `${count} pages`}>
          <Button variant="ghost" size="icon" type="button" aria-label={`Rename ${group.name}`} title="Rename" onClick={() => setNaming(group)}><Pencil size={16} /></Button>
          <Button variant="ghost" size="icon" type="button" aria-label={`Delete ${group.name}`} disabled={count > 0}
            title={count > 0 ? `Remove its ${count === 1 ? 'page' : `${count} pages`} in the group first` : 'Delete'} onClick={() => setRemoving(group)}><Trash2 size={16} /></Button>
        </SettingsRow>;
      })}
    </SettingsCard>
    {error !== null && <div className="setw-error" role="alert">{error}</div>}
    {makingGroup && <NewGroupDialog onCancel={() => setMakingGroup(false)} onMade={() => setMakingGroup(false)} />}
    {naming !== null && <NameDialog space={naming === 'new' ? null : naming} onCancel={() => setNaming(null)}
      onSave={async name => {
        await (naming === 'new' ? window.bridge.addBrowserSpace(name) : window.bridge.renameBrowserSpace(naming.id, name));
        setNaming(null);
      }} />}
    {removing !== null && <DeleteDialog space={removing} pages={pagesIn(removing)} onDone={() => setRemoving(null)} onCancel={() => setRemoving(null)} />}
  </>;
}
