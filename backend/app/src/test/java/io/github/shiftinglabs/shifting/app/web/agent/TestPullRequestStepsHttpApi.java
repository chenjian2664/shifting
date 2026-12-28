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
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.Streams;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestDetailRefreshed;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.FetchedPullRequest;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.Mockito.doThrow;

class TestPullRequestStepsHttpApi
        extends AbstractTestAgentHttpApi
{
    private static final Map<String, Object> TASK = task("Let each plan have its own limit.");
    private static final String WAITING = "/api/pull-request-steps/waiting";

    @Autowired
    private WorkLinkStore links;

    @Autowired
    private PullRequestStepStore stepRows;

    @Autowired
    private AgentTaskStore taskRows;

    @Autowired
    private AgentTurnStore turnRows;

    @Autowired
    private ApplicationEventPublisher events;

    @Test
    void aPlannedTaskStartsOnceWhenItsPullRequestMergesAndGoesOnFromIt()
            throws Exception
    {
        saveListed(REPOSITORY, ImmutableList.of(pull("open", null)));
        JsonNode planned = step(send(HttpMethod.POST, "/pull-requests/40/steps", ImmutableMap.of("moment", "MERGED", "action", TASK)));
        assertThat(planned.at("/step/state").asText()).isEqualTo("PLANNED");
        assertThat(planned.at("/step/action/kind").asText()).isEqualTo("TASK");
        JsonNode changed = step(send(HttpMethod.PUT, "/steps/" + id(planned),
                ImmutableMap.of("revision", revision(planned), "moment", "MERGED", "action", task("Let each plan have its own limit, and say it in the docs."))));
        assertThat(send(HttpMethod.DELETE, "/steps/" + id(planned) + "?revision=" + revision(planned), ImmutableMap.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(changed.at("/step/action/text").asText()).endsWith("say it in the docs.");
        assertThat(tasksOfWorkspace()).isEmpty();

        saveListed(REPOSITORY, ImmutableList.of(pull("merged", Instant.now())));
        look();
        await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> assertThat(only(read()).at("/step/state").asText()).as("%s", read().getBody()).isEqualTo("DONE"));
        look();

        AgentTask next = tasksOfWorkspace().getFirst();
        assertThat(only(read()).at("/step/result").asText()).isEqualTo("task:" + next.id());
        long repositoryId = workspaces.findHostingRepositoryId(workspaceId).orElseThrow();
        assertThat(links.from(WorkLink.task(next.id().toString()))).filteredOn(link -> link.kind() == WorkLink.Kind.CAME_FROM).extracting(WorkLink::to)
                .containsExactly(WorkLink.pullRequest(repositoryId, 40));
        assertThat(turnRows.list(next.id())).extracting(AgentTurn::idempotencyKey).contains("step:" + id(planned));
        assertThat(tasksOfWorkspace()).hasSize(1);

        URI history = URI.create(url("/api/home/timeline?story=true&work=pr:" + workspaceId + ":" + REPOSITORY + "%2340"));
        JsonNode rows = rest.exchange(history, HttpMethod.GET, new HttpEntity<>(headers()), JsonNode.class).getBody();
        assertThat(rows).filteredOn(row -> row.path("label").asText().equals("Started")).singleElement().satisfies(row -> {
            assertThat(row.path("id").asText()).isEqualTo("went:TASK:" + next.id());
            assertThat(row.at("/links/0/name").asText()).isEqualTo("task:" + next.id());
        });
    }

    @Test
    void aTaskThatWasWrittenDownInATalkBecomesTheWorkOnWhatItDelivers()
            throws Exception
    {
        String item = UUID.randomUUID().toString();
        Instant now = Instant.now();
        workItems.insert(new WorkItem(item, workspaceId, "Limit by plan", WorkItem.Kind.DEVELOP, "Free 10 MB, Team 100 MB.", WorkItem.CompletionRule.MERGED_DELIVERY,
                WorkItem.State.WORKING, 0, ImmutableList.of(), ImmutableList.of(), now, now, WorkItem.Priority.NORMAL, ImmutableList.of(), Optional.empty(), 0, ImmutableList.of(),
                Optional.empty()));
        saveListed(REPOSITORY, ImmutableList.of(pull("merged", now)));
        String pick = "[Limit by plan](work:" + item + ")";
        Map<String, Object> action = new HashMap<>(TASK);
        action.put("draft", ImmutableMap.of("works", pick, "added", ImmutableList.of(pick)));
        JsonNode planned = step(send(HttpMethod.POST, "/pull-requests/40/steps", ImmutableMap.of("moment", "NOW", "action", action)));
        assertThat(planned.at("/step/action/draft/works").asText()).isEqualTo(pick);

        await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> assertThat(only(read()).at("/step/state").asText()).as("%s", read().getBody()).isEqualTo("DONE"));

        AgentTask next = tasksOfWorkspace().getFirst();
        assertThat(workItems.find(item).orElseThrow().links()).extracting(WorkItemLink::identity).containsExactly(WorkItemLink.taskIdentity(next.id().toString()));

        Map<String, Object> wrong = new HashMap<>(TASK);
        wrong.put("draft", ImmutableMap.of("works", "merge it", "added", ImmutableList.of()));
        refused(wrong, "Only picked things belong to a draft");
    }

    @Test
    void aStepThroughAnAccountThatIsNotSignedInIsRefusedWithWhatHelps()
            throws Exception
    {
        saveListed(REPOSITORY, ImmutableList.of(pull("open", null)));
        doThrow(new IllegalArgumentException("The sign-in to this Jira site ended.")).when(jira).requireSignedIn("c", "demo");
        refused(ImmutableMap.of("kind", "TICKET_COMMENT", "connectionId", "c", "cloudId", "demo", "issueId", "7", "key", "DEMO-7", "text", "Merged."),
                "The sign-in to this Jira site ended.");
        refused(ImmutableMap.of("kind", "NEW_TICKET", "connectionId", "c", "cloudId", "demo", "project", "DEMO", "type", "Task", "title", "Name the limit", "body", ""),
                "The sign-in to this Jira site ended.");
        refused(ImmutableMap.of("kind", "EMAIL", "from", "ana@demo.example", "to", ImmutableList.of("cleo@demo.example"), "cc", ImmutableList.of(), "subject", "Upload limits",
                "body", "20 MB works now."), "ana@demo.example is not connected. Add it in Settings → Integrations → Google Workspace.");
        assertThat(read().getBody().path("steps")).isEmpty();
    }

    private void refused(Map<String, Object> action, String reason)
            throws Exception
    {
        ResponseEntity<JsonNode> answer = send(HttpMethod.POST, "/pull-requests/40/steps", ImmutableMap.of("moment", "MERGED", "action", action));
        assertThat(answer.getStatusCode()).as("%s", answer.getBody()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(answer.getBody().toString()).contains(reason);
    }

    @Test
    void aStepThatFailedAsksOnHomeAndOneClickDoesIt()
            throws Exception
    {
        saveListed(REPOSITORY, ImmutableList.of(pull("merged", Instant.now().minus(Duration.ofDays(3)))));
        String failed = waits(PullRequestStep.State.FAILED);
        String unwanted = waits(PullRequestStep.State.FAILED);
        JsonNode asks = waiting(get(WAITING)).orElseThrow();
        assertThat(asks.path("repository").asText()).isEqualTo(REPOSITORY);
        assertThat(asks.path("number").asInt()).isEqualTo(40);
        assertThat(asks.path("taskId").isNull()).isTrue();
        assertThat(asks.path("title").asText()).isEqualTo("Read the limit from the settings");
        assertThat(asks.path("steps")).hasSize(2);
        JsonNode first = asks.at("/steps/0");
        assertThat(first.path("question").asText()).isEqualTo("Start “Limit by plan”?");
        assertThat(first.path("words").asText()).isEqualTo("Let each plan have its own limit.");
        assertThat(first.path("button").asText()).isEqualTo("Try again");
        assertThat(first.at("/step/action/kind").asText()).isEqualTo("TASK");
        assertThat(first.at("/step/detail").asText()).isEqualTo("No model is ready");
        assertThat(Instant.parse(first.path("since").asText())).isBefore(Instant.now().minus(Duration.ofDays(2)));

        assertThat(answer(HttpMethod.POST, failed + "/send?revision=7").getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(waiting(answer(HttpMethod.DELETE, unwanted + "?revision=0")).orElseThrow().path("steps")).hasSize(1);
        // The answer comes once the step has ended.
        assertThat(waiting(answer(HttpMethod.POST, failed + "/send?revision=0"))).isEmpty();
        assertThat(stepRows.find(failed)).map(PullRequestStep::state).contains(PullRequestStep.State.DONE);
        assertThat(tasksOfWorkspace()).hasSize(1);
        assertThat(waiting(get(WAITING))).isEmpty();
    }

    @Test
    void aStepThatTheUserFoundIsDoneWithoutASecondOne()
    {
        saveListed(REPOSITORY, ImmutableList.of(pull("merged", Instant.now().minus(Duration.ofDays(3)))));
        String unsure = waits(PullRequestStep.State.UNSURE);
        assertThat(waiting(get(WAITING)).orElseThrow().at("/steps/0/button").asText()).isEqualTo("Start again");
        assertThat(waiting(answer(HttpMethod.POST, unsure + "/found?revision=0"))).isEmpty();
        assertThat(stepRows.find(unsure)).map(PullRequestStep::state).contains(PullRequestStep.State.DONE);
        assertThat(tasksOfWorkspace()).isEmpty();
    }

    @Test
    void whatTheUserLeavesOutStartsNothing()
            throws Exception
    {
        saveListed(REPOSITORY, ImmutableList.of(pull("open", null)));
        JsonNode planned = step(send(HttpMethod.POST, "/pull-requests/40/steps", ImmutableMap.of("moment", "MERGED", "action", TASK)));
        assertThat(send(HttpMethod.DELETE, "/steps/" + id(planned) + "?revision=" + revision(planned), ImmutableMap.of()).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(read().getBody().path("steps")).isEmpty();
        assertThat(read().getBody().path("tickets")).isEmpty();
        assertThat(read().getBody().path("waiting")).isEmpty();
    }

    @Test
    void aStepThatNobodyCanDoIsRefusedWithAReason()
            throws Exception
    {
        saveListed(REPOSITORY, ImmutableList.of(pull("open", null)));
        ResponseEntity<JsonNode> refused = send(HttpMethod.POST, "/pull-requests/40/steps",
                ImmutableMap.of("moment", "MERGED", "action", ImmutableMap.of("kind", "TASK", "title", " ", "text", "x")));
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void aTicketsRuleGoesWithTheCommentOfItsStartAndNeverOverANewerOne()
            throws Exception
    {
        saveListed(REPOSITORY, ImmutableList.of(pull("open", null)));
        String task = UUID.randomUUID().toString();
        String work = work(task);
        JsonNode shown = ticket();
        assertThat(shown.at("/closing/detail").asText()).isEqualTo("Waiting on " + REPOSITORY + "#40.");
        assertThat(shown.at("/comment/state").asText()).isEqualTo("PLANNED");
        assertThat(shown.path("says").asText()).isEqualTo("Pull request merged: https://github.com/" + REPOSITORY + "/pull/40");

        long revision = shown.path("revision").asLong();
        Map<String, Object> asking = ImmutableMap.of("mode", "ASK", "comment", true, "includeUnmerged", false);
        assertThat(rule(revision, asking).getStatusCode()).isEqualTo(HttpStatus.OK);
        ResponseEntity<JsonNode> stale = rule(revision, ImmutableMap.of("mode", "AUTO", "comment", false, "includeUnmerged", false));
        assertThat(stale.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(stale.getBody().toString()).contains("#31 changed meanwhile. Look at it again.");
        assertThat(ticket().at("/closing/rule/mode").asText()).isEqualTo("ASK");

        assertThat(rule(ticket().path("revision").asLong(), null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(ticket().path("closing").isNull()).isTrue();
        assertThat(ticket().path("comment").isNull()).isTrue();
        assertThat(ticket().path("workItemId").asText()).isEqualTo(work);
        assertThat(ticket().path("says").asText()).as("the form still offers one").startsWith("The work is done:\n- " + REPOSITORY + "#40 merged: ");
    }

    @Test
    void theUserSaysThatACommentNobodyConfirmedIsThere()
            throws Exception
    {
        saveListed(REPOSITORY, ImmutableList.of(pull("merged", Instant.now())));
        String task = UUID.randomUUID().toString();
        String operation = WorkItemService.update(task, "merged", "https://github.com/" + REPOSITORY + "/pull/40");
        String work = work(task, operation, operation + WorkItemService.UNCONFIRMED);
        assertThat(ticket().at("/comment/state").asText()).isEqualTo("UNSURE");
        String found = "/pull-requests/40/ticket-comment/found?workItemId=" + work + "&taskId=" + task;
        assertThat(send(HttpMethod.POST, found, ImmutableMap.of()).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(ticket().at("/comment/state").asText()).isEqualTo("DONE");
        assertThat(send(HttpMethod.POST, found, ImmutableMap.of()).getStatusCode()).as("nobody has to look any more").isEqualTo(HttpStatus.BAD_REQUEST);
    }

    /** Work on issue #31 whose task published #40 and chose a comment for its end, with what became of that. */
    private String work(String task, String... since)
    {
        String id = UUID.randomUUID().toString();
        Instant now = Instant.now();
        long number = NEXT_REPOSITORY_ID.incrementAndGet();
        WorkItemLink issue = GoalReferenceReader.issueLink(new HostedIssueSource("github.com", number, REPOSITORY, 31, "https://github.com/" + REPOSITORY + "/issues/31",
                "Uploads fail over 10 MB", "", now), now);
        WorkItemLink attempt = new WorkItemLink(WorkItemLink.taskIdentity(task), new GoalItem(GoalItemKind.TASK, task, "Task", "Read the limit", now), issue.issueSource(),
                Optional.empty(), Optional.of(new WorkItemLink.PullRequestUpdates(false, true)));
        String key = REPOSITORY + "#40";
        WorkItemLink pull = new WorkItemLink("PULL_REQUEST:github.com:" + key, new GoalItem(GoalItemKind.PULL_REQUEST, key, "#40", "Read the limit", now));
        List<WorkItemEvent> history = Streams.concat(Stream.of(WorkItemService.publication(task, key)), Stream.of(since))
                .map(operation -> new WorkItemEvent(operation, "", "RECEIPT", "Said", now)).collect(toImmutableList());
        workItems.insert(new WorkItem(id, workspaceId, "Uploads fail over 10 MB", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY, WorkItem.State.WORKING, 0,
                ImmutableList.of(issue, attempt, pull), history, now, now, WorkItem.Priority.NORMAL, ImmutableList.of(), Optional.empty(), 0, ImmutableList.of(),
                Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), false))));
        return id;
    }

    private JsonNode ticket()
    {
        JsonNode tickets = read().getBody().path("tickets");
        assertThat(tickets).hasSize(1);
        return tickets.get(0);
    }

    private ResponseEntity<JsonNode> rule(long revision, Map<String, Object> rule)
            throws Exception
    {
        Map<String, Object> request = new HashMap<>(ImmutableMap.of("kind", "ISSUE", "key", REPOSITORY + "#31", "revision", revision));
        request.put("rule", rule);
        return send(HttpMethod.PUT, "/pull-requests/40/ticket-rule", request);
    }

    private String waits(PullRequestStep.State state)
    {
        String id = UUID.randomUUID().toString();
        Instant now = Instant.now();
        StepAction next = new StepAction.NextTask("Limit by plan", "Let each plan have its own limit.", Optional.of("codex"), Optional.of("test-model"), Optional.of("high"),
                Optional.empty());
        stepRows.insertIfAbsent(new PullRequestStep(id, workspaceId, Optional.of(pullKey()), Optional.empty(), Optional.empty(), PullRequestStep.Moment.MERGED, next,
                PullRequestStep.Author.USER, Optional.empty(), state, Optional.empty(), 1, Optional.of("No model is ready"), Optional.empty(), 0, now, now));
        return id;
    }

    private String pullKey()
    {
        return WorkLink.pullRequest(workspaces.findHostingRepositoryId(workspaceId).orElseThrow(), 40);
    }

    /** What waits for this test's pull request. The others of this class share the database. */
    private Optional<JsonNode> waiting(ResponseEntity<JsonNode> response)
    {
        assertThat(response.getStatusCode()).as("%s", response.getBody()).isEqualTo(HttpStatus.OK);
        return Streams.stream(response.getBody()).filter(waiting -> waiting.path("key").asText().equals(pullKey())).findFirst();
    }

    private ResponseEntity<JsonNode> answer(HttpMethod method, String path)
    {
        return rest.exchange(url(WAITING + "/" + path), method, new HttpEntity<>(headers()), JsonNode.class);
    }

    private void look()
    {
        events.publishEvent(new PullRequestDetailRefreshed(1L, REPOSITORY, 40, Optional.empty()));
    }

    private List<AgentTask> tasksOfWorkspace()
    {
        return taskRows.listLive().stream().filter(task -> task.workspaceId().equals(Optional.of(workspaceId))).collect(toImmutableList());
    }

    private ResponseEntity<JsonNode> read()
    {
        return get("/api/workspaces/" + workspaceId + "/pull-requests/40/steps");
    }

    private ResponseEntity<JsonNode> send(HttpMethod method, String path, Object body)
            throws Exception
    {
        var headers = headers();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return rest.exchange(url("/api/workspaces/" + workspaceId + path), method, new HttpEntity<>(objectMapper.writeValueAsString(body), headers),
                JsonNode.class);
    }

    private static JsonNode step(ResponseEntity<JsonNode> response)
    {
        assertThat(response.getStatusCode()).as("%s", response.getBody()).isEqualTo(HttpStatus.OK);
        return response.getBody();
    }

    private static JsonNode only(ResponseEntity<JsonNode> response)
    {
        assertThat(response.getStatusCode()).as("%s", response.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody().path("steps")).hasSize(1);
        return response.getBody().path("steps").get(0);
    }

    private static String id(JsonNode planned)
    {
        return planned.at("/step/id").asText();
    }

    private static long revision(JsonNode planned)
    {
        return planned.at("/step/revision").asLong();
    }

    private static Map<String, Object> task(String text)
    {
        return ImmutableMap.of("kind", "TASK", "title", "Limit by plan", "text", text, "agent", "codex", "model", "test-model", "effort", "high");
    }

    private static FetchedPullRequest pull(String state, Instant mergedAt)
    {
        Instant at = Instant.parse("2026-09-01T00:00:00Z");
        return new FetchedPullRequest(40L, REPOSITORY, 40, "Read the limit from the settings", "contributor", "https://github.com/" + REPOSITORY + "/pull/40", at, at,
                PullRequest.Origin.AUTHORED, ImmutableList.of(), ImmutableMap.of(), false, state, mergedAt, mergedAt, ImmutableList.of(), null, null, "upload-limit");
    }
}
