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
import { useAsyncAction } from '../useAsyncAction';
import { useState } from 'react';
import { taskStartKey } from '../agents/taskStartPreferences';
import { ConfirmDialog } from '../ConfirmDialog';
import type { WorkspaceDto } from '../types';
import { providerName } from '../pulls/PullRequestWorkspace';

export default function DeleteWorkspaceDialog({ workspace, onDeleted, onCancel }: {
  workspace: WorkspaceDto;
  onDeleted: () => void;
  onCancel: () => void;
}) {
  const [finalConfirmation, setFinalConfirmation] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const { busy, error, run } = useAsyncAction();
  const repositoryName = `${workspace.selectedOwner}/${workspace.selectedRepo}`;

  const remove = () => run(async () => {
    await window.bridge.deleteWorkspace(workspace.id, true, confirmation);
    try {
      window.localStorage.removeItem(taskStartKey(workspace.id));
      window.localStorage.removeItem(`sh.home.hiddenTasks.${workspace.id}`);
    }
    catch { /* Storage access must not turn a successful deletion into a reported failure. */ }
    onDeleted();
  });

  return <DeleteWorkspaceConfirmation
    repositoryName={repositoryName}
    provider={providerName(workspace.hostingServer)}
    finalConfirmation={finalConfirmation}
    confirmation={confirmation}
    pending={busy}
    error={error}
    onContinue={() => setFinalConfirmation(true)}
    onConfirmationChange={setConfirmation}
    onDelete={() => { void remove(); }}
    onCancel={onCancel}
  />;
}

export function DeleteWorkspaceConfirmation({
  repositoryName, provider, finalConfirmation, confirmation, pending, error, onContinue, onConfirmationChange, onDelete, onCancel,
}: {
  repositoryName: string;
  /** Where the repository lives, which deleting never touches. */
  provider: string;
  finalConfirmation: boolean;
  confirmation: string;
  pending: boolean;
  error: string | null;
  onContinue: () => void;
  onConfirmationChange: (value: string) => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      key={finalConfirmation ? 'final' : 'disclosure'}
      title={finalConfirmation ? `Permanently delete ${repositoryName}?` : `Delete ${repositoryName} from Shifting?`}
      confirmLabel={finalConfirmation ? 'Delete local data' : 'Continue'}
      confirmDisabled={finalConfirmation && confirmation !== repositoryName}
      pending={pending}
      error={error}
      destructive={finalConfirmation}
      onConfirm={() => {
        if (!finalConfirmation) onContinue();
        else if (confirmation === repositoryName) onDelete();
      }}
      onCancel={onCancel}
    >
      {finalConfirmation ? (
        <>
          <p>This permanently deletes the local checkout, worktrees, task history, and workspace settings. Unsaved and unpushed work will be lost.</p>
          <label className="wss-delete-confirmation">
            <span>Type <strong>{repositoryName}</strong> to confirm.</span>
            <input
              type="text"
              value={confirmation}
              disabled={pending}
              autoComplete="off"
              spellCheck={false}
              onChange={event => onConfirmationChange(event.target.value)}
            />
          </label>
        </>
      ) : (
        <>
          <p>Delete all Shifting local data for this workspace, including its checkout, worktrees, task history, and settings.</p>
          <p>To hide it and keep your local data, choose Unwatch instead.</p>
        </>
      )}
      <p>Nothing on {provider} is deleted.</p>
    </ConfirmDialog>
  );
}
