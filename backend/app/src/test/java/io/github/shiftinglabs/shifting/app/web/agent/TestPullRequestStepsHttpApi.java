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
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestDetailRefreshed;
import io.github.shiftinglabs.shifting.core.domain.FetchedPullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

class TestPullRequestStepsHttpApi
        extends AbstractTestAgentHttpApi
{
    private static final Map<String, Object> TASK = task("Let each plan have its own limit.");

    @Autowired
    private WorkLinkStore links;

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
