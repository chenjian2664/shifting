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
import { providerName } from '../pulls/PullRequestWorkspace';
import { useLoaded } from '../settings/saves';
import { Unread } from '../settings/Unread';
import type { WorkspaceDto } from '../types';
import GitLabAccounts from './GitLabAccounts';

export function WorkspaceHostingAccount({ workspace }: { workspace: WorkspaceDto }) {
  // In an object, since a workspace may well have none.
  const { value: chosen, keep, error, read } = useLoaded(async () => ({ id: (await window.bridge.getWorkspaceHosting(workspace.id))?.accountId }));
  return <div className="setw-page">
    <h1>{providerName(workspace.hostingServer)} account</h1><p>{workspace.monitoredOwner}/{workspace.monitoredRepo}</p>
    <p className="setw-footnote">Choose the account this workspace reads and writes with.</p>
    {chosen === null ? <Unread what="this workspace’s account" error={error} read={read} />
      : <GitLabAccounts selected={chosen.id} server={workspace.hostingServer} onSelect={async account => {
        await keep(async () => ({ id: (await window.bridge.setWorkspaceHosting(workspace.id, account.account.id)).accountId }));
      }} />}
  </div>;
}
