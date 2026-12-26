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
package io.github.shiftinglabs.shifting.app.service.hosting;

import io.github.shiftinglabs.shifting.app.repository.github.GitHubReadScope;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.springframework.stereotype.Component;

import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.core.hosting.HostingServer.GITHUB_COM;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PUBLIC;
import static java.util.Objects.requireNonNull;

/** Follows the watch list, so a private repository is read from the moment it is watched until it is unwatched. */
@Component
public class GitHubReadScopes
{
    private final WorkspaceStore workspaces;
    private final HostingIdentityStore identities;

    public GitHubReadScopes(WorkspaceStore workspaces, HostingIdentityStore identities)
    {
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.identities = requireNonNull(identities, "identities is null");
    }

    public GitHubReadScope current()
    {
        return new GitHubReadScope(workspaces.findAll().stream()
                .filter(workspace -> workspace.server().equals(GITHUB_COM) && !isPublic(workspace))
                .map(Workspace::monitoredRepository)
                .map(RepoRef::fullName)
                .collect(toImmutableSet()));
    }

    private boolean isPublic(Workspace workspace)
    {
        return workspaces.findHostingRepositoryId(workspace.id()).filter(id -> identities.visibility(id) == PUBLIC).isPresent();
    }
}
