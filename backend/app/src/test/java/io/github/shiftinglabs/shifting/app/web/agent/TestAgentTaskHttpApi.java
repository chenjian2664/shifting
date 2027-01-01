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
package io.github.shiftinglabs.shifting.app.web.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.codej.McpServer;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.CreateAgentTaskCommand;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.StartAgentTurnCommand;
import io.github.shiftinglabs.shifting.agent.core.TaskBranches;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport;
import io.github.shiftinglabs.shifting.app.agent.RelatedWorkspaceWork;
import io.github.shiftinglabs.shifting.app.agent.RepositorySignIn;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestsRefreshed;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceCodeSyncResult;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingRead;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRelationships;
import io.github.shiftinglabs.shifting.core.discussion.DiscussionMessage;
import io.github.shiftinglabs.shifting.core.discussion.ReviewCommentAnchor;
import io.github.shiftinglabs.shifting.core.discussion.TaskDiscussion;
import io.github.shiftinglabs.shifting.core.discussion.TaskDiscussionStore;
import io.github.shiftinglabs.shifting.core.domain.FetchedPullRequest;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PrRawDetail;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestIdentity;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssue;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingPullRequest;
import io.github.shiftinglabs.shifting.core.hosting.HostingPullRequestSnapshot;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.store.DecisionEventStore;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleStatus;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.stream.StreamSupport;

