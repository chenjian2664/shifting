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
import { Failure, Loading } from '@shifting/ui/slate';
import { useEffect, useId, useState } from 'react';
import { Check, FolderGit2 } from 'lucide-react';
import { useMenu } from '@shifting/ui/useMenu';
import { Chevron } from '../Chevron';
import { errorMessage } from '../errorMessage';
import RepoAvatar from '../RepoAvatar';
import { repoShort } from '../reviews/model';
import { useRestart } from './useBackgroundRead';

export type RepositoryChoice = { id: string; name: string };

/** The watched repository a message runs in, as a button that lists the others. With `none`, it can name no repository at all. */
export default function RepositoryPicker({ selected, none, disabled = false, onSelect }: {
  /** "owner/repo", or null for `none`. */
  selected: string | null;
  none?: string;
  disabled?: boolean;
  onSelect: (choice: RepositoryChoice | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<RepositoryChoice[] | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [reading, readAgain] = useRestart();
  const menu = useMenu(() => setOpen(false), true);
  const id = useId();
  useEffect(() => {
    if (!open) { setUnread(null); return; }
    let live = true;
    void window.bridge.listWorkspaces().then(list => { if (live) setChoices(list.map(each => ({ id: each.id, name: `${each.monitoredOwner}/${each.monitoredRepo}` }))); },
      (failure: unknown) => { if (live) setUnread(errorMessage(failure)); }).finally(reading.settled);
    return () => { live = false; };
  }, [open, reading]);
  const pick = (choice: RepositoryChoice | null) => {
    setOpen(false);
    onSelect(choice);
  };
  const mark = (name: string, size: number) => {
    const [owner, repo = ''] = name.split('/');
    return <RepoAvatar owner={owner} repo={repo} size={size} />;
  };
  return <div className="agt-picker" onMouseDown={event => event.stopPropagation()}>
    <button type="button" className="agt-compose__chip agt-repo-button" aria-label={`Repository: ${selected ?? none ?? 'none'}`} title={selected ?? none}
      aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined} disabled={disabled} onClick={() => setOpen(now => !now)}>
      {selected === null ? <FolderGit2 size={16} aria-hidden="true" /> : mark(selected, 16)}<span>{selected === null ? none : repoShort(selected)}</span><Chevron open size={12} />
    </button>
    {open && <div ref={menu} id={id} className="agt-picker__card slate-menu" data-soft="menu" role="listbox" aria-label="Choose a repository">
      {/* Alone while the others are read, it would be the one that the next Return picks. */}
      {none !== undefined && (choices !== null || unread !== null) && <button type="button" role="option" aria-selected={selected === null} className="slate-menu__item" onClick={() => pick(null)}>
        <FolderGit2 aria-hidden="true" /><span className="slate-menu__label">{none}</span><span className="slate-menu__check">{selected === null && <Check aria-hidden="true" />}</span>
      </button>}
      {choices === null ? unread !== null ? <Failure line title="Couldn’t load the repositories" why={unread} onRetry={readAgain} /> : <p className="slate-menu__about"><Loading className="p-0">Loading repositories…</Loading></p>
        : choices.length === 0 ? <div className="slate-menu__about">No watched repositories.</div>
          : choices.map(choice => <button key={choice.id} type="button" role="option" aria-selected={choice.name === selected} className="slate-menu__item" onClick={() => pick(choice)}>
            {mark(choice.name, 16)}<span className="slate-menu__label">{choice.name}</span><span className="slate-menu__check">{choice.name === selected && <Check aria-hidden="true" />}</span>
          </button>)}
    </div>}
  </div>;
}
