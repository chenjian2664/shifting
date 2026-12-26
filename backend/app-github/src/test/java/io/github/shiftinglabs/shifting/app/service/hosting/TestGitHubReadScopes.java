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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.repository.github.GitHubReadScope;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingProvider;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.net.URI;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.repository.github.GitHubReadScope.PUBLIC_ONLY;
import static io.github.shiftinglabs.shifting.core.hosting.HostingServer.GITHUB_COM;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestGitHubReadScopes
{
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final HostingIdentityStore identities = mock(HostingIdentityStore.class);
    private final GitHubReadScopes scopes = new GitHubReadScopes(workspaces, identities);

    @Test
    void namesEveryWatchedGitHubRepositoryNotKnownToBePublic()
    {
        when(workspaces.findAll()).thenReturn(ImmutableList.of());
        assertThat(scopes.current()).isEqualTo(PUBLIC_ONLY);
        assertThat(scopes.current().search()).isEqualTo("is:public");

        Workspace open = workspace("open", 1, GITHUB_COM, Optional.of(RepositoryVisibility.PUBLIC));
        Workspace secret = workspace("Secret", 2, GITHUB_COM, Optional.of(RepositoryVisibility.PRIVATE));
        Workspace unsaid = workspace("unsaid", 3, GITHUB_COM, Optional.of(RepositoryVisibility.UNKNOWN));
        Workspace unbound = workspace("unbound", 4, GITHUB_COM, Optional.empty());
        Workspace elsewhere = workspace("elsewhere", 5, new HostingServer(HostingProvider.GITLAB, URI.create("https://gitlab.com"), URI.create("https://gitlab.com/api/v4")),
                Optional.of(RepositoryVisibility.PRIVATE));
        when(workspaces.findAll()).thenReturn(ImmutableList.of(open, secret, unsaid, unbound, elsewhere));

        GitHubReadScope scope = scopes.current();
        assertThat(scope.watched()).containsExactly("company/secret", "company/unbound", "company/unsaid");
        assertThat(scope.search()).isEqualTo("(is:public OR repo:company/secret OR repo:company/unbound OR repo:company/unsaid)");
        assertThat(scope.includes("Company/Secret", false)).isTrue();
        assertThat(scope.includes("company/other", false)).isFalse();
        assertThat(scope.includes("company/other", true)).isTrue();
    }

    private Workspace workspace(String name, long repositoryId, HostingServer server, Optional<RepositoryVisibility> visibility)
    {
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.id()).thenReturn(name);
        when(workspace.server()).thenReturn(server);
        when(workspace.monitoredRepository()).thenReturn(RepoRef.of("Company", name));
        when(workspaces.findHostingRepositoryId(name)).thenReturn(visibility.map(ignored -> repositoryId));
        visibility.ifPresent(value -> when(identities.visibility(repositoryId)).thenReturn(value));
        return workspace;
    }
}
