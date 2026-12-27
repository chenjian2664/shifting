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

import com.google.common.collect.ImmutableSet;
import com.google.common.collect.Sets;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.service.settings.SourceLimit;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import io.github.shiftinglabs.shifting.core.domain.AssistantItem;
import io.github.shiftinglabs.shifting.core.domain.AssistantReceipt;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.memory.Memory;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.function.Supplier;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.JIRA;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.WEB;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NAMED;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.TOLD;
import static java.util.Objects.requireNonNull;

/**
 * Which Jira sites and websites, Slack among them, a task has something of: what it came from, what the user named, what its agent opened, and what it was told in
 * the words of another task, a memory or the Assistant. What it writes may retell them, so that goes no further than they may. A title in a list
 * does not count.
 */
@Component
public class HeldSources
{
    private static final Set<WorkLink.Kind> HELD = Sets.immutableEnumSet(NAMED, READ, TOLD);

    private final WorkOrigins origins;
    private final WorkLinkStore links;
    private final AgentTaskStore tasks;
    private final WorkItemStore workItems;
    private final AgentReviewStore reviews;
    private final TaskPullRequestOwnership ownership;
    private final SourceAccess access;
    private final Clock clock;

    /**
     * A Jira site or a website that something is from.
     *
     * @param id the site's cloud id, or an address on the website
     */
    public record Source(SourceLimit.Kind kind, String id)
    {
        public Source
        {
            requireNonNull(kind, "kind is null");
            requireNonNull(id, "id is null");
        }
    }

