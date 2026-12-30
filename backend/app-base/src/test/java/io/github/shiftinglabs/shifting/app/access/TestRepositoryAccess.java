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
package io.github.shiftinglabs.shifting.app.access;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Actor;
import io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Role;
import io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Target;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.WorkspaceHostingBinding;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.access.RepositoryAccess.ASSISTANT_ACTOR;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.PUBLISH;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.READ;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.SHARE;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.WRITE;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PRIVATE;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PUBLIC;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.UNKNOWN;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class TestRepositoryAccess
{
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final HostingIdentityStore identities = mock(HostingIdentityStore.class);
    private final RepositoryAccess access = new RepositoryAccess(new DefaultWorkspaceAccessControl(), workspaces, identities);

    @BeforeEach
    void setUp()
    {
        repository("source", 1);
        repository("target", 2);
        when(identities.visibility(1)).thenReturn(PUBLIC);
        when(identities.visibility(2)).thenReturn(PRIVATE);
    }

    @Test
    void delegationChangesTheWorkerWithoutChangingTheCaller()
    {
        Actor source = access.actor("source", Optional.of("parent"));
        Actor worker = access.actor("target", Optional.of("worker"));
        assertThat(source.role()).contains(Role.PUBLIC_AGENT);
        assertThat(worker.role()).contains(Role.PRIVATE_AGENT);
        assertThat(access.allows(source, "source", READ)).isTrue();
        assertThat(access.allows(source, "target", SHARE)).isTrue();
        assertThat(access.allows(source, "target", READ)).isFalse();
        assertThat(access.allows(source, "target", WRITE)).isFalse();
        assertThat(access.allows(source, "target", PUBLISH)).isFalse();
        assertThat(access.allows(worker, "source", READ)).isTrue();
        assertThat(access.allows(worker, "source", WRITE)).isFalse();
        assertThat(access.allows(worker, "source", PUBLISH)).isFalse();
        assertThat(access.allows(worker, "target", WRITE)).isTrue();
        assertThat(access.allows(worker, "target", PUBLISH)).isTrue();
        assertThat(access.allows(ASSISTANT_ACTOR, "target", READ)).isTrue();
        assertThat(access.allows(ASSISTANT_ACTOR, "target", WRITE)).isFalse();
        RepositoryAccess.as(source).run(() -> {
            RepositoryAccess.as(worker).run(() -> assertThat(RepositoryAccess.caller()).isEqualTo(worker));
            assertThat(RepositoryAccess.caller()).isEqualTo(source);
        });
        assertThat(RepositoryAccess.caller().role()).isEmpty();
    }

    @Test
    void publicAgentsCanPublishToPublicRepositoriesOutsideAnyWorkspace()
    {
        URI url = URI.create("https://example.org/team/other");
        HostingRepository other = new HostingRepository(3, 8, "3", "team/other", url, url, Optional.empty(), Optional.empty());
        when(identities.findRepository(3)).thenReturn(Optional.of(other));
        when(identities.visibility(3)).thenReturn(PUBLIC);
        when(workspaces.findHostingBindings(3)).thenReturn(ImmutableList.of());
        Actor agent = access.actor("source", Optional.of("parent"));
        Actor worker = access.actor("target", Optional.of("worker"));
        assertThat(access.allows(agent, 3L, READ)).isTrue();
        assertThat(access.allows(agent, 3L, WRITE)).isTrue();
        assertThat(access.allows(agent, 3L, SHARE)).isTrue();
        assertThat(access.checkPublish(agent, other, PUBLIC)).isEmpty();
        assertThat(access.allows(worker, 3L, READ)).isTrue();
        assertThat(access.allows(worker, 3L, PUBLISH)).isFalse();

        when(identities.visibility(3)).thenReturn(PRIVATE);
        assertThat(access.allows(agent, 3L, PUBLISH)).isFalse();
        assertThat(access.allows(worker, 3L, PUBLISH)).isFalse();
    }

    @Test
    void aPublicUpstreamDoesNotExposeThePrivateCheckoutToOtherWorkspaces()
    {
        when(workspaces.findHostingBinding("target")).thenReturn(Optional.of(new WorkspaceHostingBinding("target", 9, 2, Optional.of(1L))));
        when(workspaces.findHostingBinding("alias")).thenReturn(Optional.of(new WorkspaceHostingBinding("alias", 9, 2, Optional.empty())));
        Actor actor = access.actor("target", Optional.empty());
        assertThat(actor.role()).contains(Role.PUBLIC_AGENT);
        assertThat(access.allows(actor, "target", READ)).isTrue();
        assertThat(access.allows(actor, "target", WRITE)).isTrue();
        assertThat(access.allows(actor, "source", READ)).isTrue();
        assertThat(access.allows(actor, "source", WRITE)).isTrue();
        assertThat(access.allows(actor, "source", PUBLISH)).isTrue();
        assertThat(access.allows(actor, "source", SHARE)).isTrue();
        assertThat(access.allows(actor, "alias", READ)).isFalse();
        assertThat(access.allows(actor, "alias", WRITE)).isFalse();
        assertThat(access.allows(actor, "alias", PUBLISH)).isFalse();
        Actor other = access.actor("source", Optional.empty());
        assertThat(access.allows(other, "target", READ)).isFalse();
        assertThat(access.allows(other, "target", WRITE)).isFalse();
        assertThat(access.allows(other, "target", PUBLISH)).isFalse();
    }

    @Test
    void thePolicyDecidesOnceForTheWholeWorkspaceIncludingBothSidesOfAFork()
    {
        when(workspaces.findHostingBinding("target")).thenReturn(Optional.of(new WorkspaceHostingBinding("target", 9, 2, Optional.of(1L))));
        WorkspaceAccessControl policy = mock(WorkspaceAccessControl.class);
        RepositoryAccess custom = new RepositoryAccess(policy, workspaces, identities);
        Actor caller = RepositoryAccess.caller();
        Target source = new Target(Optional.of("source"), true);
        Target mixed = new Target(Optional.of("target"), false);
        when(policy.allows(caller, source, READ)).thenReturn(true);
        when(policy.allows(caller, mixed, READ)).thenReturn(false);

        assertThat(custom.allows(caller, "source", READ)).isTrue();
        assertThat(custom.allows(caller, "target", READ)).isFalse();
        verify(policy).allows(caller, source, READ);
        verify(policy).allows(caller, mixed, READ);
        verifyNoMoreInteractions(policy);
    }

    @Test
    void publishingToAnotherWorkspaceAlsoRequiresPermissionToShareWithIt()
    {
        WorkspaceAccessControl policy = mock(WorkspaceAccessControl.class);
        RepositoryAccess custom = new RepositoryAccess(policy, workspaces, identities);
        Actor worker = custom.actor("target", Optional.of("worker"));
        Target destination = new Target(Optional.of("source"), true);
        when(policy.allows(worker, destination, PUBLISH)).thenReturn(true);
        when(policy.allows(worker, destination, SHARE)).thenReturn(false);

        assertThat(custom.allows(worker, "source", PUBLISH)).isFalse();
        verify(policy).allows(worker, destination, PUBLISH);
        verify(policy).allows(worker, destination, SHARE);
        verifyNoMoreInteractions(policy);
    }

    @Test
    void aSharedUpstreamRequiresAllApplicablePermissionsUnlessTheTaskHasItsOwnBinding()
    {
        WorkspaceAccessControl policy = mock(WorkspaceAccessControl.class);
        RepositoryAccess custom = new RepositoryAccess(policy, workspaces, identities);
        var direct = workspaces.findHostingBinding("source").orElseThrow();
        var fork = new WorkspaceHostingBinding("target", 9, 2, Optional.of(1L));
        when(workspaces.findHostingBinding("target")).thenReturn(Optional.of(fork));
        when(workspaces.findHostingBindings(1)).thenReturn(ImmutableList.of(direct, fork));
        HostingRepository upstream = identities.findRepository(1).orElseThrow();

        Actor user = RepositoryAccess.caller();
        assertThat(access.checkPublish(user, upstream, PUBLIC)).isEmpty();
        assertThat(access.allows(ASSISTANT_ACTOR, 1L, READ)).isTrue();
        Target visible = new Target(Optional.of("source"), true);
        Target mixed = new Target(Optional.of("target"), false);
        when(policy.allows(user, visible, PUBLISH)).thenReturn(true);
        assertThatThrownBy(() -> custom.checkPublish(user, upstream, PUBLIC)).hasMessage(RepositoryAccess.DENIED);
        verify(policy).allows(user, visible, PUBLISH);
        verify(policy).allows(user, mixed, PUBLISH);

        Actor worker = custom.actor("target", Optional.empty());
        when(policy.allows(worker, mixed, PUBLISH)).thenReturn(true);
        assertThat(custom.checkPublish(worker, upstream, PUBLIC)).contains("target");
        verify(policy).allows(worker, mixed, PUBLISH);
        verifyNoMoreInteractions(policy);
        when(identities.visibility(2)).thenReturn(UNKNOWN);
        assertThatThrownBy(() -> access.checkPublish(user, upstream, PUBLIC)).hasMessage(RepositoryAccess.DENIED);
    }

    @Test
    void aHostedWriteUsesTheMatchingWorkspaceAndTheLiveVisibility()
    {
        WorkspaceAccessControl policy = mock(WorkspaceAccessControl.class);
        RepositoryAccess custom = new RepositoryAccess(policy, workspaces, identities);
        var binding = workspaces.findHostingBinding("target").orElseThrow();
        when(workspaces.findHostingBindings(2)).thenReturn(ImmutableList.of(binding));
        HostingRepository repository = identities.findRepository(2).orElseThrow();
        Target target = new Target(Optional.of("target"), true);

        assertThatThrownBy(() -> custom.checkPublish(ASSISTANT_ACTOR, repository, PUBLIC)).hasMessage(RepositoryAccess.DENIED);
        verify(policy).allows(ASSISTANT_ACTOR, target, PUBLISH);
        verifyNoMoreInteractions(policy);
    }

    @Test
    void accountOnlyReadsHaveNoWorkspaceAndUseTheHostedRepositoryVisibility()
    {
        WorkspaceAccessControl policy = mock(WorkspaceAccessControl.class);
        RepositoryAccess custom = new RepositoryAccess(policy, workspaces, identities);
        Target visible = new Target(Optional.empty(), true);
        Target hidden = new Target(Optional.empty(), false);
        when(policy.allows(ASSISTANT_ACTOR, visible, READ)).thenReturn(true);

        assertThat(custom.allows(ASSISTANT_ACTOR, 1L, READ)).isTrue();
        assertThat(custom.allows(ASSISTANT_ACTOR, 2L, READ)).isFalse();
        verify(policy).allows(ASSISTANT_ACTOR, visible, READ);
        verify(policy).allows(ASSISTANT_ACTOR, hidden, READ);
        verifyNoMoreInteractions(policy);
    }

    @Test
    void missingBindingsAndUnknownVisibilityCannotBeAllowedByACustomPolicy()
    {
        WorkspaceAccessControl policy = mock(WorkspaceAccessControl.class);
        RepositoryAccess custom = new RepositoryAccess(policy, workspaces, identities);
        Actor caller = RepositoryAccess.caller();
        when(workspaces.findHostingBinding("target")).thenReturn(Optional.of(new WorkspaceHostingBinding("target", 9, 2, Optional.of(1L))));
        when(identities.visibility(1)).thenReturn(UNKNOWN);

        assertThat(custom.allows(caller, "missing", READ)).isFalse();
        assertThat(custom.allows(caller, "source", READ)).isFalse();
        assertThat(custom.allows(caller, "target", READ)).isFalse();
        assertThat(custom.allows(caller, 1L, READ)).isFalse();
        assertThat(custom.allows(caller, 3L, READ)).isFalse();
        verifyNoInteractions(policy);
    }

    @Test
    void aPolicyFailureDoesNotExposeItsMessageOrCause()
    {
        RepositoryAccess offline = new RepositoryAccess((_, _, _) -> {
            throw new IllegalStateException("sensitive provider failure");
        }, workspaces, identities);
        assertThatThrownBy(() -> offline.allows(RepositoryAccess.caller(), "target", SHARE))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Cannot verify workspace access.")
                .hasNoCause();
    }

    private void repository(String name, long id)
    {
        when(workspaces.findHostingBinding(name)).thenReturn(Optional.of(new WorkspaceHostingBinding(name, 9, id, Optional.empty())));
        URI url = URI.create("https://example.org/team/" + name);
        when(identities.findRepository(id)).thenReturn(Optional.of(new HostingRepository(id, 8, Long.toString(id), "team/" + name, url, url, Optional.empty(), Optional.empty())));
    }
}
