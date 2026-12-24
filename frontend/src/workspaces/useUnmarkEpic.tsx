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

import React, { useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import type { Bridge } from '../types';
import { useAsyncAction } from '../useAsyncAction';

type Asked = { leaving: number | null; unmark: () => Promise<void> };

/**
 * Asks before unmarking an Epic that has work, because its Epic view goes with the marker: the work stays in Work items without the Epic. An Epic without work is unmarked at once.
 */
export function useUnmarkEpic(bridge: () => Pick<Bridge, 'listWorkItems'> = () => window.bridge): {
  /** `unmark` rejects when it could not be done. So does this for an Epic without work; else the question stays and says why. */
  request: (workspaceId: string | null, epicId: string, unmark: () => Promise<void>) => Promise<void>;
  dialog: React.ReactNode;
} {
  const [asked, setAsked] = useState<Asked | null>(null);
  const { busy, error, setError, run } = useAsyncAction();
  const request = async (workspaceId: string | null, epicId: string, unmark: () => Promise<void>): Promise<void> => {
    let leaving: number | null = 0;
    if (workspaceId !== null) {
      try { leaving = (await bridge().listWorkItems(workspaceId)).filter((item) => item.epicId === epicId).length; }
      catch { leaving = null; }
    }
    if (leaving === 0) return unmark();
    setError(null);
    setAsked({ leaving, unmark });
  };
  const dialog = asked === null ? null : (
    <ConfirmDialog title="Unmark as Epic?" confirmLabel="Unmark" destructive pending={busy} error={error} onCancel={() => setAsked(null)}
      onConfirm={() => { void run(async () => { await asked.unmark(); setAsked(null); }); }}>
      <p>{asked.leaving === null ? 'Its work leaves the Epic.' : `${asked.leaving} work items leave the Epic.`} All work items, descriptions and task history stay in Work items.</p>
    </ConfirmDialog>
  );
  return { request, dialog };
}
