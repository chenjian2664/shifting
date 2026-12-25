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
package io.github.shiftinglabs.shifting.app.steps;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.app.agent.IssueDevelopmentService;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.workitem.GoalItemState;
import io.github.shiftinglabs.shifting.app.workitem.GoalItemView;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemClosing;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemView;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink.PullRequestUpdates;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static io.github.shiftinglabs.shifting.app.workspace.WorkspaceException.requireWorkspace;
import static java.util.Objects.requireNonNull;

/**
 * The tickets and issues that a pull request is for, and what happens to them when it merges. That is the close rule of the work that has them,
 * so the pull request's page and the work's own page change one thing.
 */
@Service
public class TicketSteps
{
    /**
     * A ticket or an issue of the pull request.
     *
     * @param key as a work item names it
     * @param status what its site says of it now, such as "In Progress"
     * @param workItemId the work that has it; empty while there is none
     * @param closing where its close rule stands; empty without a rule
     * @param waitsFor the other pull requests that have to end first
     * @param closedAt when its rule closed it
     * @param comment the comment on it that the start of a task chose for the pull request's end
     */
    public record Ticket(GoalItemKind kind, String key, String label, String title, Optional<String> url, String status, Optional<String> workItemId, long revision,
            Optional<WorkItemClosing> closing, List<String> waitsFor, Optional<Instant> closedAt, Optional<EndComment> comment) {}

    /** A ticket whose rule an agent set in this turn of its task. */
    public record Ruled(String turnId, Ticket ticket) {}

    /** What became of a comment, in the words that steps have for it. */
    public record EndComment(String taskId, State state, Optional<String> detail) {}

    private final WorkItemService work;
    private final WorkspaceStore workspaces;
    private final WorkOrigins origins;
    private final TaskPullRequestOwnership ownership;
    private final JiraService jira;
    private final IssueDevelopmentService development;
    private final Clock clock;

