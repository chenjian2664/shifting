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
package io.github.shiftinglabs.shifting.app.workitem;

import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentUnitOfWork;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.PullRequestIdentity;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemContextLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink.PullRequestUpdates;
import io.github.shiftinglabs.shifting.core.store.EpicStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Predicate;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.base.Preconditions.checkState;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.workspace.WorkspaceException.requireWorkspace;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static java.util.Comparator.naturalOrder;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

@Service
public class WorkItemService
{
    /** History markers of the close rule: the rule set, and receipts of a close done, failed or put off. */
    static final String CLOSE_RULE = "CLOSE_RULE";
    /** What the id of the event begins with when an agent settled it on the user's words, before the turn. The event has the time of those words. */
    public static final String IN_TURN = "turn:";
    /** What follows the turn there when the user wants to be asked. */
    private static final String ASKED = ":ask:";
    public static final String CLOSED = "closed:";
    /** How the word of a close ends that found a ticket done, so that Shifting did nothing to it. */
    public static final String ALREADY_DONE = " is already done";
    static final String CLOSE_FAILED = "close-failed:";
    static final String CLOSE_DISMISSED = "close-dismissed:";
    /** Names the event that began an attempt by its task, so the work knows its newest one. */
    private static final String ATTEMPT = "attempt:";
    /** Work that was over goes on. */
    private static final String REOPEN = WorkItemCommand.Action.REOPEN.name();
    /** What the events that a start saves besides are called, each with the task. */
    private static final String AGAIN = "again:";
    private static final String START = "start:";
    /** A merge finished the work. */
    private static final String DELIVERED = "DELIVERED";
    private static final String MERGED = "merged:";
    private static final String UNMERGED = "unmerged:";
    /** What the user says of the end of the work, or of its issue or ticket then. */
    private static final Set<String> SAID_OF_THE_END = ImmutableSet.of(WorkItemCommand.Action.ACCEPT.name(), WorkItemCommand.Action.FINISH.name(), CLOSE_RULE);
    /** What the event is called with which the comments that a task's start chose were taken back. */
    private static final String UNCOMMENTED = "uncommented:";
    /** What became of a comment: it is there, it surely is not, or nobody knows. */
    public static final String POSTED = ":posted";
    public static final String NOT_POSTED = ":failed";
    public static final String UNCONFIRMED = ":unconfirmed";

    private final WorkItemStore items;
    private final WorkspaceStore workspaces;
    private final GoalReferenceReader references;
    private final EpicSources epics;
    private final EpicStore epicRecords;
    private final AgentTaskStore tasks;
    private final AgentUnitOfWork unitOfWork;
    private final Clock clock;

    /** What the latest starts changed, by their tasks, for one that the user stops. */
    private final Cache<String, Attempted> attempted = CacheBuilder.newBuilder().maximumSize(100).build();

    /**
     * @param before the work as the start found it, or made it
     * @param made whether the start made it
     * @param after the work as the start left it
     */
    private record Attempted(WorkItem before, boolean made, WorkItem after) {}

    public WorkItemService(WorkItemStore items, WorkspaceStore workspaces, GoalReferenceReader references, EpicSources epics, EpicStore epicRecords,
            AgentTaskStore tasks, AgentUnitOfWork unitOfWork, Clock clock)
    {
        this.items = requireNonNull(items, "items is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.references = requireNonNull(references, "references is null");
        this.epics = requireNonNull(epics, "epics is null");
        this.epicRecords = requireNonNull(epicRecords, "epicRecords is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.unitOfWork = requireNonNull(unitOfWork, "unitOfWork is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    public List<WorkItemView> list(String workspaceId)
    {
        requireWorkspace(workspaces, workspaceId);
        return items.list(workspaceId).stream().map(this::view).collect(toImmutableList());
    }

    /** The work that links the pull request, finished work too. */
    public List<WorkItemView> forPullRequest(String workspaceId, String pullRequestKey)
    {
        return items.forPullRequest(workspaceId, pullRequestKey).stream().map(this::view).collect(toImmutableList());
    }

    public WorkItemView create(String workspaceId, String id, String title, WorkItem.Kind kind, String criteria, WorkItem.CompletionRule rule)
    {
        requireWorkspace(workspaces, workspaceId);
        UUID.fromString(id);
        return insert(workspaceId, id, Optional.empty(), title, kind, criteria, rule, "");
    }

    /** New work at the end of an Epic's order. */
    public WorkItemView createInEpic(String workspaceId, String id, String epicId, String title, WorkItem.Kind kind, String criteria, WorkItem.CompletionRule rule)
    {
        requireWorkspace(workspaces, workspaceId);
        UUID.fromString(id);
        epics.require(workspaceId, epicId);
        checkArgument(!EpicSources.localEpicId(id).equals(epicId), "An Epic cannot be its own work");
        return insert(workspaceId, id, Optional.of(epicId), title, kind, criteria, rule, "epic:" + epicId + "|");
    }

    private WorkItemView insert(String workspaceId, String id, Optional<String> epicId, String title, WorkItem.Kind kind, String criteria,
            WorkItem.CompletionRule rule, String scope)
    {
        String name = checkText(title, "title", 500).trim();
        return unitOfWork.execute(() -> {
            Optional<WorkItem> existing = items.find(id);
            String fingerprint = scope + name + "|" + kind + "|" + criteria + "|" + rule;
            if (existing.isPresent()) {
                WorkItem item = requireItem(workspaceId, id);
                checkArgument(item.history().getFirst().fingerprint().equals(fingerprint), "Work item creation request changed");
                return view(item);
            }
            Instant now = clock.instant();
            WorkItem item = new WorkItem(id, workspaceId, name, kind, criteria, rule, WorkItem.State.PLANNED, 0, ImmutableList.of(),
                    ImmutableList.of(new WorkItemEvent(id, fingerprint, "CREATED",
                            "Work item accepted: " + name + "\nSuccess: " + criteria + "\nCompletion: " + completionText(rule), now)), now, now,
                    WorkItem.Priority.NORMAL, ImmutableList.of(), epicId, nextEpicRank(workspaceId, epicId), ImmutableList.of(), Optional.empty());
            items.insert(item);
            return view(item);
        });
    }

    /** Updates contextual references without changing source ownership, execution state or planning membership. */
    public WorkItemView changeContextLinks(String workspaceId, String itemId, long expectedRevision, List<WorkItemContextLink> links, String summary)
    {
        List<WorkItemContextLink> contextLinks = ImmutableList.copyOf(links);
        return unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, itemId);
            if (item.contextLinks().equals(contextLinks)) {
                return view(item);
            }
            requireRevision(item, expectedRevision);
            Instant now = clock.instant();
            WorkItem next = item.withContextLinks(contextLinks).revised(now, new WorkItemEvent(UUID.randomUUID().toString(), "", "CONTEXT_UPDATED", summary, now));
            update(next, item.revision());
            return view(next);
        });
    }

