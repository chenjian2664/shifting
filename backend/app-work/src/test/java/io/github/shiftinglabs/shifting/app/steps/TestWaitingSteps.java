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
package io.github.shiftinglabs.shifting.app.steps;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.steps.WaitingSteps.Asked;
import io.github.shiftinglabs.shifting.app.steps.WaitingSteps.Waiting;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NewTicket;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;
import org.springframework.web.server.ResponseStatusException;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestWaitingSteps
{
    private static final Instant NOW = Instant.parse("2026-11-15T12:00:00Z");
    private static final Instant MERGED = NOW.minus(Duration.ofDays(3));
    private static final String PULL = WorkLink.pullRequest(8, 40);
    private static final String URL = "https://github.com/owner/repo/pull/40";
    private static final SlackMessage TELL_ANA = new SlackMessage("T1", "C1", Optional.of("1799000000.000100"), "ana in #uploads",
            "An upload over the limit says why now: {pull request}");
    private static final TicketComment COMMENT = new TicketComment("connection", "cloud", "10042", "DEMO-7", "Merged.");
    private static final Email MAIL = new Email("ana@demo.example", ImmutableList.of("cleo@demo.example"), ImmutableList.of(), "Upload limits", "They are in the settings now.");

    private final InMemoryPullRequestStepStore store = new InMemoryPullRequestStepStore();
    private final PullRequestStore pullRequests = mock(PullRequestStore.class);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final StepWork slack = mock(StepWork.class);
    private final WaitingSteps waiting = waiting(store, slack);

    @BeforeEach
    void setUp()
    {
        PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pull.repo()).thenReturn("owner/repo");
        when(pull.number()).thenReturn(40);
        when(pull.title()).thenReturn("Read the upload limit from the settings");
        when(pull.htmlUrl()).thenReturn(URL);
        when(pull.state()).thenReturn("merged");
        when(pull.mergedAt()).thenReturn(MERGED);
        when(pull.createdAt()).thenReturn(MERGED.minus(Duration.ofDays(2)));
        when(pullRequests.findByHostingRepository(8, 40)).thenReturn(Optional.of(pull));
    }

    @Test
    void theStepsOfAPullRequestThatWaitForAClickStandTogether()
    {
        PullRequestStep late = step("late", TELL_ANA, State.ASKS);
        PullRequestStep failed = step("failed", COMMENT, State.FAILED).toBuilder().detail(Optional.of("Jira sign-in ended")).build();
        PullRequestStep other = step("other", COMMENT, State.UNSURE).toBuilder().pullRequest(Optional.of(WorkLink.pullRequest(8, 41))).build();
        ImmutableList.of(late, step("planned", COMMENT, State.PLANNED), other, step("done", COMMENT, State.DONE), step("idea", COMMENT, State.IDEA), failed,
                step("left", COMMENT, State.LEFT_OUT), step("begun", COMMENT, State.STARTED)).forEach(store::insertIfAbsent);

        assertThat(waiting.list()).extracting(Waiting::key).containsExactly(PULL, WorkLink.pullRequest(8, 41));
        Waiting pull = waiting.list().getFirst();
        assertThat(pull.repository()).contains("owner/repo");
        assertThat(pull.number()).contains(40);
        assertThat(pull.taskId()).isEmpty();
        assertThat(pull.title()).isEqualTo("Read the upload limit from the settings");
        assertThat(pull.steps()).extracting(Asked::step).containsExactly(late, failed);
        assertThat(pull.steps()).extracting(Asked::since).containsOnly(Optional.of(MERGED));
    }

    @Test
    void eachKindAsksWhatItsButtonDoesAndShowsAllThatGoesOut()
    {
        assertThat(asked(TELL_ANA, State.ASKS)).extracting(Asked::question, Asked::words, Asked::button)
                .containsExactly("Tell ana in #uploads that it merged?", "An upload over the limit says why now: " + URL, "Send");
        assertThat(asked(MAIL, State.ASKS)).extracting(Asked::question, Asked::words, Asked::button).containsExactly("Email cleo@demo.example that it merged?",
                "From: ana@demo.example\nTo: cleo@demo.example\nSubject: Upload limits\n\nThey are in the settings now.", "Send");
        Email toMany = new Email("ana@demo.example", ImmutableList.of("cleo@demo.example", "dan@demo.example"), ImmutableList.of("ben@demo.example"), "Upload limits", "Done.");
        assertThat(asked(toMany, State.FAILED)).extracting(Asked::question, Asked::words, Asked::button).containsExactly("Email cleo@demo.example and 2 more that it merged?",
                "From: ana@demo.example\nTo: cleo@demo.example, dan@demo.example\nCc: ben@demo.example\nSubject: Upload limits\n\nDone.", "Try again");
        assertThat(asked(COMMENT, State.UNSURE)).extracting(Asked::question, Asked::words, Asked::button).containsExactly("Comment on DEMO-7?", "Merged.", "Comment again");
        NewTicket ticket = new NewTicket("connection", "cloud", "DEMO", "10001", "Name the limit in the API docs", "See {pull request}", Optional.of("DEMO-7"));
        assertThat(asked(ticket, State.UNSURE)).extracting(Asked::question, Asked::words, Asked::button)
                .containsExactly("Create a ticket in DEMO that relates to DEMO-7?", "Name the limit in the API docs\n\nSee " + URL, "Create again");
        NextTask next = new NextTask("Limit by plan", "Let each plan have its own limit.", Optional.empty(), Optional.empty(), Optional.empty());
        assertThat(asked(next, State.FAILED)).extracting(Asked::question, Asked::words, Asked::button)
                .containsExactly("Start “Limit by plan”?", "Let each plan have its own limit.", "Try again");
    }

    @Test
    void theQuestionSaysOnlyWhatTheStepWasPlannedFor()
    {
        store.insertIfAbsent(step("opened", TELL_ANA, State.ASKS).toBuilder().moment(Moment.OPENED).build());
        store.insertIfAbsent(step("now", TELL_ANA, State.ASKS).toBuilder().moment(Moment.NOW).build());
        assertThat(waiting.list().getFirst().steps()).extracting(Asked::question, Asked::since).containsExactly(
                tuple("Tell ana in #uploads that it opened?", Optional.of(MERGED.minus(Duration.ofDays(2)))),
                tuple("Tell ana in #uploads?", Optional.of(NOW)));
    }

    @Test
    void whatCannotGoOutNowKeepsItsQuestionAndSaysWhy()
    {
        store.insertIfAbsent(step("late", TELL_ANA, State.ASKS));
        when(slack.waitsFor(TELL_ANA)).thenReturn(Optional.of("Open Slack first"));
        assertThatThrownBy(() -> waiting.send("late", 0)).isInstanceOf(IllegalArgumentException.class).hasMessage("Open Slack first");
        assertThat(waiting.list()).hasSize(1);

        when(slack.waitsFor(TELL_ANA)).thenReturn(Optional.empty());
        assertThat(waiting.send("late", 0)).isEmpty();
        assertThat(store.find("late")).hasValueSatisfying(sent -> {
            assertThat(sent.state()).isEqualTo(State.PLANNED);
            assertThat(sent.released()).contains(NOW);
        });
    }

    @Test
    void anAnswerCountsOnlyForWhatTheUserSaw()
    {
        store.insertIfAbsent(step("late", TELL_ANA, State.ASKS));
        store.insertIfAbsent(step("failed", TELL_ANA, State.FAILED));
        assertThatThrownBy(() -> waiting.send("late", 1)).isInstanceOf(ResponseStatusException.class).hasMessageContaining("changed meanwhile");
        assertThat(waiting.leaveOut("late", 0)).singleElement().satisfies(rest -> assertThat(rest.steps()).extracting(asked -> asked.step().id()).containsExactly("failed"));
        assertThat(waiting.send("failed", 0)).isEmpty();
        assertThatThrownBy(() -> waiting.send("failed", 0)).hasMessageContaining("changed meanwhile");
        assertThatThrownBy(() -> waiting.send("gone", 0)).hasMessageContaining("This step is gone");
    }

    @Test
    void aStepWithoutAPullRequestStandsUnderItsTask()
    {
        AgentTask task = created(TaskId.random(), Optional.of("workspace"), true, "Stream uploads", AgentLaneId.CODEX_CLI, RepositoryIdentity.valueOf("owner/repo"),
                Path.of("/tmp/task"), new AgentTaskDefaults(Optional.empty(), Optional.empty(), AgentPermissionPolicy.AUTO), NOW);
        String id = task.id().toString();
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        store.insertIfAbsent(step("early", TELL_ANA, State.FAILED).toBuilder().pullRequest(Optional.empty()).taskId(Optional.of(id)).moment(Moment.NOW).build());
        assertThat(waiting.list()).singleElement().satisfies(early -> {
            assertThat(early.key()).isEqualTo(id);
            assertThat(early.number()).isEmpty();
            assertThat(early.taskId()).contains(id);
            assertThat(early.title()).isEqualTo("Stream uploads");
            assertThat(early.steps().getFirst().words()).endsWith("{pull request}");
        });

        when(tasks.find(task.id())).thenReturn(Optional.empty());
        assertThat(waiting.list()).singleElement().satisfies(early -> assertThat(early.taskId()).isEmpty());
        assertThat(waiting.leaveOut("early", 0)).isEmpty();
    }

    private Asked asked(StepAction action, State state)
    {
        InMemoryPullRequestStepStore only = new InMemoryPullRequestStepStore();
        only.insertIfAbsent(step("only", action, state));
        return waiting(only, slack).list().getFirst().steps().getFirst();
    }

    private WaitingSteps waiting(InMemoryPullRequestStepStore rows, StepWork work)
    {
        doReturn(SlackMessage.class).when(work).kind();
        when(work.waitsFor(any())).thenReturn(Optional.empty());
        return new WaitingSteps(new PullRequestSteps(rows, mock(TaskPullRequestOwnership.class), pullRequests, ImmutableList.of(work), _ -> {}, Clock.fixed(NOW, ZoneOffset.UTC)),
                tasks);
    }

    private static PullRequestStep step(String id, StepAction action, State state)
    {
        return new PullRequestStep(id, "workspace", Optional.of(PULL), Optional.empty(), Optional.empty(), Moment.MERGED, action, Author.USER, Optional.empty(), state,
                Optional.empty(), 0, Optional.empty(), Optional.empty(), 0, NOW, NOW);
    }
}