    public TicketSteps(WorkItemService work, WorkspaceStore workspaces, WorkOrigins origins, TaskPullRequestOwnership ownership, JiraService jira,
            IssueDevelopmentService development, Clock clock)
    {
        this.work = requireNonNull(work, "work is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.origins = requireNonNull(origins, "origins is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.jira = requireNonNull(jira, "jira is null");
        this.development = requireNonNull(development, "development is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** Those of the work that has the pull request, or a task of it, then the tickets that its tasks came from. */
    public List<Ticket> list(String workspaceId, int number)
    {
        String pull = key(workspaceId, number);
        Map<String, Ticket> tickets = new LinkedHashMap<>();
        for (WorkItemView view : work(workspaceId, number, pull).values()) {
            WorkItem item = work.requireItem(workspaceId, view.id());
            ticket(view, item, Optional.of(pull)).ifPresent(ticket -> tickets.put(source(item).orElseThrow().identity(), ticket));
        }
        cameFrom(workspaceId, number).filter(ticket -> !tickets.containsKey(WorkLink.jira(ticket.cloudId(), ticket.id())))
                .forEach(ticket -> tickets.put(WorkLink.jira(ticket.cloudId(), ticket.id()), new Ticket(GoalItemKind.JIRA,
                        GoalItem.jiraKey(ticket.connectionId(), ticket.cloudId(), ticket.id()), ticket.key(), ticket.title(), Optional.of(ticket.url()), ticket.status().name(),
                        Optional.empty(), 0, Optional.empty(), ImmutableList.of(), Optional.empty(), Optional.empty())));
        return ImmutableList.copyOf(tickets.values());
    }

    private Optional<Ticket> ticket(WorkItemView view, WorkItem item, Optional<String> pull)
    {
        return source(item).flatMap(source -> view.links().stream().filter(link -> link.key().equals(source.reference().key())).findFirst())
                .map(link -> new Ticket(link.kind(), link.key(), link.label(), link.title(), link.url(), link.status(), Optional.of(view.id()), view.revision(), view.closing(),
                        others(view, pull), closedAt(item), pull.flatMap(key -> endComment(item, view, key))));
    }

    /**
     * Sets what happens to a ticket or an issue once the pull request delivers it, or that nothing does.
     *
     * @param revision of the work that has it, as it was shown
     */
    public void set(String workspaceId, int number, GoalItemKind kind, String key, long revision, Optional<CloseRule> rule)
    {
        Optional<Ticket> shown = list(workspaceId, number).stream().filter(ticket -> ticket.kind() == kind && ticket.key().equals(key)).findFirst();
        Ticket ticket = shown.orElseThrow(() -> new IllegalArgumentException("This pull request has no such ticket any more"));
        if (rule.isEmpty()) {
            ticket.workItemId().ifPresent(id -> work.setCloseRule(workspaceId, id, revision, rule));
            return;
        }
        if (kind == GoalItemKind.JIRA) {
            jira.requireAllowed(workspaceId, key.split(":", 3)[1]);
        }
        WorkItemLink source = ticket.workItemId().map(id -> source(work.requireItem(workspaceId, id)).orElseThrow()).orElseGet(() -> ticket(key));
        work.closeWith(workspaceId, source, GoalItemKind.PULL_REQUEST, key(workspaceId, number), rule.orElseThrow(), Optional.empty());
    }

    /**
     * Sets what happens to a ticket once the work of a task merges: by its pull request, or by the task while that is still to come.
     *
     * @param turnId the turn in which the user asked for it
     * @return the work that has the ticket now
     */
    public WorkItemView set(AgentTask task, TurnId turnId, JiraIssue ticket, CloseRule rule)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        rule.status().ifPresent(status -> JiraService.requireDone(jira.detail(ticket.connectionId(), ticket.cloudId(), ticket.id(), true), status));
        return ownership.linkedPullRequest(task)
                .map(pull -> work.closeWith(workspaceId, link(ticket), GoalItemKind.PULL_REQUEST, key(workspaceId, pull.number()), rule, Optional.of(turnId.toString())))
                .orElseGet(() -> work.closeWith(workspaceId, link(ticket), GoalItemKind.TASK, task.id().toString(), rule, Optional.of(turnId.toString())));
    }

    /** The work whose issue or ticket is closed when the pull request of a task merges, or the one that it will open. */
    public List<WorkItemView> ruled(AgentTask task)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        Stream<WorkItemView> own = work.forTask(task.id().toString()).filter(item -> item.workspaceId().equals(workspaceId)).map(work::view).stream();
        Stream<WorkItemView> linked = ownership.linkedPullRequest(task).stream()
                .flatMap(pull -> work(workspaceId, pull.number(), key(workspaceId, pull.number())).values().stream());
        return Stream.concat(own, linked).filter(item -> item.closing().isPresent())
                .collect(toImmutableMap(WorkItemView::id, item -> item, (first, _) -> first)).values().asList();
    }

    /** The same for the conversation of the task, which shows a rule at the turn that set it. */
    public List<Ruled> ruledInTurns(AgentTask task)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        Optional<String> pull = ownership.linkedPullRequest(task).map(found -> key(workspaceId, found.number()));
        ImmutableList.Builder<Ruled> ruled = ImmutableList.builder();
        for (WorkItemView view : ruled(task)) {
            WorkItem item = work.requireItem(workspaceId, view.id());
            Optional<String> turn = item.history().reversed().stream().map(WorkItemEvent::operationId).filter(id -> id.startsWith(WorkItemService.IN_TURN)).findFirst()
                    .map(id -> id.split(":")[1]);
            turn.flatMap(id -> ticket(view, item, pull).map(ticket -> new Ruled(id, ticket))).ifPresent(ruled::add);
        }
        return ruled.build();
    }

    /** Nothing happens to the issue or ticket of this work any more. */
    public void drop(WorkItemView item)
    {
        work.setCloseRule(item.workspaceId(), item.id(), item.revision(), Optional.empty());
    }

    private WorkItemLink ticket(String key)
    {
        String[] parts = key.split(":", 3);
        return link(jira.issue(parts[0], parts[1], parts[2]));
    }

    private WorkItemLink link(JiraIssue issue)
    {
        return GoalReferenceReader.jiraLink(new JiraIssueSource(issue.connectionId(), issue.cloudId(), issue.id(), issue.key(), issue.url(), issue.title(), issue.body(),
                issue.updatedAt()), clock.instant());
    }

    /** The comment on a merge is not wanted any more. */
    public void dropComment(String workspaceId, String workItemId, String taskId)
    {
        work.withoutEndComment(workspaceId, workItemId, taskId);
    }