    public HeldSources(WorkOrigins origins, WorkLinkStore links, AgentTaskStore tasks, WorkItemStore workItems, AgentReviewStore reviews,
            TaskPullRequestOwnership ownership, SourceAccess access, Clock clock)
    {
        this.origins = requireNonNull(origins, "origins is null");
        this.links = requireNonNull(links, "links is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
        this.reviews = requireNonNull(reviews, "reviews is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.access = requireNonNull(access, "access is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /**
     * What the Assistant may retell in a conversation: what it was handed and asked about there, and what the tasks had that the conversation
     * started or heard from.
     */
    public Set<Source> sources(Set<String> refs, List<AssistantItem> said)
    {
        Stream<Source> asked = said.stream().flatMap(item -> item.ask().stream()).flatMap(ask -> Stream.concat(
                ask.jira().stream().map(ticket -> new Source(JIRA, ticket.cloudId())), ask.pages().stream().map(page -> new Source(WEB, page.url()))));
        Stream<String> heard = said.stream().flatMap(item -> Stream.concat(
                item.report().stream().flatMap(report -> Stream.concat(ref(report.target()), report.evidence().stream())),
                item.receipt().flatMap(AssistantReceipt::target).stream().flatMap(HeldSources::ref)));
        return Stream.concat(asked, Stream.concat(refs.stream(), heard).distinct().flatMap(ref -> sources(ref).stream())).collect(toImmutableSet());
    }

    private static Stream<String> ref(AgendaTarget target)
    {
        return switch (target.kind()) {
            case JIRA -> Stream.of(AgendaRefs.jira(target.cloudId().orElseThrow(), target.id().orElseThrow()));
            case TASK -> Stream.of(AgendaRefs.task(target.id().orElseThrow()));
            case REVIEW -> Stream.of(AgendaRefs.review(target.id().orElseThrow()));
            case WORK -> Stream.of(AgendaRefs.work(target.id().orElseThrow()));
            case PULL, ISSUE -> Stream.of();
        };
    }

    /** What a thing may retell, by its ref: a ticket, an Epic, a work item, a task or a review. Any other has nothing that a limit is about. */
    public Set<Source> sources(String ref)
    {
        String id = AgendaRefs.id(ref);
        return switch (AgendaRefs.kind(ref)) {
            case JIRA -> Optional.of(id).filter(ticket -> ticket.contains(":")).map(ticket -> new Source(JIRA, ticket.substring(0, ticket.lastIndexOf(':')))).stream()
                    .collect(toImmutableSet());
            case EPIC -> Stream.concat(sites(id), EpicSources.localId(id).stream().flatMap(item -> written(item).stream())).collect(toImmutableSet());
            case WORK -> Stream.concat(sites(WorkLink.work(id)), written(id).stream()).collect(toImmutableSet());
            case TASK -> isTaskId(id) ? had(WorkLink.task(id), tasks.find(TaskId.valueOf(id)).flatMap(AgentTask::workspaceId)) : ImmutableSet.of();
            case REVIEW -> reviews.findReview(id).map(review -> had(WorkLink.task(review.taskId()), Optional.of(review.workspaceId()))).orElse(ImmutableSet.of());
            default -> ImmutableSet.of();
        };
    }

    /** Whether a ref names a task at all, since somebody else can have written it. */
    private static boolean isTaskId(String id)
    {
        try {
            TaskId.valueOf(id);
            return true;
        }
        catch (IllegalArgumentException _) {
            return false;
        }
    }

    /** What the task may retell in anything that it writes. */
    public Set<Source> sources(AgentTask task)
    {
        return had(WorkLink.task(task.id().toString()), task.workspaceId());
    }

    /** What the memory may retell. The links of the task that wrote it tell that, also once that task is deleted. */
    public Set<Source> sources(Memory memory)
    {
        return memory.origin().taskId().map(writer -> had(WorkLink.task(writer), Optional.of(memory.workspaceId()))).orElse(ImmutableSet.of());
    }

    /** What the other thing of a link may retell. */
    Set<Source> sources(WorkLink link)
    {
        Set<Source> had = new LinkedHashSet<>();
        add(link, Optional.of(link.workspaceId()), new HashSet<>(), had);
        return had;
    }

    /**
     * The task was told something of these, whoever may use them today, so what it writes from now on goes no further than they may. That is
     * all that stays of what a deleted task had, and of a deleted one that told this one something.
     */
    public void tell(AgentTask task, Collection<Source> sources)
    {
        task.workspaceId().ifPresent(workspaceId -> tell(task.id(), workspaceId, sources));
    }

    /** The same, for a task that may not have begun. */
    public void tell(TaskId task, String workspaceId, Collection<Source> sources)
    {
        tell(WorkLink.task(task.toString()), workspaceId, sources);
    }

    /** What the task wrote in a work item may retell all that it had by then, also once the task is deleted. */
    public void wrote(AgentTask task, String workItem)
    {
        task.workspaceId().ifPresent(workspaceId -> wrote(task.id().toString(), workspaceId, workItem));
    }

    /** The same, for a task that may be deleted by now. */
    public void wrote(String taskId, String workspaceId, String workItem)
    {
        tell(WorkLink.work(workItem), workspaceId, sources(AgendaRefs.task(taskId)));
    }

    private void tell(String key, String workspaceId, Collection<Source> sources)
    {
        sources.stream().map(HeldSources::whole).distinct().forEach(source -> {
            String to = source.kind() == JIRA ? WorkLink.site(source.id()) : WorkLink.page(source.id());
            links.save(new WorkLink(key, TOLD, to, workspaceId, clock.instant(), clip(to, 200), Optional.of(source.id()).filter(_ -> source.kind() == WEB)));
        });
    }

    /** The website of a page. One that has no readable address stays as it is, and is closed wherever anything is. */
    private static Source whole(Source source)
    {
        return source.kind() == JIRA ? source : SourceAccess.host(source.id()).map(host -> new Source(WEB, "https://" + host)).orElse(source);
    }

    /** Why the repository may have nothing of what a ref names, by what is saved; empty when it may. */
    public Optional<String> refusal(String workspaceId, String ref)
    {
        return refusal(workspaceId, () -> sources(ref));
    }

    /** Why nothing that the task wrote may reach the repository; empty when it may. */
    public Optional<String> refusal(String workspaceId, AgentTask task)
    {
        return refusal(workspaceId, () -> sources(task));
    }

    /** Why the memory may not reach the repository; empty when it may. */
    Optional<String> refusal(String workspaceId, Memory memory)
    {
        return refusal(workspaceId, () -> sources(memory));
    }

    /** Why the repository may not have what a link leads to: a page, a ticket, an Epic or a work item; empty when it may. */
    public Optional<String> refusal(String workspaceId, WorkLink link)
    {
        return refusal(workspaceId, () -> sources(link));
    }

    /** Most repositories may have everything, and then nothing is looked up. */
    Optional<String> refusal(String workspaceId, Supplier<Set<Source>> sources)
    {
        return access.limited(workspaceId) ? refusal(workspaceId, sources.get()) : Optional.empty();
    }

    /** Why nothing that may retell one of these may reach the repository; empty when it may. */
    public Optional<String> refusal(String workspaceId, Collection<Source> sources)
    {
        return sources.stream().flatMap(source -> (source.kind() == JIRA ? access.refusal(workspaceId, source.id()) : access.pageRefusal(workspaceId, source.id())).stream())
                .findFirst();
    }

    /** The open tasks that have something of a source. It stays in their conversations when the user limits the source. */
    public List<AgentTask> openTasks(SourceLimit limit)
    {
        return tasks.listLive().stream().filter(AgentTask::interactive).filter(task -> sources(task).stream().anyMatch(source -> isOf(source, limit))).collect(toImmutableList());
    }

    /** Whether the limit is about the source. A page on a Jira site's own address follows the site. */
    private static boolean isOf(Source source, SourceLimit limit)
    {
        return source.kind() == JIRA ? limit.kind() == JIRA && source.id().equals(limit.id())
                : SourceAccess.host(source.id()).filter(host -> limit.kind() == JIRA ? host.equals(limit.host()) : limit.covers(host)).isPresent();
    }

    /** The tasks whose work a review reads. It was told what they came from. */
    private Stream<String> reviewed(AgentReview review)
    {
        return review.number().isPresent() ? ownership.taskIds(review.workspaceId(), review.number().getAsInt()).stream() : review.sourceTaskId().stream();
    }

    private Set<Source> written(String workItem)
    {
        Set<Source> had = new LinkedHashSet<>();
        writer(workItem, Instant.MAX, workItems.find(workItem).map(WorkItem::workspaceId), new HashSet<>(), had);
        return had;
    }

    private Set<Source> had(String key, Optional<String> workspaceId)
    {
        Set<Source> had = new LinkedHashSet<>();
        add(key, workspaceId, new HashSet<>(), had);
        return had;
    }

    /**
     * Collects what a task or a work item has, by its links, which outlive a task that had a pull request or saved a memory.
     *
     * @param workspaceId the repository whose links count: what a task of another one said to this one was saved with this one. Empty when
     *         nobody knows the repository
     */
    private void add(String key, Optional<String> workspaceId, Set<String> seen, Set<Source> had)
    {
        if (!seen.add(key)) {
            return;
        }
        WorkLink.taskId(key).flatMap(reviews::findReviewByTask).stream().flatMap(this::reviewed).forEach(task -> add(WorkLink.task(task), workspaceId, seen, had));
        // Only a step at a time, since what the user rewrote on the way holds nothing of what came before it.
        Stream.concat(origins.of(key, Optional.empty()).stream().filter(link -> link.from().equals(key)), links.from(key).stream().filter(link -> HELD.contains(link.kind())))
                .filter(link -> workspaceId.isEmpty() || workspaceId.equals(Optional.of(link.workspaceId()))).forEach(link -> add(link, workspaceId, seen, had));
    }

    private void add(WorkLink link, Optional<String> workspaceId, Set<String> seen, Set<Source> had)
    {
        if (WorkLink.isPage(link.to())) {
            link.address().or(() -> LookUp.name(link.to(), "")).map(address -> new Source(WEB, address)).ifPresent(had::add);
            return;
        }
        if (WorkLink.isSlack(link.to())) {
            link.address().map(address -> new Source(WEB, address)).ifPresent(had::add);
            return;
        }
        sites(link).forEach(had::add);
        item(link.to()).ifPresent(item -> writer(item, link.at(), workspaceId, seen, had));
        if (WorkLink.taskId(link.to()).isPresent()) {
            add(link.to(), workspaceId, seen, had);
        }
        else if (link.kind() == CAME_FROM && item(link.to()).isEmpty()) {
            // A ticket can have been made from an answer.
            add(link.to(), workspaceId, seen, had);
            // What earlier tasks of a pull request read may stand in their answers and in what is still open on it.
            WorkLink.pullRequestNumber(link.to()).filter(number -> ownership.key(link.workspaceId(), number).equals(Optional.of(link.to()))).stream()
                    .flatMap(number -> workers(link.workspaceId(), number)).forEach(task -> add(WorkLink.task(task), workspaceId, seen, had));
        }
    }

    /** What an agent wrote in a work item is as closed as that agent's task, until the user changed it, as it stood at a time. */
    private void writer(String item, Instant at, Optional<String> workspaceId, Set<String> seen, Set<Source> had)
    {
        if (workItems.find(item).stream().flatMap(work -> work.history().stream()).noneMatch(event -> event.action().equals("EDIT") && !event.at().isAfter(at))) {
            add(WorkLink.work(item), workspaceId, seen, had);
        }
    }

    /** The tasks and the reviewers of a pull request of the workspace's own repository. */
    Stream<String> workers(String workspaceId, int number)
    {
        Set<String> made = ownership.taskIds(workspaceId, number);
        // The review of a task's own change may not name the pull request that came of it.
        return Stream.concat(made.stream(), reviews.listReviews(workspaceId).stream()
                .filter(review -> review.number().equals(OptionalInt.of(number)) || review.sourceTaskId().filter(made::contains).isPresent()).map(AgentReview::taskId));
    }

    /** The sites of what a link leads to. An Epic tells its work, too. */
    private Stream<Source> sites(WorkLink link)
    {
        return Stream.concat(sites(link.to()), epic(link.to()).stream().flatMap(epic -> workItems.list(link.workspaceId()).stream()
                .filter(item -> item.epicId().equals(Optional.of(epic)))).flatMap(HeldSources::sites));
    }

    /** The site of a ticket, or of the tickets that a work item is about, by its key. An Epic is one of these. */
    private Stream<Source> sites(String key)
    {
        return Stream.concat(site(epic(key).orElse(key)), item(key).flatMap(workItems::find).stream().flatMap(HeldSources::sites));
    }

    /** The local work item of a key. An Epic can be one. */
    private static Optional<String> item(String key)
    {
        String source = epic(key).orElse(key);
        return EpicSources.localId(source).or(() -> named(source, AgendaRefs.Kind.WORK));
    }

    private static Stream<Source> sites(WorkItem item)
    {
        return Stream.concat(item.epicId().stream().flatMap(HeldSources::site),
                item.links().stream().flatMap(link -> link.jiraSource().map(ticket -> new Source(JIRA, ticket.cloudId())).stream()));
    }

    private static Optional<String> epic(String key)
    {
        return named(key, AgendaRefs.Kind.EPIC);
    }

    private static Optional<String> named(String key, AgendaRefs.Kind kind)
    {
        return LookUp.name(key, "").filter(name -> AgendaRefs.kind(name) == kind).map(AgendaRefs::id);
    }

    private static Stream<Source> site(String ticket)
    {
        return EpicSources.ticket(ticket).map(EpicSources.Ticket::cloudId).or(() -> WorkLink.siteId(ticket)).map(site -> new Source(JIRA, site)).stream();
    }
}
