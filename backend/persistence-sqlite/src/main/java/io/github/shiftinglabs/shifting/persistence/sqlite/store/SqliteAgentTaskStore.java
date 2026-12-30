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
import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskNotFoundException;
import io.github.shiftinglabs.shifting.agent.core.CleanupState;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.core.domain.CompanionSourceDeletion;
import io.github.shiftinglabs.shifting.core.domain.DecisionEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.AgentTaskEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.AgentTurnEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.IssueTaskEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.JiraIssueTaskEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.AgentApprovalJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.AgentEventOutboxJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.AgentInputDeliveryJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.AgentProcessLaunchJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.AgentQueuedInputJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.AgentTaskJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.AgentTurnJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.BranchRebaseJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.LocalReviewThreadJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.RecentTextJpaRepository;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.RecentTouchJpaRepository;
import jakarta.persistence.EntityManager;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static io.github.shiftinglabs.shifting.persistence.sqlite.store.StoreWrites.AGENT;
import static java.util.Objects.requireNonNull;

@Repository
@Transactional(readOnly = true)
public class SqliteAgentTaskStore
        implements AgentTaskStore
{
    private static final List<TaskState> TERMINAL_STATES = ImmutableList.of(TaskState.COMPLETED, TaskState.FAILED);
    // These policies have a separate durable workflow row that must reach FINISHED before removal.
    private static final List<AgentPermissionPolicy> WORKFLOW_POLICIES = ImmutableList.of(AgentPermissionPolicy.CI_AUTOFIX, AgentPermissionPolicy.CHERRY_PICK);

    private final AgentTaskJpaRepository repository;
    private final AgentTurnJpaRepository turns;
    private final AgentApprovalJpaRepository approvals;
    private final AgentQueuedInputJpaRepository queue;
    private final AgentInputDeliveryJpaRepository deliveries;
    private final AgentEventOutboxJpaRepository outbox;
    private final AgentProcessLaunchJpaRepository launches;
    private final BranchRebaseJpaRepository rebases;
    private final RecentTouchJpaRepository recentTouches;
    private final RecentTextJpaRepository recentTexts;
    private final LocalReviewThreadJpaRepository reviewThreads;
    private final EntityManager entities;
    private final SqliteCompanionSources sources;

    public SqliteAgentTaskStore(
            AgentTaskJpaRepository repository,
            AgentTurnJpaRepository turns,
            AgentApprovalJpaRepository approvals,
            AgentQueuedInputJpaRepository queue,
            AgentInputDeliveryJpaRepository deliveries,
            AgentEventOutboxJpaRepository outbox,
            AgentProcessLaunchJpaRepository launches,
            BranchRebaseJpaRepository rebases,
            RecentTouchJpaRepository recentTouches,
            RecentTextJpaRepository recentTexts,
            LocalReviewThreadJpaRepository reviewThreads,
            EntityManager entities,
            SqliteCompanionSources sources)
    {
        this.repository = requireNonNull(repository, "repository is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.approvals = requireNonNull(approvals, "approvals is null");
        this.queue = requireNonNull(queue, "queue is null");
        this.deliveries = requireNonNull(deliveries, "deliveries is null");
        this.outbox = requireNonNull(outbox, "outbox is null");
        this.launches = requireNonNull(launches, "launches is null");
        this.rebases = requireNonNull(rebases, "rebases is null");
        this.recentTouches = requireNonNull(recentTouches, "recentTouches is null");
        this.recentTexts = requireNonNull(recentTexts, "recentTexts is null");
        this.reviewThreads = requireNonNull(reviewThreads, "reviewThreads is null");
        this.entities = requireNonNull(entities, "entities is null");
        this.sources = requireNonNull(sources, "sources is null");
    }

    @Override
    @Transactional
    public void insert(AgentTask task)
    {
        requireNonNull(task, "task is null");
        StoreWrites.insert(repository, task.id().toString(), "Task", () -> AgentTaskEntity.fromDomain(task), AGENT);
    }

    @Override
    public Optional<AgentTask> find(TaskId taskId)
    {
        requireNonNull(taskId, "taskId is null");
        return repository.findById(taskId.toString()).map(AgentTaskEntity::toDomain);
    }

    @Override
    @Transactional
    public AgentTask update(AgentTask task)
    {
        requireNonNull(task, "task is null");
        return StoreWrites.update(
                repository, task.id().toString(), "Task", task.version(), AgentTaskEntity::getVersion, entity -> entity.updateFrom(task),
                () -> new AgentTaskNotFoundException(task.id()), AGENT)
                .toDomain();
    }

    @Override
    @Transactional
    public void markPrivate(TaskId taskId)
    {
        repository.markPrivate(taskId.toString());
    }

    @Override
    public boolean markedPrivate(TaskId taskId)
    {
        return repository.existsByIdAndHoldsPrivateTrue(taskId.toString());
    }

    @Override
    public List<AgentTask> listRecent(int limit)
    {
        checkLimit(limit);
        return repository.findAllByOrderByUpdatedAtDesc(PageRequest.of(0, limit)).stream()
                .map(AgentTaskEntity::toDomain)
                .collect(toImmutableList());
    }

    @Override
    public List<AgentTask> listRecentInteractive(String workspaceId, int limit)
    {
        requireNonNull(workspaceId, "workspaceId is null");
        checkText(workspaceId, "workspaceId");
        checkLimit(limit);
        return repository.findByWorkspaceIdAndInteractiveTrueOrderByUpdatedAtDesc(workspaceId, PageRequest.of(0, limit)).stream()
                .map(AgentTaskEntity::toDomain)
                .collect(toImmutableList());
    }

    @Override
    public List<AgentTask> listByWorkspace(String workspaceId)
    {
        requireNonNull(workspaceId, "workspaceId is null");
        checkText(workspaceId, "workspaceId");
        return repository.findByWorkspaceIdOrderByCreatedAtAsc(workspaceId).stream()
                .map(AgentTaskEntity::toDomain)
                .collect(toImmutableList());
    }

    @Override
    public Set<String> findIdsByGeneratedBranch(String workspaceId, String branch)
    {
        return repository.findIdsByGeneratedBranch(workspaceId, branch);
    }

    @Override
    public List<AgentTask> listLive()
    {
        return repository.findByStateNotInOrderByCreatedAtAsc(TERMINAL_STATES).stream()
                .map(AgentTaskEntity::toDomain)
                .collect(toImmutableList());
    }

    @Override
    public List<AgentTask> listPendingWorktreeCleanup(AgentPermissionPolicy permissionPolicy, Instant retryBefore)
    {
        requireNonNull(permissionPolicy, "permissionPolicy is null");
        requireNonNull(retryBefore, "retryBefore is null");
        return repository.findPendingWorktreeCleanup(TERMINAL_STATES, permissionPolicy, CleanupState.DELETED, retryBefore).stream()
                .map(AgentTaskEntity::toDomain)
                .collect(toImmutableList());
    }

    @Override
    public List<AgentTask> listCleanupDue(Instant now, Instant retryBefore, int limit)
    {
        requireNonNull(now, "now is null");
        requireNonNull(retryBefore, "retryBefore is null");
        checkLimit(limit);
        return repository.findCleanupDue(TERMINAL_STATES, CleanupState.DELETED, CleanupState.RETRY_PENDING, WORKFLOW_POLICIES, now, retryBefore, PageRequest.of(0, limit)).stream()
                .map(AgentTaskEntity::toDomain)
                .collect(toImmutableList());
    }

    @Override
    public List<AgentTask> listArchiveDue(Instant completedBefore, int limit)
    {
        requireNonNull(completedBefore, "completedBefore is null");
        checkLimit(limit);
        return repository.findArchiveDue(TaskState.COMPLETED, completedBefore, PageRequest.of(0, limit)).stream()
                .map(AgentTaskEntity::toDomain)
                .collect(toImmutableList());
    }

    @Override
    @Transactional(readOnly = true)
    public void requireDeletable(TaskId taskId)
    {
        requireNonNull(taskId, "taskId is null");
        if (rebases.existsByAgentTaskIdAndTerminalAtIsNull(taskId.toString())) {
            throw new AgentConflictException("Task has an active branch rebase: " + taskId);
        }
    }

    @Override
    @Transactional
    public void delete(TaskId taskId)
    {
        requireDeletable(taskId);
        String id = taskId.toString();
        repository.findById(id).ifPresent(task -> sources.record(CompanionSourceDeletion.Kind.TASK, id, task.toDomain().workspaceId()));
        rebases.deleteByAgentTaskId(id);
        recentTouches.deleteByItemKey("task:" + id);
        recentTexts.deleteByItemKey("task:" + id);
        // The activity ledger copied the first line of the message or the task's title. Its keys are the action, the item and the day.
        entities.createQuery("DELETE FROM ActivityEntity row WHERE row.id LIKE :lines").setParameter("lines", "%:task:" + id + "@%").executeUpdate();
        reviewThreads.deleteByTaskId(id);
        // A development task's local runs go with it; an Agent review's runs outlive its task, like the review's other records.
        entities.createQuery("DELETE FROM LocalRunOutputEntity output WHERE output.id IN (SELECT run.id FROM LocalRunEntity run WHERE run.taskId = :taskId)"
                        + " AND NOT EXISTS (SELECT review FROM AgentReviewEntity review WHERE review.taskId = :taskId)")
                .setParameter("taskId", id).executeUpdate();
        entities.createQuery("DELETE FROM LocalRunEntity run WHERE run.taskId = :taskId AND NOT EXISTS (SELECT review FROM AgentReviewEntity review WHERE review.taskId = :taskId)")
                .setParameter("taskId", id).executeUpdate();
        entities.createQuery("DELETE FROM PullRequestTaskEntity row WHERE row.id = :taskId").setParameter("taskId", id).executeUpdate();
        entities.createQuery("DELETE FROM PullRequestReplacementEntity row WHERE row.id = :taskId").setParameter("taskId", id).executeUpdate();
        // What stays in the history of its pull request was saved before this. Then what the task came from and worked on stays, too, and which
        // sites it had something of, but not what its agent read. The sites also stay for a memory that it saved, which goes no further than they
        // may. Otherwise nothing stays, not even what Home saved.
        boolean kept = entities.createQuery("SELECT COUNT(row) FROM DecisionEventEntity row WHERE row.eventId = :worked", Long.class)
                .setParameter("worked", DecisionEvent.workedOn(id)).getSingleResult() > 0;
        if (!kept) {
            entities.createQuery("DELETE FROM DecisionEventEntity row WHERE row.taskId = :taskId").setParameter("taskId", id).executeUpdate();
            // A step belongs to its pull request. What was planned for one that never came goes, and so do the words that the task sent meanwhile.
            entities.createQuery("DELETE FROM PullRequestStepEntity row WHERE row.taskId = :taskId AND row.pullRequest IS NULL").setParameter("taskId", id).executeUpdate();
        }
        boolean remembered = entities.createQuery("SELECT COUNT(row) FROM MemoryEntity row WHERE row.originTaskId = :taskId", Long.class)
                .setParameter("taskId", id).getSingleResult() > 0;
        entities.createQuery("DELETE FROM WorkLinkEntity row WHERE (row.fromItem = :task OR row.toItem = :task)"
                        + (kept || remembered ? " AND row.kind NOT IN ('CAME_FROM', 'WORKS_ON', 'TOLD')" : ""))
                .setParameter("task", WorkLink.task(id)).executeUpdate();
        // A private talk about one of its answers begins with the conversation up to there.
        entities.createQuery("DELETE FROM TaskDiscussionEntity row WHERE row.taskId = :taskId").setParameter("taskId", id).executeUpdate();
        entities.createQuery("DELETE FROM TalkShareEntity row WHERE row.taskId = :taskId").setParameter("taskId", id).executeUpdate();
        entities.createQuery("DELETE FROM TurnSnapshotEntity row WHERE row.taskId = :taskId").setParameter("taskId", id).executeUpdate();
        // The Assistant's summary of an answer retells it, and Home kept the words of a start.
        entities.createQuery("DELETE FROM AssistantAssessmentEntity row WHERE row.taskId = :taskId").setParameter("taskId", id).executeUpdate();
        entities.createQuery("DELETE FROM HomeTaskStartEntity row WHERE row.taskId = :taskId").setParameter("taskId", id).executeUpdate();
        IssueTaskEntity issue = entities.find(IssueTaskEntity.class, id);
        JiraIssueTaskEntity ticket = entities.find(JiraIssueTaskEntity.class, id);
        entities.createQuery("DELETE FROM IssueTaskEntity row WHERE row.id = :taskId").setParameter("taskId", id).executeUpdate();
        entities.createQuery("DELETE FROM JiraIssueTaskEntity row WHERE row.id = :taskId").setParameter("taskId", id).executeUpdate();
        // The attempt before it is the last one of the issue or ticket again.
        if (issue != null && issue.current()) {
            entities.createQuery("SELECT row FROM IssueTaskEntity row WHERE row.host = :host AND row.issueId = :issue AND row.id <> :taskId ORDER BY row.createdAt DESC",
                            IssueTaskEntity.class)
                    .setParameter("host", issue.toDomain().source().host()).setParameter("issue", issue.toDomain().source().issueId()).setParameter("taskId", id)
                    .setMaxResults(1).getResultList().forEach(IssueTaskEntity::restore);
        }
        if (ticket != null && ticket.current()) {
            entities.createQuery("SELECT row FROM JiraIssueTaskEntity row WHERE row.cloudId = :cloud AND row.issueId = :issue AND row.id <> :taskId ORDER BY row.createdAt DESC",
                            JiraIssueTaskEntity.class)
                    .setParameter("cloud", ticket.toDomain().source().cloudId()).setParameter("issue", ticket.toDomain().source().issueId()).setParameter("taskId", id)
                    .setMaxResults(1).getResultList().stream().filter(JiraIssueTaskEntity::followed).forEach(JiraIssueTaskEntity::restore);
        }
        entities.createQuery("DELETE FROM ReviewFixReplyEntity row WHERE row.taskId = :taskId").setParameter("taskId", id).executeUpdate();
        entities.createQuery("DELETE FROM ReviewFixApprovalEntity row WHERE row.taskId = :taskId").setParameter("taskId", id).executeUpdate();
        entities.createQuery("DELETE FROM AutoMergeEntity row WHERE row.id = :taskId").setParameter("taskId", id).executeUpdate();
        entities.createQuery("DELETE FROM TaskScreenTimeEntity row WHERE row.taskId = :taskId").setParameter("taskId", id).executeUpdate();
        // A launch names its owner, the task or one of its turns; nothing else ties it to the task.
        List<String> owners = Stream.concat(Stream.of(id), turns.findByTaskIdOrderByCreatedAtAsc(id).stream().map(AgentTurnEntity::getId))
                .collect(toImmutableList());
        launches.deleteByOwnerIdIn(owners);
        approvals.deleteByTaskId(id);
        queue.deleteByTaskId(id);
        deliveries.deleteByTaskId(id);
        outbox.deleteByTaskId(id);
        turns.deleteByTaskId(id);
        repository.deleteById(id);
        // Flushed here so a caller inside a wider transaction sees the row gone, as the bulk deletes above already are.
        repository.flush();
    }

    private static void checkLimit(int limit)
    {
        checkArgument(limit > 0, "limit must be positive");
    }
}
