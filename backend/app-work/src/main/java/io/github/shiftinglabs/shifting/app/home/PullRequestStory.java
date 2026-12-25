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
package io.github.shiftinglabs.shifting.app.home;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.Sets;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.app.activity.Effort;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.home.DecisionHistory.Entry;
import io.github.shiftinglabs.shifting.app.home.DecisionHistory.Facts;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.items.WorkRefs;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixAttempt.FailureEvidence;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixRun;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixRun.FinishReason;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixStore;
import io.github.shiftinglabs.shifting.core.domain.DecisionEvent;
import io.github.shiftinglabs.shifting.core.domain.Gain;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static io.github.shiftinglabs.shifting.core.hosting.HostingProvider.GITLAB;
import static java.util.Comparator.comparing;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/**
 * What a pull request's own page tells besides the rows that Home shows: who worked on it, what they read and could not read, how its checks
 * were repaired, how it ended, what Shifting then sent and did for it, and what came next.
 */
@Component
class PullRequestStory
{
    static final String STARTED = "started:";
    private static final String STEP = "step:";
    private static final String WENT = "went:";
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH);

    private final TaskPullRequestOwnership ownership;
    private final WorkOrigins origins;
    private final WorkRefs refs;
    private final WorkLinkStore links;
    private final AgentTaskStore tasks;
    private final AgentTurnStore turns;
    private final CiAutofixStore repairs;
    private final WorkspaceStore workspaces;
    private final PullRequestStore pullRequests;
    private final PrDetailStore details;
    private final PullRequestStepStore steps;
    private final WorkItemStore workItems;

    PullRequestStory(TaskPullRequestOwnership ownership, WorkOrigins origins, WorkRefs refs, WorkLinkStore links, AgentTaskStore tasks, AgentTurnStore turns,
            CiAutofixStore repairs, WorkspaceStore workspaces, PullRequestStore pullRequests, PrDetailStore details, PullRequestStepStore steps, WorkItemStore workItems)
    {
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.origins = requireNonNull(origins, "origins is null");
        this.refs = requireNonNull(refs, "refs is null");
        this.links = requireNonNull(links, "links is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.repairs = requireNonNull(repairs, "repairs is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.details = requireNonNull(details, "details is null");
        this.steps = requireNonNull(steps, "steps is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
    }

    /**
     * Adds to a pull request's history the rows that only its story has, and to what started the work the things it names.
     *
     * @param saved the rows that were saved, of which some have outlived their task
     * @param rows every row so far, by its id
     */
    void add(String workspaceId, int number, List<DecisionEvent> saved, Map<String, Entry> rows)
    {
        Optional<String> key = ownership.key(workspaceId, number);
        if (key.isEmpty()) {
            return;
        }
        String pull = key.orElseThrow();
        Set<TaskId> ids = Stream.concat(ownership.taskIds(workspaceId, number).stream(), saved.stream().flatMap(event -> event.taskId().stream()))
                .flatMap(id -> DecisionHistory.taskId(id).stream()).collect(toImmutableSet());
        List<AgentTask> found = ids.stream().flatMap(id -> tasks.find(id).stream()).collect(toImmutableList());
        Set<String> deleted = Sets.difference(ids, found.stream().map(AgentTask::id).collect(toImmutableSet())).stream().map(TaskId::toString).collect(toImmutableSet());
        // The row that stays of such a task kept its title.
        saved.forEach(event -> DecisionEvent.worker(event.id()).ifPresent(id -> rows.computeIfPresent(event.id(),
                (_, row) -> row.withLinks(ImmutableList.of(WorkRefs.deletedTask(id, event.title()))))));

        List<AgentTask> workers = found.stream().filter(AgentTask::interactive).filter(task -> worksHere(task, workspaceId, number, pull)).collect(toImmutableList());
        int asked = 0;
        for (AgentTask task : workers) {
            int count = turns.countRequested(task.id());
            asked += count;
            put(DecisionHistory.workedOn(task).withLinks(ImmutableList.of(WorkRefs.task(task, facts(task, count)))), rows);
            addReads(task, pull, rows);
        }
        // Its runs outlive a deleted task.
        List<CiAutofixRun> runs = Stream.concat(workers.stream().map(task -> task.id().toString()), deleted.stream()).flatMap(id -> repairs.listByParentTaskId(id).stream())
                .filter(run -> run.scope().pullRequest().number() == number && ownership.names(workspaceId, run.scope().pullRequest().repoFullName())).collect(toImmutableList());
        runs.forEach(run -> addRepair(run, rows));
        int repairing = runs.stream().mapToInt(CiAutofixRun::attemptsUsed).sum();
        addResult(workspaceId, number, pull, deleted.isEmpty() ? Optional.of(asked + repairing) : Optional.empty(), rows);
        // A task that was started from the pull request and worked on it is one of its own.
        links.to(pull).stream().filter(link -> link.kind() == CAME_FROM && WorkLink.taskId(link.from()).map(TaskId::valueOf).filter(ids::contains).isEmpty())
                .forEach(link -> addNext(link.from(), rows));
        Optional<PullRequest> stored = pullRequests.findByHostingRepository(WorkLink.repositoryId(pull).orElseThrow(), number);
        Stream.concat(steps.listByPullRequest(pull).stream(),
                        ids.stream().flatMap(id -> steps.listByTask(id.toString()).stream()).filter(step -> step.pullRequest().isEmpty()))
                .filter(step -> step.state() == State.DONE).forEach(step -> addStep(step, stored.map(PullRequest::htmlUrl), rows));
        stored.filter(TaskPullRequestOwnership::isEnded).ifPresent(pr -> workItems.forPullRequest(workspaceId, key(pr)).forEach(item -> addTicket(item, pr, rows)));
        rows.replaceAll((id, row) -> id.startsWith(STARTED) ? row.withLinks(started(id.substring(STARTED.length()), pull)) : row);
    }

    /** Two workspaces can watch one repository, and either may have worked on its pull request. */
    private boolean worksHere(AgentTask task, String workspaceId, int number, String pull)
    {
        return task.workspaceId().equals(Optional.of(workspaceId)) || task.workspaceId().flatMap(owner -> ownership.key(owner, number)).equals(Optional.of(pull));
    }

    private static void put(Entry row, Map<String, Entry> rows)
    {
        rows.put(row.id(), row);
    }

    private static String facts(AgentTask task, int turns)
    {
        return Stream.of(turns == 0 ? "" : count(turns, "turn"), task.terminalAt().map(at -> "ended " + DAY.format(at.atZone(ZoneId.systemDefault()))).orElse(""))
                .filter(fact -> !fact.isEmpty()).collect(joining(" · "));
    }

    private static String count(int count, String what)
    {
        return count + " " + what + (count == 1 ? "" : "s");
    }

    /** What the thing with this key came from, the first thing first, as its text says it. */
    private List<WorkRef> started(String key, String pull)
    {
        return inOrder(key, origins.of(key, Optional.of(pull))).map(refs::to).collect(toImmutableList());
    }

    private static Stream<WorkLink> inOrder(String key, List<WorkLink> from)
    {
        return from.stream().filter(link -> link.from().equals(key)).flatMap(link -> Stream.concat(inOrder(link.to(), from), Stream.of(link)));
    }

    /** What the task's agent opened, but for the pull request itself, and what it could not open until now. */
    private void addReads(AgentTask task, String pull, Map<String, Entry> rows)
    {
        String id = task.id().toString();
        List<WorkLink> saved = links.from(WorkLink.task(id));
        List<WorkLink> read = saved.stream().filter(link -> link.kind() == READ && !link.to().equals(pull)).collect(toImmutableList());
        if (!read.isEmpty()) {
            List<WorkRef> things = read.stream().map(refs::to).collect(toImmutableList());
            String names = sentence(things.stream().map(PullRequestStory::called).collect(toImmutableList()));
            put(new Entry("read:" + id, read.getLast().at(), "Read", names, Optional.of(id)).withLinks(things), rows);
        }
        List<WorkLink> unread = WorkRefs.stillUnread(saved);
        if (!unread.isEmpty()) {
            List<WorkRef> things = unread.stream().map(WorkRefs::unread).collect(toImmutableList());
            put(new Entry("unread:" + id, unread.getLast().at(), "Could not read", things.stream().map(thing -> thing.name() + ": " + thing.facts()).collect(joining("; ")),
                    Optional.of(id)).withLinks(things), rows);
        }
    }

    /** People know a ticket, an issue and a pull request by its name, and anything else by its title. */
    private static String called(WorkRef thing)
    {
        return switch (thing.kind()) {
            case WorkRef.TICKET, WorkRef.ISSUE, WorkRef.PULL_REQUEST, WorkRef.SLACK -> thing.name();
            default -> thing.title().isBlank() ? thing.name() : "“" + thing.title() + "”";
        };
    }

    private static String sentence(List<String> names)
    {
        return names.size() == 1 ? names.getFirst() : String.join(", ", names.subList(0, names.size() - 1)) + " and " + names.getLast();
    }

    /** A run that ended green after an agent worked on its failed checks. Most runs only watch them pass. */
    private void addRepair(CiAutofixRun run, Map<String, Entry> rows)
    {
        if (run.finishReason().filter(FinishReason.GREEN::equals).isEmpty() || run.attemptsUsed() == 0) {
            return;
        }
        // A check that failed again in the same way is one check.
        long checks = run.attempts().stream().flatMap(attempt -> attempt.failures().stream()).map(FailureEvidence::summary).distinct().count();
        // An ended run no longer names its task, but its turns do.
        Optional<AgentTask> task = run.attempts().reversed().stream().flatMap(attempt -> attempt.agentTurnId().stream()).findFirst()
                .flatMap(turn -> turns.find(TurnId.valueOf(turn))).map(AgentTurn::taskId).flatMap(tasks::find);
        put(new Entry("repair:" + run.id(), run.terminalAt().orElseThrow(), "Repaired", count((int) checks, "failed check"), task.map(repair -> repair.id().toString()))
                .withLinks(task.map(repair -> WorkRefs.task(repair, "")).stream().collect(toImmutableList())), rows);
    }

    private void addResult(String workspaceId, int number, String pull, Optional<Integer> turnCount, Map<String, Entry> rows)
    {
        Optional<PullRequest> ended = pullRequests.findByHostingRepository(WorkLink.repositoryId(pull).orElseThrow(), number).filter(TaskPullRequestOwnership::isEnded);
        if (ended.isEmpty()) {
            return;
        }
        PullRequest pr = ended.orElseThrow();
        Instant end = TaskPullRequestOwnership.allEnded(ImmutableList.of(pr)).orElseThrow();
        Optional<StoredPrDetail> detail = details.find(pr.id());
        Gain.Facts took = Effort.facts(pr, end, detail.map(StoredPrDetail::reviews).orElse(ImmutableList.of()), pullRequests.findCheckRepairs(pr.id()));
        // GitLab does not say which commit an approval was for.
        Optional<Integer> reviews = detail.filter(StoredPrDetail::reviewsComplete).flatMap(_ -> workspaces.findById(workspaceId)).map(Workspace::provider)
                .filter(host -> host != GITLAB).map(_ -> took.rounds());
        String how = pr.mergedAt() != null || "merged".equalsIgnoreCase(pr.state()) ? "Merged" : "Closed";
        put(new Entry("result:" + pull, end, how, after(pr.createdAt(), end), Optional.empty(), Optional.empty(), ImmutableList.of(),
                Optional.of(new Facts(turnCount, reviews, Optional.of(took.repairs())))), rows);
    }

    private static String after(Instant opened, Instant ended)
    {
        long days = ChronoUnit.DAYS.between(LocalDate.ofInstant(opened, ZoneId.systemDefault()), LocalDate.ofInstant(ended, ZoneId.systemDefault()));
        return days == 0 ? "the same day" : "after " + count((int) days, "day");
    }

    /** A task or a pull request that goes on from this one. A deleted task goes on in nothing that opens. */
    private void addNext(String key, Map<String, Entry> rows)
    {
        WorkLink.taskId(key).flatMap(id -> tasks.find(TaskId.valueOf(id)))
                .ifPresent(task -> put(next(key, task.createdAt(), Optional.of(task.id().toString()), WorkRefs.task(task, "")), rows));
        Optional<PullRequest> next = WorkLink.repositoryId(key)
                .flatMap(repository -> pullRequests.findByHostingRepository(repository, WorkLink.pullRequestNumber(key).orElseThrow()));
        next.flatMap(_ -> refs.pullRequest(key, next)).ifPresent(ref -> put(next(key, next.orElseThrow().createdAt(), Optional.empty(), ref), rows));
    }

    private static Entry next(String key, Instant began, Optional<String> taskId, WorkRef thing)
    {
        return new Entry(WENT + key, began, "Went on in", thing.title(), taskId).withLinks(ImmutableList.of(thing));
    }

    /** What a step of the pull request did, or what an agent sent at once with the user's yes. */
    private void addStep(PullRequestStep step, Optional<String> pullRequest, Map<String, Entry> rows)
    {
        if (step.action() instanceof NextTask next && step.result().isPresent()) {
            addStarted(step, next, AgendaRefs.id(step.result().orElseThrow()), rows);
            return;
        }
        // An agent wanted it at once and the user said yes to its card, which has a row of its own while the task is there.
        boolean allowed = step.author() == Author.AGENT && step.moment() == Moment.NOW && step.said().isEmpty() && step.released().isEmpty();
        StepAction action = allowed ? step.action() : pullRequest.map(step.action()::withPullRequest).orElse(step.action());
        Write write = Write.of(action, address(step), !allowed);
        // The card did not know yet what this would make. Of two that said the same, the last one before it began is its own.
        String card = DecisionHistory.LET + Write.of(action, Optional.empty(), false).sentence();
        Optional<Entry> yes = rows.values().stream().filter(row -> allowed && row.label().equals(card) && row.text().equals(write.words()) && row.taskId().equals(step.taskId()))
                .filter(row -> !row.at().isAfter(step.createdAt())).max(comparing(Entry::at));
        put(new Entry(yes.map(Entry::id).orElse(STEP + step.id()), yes.map(Entry::at).orElse(step.updatedAt()), (allowed ? DecisionHistory.LET : "") + write.sentence(),
                write.words(), step.taskId()).withLinks(write.thing().stream().collect(toImmutableList())), rows);
    }

    /** Where it opens. A new ticket that the user found themselves goes by its work item, which has it once they linked it there. */
    private Optional<String> address(PullRequestStep step)
    {
        return step.result().flatMap(result -> AgendaRefs.kind(result) != AgendaRefs.Kind.WORK ? Optional.of(result)
                : workItems.find(AgendaRefs.id(result)).flatMap(WorkItemService::source).flatMap(WorkItemLink::jiraSource).map(JiraIssueSource::url));
    }

    /** The task goes on from the pull request, so it has a row already unless it was deleted. */
    private void addStarted(PullRequestStep step, NextTask planned, String id, Map<String, Entry> rows)
    {
        Entry went = rows.get(WENT + WorkLink.task(id));
        if (went != null) {
            put(new Entry(went.id(), went.at(), "Started", went.text(), went.taskId()).withLinks(went.links()), rows);
            return;
        }
        WorkRef task = DecisionHistory.taskId(id).flatMap(tasks::find).map(found -> WorkRefs.task(found, "")).orElseGet(() -> WorkRefs.deletedTask(id, planned.title()));
        put(new Entry(STEP + step.id(), step.updatedAt(), "Started " + task.title(), "", Optional.of(id)).withLinks(ImmutableList.of(task)), rows);
    }

    private static String key(PullRequest pull)
    {
        return GoalItem.numberedKey(pull.repo(), pull.number());
    }

    /**
     * What Shifting wrote on the ticket or the issue of the work that has the pull request once that ended: the comment that the start of a task
     * chose, and the close by its rule.
     */
    private static void addTicket(WorkItem item, PullRequest pull, Map<String, Entry> rows)
    {
        Optional<WorkItemLink> source = WorkItemService.source(item);
        if (source.isEmpty()) {
            return;
        }
        List<WorkRef> thing = ImmutableList.of(WorkRefs.source(source.orElseThrow()));
        Set<String> comments = item.links().stream().filter(link -> link.updates().isPresent()).map(link -> link.reference().key())
                .flatMap(task -> Stream.of("merged", "closed without merging").map(end -> WorkItemService.update(task, end, pull.htmlUrl()) + WorkItemService.POSTED))
                .collect(toImmutableSet());
        item.history().stream().filter(event -> comments.contains(event.operationId())).forEach(event -> put(new Entry(STEP + event.operationId(), event.at(),
                "Commented on " + source.orElseThrow().reference().label(), event.detail().replaceFirst("^Posted an update\\. ", ""), Optional.empty()).withLinks(thing), rows));
        WorkItemService.closedAfter(item, key(pull)).filter(event -> !event.detail().endsWith(WorkItemService.ALREADY_DONE))
                .ifPresent(event -> put(new Entry(STEP + item.id() + ":closed", event.at(), event.detail().replaceFirst("^Moved ", "Set "), "", Optional.empty())
                        .withLinks(thing), rows));
    }
}
