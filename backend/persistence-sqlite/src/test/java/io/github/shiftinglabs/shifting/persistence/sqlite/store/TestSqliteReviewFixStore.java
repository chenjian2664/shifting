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

import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply.Chore;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

class TestSqliteReviewFixStore
        extends AbstractTestTransactionalSqliteStore
{
    private static final Instant NOW = Instant.parse("2026-10-21T00:00:00Z");

    @Autowired
    private SqliteReviewFixStore store;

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
