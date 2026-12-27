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
import { useCallback, useRef, useState } from 'react';
import { useAskedToClose } from '../closeCards';
import { ConfirmDialog } from '../ConfirmDialog';
import type { IdeUnsavedChanges } from './contracts';

const goOn = (act: () => void): void => act();

/**
 * The code in a screen's editor that is not saved: `track` hears of it, and `ask` runs what drops it once `question` is answered with yes.
 * `leave` is for what takes the whole screen's place. In a card it goes on at once, since whatever closes a card asks it first; `left` then
 * hears that it closes.
 */
export function useUnsavedCode(left?: () => void) {
  const changes = useRef<IdeUnsavedChanges>({ files: [], drafts: 0 });
  const [asked, setAsked] = useState<{ changes: IdeUnsavedChanges; yes: () => void; no?: () => void } | null>(null);
  const track = useCallback((next: IdeUnsavedChanges) => { changes.current = next; }, []);
  const unsaved = useCallback(() => changes.current.files.length > 0 || changes.current.drafts > 0, []);
  const open = useCallback((yes: () => void, no?: () => void) => {
    setAsked({ changes: changes.current, yes, no });
    return () => setAsked(null);
  }, []);
  const ask = useCallback((act: () => void) => {
    if (unsaved()) open(act);
    else act();
  }, [open, unsaved]);
  const inCard = useAskedToClose({ unsaved, ask: open, left });
  const question = asked !== null && <ConfirmDialog title="Discard unsaved changes?" confirmLabel="Discard"
    onConfirm={() => { setAsked(null); asked.yes(); }} onCancel={() => { setAsked(null); asked.no?.(); }}>
    <UnsavedChanges {...asked.changes} />
  </ConfirmDialog>;
  return { track, ask, leave: inCard ? goOn : ask, question };
}

export default function UnsavedChanges({ files, drafts }: IdeUnsavedChanges) {
  return <>
    {files.length > 0 && <>
      <p>These files have unsaved edits in Tears of time:</p>
      <ul>{files.map(path => <li key={path}><code>{path}</code></li>)}</ul>
    </>}
    {drafts > 0 && <p>{drafts} unsent text {drafts === 1 ? 'draft remains' : 'drafts remain'} in Tears of time.</p>}
  </>;
}
