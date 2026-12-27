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
package io.github.shiftinglabs.shifting.app.workspace;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import com.google.common.collect.Multimaps;
import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.QueuedInputStore;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRows;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickExecution;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickExecution.Delivery;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickItem.Disposition;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickItem.PullRequestRefView;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickItem.Result;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.PullRequestTask;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestTaskStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.WORKS_ON;
import static java.util.Comparator.comparingInt;
import static java.util.Comparator.naturalOrder;
import static java.util.Objects.requireNonNull;
import static java.util.function.Function.identity;

/**
 * Which pull requests an interactive task has, by its assignment or else its branches, and which tasks a pull request has, by saved links,
 * assignments and branch names together. The surfaces that act on a task's worktree for one pull request ask for the one it owns or links.
 */
@Component
public class TaskPullRequestOwnership
{
    private static final Logger log = LoggerFactory.getLogger(TaskPullRequestOwnership.class);
    private static final int TITLE = 200;
    /** A range can bring over hundreds of pull requests, and a page shows each of them. */
    private static final int BROUGHT_OVER = 20;

    private final WorkspaceStore workspaces;
    private final PullRequestTaskStore assignments;
    private final PullRequestStore pullRequests;
    private final PullRequestRows rows;
    private final ManagedWorktreeService worktrees;
    private final AgentTaskStore tasks;
    private final WorkLinkStore links;
    private final HostingIdentityStore identities;
    private final AgentTurnStore turns;
    private final QueuedInputStore queue;
    private final PullRequestStepStore steps;
    private final Clock clock;

