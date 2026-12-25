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
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentUnitOfWork;
import io.github.shiftinglabs.shifting.app.agent.IssueDevelopmentService;
import io.github.shiftinglabs.shifting.app.items.PullRequestTickets;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.workitem.GoalItemState;
import io.github.shiftinglabs.shifting.app.workitem.GoalItemView;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemCloser;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemClosing;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemView;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink.PullRequestUpdates;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Consumer;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.workspace.WorkspaceException.requireWorkspace;
import static java.util.Objects.requireNonNull;

/**
 * The tickets and issues that a pull request is for, and what happens to them when it merges. That is the close rule of the work that has them,
 * so the pull request's page and the work's own page change one thing.
 */
@Service
public class TicketSteps
{
    /** The comment on a ticket whose task has no pull request yet, with the mark that the words of a step have for it. */
    private static final String BEFORE_THE_PULL_REQUEST = "The work is done:\n- " + StepAction.PULL_REQUEST;

    /**
     * A ticket or an issue of the pull request.
     *
     * @param key as a work item names it
     * @param status what its site says of it now, such as "In Progress"
     * @param workItemId the work that has it; empty while there is none
     * @param closing where its close rule stands for this pull request; empty without a rule
     * @param waitsFor the other pull requests that have to end first
     * @param closedAt when its rule closed it
     * @param comment the comment on it that the start of a task chose for the pull request's end
     * @param says the words of the comment on it once the pull request merges, as they would read now, also when none is chosen
     * @param ruleSays the same for the comment of its rule, which is all that goes out once the user has set one
     */
    public record Ticket(GoalItemKind kind, String key, String label, String title, Optional<String> url, String status, Optional<String> workItemId, long revision,
            Optional<WorkItemClosing> closing, List<String> waitsFor, Optional<Instant> closedAt, Optional<EndComment> comment, String says, String ruleSays) {}

    /**
     * A ticket whose rule an agent set in this turn of its task.
     *
     * @param first whether nothing was chosen for it before, so that taking the rule away undoes the turn
     * @param pull the pull request that it is for; empty while the task has none
     */
    public record Ruled(String turnId, Ticket ticket, boolean first, Optional<StepPull> pull) {}

    /** What became of a comment, in the words that steps have for it: failed when it surely is not there, unsure when nobody knows. */
    public record EndComment(String taskId, State state, Optional<String> detail) {}

    private final WorkItemService work;
    private final WorkItemCloser closer;
    private final WorkspaceStore workspaces;
    private final PullRequestTickets behind;
    private final TaskPullRequestOwnership ownership;
    private final JiraService jira;
    private final IssueDevelopmentService development;
    private final AgentUnitOfWork unitOfWork;
    private final Clock clock;

