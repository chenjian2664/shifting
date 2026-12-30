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
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixApproval;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply.Chore;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestSqliteReviewFixStore
        extends AbstractTestTransactionalSqliteStore
{
    private static final Instant NOW = Instant.parse("2026-10-21T00:00:00Z");

    @Autowired
    private SqliteReviewFixStore store;

    @Autowired
    private SqliteAgentTaskStore tasks;

    @Autowired
    private EntityManager entities;

    @Test
    void refreshOnlyReplacesPendingRequestsAndEditsNeedNewDecisions()
    {
        ReviewFixApproval first = ReviewFixApproval.pending("one", "owner/repo", 12, 11, "reviewer", "first", NOW);
        ReviewFixApproval second = ReviewFixApproval.pending("one", "owner/repo", 12, 21, "reviewer", "second", NOW);
        ReviewFixApproval third = ReviewFixApproval.pending("one", "owner/repo", 12, 31, "other", "third", NOW.plusSeconds(2));
        ReviewFixApproval elsewhere = ReviewFixApproval.pending("two", "owner/repo", 12, 11, "reviewer", "first", NOW);
        store.replacePendingApprovals("one", ImmutableList.of(second, first, third));
        store.replacePendingApprovals("two", ImmutableList.of(elsewhere));
        entities.clear();
        assertThat(store.approvals("one")).containsExactly(first, second, third);
        assertThat(store.pendingApprovalTasks()).containsExactlyInAnyOrder("one", "two");
        assertThat(store.listByTask("one")).isEmpty();

        ReviewFixApproval approved = first.decide(true, NOW.plusSeconds(10));
        ReviewFixApproval skipped = second.decide(false, NOW.plusSeconds(12));
        store.saveApprovals(ImmutableList.of(approved, skipped));
        store.replacePendingApprovals("one", ImmutableList.of());
        entities.clear();
        assertThat(store.approvals("one")).containsExactly(approved, skipped);
        assertThat(store.pendingApprovalTasks()).containsExactly("two");

        ReviewFixApproval edit = ReviewFixApproval.pending("one", "owner/repo", 12, 11, "reviewer", "edited", NOW.plusSeconds(15));
        store.replacePendingApprovals("one", ImmutableList.of(edit));
        entities.clear();
        assertThat(store.approvals("one")).containsExactly(skipped, edit);
        assertThat(store.approvals("two")).containsExactly(elsewhere);
        assertThatThrownBy(() -> store.saveApprovals(ImmutableList.of(approved))).isInstanceOf(IllegalStateException.class).hasMessageContaining("changed");
    }

    @Test
    void deletesPendingAndDecidedCommentsWithTheirTask()
    {
        AgentTask task = created(TaskId.random(), Optional.of("workspace"), true, "Answer reviews", AgentLaneId.CODEX_CLI,
                new RepositoryIdentity("owner", "repo"), Path.of("/tmp/shifting-review-worktree"), AgentPermissionPolicy.AUTO, NOW);
        tasks.insert(task);
        String id = task.id().toString();
        ReviewFixApproval first = ReviewFixApproval.pending(id, "owner/repo", 12, 11, "reviewer", "first", NOW);
        ReviewFixApproval second = ReviewFixApproval.pending(id, "owner/repo", 12, 21, "other", "second", NOW);
        store.replacePendingApprovals(id, ImmutableList.of(first, second));
        store.saveApprovals(ImmutableList.of(first.decide(false, NOW)));
        tasks.delete(task.id());
        entities.clear();

        assertThat(store.approvals(id)).isEmpty();
        assertThat(store.pendingApprovalTasks()).isEmpty();
    }

    @Test
    void releasesOnlyAnUnsentBatch()
    {
        ReviewFixReply first = ReviewFixReply.requested("task-1", "owner/repo", 12, 10, 11, "review-fix:task-1:11", NOW);
        ReviewFixReply second = ReviewFixReply.requested("task-1", "owner/repo", 12, 20, 21, "review-fix:task-1:21", NOW);
        store.insertIfAbsent(first);
        store.insertIfAbsent(second);
        store.discardUnsent(ImmutableList.of(first));
        entities.flush();
        entities.clear();
        assertThat(store.listByTask("task-1")).containsExactly(second);
        store.update(second.answered("Done", true));
        assertThatThrownBy(() -> store.discardUnsent(ImmutableList.of(second))).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void keepsTheFirstRequestOfACommentAndEveryStepOfItsReply()
    {
        ReviewFixReply requested = ReviewFixReply.requested("task-1", "owner/repo", 12, 10, 11, "review-fix:task-1:11", NOW);
        store.insertIfAbsent(requested);
        store.insertIfAbsent(ReviewFixReply.requested("task-1", "owner/repo", 12, 10, 11, "another-key", NOW.plusSeconds(1)));
        store.insertIfAbsent(ReviewFixReply.requested("task-1", "owner/repo", 12, 20, 21, "review-fix:task-1:11", NOW));
        store.insertIfAbsent(ReviewFixReply.requested("task-2", "owner/repo", 12, 10, 11, "review-fix:task-2:11", NOW));

        assertThat(store.listByTask("task-1")).extracting(ReviewFixReply::commentId).containsExactly(11L, 21L);
        assertThat(store.listByTask("task-1").getFirst()).isEqualTo(requested);

        ReviewFixReply resolved = requested.answered("Renamed it.", true).postStarted(NOW).posted(NOW.plusSeconds(2)).resolved(NOW.plusSeconds(3));
        store.update(resolved);
        assertThat(store.listByTask("task-1").getFirst()).isEqualTo(resolved);

        ReviewFixReply failed = resolved.failed("Replied, but the thread could not be resolved");
        store.update(failed);
        assertThat(store.listByTask("task-1").getFirst()).isEqualTo(failed);
        assertThat(store.listByTask("task-2")).hasSize(1);
    }

    @Test
    void listsWhatStillWaitsUnderAKeyAndLetsACommentBeAskedAgain()
    {
        ReviewFixReply asked = ReviewFixReply.requested("task-1", "owner/repo", 12, 10, 11, "review-fix:held:prepare:1", NOW);
        store.insertIfAbsent(asked);
        store.insertIfAbsent(ReviewFixReply.requested("task-1", "owner/repo", 12, 20, 21, "review-fix:held:prepare:1", NOW));
        store.insertIfAbsent(ReviewFixReply.requested("task-2", "owner/repo", 13, 30, 31, "review-fix:task-2:31", NOW));

        ReviewFixReply answered = asked.answeredAt("a".repeat(40), "done", true);
        store.update(answered);
        assertThat(store.listWaiting("review-fix:held:")).extracting(ReviewFixReply::commentId).containsExactly(11L, 21L);
        assertThat(store.listWaiting("review-fix:held:").getFirst()).isEqualTo(answered);

        store.update(answered.failed("You answered it yourself"));
        assertThat(store.listWaiting("review-fix:held:")).extracting(ReviewFixReply::commentId).containsExactly(21L);

        ReviewFixReply again = answered.failed("You answered it yourself").askedAgain("review-fix:held:prepare:2", NOW.plusSeconds(60));
        store.update(again);
        assertThat(store.listWaiting("review-fix:held:")).containsExactly(store.listByTask("task-1").getFirst(), again);
        assertThat(again.reply()).contains("done");
        assertThat(again.head()).isEmpty();
    }

    @Test
    void keepsWhatWasMendedWithoutAComment()
    {
        ReviewFixReply mended = ReviewFixReply.requested("task-1", "owner/repo", 12, Chore.CONFLICT, NOW, "review-fix:held:mend:1", NOW.plusSeconds(60));
        store.insertIfAbsent(mended);

        assertThat(store.listByTask("task-1")).containsExactly(mended);
        assertThat(mended.id()).isEqualTo("task-1:" + NOW.getEpochSecond());
    }
}