    public TaskPullRequestOwnership(WorkspaceStore workspaces, PullRequestTaskStore assignments, PullRequestStore pullRequests, ManagedWorktreeService worktrees,
            AgentTaskStore tasks, WorkLinkStore links, HostingIdentityStore identities, AgentTurnStore turns, QueuedInputStore queue, PullRequestStepStore steps, Clock clock)
    {
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.assignments = requireNonNull(assignments, "assignments is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.rows = new PullRequestRows(pullRequests, workspaces);
        this.worktrees = requireNonNull(worktrees, "worktrees is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.links = requireNonNull(links, "links is null");
        this.identities = requireNonNull(identities, "identities is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.queue = requireNonNull(queue, "queue is null");
        this.steps = requireNonNull(steps, "steps is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /**
     * The pull request is in the task workspace's monitored repository and is either assigned to the task, or stored with the task's
     * generated branch or its worktree's current branch as its head branch. A current-branch match must be the user's own pull
     * request: a renamed branch can share a common name, such as {@code patch-1}, with another author's fork.
     *
     * @param open whether the pull request must also be open
     * @throws AgentConflictException when the task has no worktree whose branches could match
     */
    public boolean owns(AgentTask task, String repo, int number, boolean open)
    {
        if (task.workspaceId().flatMap(workspaces::findById).filter(workspace -> workspace.monitoredRepository().fullName().equalsIgnoreCase(repo)).isEmpty()) {
            return false;
        }
        if (assigned(task).filter(assigned -> assigned.number() == number).isPresent()) {
            return !open || find(task.workspaceId().orElseThrow(), number).filter(TaskPullRequestOwnership::isOpen).isPresent();
        }
        TaskWorktree worktree = task.taskWorktree().orElseThrow(() -> new AgentConflictException("Task worktree is unavailable"));
        // The agent may have renamed the branch; the current branch is read only when the generated one does not match.
        return headBranchOf(worktree.workspaceId(), repo, number, worktree.generatedBranch(), open, false)
                || worktrees.currentBranch(worktree).filter(branch -> headBranchOf(worktree.workspaceId(), repo, number, branch, open, true)).isPresent();
    }

    /**
     * The assigned pull request, else the stored rows on the generated branch and on the worktree's current branch (that one only
     * when {@code AUTHORED}), newest number first. What runs, waits or ends by a task's pull request asks this, so no saved link is in it.
     */
    public List<PullRequest> pullRequests(AgentTask task)
    {
        return assignedPullRequests(task).orElseGet(() -> branchPullRequests(task));
    }

    /** {@link #pullRequests} as a page lists them: once the work is over, the saved links stand in for a branch that was renamed or is gone. */
    public List<PullRequest> listed(AgentTask task)
    {
        List<PullRequest> owned = pullRequests(task);
        return !owned.isEmpty() || !over(task) ? owned : worksOn(task).stream().flatMap(Optional::stream)
                .sorted(comparingInt(PullRequest::number).reversed()).collect(toImmutableList());
    }

    /**
     * Whether the task's work is over, so that the next task can start: it has ended, or every pull request it works on has merged or closed and
     * nothing of it runs, waits or is queued. Lists ask this for each task they name, so it reads saved rows alone, never the worktree.
     */
    public boolean over(AgentTask task)
    {
        if (task.state().terminal()) {
            return true;
        }
        List<Optional<PullRequest>> worksOn = worksOn(task);
        // One that is not stored may still be open.
        return worksOn.stream().allMatch(Optional::isPresent) && allEnded(worksOn.stream().flatMap(Optional::stream).collect(toImmutableList())).isPresent()
                && task.worktreeMutationClaim().isEmpty() && !task.developmentContinuationUnfinished() && !task.developmentDeliveryPending()
                && turns.findActive(task.id()).isEmpty() && queue.pending(task.id(), 1).isEmpty();
    }

    /**
     * The id of the task that a button starts, computed from what it starts, so that a click repeated after an unknown outcome finds the task it
     * began. A deleted task's is not used again when it is {@link #spent}.
     *
     * @param current whether a task that exists still belongs to what is started; one that was unlinked from it keeps its id, too
     */
    public TaskId startedId(String seed, Predicate<TaskId> current)
    {
        TaskId id = new TaskId(stableId(seed));
        return spent(id) || tasks.find(id).isPresent() && !current.test(id) ? startedId(seed + "\nafter " + id, current) : id;
    }

    /**
     * Whether a task was deleted and something of it stayed, such as its messages in the history of its pull request. That is saved under its id,
     * so another task gets another one.
     */
    public boolean spent(TaskId taskId)
    {
        return tasks.find(taskId).isEmpty() && !links.from(WorkLink.task(taskId.toString())).isEmpty();
    }

    /** {@link #over(AgentTask)} for a task by its id; one that is gone is not. */
    public boolean over(String taskId)
    {
        return tasks.find(TaskId.valueOf(taskId)).filter(this::over).isPresent();
    }

    /** The row of each pull request a saved link or the assignment ties the task to; empty for one that is not stored. */
    private List<Optional<PullRequest>> worksOn(AgentTask task)
    {
        return Stream.concat(
                links.from(WorkLink.task(task.id().toString())).stream().filter(link -> link.kind() == WORKS_ON).map(link -> stored(link.to())),
                assigned(task).stream().map(assigned -> find(assigned.workspaceId(), assigned.number()))).collect(toImmutableList());
    }

    /** The task's assignment, while its workspace still watches that repository: a fork and its upstream use the same numbers. */
    private Optional<PullRequestTask> assigned(AgentTask task)
    {
        return assignments.findByTaskId(task.id().toString()).filter(assigned -> names(assigned.workspaceId(), assigned.repo()));
    }

    /** Every interactive task that works or worked on the workspace's pull request. */
    public Set<String> taskIds(String workspaceId, int number)
    {
        ImmutableSet.Builder<String> found = ImmutableSet.builder();
        key(workspaceId, number).ifPresent(key -> links.to(key).stream()
                .filter(link -> link.kind() == WORKS_ON)
                .flatMap(link -> WorkLink.taskId(link.from()).stream())
                .forEach(found::add));
        assignedTasks(workspaceId, number).forEach(found::add);
        find(workspaceId, number).map(PullRequest::headRef).ifPresent(branch -> found.addAll(tasks.findIdsByGeneratedBranch(workspaceId, branch)));
        return found.build();
    }

    /**
     * The tasks whose work the pull request is, deleted ones too, for what goes on to the next task. Anyone can give a pull request the name of a
     * task's branch, so where it is not the user's own only a task that the user put on it counts.
     */
    public Set<String> makers(String workspaceId, int number)
    {
        return find(workspaceId, number).filter(pr -> pr.origin() == PullRequest.Origin.AUTHORED).isPresent() ? taskIds(workspaceId, number)
                : assignedTasks(workspaceId, number).collect(toImmutableSet());
    }

    private Stream<String> assignedTasks(String workspaceId, int number)
    {
        return assignments.findAll(workspaceId, number).stream().filter(assigned -> names(workspaceId, assigned.repo())).map(PullRequestTask::taskId);
    }

    /**
     * Whether a saved path names the workspace's repository: as it is called today, or as it was before it was renamed. A path that is
     * another repository's is neither: a fork can switch between its own pull requests and its upstream's, which use the same numbers.
     */
    public boolean names(String workspaceId, String path)
    {
        return workspaces.findById(workspaceId).filter(workspace -> workspace.monitoredRepository().fullName().equalsIgnoreCase(path)
                || identities.findRepositories(workspace.server(), path).isEmpty()).isPresent();
    }

    /** The key saved links name the workspace's pull request by. */
    public Optional<String> key(String workspaceId, int number)
    {
        return workspaces.findHostingRepositoryId(workspaceId).map(repository -> WorkLink.pullRequest(repository, number));
    }

    /** The pull request the task was started from. An assigned one that is newer than the task is the task's own. */
    public Optional<WorkLink> startedFrom(AgentTask task)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        return assigned(task).flatMap(assigned -> find(workspaceId, assigned.number()))
                .filter(pr -> !pr.createdAt().isAfter(task.createdAt()))
                .flatMap(pr -> link(WorkLink.task(task.id().toString()), CAME_FROM, workspaceId, workspaceId, pr.number(), task.createdAt()));
    }

    /**
     * Saves the pull requests a refresh found for the task, so its history keeps them when a branch is renamed or the worktree goes. The
     * worktree may be on a branch just for a look, so one that is neither assigned nor on the task's generated branch is saved only when it is
     * newer than the task and no other task has it. One the user opened elsewhere meanwhile cannot be told from the task's own.
     */
    public void found(AgentTask task, List<PullRequest> owned)
    {
        own(task, owned).forEach(links::save);
    }

    /** The pull requests the task works or worked on: those that are saved, and those that a refresh would find for it now. */
    public List<WorkLink> workLinks(AgentTask task)
    {
        Stream<WorkLink> saved = links.from(WorkLink.task(task.id().toString())).stream().filter(link -> link.kind() == WORKS_ON);
        return Stream.concat(saved, own(task, pullRequests(task))).collect(toImmutableMap(WorkLink::to, identity(), (first, _) -> first)).values().asList();
    }

    private Stream<WorkLink> own(AgentTask task, List<PullRequest> owned)
    {
        Optional<Integer> assigned = assigned(task).map(PullRequestTask::number);
        // A task that was started from a pull request may have opened another one since.
        return Stream.concat(owned.stream(), assigned.isPresent() ? branchPullRequests(task).stream() : Stream.empty())
                .filter(pr -> assigned.filter(number -> number == pr.number()).isPresent() || madeBy(task, pr))
                .flatMap(pr -> workLink(task.id().toString(), task.workspaceId().orElseThrow(), pr.number()).stream());
    }

    /** Whether a pull request on one of the task's branches is its work, and not one that its checkout only looks at. */
    private boolean madeBy(AgentTask task, PullRequest pr)
    {
        return pr.headRef() != null && task.taskWorktree().filter(worktree -> worktree.generatedBranch().equals(pr.headRef())).isPresent()
                || pr.createdAt().isAfter(task.createdAt()) && taskIds(task.workspaceId().orElseThrow(), pr.number()).stream().allMatch(task.id().toString()::equals);
    }

    /** Saves that Shifting opened the pull request for the task, or delivered to it. */
    public void opened(AgentTask task, int number)
    {
        worksOn(task.id().toString(), task.workspaceId().orElseThrow(), number);
    }

    /**
     * Saves that a pull request took another's place, so every task of that one is one of this too, with the task that moved it. What was planned
     * for that one is planned for this one.
     */
    public void replaced(Optional<AgentTask> mover, String workspaceId, int previous, int replacement)
    {
        mover.ifPresent(task -> worksOn(task.id().toString(), workspaceId, previous));
        taskIds(workspaceId, previous).forEach(id -> worksOn(id, workspaceId, replacement));
        cameFrom(workspaceId, replacement, workspaceId, previous);
        key(workspaceId, previous).ifPresent(from -> key(workspaceId, replacement).ifPresent(to -> steps.move(from, to)));
    }

    /** Saves that a pull request goes on from another one, such as a backport's from the one it brings over from another workspace. */
    public void cameFrom(String workspaceId, int number, String sourceWorkspaceId, int source)
    {
        key(workspaceId, number).flatMap(key -> link(key, CAME_FROM, workspaceId, sourceWorkspaceId, source, clock.instant())).ifPresent(links::save);
    }

    /**
     * Saves which pull requests the one that a cherry-pick opened brings over. No workspace need watch their repository. The new one is open by now, so
     * a failure here is not the caller's.
     */
    public void broughtOver(CherryPickExecution execution)
    {
        try {
            String workspaceId = execution.workspace().workspaceId();
            List<HostingRepository> source = workspaces.findById(workspaceId).flatMap(workspace -> execution.workspace().sourceRepository()
                    .map(repository -> identities.findRepositories(workspace.server(), repository.fullName()))).orElse(ImmutableList.of());
            // Of two that had the name nobody can tell which one it was.
            if (source.size() == 1) {
                execution.delivery().flatMap(Delivery::pullRequestNumber).flatMap(number -> key(workspaceId, number))
                        .ifPresent(key -> broughtOver(key, execution, source.getFirst()).forEach(links::save));
            }
        }
        catch (RuntimeException failure) {
            log.warn("What the cherry-pick {} brings over is not saved", execution.id(), failure);
        }
    }

    private Stream<WorkLink> broughtOver(String key, CherryPickExecution execution, HostingRepository source)
    {
        return execution.items().stream().filter(item -> item.disposition() == Disposition.TO_CHERRY_PICK && item.result() != Result.EMPTY_SKIPPED)
                .flatMap(item -> item.pullRequest().stream()).collect(toImmutableMap(PullRequestRefView::number, identity(), (first, _) -> first)).values().stream()
                .limit(BROUGHT_OVER).map(pull -> {
                    String title = pullRequests.findByHostingRepository(source.id(), pull.number()).map(PullRequest::title).orElse(pull.title());
                    return new WorkLink(key, CAME_FROM, WorkLink.pullRequest(source.id(), pull.number()), execution.workspace().workspaceId(), execution.createdAt(),
                            clip(source.fullPath() + "#" + pull.number() + " " + title, TITLE), Optional.of(pull.url()));
                });
    }

    /**
     * Saves that a new task goes on from the workspace's pull request, which the box it was sent from names. Any other name is left out, since a
     * fork and its upstream use the same numbers. {@link #names} is for saved paths: it takes one that nobody knows for an earlier name.
     */
    public void cameFrom(TaskId task, String workspaceId, String repo, int number)
    {
        origin(task, workspaceId, workspaceId, repo, number).ifPresent(links::save);
    }

    /** That link alone, also from a pull request of another workspace. */
    public Optional<WorkLink> origin(TaskId task, String workspaceId, String sourceWorkspaceId, String repo, int number)
    {
        return find(sourceWorkspaceId, number)
                .filter(pr -> pr.repo().equalsIgnoreCase(repo) || repository(sourceWorkspaceId).fullName().equalsIgnoreCase(repo))
                .flatMap(pr -> link(WorkLink.task(task.toString()), CAME_FROM, workspaceId, sourceWorkspaceId, pr.number(), clock.instant()));
    }

    private void worksOn(String taskId, String workspaceId, int number)
    {
        workLink(taskId, workspaceId, number).ifPresent(links::save);
    }

    private Optional<WorkLink> workLink(String taskId, String workspaceId, int number)
    {
        return link(WorkLink.task(taskId), WORKS_ON, workspaceId, workspaceId, number, clock.instant());
    }

    /** A link from something in {@code ownerId} to a pull request, with its title once Shifting has it; none when the workspace has no repository. */
    private Optional<WorkLink> link(String from, WorkLink.Kind kind, String ownerId, String workspaceId, int number, Instant at)
    {
        return workspaces.findById(workspaceId).flatMap(workspace -> key(workspaceId, number).map(key -> {
            String repository = workspace.monitoredRepository().fullName();
            String title = repository + "#" + number + rows.find(workspace, number).map(pr -> " " + pr.title()).orElse("");
            HostingServer server = workspace.server();
            return new WorkLink(from, kind, key, ownerId, at, clip(title, TITLE), Optional.of(server.provider().pullRequestUrl(server.webBaseUrl(), repository,
                    number).toString()));
        }));
    }

    /** The pull request the task links: the assigned one, else the newest live one on the generated branch, never a saved link's. What the task response names. */
    public Optional<PullRequest> linkedPullRequest(AgentTask task)
    {
        return assignedPullRequests(task).flatMap(assigned -> assigned.stream().findFirst())
                .or(() -> task.taskWorktree().flatMap(worktree -> workspaces.findById(worktree.workspaceId())
                        .flatMap(workspace -> newestLive(byHead(worktree.workspaceId(), workspace.monitoredRepository().fullName(), worktree.generatedBranch())))));
    }

    /**
     * The task's own pull request, for what is done once it opens or merges: the assigned one, else the newest live one that the user opened for
     * its work, also from a branch that was renamed. Somebody else's with the name of its branch never is, as in {@link #makers}, nor is one that
     * its checkout only looks at, as in {@link #found}. An assigned one that is {@link #isAbandoned} gives way to one that the task opened since.
     */
    public Optional<PullRequest> ownPullRequest(AgentTask task)
    {
        Optional<PullRequest> assigned = assignedPullRequests(task).flatMap(pulls -> pulls.stream().findFirst());
        return assigned.filter(pr -> !isAbandoned(pr))
                .or(() -> newestLive(branchPullRequests(task).stream().filter(pr -> pr.origin() == PullRequest.Origin.AUTHORED && madeBy(task, pr)).collect(toImmutableList())))
                .or(() -> assigned);
    }

    /** Whether it closed without a merge, so that its task may go on with another one. */
    public static boolean isAbandoned(PullRequest pullRequest)
    {
        return "closed".equalsIgnoreCase(pullRequest.state()) && pullRequest.mergedAt() == null;
    }

    /** The same with those that the task worked on before, as far as they are stored: it may go on with another one after its first has merged. */
    public List<PullRequest> ownPullRequests(AgentTask task)
    {
        return Stream.concat(ownPullRequest(task).stream(), workLinks(task).stream().flatMap(link -> stored(link.to()).stream()))
                .collect(toImmutableMap(PullRequest::id, identity(), (first, _) -> first)).values().asList();
    }

    /** Assignments take priority; a missing cached PR falls back to the task's generated branch. */
    public Map<String, PullRequest> linkedPullRequests(String workspaceId, List<AgentTask> tasks)
    {
        Optional<Long> repositoryId = workspaces.findHostingRepositoryId(workspaceId);
        if (tasks.isEmpty() || repositoryId.isEmpty()) {
            return ImmutableMap.of();
        }
        Set<String> ids = tasks.stream().map(task -> task.id().toString()).collect(toImmutableSet());
        Map<String, PullRequestRef> assigned = assignments.findAssigned(workspaceId, ids);
        // As for a single task. Most of them name the same repository, so each path is looked up once.
        Set<String> watched = assigned.values().stream().map(PullRequestRef::repoFullName).distinct().filter(path -> names(workspaceId, path)).collect(toImmutableSet());
        Map<String, Integer> numbers = assigned.entrySet().stream().filter(entry -> watched.contains(entry.getValue().repoFullName()))
                .collect(toImmutableMap(Map.Entry::getKey, entry -> entry.getValue().number()));
        Map<Integer, PullRequest> byNumber = pullRequests.findByHostingRepository(repositoryId.orElseThrow(), ImmutableSet.copyOf(numbers.values()));
        Map<String, PullRequest> linked = new HashMap<>();
        numbers.forEach((taskId, number) -> Optional.ofNullable(byNumber.get(number)).ifPresent(pr -> linked.put(taskId, pr)));

        Map<String, String> branches = new HashMap<>();
        for (AgentTask task : tasks) {
            String id = task.id().toString();
            if (!linked.containsKey(id)) {
                task.taskWorktree().ifPresent(tree -> branches.put(id, tree.generatedBranch()));
            }
        }
        var byHead = Multimaps.index(pullRequests.findByHostingHeadRefs(repositoryId.orElseThrow(), ImmutableSet.copyOf(branches.values())), PullRequest::headRef);
        branches.forEach((id, branch) -> newestLive(byHead.get(branch)).ifPresent(pr -> linked.put(id, pr)));
        return ImmutableMap.copyOf(linked);
    }

    public Optional<List<PullRequest>> assignedPullRequests(AgentTask task)
    {
        return assigned(task).map(pr -> find(pr.workspaceId(), pr.number()).stream().collect(toImmutableList()));
    }

    public List<String> branches(TaskWorktree worktree)
    {
        return Stream.concat(Stream.of(worktree.generatedBranch()), worktrees.currentBranch(worktree).stream())
                .distinct()
                .collect(toImmutableList());
    }

    /** A task owns the physical fork; pull requests live in the workspace's monitored repository. */
    public RepoRef repository(String workspaceId)
    {
        return workspaces.findById(workspaceId)
                .orElseThrow(() -> WorkspaceException.notFound(workspaceId))
                .monitoredRepository();
    }

    /** A renamed branch can share a common name with another author's fork, so a current-branch match counts only for the user's own pull request. */
    private List<PullRequest> branchPullRequests(AgentTask task)
    {
        return task.taskWorktree().stream()
                .flatMap(worktree -> branches(worktree).stream()
                        .flatMap(branch -> byHead(worktree.workspaceId(), repository(worktree.workspaceId()).fullName(), branch).stream()
                                .filter(pr -> branch.equals(worktree.generatedBranch()) || pr.origin() == PullRequest.Origin.AUTHORED)))
                .sorted(comparingInt(PullRequest::number).reversed())
                .collect(toImmutableList());
    }

    public static boolean isOpen(PullRequest pullRequest)
    {
        return "open".equalsIgnoreCase(pullRequest.state());
    }

    /** When the last of the pull requests merged or closed; empty while one is open, or when there is none. */
    public static Optional<Instant> allEnded(List<PullRequest> pullRequests)
    {
        return pullRequests.stream().allMatch(TaskPullRequestOwnership::isEnded)
                ? pullRequests.stream().map(TaskPullRequestOwnership::endedAt).max(naturalOrder()) : Optional.empty();
    }

    public static boolean isEnded(PullRequest pullRequest)
    {
        return "merged".equalsIgnoreCase(pullRequest.state()) || "closed".equalsIgnoreCase(pullRequest.state());
    }

    private static Instant endedAt(PullRequest pullRequest)
    {
        return Optional.ofNullable(pullRequest.mergedAt()).or(() -> Optional.ofNullable(pullRequest.closedAt())).orElse(pullRequest.updatedAt());
    }

    /**
     * An open pull request is the one the task works on; without one, the merged one is what it delivered. A closed, unmerged
     * row is never linked. Within each state the newest number wins. Anyone can give a pull request the name of a task's branch, so beside
     * the user's own no other one counts.
     */
    static Optional<PullRequest> newestLive(List<PullRequest> pullRequests)
    {
        List<PullRequest> own = pullRequests.stream().filter(pr -> pr.origin() == PullRequest.Origin.AUTHORED).collect(toImmutableList());
        List<PullRequest> rows = own.isEmpty() ? pullRequests : own;
        Comparator<PullRequest> newest = comparingInt(PullRequest::number);
        return rows.stream().filter(pr -> !"merged".equals(pr.state()) && !"closed".equals(pr.state())).max(newest)
                .or(() -> rows.stream().filter(pr -> "merged".equals(pr.state())).max(newest));
    }

    /** The row of the pull request a saved link names. */
    private Optional<PullRequest> stored(String key)
    {
        return WorkLink.repositoryId(key).flatMap(repository -> pullRequests.findByHostingRepository(repository, WorkLink.pullRequestNumber(key).orElseThrow()));
    }

    private Optional<PullRequest> find(String workspaceId, int number)
    {
        return workspaces.findById(workspaceId).flatMap(workspace -> rows.find(workspace, number));
    }

    private List<PullRequest> byHead(String workspaceId, String repo, String branch)
    {
        return workspaces.findById(workspaceId).map(workspace -> rows.findByHead(workspace, branch))
                .orElseGet(() -> pullRequests.findByHeadRef(repo, branch));
    }

    private boolean headBranchOf(String workspaceId, String repo, int number, String branch, boolean open, boolean authored)
    {
        return byHead(workspaceId, repo, branch).stream()
                .anyMatch(pr -> pr.number() == number && (!open || isOpen(pr)) && (!authored || pr.origin() == PullRequest.Origin.AUTHORED));
    }
}