    /**
     * Picks up what the work's tasks connect to now, such as the pull request a task published after the work was linked. Concluded work
     * keeps the evidence it was decided on, unless its issue or ticket waits for a merge, and a source or task another work item owns stays with it.
     */
    public WorkItemView linkRelated(String workspaceId, String id)
    {
        WorkItem current = requireItem(workspaceId, id);
        if (!goesOn(view(current))) {
            return view(current);
        }
        List<WorkItemLink> related = current.links().stream().filter(link -> link.reference().kind() == GoalItemKind.TASK)
                .flatMap(link -> references.related(workspaceId, link).stream()).collect(toImmutableList());
        return unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, id);
            List<WorkItemLink> added = related.stream()
                    .filter(link -> item.links().stream().noneMatch(old -> old.identity().equals(link.identity())))
                    .filter(link -> items.findByIdentity(link.identity()).isEmpty())
                    .collect(toImmutableList());
            if (added.isEmpty() || !goesOn(view(item))) {
                return view(item);
            }
            return view(saveLinks(item, item.epicId(), added, "Linked what its task published"));
        });
    }

    /** A pull request took another's place, so the work that has that one has this one too, and what waited for the merge of that one waits for this one's. */
    public void pullRequestReplaced(String workspaceId, String previous, String replacement)
    {
        WorkItemLink link = references.requireLink(workspaceId, GoalItemKind.PULL_REQUEST, replacement);
        unitOfWork.execute(() -> {
            items.forPullRequest(workspaceId, previous).stream()
                    .filter(item -> isFollowed(view(item)) && item.links().stream().noneMatch(old -> old.identity().equals(link.identity())))
                    .forEach(item -> saveLinks(item, item.epicId(), ImmutableList.of(link), "Linked " + linkName(link)));
            return null;
        });
    }

    /** Links a pull request or an agent task from any repository; the work's source, state and planning stay as they are. */
    public WorkItemView link(String workspaceId, String id, long expectedRevision, GoalItemKind kind, String key)
    {
        requireLinkable(kind);
        WorkItemLink link = references.requireLink(workspaceId, kind, key);
        return unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, id);
            if (item.links().stream().anyMatch(old -> old.identity().equals(link.identity()))) {
                return view(item);
            }
            requireRevision(item, expectedRevision);
            requireFree(item, link);
            return view(saveLinks(item, item.epicId(), ImmutableList.of(link), "Linked " + linkName(link)));
        });
    }

    /** A pull request may cover several work items; a task is the work of one. */
    private void requireFree(WorkItem item, WorkItemLink link)
    {
        if (link.reference().kind() == GoalItemKind.TASK) {
            items.findByIdentity(link.identity()).filter(owner -> !owner.id().equals(item.id())).ifPresent(owner -> {
                throw conflict("This task is the work of " + owner.title() + ". Link its pull request instead.");
            });
        }
    }

    /** Removes a linked pull request or task; the issue or ticket the work comes from stays. */
    public WorkItemView unlink(String workspaceId, String id, long expectedRevision, GoalItemKind kind, String key)
    {
        requireLinkable(kind);
        return unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, id);
            Optional<WorkItemLink> removed = item.links().stream().filter(link -> link.reference().kind() == kind && link.reference().key().equalsIgnoreCase(key)).findFirst();
            if (removed.isEmpty()) {
                return view(item);
            }
            requireRevision(item, expectedRevision);
            checkArgument(item.state().open(), "Reopen before changing what concluded work links");
            Instant now = clock.instant();
            WorkItem next = item.withLinks(item.links().stream().filter(link -> link != removed.orElseThrow()).collect(toImmutableList()))
                    .revised(now, new WorkItemEvent(UUID.randomUUID().toString(), "", "UNLINKED", "Unlinked " + linkName(removed.orElseThrow()), now));
            update(next, item.revision());
            return view(next);
        });
    }

    private static void requireLinkable(GoalItemKind kind)
    {
        checkArgument(kind == GoalItemKind.PULL_REQUEST || kind == GoalItemKind.TASK, "Only a pull request or a task can be linked here");
    }

    private static String linkName(WorkItemLink link)
    {
        return link.reference().kind() == GoalItemKind.PULL_REQUEST ? link.reference().key() : "task " + link.reference().title();
    }

    /**
     * Rejects a task for work that is concluded, belongs to another workspace, or has an issue or ticket, before preparing a worktree.
     * Published work starts through its source, which attaches the attempt to the same retained work item.
     */
    public void requireAttemptable(String workspaceId, String id)
    {
        requireAttemptable(requireItem(workspaceId, id), workspaceId);
    }

    /** Validates the observed work before preparation; the same check runs again with the task/source write. */
    public void requireNewAttempt(String workspaceId, String id, long expectedRevision)
    {
        WorkItem item = requireItem(workspaceId, id);
        requireRevision(item, expectedRevision);
        requireStartable(item, workspaceId);
        checkArgument(item.links().stream().filter(link -> link.reference().kind() == GoalItemKind.TASK)
                .map(link -> TaskId.valueOf(link.reference().key())).flatMap(taskId -> tasks.find(taskId).stream())
                .noneMatch(task -> !task.state().terminal()), "Open the work item's existing task instead of starting another");
    }

    /** The caller acquires expiring authorization before this short transaction; no Java lock is taken while holding SQLite. */
    public void admitAttempt(String workspaceId, String id, long expectedRevision, Runnable persist)
    {
        unitOfWork.execute(() -> {
            requireNewAttempt(workspaceId, id, expectedRevision);
            persist.run();
            return null;
        });
    }

    /** Save the user's choices in the same transaction as the new attempt. Opening an existing task never rewrites its choices. */
    public void admitConfiguredAttempt(TaskId taskId, String sourceId, Optional<Long> revision, WorkItem.CompletionRule completionRule,
            Optional<PullRequestUpdates> updates, Optional<CloseRule> rule, Runnable persist)
    {
        unitOfWork.execute(() -> {
            Optional<WorkItem> previous = updates.isPresent() ? items.findByIdentity(sourceId) : items.find(sourceId);
            checkArgument(previous.map(WorkItem::revision).equals(revision), "The work changed. Open Start again.");
            persist.run();
            String identity = WorkItemLink.taskIdentity(taskId.toString());
            WorkItem item = items.findByIdentity(identity).orElseThrow();
            checkArgument(source(item).map(WorkItemLink::identity).orElse(item.id()).equals(sourceId), "The work's source changed. Open Start again.");
            List<WorkItemLink> links = item.links().stream().map(link -> link.identity().equals(identity)
                    ? new WorkItemLink(identity, link.reference(), link.issueSource(), link.jiraSource(), updates) : link).collect(toImmutableList());
            WorkItem configured = item.withScope(item.title(), item.acceptanceCriteria(), completionRule).withCloseRule(rule).withLinks(links);
            if (!configured.equals(item)) {
                String detail = "Task started. " + completionText(completionRule) + "."
                        + updates.filter(PullRequestUpdates::commentOnPublish).map(value -> " Comment when published.").orElse("")
                        + updates.filter(PullRequestUpdates::commentOnClose).map(value -> " Comment on merge or close.").orElse("")
                        + rule.map(value -> value.mode() == CloseRule.Mode.AUTO ? " Close automatically." : " Ask before closing.").orElse("")
                        + rule.filter(CloseRule::includeUnmerged).map(value -> " Include PRs closed without merging.").orElse("");
                Instant now = clock.instant();
                WorkItem saved = configured.revised(now, new WorkItemEvent(START + taskId, "", CLOSE_RULE, detail, now));
                update(saved, item.revision());
                attempted.asMap().computeIfPresent(taskId.toString(), (_, start) -> new Attempted(start.before(), start.made(), saved));
            }
            return null;
        });
    }

    /** Called only after worktree preparation: the task and the attempt it is for commit together. */
    public void persistAttempt(AgentTask task, String id)
    {
        unitOfWork.execute(() -> {
            String workspaceId = task.workspaceId().orElseThrow();
            WorkItem item = requireItem(workspaceId, id);
            requireAttemptable(item, workspaceId);
            tasks.insert(task);
            attempted.put(task.id().toString(), new Attempted(item, false, saveAttempt(item, task, ImmutableList.of(GoalReferenceReader.taskLink(task)))));
            return null;
        });
    }

    private void requireAttemptable(WorkItem item, String workspaceId)
    {
        requireStartable(item, workspaceId);
        checkArgument(item.links().stream().noneMatch(link -> link.reference().kind() == GoalItemKind.ISSUE || link.reference().kind() == GoalItemKind.JIRA),
                "Start work with an issue or ticket from its source");
    }

    /**
     * Rejects a new attempt on another workspace's work, or on work the user closed locally, before task creation prepares a worktree.
     * Finished work opens again with the attempt.
     */
    public void requireStartable(String workspaceId, String sourceIdentity)
    {
        items.findByIdentity(sourceIdentity).map(WorkItemService::openedAgain).ifPresent(item -> requireStartable(item, workspaceId));
    }

    private static WorkItem openedAgain(WorkItem item)
    {
        return item.state() == WorkItem.State.DONE ? item.withState(WorkItem.State.WORKING) : item;
    }

    /**
     * Called in the existing task/source transaction, before the first turn is admitted. It takes no Java lock:
     * the caller holds the only database connection, so waiting here would deadlock against a write waiting for it.
     */
    public void recordAttempt(AgentTask task, WorkItemLink source)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        Optional<WorkItem> known = items.findByIdentity(source.identity());
        WorkItem found = known.orElseGet(() -> newLinked(workspaceId, source));
        WorkItem item = openedAgain(found);
        requireStartable(item, workspaceId);
        if (found.state() == WorkItem.State.DONE) {
            Instant now = clock.instant();
            // The merge that finished the work comes before this event, so it does not finish it again.
            item = item.revised(now, new WorkItemEvent(AGAIN + task.id(), "", REOPEN, "Started again", now));
            update(item, found.revision());
        }
        WorkItemLink taskLink = GoalReferenceReader.taskLink(task);
        WorkItemLink attempt = new WorkItemLink(taskLink.identity(), taskLink.reference(), source.issueSource(), source.jiraSource());
        attempted.put(task.id().toString(), new Attempted(found, known.isEmpty(), saveAttempt(item, task, ImmutableList.of(source, attempt))));
    }

    /**
     * Puts the work back as it stood before an attempt whose start the user stopped, so that finished work is finished again and one that the
     * start made is gone. When something else was saved since, only what the start changed is undone.
     */
    public void takeBack(String taskId)
    {
        String identity = WorkItemLink.taskIdentity(taskId);
        unitOfWork.execute(() -> {
            items.findByIdentity(identity).ifPresent(item -> {
                Optional<Attempted> start = Optional.ofNullable(attempted.getIfPresent(taskId)).filter(known -> known.after().id().equals(item.id()));
                if (start.filter(known -> known.after().revision() == item.revision()).isPresent()) {
                    Attempted known = start.orElseThrow();
                    checkState(known.made() ? items.delete(item.id(), item.revision()) : items.restore(known.before(), item.revision()), "The work changed");
                    return;
                }
                Instant now = clock.instant();
                update(start.map(known -> item.withoutStart(known.before(), known.after(), now))
                        .orElseGet(() -> item.withLinks(item.links().stream().filter(link -> !link.identity().equals(identity)).collect(toImmutableList())).revised(now)),
                        item.revision());
            });
            return null;
        });
    }

    private WorkItem saveAttempt(WorkItem item, AgentTask task, List<WorkItemLink> links)
    {
        return saveLinks(item, item.epicId(), links, ATTEMPT + task.id(), "Execution attempt started");
    }

    /** The task of the work's newest attempt; empty for work that was only ever linked to one, or started before attempts were named. */
    private static Optional<String> newestAttempt(WorkItem item)
    {
        return item.history().reversed().stream().map(WorkItemEvent::operationId).filter(operation -> operation.startsWith(ATTEMPT)).findFirst()
                .map(operation -> operation.substring(ATTEMPT.length()));
    }

    /** Whether a round of the work begins with this: a task's attempt, or that work which was over goes on, as for a pull request without a task. */
    private static boolean begins(WorkItemEvent event)
    {
        return event.operationId().startsWith(ATTEMPT) || event.action().equals(REOPEN);
    }

    /** What happened in the newest round, the newest first; everything when none began. */
    private static List<WorkItemEvent> round(List<WorkItemEvent> history)
    {
        return history.reversed().stream().takeWhile(event -> !begins(event)).collect(toImmutableList());
    }

    /** The same for each round, the newest first. */
    private static List<List<WorkItemEvent>> rounds(List<WorkItemEvent> history)
    {
        ImmutableList.Builder<List<WorkItemEvent>> rounds = ImmutableList.builder();
        int end = history.size();
        while (end >= 0) {
            List<WorkItemEvent> round = round(history.subList(0, end));
            rounds.add(round);
            // Without the event that it began with.
            end -= round.size() + 1;
        }
        return rounds.build();
    }

    /** What tells the newest round from the ones before it: its task, or else the event that it began with. */
    static Optional<String> newestRound(WorkItem item)
    {
        return item.history().reversed().stream().filter(WorkItemService::begins).findFirst().map(event -> event.operationId().replaceFirst("^" + ATTEMPT, ""));
    }

    /**
     * The work with the known end of each of its pull requests in its history. Finished work does not follow them, so one that ended before the work
     * is opened again would count for what comes after.
     */
    private WorkItem withEnds(WorkItem item)
    {
        for (GoalItemView pull : pulls(item.workspaceId(), item)) {
            if (pull.state() == GoalItemState.MERGED || pull.state() == GoalItemState.ENDED) {
                receipt(item.workspaceId(), item.id(), (pull.state() == GoalItemState.MERGED ? MERGED : UNMERGED) + pull.key(), endOf(pull));
            }
        }
        return requireItem(item.workspaceId(), item.id());
    }

    /** What the history says of the end of a pull request. */
    static String endOf(GoalItemView pull)
    {
        return "Pull request " + pull.label() + " " + ended(pull.state() == GoalItemState.MERGED) + ": " + pull.title();
    }

    /** The linked pull requests without those that were merged or closed before the newest round began. */
    public static List<GoalItemView> currentPulls(List<GoalItemView> links, List<WorkItemEvent> history)
    {
        Set<String> earlier = history.stream().limit(history.size() - round(history).size()).map(WorkItemEvent::operationId).collect(toImmutableSet());
        return links.stream().filter(link -> link.kind() == GoalItemKind.PULL_REQUEST)
                .filter(link -> !earlier.contains((link.state() == GoalItemState.MERGED ? MERGED : UNMERGED) + link.key())).collect(toImmutableList());
    }

    /**
     * Whether the work was started again and that attempt goes on, while none of these pull requests is its own. What an earlier attempt
     * delivered, seen late or merged only now, then neither finishes the work nor closes its issue or ticket.
     */
    private boolean goesOnWithout(WorkItem item, List<String> pullRequests)
    {
        List<String> attempts = item.links().stream().filter(link -> link.reference().kind() == GoalItemKind.TASK).map(link -> link.reference().key()).collect(toImmutableList());
        return newestAttempt(item).filter(task -> attempts.indexOf(task) > 0).filter(task -> references.goesOnWithout(item.workspaceId(), task, pullRequests)).isPresent();
    }

    /** Whether the work goes on in an attempt that this pull request, by its key, is not of, so that its merge delivers nothing yet. */
    public boolean goesOnWithout(String workspaceId, String id, String pullRequest)
    {
        return goesOnWithout(requireItem(workspaceId, id), ImmutableList.of(pullRequest));
    }

    public Optional<WorkItem> forTask(String taskId)
    {
        return items.findByIdentity(WorkItemLink.taskIdentity(taskId));
    }

    /** Only the verified publication path associates a PR with this attempt's permission to post updates. */
    public Optional<WorkItemLink> publishedPullRequest(String taskId, PullRequestIdentity pull)
    {
        String identity = WorkItemLink.taskIdentity(taskId);
        return unitOfWork.execute(() -> items.findByIdentity(identity).flatMap(item -> {
            WorkItemLink task = item.links().stream().filter(link -> link.identity().equals(identity)).findFirst().orElseThrow();
            if (task.updates().isEmpty() || !item.state().open()) {
                return Optional.of(task);
            }
            String key = GoalItem.numberedKey(pull.pullRequest().repoFullName(), pull.pullRequest().number());
            String operation = publication(taskId, key);
            if (item.history().stream().noneMatch(event -> event.operationId().equals(operation))) {
                var workspace = requireWorkspace(workspaces, item.workspaceId());
                checkArgument(workspace.monitoredRepository().fullName().equalsIgnoreCase(pull.baseRepository().fullName()), "The publication repository changed");
                Instant now = clock.instant();
                GoalItem ref = new GoalItem(GoalItemKind.PULL_REQUEST, key, "#" + pull.pullRequest().number(), key, now);
                WorkItemLink link = new WorkItemLink("PULL_REQUEST:" + workspace.issueHost() + ":" + key, ref);
                saveLinks(item, item.epicId(), ImmutableList.of(link), "Linked " + key);
                receipt(item.workspaceId(), item.id(), operation, "Task published " + key);
            }
            return Optional.of(task);
        }));
    }

    public static String publication(String taskId, String key)
    {
        return "published:" + taskId + ":" + key;
    }

    /**
     * The operation that tells the source of a task about one of its pull requests, as the task's start chose. The history has every try of it under
     * an id that begins with this one, and what became of that: {@link #POSTED}, {@link #NOT_POSTED} or {@link #UNCONFIRMED}.
     */
    public static String update(String taskId, String state, String url)
    {
        return stableId(taskId + "\n" + state + "\n" + url).toString();
    }

    /** How an {@link #update} calls the end of a pull request. */
    public static String ended(boolean merged)
    {
        return merged ? "merged" : "closed without merging";
    }

    /** The user changed their mind about the comments that the start of a task chose for the end of its pull requests. The history keeps those that are there. */
    public void withoutEndComments(String workspaceId, String id)
    {
        unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, id);
            List<WorkItemLink> links = item.links().stream().map(link -> link.updates().filter(PullRequestUpdates::commentOnClose).isEmpty() ? link
                    : new WorkItemLink(link.identity(), link.reference(), link.issueSource(), link.jiraSource(),
                            link.updates().map(updates -> new PullRequestUpdates(updates.commentOnPublish(), false)))).collect(toImmutableList());
            if (!links.equals(item.links())) {
                Instant now = clock.instant();
                update(item.withLinks(links).revised(now, new WorkItemEvent(UNCOMMENTED + UUID.randomUUID(), "", "CONTEXT_UPDATED",
                        "No longer comments when the pull request ends", now)), item.revision());
            }
            return null;
        });
    }

    /**
     * The turn of a task in which an agent set a rule for the user.
     *
     * @param first whether that was the first word on how the issue or ticket ends in this round, so that taking the rule away leaves everything as it was
     */
    public record RuledIn(String turnId, boolean first) {}

    /** The work that has an issue, a ticket, a pull request or a task, by the identity of that. */
    public Optional<WorkItem> with(String identity)
    {
        return items.findByIdentity(identity);
    }

    /**
     * An agent settles for the user what happens to an issue or a ticket.
     *
     * @param wrote when the user wrote the words that it goes by
     */
    public record InTurn(String taskId, String turnId, Instant wrote) {}

    /**
     * Whether the user settled what happens to the issue or ticket of some work after they wrote the words that an agent goes by, so that those change
     * nothing any more: by hand, or in a newer message. Only their hand keeps an agent from having them asked. With words of the same message the agent
     * may put its own call right, but not one that asks. What its task was started with is from before all that was said in it.
     *
     * @param now the rule that it has
     * @param next the one that it is to get; empty to take that away
     */
    public static boolean isSettled(List<WorkItemEvent> history, Optional<CloseRule> now, Optional<CloseRule> next, InTurn agent)
    {
        Optional<CloseRule.Mode> mode = next.map(CloseRule::mode);
        return !now.equals(next) && history.stream().filter(event -> event.action().equals(CLOSE_RULE) && !event.operationId().equals(START + agent.taskId())).anyMatch(event -> {
            boolean same = event.at().equals(agent.wrote());
            boolean newer = event.at().isAfter(agent.wrote());
            return !event.operationId().startsWith(IN_TURN) ? same || newer
                    : newer && !mode.equals(Optional.of(CloseRule.Mode.ASK)) || same && event.operationId().contains(ASKED) && mode.equals(Optional.of(CloseRule.Mode.AUTO));
        });
    }

    /** The last turn that set the rule in the round of a pull request, by its key, or in the newest one while there is none. */
    public static Optional<RuledIn> ruledIn(WorkItem item, Optional<String> pullRequest)
    {
        List<List<WorkItemEvent>> rounds = rounds(item.history());
        List<WorkItemEvent> round = pullRequest.flatMap(key -> rounds.stream().filter(events -> events.stream().map(WorkItemEvent::operationId)
                .anyMatch(operation -> operation.equals(MERGED + key) || operation.equals(UNMERGED + key))).findFirst()).orElseGet(rounds::getFirst);
        boolean first = round.stream().filter(event -> event.action().equals(CLOSE_RULE)).count() == 1
                && round.stream().noneMatch(event -> event.operationId().startsWith(UNCOMMENTED));
        return round.stream().map(WorkItemEvent::operationId).filter(operation -> operation.startsWith(IN_TURN)).findFirst()
                .map(operation -> new RuledIn(operation.split(":")[1], first));
    }

    /** Atomically binds the previewed revision before any remote request. A lost response cannot silently publish twice. */
    public WorkItem beginPublication(String workspaceId, String id, long revision, String operationId, String destination)
    {
        return unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, id);
            requireRevision(item, revision);
            checkArgument(pendingPublication(item).isEmpty(), "A publication may already have succeeded. Link the existing issue or ticket before publishing again.");
            record(workspaceId, id, operationId, "PUBLISH_STARTED", destination);
            return item;
        });
    }

    /** A publication that may have succeeded, though nobody heard of it. */
    public static Optional<WorkItemEvent> pendingPublication(WorkItem item)
    {
        return item.history().stream().filter(event -> event.action().equals("PUBLISH_STARTED")
                && item.history().stream().noneMatch(done -> done.operationId().equals(event.operationId() + ":settled"))).findFirst();
    }

    public void publicationRejected(String workspaceId, String id, String operationId)
    {
        record(workspaceId, id, operationId + ":settled", "PUBLISH_REJECTED", "The destination rejected this publication; the item remains local.");
    }

    /** The user looked for what a {@link #pendingPublication} may have made, and it is not there. */
    public void publicationMissing(String workspaceId, String id, String operationId)
    {
        record(workspaceId, id, operationId + ":settled", "PUBLISH_REJECTED", "Nothing was found at the destination; the item remains local.");
    }

    /** Publication preserves local identity, scope and attempts, even for work that has already finished. */
    public WorkItemView published(String workspaceId, String id, WorkItemLink source, String operationId)
    {
        return unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, id);
            items.findByIdentity(source.identity()).ifPresent(owner -> checkArgument(owner.id().equals(id), "Source belongs to another work item"));
            if (item.links().stream().noneMatch(link -> link.identity().equals(source.identity()))) {
                Instant now = clock.instant();
                update(item.withLinks(ImmutableList.<WorkItemLink>builder().addAll(item.links()).add(source).build()).revised(now), item.revision());
            }
            record(workspaceId, id, operationId + ":settled", "PUBLISHED", "Linked " + source.reference().label());
            return view(requireItem(workspaceId, id));
        });
    }

    /** Records a task result in the work item's history, once per operation; it does not change the item's state. */
    public void receipt(String workspaceId, String id, String operationId, String detail)
    {
        record(workspaceId, id, operationId, "RECEIPT", detail);
    }

    /**
     * Concludes open work done on a merged delivery once a merge is recorded on it and its pull requests are settled, as accepting it would.
     * A merge the work was opened again after does not conclude it again; the next one does. While an attempt that started it again goes on,
     * only that attempt's own merge does.
     */
    public void deliver(String workspaceId, String id)
    {
        unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, id);
            List<String> merged = item.history().reversed().stream().takeWhile(event -> !event.action().equals(REOPEN))
                    .filter(event -> event.action().equals("RECEIPT") && event.operationId().startsWith(MERGED))
                    .map(event -> event.operationId().substring(MERGED.length())).collect(toImmutableList());
            if (!item.state().open() || item.completionRule() != WorkItem.CompletionRule.MERGED_DELIVERY || merged.isEmpty() || goesOnWithout(item, merged)) {
                return null;
            }
            List<GoalItemView> pulls = pulls(workspaceId, item);
            if (!delivered(pulls)) {
                return null;
            }
            Instant now = clock.instant();
            update(item.withState(WorkItem.State.DONE).revised(now, new WorkItemEvent("delivered:" + item.revision(), "", DELIVERED, deliveryText(pulls), now)),
                    item.revision());
            return null;
        });
    }

    /**
     * Says something once on the work's issue or ticket. Each try is saved before it goes out, so no second one follows by itself when Shifting did
     * not hear how it ended, also because it stopped.
     *
     * @param operation names what is said, and the history has every try of it under an id that begins so
     * @param retry whether another try may follow the last one, by the id of the event that tells of that
     * @param write sends the words, with an id of its own for each try, since Jira refuses that of one whose answer got lost
     * @return whether the words are there for sure
     */
    public boolean sayOnce(String workspaceId, String id, String operation, String words, Predicate<String> retry, Consumer<String> write)
    {
        List<String> before = requireItem(workspaceId, id).history().stream().map(WorkItemEvent::operationId).filter(event -> event.startsWith(operation))
                .collect(toImmutableList());
        boolean posted = before.contains(operation + POSTED);
        if (posted || !before.isEmpty() && !retry.test(before.getLast())) {
            return posted;
        }
        String attempt = before.isEmpty() ? operation : operation + "-" + before.size();
        if (!record(workspaceId, id, attempt, "COMMENT_STARTED", "Posting an update. " + words)) {
            return false;
        }
        try {
            write.accept(attempt);
        }
        catch (RuntimeException failure) {
            boolean refused = failure instanceof IllegalArgumentException || WorkItemPublicationService.refused(failure);
            receipt(workspaceId, id, attempt + (refused ? NOT_POSTED : UNCONFIRMED), refused ? "The update was not posted: " + WorkItemPublicationService.reason(failure)
                    : "Could not confirm the update. Check the source before posting again. " + words);
            throw failure;
        }
        receipt(workspaceId, id, operation + POSTED, "Posted an update. " + words);
        return true;
    }

    private boolean record(String workspaceId, String id, String operationId, String action, String detail)
    {
        return unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, id);
            if (item.history().stream().anyMatch(event -> event.operationId().equals(operationId))) {
                return false;
            }
            Instant now = clock.instant();
            update(item.revised(now, new WorkItemEvent(operationId, "", action, detail, now)), item.revision());
            return true;
        });
    }

    public WorkItemView change(String workspaceId, String id, WorkItemCommand command)
    {
        return unitOfWork.execute(() -> {
            WorkItem found = requireItem(workspaceId, id);
            Optional<WorkItemEvent> replay = found.history().stream().filter(event -> event.operationId().equals(command.operationId())).findFirst();
            if (replay.isPresent()) {
                checkArgument(replay.orElseThrow().fingerprint().equals(command.toString()), "Operation content changed");
                return view(found);
            }
            requireRevision(found, command.expectedRevision());
            WorkItem item = command.action() == WorkItemCommand.Action.REOPEN ? withEnds(found) : found;
            WorkItem.State state = item.state();
            String title = item.title();
            String criteria = item.acceptanceCriteria();
            WorkItem.CompletionRule rule = item.completionRule();
            WorkItem.Priority priority = item.priority();
            List<String> blockedBy = item.blockedBy();
            List<WorkItem> released = ImmutableList.of();
            String detail = command.detail().trim();
            switch (command.action()) {
                case EDIT -> {
                    checkArgument(state != WorkItem.State.DONE && state != WorkItem.State.DROPPED, "Reopen before changing accepted scope");
                    title = command.title().map(String::trim).orElse(title);
                    criteria = command.acceptanceCriteria().map(String::trim).orElse(criteria);
                    rule = command.completionRule().orElse(rule);
                    detail = "Updated accepted scope: " + title + " · " + criteria + " · " + completionText(rule);
                }
                case BEGIN -> {
                    checkArgument(state == WorkItem.State.PLANNED, "Only planned work can begin");
                    state = WorkItem.State.WORKING;
                    detail = "Work started";
                }
                case ACCEPT -> {
                    checkArgument(state != WorkItem.State.DONE && state != WorkItem.State.DROPPED, "Work is already concluded");
                    // One click can settle what the user accepts against, as when quick-added work or a ticket closed upstream is accepted.
                    criteria = command.acceptanceCriteria().map(String::trim).orElse(criteria);
                    rule = command.completionRule().orElse(rule);
                    checkText(criteria, "acceptanceCriteria");
                    checkText(detail, "accepted result and scope coverage");
                    if (rule == WorkItem.CompletionRule.MERGED_DELIVERY) {
                        List<GoalItemView> pulls = pulls(workspaceId, item);
                        checkArgument(delivered(pulls), "Link a merged PR and refresh the others until each is merged or closed before accepting delivery");
                        detail += "\n" + deliveryText(pulls);
                    }
                    detail = "User accepted all criteria: " + criteria + "\n" + detail;
                    state = WorkItem.State.DONE;
                }
                case FINISH -> {
                    checkArgument(state != WorkItem.State.DONE, "Work is already finished");
                    state = WorkItem.State.DONE;
                    detail = "Marked finished by user";
                }
                case DROP -> {
                    checkArgument(state != WorkItem.State.DROPPED, "Work is already dropped");
                    checkText(detail, "reason");
                    // Dropped work is not done: the work waiting on it changes only through the user's decision.
                    released = dependents(workspaceId, id);
                    List<String> waiting = released.stream().filter(work -> work.state().open()).map(WorkItem::title).collect(toImmutableList());
                    if (!waiting.isEmpty() && !command.releaseDependents()) {
                        throw conflict("Waiting on this work: " + String.join(", ", waiting) + ". Drop it and remove those dependencies, or keep it.");
                    }
                    state = WorkItem.State.DROPPED;
                }
                case REOPEN -> {
                    checkArgument(state == WorkItem.State.DONE || state == WorkItem.State.DROPPED, "Only concluded work can reopen");
                    checkText(detail, "reason");
                    state = WorkItem.State.WORKING;
                }
                case PRIORITIZE -> {
                    priority = command.priority().orElseThrow(() -> new IllegalArgumentException("priority is required"));
                    detail = "Priority set to " + words(priority);
                }
                case BLOCK -> {
                    checkArgument(item.state().open(), "Reopen before changing what concluded work waits on");
                    String blocker = command.blocker().orElseThrow(() -> new IllegalArgumentException("blocker is required"));
                    WorkItem other = requireItem(workspaceId, blocker);
                    checkArgument(!blocker.equals(id), "Work cannot wait on itself");
                    checkArgument(item.epicId().isPresent() && other.epicId().equals(item.epicId()), "Work can wait only on work of its own Epic");
                    checkArgument(other.state() != WorkItem.State.DROPPED, "Dropped work cannot block anything");
                    checkArgument(!waitsOn(workspaceId, blocker, id), other.title() + " already waits on this work");
                    blockedBy = blockedBy.contains(blocker) ? blockedBy : ImmutableList.<String>builder().addAll(blockedBy).add(blocker).build();
                    detail = "Waits on " + other.title();
                }
                case UNBLOCK -> {
                    String blocker = command.blocker().orElseThrow(() -> new IllegalArgumentException("blocker is required"));
                    checkArgument(blockedBy.contains(blocker), "This work does not wait on that item");
                    blockedBy = blockedBy.stream().filter(value -> !value.equals(blocker)).collect(toImmutableList());
                    detail = "No longer waits on " + items.find(blocker).map(WorkItem::title).orElse("removed work");
                }
            }
            Instant now = clock.instant();
            WorkItem updated = item.withScope(title, criteria, rule).withState(state).withPriority(priority).withBlockedBy(blockedBy)
                    .revised(now, new WorkItemEvent(command.operationId(), command.toString(), command.action().name(), detail, now));
            update(updated, item.revision());
            for (WorkItem dependent : released) {
                update(dependent.withBlockedBy(dependent.blockedBy().stream().filter(value -> !value.equals(id)).collect(toImmutableList()))
                        .revised(now, new WorkItemEvent(command.operationId() + ":" + dependent.id(), "", "UNBLOCK",
                                "No longer waits on " + title + ", which was dropped: " + detail, now)), dependent.revision());
            }
            return view(updated);
        });
    }

    private List<WorkItemView> order(String workspaceId, String epicId, List<String> ids)
    {
        return unitOfWork.execute(() -> {
            Map<String, WorkItem> work = items.list(workspaceId).stream().filter(item -> item.epicId().filter(epicId::equals).isPresent())
                    .collect(toImmutableMap(WorkItem::id, item -> item));
            if (ids.size() != work.size() || !ImmutableSet.copyOf(ids).equals(work.keySet())) {
                throw conflict("The Epic's work changed. Order it again.");
            }
            Instant now = clock.instant();
            ImmutableList.Builder<WorkItemView> ordered = ImmutableList.builder();
            for (int rank = 0; rank < ids.size(); rank++) {
                WorkItem item = work.get(ids.get(rank));
                if (item.epicRank() != rank) {
                    WorkItem moved = item.withEpic(item.epicId(), rank).revised(now);
                    update(moved, item.revision());
                    item = moved;
                }
                ordered.add(view(item));
            }
            return ordered.build();
        });
    }

    private Optional<WorkItem> findOwner(String workspaceId, List<WorkItemLink> links)
    {
        LinkedHashMap<String, WorkItem> found = new LinkedHashMap<>();
        for (WorkItemLink link : links) {
            items.findByIdentity(link.identity()).ifPresent(item -> found.put(item.id(), item));
        }
        // Also recognize PRs connected to already retained task identities, including a later publication.
        for (WorkItem item : items.list(workspaceId)) {
            if (item.links().stream().flatMap(link -> references.related(workspaceId, link).stream())
                    .anyMatch(existing -> links.stream().anyMatch(link -> link.identity().equals(existing.identity())))) {
                found.put(item.id(), item);
            }
        }
        checkArgument(found.size() <= 1, "These references belong to different work items; link the intended PR explicitly");
        return found.values().stream().findFirst();
    }

    private WorkItem newLinked(String workspaceId, WorkItemLink source)
    {
        Instant now = clock.instant();
        String id = UUID.randomUUID().toString();
        WorkItem item = new WorkItem(id, workspaceId, source.reference().title(), WorkItem.Kind.DEVELOP, "",
                WorkItem.CompletionRule.MERGED_DELIVERY, WorkItem.State.PLANNED, 0, ImmutableList.of(source),
                ImmutableList.of(new WorkItemEvent(id, source.identity(), "CREATED", "Accepted work from " + source.reference().label(), now)), now, now,
                WorkItem.Priority.NORMAL, ImmutableList.of(), Optional.empty(), 0, ImmutableList.of(), Optional.empty());
        items.insert(item);
        return item;
    }

    private WorkItem saveLinks(WorkItem item, Optional<String> epicId, List<WorkItemLink> links, String reason)
    {
        return saveLinks(item, epicId, links, UUID.randomUUID().toString(), reason);
    }

    private WorkItem saveLinks(WorkItem item, Optional<String> epicId, List<WorkItemLink> links, String operationId, String reason)
    {
        if (epicId.isPresent()) {
            String parent = epicId.orElseThrow();
            checkArgument(!EpicSources.localEpicId(item.id()).equals(parent)
                    && item.links().stream().noneMatch(link -> link.identity().equals(parent))
                    && links.stream().noneMatch(link -> link.identity().equals(parent)), "An Epic cannot be its own work");
            checkArgument(!isLocalEpic(item), "Unmark this work item's Epic before adding it to another Epic");
        }
        LinkedHashMap<String, WorkItemLink> all = new LinkedHashMap<>();
        item.links().forEach(link -> all.put(link.identity(), link));
        links.forEach(link -> all.putIfAbsent(link.identity(), link));
        List<WorkItemLink> linked = ImmutableList.copyOf(all.values());
        if (item.links().equals(linked) && item.epicId().equals(epicId)) {
            return item;
        }
        WorkItem.State state = item.state();
        checkArgument(linked.equals(item.links()) || state.open() || isFollowed(view(item)), "Reopen before adding evidence to concluded work");
        if (state == WorkItem.State.PLANNED && linked.stream().anyMatch(link -> link.reference().kind() == GoalItemKind.TASK)) {
            state = WorkItem.State.WORKING;
        }
        long epicRank = item.epicRank();
        if (!epicId.equals(item.epicId())) {
            if (item.epicId().isPresent()) {
                requireNoDependencies(item.workspaceId(), item);
            }
            epicRank = nextEpicRank(item.workspaceId(), epicId);
        }
        Instant now = clock.instant();
        WorkItem next = item.withState(state).withLinks(linked).withEpic(epicId, epicRank)
                .revised(now, new WorkItemEvent(operationId, "", "LINKED", reason, now));
        update(next, item.revision());
        return next;
    }

    /**
     * Puts a source, task or pull request in an Epic: the work that already owns it joins, leaving any other Epic, or new work takes its title.
     * An Epic's own issue or ticket cannot be its work.
     */
    public EpicJoin joinEpic(String workspaceId, String epicId, GoalItemKind kind, String key)
    {
        epics.require(workspaceId, epicId);
        WorkItemLink requested = references.requireLink(workspaceId, kind, key);
        checkArgument(!requested.identity().equals(epicId), "An Epic cannot be its own work");
        List<WorkItemLink> links = references.related(workspaceId, requested);
        return unitOfWork.execute(() -> {
            WorkItem item = findOwner(workspaceId, links).orElseGet(() -> newLinked(workspaceId, requested));
            requireItemWorkspace(item, workspaceId);
            Optional<String> movedFrom = item.epicId().filter(other -> !other.equals(epicId));
            return new EpicJoin(view(saveLinks(item, Optional.of(epicId), links, movedFrom.isPresent() ? "Moved to another Epic" : "Added to Epic")), movedFrom);
        });
    }

    /** Assigns an existing local work item without manufacturing a source or task link. */
    public EpicJoin joinLocalEpic(String workspaceId, String epicId, String itemId)
    {
        epics.require(workspaceId, epicId);
        return unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, itemId);
            Optional<String> movedFrom = item.epicId().filter(other -> !other.equals(epicId));
            return new EpicJoin(view(saveLinks(item, Optional.of(epicId), ImmutableList.of(),
                    movedFrom.isPresent() ? "Moved to another Epic" : "Added to Epic")), movedFrom);
        });
    }

    /** Puts a child the Epic's source reported in the Epic: the work that already owns it joins, or new work takes its title. */
    public WorkItemView joinEpic(String workspaceId, String epicId, WorkItemLink child)
    {
        epics.require(workspaceId, epicId);
        return unitOfWork.execute(() -> {
            WorkItem item = findOwner(workspaceId, ImmutableList.of(child)).orElseGet(() -> newLinked(workspaceId, child));
            requireItemWorkspace(item, workspaceId);
            return view(saveLinks(item, Optional.of(epicId), ImmutableList.of(child), "Synced from the Epic's children"));
        });
    }

    /** Rejects concluding an Epic until it has work and all of it is done; dropped work is counted apart. */
    public void requireEpicDone(String workspaceId, String epicId)
    {
        List<WorkItem> work = items.list(workspaceId).stream().filter(item -> item.epicId().filter(epicId::equals).isPresent())
                .filter(item -> item.state() != WorkItem.State.DROPPED).collect(toImmutableList());
        if (work.isEmpty() || work.stream().anyMatch(item -> item.state() != WorkItem.State.DONE)) {
            throw conflict("Conclude the Epic once all its work is done.");
        }
    }

    /** Saves the order the user gave an Epic's work, which names each of its items once. */
    public List<WorkItemView> orderEpic(String workspaceId, String epicId, List<String> ids)
    {
        epics.require(workspaceId, epicId);
        return order(workspaceId, epicId, ids);
    }

    /** Takes work out of its Epic while retaining its local identity, context and history. */
    public Optional<WorkItemView> removeFromEpic(String workspaceId, String id)
    {
        return unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, id);
            checkArgument(item.epicId().isPresent(), "This work is not in an Epic");
            return release(workspaceId, ImmutableList.of(item), "Removed from its Epic; work and history retained").stream().findFirst().map(this::view);
        });
    }

    /** Removes an unmarked Epic's work the same way, and its record of children, in one transaction with the unmarking. */
    public void releaseEpic(String workspaceId, String epicId)
    {
        unitOfWork.execute(() -> {
            release(workspaceId, items.list(workspaceId).stream().filter(item -> item.epicId().filter(epicId::equals).isPresent()).collect(toImmutableList()),
                    "Left its Epic, which was unmarked; work and history retained");
            epicRecords.delete(epicId);
            return null;
        });
    }

    /**
     * Removes Epic membership while retaining every independent work item. Waiting that only a shared Epic allowed ends with it.
     *
     * @return the leaving work that stayed
     */
    private List<WorkItem> release(String workspaceId, List<WorkItem> leaving, String reason)
    {
        Set<String> leavingIds = leaving.stream().map(WorkItem::id).collect(toImmutableSet());
        Map<String, WorkItem> all = items.list(workspaceId).stream().collect(toImmutableMap(WorkItem::id, item -> item));
        Instant now = clock.instant();
        ImmutableList.Builder<WorkItem> kept = ImmutableList.builder();
        for (WorkItem item : all.values()) {
            boolean left = leavingIds.contains(item.id());
            Optional<String> epicId = left ? Optional.empty() : item.epicId();
            List<String> blockedBy = item.blockedBy().stream().filter(blocker -> {
                if (!left && !leavingIds.contains(blocker)) {
                    return true;
                }
                WorkItem other = all.get(blocker);
                return other != null && sharesWork(epicId, other, leavingIds);
            }).collect(toImmutableList());
            if (!left && blockedBy.equals(item.blockedBy())) {
                continue;
            }
            List<String> stopped = item.blockedBy().stream().filter(blocker -> !blockedBy.contains(blocker))
                    .map(blocker -> Optional.ofNullable(all.get(blocker)).map(WorkItem::title).orElse("removed work")).collect(toImmutableList());
            String detail = (left ? reason : "") + (stopped.isEmpty() ? "" : (left ? "\n" : "") + "No longer waits on " + String.join(", ", stopped) + ", which left the Epic");
            WorkItem next = item.withBlockedBy(blockedBy).withEpic(epicId, left ? 0 : item.epicRank())
                    .revised(now, new WorkItemEvent(UUID.randomUUID().toString(), "", left ? "LEFT_EPIC" : "UNBLOCK", detail, now));
            update(next, item.revision());
            if (left) {
                kept.add(next);
            }
        }
        return kept.build();
    }

    /** Whether waiting on {@code blocker} is still allowed once the leaving work is out of its Epic. */
    private static boolean sharesWork(Optional<String> epicId, WorkItem blocker, Set<String> leavingIds)
    {
        Optional<String> blockerEpic = leavingIds.contains(blocker.id()) ? Optional.empty() : blocker.epicId();
        return epicId.isPresent() && epicId.equals(blockerEpic);
    }

    public WorkItemView view(WorkItem item)
    {
        List<GoalItemView> links = item.links().stream().map(link -> references.view(item.workspaceId(), link.reference())).collect(toImmutableList());
        return new WorkItemView(item.id(), item.workspaceId(), item.title(), item.kind(), item.acceptanceCriteria(), item.completionRule(), item.state(),
                item.revision(), links, item.history(), item.createdAt(), item.updatedAt(), item.priority(), item.blockedBy(), item.epicId(), item.epicRank(),
                isLocalEpic(item), item.contextLinks(), closing(item, links));
    }

    /**
     * Where the close rule stands. The work must be done and none of its linked tasks running; a failure or a Not now counts until the rule is set
     * again, and a ticket already in a done status needs nothing. Each round may close the source once: its issue or ticket was opened again
     * before the next one began.
     */
    private Optional<WorkItemClosing> closing(WorkItem item, List<GoalItemView> links)
    {
        Optional<WorkItemLink> source = source(item);
        if (item.closeRule().isEmpty() || source.isEmpty() || item.state() == WorkItem.State.DROPPED) {
            return Optional.empty();
        }
        CloseRule rule = item.closeRule().orElseThrow();
        String label = source.orElseThrow().reference().label();
        Optional<WorkItemEvent> closed = closed(item);
        if (closed.isPresent()) {
            return Optional.of(new WorkItemClosing(rule, label, WorkItemClosing.Stage.CLOSED, closed.orElseThrow().detail(), false));
        }
        List<WorkItemEvent> sinceRule = round(item.history()).stream().takeWhile(event -> !event.action().equals(CLOSE_RULE)).collect(toImmutableList());
        boolean dismissed = sinceRule.stream().anyMatch(event -> event.operationId().startsWith(CLOSE_DISMISSED));
        GoalItem reference = source.orElseThrow().reference();
        if (links.stream().anyMatch(link -> link.kind() == GoalItemKind.JIRA && link.key().equals(reference.key()) && link.state() == GoalItemState.ENDED)) {
            return Optional.of(new WorkItemClosing(rule, label, WorkItemClosing.Stage.CLOSED, label + ALREADY_DONE, false));
        }
        Optional<WorkItemEvent> failed = sinceRule.stream().filter(event -> event.operationId().startsWith(CLOSE_FAILED)).findFirst();
        if (failed.isPresent()) {
            return Optional.of(new WorkItemClosing(rule, label, WorkItemClosing.Stage.FAILED, failed.orElseThrow().detail(), dismissed));
        }
        List<String> waiting = links.stream()
                .filter(link -> link.state() == GoalItemState.WORKING && (link.kind() == GoalItemKind.PULL_REQUEST || link.kind() == GoalItemKind.TASK))
                .map(link -> link.kind() == GoalItemKind.PULL_REQUEST ? link.key() : "the task " + link.title()).collect(toImmutableList());
        if (!waiting.isEmpty()) {
            return Optional.of(new WorkItemClosing(rule, label, WorkItemClosing.Stage.WAITING, "Waiting on " + words(waiting) + ".", dismissed));
        }
        if (item.state() != WorkItem.State.DONE) {
            List<GoalItemView> pulls = currentPulls(links, item.history());
            if (rule.includeUnmerged() && !pulls.isEmpty() && pulls.stream().allMatch(pull -> pull.state() == GoalItemState.ENDED)
                    && readyWithoutMerge(item, pulls) && !goesOnWithout(item, pulls.stream().map(GoalItemView::key).collect(toImmutableList()))) {
                return Optional.of(ready(rule, label, "All linked pull requests closed without merging.", dismissed));
            }
            return Optional.of(new WorkItemClosing(rule, label, WorkItemClosing.Stage.WAITING, "Waiting until the work is done.", dismissed));
        }
        if (!rule.includeUnmerged() && endedWithoutMerge(item, links)) {
            return Optional.of(new WorkItemClosing(rule, label, WorkItemClosing.Stage.WAITING, "Waiting for a pull request that merges.", dismissed));
        }
        return Optional.of(ready(rule, label, "All linked work is done.", dismissed));
    }

    /**
     * Whether work that the user had finished lost its pull request without a merge after that. The merge that the rule was for never came. What they
     * say of the end once they can know that counts again.
     */
    private static boolean endedWithoutMerge(WorkItem item, List<GoalItemView> links)
    {
        List<WorkItemEvent> round = round(item.history());
        // Work is delivered by a merge alone, also by one from before this round.
        if (isDelivered(round)) {
            return false;
        }
        List<GoalItemView> pulls = currentPulls(links, item.history());
        Optional<Instant> said = round.stream().filter(event -> SAID_OF_THE_END.contains(event.action())).map(WorkItemEvent::at).max(naturalOrder());
        return pulls.stream().noneMatch(pull -> pull.state() == GoalItemState.MERGED) && pulls.stream().filter(pull -> pull.state() == GoalItemState.ENDED)
                .flatMap(pull -> pull.activity().stream()).anyMatch(ended -> said.filter(ended.at()::isBefore).isEmpty());
    }

    /** Whether a pull request can still change something here: open work, and finished work whose issue or ticket waits for a merge or for the user. */
    public static boolean isFollowed(WorkItemView item)
    {
        return item.state().open() || item.state() == WorkItem.State.DONE
                && item.closing().filter(closing -> closing.stage() == WorkItemClosing.Stage.WAITING || closing.stage() == WorkItemClosing.Stage.READY).isPresent();
    }

    /** Whether the work takes what its tasks publish. Once a merge delivered it, what they publish next is not for its issue or ticket. */
    private static boolean goesOn(WorkItemView item)
    {
        return isFollowed(item) && (item.state().open() || !isDelivered(round(item.history())));
    }

    private static boolean isDelivered(List<WorkItemEvent> round)
    {
        return round.stream().anyMatch(event -> event.action().equals(DELIVERED));
    }

    /** Only a merge closes at once. Nothing tells that a linked task ended, so what waited for one goes with the next read of the lists. */
    private static WorkItemClosing ready(CloseRule rule, String label, String why, boolean dismissed)
    {
        String when = rule.mode() == CloseRule.Mode.AUTO ? " Shifting closes " + label + " the next time it reads your pull requests." : "";
        return new WorkItemClosing(rule, label, WorkItemClosing.Stage.READY, why + when, dismissed);
    }

    /** The close of the work's issue or ticket in its newest round. */
    public static Optional<WorkItemEvent> closed(WorkItem item)
    {
        return round(item.history()).stream().filter(event -> event.operationId().startsWith(CLOSED)).findFirst();
    }

    // Starting a task must not close its source on the strength of an older attempt's abandoned PR.
    private static boolean readyWithoutMerge(WorkItem item, List<GoalItemView> pulls)
    {
        Optional<String> start = item.history().reversed().stream().filter(event -> event.action().equals(CLOSE_RULE)).findFirst()
                .map(WorkItemEvent::operationId).filter(operation -> operation.startsWith(START));
        if (start.isEmpty()) {
            return true;
        }
        String taskId = start.orElseThrow().substring(START.length());
        return pulls.stream().anyMatch(pull -> item.history().stream().anyMatch(event -> event.operationId().equals(publication(taskId, pull.key()))));
    }

    private static String words(List<String> parts)
    {
        return parts.size() == 1 ? parts.getFirst() : String.join(", ", parts.subList(0, parts.size() - 1)) + " and " + parts.getLast();
    }

    /**
     * The close of the work's issue or ticket that the end of a pull request, by its key, led to. A close belongs to the last end before it in its
     * round, and to none when the work was finished by hand.
     */
    public static Optional<WorkItemEvent> closedAfter(WorkItem item, String pullRequest)
    {
        boolean last = false;
        for (WorkItemEvent event : item.history()) {
            String operation = event.operationId();
            if (begins(event) || operation.startsWith(MERGED) || operation.startsWith(UNMERGED)) {
                last = operation.equals(MERGED + pullRequest) || operation.equals(UNMERGED + pullRequest);
            }
            else if (last && operation.startsWith(CLOSED)) {
                return Optional.of(event);
            }
        }
        return Optional.empty();
    }

    /** The issue or ticket the work comes from, if it has one. */
    public static Optional<WorkItemLink> source(WorkItem item)
    {
        return item.links().stream().filter(link -> link.reference().kind() == GoalItemKind.ISSUE || link.reference().kind() == GoalItemKind.JIRA).findFirst();
    }

    /**
     * Sets what happens to an issue or a ticket when a pull request delivers it. The work that has it takes the pull request, or the task that will
     * open one; without any, new work takes both. Work that is over goes on for a merge that is still to come, in a round of its own.
     *
     * @param by a pull request or a task
     * @param agent when an agent does it for the user
     */
    public WorkItemView closeWith(String workspaceId, WorkItemLink source, GoalItemKind by, String key, CloseRule rule, Optional<InTurn> agent)
    {
        requireLinkable(by);
        WorkItemLink delivers = references.requireLink(workspaceId, by, key);
        return unitOfWork.execute(() -> {
            WorkItem found = items.findByIdentity(source.identity()).orElseGet(() -> newLinked(workspaceId, source));
            requireItemWorkspace(found, workspaceId);
            requireFree(found, delivers);
            WorkItemLink closes = source(found).orElseThrow();
            checkArgument(closes.identity().equals(source.identity()), "The work on %s closes %s, so it cannot close this too", source.reference().label(),
                    closes.reference().label());
            checkArgument(found.state() != WorkItem.State.DROPPED, "The work on %s was dropped. Reopen it under Work items first", source.reference().label());
            WorkItem item = isOver(found) ? withEnds(found) : found;
            if (goesOnFor(item, delivers.reference().key())) {
                Instant now = clock.instant();
                long before = item.revision();
                // The new round gets a rule of its own, also when it is the same as before.
                item = openedAgain(item).withCloseRule(Optional.empty())
                        .revised(now, new WorkItemEvent(UUID.randomUUID().toString(), "", REOPEN, "Opened again for " + linkName(delivers), now));
                update(item, before);
            }
            return view(setCloseRule(saveLinks(item, item.epicId(), ImmutableList.of(delivers), "Linked " + linkName(delivers)), Optional.of(rule), agent));
        });
    }

    /**
     * Whether the work is over, so that another round begins for this pull request, or for the one of this task, whose merge is still to come. Work that
     * the user finished before its pull request merged still waits for that one, as long as its issue or ticket is not closed.
     */
    public static boolean goesOnFor(WorkItem item, String key)
    {
        return isOver(item) && round(item.history()).stream().noneMatch(event -> event.operationId().equals(MERGED + key))
                && (closed(item).isPresent() || item.links().stream().map(WorkItemLink::reference)
                        .noneMatch(link -> link.kind() == GoalItemKind.PULL_REQUEST && link.key().equalsIgnoreCase(key)));
    }

    private static boolean isOver(WorkItem item)
    {
        return item.state() == WorkItem.State.DONE || item.state().open() && closed(item).isPresent();
    }

    /** The pull requests that finish an issue or a ticket once this one, by its key, is one of them, whether or not its work has it yet. */
    public List<GoalItemView> pullsWith(String workspaceId, String sourceIdentity, String pullRequest)
    {
        List<GoalItemView> before = items.findByIdentity(sourceIdentity).filter(item -> !goesOnFor(item, pullRequest)).map(this::view)
                .map(item -> currentPulls(item.links(), item.history())).orElse(ImmutableList.of());
        GoalItem pull = new GoalItem(GoalItemKind.PULL_REQUEST, pullRequest, pullRequest, pullRequest, clock.instant());
        return Stream.concat(before.stream().filter(link -> !link.key().equals(pullRequest)), Stream.of(references.view(workspaceId, pull))).collect(toImmutableList());
    }

    /**
     * The user sets or removes what happens to the work's issue or ticket once the work is done. A rule covers all of it, so a comment that the start of a
     * task chose does not go out beside it.
     */
    public WorkItemView setCloseRule(String workspaceId, String id, long expectedRevision, Optional<CloseRule> rule)
    {
        return unitOfWork.execute(() -> {
            WorkItem item = requireItem(workspaceId, id);
            if (!item.closeRule().equals(rule)) {
                requireRevision(item, expectedRevision);
            }
            setCloseRule(item, rule, Optional.empty());
            if (rule.isPresent()) {
                withoutEndComments(workspaceId, id);
            }
            return view(requireItem(workspaceId, id));
        });
    }

    /** An agent takes away for the user what happens to the work's issue or ticket, with the comment that the start of a task chose. */
    public void dropCloseRule(WorkItemView item, InTurn agent)
    {
        unitOfWork.execute(() -> {
            WorkItem current = requireItem(item.workspaceId(), item.id());
            requireRevision(current, item.revision());
            setCloseRule(current, Optional.empty(), Optional.of(agent));
            withoutEndComments(item.workspaceId(), item.id());
            return null;
        });
    }

    private WorkItem setCloseRule(WorkItem item, Optional<CloseRule> rule, Optional<InTurn> agent)
    {
        boolean asks = rule.filter(value -> value.mode() == CloseRule.Mode.ASK).isPresent();
        // That the user wants to be asked is kept each time they say so, or older words of theirs could take it back.
        boolean again = agent.filter(turn -> asks && item.history().stream().noneMatch(event -> event.operationId().startsWith(IN_TURN + turn.turnId() + ASKED)
                && !event.at().isBefore(turn.wrote()))).isPresent();
        if (item.closeRule().equals(rule) && !again) {
            return item;
        }
        String label = source(item).orElseThrow(() -> new IllegalArgumentException("Only work with an issue or ticket can close it")).reference().label();
        String detail = rule.map(value -> value.mode() == CloseRule.Mode.AUTO ? "Closes " + label + " by itself once the work is done"
                : "Asks before closing " + label + " once the work is done").orElse("No longer closes " + label);
        Instant now = clock.instant();
        String operation = agent.map(turn -> IN_TURN + turn.turnId() + (asks ? ASKED : ":")).orElse("") + UUID.randomUUID();
        WorkItem next = item.withCloseRule(rule).revised(now, new WorkItemEvent(operation, "", CLOSE_RULE, detail, agent.map(InTurn::wrote).orElse(now)));
        update(next, item.revision());
        return next;
    }

    private boolean isLocalEpic(WorkItem item)
    {
        return epicRecords.find(EpicSources.localEpicId(item.id())).filter(epic -> epic.workspaceId().equals(item.workspaceId())).isPresent();
    }

    public WorkItem requireItem(String workspaceId, String id)
    {
        WorkItem item = items.find(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Work item not found"));
        requireItemWorkspace(item, workspaceId);
        return item;
    }

    private static void requireItemWorkspace(WorkItem item, String workspaceId)
    {
        if (!item.workspaceId().equals(workspaceId)) {
            throw conflict("Work item belongs to workspace " + item.workspaceId() + ". Open its existing workspace.");
        }
    }

    private void requireStartable(WorkItem item, String workspaceId)
    {
        requireItemWorkspace(item, workspaceId);
        if (isLocalEpic(item)) {
            throw conflict("An Epic organizes work. Start development on one of its work items instead.");
        }
        if (item.state() == WorkItem.State.DONE || item.state() == WorkItem.State.DROPPED) {
            throw conflict("Reopen the work item before starting another attempt.");
        }
    }

    private List<GoalItemView> pulls(String workspaceId, WorkItem item)
    {
        return item.links().stream().filter(link -> link.reference().kind() == GoalItemKind.PULL_REQUEST)
                .map(link -> references.view(workspaceId, link.reference())).collect(toImmutableList());
    }

    /** A merged pull request and every other one merged or closed. */
    private static boolean delivered(List<GoalItemView> pulls)
    {
        // A PR closed without merging is an abandoned attempt: never delivery, and never a blocker for the PR that replaced it.
        // ponytail: links are never removed, so a wrongly linked open PR blocks until it closes; add unlink if that bites.
        return pulls.stream().anyMatch(pull -> pull.state() == GoalItemState.MERGED)
                && pulls.stream().allMatch(pull -> pull.state() == GoalItemState.MERGED || pull.state() == GoalItemState.ENDED);
    }

    private static String deliveryText(List<GoalItemView> pulls)
    {
        String merged = "Observed merged PRs: " + urls(pulls, GoalItemState.MERGED);
        return pulls.stream().noneMatch(pull -> pull.state() == GoalItemState.ENDED) ? merged
                : merged + "\nAbandoned PRs, closed without merging: " + urls(pulls, GoalItemState.ENDED);
    }

    private static String urls(List<GoalItemView> pulls, GoalItemState state)
    {
        return pulls.stream().filter(pull -> pull.state() == state).map(pull -> pull.url().orElse(pull.key())).collect(joining(", "));
    }

    private static void requireRevision(WorkItem item, long revision)
    {
        if (item.revision() != revision) {
            throw conflict("Work item changed. Refresh before applying this decision.");
        }
    }

    private void update(WorkItem item, long expectedRevision)
    {
        if (!items.update(item, expectedRevision)) {
            throw conflict("Work item changed. Refresh before applying this decision.");
        }
    }

    /** New work joins the end of its Epic's order. */
    private long nextEpicRank(String workspaceId, Optional<String> epicId)
    {
        return epicId.map(epic -> items.list(workspaceId).stream().filter(item -> item.epicId().filter(epic::equals).isPresent())
                .mapToLong(item -> item.epicRank() + 1).max().orElse(0)).orElse(0L);
    }

    private List<WorkItem> dependents(String workspaceId, String id)
    {
        return items.list(workspaceId).stream().filter(item -> item.blockedBy().contains(id)).collect(toImmutableList());
    }

    /** Blockers stay within one Epic, so work leaves one only once it waits on nothing and nothing waits on it. */
    private void requireNoDependencies(String workspaceId, WorkItem item)
    {
        if (!item.blockedBy().isEmpty() || !dependents(workspaceId, item.id()).isEmpty()) {
            throw conflict("Remove what this work waits on and what waits on it before it leaves its Epic.");
        }
    }

    /** Whether {@code from} already waits on {@code target}, directly or through other work. */
    private boolean waitsOn(String workspaceId, String from, String target)
    {
        Map<String, List<String>> blockers = items.list(workspaceId).stream().collect(toImmutableMap(WorkItem::id, WorkItem::blockedBy));
        Deque<String> pending = new ArrayDeque<>(ImmutableList.of(from));
        Set<String> seen = new HashSet<>();
        while (!pending.isEmpty()) {
            String next = pending.pop();
            if (next.equals(target)) {
                return true;
            }
            if (seen.add(next)) {
                pending.addAll(blockers.getOrDefault(next, ImmutableList.of()));
            }
        }
        return false;
    }

    private static String words(WorkItem.Priority priority)
    {
        return priority.name().charAt(0) + priority.name().substring(1).toLowerCase(Locale.ROOT);
    }

    private static String completionText(WorkItem.CompletionRule rule)
    {
        return rule == WorkItem.CompletionRule.MERGED_DELIVERY ? "Merged delivery" : "User accepted result";
    }

    /** Work an Epic took in, and the other Epic it left, if any, so the view can say so. */
    public record EpicJoin(WorkItemView item, Optional<String> movedFrom)
    {
        public EpicJoin
        {
            requireNonNull(item, "item is null");
            requireNonNull(movedFrom, "movedFrom is null");
        }
    }

    private static ResponseStatusException conflict(String message)
    {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }
}
