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
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.QueuedInputStore;
import io.github.shiftinglabs.shifting.agent.core.store.TaskLogStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.assistant.AssistantRows;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.items.LookUp;
import io.github.shiftinglabs.shifting.app.items.LookUp.Part;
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
import io.github.shiftinglabs.shifting.core.store.AssistantFollowStore;
import io.github.shiftinglabs.shifting.core.store.IssueDevelopmentStore;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestTaskStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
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
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestLookUpTools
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
    private final TaskTurnWords words = new TaskTurnWords(turns, mock(QueuedInputStore.class), mock(TaskLogStore.class), mock(IssueDevelopmentStore.class),
            mock(JiraIssueTaskStore.class), mock(PullRequestTaskStore.class), mock(AssistantFollowStore.class));
    private final LookUpTools feature = new LookUpTools(tasks, turns, words, workspaces, integrations, provider(privateItems), provider(items), provider(saved),
            provider(held), mapper, Clock.fixed(Instant.EPOCH, ZoneOffset.UTC));
    private final WorkspaceHostingRead route = HostingTestFixture.route("owner/repo", "secret-credential");
    private final WorkspaceHostingBinding binding = new WorkspaceHostingBinding("workspace", route.session().accountId(), route.repository().id(), Optional.empty());
    private final Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));

    @BeforeEach
    void setUp()
            throws Exception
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
        Tool tool = offered();
        StringBuilder restored = new StringBuilder();
        int offset = 0;
        while (true) {
            JsonNode page = json(tool, read("#7", offset));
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
        assertThat(json(tool, read("#7", 12_000))
                .path("status").asText()).isEqualTo("unavailable");
    }

    @Test
    void anotherPrivateRepositoryStaysClosedAndIsNotRead()
            throws Exception
    {
        when(items.target(any(), eq("owner/service"))).thenThrow(new IllegalStateException("refused"));

        JsonNode result = json(offered(), read("owner/service#7", 0));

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
        JsonNode result = json(offered(), commit(Optional.of("upstream/project")));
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
        JsonNode result = json(offered(),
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
        JsonNode result = json(offered(), "{\"action\":\"SEARCH\",\"text\":\"ordering\",\"merged\":true,\"page\":2}");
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
        JsonNode result = json(offered(), "{\"action\":\"SEARCH\",\"page\":" + Integer.MAX_VALUE + "}");
        assertThat(result.path("status").asText()).isEqualTo("unavailable");
        assertThat(result.has("nextPage")).isFalse();
    }

    @Test
    void deniesClosedTasksAndDiscardsAResponseIfTheAccountChanges()
            throws Exception
    {
        Tool tool = offered();
        when(contents.mergedWithCommit(route.target(), SHA)).thenAnswer(ignored -> {
            when(workspaces.findHostingBinding("workspace")).thenReturn(Optional.of(new WorkspaceHostingBinding("workspace", 9, 3, Optional.empty())));
            return ImmutableList.of(new PullRequestAssociation(7, "Changed", "https://github.com/owner/repo/pull/7", "main", Instant.EPOCH.toString()));
        });
        String query = commit(Optional.empty());
        JsonNode result = json(tool, query);
        assertThat(result.path("status").asText()).isEqualTo("unavailable");
        assertThat(result.has("pullRequests")).isFalse();
        when(tasks.find(id)).thenReturn(Optional.of(task.fail("Stopped", Instant.EPOCH, Instant.EPOCH.plusSeconds(60))));
        assertThat(feature.offer(attended(id.toString()))).isEmpty();
        assertThatThrownBy(() -> tool.call(query)).isInstanceOf(IllegalStateException.class).hasMessage("look_up stopped: it is no longer available to this task");
    }

    @Test
    void neverReturnsRemoteFailureMessagesOrResponsesForAnotherRequest()
            throws Exception
    {
        when(contents.mergedWithCommit(route.target(), SHA)).thenThrow(new IllegalStateException("secret-credential https://token@example.com/private"));
        Tool tool = offered();
        JsonNode failed = json(tool, commit(Optional.empty()));
        assertThat(failed.path("status").asText()).isEqualTo("unavailable");
        assertThat(failed.toString()).doesNotContain("secret-credential", "token@example.com", "private");
        PullRequestFetch fetched = new PullRequestFetch(Optional.of(summary(8)), Optional.empty(),
                Optional.of(mock(PrRawDetail.class, withSettings().mockMaker(MockMakers.INLINE))));
        when(reader.fetch(route.target(), 7, Optional.empty())).thenReturn(fetched);
        JsonNode wrong = json(tool, read("#7", 0));
        assertThat(wrong.path("status").asText()).isEqualTo("unavailable");
        assertThat(wrong.has("text")).isFalse();
    }

    private void turn(String key, AgentPermissionPolicy policy)
    {
        AgentTurn turn = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        when(turn.id()).thenReturn(TurnId.random());
        when(turn.taskId()).thenReturn(id);
        when(turn.idempotencyKey()).thenReturn(key);
        when(turn.developmentOrigin()).thenReturn(Optional.empty());
        when(turn.cancellationRequestedAt()).thenReturn(Optional.empty());
        when(turn.settings()).thenReturn(Optional.of(new AgentTurnSettings(Optional.of("a-model"), Optional.empty(), policy, Duration.ZERO,
                ImmutableList.of(), Optional.empty(), Optional.empty()).withLaneId(AgentLaneId.CLAUDE_CLI)));
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
    }

    @ParameterizedTest
    @CsvSource({"typed,AUTO,true", "assistant:a-call,AUTO,true", "rule:a-rule:a-key,AUTO,false", "related-work:a-task,AUTO,false", "split-resume:a-task,AUTO,false",
            "step:a-step,AUTO,false", "an-attempt,CI_AUTOFIX,false"})
    void aTurnThatNobodyWaitsAtIsNotTheUsers(String key, AgentPermissionPolicy policy, boolean attended)
            throws Exception
    {
        turn(key, policy);
        when(items.open(any(), any(), any(), any(), anyInt())).thenReturn("");

        offered().call("{\"action\":\"OPEN\",\"item\":\"DEMO-7\"}");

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
        Tool tool = offered();

        assertThat(tool.call("{\"action\":\"OPEN\",\"item\":\"DEMO-7\",\"part\":\"comments\",\"offset\":9000}")).isEqualTo("DEMO-7 “Uploads fail”");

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
            throws Exception
    {
        when(held.refusal("workspace", "jira:cloud:7")).thenReturn(Optional.of("demo.atlassian.net is not allowed in this repository"));
        assertThat(feature.limit(id, "JIRA:5:cloud:7")).contains("not allowed in this repository");
        assertThat(feature.limit(id, "w1")).isEmpty();
        when(held.refusal("workspace", "work:w1")).thenReturn(Optional.of("demo.atlassian.net is not allowed in this repository"));
        assertThat(feature.limit(id, "w1")).contains("not allowed in this repository");
        assertThat(feature.limit(id, "LOCAL:w1")).contains("not allowed in this repository");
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
        Tool tool = offered();

        JsonNode result = json(tool, search(Optional.empty(), " upload ", 1));
        assertThat(result.path("saved")).extracting(JsonNode::asText).containsExactly("DEMO-7 “Uploads fail” · ticket, In progress");
        assertThat(result.path("savedCoverage").asText()).contains("as Shifting last saved them", "Closed issues are not in it");
        assertThat(result.path("savedMore").asBoolean()).isFalse();
        // It says when there are more than it shows.
        List<String> many = IntStream.rangeClosed(1, 21).mapToObj(number -> "DEMO-" + number).collect(toImmutableList());
        when(items.lines(any(), any(), eq(21))).thenReturn(many);
        assertThat(json(tool, search(Optional.empty(), "upload", 1)).path("saved")).hasSize(20);
        assertThat(json(tool, search(Optional.empty(), "upload", 1)).path("savedMore").asBoolean()).isTrue();
        when(items.lines(any(), any(), eq(21))).thenReturn(ImmutableList.of("DEMO-7 “Uploads fail” · ticket, In progress"));
        assertThat(result.path("pullRequests")).isEmpty();

        assertThat(json(tool, search(Optional.of("Owner/Repo"), "upload", 1)).path("saved")).hasSize(1);
        // Its next page, and a search in another repository, are the host's alone.
        when(contents.search(route.target(), false, "upload", 2, 20)).thenReturn(ImmutableList.of());
        assertThat(json(tool, search(Optional.empty(), "upload", 2)).has("saved")).isFalse();
        assertThat(json(tool, search(Optional.of("upstream/project"), "upload", 1)).has("saved")).isFalse();

        // They are found while the sign-in has ended, too.
        when(items.target(any(), eq("owner/repo"))).thenThrow(new HostingFailure(HostingFailure.Kind.AUTHENTICATION_REQUIRED, "secret-credential"));
        JsonNode alone = json(tool, search(Optional.empty(), "upload", 1));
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

        assertThat(json(offered(), search(Optional.empty(), text, 1)).path("saved")).isEmpty();
        verify(saved, times(searched ? 1 : 0)).search(text, false);
    }

    @Test
    void whatIsSavedAndCannotBeSearchedLeavesTheHostsAnswer()
            throws Exception
    {
        FetchedPullRequest found = summary(12);
        when(contents.search(route.target(), false, "upload", 1, 20)).thenReturn(ImmutableList.of(found));
        when(saved.search("upload", false)).thenThrow(new IllegalStateException("Unable to read saved Jira data"));

        JsonNode result = json(offered(), search(Optional.empty(), "upload", 1));

        assertThat(result.path("pullRequests")).hasSize(1);
        assertThat(result.path("savedCoverage").asText()).isEqualTo("What is saved could not be searched: no answer");
    }

    @Test
    void opensTheTaskItselfAndOneFileOfAnItem()
            throws Exception
    {
        when(items.open(any(), any(), any(), any(), anyInt())).thenReturn("opened");
        SessionTools offered = feature.offer(attended(id.toString())).orElseThrow();
        assertThat(offered.tools()).singleElement().satisfies(tool -> {
            assertThat(tool.name()).isEqualTo("look_up");
            assertThat(tool.subagents()).isTrue();
        });
        assertThat(offered.instructions()).startsWith("Use look_up for everything this work touches");

        assertThat(offered().call("{\"action\":\"OPEN\"}")).isEqualTo("opened");
        verify(items).open(any(), eq(Optional.empty()), eq(Optional.empty()), eq(Optional.empty()), eq(0));
        offered().call("{\"action\":\"OPEN\",\"item\":\"DEMO-7\",\"part\":\"file\",\"file\":\"10042\"}");
        verify(items).open(any(), eq(Optional.of("DEMO-7")), eq(Optional.of(Part.FILE)), eq(Optional.of("10042")), eq(0));

        when(items.open(any(), any(), any(), any(), anyInt())).thenReturn("x".repeat(64 * 1024 + 1));
        assertThatThrownBy(() -> offered().call("{\"action\":\"OPEN\"}")).hasMessage("look_up stopped: the answer is too long; ask for less");
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "[]", "{\"action\":\"OTHER\"}", "{\"action\":\"OPEN\",\"item\":\" \"}", "{\"action\":\"OPEN\",\"part\":\"all\"}",
            "{\"action\":\"OPEN\",\"file\":\"10042\"}", "{\"action\":\"OPEN\",\"repository\":\"owner/repo\"}", "{\"action\":\"READ\"}",
            "{\"action\":\"READ\",\"item\":\"#7\",\"merged\":false}", "{\"action\":\"READ\",\"item\":\"#7\",\"offset\":-1}",
            "{\"action\":\"READ\",\"item\":7}", "{\"action\":\"READ\",\"item\":\"#7\",\"offset\":2147483648}",
            "{\"action\":\"COMMIT\",\"sha\":\"abc\"}", "{\"action\":\"SEARCH\",\"merged\":\"true\"}",
            "{\"action\":\"SEARCH\",\"text\":false}", "{\"action\":\"SEARCH\",\"page\":0}",
            "{\"action\":\"SEARCH\",\"repository\":\"https://example.com/owner/repo\"}",
            "{\"action\":\"SEARCH\",\"repository\":\"../repo\"}", "{\"action\":\"SEARCH\",\"repository\":\"owner/../repo\"}",
            "{\"action\":\"SEARCH\",\"accountId\":\"another\"}"})
    void invalidLookUpsReadNothing(String arguments)
            throws Exception
    {
        assertThatThrownBy(() -> offered().call(arguments)).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(items, saved, reader, contents);
    }

    private Tool offered()
    {
        return tools(feature, attended(id.toString())).get("look_up");
    }

    private static String search(Optional<String> repository, String text, int page)
    {
        return "{\"action\":\"SEARCH\",\"text\":\"" + text + "\",\"page\":" + page + repository.map(path -> ",\"repository\":\"" + path + "\"").orElse("") + "}";
    }

    private static String read(String item, int offset)
    {
        return "{\"action\":\"READ\",\"item\":\"" + item + "\",\"offset\":" + offset + "}";
    }

    private static String commit(Optional<String> repository)
    {
        return "{\"action\":\"COMMIT\",\"sha\":\"" + SHA + "\"" + repository.map(path -> ",\"repository\":\"" + path + "\"").orElse("") + "}";
    }

    private JsonNode json(Tool tool, String arguments)
            throws Exception
    {
        return mapper.readTree(tool.call(arguments));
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
