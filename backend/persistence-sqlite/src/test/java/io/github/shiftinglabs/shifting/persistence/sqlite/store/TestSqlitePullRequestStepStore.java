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
package io.github.shiftinglabs.shifting.persistence.sqlite.store;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class TestSqlitePullRequestStepStore
        extends AbstractTestTransactionalSqliteStore
{
    private static final Instant NOW = Instant.parse("2026-11-15T00:00:00Z");
    private static final String PULL = "PULL:8:40";
    private static final StepAction TASK = new StepAction.NextTask("Limit by plan", "Let each plan have its own limit.", Optional.empty(), Optional.empty(), Optional.empty(),
            Optional.empty());

    @Autowired
    private SqlitePullRequestStepStore store;

    @Autowired
    private EntityManager entities;

    static List<StepAction> everyKind()
    {
        return ImmutableList.of(
                new StepAction.SlackMessage("T1", "C1", Optional.of("1799000000.000100"), "ana in #uploads", "An upload over the limit says why now."),
                new StepAction.TicketComment("connection", "cloud", "10042", "DEMO-7", "Merged."),
                new StepAction.NewTicket("connection", "cloud", "DEMO", "10001", "Name the limit in the API docs", "", Optional.of("DEMO-7")),
                new StepAction.Email("ana@demo.example", ImmutableList.of("cleo@demo.example"), ImmutableList.of(), "Upload limits", "The demo works with 20 MB now."),
                new StepAction.NextTask("Limit by plan", "Let each plan have its own limit.", Optional.of("claude"), Optional.of("opus"), Optional.empty(),
                        Optional.of(new StepAction.Draft(Optional.of("[Limit by plan DEMO-9](jira:cloud:10044)"), ImmutableList.of("[Uploads #12](issue:owner/repo#12)")))),
                TASK);
    }

    @Test
    void aTaskThatWasPlannedBeforeTalksWereKeptStillReads()
    {
        store.insertIfAbsent(step("a", TASK));
        entities.flush();
        entities.createQuery("UPDATE PullRequestStepEntity step SET step.action = :saved WHERE step.id = 'a'")
                .setParameter("saved",
                        "{\"title\":\"Limit by plan\",\"text\":\"Let each plan have its own limit.\",\"agent\":null,\"model\":null,\"effort\":null}").executeUpdate();
        entities.clear();
        assertThat(store.find("a").map(PullRequestStep::action)).contains(TASK);
    }

    @ParameterizedTest
    @MethodSource("everyKind")
    void keepsEveryKindWithAllItNeeds(StepAction action)
    {
        PullRequestStep step = step("a", action).toBuilder().said(Optional.of("when this is merged, tell ana")).turnId(Optional.of("turn")).build();
        store.insertIfAbsent(step);
        assertThat(store.find("a")).contains(step);
    }

    @Test
    void savesAStepOnceAndListsThemInTheOrderTheyWerePlanned()
    {
        PullRequestStep second = step("a", TASK).toBuilder().createdAt(NOW.plusSeconds(1)).build();
        PullRequestStep first = step("b", TASK);
        PullRequestStep waitsForItsPullRequest = step("c", TASK).toBuilder().pullRequest(Optional.empty()).taskId(Optional.of("task-2")).build();
        ImmutableList.of(second, first, waitsForItsPullRequest).forEach(store::insertIfAbsent);
        store.insertIfAbsent(first.in(State.LEFT_OUT, Optional.empty(), NOW));

        assertThat(store.listByPullRequest(PULL)).containsExactly(first, second);
        assertThat(store.listByTask("task-2")).containsExactly(waitsForItsPullRequest);
        assertThat(store.listIn(ImmutableSet.of(State.PLANNED))).containsExactlyInAnyOrder(first, second, waitsForItsPullRequest);
        assertThat(store.listIn(ImmutableSet.of(State.IDEA, State.LEFT_OUT))).isEmpty();
    }

    @Test
    void onlyOneOfTwoThatReadTheSameStepBeginsIt()
    {
        PullRequestStep read = step("a", TASK);
        store.insertIfAbsent(read);

        assertThat(store.update(read, read.begin(NOW))).isTrue();
        assertThat(store.update(read, read.begin(NOW))).isFalse();

        PullRequestStep begun = store.find("a").orElseThrow();
        assertThat(begun).isEqualTo(read.begin(NOW).toBuilder().revision(1).build());
        assertThat(begun.attempt()).isEqualTo(1);
    }

    @Test
    void aChangeSavesAllOfItAlsoWhenAnotherTaskTakesItOver()
    {
        PullRequestStep idea = step("a", TASK).toBuilder().author(Author.AGENT).state(State.IDEA).turnId(Optional.of("turn-1")).build();
        store.insertIfAbsent(idea);
        PullRequestStep planned = idea.toBuilder().author(Author.USER).state(State.PLANNED).turnId(Optional.of("turn-2")).said(Optional.of("then start on it"))
                .workspaceId("other").taskId(Optional.of("task-2")).shownFirst(true).agreed(Optional.of(NOW.plusSeconds(2)))
                .createdAt(NOW.plusSeconds(1)).updatedAt(NOW.plusSeconds(2)).build();
        assertThat(store.update(idea, planned)).isTrue();
        assertThat(store.find("a")).contains(planned.toBuilder().revision(1).build());
    }

    @ParameterizedTest
    @EnumSource(State.class)
    void onlyWhatWasNotBegunGoesAlongToAnotherPullRequest(State state)
    {
        store.insertIfAbsent(step("a", TASK).toBuilder().state(state).build());
        store.move(PULL, "PULL:8:41");
        assertThat(store.listByPullRequest("PULL:8:41")).hasSize(state == State.IDEA || state == State.PLANNED ? 1 : 0);
        assertThat(store.listByPullRequest(PULL)).hasSize(state == State.IDEA || state == State.PLANNED ? 0 : 1);
    }

    private static PullRequestStep step(String id, StepAction action)
    {
        return new PullRequestStep(id, "workspace", Optional.of(PULL), Optional.of("task-1"), Optional.empty(), Moment.MERGED, action, Author.USER, Optional.empty(), State.PLANNED,
                Optional.empty(), 0, Optional.empty(), Optional.empty(), 0, NOW, NOW);
    }
}