    /** The user's click on a comment that was not posted, or that nobody confirmed. */
    public void commentAgain(String workspaceId, int number, String workItemId, String taskId)
    {
        String pull = key(workspaceId, number);
        String url = work.view(work.requireItem(workspaceId, workItemId)).links().stream().filter(link -> link.key().equalsIgnoreCase(pull)).flatMap(link -> link.url().stream())
                .findFirst().orElseThrow(() -> new IllegalArgumentException("This work has no such pull request any more"));
        development.commentAgain(workspaceId, workItemId, taskId, url);
    }

    private String key(String workspaceId, int number)
    {
        Workspace workspace = requireWorkspace(workspaces, workspaceId);
        return GoalItem.numberedKey(workspace.monitoredRepository().fullName(), number);
    }

    private Map<String, WorkItemView> work(String workspaceId, int number, String pull)
    {
        return Stream.concat(work.forPullRequest(workspaceId, pull).stream(),
                        ownership.makers(workspaceId, number).stream().flatMap(task -> work.forTask(task).stream()).filter(item -> item.workspaceId().equals(workspaceId))
                                .map(work::view))
                .filter(item -> item.state() != WorkItem.State.DROPPED).collect(toImmutableMap(WorkItemView::id, item -> item, (first, _) -> first));
    }

    /** What the pull request's tasks came from, also through a page, a Slack question or an earlier round. */
    private Stream<JiraIssue> cameFrom(String workspaceId, int number)
    {
        Map<String, JiraIssue> known = jira.cachedIssues().stream()
                .collect(toImmutableMap(issue -> WorkLink.jira(issue.cloudId(), issue.id()), issue -> issue, (first, _) -> first));
        return ownership.makers(workspaceId, number).stream()
                .flatMap(task -> origins.of(WorkLink.task(task), ownership.key(workspaceId, number)).stream())
                .flatMap(link -> Optional.ofNullable(known.get(link.to())).stream()).distinct();
    }

    /** One of the same repository goes by its number. */
    private static List<String> others(WorkItemView view, Optional<String> pull)
    {
        String own = pull.orElse("#");
        String repository = own.substring(0, own.lastIndexOf('#') + 1);
        return view.links().stream().filter(link -> link.kind() == GoalItemKind.PULL_REQUEST && link.state() == GoalItemState.WORKING && !link.key().equalsIgnoreCase(own))
                .map(link -> link.key().startsWith(repository) ? link.label() : link.key()).collect(toImmutableList());
    }

    private static Optional<Instant> closedAt(WorkItem item)
    {
        return item.history().reversed().stream().filter(event -> event.operationId().startsWith(WorkItemService.CLOSED)).map(WorkItemEvent::at).findFirst();
    }

    private static Optional<WorkItemLink> source(WorkItem item)
    {
        return item.links().stream().filter(link -> link.reference().kind() == GoalItemKind.ISSUE || link.reference().kind() == GoalItemKind.JIRA).findFirst();
    }

    /** Only the pull request that a task published gets the comment that its start chose. */
    private static Optional<EndComment> endComment(WorkItem item, WorkItemView view, String pull)
    {
        Map<String, WorkItemEvent> history = item.history().stream().collect(toImmutableMap(WorkItemEvent::operationId, event -> event, (first, _) -> first));
        String url = view.links().stream().filter(link -> link.key().equalsIgnoreCase(pull)).map(GoalItemView::url).flatMap(Optional::stream).findFirst().orElse("");
        return item.links().stream().filter(link -> link.updates().filter(PullRequestUpdates::commentOnClose).isPresent()).map(link -> link.reference().key())
                .filter(task -> history.containsKey(WorkItemService.publication(task, pull))).findFirst().map(task -> {
                    String operation = WorkItemService.update(task, "merged", url);
                    State state = history.containsKey(operation + WorkItemService.POSTED) ? State.DONE
                            : history.containsKey(operation + WorkItemService.NOT_POSTED) ? State.FAILED : history.containsKey(operation) ? State.UNSURE : State.PLANNED;
                    return new EndComment(task, state, Optional.ofNullable(history.get(operation + WorkItemService.NOT_POSTED)).map(WorkItemEvent::detail));
                });
    }
}
