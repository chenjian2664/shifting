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
package io.github.shiftinglabs.shifting.app.items;

import com.google.common.base.Splitter;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentStorageException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskSummary;
import io.github.shiftinglabs.shifting.agent.core.store.AgentApprovalStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agenda.AgendaReader;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.agent.RelatedWorkspaceWork;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskRequests;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import io.github.shiftinglabs.shifting.core.domain.Epic;
import io.github.shiftinglabs.shifting.core.domain.EpicChild;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemContextLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.store.EpicStore;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueStore;
import io.github.shiftinglabs.shifting.core.store.TaskPullRequestLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest.QUESTION_TOOL;
import static io.github.shiftinglabs.shifting.app.items.ItemText.day;
import static io.github.shiftinglabs.shifting.app.items.ItemText.quoted;
import static io.github.shiftinglabs.shifting.app.items.ItemText.time;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceAccess.NOT_ALLOWED;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/** What only Shifting keeps: tasks, work items and Epics, each open to the tasks of its own repository. */
@Component
class OwnItems
        implements ItemReader
{
    private static final Pattern NAME = Pattern.compile("\\b(?:task|work|epic):[\\w.:-]*\\w");

    private final AgentTaskStore tasks;
    private final TaskRequests requests;
    private final WorkItemStore workItems;
    private final EpicStore epics;
    private final AgendaReader agenda;
    private final RelatedWorkspaceWork splits;
    private final TaskPullRequestOwnership ownership;
    private final RepositoryIssueStore issues;
    private final WorkLinkStore links;
    private final AgentApprovalStore approvals;
    private final TaskPullRequestLinkStore linked;
    private final HeldSources held;

    OwnItems(AgentTaskStore tasks, TaskRequests requests, WorkItemStore workItems, EpicStore epics, AgendaReader agenda, RelatedWorkspaceWork splits,
            TaskPullRequestOwnership ownership, RepositoryIssueStore issues, WorkLinkStore links, AgentApprovalStore approvals, TaskPullRequestLinkStore linked, HeldSources held)
    {
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.requests = requireNonNull(requests, "requests is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
        this.epics = requireNonNull(epics, "epics is null");
        this.agenda = requireNonNull(agenda, "agenda is null");
        this.splits = requireNonNull(splits, "splits is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.issues = requireNonNull(issues, "issues is null");
        this.links = requireNonNull(links, "links is null");
        this.approvals = requireNonNull(approvals, "approvals is null");
        this.linked = requireNonNull(linked, "linked is null");
        this.held = requireNonNull(held, "held is null");
    }

    @Override
    public Optional<String> name(Viewer viewer, String asked)
    {
        if (!NAME.matcher(asked).matches()) {
            return Optional.empty();
        }
        if (about(viewer, asked).isEmpty()) {
            throw new ItemUnavailableException("no longer kept, or not of this repository");
        }
        return Optional.of(asked);
    }

    @Override
    public List<String> named(Viewer viewer, String text, Optional<String> home)
    {
        return NAME.matcher(text).results().map(MatchResult::group).filter(name -> about(viewer, name).isPresent()).distinct().collect(toImmutableList());
    }

    /** The user's own words on an issue or a ticket, and the Epic it is in. */
    @Override
    public List<Item.Link> naming(Viewer viewer, Item item, List<String> parts, Predicate<String> names)
    {
        return workItems.findByIdentity(item.key()).filter(work -> work.workspaceId().equals(viewer.workspaceId())).filter(OwnItems::saysMore)
                .map(work -> new Item.Link(LookUp.NAMES_IT, AgendaRefs.work(work.id()))).stream().collect(toImmutableList());
    }

    /** What Shifting keeps of a ticket is as closed as the ticket, and what a task answered is as closed as what it read. */
    @Override
    public Optional<String> limit(Viewer viewer, String name)
    {
        return name.equals(AgendaRefs.task(viewer.task().id().toString())) ? Optional.empty() : held.refusal(viewer.workspaceId(), name).map(_ -> NOT_ALLOWED);
    }

    @Override
    public Optional<String> closed(Viewer viewer, String name)
    {
        return isPrivate(viewer, name) ? given(viewer, name).closed(names(name)) : Optional.empty();
    }

    @Override
    public Optional<WorkRef> line(Viewer viewer, String name)
    {
        return about(viewer, name);
    }

    @Override
    public String kind(Viewer viewer, String name)
    {
        return switch (AgendaRefs.kind(name)) {
            case TASK -> WorkRef.TASK;
            case WORK -> WorkRef.WORK_ITEM;
            default -> WorkRef.EPIC;
        };
    }

    /** Its title, kind and state, when it is of the task's own repository. */
    private Optional<WorkRef> about(Viewer viewer, String name)
    {
        String id = AgendaRefs.id(name);
        return switch (AgendaRefs.kind(name)) {
            case TASK -> task(viewer, id).map(task -> ref(viewer, name, task.title(), state(task)));
            case WORK -> work(viewer, id).map(item -> ref(viewer, name, item.title(), state(item)));
            case EPIC -> epicSource(viewer, id).map(source -> ref(viewer, name, source.title(), ""));
            default -> Optional.empty();
        };
    }

    private WorkRef ref(Viewer viewer, String name, String title, String state)
    {
        return new WorkRef(kind(viewer, name), name, title, state, "", Optional.empty(), Optional.of(viewer.workspaceId()));
    }

    private Optional<AgendaReader.EpicSource> epicSource(Viewer viewer, String id)
    {
        try {
            return agenda.epicSource(viewer.workspace(), id);
        }
        catch (IllegalArgumentException notAnEpic) {
            return Optional.empty();
        }
    }

    @Override
    public Item read(Viewer viewer, String name)
    {
        if (isPrivate(viewer, name)) {
            given(viewer, name).check(name, names(name));
        }
        String id = AgendaRefs.id(name);
        return switch (AgendaRefs.kind(name)) {
            case TASK -> task(viewer, name, task(viewer, id).orElseThrow());
            case WORK -> work(viewer, name, work(viewer, id).orElseThrow());
            default -> epic(viewer, name, id);
        };
    }

    /**
     * Whether a task whose repository is public must be given it: the user's own text and order, and what another task answered that was given
     * something private.
     */
    private boolean isPrivate(Viewer viewer, String name)
    {
        String id = AgendaRefs.id(name);
        return viewer.guarded() && switch (AgendaRefs.kind(name)) {
            case TASK -> task(viewer, id).filter(other -> !other.id().equals(viewer.task().id())).filter(viewer.gate()::holds).isPresent();
            case WORK -> work(viewer, id).filter(item -> viewer.gate().open(viewer.task(), item)).isEmpty();
            // Its order is the user's, also when everyone reads the issue it is.
            default -> EpicSources.localId(id).flatMap(local -> work(viewer, local)).filter(item -> viewer.gate().made(viewer.task(), item)).isEmpty();
        };
    }

    /** The task came with its own work item, that item's Epic and the Epic's other work, so nobody needs to name them. */
    private Viewer given(Viewer viewer, String name)
    {
        return own(viewer, AgendaRefs.id(name)) ? viewer.following(ImmutableSet.of(name.toLowerCase(Locale.ROOT))) : viewer;
    }

    private static List<String> names(String name)
    {
        String id = AgendaRefs.id(name);
        return switch (AgendaRefs.kind(name)) {
            case TASK -> ImmutableList.of(name, WorkLink.task(id));
            case WORK -> ImmutableList.of(name, id, WorkLink.work(id));
            default -> ImmutableList.of(name, id);
        };
    }

    /** The work item that the task delivers. */
    Optional<WorkItem> work(Viewer viewer)
    {
        return workItems.findByIdentity(WorkLink.task(viewer.task().id().toString())).filter(item -> item.workspaceId().equals(viewer.workspaceId()));
    }

    /** Whether it says more than the issue or ticket that it stands for: it has a text of the user's own, or is a part of an Epic. */
    static boolean saysMore(WorkItem item)
    {
        return item.epicId().isPresent() || !item.acceptanceCriteria().isBlank() && item.links().stream()
                .flatMap(link -> Stream.concat(link.issueSource().map(HostedIssueSource::body).stream(), link.jiraSource().map(JiraIssueSource::body).stream()))
                .noneMatch(body -> body.strip().equals(item.acceptanceCriteria().strip()));
    }

    private boolean own(Viewer viewer, String id)
    {
        return work(viewer).filter(item -> item.id().equals(id) || item.epicId().equals(Optional.of(id))
                || item.epicId().isPresent() && work(viewer, id).filter(other -> other.epicId().equals(item.epicId())).isPresent()).isPresent();
    }

    private Item task(Viewer viewer, String name, AgentTask task)
    {
        List<TaskRequests.Request> said = said(task);
        // A split or a rule starts a task without any words of the user's.
        Optional<String> asked = said.stream().findFirst().map(request -> (request.typed() ? "The user asked:\n" + ItemText.said(request.message().words())
                : "It was started with:\n" + ItemText.said(request.message().text())) + beside(request));
        Optional<String> answer = answer(task, said);
        String text = Stream.of(asked, answer.map(last -> "The agent's last answer:\n" + ItemText.said(last))).flatMap(Optional::stream).collect(joining("\n\n"));
        String key = WorkLink.task(task.id().toString());
        ImmutableList.Builder<Item.Link> found = ImmutableList.builder();
        // One without a saved link.
        ownership.linkedPullRequest(task).ifPresent(pull -> found.add(new Item.Link(LookUp.REQUESTS, HostedItems.name(viewer, pull.repo(), true, pull.number()))));
        workItems.findByIdentity(key).ifPresent(item -> {
            found.add(new Item.Link("Work item", AgendaRefs.work(item.id())));
            item.epicId().ifPresent(epic -> found.add(new Item.Link("Epic", AgendaRefs.epic(epic))));
        });
        splits.started(task).forEach(other -> found.add(new Item.Link("Started", AgendaRefs.task(other.id().toString()))));
        linked.list(task.id().toString()).forEach(pull -> found.add(new Item.Link("The user linked", HostedItems.name(viewer, pull.repo(), true, pull.number()))));
        // A start list cuts a longer text, which would hide the answer behind a long request.
        Optional<String> inText = answer.filter(_ -> asked.map(String::length).orElse(0) < StartText.OWN_TEXT / 2);
        return new Item(key, ref(viewer, name, task.title(), state(task)), "read now", viewer.gate().holds(task), ImmutableSet.of(), Optional.of(viewer.repository()),
                ImmutableList.of(), text, comments(task, said, inText), found.build(), ImmutableList.of());
    }

    /**
     * What came along with the user's words: what a page, a card or Ask put beside them, which others may have written, and the names of the files.
     * Without it "fix these" says nothing to anybody else.
     */
    private static String beside(TaskRequests.Request request)
    {
        String others = request.typed() ? AttachedPage.named(request.message().beside()) : "";
        return (others.isEmpty() ? "" : "\nBeside these words stood, maybe written by others:\n" + ItemText.said(others))
                + (request.files().isEmpty() ? "" : "\nFiles that came along, by name only: "
                        + request.files().stream().map(file -> quoted(file.replaceAll("\\s+", " "))).collect(joining(", ")));
    }

    /** What the task's agent answered last. */
    Optional<String> answer(AgentTask task)
    {
        return answer(task, said(task));
    }

    /** A task whose log is gone still has its final answer. */
    private static Optional<String> answer(AgentTask task, List<TaskRequests.Request> said)
    {
        return said.stream().flatMap(request -> request.answer().stream()).reduce((_, later) -> later)
                .or(() -> task.summary().map(TaskSummary::finalResponse).filter(text -> !text.isBlank()));
    }

    private List<TaskRequests.Request> said(AgentTask task)
    {
        try {
            return requests.read(task.id());
        }
        catch (AgentStorageException e) {
            return ImmutableList.of();
        }
    }

    private record Said(Instant at, String text) {}

    /**
     * What was said, newest first, with what the user answered on the task's cards. A task's text holds its first request and its last answer, so one
     * exchange alone has nothing to add, and the answer is not told twice.
     *
     * @param last the last answer, when the text is sure to tell at least how it begins
     */
    private List<String> comments(AgentTask task, List<TaskRequests.Request> said, Optional<String> last)
    {
        Stream<Said> exchanges = said.size() < 2 ? Stream.of() : said.reversed().stream().map(request -> new Said(request.at(), told(request, last)));
        return Stream.concat(exchanges, answered(task)).filter(each -> !each.text().isEmpty()).sorted(Comparator.comparing(Said::at).reversed()).map(Said::text)
                .collect(toImmutableList());
    }

    /** The user's answers to what the agent asked on its cards. Its log says only that a card was answered. */
    private Stream<Said> answered(AgentTask task)
    {
        return approvals.listResolved(task.id()).stream().filter(card -> card.request().providerRequest().requestedPermissions().contains(QUESTION_TOOL))
                .flatMap(card -> card.decision().stream()).filter(decision -> !decision.answers().isEmpty())
                .map(decision -> new Said(decision.resolvedAt(), time(decision.resolvedAt()) + decision.answers().entrySet().stream()
                        .map(answer -> "\nThe agent asked:\n" + ItemText.said(answer.getKey()) + "\nThe user answered:\n" + ItemText.said(answer.getValue())).collect(joining())));
    }

    private static String told(TaskRequests.Request request, Optional<String> last)
    {
        String words = request.message().words();
        return words.isBlank() && request.answer().isEmpty() ? "" : time(request.at()) + (words.isBlank() ? "" : "\nThe user:\n" + ItemText.said(words) + beside(request))
                + request.answer().map(answer -> last.equals(Optional.of(answer)) ? "\nThe agent: its last answer, in the task's text"
                        : "\nThe agent:\n" + ItemText.said(answer)).orElse("");
    }

    private Item work(Viewer viewer, String name, WorkItem item)
    {
        ImmutableList.Builder<Item.Link> found = ImmutableList.builder();
        item.epicId().ifPresent(epic -> found.add(new Item.Link("Epic", AgendaRefs.epic(epic))));
        item.blockedBy().forEach(id -> found.add(new Item.Link("Waits on", AgendaRefs.work(id))));
        item.links().stream().map(WorkItemLink::reference).forEach(link -> found.add(new Item.Link("Belongs to it", name(viewer, link))));
        item.contextLinks().forEach(link -> found.add(new Item.Link("Links to", name(viewer, link))));
        // One that everyone may read leads nowhere, though the user may have tied private work to it.
        boolean restricted = (own(viewer, item.id()) || isPrivate(viewer, name)) && !byAgent(item.id());
        Set<String> attempts = item.links().stream().flatMap(link -> WorkLink.taskId(link.identity()).stream()).collect(toImmutableSet());
        return new Item(WorkLink.work(item.id()), ref(viewer, name, item.title(), state(item)), "read now", restricted, attempts, Optional.of(viewer.repository()),
                ImmutableList.of(), item.acceptanceCriteria(), ImmutableList.of(), found.build(), ImmutableList.of());
    }

    /** The Epic with its work in the user's order. Its own text is its source's, which opens like any other item. */
    private Item epic(Viewer viewer, String name, String epicId)
    {
        ImmutableList.Builder<Item.Link> found = ImmutableList.builder();
        AgendaReader.EpicSource source = epicSource(viewer, epicId).orElseThrow();
        source(source).ifPresent(link -> found.add(new Item.Link("Its own text", link)));
        Optional<Epic> epic = epics.find(epicId).filter(known -> known.workspaceId().equals(viewer.workspaceId()));
        workItems.list(viewer.workspaceId()).stream().filter(item -> item.epicId().equals(Optional.of(epicId)))
                .sorted(Comparator.comparingLong(WorkItem::epicRank).thenComparing(WorkItem::createdAt)).forEach(item -> found.add(new Item.Link("Work, in order",
                        AgendaRefs.work(item.id()), work(viewer).filter(item::equals)
                                .map(_ -> ref(viewer, AgendaRefs.work(item.id()), item.title(), state(item) + ", which this task delivers")))));
        epic.stream().flatMap(known -> known.unsynced().stream()).forEach(child -> found.add(new Item.Link("Parts without work here",
                child.kind() == GoalItemKind.JIRA ? child.label() : child.key(),
                Optional.of(part(child))
                        // What is public of another repository is not known here.
                        .filter(_ -> !viewer.guarded()))));
        Optional<WorkItem> local = EpicSources.localId(epicId).flatMap(id -> work(viewer, id));
        return new Item("EPIC:" + epicId, ref(viewer, name, source.title(), epic.flatMap(Epic::concludedAt).map(at -> "concluded " + day(at)).orElse("")), "read now",
                // Anyone may have written an issue.
                source.target().kind() != AgendaTarget.Kind.ISSUE && local.filter(item -> byAgent(item.id())).isEmpty(), ImmutableSet.of(), Optional.of(viewer.repository()),
                Stream.of(epic.filter(Epic::childrenTruncated).map(_ -> "It has more parts than are here"),
                                epic.map(Epic::outcome).filter(outcome -> !outcome.isBlank()).map(outcome -> "Its outcome: " + quoted(outcome)))
                        .flatMap(Optional::stream).collect(toImmutableList()),
                local.map(WorkItem::acceptanceCriteria).orElse(""), ImmutableList.of(), found.build(), ImmutableList.of());
    }

    private static WorkRef part(EpicChild child)
    {
        boolean ticket = child.kind() == GoalItemKind.JIRA;
        return new WorkRef(ticket ? WorkRef.TICKET : WorkRef.ISSUE, ticket ? child.label() : child.key(), child.title(), (child.closed() ? "closed as " : "") + child.status(),
                ticket ? "" : child.closed() ? "closed" : "open", Optional.empty(), Optional.empty());
    }

    /** Whether an agent wrote the work item down. It may link what anybody told that agent. */
    private boolean byAgent(String id)
    {
        return links.from(WorkLink.work(id)).stream().anyMatch(link -> WorkLink.taskId(link.to()).isPresent());
    }

    private static Optional<String> source(AgendaReader.EpicSource source)
    {
        AgendaTarget target = source.target();
        return switch (target.kind()) {
            case ISSUE -> Optional.of(target.repo().orElseThrow() + "#" + target.number().orElseThrow());
            // A ticket's title begins with its key.
            case JIRA -> Optional.of(Splitter.on(' ').splitToList(source.title()).getFirst());
            default -> Optional.empty();
        };
    }

    private static String name(Viewer viewer, GoalItem link)
    {
        return switch (link.kind()) {
            case TASK -> AgendaRefs.task(link.key());
            case JIRA -> link.label();
            case ISSUE -> link.key();
            case PULL_REQUEST -> {
                List<String> parts = Splitter.on('#').splitToList(link.key());
                yield HostedItems.name(viewer, parts.getFirst(), true, parts.getLast());
            }
        };
    }

    /** What opens the other side of a context link: work kept here, or the ticket or issue that has none. */
    private String name(Viewer viewer, WorkItemContextLink link)
    {
        String key = link.targetId();
        return workItems.findByIdentity(key).or(() -> workItems.find(key)).map(other -> AgendaRefs.work(other.id()))
                .or(() -> EpicSources.ticket(key).map(ticket -> AgendaRefs.jira(ticket.cloudId(), ticket.issueId())))
                .or(() -> Optional.of(key).filter(target -> target.startsWith("ISSUE:"))
                        .flatMap(target -> issues.findByRemoteId(viewer.binding().monitoredRepositoryId(), EpicSources.issueId(target)))
                        .map(issue -> viewer.repository() + "#" + issue.number()))
                // Anyone may have written the title of an issue, so it is no name.
                .orElseGet(() -> quoted(link.title()));
    }

    /** A task of the same repository. Repairs and cherry-picks are for nobody else to read, but know themselves. */
    private Optional<AgentTask> task(Viewer viewer, String id)
    {
        try {
            return tasks.find(TaskId.valueOf(id)).filter(task -> task.id().equals(viewer.task().id())
                    || task.interactive() && task.workspaceId().equals(Optional.of(viewer.workspaceId())));
        }
        catch (IllegalArgumentException notATask) {
            return Optional.empty();
        }
    }

    private Optional<WorkItem> work(Viewer viewer, String id)
    {
        return workItems.find(id).filter(item -> item.workspaceId().equals(viewer.workspaceId()));
    }

    private static String state(AgentTask task)
    {
        return task.terminalAt().map(at -> "ended " + day(at)).orElse("open");
    }

    private static String state(WorkItem item)
    {
        return item.state().name().toLowerCase(Locale.ROOT);
    }
}
