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
package io.github.shiftinglabs.shifting.app.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.LookUpBridge;
import io.github.shiftinglabs.shifting.agent.spi.LookUpBridge.Action;
import io.github.shiftinglabs.shifting.agent.spi.LookUpBridge.Part;
import io.github.shiftinglabs.shifting.agent.spi.LookUpBridge.Query;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.assistant.AssistantRows;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.items.LookUp;
import io.github.shiftinglabs.shifting.app.items.PrivateItems;
import io.github.shiftinglabs.shifting.app.items.Viewer;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrations;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingRead;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import io.github.shiftinglabs.shifting.core.domain.FetchedPullRequest;
import io.github.shiftinglabs.shifting.core.domain.PrRawDetail;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingFailure;
import io.github.shiftinglabs.shifting.core.hosting.HostingIntegration;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestAssociation;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestContentReader;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestFetch;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestReader;
import io.github.shiftinglabs.shifting.core.hosting.WorkspaceHostingBinding;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.ArgumentCaptor;
import org.mockito.MockMakers;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.stream.IntStream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestLookUpBridgeResolver
{
    private static final String SHA = "a".repeat(40);
    private final TaskId id = TaskId.random();
    private final TaskWorktree worktree = new TaskWorktree(id, "workspace", RepositoryIdentity.valueOf("owner/repo"),
            Path.of("/tmp", id.toString()), "shifting/task/" + id, SHA);
    private final AgentTask task = created(id, true, "Fix ordering", TitleSource.USER, AgentLaneId.CODEX_CLI, worktree,
            AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), Instant.EPOCH);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final HostingIntegrations integrations = mock(HostingIntegrations.class);
    private final HostingIntegration integration = mock(HostingIntegration.class, withSettings().mockMaker(MockMakers.INLINE));
    private final PullRequestReader reader = mock(PullRequestReader.class);
    private final PullRequestContentReader contents = mock(PullRequestContentReader.class);
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final PrivateItems privateItems = mock(PrivateItems.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final LookUp items = mock(LookUp.class);
    private final AssistantRows saved = mock(AssistantRows.class);
    private final HeldSources held = mock(HeldSources.class);
    private final LookUpBridgeResolver resolver = new LookUpBridgeResolver(tasks, turns, workspaces, integrations, provider(privateItems), provider(items), provider(saved),
            provider(held), mapper, Clock.fixed(Instant.EPOCH, ZoneOffset.UTC));
    private final WorkspaceHostingRead route = HostingTestFixture.route("owner/repo", "secret-credential");
    private final WorkspaceHostingBinding binding = new WorkspaceHostingBinding("workspace", route.session().accountId(), route.repository().id(), Optional.empty());
    private final Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));

    @BeforeEach
    void setUp()
    {
        when(tasks.find(id)).thenReturn(Optional.of(task));
        when(workspaces.findById("workspace")).thenReturn(Optional.of(workspace));
        when(workspace.id()).thenReturn("workspace");
        when(workspace.selectedRepository()).thenReturn(RepoRef.of("owner", "repo"));
        when(workspace.monitoredRepository()).thenReturn(RepoRef.of("owner", "repo"));
        when(workspace.server()).thenReturn(route.session().access().server());
        when(workspaces.findHostingBinding("workspace")).thenReturn(Optional.of(binding));
        when(integrations.of(any(HostingTarget.class))).thenReturn(integration);
        when(integration.pullRequests()).thenReturn(reader);
        when(integration.contents()).thenReturn(contents);
        when(privateItems.brought(any())).thenReturn(_ -> true);
        when(items.target(any(), eq("owner/repo"))).thenReturn(route.target());
        when(items.request(any(), eq("#7"))).thenReturn(Optional.of(new AgendaRefs.Numbered("owner/repo", 7)));
        when(items.request(any(), eq("owner/service#7"))).thenReturn(Optional.of(new AgendaRefs.Numbered("owner/service", 7)));
    }

    @Test
    void readsTheEntireLiveDescriptionInUnicodeSafePages()
            throws Exception
    {
        String body = "x".repeat(11_999) + "😀" + "untrusted text".repeat(2_000);
        PrRawDetail detail = mock(PrRawDetail.class, withSettings().mockMaker(MockMakers.INLINE));
        when(detail.title()).thenReturn("Fix ordering");
        when(detail.body()).thenReturn(body);
        when(detail.headSha()).thenReturn(SHA);
        when(detail.updatedAt()).thenReturn(Instant.EPOCH);
        when(detail.labels()).thenReturn(ImmutableList.of("release-blocker"));
        PullRequestFetch fetched = new PullRequestFetch(Optional.of(summary(7)), Optional.empty(), Optional.of(detail));
        when(reader.fetch(route.target(), 7, Optional.empty())).thenReturn(fetched);
        LookUpBridge bridge = resolver.resolve(id.toString()).orElseThrow();
        StringBuilder restored = new StringBuilder();
        int offset = 0;
        while (true) {
            JsonNode page = json(bridge, read("#7", offset));
            assertThat(page.path("status").asText()).isEqualTo("available");
            assertThat(page.path("referenceOnly").asBoolean()).isTrue();
            assertThat(page.path("headSha").asText()).isEqualTo(SHA);
            // An agent reads them here before it replaces them.
            assertThat(page.path("labels")).extracting(JsonNode::asText).containsExactly("release-blocker");
            assertThat(page.path("updatedAt").asText()).isEqualTo(Instant.EPOCH.toString());
            assertThat(page.toString()).doesNotContain("secret-credential", "accountId", "access");
            String text = page.path("text").asText();
            assertThat(text.length()).isLessThanOrEqualTo(12_000);
            assertThat(Character.isHighSurrogate(text.charAt(text.length() - 1))).isFalse();
            restored.append(text);
            if (page.path("nextOffset").isNull()) {
                break;
            }
            offset = page.path("nextOffset").asInt();
        }
        assertThat(restored.toString()).isEqualTo(body);
        assertThat(json(bridge, read("#7", 12_000))
                .path("status").asText()).isEqualTo("unavailable");
    }

    @Test
    void anotherPrivateRepositoryStaysClosedAndIsNotRead()
            throws Exception
    {
        when(items.target(any(), eq("owner/service"))).thenThrow(new IllegalStateException("refused"));

        JsonNode result = json(resolver.resolve(id.toString()).orElseThrow(), read("owner/service#7", 0));

        assertThat(result.path("status").asText()).isEqualTo("unavailable");
        assertThat(result.path("message").asText()).startsWith("This could not be read: ");
        verifyNoInteractions(reader, contents);
    }

    @Test
    void looksUpCommitAssociationsInAnotherRepositoryUsingOnlyTheWorkspaceAccount()
            throws Exception
    {
        WorkspaceHostingRead upstream = HostingTestFixture.route("upstream/project", "unused-secret");
        HostingTarget target = new HostingTarget(route.session().access(), upstream.repository());
        when(items.target(any(), eq("upstream/project"))).thenReturn(target);
        when(contents.mergedWithCommit(target, SHA)).thenReturn(ImmutableList.of(new PullRequestAssociation(19, "Fix ordering",
                "https://github.com/upstream/project/pull/19", "main", Instant.EPOCH.toString())));
        JsonNode result = json(resolver.resolve(id.toString()).orElseThrow(), commit(Optional.of("upstream/project")));
        assertThat(result.path("status").asText()).isEqualTo("available");
        assertThat(result.path("repository").asText()).isEqualTo("upstream/project");
        assertThat(result.path("pullRequests").get(0).path("number").asInt()).isEqualTo(19);
        assertThat(result.toString()).doesNotContain("secret-credential", "unused-secret", "accountId");
        verifyNoInteractions(reader);
    }

    @ParameterizedTest
    @EnumSource(value = AgentPermissionPolicy.class, names = {"CI_AUTOFIX", "CHERRY_PICK"})
    void allowsLookupFromNoninteractiveDeliveryTasks(AgentPermissionPolicy policy)
            throws Exception
    {
        AgentTask background = created(id, false, "Deliver change", TitleSource.USER, AgentLaneId.CLAUDE_CLI, worktree,
                AgentTaskDefaults.forPermission(policy), Instant.EPOCH);
        when(tasks.find(id)).thenReturn(Optional.of(background));
        when(contents.mergedWithCommit(route.target(), SHA)).thenReturn(ImmutableList.of());
        JsonNode result = json(resolver.resolve(id.toString()).orElseThrow(),
                commit(Optional.empty()));
        assertThat(result.path("status").asText()).isEqualTo("available");
        assertThat(result.path("pullRequests")).isEmpty();
        verify(contents).mergedWithCommit(route.target(), SHA);
    }

    @Test
    void searchesOnePageAndDisclosesItsStateAndPossibleContinuation()
            throws Exception
    {
        List<FetchedPullRequest> rows = IntStream.rangeClosed(1, 20).mapToObj(this::summary).collect(toImmutableList());
        when(contents.search(route.target(), true, "ordering", 2, 20)).thenReturn(rows);
        JsonNode result = json(resolver.resolve(id.toString()).orElseThrow(), new Query(Action.SEARCH, Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.of("ordering"), Optional.empty(), true, 2, 0));
        assertThat(result.path("pullRequests")).hasSize(20);
        assertThat(result.path("page").asInt()).isEqualTo(2);
        assertThat(result.path("state").asText()).isEqualTo("merged");
        assertThat(result.path("nextPage").asInt()).isEqualTo(3);
        assertThat(result.path("coverage").asText()).contains("Closed unmerged requests are excluded");
        verifyNoInteractions(reader);
    }

    @Test
    void neverWrapsTheSearchContinuationPageNumber()
            throws Exception
    {
        List<FetchedPullRequest> rows = IntStream.rangeClosed(1, 20).mapToObj(this::summary).collect(toImmutableList());
        when(contents.search(route.target(), false, "", Integer.MAX_VALUE, 20)).thenReturn(rows);
        JsonNode result = json(resolver.resolve(id.toString()).orElseThrow(), new Query(Action.SEARCH, Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.empty(), Optional.empty(), false, Integer.MAX_VALUE, 0));
        assertThat(result.path("status").asText()).isEqualTo("unavailable");
        assertThat(result.has("nextPage")).isFalse();
    }

    @Test
    void deniesClosedTasksAndDiscardsAResponseIfTheAccountChanges()
            throws Exception
    {
        LookUpBridge bridge = resolver.resolve(id.toString()).orElseThrow();
        when(contents.mergedWithCommit(route.target(), SHA)).thenAnswer(ignored -> {
            when(workspaces.findHostingBinding("workspace")).thenReturn(Optional.of(new WorkspaceHostingBinding("workspace", 9, 3, Optional.empty())));
            return ImmutableList.of(new PullRequestAssociation(7, "Changed", "https://github.com/owner/repo/pull/7", "main", Instant.EPOCH.toString()));
        });
        Query query = commit(Optional.empty());
        JsonNode result = json(bridge, query);
        assertThat(result.path("status").asText()).isEqualTo("unavailable");
        assertThat(result.has("pullRequests")).isFalse();
        when(tasks.find(id)).thenReturn(Optional.of(task.fail("Stopped", Instant.EPOCH, Instant.EPOCH.plusSeconds(60))));
        assertThat(resolver.resolve(id.toString())).isEmpty();
        assertThat(json(bridge, query).path("status").asText()).isEqualTo("unavailable");
    }

    @Test
    void neverReturnsRemoteFailureMessagesOrResponsesForAnotherRequest()
            throws Exception
    {
        when(contents.mergedWithCommit(route.target(), SHA)).thenThrow(new IllegalStateException("secret-credential https://token@example.com/private"));
        LookUpBridge bridge = resolver.resolve(id.toString()).orElseThrow();
        JsonNode failed = json(bridge, commit(Optional.empty()));
        assertThat(failed.path("status").asText()).isEqualTo("unavailable");
        assertThat(failed.toString()).doesNotContain("secret-credential", "token@example.com", "private");
        PullRequestFetch fetched = new PullRequestFetch(Optional.of(summary(8)), Optional.empty(),
                Optional.of(mock(PrRawDetail.class, withSettings().mockMaker(MockMakers.INLINE))));
        when(reader.fetch(route.target(), 7, Optional.empty())).thenReturn(fetched);
        JsonNode wrong = json(bridge, read("#7", 0));
        assertThat(wrong.path("status").asText()).isEqualTo("unavailable");
        assertThat(wrong.has("text")).isFalse();
    }

    private void turn(String key, AgentPermissionPolicy policy)
    {
        AgentTurn turn = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        when(turn.idempotencyKey()).thenReturn(key);
        when(turn.developmentOrigin()).thenReturn(Optional.empty());
        when(turn.cancellationRequestedAt()).thenReturn(Optional.empty());
        when(turn.settings()).thenReturn(Optional.of(new AgentTurnSettings(Optional.of("a-model"), Optional.empty(), policy, Duration.ZERO,
                ImmutableList.of(), Optional.empty(), Optional.empty()).withLaneId(AgentLaneId.CLAUDE_CLI)));
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
    }

    @ParameterizedTest
    @CsvSource({"typed,AUTO,true", "rule:a-rule:a-key,AUTO,false", "related-work:a-task,AUTO,false", "an-attempt,CI_AUTOFIX,false"})
    void aTurnThatNobodyWaitsAtIsNotTheUsers(String key, AgentPermissionPolicy policy, boolean attended)
    {
        turn(key, policy);
        when(items.open(any(), any(), any(), any(), anyInt())).thenReturn("");

        resolver.resolve(id.toString()).orElseThrow().read().apply(new Query(Action.OPEN, Optional.of("DEMO-7"), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.empty(), Optional.empty(), false, 1, 0));

        ArgumentCaptor<Viewer> viewer = ArgumentCaptor.forClass(Viewer.class);
        verify(items).open(viewer.capture(), any(), any(), any(), anyInt());
        assertThat(viewer.getValue().attended()).isEqualTo(attended);
    }

    @Test
    void opensAThingThroughItsReadersAsTheTaskItIs()
            throws Exception
    {
        turn("typed", AgentPermissionPolicy.AUTO);
        when(privateItems.publicTask(task)).thenReturn(true);
        when(items.open(any(), eq(Optional.of("DEMO-7")), eq(Optional.of(Part.COMMENTS)), eq(Optional.empty()), eq(9000))).thenReturn("DEMO-7 “Uploads fail”");
        LookUpBridge bridge = resolver.resolve(id.toString()).orElseThrow();

        assertThat(bridge.read().apply(new Query(Action.OPEN, Optional.of("DEMO-7"), Optional.of(Part.COMMENTS), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.empty(), false, 1, 9000))).isEqualTo("DEMO-7 “Uploads fail”");

        ArgumentCaptor<Viewer> viewer = ArgumentCaptor.forClass(Viewer.class);
        verify(items).open(viewer.capture(), any(), any(), any(), anyInt());
        assertThat(viewer.getValue().task()).isEqualTo(task);
        assertThat(viewer.getValue().workspace()).isEqualTo(workspace);
        assertThat(viewer.getValue().binding()).isEqualTo(binding);
        assertThat(viewer.getValue().lane()).isEqualTo(AgentLaneId.CLAUDE_CLI);
        assertThat(viewer.getValue().model()).contains("a-model");
        assertThat(viewer.getValue().attended()).isTrue();
        assertThat(viewer.getValue().guarded()).isTrue();
        verifyNoInteractions(reader, contents);
    }

    @Test
    void aTicketsSiteSaysWhetherItIsAllowedAlsoWhenItsAccountIsGone()
    {
        when(held.refusal("workspace", "jira:cloud:7")).thenReturn(Optional.of("demo.atlassian.net is not allowed in this repository"));
        assertThat(resolver.limit(id, "JIRA:5:cloud:7")).contains("not allowed in this repository");
        assertThat(resolver.limit(id, "w1")).isEmpty();
        when(held.refusal("workspace", "work:w1")).thenReturn(Optional.of("demo.atlassian.net is not allowed in this repository"));
        assertThat(resolver.limit(id, "w1")).contains("not allowed in this repository");
        assertThat(resolver.limit(id, "LOCAL:w1")).contains("not allowed in this repository");
        verifyNoInteractions(items);
    }

    @Test
    void aSearchFindsSavedThingsBesideTheHostsRequests()
            throws Exception
    {
        when(contents.search(route.target(), false, "upload", 1, 20)).thenReturn(ImmutableList.of());
        when(saved.search("upload", false)).thenReturn(ImmutableList.of(
                new AssistantRows.Found("jira:cloud:10042", "Uploads fail", Optional.empty(), Optional.empty(), AgendaTarget.of(AgendaTarget.Kind.WORK, "workspace", "item"),
                        false)));
        when(items.lines(any(), eq(ImmutableList.of("jira:cloud:10042")), anyInt())).thenReturn(ImmutableList.of("DEMO-7 “Uploads fail” · ticket, In progress"));
        LookUpBridge bridge = resolver.resolve(id.toString()).orElseThrow();

        JsonNode result = json(bridge, search(Optional.empty(), " upload ", 1));
        assertThat(result.path("saved")).extracting(JsonNode::asText).containsExactly("DEMO-7 “Uploads fail” · ticket, In progress");
        assertThat(result.path("savedCoverage").asText()).contains("as Shifting last saved them", "Closed issues are not in it");
        assertThat(result.path("savedMore").asBoolean()).isFalse();
        // It says when there are more than it shows.
        List<String> many = IntStream.rangeClosed(1, 21).mapToObj(number -> "DEMO-" + number).collect(toImmutableList());
        when(items.lines(any(), any(), eq(21))).thenReturn(many);
        assertThat(json(bridge, search(Optional.empty(), "upload", 1)).path("saved")).hasSize(20);
        assertThat(json(bridge, search(Optional.empty(), "upload", 1)).path("savedMore").asBoolean()).isTrue();
        when(items.lines(any(), any(), eq(21))).thenReturn(ImmutableList.of("DEMO-7 “Uploads fail” · ticket, In progress"));
        assertThat(result.path("pullRequests")).isEmpty();

        assertThat(json(bridge, search(Optional.of("Owner/Repo"), "upload", 1)).path("saved")).hasSize(1);
        // Its next page, and a search in another repository, are the host's alone.
        when(contents.search(route.target(), false, "upload", 2, 20)).thenReturn(ImmutableList.of());
        assertThat(json(bridge, search(Optional.empty(), "upload", 2)).has("saved")).isFalse();
        assertThat(json(bridge, search(Optional.of("upstream/project"), "upload", 1)).has("saved")).isFalse();

        // They are found while the sign-in has ended, too.
        when(items.target(any(), eq("owner/repo"))).thenThrow(new HostingFailure(HostingFailure.Kind.AUTHENTICATION_REQUIRED, "secret-credential"));
        JsonNode alone = json(bridge, search(Optional.empty(), "upload", 1));
        assertThat(alone.path("message").asText()).isEqualTo("This could not be read: sign-in ended");
        assertThat(alone.path("saved")).hasSize(1);
    }

    @ParameterizedTest
    @CsvSource({"7,true", "a,false", "'',false"})
    void aSingleDigitIsANumberAndASingleLetterFindsNothing(String text, boolean searched)
            throws Exception
    {
        when(contents.search(route.target(), false, text, 1, 20)).thenReturn(ImmutableList.of());
        when(items.lines(any(), any(), anyInt())).thenReturn(ImmutableList.of());

        assertThat(json(resolver.resolve(id.toString()).orElseThrow(), search(Optional.empty(), text, 1)).path("saved")).isEmpty();
        verify(saved, times(searched ? 1 : 0)).search(text, false);
    }

    @Test
    void whatIsSavedAndCannotBeSearchedLeavesTheHostsAnswer()
            throws Exception
    {
        FetchedPullRequest found = summary(12);
        when(contents.search(route.target(), false, "upload", 1, 20)).thenReturn(ImmutableList.of(found));
        when(saved.search("upload", false)).thenThrow(new IllegalStateException("Unable to read saved Jira data"));

        JsonNode result = json(resolver.resolve(id.toString()).orElseThrow(), search(Optional.empty(), "upload", 1));

        assertThat(result.path("pullRequests")).hasSize(1);
        assertThat(result.path("savedCoverage").asText()).isEqualTo("What is saved could not be searched: no answer");
    }

    private static Query search(Optional<String> repository, String text, int page)
    {
        return new Query(Action.SEARCH, Optional.empty(), Optional.empty(), Optional.empty(), repository, Optional.of(text), Optional.empty(), false, page, 0);
    }

    private static Query read(String item, int offset)
    {
        return new Query(Action.READ, Optional.of(item), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), false, 1, offset);
    }

    private static Query commit(Optional<String> repository)
    {
        return new Query(Action.COMMIT, Optional.empty(), Optional.empty(), Optional.empty(), repository, Optional.empty(), Optional.of(SHA), false, 1, 0);
    }

    private JsonNode json(LookUpBridge bridge, Query query)
            throws Exception
    {
        return mapper.readTree(bridge.read().apply(query));
    }

    private FetchedPullRequest summary(int number)
    {
        FetchedPullRequest row = mock(FetchedPullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(row.number()).thenReturn(number);
        when(row.repo()).thenReturn("owner/repo");
        when(row.title()).thenReturn("Fix ordering");
        return row;
    }
}
