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
import { ConfirmDialog } from '../ConfirmDialog';
import type { IdeUnsavedChanges } from './contracts';

/** The code in a screen's editor that is not saved: `track` hears of it, and `ask` runs what drops it once `question` is answered with yes. */
export function useUnsavedCode() {
  const unsaved = useRef<IdeUnsavedChanges>({ files: [], drafts: 0 });
  const [asked, setAsked] = useState<{ changes: IdeUnsavedChanges; act: () => void } | null>(null);
  const track = useCallback((changes: IdeUnsavedChanges) => { unsaved.current = changes; }, []);
  const ask = useCallback((act: () => void) => {
    const changes = unsaved.current;
    if (changes.files.length === 0 && changes.drafts === 0) act();
    else setAsked({ changes, act });
  }, []);
  const question = asked !== null && <ConfirmDialog title="Discard unsaved changes?" confirmLabel="Discard"
    onConfirm={() => { setAsked(null); asked.act(); }} onCancel={() => setAsked(null)}>
    <UnsavedChanges {...asked.changes} />
  </ConfirmDialog>;
  return { track, ask, question };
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
