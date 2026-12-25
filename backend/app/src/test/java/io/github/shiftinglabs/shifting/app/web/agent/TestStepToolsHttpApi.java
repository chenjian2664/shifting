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
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestDetailRefreshed;
import io.github.shiftinglabs.shifting.core.domain.FetchedPullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/** A task's agent plans by its tool in the whole app, as its provider would call it. */
class TestStepToolsHttpApi
        extends AbstractTestAgentHttpApi
{
    private static final String SENTENCE = "When this is merged, start a task that does the same for downloads.";

    @Autowired
    private AgentTaskStore taskRows;

    @Autowired
    private PullRequestStepStore stepRows;

    @Autowired
    private ApplicationEventPublisher events;

    @Test
    void theUsersSentenceStartsTheNextTaskAndThatOneCannotGoOnByItself()
            throws Exception
    {
        String message = "Read the upload limit from the settings. " + SENTENCE;
        driver.holdNextTurn();
        Map<String, Object> body = ImmutableMap.<String, Object>builder().putAll(createTaskBody("codex", "test-model", message)).put("typed", message).buildOrThrow();
        String first = post("/agent/tasks", body, null).getBody().required("id").asText();
        JsonNode planned = plan("The same for downloads");
        assertThat(planned.required("note").asText()).startsWith("Planned.");
        assertThat(planned.required("steps")).hasSize(1);
        driver.completeHeldTurn();
        awaitContinuationSettled(first);
        JsonNode saved = steps(first).get(0).required("step");
        assertThat(saved.required("state").asText()).isEqualTo("PLANNED");
        assertThat(saved.required("said").asText()).isEqualTo(SENTENCE);
        assertThat(saved.required("author").asText()).isEqualTo("AGENT");

        String branch = taskRows.find(TaskId.valueOf(first)).flatMap(task -> task.taskWorktree().map(TaskWorktree::generatedBranch)).orElseThrow();
        // The minutes that the user has to look at the words are over by the merge.
        PullRequestStep step = stepRows.listByTask(first).getFirst();
        assertThat(stepRows.update(step, step.toBuilder().createdAt(step.createdAt().minus(Duration.ofMinutes(10))).build())).isTrue();
        saveListed(REPOSITORY, ImmutableList.of(merged(branch)));
        driver.holdNextTurn();
        events.publishEvent(new PullRequestDetailRefreshed(1L, REPOSITORY, 40, Optional.empty()));
        await().ignoreExceptions().atMost(Duration.ofSeconds(30)).until(() -> driver.heldProviderTurn().input().text().contains("An agent planned this for then"));

        // The next task's message tells the sentence, and still nobody has asked that task for anything.
        JsonNode chained = plan("The same for avatars");
        assertThat(chained.required("note").asText()).startsWith("Saved, but not to go by itself, because the user did not start this turn");
        assertThat(chained.required("steps")).singleElement().satisfies(idea -> assertThat(idea.required("state").asText()).isEqualTo("idea"));
        driver.completeHeldTurn();
        await().atMost(Duration.ofSeconds(30)).untilAsserted(() -> assertThat(steps(first).get(0).at("/step/state").asText()).isEqualTo("DONE"));
        String next = steps(first).get(0).required("step").required("result").asText().substring("task:".length());
        awaitContinuationSettled(next);
        assertThat(steps(next).get(0).required("step").required("state").asText()).isEqualTo("IDEA");
    }

    private JsonNode plan(String title)
            throws Exception
    {
        return objectMapper.readTree(driver.heldProviderTurn().call("pull_request_steps", objectMapper.writeValueAsString(ImmutableMap.of("operation", "plan", "when", "merges",
                "do", "next_task", "how", "by_itself", "title", title, "text", SENTENCE, "words", SENTENCE))));
    }

    private JsonNode steps(String taskId)
    {
        return get("/api/workspaces/" + workspaceId + "/tasks/" + taskId + "/steps").getBody().required("steps");
    }

    private static FetchedPullRequest merged(String branch)
    {
        Instant at = Instant.now();
        return new FetchedPullRequest(41L, REPOSITORY, 40, "Read the limit from the settings", "contributor", "https://github.com/" + REPOSITORY + "/pull/40", at, at,
                PullRequest.Origin.AUTHORED, ImmutableList.of(), ImmutableMap.of(), false, "merged", at, at, ImmutableList.of(), null, null, branch);
    }
}
