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
package io.github.shiftinglabs.shifting.persistence.sqlite.entity;

import io.github.shiftinglabs.shifting.core.discussion.ReviewFixApproval;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.Optional;

@Entity
@Table(name = "review_fix_approval", indexes = @Index(name = "idx_review_fix_approval_task", columnList = "task_id, approved"))
public class ReviewFixApprovalEntity
{
    @Id
    private String id;

    @Column(name = "task_id", nullable = false)
    private String taskId;

    @Column(nullable = false)
    private String repo;

    @Column(nullable = false)
    private int number;

    @Column(name = "comment_id", nullable = false)
    private long commentId;

    @Column(nullable = false)
    private String reviewer;

    @Column(nullable = false)
    private String fingerprint;

    @Column(name = "requested_at", nullable = false)
    private Instant requestedAt;

    private Boolean approved;

    @Column(name = "decided_at")
    private Instant decidedAt;

    protected ReviewFixApprovalEntity() {}

    public ReviewFixApprovalEntity(ReviewFixApproval approval)
    {
        id = approval.id();
        taskId = approval.taskId();
        repo = approval.repo();
        number = approval.number();
        commentId = approval.commentId();
        reviewer = approval.reviewer();
        fingerprint = approval.fingerprint();
        requestedAt = approval.requestedAt();
        approved = approval.approved().orElse(null);
        decidedAt = approval.decidedAt().orElse(null);
    }

    public ReviewFixApproval toDomain()
    {
        return new ReviewFixApproval(taskId, repo, number, commentId, reviewer, fingerprint, requestedAt, Optional.ofNullable(approved), Optional.ofNullable(decidedAt));
    }
}
