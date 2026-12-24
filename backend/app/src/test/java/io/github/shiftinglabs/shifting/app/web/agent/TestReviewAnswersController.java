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

import com.fasterxml.jackson.databind.SerializationFeature;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskService;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.ReviewDecision;
import io.github.shiftinglabs.shifting.agent.spi.TestRun;
import io.github.shiftinglabs.shifting.app.answers.AnswersView;
import io.github.shiftinglabs.shifting.app.answers.ReviewAnswers;
import io.github.shiftinglabs.shifting.app.home.PullDecisions;
import io.github.shiftinglabs.shifting.app.web.GlobalExceptionHandler;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply.Chore;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;

import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

class TestReviewAnswersController
{
    private static final Instant NOW = Instant.parse("2026-12-24T08:00:00Z");
    private static final String HEAD = "c".repeat(40);

    private final AgentTaskService tasks = mock(AgentTaskService.class);
    private final ReviewAnswers answers = mock(ReviewAnswers.class);
    private final PullDecisions pulls = mock(PullDecisions.class);
    // Boot's own serialization settings, so the test asserts the wire format the renderer parses.
    private final MockMvc http = standaloneSetup(new ReviewAnswersController(tasks, answers, pulls)).setControllerAdvice(new GlobalExceptionHandler())
            .setMessageConverters(new MappingJackson2HttpMessageConverter(Jackson2ObjectMapperBuilder.json()
                    .featuresToDisable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS).build()))
            .build();
    private final AgentTask task = created(TaskId.random(), Optional.of("workspace"), true, "Retry uploads", new AgentLaneId("codex"), new RepositoryIdentity("owner", "repo"),
            Path.of("/tmp/answers-worktree"), AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), NOW);
    private final String path = "/agent/tasks/" + task.id() + "/answers";

    @Test
    void showsTheAnswersThatWaitAndNothingOnceTheyAreGone()
            throws Exception
    {
        when(tasks.getInteractive("workspace", task.id())).thenReturn(task);
        when(answers.view(task)).thenReturn(Optional.of(view()), Optional.empty());

        http.perform(get(path).param("workspaceId", "workspace")).andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("READY"))
                .andExpect(jsonPath("$.head").value(HEAD))
                .andExpect(jsonPath("$.tests.result").value("PASSED"))
                .andExpect(jsonPath("$.since").value("2026-12-24T08:00:00Z"))
                .andExpect(jsonPath("$.answers[0].commentId").value(11))
                .andExpect(jsonPath("$.answers[0].threadId").value(10))
                .andExpect(jsonPath("$.answers[0].change.path").value("src/Retry.java"))
                .andExpect(jsonPath("$.answers[1].decision.choices[1].change").value(true));
        http.perform(get(path).param("workspaceId", "workspace")).andExpect(status().isNoContent());
    }

    @Test
    void theClickCarriesWhatTheCardShowed()
            throws Exception
    {
        when(tasks.getInteractive("workspace", task.id())).thenReturn(task);
        when(answers.send(task, new ReviewAnswers.Click(HEAD, ImmutableMap.of(11L, "done, thanks"), ImmutableMap.of(21L, 1)))).thenReturn(new ReviewAnswers.Sent(1, 2, 0, false));

        http.perform(post(path + "/send").param("workspaceId", "workspace").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"head\":\"" + HEAD + "\",\"replies\":{\"11\":\"done, thanks\"},\"picked\":{\"21\":1}}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.commits").value(1)).andExpect(jsonPath("$.replies").value(2)).andExpect(jsonPath("$.changing").value(false));
        // An empty reply and an answer that is not on the card are refused before anything is sent.
        for (String click : ImmutableList.of("{\"11\":\" \"},\"picked\":{}", "{},\"picked\":{\"21\":2}")) {
            http.perform(post(path + "/send").param("workspaceId", "workspace").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"head\":\"" + HEAD + "\",\"replies\":" + click + "}")).andExpect(status().isBadRequest());
        }
    }

    @Test
    void notSendingAlsoClearsThePullRequestsCard()
            throws Exception
    {
        when(tasks.getInteractive("workspace", task.id())).thenReturn(task);
        when(answers.view(task)).thenReturn(Optional.of(view()));

        http.perform(post(path + "/keep").param("workspaceId", "workspace")).andExpect(status().isNoContent());
        http.perform(post(path + "/change").param("workspaceId", "workspace").contentType(MediaType.APPLICATION_JSON).content("{\"commentId\":11,\"said\":\"Use a loop.\"}"))
                .andExpect(status().isNoContent());

        verify(answers).keep(task);
        verify(pulls).clear("pr:owner/repo#12");
        verify(answers).change(task, 11, "Use a loop.");
    }

    private AnswersView view()
    {
        AnswersView.Change change = new AnswersView.Change("src/Retry.java", 4, 1, "@@ -1 +1 @@\n-old\n+new", false);
        ReviewDecision decision = new ReviewDecision("Retry a 404 too?", ImmutableList.of(new ReviewDecision.Choice("Only a 503", "A 404 stays.", "only a 503", false),
                new ReviewDecision.Choice("Both", "Some mirrors lag.", "both now", true)));
        return new AnswersView(task.id().toString(), "workspace", "owner/repo", 12, "https://github.com/owner/repo/pull/12", AnswersView.State.READY, NOW, false,
                Optional.of(HEAD), 1, Optional.empty(), 4, 1, Optional.of(new TestRun(TestRun.Result.PASSED, Optional.empty())), Optional.empty(), Optional.empty(),
                Optional.of(new AnswersView.Fix(1_798_000_000, Chore.CONFLICT, true, Optional.of("Main renamed the same method. I kept both changes."))),
                ImmutableList.of(answer(11, 10, true, Optional.of(change), Optional.empty()), answer(21, 20, false, Optional.empty(), Optional.of(decision))), ImmutableList.of());
    }

    private static AnswersView.Answer answer(long commentId, long threadId, boolean changed, Optional<AnswersView.Change> change, Optional<ReviewDecision> decision)
    {
        return new AnswersView.Answer(commentId, threadId, "kenji-mori", "Retry only a 503.", Optional.of(NOW), Optional.empty(), Optional.of("src/Retry.java"), Optional.of(12),
                Optional.empty(), true, Optional.of("done"), changed, Optional.empty(), change, decision);
    }
}
