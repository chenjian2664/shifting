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
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalDecision;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingConnectionService;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingReadSession;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.service.settings.SourceLimit;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingAccess;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.hosting.WorkspaceHostingBinding;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest.Decision.ALLOW_ONCE;
import static io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest.Decision.DENY;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.PUBLISH;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.READ;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.SHARE;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PRIVATE;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PUBLIC;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.UNKNOWN;
import static java.util.concurrent.CompletableFuture.completedFuture;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class TestCheckedRepositoryDisclosure
{
    private static final String TITLE = "Test service deployment schedule";
    private static final String BODY = "Only deploy the sample service on the last Thursday";
    private final HostingIdentityStore identities = mock(HostingIdentityStore.class);
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final HostingConnectionService connections = mock(HostingConnectionService.class);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final SourceAccess sources = mock(SourceAccess.class);
    private final JiraClient jira = mock(JiraClient.class);
    private final HostingRepository open = repository(1, "open");
    private final HostingRepository closed = repository(2, "closed");
    private final AgentTask source = task("open");
    private final AgentTask worker = task("closed");
    private final RepositoryAccess access = new RepositoryAccess((_, _, _) -> true, workspaces, identities);
    private final RepositoryDisclosure disclosure = guard(access);

    @BeforeEach
    void setUp()
    {
        when(identities.visibility(1)).thenReturn(PUBLIC);
        when(identities.visibility(2)).thenReturn(PRIVATE);
        when(identities.protectedPaths()).thenReturn(ImmutableList.of("team/closed", "team/app"));
        when(jira.projects()).thenReturn(ImmutableSet.of("DEMO", "MY_PROJECT"));
        when(jira.cachedIssues()).thenReturn(ImmutableList.of(issue(TITLE), issue("Cleanup")));
    }

    private static JiraIssue issue(String title)
    {
        return new JiraIssue(
                "connection", "site", "1", "EXAMPLE-1", "https://tracker.example.org/browse/EXAMPLE-1", title, BODY,
                "Bug", new JiraDtos.Status("1", "New", "Open"), Optional.empty(), ImmutableList.of(), Optional.empty(), Optional.empty(), false, false,
                Instant.EPOCH, Optional.empty(), Optional.empty(), ImmutableList.of(), false, Optional.empty(), Optional.empty());
    }

    @Test
    void aShortTitleBlocksWholeLinesButStillAllowsOrdinaryUsesOfTheWord()
    {
        disclosure.checkPublish(open, PUBLIC, ImmutableList.of("Add cleanup hooks to the test runner", "feature/cleanup-tests",
                "commit abc\n\n    Fix resource cleanup\n\n+    cleanup();\n"));
        for (String value : ImmutableList.of("Cleanup", "  CLEANUP  ", "commit abc\n\n    Cleanup\n\n+code", "Details%0AClean%75p", "See Test service\n    deployment schedule")) {
            assertThatThrownBy(() -> disclosure.checkPublish(open, PUBLIC, ImmutableList.of(value))).hasMessage("Blocked protected issue content.");
        }
    }

    @Test
    void issueReferencesAndCredentialsAreCheckedIndependentlyOfTitles()
    {
        when(sources.list()).thenReturn(ImmutableList.of(new SourceLimit(SourceLimit.Kind.JIRA, "other", "issues.example.org", true, ImmutableList.of())));
        for (String value : ImmutableList.of("Fix cleanup for DEMO-42", "fix_DEMO-7", "fix_my_project-13", "example-7-cleanup",
                "https://tracker.example.org/cleanup", "https://issues.example.org/cleanup", "https://example.atlassian.net/cleanup",
                "https://other.example.org/browse/TASK-21", "jira:site:123")) {
            assertThatThrownBy(() -> disclosure.checkPublish(open, PUBLIC, ImmutableList.of(value))).hasMessage("Blocked a protected issue reference or internal link.");
        }
        assertThatThrownBy(() -> disclosure.checkPublish(open, PUBLIC, ImmutableList.of("cleanup password=" + "x".repeat(20)))).hasMessage("Blocked a possible credential.");
    }

    @Test
    void aPermissivePolicyCannotPublishProtectedTextOrShareItWithAPublicTask()
    {
        for (String value : ImmutableList.of("team/closed#8", "https://example.org/TEAM%252FAPP.git", "EXAMPLE-27", "branch/deMo-2_fix",
                "https://tracker.example.org/issue/15", "https://example.atlassian.net/issues/1", "Fix " + TITLE, BODY,
                "ghp_" + "x".repeat(28), "-----BEGIN PRIVATE KEY-----", "https://user:token@example.org", "AKIA" + "Z".repeat(16))) {
            assertThatThrownBy(() -> disclosure.checkPublish(open, PUBLIC, ImmutableList.of(value)))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageNotContaining(value);
            assertThatThrownBy(() -> disclosure.checkConversation("open", source.id(), ImmutableList.of(value)))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageNotContaining(value);
        }
        disclosure.checkPublish(open, PUBLIC, ImmutableList.of("Update team/apple, RFC-123 and DEMO-mode. Close the window."));
    }

    @Test
    void privateInputKeepsTheConversationPrivateAndAllowsCleanPublicUpdates()
    {
        var other = repository(3, "other");
        when(identities.visibility(3)).thenReturn(PUBLIC);
        when(tasks.markedPrivate(source.id())).thenReturn(true);
        var policy = new RepositoryAccess(new DefaultWorkspaceAccessControl(), workspaces, identities);
        var checked = guard(policy);
        var text = ImmutableList.of("The tests passed");
        RepositoryAccess.as(policy.actor(source)).run(() -> {
            checked.checkPublish(open, PUBLIC, text);
            checked.checkPublish(other, PUBLIC, ImmutableList.of("Fix retry handling", "Stop retrying after cancellation."));
            assertThatThrownBy(() -> checked.checkPublish(other, PUBLIC, ImmutableList.of("Fix retry handling", TITLE)))
                    .hasMessage("Blocked protected issue content.");
            assertThatThrownBy(() -> checked.checkPublish(closed, PRIVATE, text)).hasMessage(RepositoryAccess.DENIED);
            assertThatThrownBy(() -> checked.checkShare(source, "other", text, false)).isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> checked.checkConversation("other", TaskId.random(), text)).isInstanceOf(IllegalArgumentException.class);
        });
        checked.checkShare(source, "closed", text, false);
        RepositoryAccess.as(policy.actor(worker)).run(() -> {
            checked.checkPublish(closed, PRIVATE, text);
            assertThatThrownBy(() -> checked.checkPublish(open, PUBLIC, text)).hasMessage(RepositoryAccess.DENIED);
        });
    }

    @Test
    void backgroundUpdatesAndReviewedRevisionsUseTheSameChecks()
    {
        var repo = RepoRef.of("team", "open");
        var workspace = new Workspace("open", "Open", 1, repo, Optional.empty(), Optional.empty(), 1, repo, Workspace.Topology.DIRECT,
                "main", open.httpCloneUrl().toASCIIString(), Optional.empty(), Optional.empty(), "/checkout",
                Optional.empty(), Optional.empty(), 0, Instant.EPOCH, Instant.EPOCH, HostingServer.GITHUB_COM);
        var session = new HostingReadSession(9, "session", new HostingAccess(workspace.server(), "token"));
        when(workspaces.findById("open")).thenReturn(Optional.of(workspace));
        when(connections.readSession(9)).thenReturn(session);
        when(connections.resolveRepositoryById(session, "1")).thenReturn(open);
        when(tasks.markedPrivate(source.id())).thenReturn(true);
        var text = ImmutableList.of("Fix the retry loop");
        var actor = access.actor(source);
        RepositoryAccess.as(actor).run(() -> {
            String preview = "Push abc123 to team/open:fix-retry";
            var inspect = disclosure.forWorkspace("open");
            inspect.accept("fix-retry");
            inspect.accept("Fix the retry loop");
            assertThatThrownBy(() -> inspect.accept("fix-DEMO-42"))
                    .hasMessage("Blocked a protected issue reference or internal link.");
            assertThatThrownBy(() -> inspect.accept("Fix " + TITLE)).hasMessage("Blocked protected issue content.");
            String result = PublicationReview.require((card, _) -> {
                assertThat(card.kind()).isEqualTo(ProviderApprovalRequest.Kind.TOOL);
                assertThat(card.requestedPermissions()).containsExactly("review_public_task_publication");
                assertThat(card.availableDecisions()).containsExactly(ALLOW_ONCE, DENY);
                assertThat(card.scope()).isEmpty();
                assertThat(card.detail()).contains("private", preview);
                return completedFuture(ProviderApprovalDecision.allow());
            }).call(() -> PublicationReview.publish(source.id(), preview, () -> {
                disclosure.forWorkspace("open").accept("Fix the retry loop");
                assertThatThrownBy(() -> disclosure.forWorkspace("open").accept("Fix " + TITLE)).isInstanceOf(IllegalArgumentException.class);
                disclosure.checkPublish(open, PUBLIC, text);
                assertThatThrownBy(() -> disclosure.checkShare(source, "open", text, true)).isInstanceOf(IllegalArgumentException.class);
                assertThatThrownBy(() -> disclosure.checkConversation("open", TaskId.random(), text)).isInstanceOf(IllegalArgumentException.class);
                return "Published";
            }));
            assertThat(result).isEqualTo("Published");
            disclosure.checkPublish(open, PUBLIC, ImmutableList.of("Addressed the review feedback."));
            assertThatThrownBy(() -> disclosure.checkShare(source, "open", text, false)).isInstanceOf(IllegalArgumentException.class);
        });
    }

    @Test
    void approvalCannotOverrideTheWorkspaceTaskPolicyOrContentChecks()
    {
        var another = task("open");
        when(tasks.markedPrivate(source.id())).thenReturn(true);
        var text = ImmutableList.of("The patch");
        var denied = guard(new RepositoryAccess((_, _, action) -> action != PUBLISH, workspaces, identities));
        RepositoryAccess.as(access.actor(worker)).run(() -> PublicationReview.require((_, _) -> completedFuture(ProviderApprovalDecision.allow())).run(() ->
                assertThatThrownBy(() -> PublicationReview.publish(worker.id(), "Push", () -> "Published")).isInstanceOf(IllegalStateException.class)));
        RepositoryAccess.as(access.actor(source)).run(() -> PublicationReview.require((_, _) -> completedFuture(ProviderApprovalDecision.allow())).run(() -> {
            assertThatThrownBy(() -> PublicationReview.publish(another.id(), "Push", () -> "Published")).isInstanceOf(IllegalStateException.class);
            PublicationReview.publish(source.id(), "Push", () -> {
                assertThatThrownBy(() -> disclosure.checkPublish(open, PUBLIC, ImmutableList.of("DEMO-42")))
                        .hasMessage("Blocked a protected issue reference or internal link.");
                assertThatThrownBy(() -> disclosure.checkPublish(open, PUBLIC, ImmutableList.of("team/closed"))).hasMessage("Blocked a non-public repository reference.");
                for (String value : ImmutableList.of(TITLE, BODY, "https://example.atlassian.net/issues/1", "ghp_" + "x".repeat(28))) {
                    assertThatThrownBy(() -> disclosure.checkPublish(open, PUBLIC, ImmutableList.of(value)))
                            .isInstanceOf(IllegalArgumentException.class).hasMessageNotContaining(value);
                }
                assertThatThrownBy(() -> denied.checkPublish(open, PUBLIC, text)).hasMessage(RepositoryAccess.DENIED);
                RepositoryAccess.as(access.actor(worker)).run(() ->
                        assertThatThrownBy(() -> disclosure.checkPublish(open, PUBLIC, text)).isInstanceOf(IllegalArgumentException.class));
                return "Checked";
            });
        }));
    }

    @Test
    void aRefusedOrExpiredPublicationNeverExecutes()
    {
        for (var decision : ImmutableList.of(ProviderApprovalDecision.deny(), ProviderApprovalDecision.expired())) {
            RepositoryAccess.as(access.actor(source)).run(() -> PublicationReview.require((_, _) -> completedFuture(decision)).run(() -> {
                String result = PublicationReview.publish(source.id(), "Push", () -> {
                    throw new AssertionError("A refused or expired publication must not run");
                });
                assertThat(result).contains(decision.timedOut() ? "expired" : "Not approved");
            }));
        }
    }

    @Test
    void privateDestinationsStillHaveSourceLimitsAndCredentialChecks()
    {
        disclosure.checkPublish(closed, PRIVATE, ImmutableList.of(TITLE));
        assertThatThrownBy(() -> disclosure.checkPublish(closed, PRIVATE, ImmutableList.of("password=" + "x".repeat(25))))
                .isInstanceOf(IllegalArgumentException.class);
        when(sources.list()).thenReturn(ImmutableList.of(new SourceLimit(SourceLimit.Kind.JIRA, "site", "tracker.example.org", false, ImmutableList.of())));
        assertThatThrownBy(() -> disclosure.checkShare(source, "closed", ImmutableList.of(TITLE), false)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aForkGetsOnePublishDecisionButBothRemotesAreVerified()
    {
        var upstream = RepoRef.of("team", "open");
        var workspace = new Workspace("fork", "Fork", 2, RepoRef.of("team", "closed"), Optional.of(1L), Optional.of(upstream), 1, upstream, Workspace.Topology.FORK,
                "main", closed.httpCloneUrl().toASCIIString(), Optional.of("main"), Optional.of(open.httpCloneUrl().toASCIIString()), "/checkout",
                Optional.empty(), Optional.empty(), 0, Instant.EPOCH, Instant.EPOCH, HostingServer.GITHUB_COM);
        var session = new HostingReadSession(9, "session", new HostingAccess(workspace.server(), "token"));
        when(workspaces.findHostingBinding("fork")).thenReturn(Optional.of(new WorkspaceHostingBinding("fork", 9, 2, Optional.of(1L))));
        when(workspaces.findById("fork")).thenReturn(Optional.of(workspace));
        when(connections.readSession(9)).thenReturn(session);
        when(connections.resolveRepositoryById(session, "2")).thenReturn(closed);
        when(connections.resolveRepositoryById(session, "1")).thenReturn(open);
        WorkspaceAccessControl policy = mock(WorkspaceAccessControl.class);
        var target = new WorkspaceAccessControl.Target(Optional.of("fork"), false);
        when(policy.allows(RepositoryAccess.caller(), target, PUBLISH)).thenReturn(true);
        var guarded = guard(new RepositoryAccess(policy, workspaces, identities));

        var inspect = guarded.forWorkspace("fork");
        inspect.accept("safe-branch");
        assertThatThrownBy(() -> inspect.accept(TITLE)).hasMessage("Blocked protected issue content.");
        verify(connections).resolveRepositoryById(session, "2");
        verify(connections).resolveRepositoryById(session, "1");
        verify(policy).allows(RepositoryAccess.caller(), target, PUBLISH);
        verifyNoMoreInteractions(policy);

        when(connections.resolveRepositoryById(session, "1")).thenReturn(closed);
        assertThatThrownBy(() -> guarded.forWorkspace("fork")).hasMessage(RepositoryAccess.DENIED);
        verifyNoMoreInteractions(policy);
    }

    @Test
    void aShareDecisionNamesBothWorkspacesAndDoesNotGrantReadAccessToTheSender()
    {
        var policy = new RepositoryAccess((actor, target, action) -> switch (action) {
            case READ -> actor.workspaceId().equals(target.workspaceId());
            case SHARE -> actor.workspaceId().equals(Optional.of("open")) && target.workspaceId().equals(Optional.of("closed"));
            default -> false;
        }, workspaces, identities);
        var guarded = guard(policy);
        guarded.checkShare(source, "closed", ImmutableList.of("A public change"), false);
        assertThat(policy.allows(policy.actor(source), "closed", READ)).isFalse();
        assertThatThrownBy(() -> guarded.checkShare(source, "open", ImmutableList.of("A public change"), false)).hasMessage(RepositoryAccess.DENIED);
    }

    @Test
    void reviewingOnePrivateHandoffDoesNotGrantReadAccessOrBypassShareAndContentChecks()
    {
        repository(3, "other");
        when(identities.visibility(3)).thenReturn(PRIVATE);
        RepositoryAccess policy = new RepositoryAccess(new DefaultWorkspaceAccessControl(), workspaces, identities);
        var checked = guard(policy);
        var request = ImmutableList.of("Check the build");
        assertThat(checked.needsApproval(worker, "other")).isTrue();
        assertThatThrownBy(() -> checked.checkShare(worker, "other", request, false)).hasMessage(RepositoryAccess.DENIED);
        checked.checkShare(worker, "other", request, true);
        assertThat(policy.allows(policy.actor(task("other")), "closed", READ)).isFalse();
        assertThatThrownBy(() -> checked.checkShare(worker, "open", request, true)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> checked.checkShare(worker, "other", ImmutableList.of("password=" + "x".repeat(16)), true))
                .hasMessage("Blocked a possible credential.");
        var denied = guard(new RepositoryAccess((_, _, action) -> action != SHARE, workspaces, identities));
        assertThatThrownBy(() -> denied.checkShare(worker, "other", request, true)).hasMessage(RepositoryAccess.DENIED);
    }

    @Test
    void checksTheSourceAndRecipientBeforeSharing()
    {
        RepositoryDisclosure refused = guard(new RepositoryAccess((_, _, action) -> action != SHARE, workspaces, identities));
        var text = ImmutableList.of("A public change");
        assertThatThrownBy(() -> refused.checkShare(source, "closed", text, false)).isInstanceOf(IllegalArgumentException.class);
        when(identities.visibility(2)).thenReturn(UNKNOWN);
        assertThatThrownBy(() -> disclosure.checkShare(source, "closed", text, false)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> disclosure.checkPublish(closed, UNKNOWN, text)).isInstanceOf(IllegalArgumentException.class);
    }

    private RepositoryDisclosure guard(RepositoryAccess repositories)
    {
        var content = new ProtectedContent(identities, mock(JiraConnections.class), jira, sources);
        return new CheckedRepositoryDisclosure(repositories, content, identities, connections, tasks, workspaces);
    }

    private HostingRepository repository(long id, String name)
    {
        URI url = URI.create("https://example.org/team/" + name);
        var repository = new HostingRepository(id, 8, Long.toString(id), "team/" + name, url, url, Optional.empty(), Optional.empty());
        when(identities.findRepository(id)).thenReturn(Optional.of(repository));
        var binding = new WorkspaceHostingBinding(name, 9, id, Optional.empty());
        when(workspaces.findHostingBinding(name)).thenReturn(Optional.of(binding));
        when(workspaces.findHostingBindings(id)).thenReturn(ImmutableList.of(binding));
        return repository;
    }

    private static AgentTask task(String workspace)
    {
        return created(TaskId.random(), Optional.of(workspace), true, "Task", AgentLaneId.CODEX_CLI, new RepositoryIdentity("team", workspace),
                Path.of("/checkout"), AgentPermissionPolicy.AUTO, Instant.EPOCH);
    }
}
