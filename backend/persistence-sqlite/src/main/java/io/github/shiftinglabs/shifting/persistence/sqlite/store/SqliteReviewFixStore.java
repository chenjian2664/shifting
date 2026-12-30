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

import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixApproval;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixStore;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.ReviewFixApprovalEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.ReviewFixReplyEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.ReviewFixApprovalJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.ReviewFixReplyJpaRepository;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.base.Preconditions.checkState;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static java.util.Objects.requireNonNull;
import static java.util.function.Function.identity;

@Repository
@Transactional(readOnly = true)
public class SqliteReviewFixStore
        implements ReviewFixStore
{
    private final ReviewFixReplyJpaRepository replies;
    private final ReviewFixApprovalJpaRepository approvals;

    public SqliteReviewFixStore(ReviewFixReplyJpaRepository replies, ReviewFixApprovalJpaRepository approvals)
    {
        this.replies = requireNonNull(replies, "replies is null");
        this.approvals = requireNonNull(approvals, "approvals is null");
    }

    @Override
    @Transactional
    public void insertIfAbsent(ReviewFixReply reply)
    {
        if (!replies.existsById(reply.id())) {
            replies.saveAndFlush(new ReviewFixReplyEntity(reply));
        }
    }

    @Override
    @Transactional
    public void update(ReviewFixReply reply)
    {
        ReviewFixReplyEntity entity = replies.findById(reply.id()).orElseThrow(() -> new IllegalStateException("Unknown review fix reply: " + reply.id()));
        entity.update(reply);
        replies.saveAndFlush(entity);
    }

    @Override
    @Transactional
    public void discardUnsent(List<ReviewFixReply> requested)
    {
        for (ReviewFixReply reply : requested) {
            ReviewFixReplyEntity entity = replies.findById(reply.id()).orElseThrow();
            checkState(reply.waiting() && reply.reply().isEmpty() && entity.toDomain().equals(reply), "The review request changed");
            replies.delete(entity);
        }
    }

    @Override
    public List<ReviewFixReply> listByTask(String taskId)
    {
        return replies.findByTaskIdOrderByRequestedAtAscCommentIdAsc(taskId).stream().map(ReviewFixReplyEntity::toDomain).collect(toImmutableList());
    }

    @Override
    public List<ReviewFixReply> listWaiting(String keyPrefix)
    {
        return replies.findByRequestKeyStartingWithAndPostedAtIsNullAndFailureIsNullOrderByRequestedAtAscCommentIdAsc(keyPrefix).stream()
                .map(ReviewFixReplyEntity::toDomain).collect(toImmutableList());
    }

    @Override
    public List<ReviewFixApproval> approvals(String taskId)
    {
        return approvals.findByTaskIdOrderByRequestedAtAscCommentIdAsc(taskId).stream().map(ReviewFixApprovalEntity::toDomain).collect(toImmutableList());
    }

    @Override
    public Set<String> pendingApprovalTasks()
    {
        return ImmutableSet.copyOf(approvals.pendingApprovalTasks());
    }

    @Override
    @Transactional
    public void replacePendingApprovals(String taskId, List<ReviewFixApproval> pending)
    {
        checkArgument(pending.stream().allMatch(row -> taskId.equals(row.taskId()) && row.approved().isEmpty()), "Expected pending requests for this task");
        Map<String, ReviewFixApproval> wanted = pending.stream().collect(toImmutableMap(ReviewFixApproval::id, identity()));
        for (ReviewFixApprovalEntity entity : approvals.findByTaskIdOrderByRequestedAtAscCommentIdAsc(taskId)) {
            ReviewFixApproval row = entity.toDomain();
            if (!wanted.containsKey(row.id())) {
                if (row.approved().isEmpty()) {
                    approvals.delete(entity);
                }
                continue;
            }
            checkState(row.approved().isEmpty() || !row.fingerprint().equals(wanted.get(row.id()).fingerprint()), "This review comment was already decided");
        }
        approvals.saveAllAndFlush(pending.stream().map(ReviewFixApprovalEntity::new).collect(toImmutableList()));
    }

    @Override
    @Transactional
    public void saveApprovals(List<ReviewFixApproval> decisions)
    {
        for (ReviewFixApproval decision : decisions) {
            ReviewFixApproval pending = approvals.findById(decision.id()).orElseThrow(() -> new IllegalStateException("Unknown review comment")).toDomain();
            checkState(pending.decide(decision.approved().orElseThrow(), decision.decidedAt().orElseThrow()).equals(decision), "This review comment changed");
        }
        approvals.saveAllAndFlush(decisions.stream().map(ReviewFixApprovalEntity::new).collect(toImmutableList()));
    }
}