import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static io.github.shiftinglabs.shifting.app.git.GitTestSupport.git;
import static io.github.shiftinglabs.shifting.app.git.GitTestSupport.head;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TestAgentTaskHttpApi
        extends AbstractTestAgentHttpApi
{
    @Autowired
    private RepositorySignIn signIn;

    @Autowired
    private ApplicationEventPublisher events;

    @Autowired
    private WorkLinkStore links;

    @Autowired
    private DecisionEventStore decisionEvents;

    @Autowired
    private PrDetailStore details;

    @Autowired
    private TaskDiscussionStore discussions;

    @Autowired
    private WorkspaceRelationships relationships;

    @Autowired
    private RelatedWorkspaceWork relatedWork;

    @Test
    void aBrowserToolCallReachesTheDesktopWithTheActiveTurnAndReturnsThePageState()
            throws Exception
    {
        String path = "/api/task-browser/requests";
        driver.holdNextTurn();
        Map<String, Object> body = createTaskBody("codex", "test-model", "Check the form in the task browser");
        String task = post("/agent/tasks", body, null).getBody().required("id").asText();
        try {
            AgentTurn turn = turns.findTurnByIdempotencyKey(TaskId.valueOf(task), body.get("idempotencyKey").toString()).orElseThrow();
            long version = get(path).getBody().required("version").asLong();
            FutureTask<String> call = new FutureTask<>(() -> driver.heldProviderTurn().call("browser", "{\"action\":\"open\",\"url\":\"http://localhost:5173/form\"}"));
            Thread.startVirtualThread(call);
            JsonNode batch = get(path + "?after=" + version).getBody();
            JsonNode request = batch.required("requests").required(0);
            assertThat(request.required("taskId").asText()).isEqualTo(task);
            assertThat(request.required("turnId").asText()).isEqualTo(turn.id().toString());
            assertThat(request.at("/command/url").asText()).isEqualTo("http://localhost:5173/form");
            String id = request.required("id").asText();
            assertThat(batch.required("pending").required(0).asText()).isEqualTo(id);
            assertThat(post(path + "/" + id, ImmutableMap.of("result", "Form ready"), null).getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(call.get(5, TimeUnit.SECONDS)).isEqualTo("Form ready");
        }
        finally {
            driver.completeHeldTurn();
        }
        awaitContinuationSettled(task);
    }

    @Test
    void aSelectedMcpServerReachesTheAgentAndLeavesTheNextTurnWhenDeselected()
            throws Exception
    {
        String servers = "/api/settings/mcp-servers";
        String name = "Fixture " + workspaceId;
        var added = post(servers, ImmutableMap.of(
                "name", name, "transport", "STDIO", "target", "/usr/local/bin/catalog", "args", ImmutableList.of("--stdio"),
                "auth", "NONE", "allRepositories", false, "workspaceIds", ImmutableList.of(workspaceId), "environment", ImmutableMap.of("CATALOG_TOKEN", "secret")), null);
        assertThat(added.getStatusCode()).isEqualTo(HttpStatus.OK);
        // Its secret never comes back from Settings.
        assertThat(added.getBody().toString()).doesNotContain("secret\"");
        String serverId = StreamSupport.stream(added.getBody().spliterator(), false)
                .filter(server -> server.required("name").asText().equals(name)).findFirst().orElseThrow().required("id").asText();
        String settingsPath = servers + "/" + serverId;
        String slug = name.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
        try {
            ObjectNode request = objectMapper.valueToTree(createTaskBody("codex"));
            request.withObject("/defaults").putArray("mcpServerIds").add(serverId);
            driver.holdNextTurn();
            var created = post("/agent/tasks", request, null);
            assertThat(created.getStatusCode()).as("create response: %s", created.getBody()).isEqualTo(HttpStatus.CREATED);
            String taskId = created.getBody().required("id").asText();
            String taskPath = "/agent/tasks/" + taskId;
            String workspaceQuery = "?workspaceId=" + workspaceId;
            try {
                assertThat(get(taskPath + workspaceQuery).getBody().at("/defaults/mcpServerIds")).extracting(JsonNode::asText).containsExactly(serverId);
                // The agent connects to the server with its own client; Shifting adds no tool of its own for it.
                assertThat(driver.heldProviderTurn().session().options().mcpServers()).containsExactly(
                        new McpServer.Local(slug.length() > 48 ? slug.substring(0, 48).replaceAll("-+$", "") : slug, "/usr/local/bin/catalog",
                                ImmutableList.of("--stdio"), ImmutableMap.of("CATALOG_TOKEN", "secret")));
            }
            finally {
                driver.completeHeldTurn();
            }

            awaitContinuationSettled(taskId);
            request.withObject("/defaults").putArray("mcpServerIds");
            var updated = rest.exchange(url(taskPath + "/defaults" + workspaceQuery), HttpMethod.PUT,
                    new HttpEntity<>(ImmutableMap.of("expectedVersion", taskVersion(taskId), "defaults", request.required("defaults")), headers()), JsonNode.class);
            assertThat(updated.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(updated.getBody().at("/defaults/mcpServerIds")).isEmpty();
            driver.holdNextTurn();
            startTurn(taskId, "Continue without the fixture", "without-mcp");
            try {
                assertThat(driver.heldProviderTurn().session().options().mcpServers()).isEmpty();
            }
            finally {
                driver.completeHeldTurn();
            }
        }
        finally {
            delete(settingsPath);
        }
    }

    @Test
    void protectsAgentEndpointsAndReportsProviderStatus()
            throws Exception
    {
        assertThat(rest.getForEntity(url("/agent/providers/status"), JsonNode.class).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);

        HttpHeaders originHeaders = headers();
        originHeaders.setOrigin("https://example.com");
        ResponseEntity<JsonNode> originResponse = rest.exchange(url("/agent/providers/status"), HttpMethod.GET, new HttpEntity<>(originHeaders), JsonNode.class);
        assertThat(originResponse.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);

        ResponseEntity<JsonNode> status = get("/agent/providers/status");
        assertThat(status.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(status.getBody()).isNotNull();
        assertThat(status.getBody().get(0).get("laneId").asText()).isEqualTo("codex");
        assertThat(status.getBody().get(0).get("readiness").asText()).isEqualTo("READY");
        assertThat(status.getBody().get(0).has("health")).isFalse();
    }

    @Test
    void jiraLaunchUsesTheCanonicalTurnAndRetainsSourceOnRetry()
            throws Exception
    {
        Instant updated = Instant.parse("2026-09-16T00:00:00Z");
        String issueId = "jira-" + UUID.randomUUID();
        JiraIssue issue = new JiraIssue("connection", "cloud", issueId, "APP-7", "https://company.atlassian.net/browse/APP-7",
                "Fix selection", "Jira body kept in local metadata", "Story", new JiraDtos.Status("3", "In progress", "indeterminate"), Optional.empty(),
                ImmutableList.of(), Optional.empty(), Optional.empty(), false, false, updated, Optional.empty(), Optional.empty(), ImmutableList.of(), false,
                Optional.empty(), Optional.of(new JiraDtos.WorkspaceLink(workspaceId, "Workspace")));
        when(jira.issue("connection", "cloud", issueId)).thenReturn(issue);
        when(jira.refreshIssue("connection", "cloud", issueId)).thenReturn(issue);
        String instruction = "Implement Jira selection";
        Map<String, Object> request = ImmutableMap.<String, Object>builder().putAll(createTaskBody("codex", "test-model", instruction))
                .put("jiraSource", ImmutableMap.<String, Object>builder().put("connectionId", "connection").put("cloudId", "cloud").put("issueId", issueId)
                        .put("key", issue.key()).put("title", issue.title()).put("body", issue.body()).put("updatedAt", updated.toString()).buildOrThrow()).buildOrThrow();
        ResponseEntity<JsonNode> response = post("/agent/tasks", request, null);
        assertThat(response.getStatusCode()).as("create response: %s", response.getBody()).isEqualTo(HttpStatus.CREATED);
        JsonNode created = response.getBody();
        String taskId = created.required("id").asText();
        assertThat(created.at("/jiraSource/instructions").asText()).isEqualTo(instruction);
        assertThat(created.at("/jiraSource/issueId").asText()).isEqualTo(issueId);
        assertThat(created.at("/jiraSource/body").asText()).isEqualTo(issue.body());
        assertThat(created.path("issueSource").isNull()).isTrue();
        JsonNode firstMessage = StreamSupport.stream(get("/agent/tasks/" + taskId + "/events?after=0&limit=20").getBody().spliterator(), false)
                .filter(event -> event.path("type").asText().equals("user_message")).findFirst().orElseThrow();
        assertThat(firstMessage.at("/payload/text").asText()).isEqualTo(instruction);
        assertThat(created.at("/jiraSource/initialTurnId").asText()).isEqualTo(firstMessage.path("turnId").asText());
        when(jira.issue("connection", "cloud", issueId)).thenThrow(new AssertionError("retry must use the durable source"));
        assertThat(post("/agent/tasks", request, null).getBody().path("id").asText()).isEqualTo(taskId);
        assertThat(get("/agent/tasks/" + taskId + "?workspaceId=" + workspaceId).getBody().path("jiraSource")).isEqualTo(created.path("jiraSource"));
        verify(jira).refreshIssue("connection", "cloud", issueId);
    }

    @Test
    void issueLaunchKeepsUserInstructionVisibleAndProjectsStableSourceTurn()
            throws Exception
    {
        Workspace workspace = workspaces.findById(workspaceId).orElseThrow();
        Instant updated = Instant.parse("2026-09-16T00:00:00Z");
        long issueId = workspace.monitoredRepositoryId() * 1000 + 7;
        HostedIssueSource source = new HostedIssueSource("github.com", issueId, workspace.monitoredRepository().fullName(), 7,
                "https://github.com/" + workspace.monitoredRepository().fullName() + "/issues/7", "Fix issue selection", "Long source description kept in local metadata", updated);
        issueRows.saveSyncPage(workspaces.findHostingRepositoryId(workspace.id()).orElseThrow(), ImmutableList.of(new RepositoryIssue(issueId, 7, source.title(), source.body(),
                "alice", "", source.url(), ImmutableList.of(), ImmutableList.of(), 0, updated, updated, Optional.empty())));
        when(credentials.resolveGitHubToken()).thenReturn("pat");
        when(issueClient.fetchOpenIssueSource("pat", workspace.monitoredRepository(), 7)).thenReturn(source);
        String instruction = "Implement issue selection";
        Map<String, Object> request = ImmutableMap.<String, Object>builder().putAll(createTaskBody("codex", "test-model", instruction))
                .put("issueSource", ImmutableMap.of("issueId", issueId, "number", 7, "updatedAt", updated.toString())).buildOrThrow();
        ResponseEntity<JsonNode> response = post("/agent/tasks", request, null);
        assertThat(response.getStatusCode()).as("create response: %s", response.getBody()).isEqualTo(HttpStatus.CREATED);
        JsonNode created = response.getBody();
        String taskId = created.required("id").asText();
        assertThat(created.path("title").asText()).isEqualTo(instruction);
        assertThat(created.path("titleSource").asText()).isEqualTo("PROVISIONAL");
        assertThat(created.at("/issueSource/instructions").asText()).isEqualTo(instruction);
        assertThat(created.at("/issueSource/body").asText()).isEqualTo(source.body());
        JsonNode firstMessage = StreamSupport.stream(get("/agent/tasks/" + taskId + "/events?after=0&limit=20").getBody().spliterator(), false)
                .filter(event -> event.path("type").asText().equals("user_message")).findFirst().orElseThrow();
        assertThat(firstMessage.at("/payload/text").asText()).isEqualTo(instruction);
        assertThat(created.at("/issueSource/initialTurnId").asText()).isEqualTo(firstMessage.path("turnId").asText());
        awaitCondition(() -> get("/agent/tasks/" + taskId + "?workspaceId=" + workspaceId).getBody().path("titleSource").asText().equals("AGENT"));
        assertThat(get("/agent/tasks/" + taskId + "?workspaceId=" + workspaceId).getBody().path("title").asText()).isEqualTo("Name first task");
        issueRows.delete(workspaces.findHostingRepositoryId(workspace.id()).orElseThrow(), 7);
        JsonNode retained = get("/agent/tasks/" + taskId + "?workspaceId=" + workspaceId).getBody();
        assertThat(retained.path("issueSource")).isEqualTo(created.path("issueSource"));
        assertThat(post("/agent/tasks", request, null).getBody().path("id").asText()).isEqualTo(taskId);
        verify(issueClient).fetchOpenIssueSource("pat", workspace.monitoredRepository(), 7);
    }

    @Test
    void aTaskForWorkWithoutASourceBecomesItsAttemptAndConcludedWorkRefusesOne()
            throws Exception
    {
        String planned = workWithoutSource(WorkItem.State.PLANNED);
        ResponseEntity<JsonNode> response = post("/agent/tasks", workLaunch(planned), null);
        assertThat(response.getStatusCode()).as("create response: %s", response.getBody()).isEqualTo(HttpStatus.CREATED);
        assertThat(workItems.findByIdentity(WorkItemLink.taskIdentity(response.getBody().required("id").asText()))).map(WorkItem::id).contains(planned);
        assertThat(workItems.find(planned).orElseThrow().state()).isEqualTo(WorkItem.State.WORKING);

        Map<String, Object> refusedLaunch = workLaunch(workWithoutSource(WorkItem.State.DONE));
        ResponseEntity<JsonNode> refused = post("/agent/tasks", refusedLaunch, null);
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(refused.getBody().path("message").asText()).contains("Reopen the work item");
        assertThat(get("/agent/tasks/" + refusedLaunch.get("taskId") + "?workspaceId=" + workspaceId).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void theNextTaskKeepsThePullRequestItGoesOnFromAndAnyOtherNameIsNoError()
            throws Exception
    {
        saveListed(REPOSITORY, ImmutableList.of(fetchedPullRequest(12, "raise-the-limit")));
        String next = goOnFrom(ImmutableMap.of("repo", REPOSITORY, "number", 12));
        // The task also notes that nobody is signed in here to read the pull request.
        assertThat(links.from(next)).filteredOn(link -> link.kind() == CAME_FROM).extracting(WorkLink::kind, WorkLink::to, WorkLink::workspaceId, WorkLink::title).containsExactly(
                tuple(CAME_FROM, WorkLink.pullRequest(workspaces.findHostingRepositoryId(workspaceId).orElseThrow(), 12), workspaceId, REPOSITORY + "#12 PR 12"));

        for (Map<String, Object> other : ImmutableList.<Map<String, Object>>of(ImmutableMap.of("repo", "owner/elsewhere", "number", 12),
                ImmutableMap.of("repo", REPOSITORY, "number", 99), ImmutableMap.of())) {
            assertThat(links.from(goOnFrom(other))).isEmpty();
        }
    }

    private String goOnFrom(Map<String, Object> pullRequest)
            throws Exception
    {
        ResponseEntity<JsonNode> response = post("/agent/tasks",
                ImmutableMap.<String, Object>builder().putAll(createTaskBody("codex", "test-model", "Limit it by plan")).put("cameFrom", pullRequest).buildOrThrow(), null);
        assertThat(response.getStatusCode()).as("create response: %s", response.getBody()).isEqualTo(HttpStatus.CREATED);
        return WorkLink.task(response.getBody().required("id").asText());
    }

    @Test
    void aTaskAboutAnEmailComesFromIt()
            throws Exception
    {
        GoogleAccount ana = new GoogleAccount("p1", "people/1", "ana@demo.example", "Ana", GoogleAccount.State.READY, Optional.empty());
        doReturn(new GoogleStatus(new GoogleStatus.Connector(GoogleStatus.ConnectorState.READY, 0, Optional.empty()), ImmutableList.of(ana), Optional.empty()))
                .when(google).status();
        Map<String, Object> request = ImmutableMap.<String, Object>builder().putAll(createTaskBody("codex", "test-model", "Limit it by plan"))
                .put("mail", ImmutableMap.of("profile", "p1", "threadId", "t1", "subject", "Uploads fail over 10 MB")).buildOrThrow();

        ResponseEntity<JsonNode> response = post("/agent/tasks", request, null);

        assertThat(response.getStatusCode()).as("create response: %s", response.getBody()).isEqualTo(HttpStatus.CREATED);
        assertThat(links.from(WorkLink.task(response.getBody().required("id").asText()))).filteredOn(link -> link.kind() == CAME_FROM)
                .extracting(WorkLink::to, WorkLink::workspaceId, WorkLink::title, WorkLink::address).containsExactly(
                        tuple(WorkLink.mail("p1", "t1"), workspaceId, "Uploads fail over 10 MB", Optional.of("https://mail.google.com/mail/?authuser=ana%40demo.example#all/t1")));
    }

    @Test
    void issueLaunchRecordsOneWorkItemAndRefusesConcludedOrForeignWorkBeforeFetching()
            throws Exception
    {
        Workspace workspace = workspaces.findById(workspaceId).orElseThrow();
        when(credentials.resolveGitHubToken()).thenReturn("pat");
        HostedIssueSource started = cachedIssue(workspace, 8);
        ResponseEntity<JsonNode> response = post("/agent/tasks", issueLaunch(started), null);
        assertThat(response.getStatusCode()).as("create response: %s", response.getBody()).isEqualTo(HttpStatus.CREATED);
        WorkItem work = workItems.findByIdentity(WorkItemLink.issueIdentity("github.com", started.issueId())).orElseThrow();
        assertThat(workItems.findByIdentity(WorkItemLink.taskIdentity(response.getBody().required("id").asText()))).contains(work);
        assertThat(work.workspaceId()).isEqualTo(workspaceId);
        assertThat(work.state()).isEqualTo(WorkItem.State.WORKING);

        HostedIssueSource dropped = cachedIssue(workspace, 9);
        saveWorkItem(workspaceId, GoalReferenceReader.issueLink(dropped, Instant.now()), WorkItem.State.DROPPED);
        Map<String, Object> refusedLaunch = issueLaunch(dropped);
        ResponseEntity<JsonNode> refused = post("/agent/tasks", refusedLaunch, null);
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(refused.getBody().path("message").asText()).contains("Reopen the work item");
        assertThat(get("/agent/tasks/" + refusedLaunch.get("taskId") + "?workspaceId=" + workspaceId).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        HostedIssueSource foreign = cachedIssue(workspace, 10);
        saveWorkItem("other-workspace", GoalReferenceReader.issueLink(foreign, Instant.now()), WorkItem.State.PLANNED);
        ResponseEntity<JsonNode> elsewhere = post("/agent/tasks", issueLaunch(foreign), null);
        assertThat(elsewhere.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(elsewhere.getBody().path("message").asText()).contains("belongs to workspace other-workspace");
        // Both refusals come before the issue fetch, and so before any worktree is prepared.
        verify(issueClient, never()).fetchOpenIssueSource("pat", workspace.monitoredRepository(), 9);
        verify(issueClient, never()).fetchOpenIssueSource("pat", workspace.monitoredRepository(), 10);
    }

    @Test
    void anIssueStartsAgainOnceItsPullRequestMergedWhileItsTaskIsStillOpen()
            throws Exception
    {
        when(credentials.resolveGitHubToken()).thenReturn("pat");
        // The refresh below reads all open work, also what other tests started from a ticket.
        when(jira.issue(anyString(), anyString(), anyString())).thenThrow(new ResponseStatusException(HttpStatus.NOT_FOUND));
        HostedIssueSource source = cachedIssue(workspaces.findById(workspaceId).orElseThrow(), 11);
        String first = post("/agent/tasks", issueLaunch(source), null).getBody().required("id").asText();
        awaitContinuationSettled(first);
        String issues = "/api/workspaces/" + workspaceId + "/issues";
        assertThat(get(issues + "/11").getBody().at("/developmentTask/ended").isBoolean()).isTrue();
        assertThat(get(issues + "/11").getBody().at("/developmentTask/ended").asBoolean()).isFalse();
        HttpHeaders held = headers();
        held.setIfNoneMatch(get(issues + "/attention").getHeaders().getETag());
        assertThat(rest.exchange(url(issues + "/attention"), HttpMethod.GET, new HttpEntity<>(held), JsonNode.class).getStatusCode()).isEqualTo(HttpStatus.NOT_MODIFIED);

        // The refresh that sees the merge ties the pull request to its task and finishes the work.
        Instant merged = Instant.now();
        saveListed(REPOSITORY, ImmutableList.of(new FetchedPullRequest(491L, REPOSITORY, 491, "PR 491", "contributor", "https://github.com/" + REPOSITORY + "/pull/491",
                merged, merged, PullRequest.Origin.AUTHORED, ImmutableList.of(), ImmutableMap.of(), false, "merged", merged, merged, ImmutableList.of(), null, null,
                tasks.get(TaskId.valueOf(first)).taskWorktree().orElseThrow().generatedBranch())));
        events.publishEvent(new PullRequestsRefreshed());
        String identity = WorkItemLink.issueIdentity("github.com", source.issueId());
        await().untilAsserted(() -> assertThat(workItems.findByIdentity(identity)).map(WorkItem::state).contains(WorkItem.State.DONE));
        await().untilAsserted(() -> assertThat(get(issues + "/11").getBody().at("/developmentTask/ended").asBoolean()).isTrue());
        assertThat(tasks.get(TaskId.valueOf(first)).state()).isEqualTo(TaskState.OPEN);
        assertThat(rest.exchange(url(issues + "/attention"), HttpMethod.GET, new HttpEntity<>(held), JsonNode.class).getStatusCode()).isEqualTo(HttpStatus.OK);

        assertThat(post("/agent/tasks", issueLaunch(source), null).getBody().required("id").asText()).as("without naming the old task it opens").isEqualTo(first);
        Map<String, Object> again = new HashMap<>(issueLaunch(source));
        again.put("issueSource", ImmutableMap.of("issueId", source.issueId(), "number", source.number(), "updatedAt", source.updatedAt().toString(), "replaces", first));
        again.put("developmentAutomation", ImmutableMap.of("level", "DRAFT_PR"));
        WorkItem finished = workItems.findByIdentity(identity).orElseThrow();
        again.put("itemSettings", ImmutableMap.of("sourceId", identity, "revision", finished.revision(),
                "completionRule", "MERGED_DELIVERY", "updates", ImmutableMap.of("commentOnPublish", true, "commentOnClose", false)));

        // The user stops it before its agent has the message.
        signIn.save(workspaceId, "sleep 60", 12);
        CompletableFuture<ResponseEntity<JsonNode>> stopping = createInBackground(again);
        await().atMost(30, TimeUnit.SECONDS)
                .until(() -> get("/agent/tasks/" + again.get("taskId") + "/startup").getBody().required("phase").asText().equals("SIGN_IN"));
        assertThat(workItems.findByIdentity(identity)).map(WorkItem::state).contains(WorkItem.State.WORKING);
        assertThat(stopStart(again).required("sent").asBoolean()).isFalse();
        assertThat(stopping.get(30, TimeUnit.SECONDS).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        signIn.save(workspaceId, "", 12);
        assertThat(get(issues + "/11").getBody().at("/developmentTask/taskId").asText()).as("the page still leads to the last task").isEqualTo(first);
        assertThat(workItems.findByIdentity(identity)).contains(finished);

        // The words come back to the box, which sends them again with what it knew before.
        again.putAll(createTaskBody("codex", "test-model", "Implement " + source.title()));
        again.put("developmentAutomation", ImmutableMap.of("level", "DRAFT_PR"));
        ResponseEntity<JsonNode> next = post("/agent/tasks", again, null);
        assertThat(next.getStatusCode()).as("create response: %s", next.getBody()).isEqualTo(HttpStatus.CREATED);
        String second = next.getBody().required("id").asText();
        assertThat(second).isNotEqualTo(first);
        assertThat(get(issues + "/11").getBody().at("/developmentTask/taskId").asText()).isEqualTo(second);
        WorkItem work = workItems.findByIdentity(identity).orElseThrow();
        assertThat(work.state()).isEqualTo(WorkItem.State.WORKING);
        assertThat(work.history()).extracting(WorkItemEvent::action).containsSubsequence("DELIVERED", "REOPEN", "LINKED");
        assertThat(work.links()).extracting(WorkItemLink::identity).contains(WorkItemLink.taskIdentity(first), WorkItemLink.taskIdentity(second));
        assertThat(work.links()).filteredOn(link -> link.updates().isPresent()).extracting(WorkItemLink::identity).containsExactly(WorkItemLink.taskIdentity(second));
    }

    @Test
    void jiraLaunchRefusesDroppedWorkBeforeRefreshingTheTicket()
            throws Exception
    {
        Instant updated = Instant.parse("2026-09-16T00:00:00Z");
        String issueId = "jira-" + UUID.randomUUID();
        JiraIssue issue = new JiraIssue("connection", "cloud", issueId, "APP-8", "https://company.atlassian.net/browse/APP-8",
                "Fix selection", "Jira body", "Story", new JiraDtos.Status("3", "In progress", "indeterminate"), Optional.empty(),
                ImmutableList.of(), Optional.empty(), Optional.empty(), false, false, updated, Optional.empty(), Optional.empty(), ImmutableList.of(), false,
                Optional.empty(), Optional.of(new JiraDtos.WorkspaceLink(workspaceId, "Workspace")));
        when(jira.issue("connection", "cloud", issueId)).thenReturn(issue);
        JiraIssueSource source = new JiraIssueSource("connection", "cloud", issueId, issue.key(), issue.url(), issue.title(), issue.body(), updated);
        saveWorkItem(workspaceId, GoalReferenceReader.jiraLink(source, updated), WorkItem.State.DROPPED);
        Map<String, Object> request = ImmutableMap.<String, Object>builder().putAll(createTaskBody("codex", "test-model", "Implement Jira selection"))
                .put("jiraSource", ImmutableMap.<String, Object>builder().put("connectionId", "connection").put("cloudId", "cloud").put("issueId", issueId)
                        .put("key", issue.key()).put("title", issue.title()).put("body", issue.body()).put("updatedAt", updated.toString()).buildOrThrow()).buildOrThrow();
        ResponseEntity<JsonNode> response = post("/agent/tasks", request, null);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody().path("message").asText()).contains("Reopen the work item");
        verify(jira, never()).refreshIssue("connection", "cloud", issueId);
    }

    @Test
    void startupPhaseIsEmptyOutsideAnInFlightCreation()
            throws Exception
    {
        String taskId = post("/agent/tasks", createTaskBody("codex"), null).getBody().required("id").asText();

        assertThat(get("/agent/tasks/" + taskId + "/startup").getBody().required("phase").isNull()).isTrue();
        assertThat(get("/agent/tasks/" + UUID.randomUUID() + "/startup").getBody().required("phase").isNull()).isTrue();
    }

    @Test
    void stoppingDuringTheFetchAnswersAtOnceAndNeverMakesTheTask()
            throws Exception
    {
        CountDownLatch fetching = new CountDownLatch(1);
        CountDownLatch fetched = new CountDownLatch(1);
        when(provisioning.synchronizeCode(workspaceId)).thenAnswer(ignored -> {
            fetching.countDown();
            fetched.await(30, TimeUnit.SECONDS);
            return new WorkspaceCodeSyncResult(true, ImmutableSet.of());
        });
        Map<String, Object> request = createTaskBody("codex");
        CompletableFuture<ResponseEntity<JsonNode>> start = createInBackground(request);
        assertThat(fetching.await(30, TimeUnit.SECONDS)).isTrue();

        assertThat(stopStart(request).required("sent").asBoolean()).isFalse();
        assertThat(start).as("the fetch still runs").isNotDone();
        fetched.countDown();
        assertStoppedWithNothingLeft(request, start.get(30, TimeUnit.SECONDS));

        // The same words start again as a new task.
        when(provisioning.synchronizeCode(workspaceId)).thenReturn(new WorkspaceCodeSyncResult(true, ImmutableSet.of()));
        assertThat(post("/agent/tasks", createTaskBody("codex"), null).getStatusCode()).isEqualTo(HttpStatus.CREATED);
    }

    @Test
    void aStopThatOvertakesItsStartStillEndsIt()
            throws Exception
    {
        Map<String, Object> request = createTaskBody("codex");
        assertThat(stopStart(request).required("sent").asBoolean()).isFalse();
        assertStoppedWithNothingLeft(request, post("/agent/tasks", request, null));
        verify(provisioning, never()).synchronizeCode(workspaceId);
    }

    @Test
    void stoppingWhileTheRepositoryWaitsForItsSignInRemovesTheSavedTask()
            throws Exception
    {
        signIn.save(workspaceId, "sleep 60", 12);
        Map<String, Object> request = createTaskBody("codex");
        CompletableFuture<ResponseEntity<JsonNode>> start = createInBackground(request);
        await().atMost(30, TimeUnit.SECONDS)
                .until(() -> get("/agent/tasks/" + request.get("taskId") + "/startup").getBody().required("phase").asText().equals("SIGN_IN"));
        Path worktree = tasks.get(TaskId.valueOf(request.get("taskId").toString())).worktree();
        assertThat(worktree).isDirectory();

        assertThat(stopStart(request).required("sent").asBoolean()).isFalse();
        // The same issue can be started again as soon as Stop answers, so the saved task is gone by then.
        assertThat(tasks.find(TaskId.valueOf(request.get("taskId").toString()))).isEmpty();
        assertStoppedWithNothingLeft(request, start.get(30, TimeUnit.SECONDS));
        assertThat(worktree).doesNotExist();

        // Nor does an issue's first start leave a work item behind, so the next one finds the issue as this one did.
        when(credentials.resolveGitHubToken()).thenReturn("pat");
        HostedIssueSource source = cachedIssue(workspaces.findById(workspaceId).orElseThrow(), 12);
        String identity = WorkItemLink.issueIdentity("github.com", source.issueId());
        Map<String, Object> issue = new HashMap<>(issueLaunch(source));
        issue.put("developmentAutomation", ImmutableMap.of("level", "DRAFT_PR"));
        issue.put("itemSettings", ImmutableMap.of("sourceId", identity, "completionRule", "MERGED_DELIVERY",
                "updates", ImmutableMap.of("commentOnPublish", false, "commentOnClose", false)));
        CompletableFuture<ResponseEntity<JsonNode>> first = createInBackground(issue);
        await().atMost(30, TimeUnit.SECONDS)
                .until(() -> get("/agent/tasks/" + issue.get("taskId") + "/startup").getBody().required("phase").asText().equals("SIGN_IN"));
        assertThat(workItems.findByIdentity(identity)).isPresent();
        stopStart(issue);
        assertStoppedWithNothingLeft(issue, first.get(30, TimeUnit.SECONDS));
        assertThat(workItems.findByIdentity(identity)).isEmpty();
        signIn.save(workspaceId, "", 12);
        issue.putAll(createTaskBody("codex", "test-model", "Implement " + source.title()));
        issue.put("developmentAutomation", ImmutableMap.of("level", "DRAFT_PR"));
        ResponseEntity<JsonNode> next = post("/agent/tasks", issue, null);
        assertThat(next.getStatusCode()).as("create response: %s", next.getBody()).isEqualTo(HttpStatus.CREATED);
    }

    @Test
    void stoppingOnceTheAgentHasTheMessageStopsThatTurnAndKeepsTheTask()
            throws Exception
    {
        driver.holdNextTurn();
        Map<String, Object> request = createTaskBody("codex");
        assertThat(post("/agent/tasks", request, null).getStatusCode()).isEqualTo(HttpStatus.CREATED);

        assertThat(stopStart(request).required("sent").asBoolean()).isTrue();
        TaskId taskId = TaskId.valueOf(request.get("taskId").toString());
        AgentTurn first = turns.findTurnByIdempotencyKey(taskId, request.get("idempotencyKey").toString()).orElseThrow();
        assertThat(first.cancellationRequestedAt()).isPresent();
        awaitCondition(() -> turns.get(first.id()).state().terminal());
        assertThat(get("/agent/tasks/" + taskId + "?workspaceId=" + workspaceId).getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    private CompletableFuture<ResponseEntity<JsonNode>> createInBackground(Map<String, Object> request)
    {
        return CompletableFuture.supplyAsync(() -> {
            try {
                return post("/agent/tasks", request, null);
            }
            catch (Exception e) {
                throw new CompletionException(e);
            }
            // Its own thread: from the shared pool, this test's thread could pick the request up itself while it waits for another answer.
        }, Thread::startVirtualThread);
    }

    private JsonNode stopStart(Map<String, Object> request)
            throws Exception
    {
        ResponseEntity<JsonNode> response = post("/agent/tasks/" + request.get("taskId") + "/startup/stop", ImmutableMap.of(), request.get("idempotencyKey").toString());
        assertThat(response.getStatusCode()).as("stop response: %s", response.getBody()).isEqualTo(HttpStatus.OK);
        return response.getBody();
    }

    private void assertStoppedWithNothingLeft(Map<String, Object> request, ResponseEntity<JsonNode> response)
    {
        assertThat(response.getStatusCode()).as("create response: %s", response.getBody()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody().path("message").asText()).isEqualTo("The task was stopped before it started");
        assertThat(get("/agent/tasks/" + request.get("taskId") + "?workspaceId=" + workspaceId).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(git(repository, "for-each-ref", "--format=%(refname:short)", "refs/heads/").lines()).containsExactly("main");
    }

    @Test
    void listsThePullRequestsOnTheTasksBranch()
            throws Exception
    {
        String taskId = post("/agent/tasks", createTaskBody("codex"), null).getBody().required("id").asText();
        AgentTask task = tasks.get(TaskId.valueOf(taskId));
        String branch = task.taskWorktree().orElseThrow().generatedBranch();
        String path = "/agent/tasks/" + taskId + "/pull-requests?workspaceId=";
        assertThat(get(path + workspaceId).getBody()).isEmpty();

        saveListed(REPOSITORY, ImmutableList.of(fetchedPullRequest(482, branch), fetchedPullRequest(483, "feature")));

        JsonNode listed = get(path + workspaceId).getBody();
        assertThat(listed).hasSize(1);
        assertThat(listed.get(0).get("number").asInt()).isEqualTo(482);
        assertThat(listed.get(0).get("headRef").asText()).isEqualTo(branch);
        assertThat(listed.get(0).get("baseRef").asText()).isEqualTo("main");
        assertThat(listed.get(0).get("changedFiles").asInt()).isEqualTo(3);
        // Another workspace cannot see this task, let alone its pull requests.
        assertThat(get(path + "another-workspace").getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void listsPullRequestsAfterTheAgentRenamesItsBranch()
            throws Exception
    {
        String taskId = post("/agent/tasks", createTaskBody("codex"), null).getBody().required("id").asText();
        TaskWorktree worktree = tasks.get(TaskId.valueOf(taskId)).taskWorktree().orElseThrow();
        String branch = "published-" + taskId;
        git(worktree.canonicalWorktree(), "branch", "-m", branch);
        saveListed(
                REPOSITORY,
                ImmutableList.of(fetchedPullRequest(484, worktree.generatedBranch()), fetchedPullRequest(485, branch), fetchedPullRequest(486, "unrelated"),
                        // Another author's fork on the same renamed branch name is not the task's pull request.
                        fetchedPullRequest(487, branch).withOrigin(PullRequest.Origin.OTHER)));

        JsonNode listed = get("/agent/tasks/" + taskId + "/pull-requests?workspaceId=" + workspaceId).getBody();
        assertThat(listed).hasSize(2);
        assertThat(listed.get(0).get("number").asInt()).isEqualTo(485);
        assertThat(listed.get(0).get("headRef").asText()).isEqualTo(branch);
        assertThat(listed.get(1).get("number").asInt()).isEqualTo(484);
        assertThat(tasks.get(TaskId.valueOf(taskId)).taskWorktree()).contains(worktree);

        git(worktree.canonicalWorktree(), "switch", "--detach");
        assertThat(get("/agent/tasks/" + taskId + "/pull-requests?workspaceId=" + workspaceId).getBody()).hasSize(1);
    }

    @Test
    void thePullRequestsHistoryKeepsATaskWhoseBranchIsGone()
            throws Exception
    {
        Map<String, Object> request = new HashMap<>(createTaskBody("codex", "test-model", "Raise the upload limit"));
        request.put("typed", "Raise the upload limit");
        String taskId = post("/agent/tasks", request, null).getBody().required("id").asText();
        TaskWorktree worktree = tasks.get(TaskId.valueOf(taskId)).taskWorktree().orElseThrow();
        String branch = "raise-limit-" + taskId;
        git(worktree.canonicalWorktree(), "branch", "-m", branch);
        // Opened by hand, so only the refresh finds it.
        saveListed(REPOSITORY, ImmutableList.of(fetchedPullRequest(REPOSITORY, 489, branch, "contributor", Instant.now())));
        events.publishEvent(new PullRequestsRefreshed());
        await().untilAsserted(() -> assertThat(history(489)).contains("You asked the dev agent: Raise the upload limit"));

        git(worktree.canonicalWorktree(), "branch", "-m", "something-else-" + taskId);

        assertThat(get("/agent/tasks/" + taskId + "/pull-requests?workspaceId=" + workspaceId).getBody()).isEmpty();
        assertThat(history(489)).contains("You asked the dev agent: Raise the upload limit");
        assertThat(history(490)).isEmpty();
    }

    @Test
    void whatTheUserAskedOutlivesATaskThatHasAPullRequest()
            throws Exception
    {
        String taskId = startFromCard("Raise the upload limit");
        startTurn(taskId, "Say why it failed", "second");
        awaitContinuationSettled(taskId);
        String task = "/agent/tasks/" + taskId + "?workspaceId=" + workspaceId;
        String keptIn = "/agent/tasks/kept-in?workspaceId=" + workspaceId + "&taskIds=" + taskId;
        assertThat(get(keptIn).getBody()).isEmpty();
        links.save(new WorkLink(WorkLink.task(taskId), WorkLink.Kind.CAME_FROM, WorkLink.slack("slack:C1:1"), workspaceId, Instant.now(), "Slack, #support", Optional.empty()));
        links.save(new WorkLink(WorkLink.task(taskId), WorkLink.Kind.READ, WorkLink.jira("cloud", "10042"), workspaceId, Instant.now(), "DEMO-7 Uploads fail", Optional.empty()));
        // Its branch alone tells which pull request it has.
        saveListed(REPOSITORY, ImmutableList.of(fetchedPullRequest(491, tasks.get(TaskId.valueOf(taskId)).taskWorktree().orElseThrow().generatedBranch())));
        observed(taskId, "pr:" + workspaceId + ":" + REPOSITORY + "#491", "approval:1", "mvn verify");
        assertThat(get(keptIn).getBody()).hasSize(1);
        assertThat(get(keptIn).getBody().get(0).required("name").asText()).isEqualTo(REPOSITORY + "#491");

        // The history of Home stays as it is, down to the fields of a row.
        JsonNode plain = timeline(491, false);
        assertThat(plain).allSatisfy(row -> assertThat(row.fieldNames()).toIterable().containsExactly("id", "at", "label", "text", "taskId", "reviewId"));
        assertThat(history(491)).contains("Approval requested: mvn verify", "You asked the dev agent: Say why it failed").noneMatch(row -> row.startsWith("Worked on"));
        JsonNode story = timeline(491, true);
        JsonNode worked = row(story, "agent:" + taskId);
        assertThat(worked.required("text").asText()).isEqualTo("codex");
        assertThat(worked.required("taskId").asText()).isEqualTo(taskId);
        assertThat(worked.required("links").get(0).required("workspaceId").asText()).isEqualTo(workspaceId);
        assertThat(worked.required("links").get(0).required("facts").asText()).isEqualTo("2 turns");
        assertThat(row(story, "read:" + taskId).required("text").asText()).isEqualTo("DEMO-7");
        assertThat(row(story, "started:TASK:" + taskId).required("links").get(0).required("name").asText()).isEqualTo("Slack, #support");

        assertThat(delete(task).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

        List<String> left = history(491);
        assertThat(left).hasSize(4).contains("Started from: Slack, #support", "You asked the dev agent: Raise the upload limit", "You asked the dev agent: Say why it failed");
        assertThat(left.getFirst()).startsWith("Dev agent: deterministic: ").contains("Say why it failed");
        JsonNode after = timeline(491, true);
        assertThat(after).hasSize(5);
        JsonNode named = row(after, "agent:" + taskId).required("links").get(0);
        assertThat(named.required("facts").asText()).isEqualTo("deleted");
        assertThat(named.required("workspaceId").isNull()).isTrue();
        assertThat(row(after, "started:TASK:" + taskId).required("links")).hasSize(1);
        assertThat(links.from(WorkLink.task(taskId))).extracting(WorkLink::kind).containsExactlyInAnyOrder(WorkLink.Kind.CAME_FROM, WorkLink.Kind.WORKS_ON);
        assertThat(get(keptIn).getBody()).isEmpty();
        // Updates still lists the open pull request, and Home may show the task for a moment longer.
        assertThat(get("/api/home/timelines").getBody()).filteredOn(row -> row.required("work").asText().endsWith("#491")).singleElement()
                .satisfies(row -> assertThat(row.required("taskId").isNull()).isTrue());
        observed(taskId, "pr:" + workspaceId + ":" + REPOSITORY + "#491", "approval:1", "mvn verify");
        // Deleting what is already gone changes nothing.
        assertThat(delete(task).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(history(491)).isEqualTo(left);
    }

    @Test
    void aTaskWithoutAPullRequestLeavesNothing()
            throws Exception
    {
        String taskId = startFromCard("Why do uploads fail?");
        links.save(new WorkLink(WorkLink.task(taskId), WorkLink.Kind.CAME_FROM, WorkLink.slack("slack:C1:1"), workspaceId, Instant.now(), "Slack, #support", Optional.empty()));
        observed(taskId, "task:" + taskId, "question:1", "Which proxy?");
        assertThat(decisionEvents.history("task:" + taskId)).hasSize(1);

        assertThat(delete("/agent/tasks/" + taskId + "?workspaceId=" + workspaceId).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

        assertThat(decisionEvents.history("task:" + taskId)).isEmpty();
        assertThat(links.from(WorkLink.task(taskId))).isEmpty();
    }

    @Test
    void aStoryTellsHowThePullRequestEnded()
            throws Exception
    {
        FetchedPullRequest open = fetchedPullRequest(492, "limits");
        Instant merged = open.createdAt().plus(Duration.ofDays(2));
        saveListed(REPOSITORY, ImmutableList.of(new FetchedPullRequest(open.remoteId(), open.repo(), open.number(), open.title(), open.author(), open.htmlUrl(), open.createdAt(),
                merged, open.origin(), open.labels(), open.labelColors(), false, "merged", merged, merged, open.requestedReviewers(), null, null, open.headRef())));
        assertThat(timeline(492, false)).isEmpty();

        JsonNode story = timeline(492, true);
        assertThat(story).hasSize(1);
        assertThat(story.get(0).required("label").asText()).isEqualTo("Merged");
        assertThat(story.get(0).required("text").asText()).isEqualTo("after 2 days");
        assertThat(story.get(0).has("links")).isFalse();
        // Nobody has read its reviews yet.
        assertThat(story.get(0).required("facts")).isEqualTo(objectMapper.readTree("{\"turns\": 0, \"reviews\": null, \"repairs\": 0}"));
    }

    /** A task whose first message holds more than the user typed. */
    private String startFromCard(String words)
            throws Exception
    {
        Map<String, Object> request = new HashMap<>(createTaskBody("codex", "test-model", words + "\n\nAsked in a card that said:\n“Uploads fail”"));
        request.put("typed", words);
        return post("/agent/tasks", request, null).getBody().required("id").asText();
    }

    /** As Home saves what a card showed. */
    private void observed(String taskId, String work, String id, String text)
            throws Exception
    {
        assertThat(post("/api/home/timeline", ImmutableList.of(ImmutableMap.of("work", work, "workspaceId", workspaceId, "taskId", taskId, "id", id, "title", "Uploads",
                "label", "Approval requested", "text", text, "at", Instant.now().toString())), null).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }

    private static JsonNode row(JsonNode rows, String id)
    {
        return StreamSupport.stream(rows.spliterator(), false).filter(row -> row.required("id").asText().equals(id)).findFirst()
                .orElseThrow(() -> new AssertionError("No " + id + " in " + rows));
    }

    private JsonNode timeline(int number, boolean story)
    {
        String work = URLEncoder.encode("pr:" + workspaceId + ":" + REPOSITORY + "#" + number, UTF_8);
        URI address = URI.create(url("/api/home/timeline?work=" + work + (story ? "&story=true" : "")));
        return rest.exchange(address, HttpMethod.GET, new HttpEntity<>(headers()), JsonNode.class).getBody();
    }

    private List<String> history(int number)
    {
        return StreamSupport.stream(timeline(number, false).spliterator(), false).map(row -> row.required("label").asText() + ": " + row.required("text").asText()).toList();
    }

    @Test
    void refreshesARenamedTaskBranchBeforeSearchHasItsHeadRef()
            throws Exception
    {
        String taskId = post("/agent/tasks", createTaskBody("codex"), null).getBody().required("id").asText();
        TaskWorktree worktree = tasks.get(TaskId.valueOf(taskId)).taskWorktree().orElseThrow();
        String branch = "new-pr-" + taskId;
        git(worktree.canonicalWorktree(), "branch", "-m", branch);
        saveListed(REPOSITORY, ImmutableList.of(fetchedPullRequest(488, null)));
        String path = "/agent/tasks/" + taskId + "/pull-requests";
        assertThat(get(path + "?workspaceId=" + workspaceId).getBody()).isEmpty();
        useWorkspaceHosting("alice");
        discoverPullRequest(RepoRef.of("shifting", "agent-e2e"), fetchedPullRequest(488, branch));

        ResponseEntity<JsonNode> response = post(path + "/sync?workspaceId=" + workspaceId, ImmutableMap.of(), null);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).hasSize(1);
        assertThat(response.getBody().get(0).get("number").asInt()).isEqualTo(488);
        assertThat(response.getBody().get(0).get("headRef").asText()).isEqualTo(branch);
        assertThat(get(path + "?workspaceId=" + workspaceId).getBody()).hasSize(1);
        assertThat(post(path + "/sync?workspaceId=another-workspace", ImmutableMap.of(), null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        verify(gitHub, times(1)).fetchPullRequestIdentities("pat", RepoRef.of("shifting", "agent-e2e"), RepoRef.of("shifting", "agent-e2e"), branch);
    }

    @Test
    void discoversUpstreamPullRequestsForATaskInADifferentlyNamedFork()
            throws Exception
    {
        RepoRef fork = RepoRef.of("contributor", "repository-copy");
        RepoRef upstream = RepoRef.of("owner", "repository");
        String origin = "https://github.com/" + fork.fullName() + ".git";
        String upstreamUrl = "https://github.com/" + upstream.fullName() + ".git";
        Workspace previous = workspaces.findById(workspaceId).orElseThrow();
        long upstreamId = NEXT_REPOSITORY_ID.incrementAndGet();
        workspaces.save(new Workspace(
                workspaceId, previous.name(), previous.selectedRepositoryId(), fork,
                Optional.of(upstreamId), Optional.of(upstream), upstreamId, upstream, Workspace.Topology.FORK,
                "main", origin, Optional.of("master"), Optional.of(upstreamUrl), repository.toString(),
                previous.lastCodeSyncAt(), previous.lastMetadataSyncAt(), previous.displayOrder(), previous.createdAt(), Instant.now(), HostingServer.GITHUB_COM));
        git(repository, "remote", "set-url", "origin", origin);
        git(repository, "remote", "add", "upstream", upstreamUrl);
        git(repository, "update-ref", "refs/remotes/upstream/master", "HEAD");
        useWorkspaceHosting("contributor");
        String taskId = post("/agent/tasks", createTaskBody("codex"), null).getBody().required("id").asText();
        AgentTask task = tasks.get(TaskId.valueOf(taskId));
        TaskWorktree worktree = task.taskWorktree().orElseThrow();
        assertThat(task.repository()).isEqualTo(new RepositoryIdentity(fork.owner(), fork.repo()));
        assertThat(worktree.physicalRepository()).isEqualTo(task.repository());
        String branch = "cache-table-stats";
        git(worktree.canonicalWorktree(), "branch", "-m", branch);
        saveListed(upstream.fullName(), ImmutableList.of(fetchedPullRequest(upstream.fullName(), 41, branch)));
        saveListed(fork.fullName(), ImmutableList.of(fetchedPullRequest(fork.fullName(), 123, branch)));
        String path = "/agent/tasks/" + taskId + "/pull-requests";

        JsonNode cached = get(path + "?workspaceId=" + workspaceId).getBody();
        assertThat(cached).hasSize(1);
        assertThat(cached.get(0).get("repo").asText()).isEqualTo("owner/repository");
        assertThat(cached.get(0).get("number").asInt()).isEqualTo(41);
        useWorkspaceHosting("contributor");
        // The user's own fork branch: its pull request is theirs, which a renamed-branch match requires.
        discoverPullRequest(fork, fetchedPullRequest(upstream.fullName(), 42, branch, "contributor"));

        JsonNode refreshed = post(path + "/sync?workspaceId=" + workspaceId, ImmutableMap.of(), null).getBody();

        assertThat(refreshed).hasSize(2);
        assertThat(refreshed.get(0).get("repo").asText()).isEqualTo("owner/repository");
        assertThat(refreshed.get(0).get("number").asInt()).isEqualTo(42);
        verify(gitHub).fetchPullRequestIdentities("pat", upstream, fork, branch);
        verify(gitHub).fetchPullRequestIdentities("pat", upstream, fork, worktree.generatedBranch());
        verify(gitHub, never()).fetchPullRequestIdentities("pat", fork, fork, branch);

        // Focus reads the task's linked pull request, which follows the generated branch.
        saveListed(upstream.fullName(), ImmutableList.of(fetchedPullRequest(upstream.fullName(), 43, worktree.generatedBranch())));
        JsonNode linked = get("/agent/tasks/" + taskId + "?workspaceId=" + workspaceId).getBody().required("pullRequest");
        assertThat(linked.required("repo").asText()).isEqualTo(upstream.fullName());
        assertThat(linked.required("number").asInt()).isEqualTo(43);
    }

    private void discoverPullRequest(RepoRef source, FetchedPullRequest summary)
    {
        WorkspaceHostingRead route = workspaceHosting.captureRead(workspaceId);
        RepoRef target = workspaces.findById(workspaceId).orElseThrow().monitoredRepository();
        String head = "a".repeat(40);
        String base = "b".repeat(40);
        var identity = new PullRequestIdentity(PullRequestRef.of(target.owner(), target.repo(), summary.number()), summary.htmlUrl(),
                source, summary.headRef(), head, target, "main", base, PullRequestIdentity.State.OPEN, false, summary.author());
        when(gitHub.fetchPullRequestIdentities("pat", target, source, summary.headRef())).thenReturn(ImmutableList.of(identity));
        PrRawDetail detail = new PrRawDetail(summary.title(), summary.htmlUrl(), summary.state(), summary.author(), "", summary.createdAt(), summary.updatedAt(),
                null, "", ImmutableList.of(), ImmutableMap.of(), ImmutableList.of(), null, false, null, null, 0, 0, 0, 0, ImmutableList.of(),
                head, summary.headRef(), "main", base);
        var request = new HostingPullRequest(summary.number(), route.repository().id(), summary.number());
        // A real read stores the request under the workspace repository before returning it.
        when(workspaceHosting.readPullRequest(route, summary.number())).thenAnswer(invocation -> {
            saveListed(target.fullName(), ImmutableList.of(summary));
            return new HostingPullRequestSnapshot(request, route.session().accountId(), route.session().credentialScope(), summary, detail, Optional.empty(), Instant.now());
        });
    }

    private static FetchedPullRequest fetchedPullRequest(int number, String headRef)
    {
        return fetchedPullRequest(REPOSITORY, number, headRef);
    }

    private static FetchedPullRequest fetchedPullRequest(String repository, int number, String headRef)
    {
        return fetchedPullRequest(repository, number, headRef, "alice");
    }

    private static FetchedPullRequest fetchedPullRequest(String repository, int number, String headRef, String author)
    {
        return fetchedPullRequest(repository, number, headRef, author, Instant.parse("2026-09-01T00:00:00Z"));
    }

    private static FetchedPullRequest fetchedPullRequest(String repository, int number, String headRef, String author, Instant at)
    {
        return new FetchedPullRequest(
                (long) number,
                repository,
                number,
                "PR " + number,
                author,
                "https://github.com/" + repository + "/pull/" + number,
                at,
                at,
                PullRequest.Origin.AUTHORED,
                ImmutableList.of(),
                ImmutableMap.of(),
                false,
                "open",
                null,
                null,
                ImmutableList.of(),
                null,
                null,
                headRef,
                Optional.of("main"),
                Optional.of(3));
    }

    @Test
    void rejectsInvalidAndUnavailableTaskRequests()
            throws Exception
    {
        ResponseEntity<JsonNode> invalid = post("/agent/tasks", ImmutableMap.of("workspaceId", "", "laneId", "codex", "message", "Invalid"), null);
        assertThat(invalid.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

        ResponseEntity<JsonNode> unsupported = post("/agent/tasks", createTaskBody("missing-lane"), null);
        assertThat(unsupported.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);

        ResponseEntity<JsonNode> unknownModel = post("/agent/tasks", createTaskBody("codex", "unknown-model", "Unknown model"), null);
        assertThat(unknownModel.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(get("/agent/tasks?workspaceId=" + workspaceId).getBody()).isEmpty();
        assertThat(workspacePaths.worktrees(workspaceId)).doesNotExist();
    }

    @Test
    void rejectsTaskCreationWhenRepositorySynchronizationFails()
            throws Exception
    {
        when(provisioning.synchronizeCode(workspaceId)).thenReturn(new WorkspaceCodeSyncResult(false, ImmutableSet.of()));

        ResponseEntity<JsonNode> response = post("/agent/tasks", createTaskBody("codex"), null);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(response.getBody().required("message").asText()).contains("synchronization failed");
        assertThat(get("/agent/tasks?workspaceId=" + workspaceId).getBody()).isEmpty();
        assertThat(workspacePaths.worktrees(workspaceId)).doesNotExist();
        verify(provisioning).synchronizeCode(workspaceId);
    }

    @Test
    void rejectsUnsupportedTaskDefaultSelections()
            throws Exception
    {
        JsonNode created = post("/agent/tasks", createTaskBody("codex"), null).getBody();
        String taskId = created.required("id").asText();
        List<Map<String, Object>> unsupported = ImmutableList.of(
                ImmutableMap.of("model", "unknown-model", "effort", "high", "permissionPolicy", "AUTO"),
                ImmutableMap.of("model", "test-model", "effort", "low", "permissionPolicy", "AUTO"),
                ImmutableMap.of("model", "test-model", "effort", "high", "permissionPolicy", "AUTO", "serviceTier", "fast"),
                ImmutableMap.of("model", "test-model", "effort", "high", "permissionPolicy", "AUTO",
                        "developmentAutomation", ImmutableMap.of("level", "CI_FIX")));
        HttpHeaders updateHeaders = headers();
        updateHeaders.setContentType(MediaType.APPLICATION_JSON);
        for (Map<String, Object> defaults : unsupported) {
            ResponseEntity<JsonNode> refused = rest.exchange(
                    url("/agent/tasks/" + taskId + "/defaults?workspaceId=" + workspaceId),
                    HttpMethod.PUT,
                    new HttpEntity<>(objectMapper.writeValueAsString(ImmutableMap.of("expectedVersion", taskVersion(taskId), "defaults", defaults)), updateHeaders),
                    JsonNode.class);
            assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(get("/agent/tasks/" + taskId + "?workspaceId=" + workspaceId).getBody().required("defaults"))
                    .isEqualTo(created.required("defaults"));
        }
    }

    @Test
    void rejectsRendererSuppliedAttachmentPaths()
            throws Exception
    {
        ResponseEntity<JsonNode> createResponse = post("/agent/tasks", createTaskBody("codex"), null);
        String taskId = createResponse.getBody().required("id").asText();
        // The first turn's result and its delivery arrive after creation returns.
        awaitContinuationSettled(taskId);

        ResponseEntity<JsonNode> response = post(
                "/agent/tasks/" + taskId + "/turns",
                ImmutableMap.of(
                        "message", "inspect this image",
                        "expectedVersion", taskVersion(taskId),
                        "attachments", ImmutableList.of(ImmutableMap.of("name", "screen.png", "mediaType", "image/png", "path", "/tmp/screen.png"))),
                "attachment-request");

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void rejectsAStartWhenTaskDefaultsChangedAfterTheRendererObservedThem()
            throws Exception
    {
        String taskId = post("/agent/tasks", createTaskBody("codex"), null).getBody().required("id").asText();
        long observedVersion = taskVersion(taskId);
        updateDefaults(taskId, "text-only-model");

        ResponseEntity<JsonNode> stale = post("/agent/tasks/" + taskId + "/turns", ImmutableMap.of("message", "stale", "expectedVersion", observedVersion), "stale-defaults-start");

        assertThat(stale.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(get("/agent/tasks/" + taskId + "/events?after=0&limit=20").getBody())
                .filteredOn(event -> event.required("type").asText().equals("user_message"))
                .hasSize(1);
    }

    @Test
    void completesOnlyInteractiveTasksFromTheirWorkspace()
            throws Exception
    {
        JsonNode interactive = post("/agent/tasks", createTaskBody("codex"), null).getBody();
        String interactiveTaskId = interactive.required("id").asText();

        ResponseEntity<JsonNode> wrongWorkspace = post("/agent/tasks/" + interactiveTaskId + "/complete?workspaceId=another-workspace", ImmutableMap.of(), null);
        assertThat(wrongWorkspace.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(post("/agent/tasks/" + interactiveTaskId + "/cleanup?workspaceId=another-workspace", ImmutableMap.of(), null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(get("/agent/tasks/" + interactiveTaskId + "?workspaceId=" + workspaceId)
                .getBody().required("state").asText()).isEqualTo("OPEN");

        TaskId workflowTaskId = TaskId.random();
        var workflowTask = tasks.create(new CreateAgentTaskCommand(
                workflowTaskId,
                workspaceId,
                AgentLaneId.CODEX_CLI,
                RepositoryIdentity.valueOf(REPOSITORY),
                git(repository, "rev-parse", "--verify", "HEAD^{commit}"),
                TaskBranches.generate(workflowTaskId, "user", "Workflow-owned task"),
                "Workflow-owned task",
                AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO)));
        ResponseEntity<JsonNode> nonInteractive = post("/agent/tasks/" + workflowTaskId + "/complete?workspaceId=" + workspaceId, ImmutableMap.of(), null);
        assertThat(nonInteractive.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(post("/agent/tasks/" + workflowTaskId + "/cleanup?workspaceId=" + workspaceId, ImmutableMap.of(), null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(tasks.get(workflowTaskId).state().name()).isEqualTo("OPEN");
        assertThat(workflowTask.taskWorktree().orElseThrow().canonicalWorktree()).exists();
        assertThat(get("/agent/tasks/" + workflowTaskId + "?workspaceId=" + workspaceId).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(post("/agent/tasks/" + workflowTaskId + "/turns",
                ImmutableMap.of("message", "Change the assignment", "expectedVersion", workflowTask.version()), "workflow-input")
                .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

        driver.holdNextTurn();
        var workflowTurn = turns.start(new StartAgentTurnCommand(workflowTaskId, typed("Research"), ImmutableList.of(), "workflow-owned-turn"));
        try {
            assertThat(post("/agent/turns/" + workflowTurn.id() + "/steer", ImmutableMap.of("message", "Change the assignment"), "workflow-steer")
                    .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
        finally {
            driver.completeHeldTurn();
        }
    }

    @Test
    void archivesRestoresAndDeletesATaskWithItsBranch()
            throws Exception
    {
        JsonNode created = post("/agent/tasks", createTaskBody("codex"), null).getBody();
        String taskId = created.required("id").asText();
        assertThat(created.required("archivedAt").isNull()).isTrue();
        AgentTask task = tasks.get(TaskId.valueOf(taskId));
        String branch = task.taskWorktree().orElseThrow().generatedBranch();
        Path worktree = task.taskWorktree().orElseThrow().canonicalWorktree();
        String taskPath = "/agent/tasks/" + taskId + "?workspaceId=" + workspaceId;
        awaitCondition(() -> get(taskPath).getBody().path("mutationClaim").isNull());
        long version = get(taskPath).getBody().required("version").asLong();

        JsonNode archived = patch(taskPath, ImmutableMap.of("expectedVersion", version, "archived", true)).getBody();
        assertThat(archived.required("archivedAt").isTextual()).isTrue();
        assertThat(archived.required("state").asText()).isEqualTo("OPEN");
        assertThat(get("/agent/tasks?workspaceId=" + workspaceId).getBody()).hasSize(1);
        // The shelf is versioned like a rename: a stale observer cannot flip it.
        assertThat(patch(taskPath, ImmutableMap.of("expectedVersion", version, "archived", false)).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
        JsonNode restored = patch(taskPath, ImmutableMap.of("expectedVersion", archived.required("version").asLong(), "archived", false)).getBody();
        assertThat(restored.required("archivedAt").isNull()).isTrue();
        assertThat(patch("/agent/tasks/" + taskId + "?workspaceId=another-workspace", ImmutableMap.of("expectedVersion", 0, "archived", true)).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);

        // Deleting the task is deleting its work: uncommitted files do not stop it.
        Files.writeString(worktree.resolve("scratch.txt"), "half-finished\n");
        assertThat(delete(taskPath).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

        assertThat(get(taskPath).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(get("/agent/tasks?workspaceId=" + workspaceId).getBody()).isEmpty();
        assertThat(worktree).doesNotExist();
        assertThat(git(repository, "branch", "--list", branch)).isEmpty();
        assertThatThrownBy(() -> resources.require(TaskId.valueOf(taskId))).isInstanceOf(RuntimeException.class);
        assertThat(delete(taskPath).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }

    @Test
    void marksAnIdleTaskFailedAndRemovesOnlyACleanWorktree()
            throws Exception
    {
        JsonNode clean = post("/agent/tasks", createTaskBody("codex"), null).getBody();
        String cleanTaskId = clean.required("id").asText();
        Path cleanWorktree = tasks.get(TaskId.valueOf(cleanTaskId)).taskWorktree().orElseThrow().canonicalWorktree();
        assertThat(post(
                "/agent/tasks/" + cleanTaskId + "/mark-failed?workspaceId=another-workspace",
                ImmutableMap.of("reason", "wrong workspace"),
                null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        ResponseEntity<JsonNode> failed = post("/agent/tasks/" + cleanTaskId + "/mark-failed?workspaceId=" + workspaceId, ImmutableMap.of("reason", "giving up"), null);

        assertThat(failed.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(failed.getBody().get("state").asText()).isEqualTo("FAILED");
        assertThat(failed.getBody().get("terminalReason").asText()).isEqualTo("giving up");
        assertThat(failed.getBody().get("mutationClaim").isNull()).isTrue();
        // Nothing was written, so the checkout goes while its branch stays behind as the result.
        assertThat(failed.getBody().get("checkoutRemovedAt").isTextual()).isTrue();
        assertThat(cleanWorktree).doesNotExist();
        assertThat(git(repository, "branch", "--list", clean.required("generatedBranch").asText()))
                .contains(clean.required("generatedBranch").asText());

        JsonNode dirty = post("/agent/tasks", createTaskBody("codex"), null).getBody();
        String dirtyTaskId = dirty.required("id").asText();
        Path dirtyWorktree = tasks.get(TaskId.valueOf(dirtyTaskId)).taskWorktree().orElseThrow().canonicalWorktree();
        Files.writeString(dirtyWorktree.resolve("notes.txt"), "half-finished\n");

        JsonNode retained = post("/agent/tasks/" + dirtyTaskId + "/mark-failed?workspaceId=" + workspaceId, ImmutableMap.of("reason", "giving up"), null).getBody();

        // Dirty work is evidence, not garbage: the task fails but its checkout stays for inspection.
        assertThat(retained.get("state").asText()).isEqualTo("FAILED");
        assertThat(retained.get("checkoutRemovedAt").isNull()).isTrue();
        assertThat(dirtyWorktree.resolve("notes.txt")).exists();
    }

    @Test
    void completesATaskWhoseAgentLeftIgnoredBuildOutput()
            throws Exception
    {
        JsonNode created = post("/agent/tasks", createTaskBody("codex"), null).getBody();
        String taskId = created.required("id").asText();
        Path worktree = tasks.get(TaskId.valueOf(taskId)).taskWorktree().orElseThrow().canonicalWorktree();
        Path exclude = repository.resolve(".git/info/exclude");
        Files.writeString(exclude, Files.readString(exclude) + "target/\n");
        Path buildOutput = worktree.resolve("target/classes/Main.class");
        Files.createDirectories(buildOutput.getParent());
        Files.writeString(buildOutput, "compiled\n");
        assertThat(git(worktree, "status", "--porcelain=v1", "--untracked-files=all")).isEmpty();

        ResponseEntity<JsonNode> completion = post("/agent/tasks/" + taskId + "/complete?workspaceId=" + workspaceId, ImmutableMap.of(), null);

        assertThat(completion.getStatusCode()).as("completion: %s", completion.getBody()).isEqualTo(HttpStatus.OK);
        JsonNode completed = get("/agent/tasks/" + taskId + "?workspaceId=" + workspaceId).getBody();
        assertThat(completed.get("state").asText()).isEqualTo("COMPLETED");
        // Build output is no work of anyone's, so it goes with the checkout.
        assertThat(completed.get("checkoutRemovedAt").isNull()).isFalse();
        assertThat(worktree).doesNotExist();
    }

    @Test
    void stopsATasksRuntimeOnlyWithTheConfirmedGeneration()
            throws Exception
    {
        driver.reportNextTurn(new DevelopmentResultReport(true, Optional.empty()));
        JsonNode created = post("/agent/tasks", createTaskBody("codex"), null).getBody();
        String taskId = created.required("id").asText();
        // The first turn's result and its delivery arrive after creation returns.
        awaitContinuationSettled(taskId);
        String impactPath = "/agent/tasks/" + taskId + "/runtime/stop-impact?workspaceId=" + workspaceId;
        String stopPath = "/agent/tasks/" + taskId + "/runtime/stop?workspaceId=" + workspaceId;

        JsonNode idle = get(impactPath).getBody();
        assertThat(idle.get("activeTurnId").isNull()).isTrue();
        assertThat(idle.get("liveProcess").asBoolean()).isTrue();
        assertThat(post(stopPath, ImmutableMap.of("generation", "task:999"), null).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);

        driver.reportNextTurn(new DevelopmentResultReport(true, Optional.empty()));
        startTurn(taskId, "first", "request-1");
        JsonNode afterTurn = get(impactPath).getBody();
        // The deterministic turn completes at once, but its session, and so its process, stays open.
        assertThat(afterTurn.get("activeTurnId").isNull()).isTrue();
        assertThat(afterTurn.get("liveProcess").asBoolean()).isTrue();
        // A confirmation from before the turn is stale: the turn moved the task on.
        assertThat(post(stopPath, ImmutableMap.of("generation", idle.get("generation").asText()), null).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);

        ResponseEntity<JsonNode> stopped = post(stopPath, ImmutableMap.of("generation", afterTurn.get("generation").asText()), null);

        assertThat(stopped.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(stopped.getBody().get("state").asText()).isEqualTo("OPEN");
        assertThat(stopped.getBody().get("mutationClaim").isNull()).isTrue();
        assertThat(get(impactPath).getBody().get("liveProcess").asBoolean()).isFalse();
    }

    @Test
    void privateCommentsStayOnTheirPullRequestWhenItsRepositoryIsRenamed()
            throws Exception
    {
        String taskId = taskWithPullRequest(495);
        String comments = "/agent/tasks/" + taskId + "/local-review-comments";
        JsonNode comment = post(comments + "?workspaceId=" + workspaceId, ImmutableMap.<String, Object>builder().put("id", "comment-" + taskId).put("messageId", "question")
                .put("repo", REPOSITORY).put("number", 495).put("path", "README.md").put("side", "RIGHT").put("startLine", 1).put("line", 1).put("code", "agent e2e")
                .put("body", "Why this line?").put("expectedTaskVersion", taskVersion(taskId)).buildOrThrow(), "comment").getBody();
        assertThat(commentsOn(REPOSITORY, 495)).extracting(row -> row.required("id")).containsExactly(comment.required("id"));

        String renamed = renameRepository();

        // The sync has not read this pull request again. Its page asks for the comments by the name that is stored with it.
        assertThat(get("/prs/stored?repo=" + renamed + "&number=495&workspaceId=" + workspaceId).getBody().path("repo").asText()).isEqualTo(renamed);
        JsonNode kept = commentsOn(renamed, 495);
        assertThat(kept).extracting(row -> row.required("id")).containsExactly(comment.required("id"));
        assertThat(kept.get(0).required("repo").asText()).isEqualTo(renamed);
        awaitContinuationSettled(taskId);
        ResponseEntity<JsonNode> replied = post(comments + "/" + comment.required("id").asText() + "/messages?workspaceId=" + workspaceId,
                ImmutableMap.of("messageId", "reply", "body", "And the next one?", "expectedTaskVersion", taskVersion(taskId)), "reply");
        assertThat(replied.getStatusCode()).as("reply: %s", replied.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(replied.getBody().required("messages")).hasSize(2);

        // The upstream can have another pull request with the same number.
        assertThat(commentsOn(watchUpstream(), 495)).isEmpty();
    }

    private JsonNode commentsOn(String repo, int number)
    {
        return get("/agent/local-review-comments?repo=" + repo + "&number=" + number + "&workspaceId=" + workspaceId).getBody();
    }

    @Test
    void aTalkAboutAReviewersCommentGoesOnWhenTheRepositoryIsRenamed()
            throws Exception
    {
        String taskId = taskWithPullRequest(496);
        String key = "issue_comment:71";
        Instant at = Instant.parse("2026-09-01T00:00:00Z");
        long prId = pullRequests.findIdByRepoAndNumber(REPOSITORY, 496).orElseThrow();
        StoredPrDetail detail = new StoredPrDetail(new PrRawDetail("PR 496", "", "open", "alice", "", at, at, null, "", ImmutableList.of(), ImmutableMap.of(), ImmutableList.of(),
                null, false, null, null, 0, 0, 0, 0, ImmutableList.of(), "a".repeat(40), "feature", "main", "b".repeat(40)), ImmutableList.of(),
                ImmutableList.of(new PrTimelineEvent(71L, "commented", "bob", at, "Raise the limit?", Optional.empty())), ImmutableList.of(), ImmutableList.of(), false);
        details.saveMetadata(prId, detail);
        details.saveDiscussion(prId, detail, at);
        // The user talked it over with the reviewer first, and shares that with the task's own agent.
        TaskId reviewer = TaskId.random();
        tasks.create(new CreateAgentTaskCommand(reviewer, workspaceId, AgentLaneId.CODEX_CLI, RepositoryIdentity.valueOf(REPOSITORY),
                head(repository), TaskBranches.generate(reviewer, "user", "Review"), "Review",
                AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO)));
        ReviewCommentAnchor comment = new ReviewCommentAnchor(REPOSITORY, 496, key, "{\"body\":\"Raise the limit?\"}");
        discussions.insertOrGet(new TaskDiscussion("reviewed-" + reviewer, reviewer.toString(), comment.anchor(), Optional.of(comment), Optional.empty(), "codex", Optional.empty(),
                Optional.empty(), ImmutableList.of(new DiscussionMessage("asked", DiscussionMessage.Author.USER, "Is it safe?", at, Optional.empty()),
                        new DiscussionMessage("answered", DiscussionMessage.Author.AGENT, "Yes.", at, Optional.empty())), false, at, at, 0, Optional.empty(), Optional.empty()));
        ResponseEntity<JsonNode> talk = askAbout(taskId, REPOSITORY, 496, key, "What does this ask for?", ImmutableList.of("asked", "answered"));
        assertThat(talk.getStatusCode()).as("talk: %s", talk.getBody()).isEqualTo(HttpStatus.OK);
        await().untilAsserted(() -> assertThat(get("/agent/tasks/" + taskId + "/discussions?workspaceId=" + workspaceId).getBody().get(0).required("messages")).hasSize(2));

        String renamed = renameRepository();

        // An empty question opens the talk as it is.
        ResponseEntity<JsonNode> again = askAbout(taskId, renamed, 496, key, "", ImmutableList.of());
        assertThat(again.getStatusCode()).as("talk: %s", again.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(again.getBody().required("id")).isEqualTo(talk.getBody().required("id"));
        assertThat(offeredTalk(renamed, 496, key, "REVIEWER")).extracting(message -> message.required("body").asText()).contains("What does this ask for?");
        assertThat(offeredTalk(renamed, 496, key, "DEVELOPER&taskId=" + taskId)).as("the task's agent was given the reviewer's talk already").isEmpty();

        // The upstream's pull request with this number has other comments.
        String upstream = watchUpstream();
        saveListed(upstream, ImmutableList.of(fetchedPullRequest(upstream, 496, tasks.get(TaskId.valueOf(taskId)).taskWorktree().orElseThrow().generatedBranch())));
        ResponseEntity<JsonNode> refused = askAbout(taskId, upstream, 496, key, "", ImmutableList.of());
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(refused.getBody().path("message").asText()).isEqualTo("That comment is not in this pull request");
        assertThat(offeredTalk(upstream, 496, key, "REVIEWER")).isEmpty();
    }

    private ResponseEntity<JsonNode> askAbout(String taskId, String repo, int number, String key, String question, List<String> shared)
            throws Exception
    {
        return post("/agent/tasks/" + taskId + "/discussions/comments?workspaceId=" + workspaceId,
                ImmutableMap.of("repo", repo, "number", number, "key", key, "question", question, "shared", shared), null);
    }

    private JsonNode offeredTalk(String repo, int number, String key, String to)
    {
        return get("/agent/comment-talk?workspaceId=" + workspaceId + "&repo=" + repo + "&number=" + number + "&key=" + key + "&to=" + to).getBody().required("messages");
    }

    @Test
    void anIssueStartsAgainWhenItsRepositoryIsRenamed()
            throws Exception
    {
        when(credentials.resolveGitHubToken()).thenReturn("pat");
        String first = post("/agent/tasks", issueLaunch(cachedIssue(workspaces.findById(workspaceId).orElseThrow(), 12)), null).getBody().required("id").asText();
        awaitContinuationSettled(first);
        assertThat(post("/agent/tasks/" + first + "/complete?workspaceId=" + workspaceId, ImmutableMap.of(), null).getStatusCode()).isEqualTo(HttpStatus.OK);

        renameRepository();

        // The sync has not read the issue again either, only the start does.
        HostedIssueSource source = freshIssue(workspaces.findById(workspaceId).orElseThrow(), 12);
        Map<String, Object> again = new HashMap<>(issueLaunch(source));
        again.put("issueSource", ImmutableMap.of("issueId", source.issueId(), "number", source.number(), "updatedAt", source.updatedAt().toString(), "replaces", first));
        ResponseEntity<JsonNode> next = post("/agent/tasks", again, null);
        assertThat(next.getStatusCode()).as("create response: %s", next.getBody()).isEqualTo(HttpStatus.CREATED);
        assertThat(next.getBody().required("id").asText()).isNotEqualTo(first);
        assertThat(get("/agent/tasks/" + first + "?workspaceId=" + workspaceId).getBody().at("/issueSource/url").asText()).isEqualTo(source.url());
        ResponseEntity<JsonNode> work = get("/api/workspaces/" + workspaceId + "/work-items/catalog");
        assertThat(work.getStatusCode()).as("the list of work: %s", work.getBody()).isEqualTo(HttpStatus.OK);

        watchUpstream();
        ResponseEntity<JsonNode> refused = post("/agent/tasks", issueLaunch(source), null);
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(refused.getBody().path("message").asText()).isEqualTo("Issue does not belong to this workspace");
    }

    @Test
    void workInARelatedRepositoryIsReadWhenThatOneIsRenamed()
            throws Exception
    {
        String asked = workspaceId;
        // Another workspace, whose task asks this one.
        setUp();
        String asking = workspaceId;
        when(provisioning.synchronizeCode(asked)).thenReturn(new WorkspaceCodeSyncResult(true, ImmutableSet.of()));
        relationships.save(asking, new WorkspaceRelationships.Relationship(asked, WorkspaceRelationships.Kind.DEPENDENCY, "", false));
        String taskId = post("/agent/tasks", createTaskBody("codex"), null).getBody().required("id").asText();
        driver.holdNextTurn();
        TurnId turnId = TurnId.valueOf(startTurn(taskId, "Ask the other repository", "asks").required("id").asText());
        try {
            RelatedWorkspaceWork.Request request = new RelatedWorkspaceWork.Request("limit", asked, RelatedWorkspaceWork.Purpose.INVESTIGATE, "Which limit applies?",
                    Optional.of(head(repository)), Optional.empty(), Optional.empty());
            RelatedWorkspaceWork.View started = relatedWork.start(taskId, turnId, request);
            assertThat(started.limitation()).as("started: %s", started).isEmpty();
            assertThat(started.repository()).isEqualTo(REPOSITORY);

            use(asked);
            String renamed = renameRepository();

            RelatedWorkspaceWork.View read = relatedWork.read(taskId, turnId, "limit");
            assertThat(read.targetTaskId()).isEqualTo(started.targetTaskId());
            assertThat(read.repository()).isEqualTo(renamed);
            assertThat(relatedWork.start(taskId, turnId, request).targetTaskId()).isEqualTo(started.targetTaskId());

            watchUpstream();
            assertThatThrownBy(() -> relatedWork.read(taskId, turnId, "limit")).hasMessage("Related repository routing changed");
        }
        finally {
            driver.completeHeldTurn();
        }
    }

    private void use(String id)
    {
        workspaceId = id;
        repository = workspacePaths.repository(id);
    }

    private String taskWithPullRequest(int number)
            throws Exception
    {
        String taskId = post("/agent/tasks", createTaskBody("codex"), null).getBody().required("id").asText();
        saveListed(REPOSITORY, ImmutableList.of(fetchedPullRequest(number, tasks.get(TaskId.valueOf(taskId)).taskWorktree().orElseThrow().generatedBranch())));
        return taskId;
    }

    /** A sync finds that the host calls the workspace's repository by another name now. Then its checkout and the workspace take that, too. */
    private String renameRepository()
            throws Exception
    {
        Workspace workspace = workspaces.findById(workspaceId).orElseThrow();
        RepoRef name = RepoRef.of("new-owner", "agent-e2e");
        String origin = "https://github.com/" + name.fullName() + ".git";
        Workspace renamed = workspace.withRepositoryRouting(name, Optional.empty(), Optional.empty(), workspace.monitoredRepositoryId(), name, workspace.defaultBranch(), origin,
                Optional.empty(), Optional.empty(), Instant.now());
        useWorkspaceHosting(renamed, "contributor");
        git(repository, "remote", "set-url", "origin", origin);
        workspaces.save(renamed);
        return name.fullName();
    }

    /** The workspace goes on from its own repository's pull requests and issues to those of an upstream, as when the user picks the fork workflow for it. */
    private String watchUpstream()
    {
        Workspace workspace = workspaces.findById(workspaceId).orElseThrow();
        long upstreamId = NEXT_REPOSITORY_ID.incrementAndGet();
        RepoRef upstream = RepoRef.of("upstream", "agent-e2e");
        workspaces.save(workspace.withRepositoryRouting(workspace.selectedRepository(), Optional.of(upstreamId), Optional.of(upstream), upstreamId, upstream,
                workspace.defaultBranch(), workspace.originCloneUrl(), Optional.of("main"), Optional.of("https://github.com/" + upstream.fullName() + ".git"), Instant.now()));
        useWorkspaceHosting("contributor");
        return upstream.fullName();
    }

    /** Caches open issue {@code number} in the workspace and serves it as the fresh GitHub read. */
    private HostedIssueSource cachedIssue(Workspace workspace, int number)
    {
        HostedIssueSource source = freshIssue(workspace, number);
        issueRows.saveSyncPage(workspaces.findHostingRepositoryId(workspace.id()).orElseThrow(),
                ImmutableList.of(new RepositoryIssue(source.issueId(), number, source.title(), source.body(),
                        "alice", "", source.url(), ImmutableList.of(), ImmutableList.of(), 0, source.updatedAt(), source.updatedAt(), Optional.empty())));
        return source;
    }

    /** What GitHub answers for open issue {@code number}. */
    private HostedIssueSource freshIssue(Workspace workspace, int number)
    {
        Instant updated = Instant.parse("2026-09-16T00:00:00Z");
        long issueId = workspace.monitoredRepositoryId() * 1000 + number;
        String repo = workspace.monitoredRepository().fullName();
        HostedIssueSource source = new HostedIssueSource("github.com", issueId, repo, number, "https://github.com/" + repo + "/issues/" + number,
                "Fix issue " + number, "Issue body", updated);
        when(issueClient.fetchOpenIssueSource("pat", workspace.monitoredRepository(), number)).thenReturn(source);
        return source;
    }

    private Map<String, Object> issueLaunch(HostedIssueSource source)
    {
        return ImmutableMap.<String, Object>builder().putAll(createTaskBody("codex", "test-model", "Implement " + source.title()))
                .put("issueSource", ImmutableMap.of("issueId", source.issueId(), "number", source.number(), "updatedAt", source.updatedAt().toString())).buildOrThrow();
    }

    private Map<String, Object> workLaunch(String workItemId)
    {
        return ImmutableMap.<String, Object>builder().putAll(createTaskBody("codex", "test-model", "Profile the reader")).put("workItemId", workItemId).buildOrThrow();
    }

    private String workWithoutSource(WorkItem.State state)
    {
        Instant now = Instant.now();
        String id = UUID.randomUUID().toString();
        workItems.insert(new WorkItem(id, workspaceId, "Profile the reader", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY, state, 0,
                ImmutableList.of(), ImmutableList.of(new WorkItemEvent("planned", "", "CREATED", "Planned", now)), now, now, WorkItem.Priority.NORMAL, ImmutableList.of(),
                Optional.empty(), 0, ImmutableList.of(), Optional.empty()));
        return id;
    }

    private void saveWorkItem(String ownerWorkspaceId, WorkItemLink source, WorkItem.State state)
    {
        Instant now = Instant.now();
        WorkItemEvent planned = new WorkItemEvent("planned", "", "CREATED", "Planned", now);
        workItems.insert(new WorkItem(UUID.randomUUID().toString(), ownerWorkspaceId, source.reference().title(), WorkItem.Kind.DEVELOP, "",
                WorkItem.CompletionRule.MERGED_DELIVERY, state, 0, ImmutableList.of(source), ImmutableList.of(planned), now, now, WorkItem.Priority.NORMAL,
                ImmutableList.of(), Optional.empty(), 0, ImmutableList.of(), Optional.empty()));
    }

    private ResponseEntity<JsonNode> patch(String path, Object body)
            throws Exception
    {
        HttpHeaders requestHeaders = headers();
        requestHeaders.setContentType(MediaType.APPLICATION_JSON);
        return rest.exchange(url(path), HttpMethod.PATCH, new HttpEntity<>(objectMapper.writeValueAsString(body), requestHeaders), JsonNode.class);
    }
}
