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
import io.github.shiftinglabs.shifting.core.domain.DecisionEvent;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestSqliteDecisionEventStore
        extends AbstractTestTransactionalSqliteStore
{
    private static final Instant FIRST = Instant.parse("2026-11-16T09:00:00Z");
    private static final String PULL = "pr:ws:owner/repo#42";
    private static final String TASK = "task:dev";

    @Autowired
    private SqliteDecisionEventStore store;

    @Autowired
    private EntityManager entities;

    @Test
    void newDetailsDoNotMoveTheOriginalEventOrRepeatIt()
    {
        DecisionEvent question = event(PULL, "question:1", "Should I send it?", 0);
        DecisionEvent receipt = event(PULL, "answer:1", "Yes", 5);
        DecisionEvent review = new DecisionEvent(PULL, Optional.of("ws"), Optional.of("reviewer"), Optional.of("review"),
                "review:1", "Update", "Review", "Clear", FIRST.plusSeconds(5));
        DecisionEvent other = new DecisionEvent("pr:account-1-2:owner/repo#42", Optional.empty(), Optional.empty(), Optional.empty(),
                "question:1", "Other", "Ask", "", FIRST.plusSeconds(1));
        store.save(ImmutableList.of(question, receipt, receipt, other, review));
        store.save(ImmutableList.of(event(PULL, "question:1", "Should I push?", 100)));
        entities.flush();
        entities.clear();

        assertThat(store.history(PULL)).containsExactly(review, receipt, event(PULL, "question:1", "Should I push?", 0));
        assertThat(store.latest()).containsExactly(review, other);
        store.delete(PULL);
        assertThat(store.history(PULL)).isEmpty();
        assertThat(store.latest()).containsExactly(other);
    }

    @Test
    void aPullKeepsItsTasksEarlierQuestionsAndLaterAnswers()
    {
        store.save(ImmutableList.of(event(TASK, "question:1", "Push?", 0), event(TASK, "answer:1", "Yes", 1)));
        store.save(ImmutableList.of(event(PULL, "answer:1", "Yes", 20), event(PULL, "update", "New commit", 2)));
        entities.flush();
        entities.clear();

        store.save(ImmutableList.of(event(TASK, "failure", "Checks failed", 3)));
        assertThat(store.history(PULL)).containsExactly(
                event(PULL, "failure", "Checks failed", 3), event(PULL, "update", "New commit", 2),
                event(PULL, "answer:1", "Yes", 1), event(PULL, "question:1", "Push?", 0));
        assertThat(store.history(TASK)).isEqualTo(store.history(PULL));
        assertThat(store.latest()).containsExactly(event(PULL, "failure", "Checks failed", 3));
        store.delete(PULL);
        assertThat(store.history(TASK)).isEmpty();
    }

    @Test
    void aTaskThatChangesPullsDoesNotCombineTheirHistories()
    {
        DecisionEvent first = event(PULL, "started", "Old PR", 1);
        DecisionEvent second = event("pr:ws:owner/repo#43", "started", "Replacement", 2);
        store.save(ImmutableList.of(first));
        store.save(ImmutableList.of(second));
        assertThat(store.history(TASK)).isEmpty();

        DecisionEvent question = event(TASK, "question", "Where next?", 3);
        store.save(ImmutableList.of(question));
        assertThat(store.history(first.work())).containsExactly(first);
        assertThat(store.history(second.work())).containsExactly(second);
        assertThat(store.history(TASK)).containsExactly(question);
    }

    @Test
    void aRenamedRepositorysPullRequestKeepsWhatWasSavedBefore()
    {
        DecisionEvent before = event("pr:ws:owner/before#42", "answer", "Yes", 1);
        DecisionEvent after = event(PULL, "update", "New commit", 2);
        store.save(ImmutableList.of(before));
        store.save(ImmutableList.of(after, event("pr:ws:owner/repo#142", "other", "Another number", 3), new DecisionEvent("pr:owner/repo#42", Optional.empty(), Optional.empty(),
                Optional.empty(), "account", "Title", "Comment", "", FIRST)));

        assertThat(store.history(PULL)).containsExactly(after, before);
        assertThat(store.history("pr:owner/repo#42")).extracting(DecisionEvent::id).containsExactly("account");
    }

    @Test
    void theSameTaskIdInAnotherWorkspaceDoesNotTakeItsHistory()
    {
        DecisionEvent question = event(TASK, "question", "Push?", 1);
        DecisionEvent other = new DecisionEvent("pr:other:owner/repo#42", Optional.of("other"), Optional.of("dev"), Optional.empty(), "update", "Title", "Update", "", FIRST);
        store.save(ImmutableList.of(question));
        store.save(ImmutableList.of(other));
        assertThat(store.history(other.work())).containsExactly(other);
        assertThat(store.history(TASK)).containsExactly(question);
        assertThat(store.latest()).containsExactly(question, other);
    }

    @Test
    void whatStaysOfADeletedTaskTakesThePlaceOfEverythingElseThatNamesIt()
    {
        DecisionEvent others = new DecisionEvent(PULL, Optional.of("ws"), Optional.of("reviewer"), Optional.empty(), "review:1", "Update", "Review", "Clear", FIRST);
        store.save(ImmutableList.of(event(PULL, "finished:1", "Done, see the pull request", 5), event(PULL, "approval:1", "mvn verify", 2), others));

        DecisionEvent answer = event(PULL, "finished:1", "Reads the limit from the settings.", 4);
        DecisionEvent elsewhere = event("pr:ws:owner/repo#43", "finished:1", "Reads the limit from the settings.", 4);
        store.keep("dev", ImmutableList.of(event(PULL, "finished:0", "Two ways are possible.", 1)));
        // The delete can fail after this. The task may have gone on until it is asked for again.
        store.keep("dev", ImmutableList.of(answer, elsewhere));
        entities.flush();
        entities.clear();

        assertThat(store.history(PULL)).containsExactly(answer, others);
        assertThat(store.history(elsewhere.work())).containsExactly(elsewhere);
        assertThatThrownBy(() -> store.keep("dev", ImmutableList.of(others))).isInstanceOf(IllegalArgumentException.class);
    }

    private static DecisionEvent event(String work, String id, String text, int seconds)
    {
        return new DecisionEvent(work, Optional.of("ws"), Optional.of("dev"), Optional.empty(), id, "Title", "Trigger", text, FIRST.plusSeconds(seconds));
    }
}