    public TicketSteps(WorkItemService work, WorkItemCloser closer, WorkspaceStore workspaces, PullRequestTickets behind, TaskPullRequestOwnership ownership, JiraService jira,
            IssueDevelopmentService development, AgentUnitOfWork unitOfWork, Clock clock)
    {
        this.work = requireNonNull(work, "work is null");
        this.closer = requireNonNull(closer, "closer is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.behind = requireNonNull(behind, "behind is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.jira = requireNonNull(jira, "jira is null");
        this.development = requireNonNull(development, "development is null");
        this.unitOfWork = requireNonNull(unitOfWork, "unitOfWork is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** Those of the work that has the pull request, or a task of it, then the other tickets on which its page counts new comments. */
    public List<Ticket> list(String workspaceId, int number)
    {
        String pull = key(workspaceId, number);
        Map<String, Ticket> tickets = new LinkedHashMap<>();
        Set<String> taken = new HashSet<>();
        for (WorkItemView view : work(workspaceId, number, pull).values()) {
            WorkItem item = work.requireItem(workspaceId, view.id());
            // Work closes only its first source, so another ticket on it gets no rule of its own.
            item.links().stream().map(WorkItemLink::identity).forEach(taken::add);
            WorkItemService.source(item).ifPresent(source -> ticket(view, item, source, Optional.of(pull)).ifPresent(ticket -> tickets.put(source.identity(), ticket)));
        }
        for (PullRequestTickets.News ticket : behind.newComments(workspaceId, number)) {
            String identity = WorkLink.jira(ticket.cloudId(), ticket.issueId());
            if (!taken.contains(identity)) {
                String says = WorkItemCloser.comment(work.pullsWith(workspaceId, identity, pull));
                tickets.putIfAbsent(identity, new Ticket(GoalItemKind.JIRA, GoalItem.jiraKey(ticket.connectionId(), ticket.cloudId(), ticket.issueId()), ticket.key(),
                        ticket.title(), jira.cachedIssue(ticket.cloudId(), ticket.issueId()).map(JiraIssue::url), ticket.status(), Optional.empty(), 0, Optional.empty(),
                        ImmutableList.of(), Optional.empty(), Optional.empty(), says, says));
            }
        }
        return ImmutableList.copyOf(tickets.values());
    }

    private Optional<Ticket> ticket(WorkItemView view, WorkItem item, WorkItemLink source, Optional<String> pull)
    {
        Optional<GoalItemView> own = pull.flatMap(key -> pull(view, key));
        // Work that is over goes on for one that is still open, in a round of its own, and what was closed before is not for it.
        boolean next = pull.filter(key -> own.filter(found -> found.state() == GoalItemState.MERGED || found.state() == GoalItemState.ENDED).isEmpty()
                && WorkItemService.goesOnFor(item, key)).isPresent();
        boolean current = !next && own.filter(found -> !WorkItemService.currentPulls(view.links(), view.history()).contains(found)).isEmpty();
        Optional<WorkItemEvent> closed = pull.flatMap(key -> WorkItemService.closedAfter(item, key)).or(() -> current ? WorkItemService.closed(item) : Optional.empty());
        Optional<EndComment> comment = own.flatMap(found -> endComment(item, found));
        List<GoalItemView> pulls = pull.filter(_ -> own.isEmpty()).map(key -> work.pullsWith(view.workspaceId(), source.identity(), key))
                .orElseGet(() -> WorkItemService.currentPulls(view.links(), view.history()));
        String ruleSays = pull.isEmpty() && pulls.isEmpty() ? BEFORE_THE_PULL_REQUEST : closer.comment(view, pulls);
        return view.links().stream().filter(link -> link.key().equals(source.reference().key())).findFirst()
                .map(link -> new Ticket(link.kind(), link.key(), link.label(), link.title(), link.url(), link.status(), Optional.of(view.id()), view.revision(),
                        closing(view, link.label(), current, closed), others(view, pull), closed.map(WorkItemEvent::at), comment,
                        says(view, own, comment, pulls, ruleSays), ruleSays));
    }

    /**
     * What the end of a pull request led to stays on its page while the work goes on in another round, also when the user takes the rule of that away.
     * That rule is not for this pull request.
     */
    private static Optional<WorkItemClosing> closing(WorkItemView view, String label, boolean current, Optional<WorkItemEvent> closed)
    {
        CloseRule rule = view.closing().map(WorkItemClosing::rule).orElseGet(() -> new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), false));
        return closed.map(event -> new WorkItemClosing(rule, label, WorkItemClosing.Stage.CLOSED, event.detail(), false)).or(() -> view.closing().filter(_ -> current));
    }

    /** The comment that a start chose goes out first, and then the one of the rule only tells of other pull requests. */
    private static String says(WorkItemView view, Optional<GoalItemView> own, Optional<EndComment> comment, List<GoalItemView> pulls, String ruleSays)
    {
        boolean ruled = view.closing().filter(closing -> closing.rule().comment()).isPresent();
        return own.filter(_ -> comment.isPresent() && (!ruled || pulls.size() == 1))
                .flatMap(pull -> pull.url().map(url -> IssueDevelopmentService.words(WorkItemService.ended(merges(pull)), url))).orElse(ruleSays);
    }

    /**
     * Sets what happens to a ticket or an issue at the end of the pull request, or that nothing does. The user's word covers all of it, so a comment
     * that the start of a task chose does not go out beside it.
     *
     * @param revision of the work that has it, as it was shown
     */
    public void set(String workspaceId, int number, GoalItemKind kind, String key, long revision, Optional<CloseRule> rule)
    {
        Ticket ticket = list(workspaceId, number).stream().filter(shown -> shown.kind() == kind && shown.key().equals(key)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("This pull request has no such ticket any more"));
        if (rule.isPresent() && kind == GoalItemKind.JIRA) {
            jira.requireAllowed(workspaceId, key.split(":", 3)[1]);
            rule.flatMap(CloseRule::status).ifPresent(status -> jira.requireDoneStatus(issue(key), status));
        }
        // Read before the unit of work, which has the only connection to the database and must not wait for Jira.
        Optional<WorkItemLink> source = rule.map(_ -> ticket.workItemId().flatMap(id -> WorkItemService.source(work.requireItem(workspaceId, id)))
                .orElseGet(() -> link(issue(key))));
        unitOfWork.execute(() -> {
            if (ticket.workItemId().map(id -> work.requireItem(workspaceId, id).revision()).orElse(0L) != revision) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, ticket.label() + " changed meanwhile. Look at it again.");
            }
            source.ifPresentOrElse(from -> work.withoutEndComments(workspaceId,
                            work.closeWith(workspaceId, from, GoalItemKind.PULL_REQUEST, key(workspaceId, number), rule.orElseThrow(), Optional.empty()).id()),
                    () -> ticket.workItemId().ifPresent(id -> {
                        work.setCloseRule(workspaceId, id, revision, rule);
                        work.withoutEndComments(workspaceId, id);
                    }));
            return null;
        });
    }

    /**
     * Sets what happens to a ticket once the work of a task merges: by its pull request, or by the task while that is still to come. As with the
     * user's own choice, a comment that the start of a task chose does not go out beside it.
     *
     * @param turnId the turn in which the user asked for it
     * @return the work that has the ticket now
     * @throws IllegalArgumentException when no merge is to come any more
     */
    public WorkItemView set(AgentTask task, TurnId turnId, JiraIssue ticket, CloseRule rule)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        rule.status().ifPresent(status -> jira.requireDoneStatus(ticket, status));
        Optional<PullRequest> pull = ownership.ownPullRequest(task);
        checkArgument(pull.filter(PullRequestSteps::merged).isEmpty(), "This task's pull request has merged already, so that is no moment to wait for. "
                + "Change the ticket's status now, or start a new task for what is still to do");
        return unitOfWork.execute(() -> {
            // One that closed without a merge may be followed by another one of the task.
            WorkItemView ruled = pull.filter(TaskPullRequestOwnership::isOpen)
                    .map(open -> work.closeWith(workspaceId, link(ticket), GoalItemKind.PULL_REQUEST, key(workspaceId, open.number()), rule, Optional.of(turnId.toString())))
                    .orElseGet(() -> work.closeWith(workspaceId, link(ticket), GoalItemKind.TASK, task.id().toString(), rule, Optional.of(turnId.toString())));
            work.withoutEndComments(workspaceId, ruled.id());
            return ruled;
        });
    }

    /** Whether what a merge does to a ticket was settled since the user wrote what an agent goes by, so that this rule does not follow from that any more. */
    public boolean isSettled(JiraIssue ticket, CloseRule rule, Instant wrote)
    {
        return work.with(WorkLink.jira(ticket.cloudId(), ticket.id()))
                .filter(item -> WorkItemService.isSettled(item.history(), item.closeRule(), Optional.of(rule), wrote)).isPresent();
    }

    /** The same for taking the rule of some work away. */
    public static boolean isSettled(WorkItemView item, Instant wrote)
    {
        return WorkItemService.isSettled(item.history(), item.closing().map(WorkItemClosing::rule), Optional.empty(), wrote);
    }

    /** Why a merge may not get the ticket into a status, although it is a done one: Jira did not offer it when it was last read. */
    public Optional<String> notOffered(JiraIssue ticket, String status)
    {
        return JiraService.offers(jira.detail(ticket.connectionId(), ticket.cloudId(), ticket.id(), false), status) ? Optional.empty()
                : Optional.of("Jira does not offer " + status + " for " + ticket.key() + " now. If that is still so at the merge, the ticket stays and Shifting asks the user.");
    }

    /** The work whose issue or ticket is closed when the pull request of a task merges, or the one that it will open. */
    public List<WorkItemView> ruled(AgentTask task)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        Stream<WorkItemView> own = work.forTask(task.id().toString()).filter(item -> item.workspaceId().equals(workspaceId)).map(work::view).stream();
        Stream<WorkItemView> linked = ownership.ownPullRequest(task).filter(pull -> !TaskPullRequestOwnership.isAbandoned(pull)).stream()
                .flatMap(pull -> work(workspaceId, pull.number(), key(workspaceId, pull.number())).values().stream());
        return Stream.concat(own, linked).filter(item -> item.closing().isPresent())
                .collect(toImmutableMap(WorkItemView::id, item -> item, (first, _) -> first)).values().asList();
    }

    /**
     * The same for the conversation of the task, which shows a rule at the turn that set it. A task may go on with another pull request, and what the
     * merge of the first one did stays at the turn that asked for that.
     */
    public List<Ruled> ruledInTurns(AgentTask task)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        String taskId = task.id().toString();
        Map<String, Ruled> ruled = new LinkedHashMap<>();
        Consumer<Ruled> keep = found -> ruled.putIfAbsent(found.turnId() + found.ticket().key(), found);
        for (PullRequest pull : ownership.ownPullRequests(task)) {
            String key = key(workspaceId, pull.number());
            for (WorkItemView view : work(workspaceId, pull.number(), key).values()) {
                WorkItem item = work.requireItem(workspaceId, view.id());
                // After one that closed without a merge, the work of the task waits for the next one.
                boolean waits = TaskPullRequestOwnership.isAbandoned(pull) && view.links().stream().anyMatch(link -> link.kind() == GoalItemKind.TASK && link.key().equals(taskId));
                if (!waits && !(TaskPullRequestOwnership.isOpen(pull) && WorkItemService.goesOnFor(item, key))) {
                    ruled(view, item, Optional.of(key), Optional.of(StepPull.of(pull))).ifPresent(keep);
                }
            }
        }
        work.forTask(taskId).filter(item -> item.workspaceId().equals(workspaceId))
                .flatMap(item -> ruled(work.view(item), item, Optional.empty(), Optional.empty())).ifPresent(keep);
        return ImmutableList.copyOf(ruled.values());
    }

    private Optional<Ruled> ruled(WorkItemView view, WorkItem item, Optional<String> key, Optional<StepPull> pull)
    {
        return WorkItemService.ruledIn(item, key).flatMap(turn -> WorkItemService.source(item).flatMap(source -> ticket(view, item, source, key))
                .filter(ticket -> ticket.closing().isPresent()).map(ticket -> new Ruled(turn.turnId(), ticket, turn.first(), pull)));
    }

    /** Nothing happens to the issue or ticket of this work any more. */
    public void drop(WorkItemView item)
    {
        unitOfWork.execute(() -> {
            work.setCloseRule(item.workspaceId(), item.id(), item.revision(), Optional.empty());
            work.withoutEndComments(item.workspaceId(), item.id());
            return null;
        });
    }

    /** A ticket by the key that a work item has for it. One that this account has not read yet is read now. */
    private JiraIssue issue(String key)
    {
        String[] parts = key.split(":", 3);
        return jira.cachedIssue(parts[1], parts[2]).filter(issue -> issue.connectionId().equals(parts[0])).orElseGet(() -> jira.refreshIssue(parts[0], parts[1], parts[2]));
    }

    private WorkItemLink link(JiraIssue issue)
    {
        return GoalReferenceReader.jiraLink(new JiraIssueSource(issue.connectionId(), issue.cloudId(), issue.id(), issue.key(), issue.url(), issue.title(), issue.body(),
                issue.updatedAt()), clock.instant());
    }

    /** The comment on a merge is not wanted any more. */
    public void dropComment(String workspaceId, String workItemId)
    {
        work.withoutEndComments(workspaceId, workItemId);
    }

    /** The user's click on a comment that was not posted or, after they looked for it, on one that nobody confirmed. */
    public void commentAgain(String workspaceId, int number, String workItemId, String taskId)
    {
        GoalItemView pull = tried(workspaceId, number, workItemId, taskId, ImmutableSet.of(State.FAILED, State.UNSURE), "This comment needs no other try");
        development.commentAgain(workspaceId, workItemId, taskId, pull.url().orElseThrow(), merges(pull));
    }

    /** The user looked, and the comment that nobody confirmed is there. */
    public void commentFound(String workspaceId, int number, String workItemId, String taskId)
    {
        GoalItemView pull = tried(workspaceId, number, workItemId, taskId, ImmutableSet.of(State.UNSURE), "Nobody has to look for this comment");
        development.commentFound(workspaceId, workItemId, taskId, pull.url().orElseThrow(), merges(pull));
    }

    /** The pull request, when the comment about its end stands in one of these states. */
    private GoalItemView tried(String workspaceId, int number, String workItemId, String taskId, Set<State> states, String otherwise)
    {
        WorkItem item = work.requireItem(workspaceId, workItemId);
        GoalItemView pull = pull(work.view(item), key(workspaceId, number)).orElseThrow(() -> new IllegalArgumentException("This work has no such pull request any more"));
        checkArgument(endComment(item, pull).filter(comment -> comment.taskId().equals(taskId) && states.contains(comment.state())).isPresent(), otherwise);
        return pull;
    }

    private static Optional<GoalItemView> pull(WorkItemView view, String key)
    {
        return view.links().stream().filter(link -> link.kind() == GoalItemKind.PULL_REQUEST && link.key().equalsIgnoreCase(key)).findFirst();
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

    /** What the end waits for besides: other pull requests, where one of the same repository goes by its number, and the user on work that they accept themselves. */
    private static List<String> others(WorkItemView view, Optional<String> pull)
    {
        String own = pull.orElse("#");
        String repository = own.substring(0, own.lastIndexOf('#') + 1);
        Stream<String> pulls = view.links().stream()
                .filter(link -> link.kind() == GoalItemKind.PULL_REQUEST && link.state() == GoalItemState.WORKING && !link.key().equalsIgnoreCase(own))
                .map(link -> link.key().startsWith(repository) ? link.label() : link.key());
        return Stream.concat(pulls, Stream.of("your yes to the result")
                .filter(_ -> view.completionRule() == WorkItem.CompletionRule.ACCEPTED_RESULT && view.state() != WorkItem.State.DONE)).collect(toImmutableList());
    }

    /**
     * Only the pull request that a task published gets the comment that its start chose. After several tries the last one tells what became of it. One
     * that is there stays, also when the user wants no more of them.
     */
    private static Optional<EndComment> endComment(WorkItem item, GoalItemView pull)
    {
        Set<String> done = item.history().stream().map(WorkItemEvent::operationId).collect(toImmutableSet());
        return item.links().stream().filter(link -> done.contains(WorkItemService.publication(link.reference().key(), pull.key()))).findFirst().flatMap(link -> {
            String task = link.reference().key();
            boolean chosen = link.updates().filter(PullRequestUpdates::commentOnClose).isPresent();
            String operation = WorkItemService.update(task, WorkItemService.ended(merges(pull)), pull.url().orElse(""));
            Optional<EndComment> tried = item.history().reversed().stream().filter(event -> event.operationId().startsWith(operation)).findFirst()
                    .map(last -> endComment(task, last));
            return tried.or(() -> Optional.of(new EndComment(task, State.PLANNED, Optional.empty()))).filter(comment -> chosen || comment.state() == State.DONE);
        });
    }

    private static EndComment endComment(String task, WorkItemEvent last)
    {
        String tried = last.operationId();
        if (tried.endsWith(WorkItemService.POSTED)) {
            return new EndComment(task, State.DONE, Optional.empty());
        }
        if (tried.endsWith(WorkItemService.NOT_POSTED)) {
            return new EndComment(task, State.FAILED, Optional.of(last.detail()));
        }
        // The answer got lost, or none came before Shifting stopped.
        return new EndComment(task, State.UNSURE, Optional.of(last.detail()).filter(_ -> tried.endsWith(WorkItemService.UNCONFIRMED)));
    }

    /** One that is open may still merge. */
    private static boolean merges(GoalItemView pull)
    {
        return pull.state() != GoalItemState.ENDED;
    }
}
