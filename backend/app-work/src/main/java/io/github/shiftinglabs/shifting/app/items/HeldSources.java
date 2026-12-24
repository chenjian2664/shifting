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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.service.settings.SourceLimit;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.AssistantItem;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NAMED;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static java.util.Objects.requireNonNull;

/**
 * Which Jira sites and web pages a task has something of: what it came from, what the user named and what its agent opened, and the same for
 * every task that it came from, and for those of a pull request that it goes on from. What it wrote may retell them, so it goes no further
 * than they may.
 */
@Component
public class HeldSources
{
    private final WorkOrigins origins;
    private final WorkLinkStore links;
    private final AgentTaskStore tasks;
    private final WorkItemStore workItems;
    private final AgentReviewStore reviews;
    private final TaskPullRequestOwnership ownership;
    private final SourceAccess access;

    public HeldSources(WorkOrigins origins, WorkLinkStore links, AgentTaskStore tasks, WorkItemStore workItems, AgentReviewStore reviews,
            TaskPullRequestOwnership ownership, SourceAccess access)
    {
        this.origins = requireNonNull(origins, "origins is null");
        this.links = requireNonNull(links, "links is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
        this.reviews = requireNonNull(reviews, "reviews is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.access = requireNonNull(access, "access is null");
    }

    /** Why nothing that the Assistant wrote in a conversation may reach the repository, by what it was handed and asked about there; empty when it may. */
    public Optional<String> refusal(String workspaceId, Set<String> refs, List<AssistantItem> said)
    {
        Stream<String> asked = said.stream().flatMap(item -> item.ask().stream()).flatMap(ask -> Stream.concat(
                ask.jira().flatMap(ticket -> access.refusal(workspaceId, ticket.cloudId())).stream(),
                ask.pages().stream().flatMap(page -> access.pageRefusal(workspaceId, page.url()).stream())));
        return Stream.concat(asked, refs.stream().flatMap(ref -> refusal(workspaceId, ref).stream())).findFirst();
    }

    /** Why the repository may have nothing of what a ref names, by what is saved; empty when it may. */
    Optional<String> refusal(String workspaceId, String ref)
    {
        String id = AgendaRefs.id(ref);
        return switch (AgendaRefs.kind(ref)) {
            case JIRA -> Optional.of(id).filter(ticket -> ticket.contains(":")).flatMap(ticket -> access.refusal(workspaceId, ticket.substring(0, ticket.lastIndexOf(':'))));
            case EPIC -> refusal(workspaceId, sites(id));
            case WORK -> refusal(workspaceId, sites(WorkLink.work(id)));
            case TASK -> tasks.find(TaskId.valueOf(id)).flatMap(task -> refusal(workspaceId, task));
            case REVIEW -> reviews.findReview(id).stream().flatMap(this::reviewed).flatMap(task -> refusal(workspaceId, task).stream()).findFirst();
            default -> Optional.empty();
        };
    }

    /** Why nothing that the task wrote may reach the repository; empty when it may. */
    public Optional<String> refusal(String workspaceId, AgentTask task)
    {
        return held(task).stream().flatMap(link -> refusal(workspaceId, link).stream()).findFirst();
    }

    /** Why the repository may not have what a link leads to; empty when it may. */
    Optional<String> refusal(String workspaceId, WorkLink link)
    {
        return page(link).map(address -> access.pageRefusal(workspaceId, address)).orElseGet(() -> refusal(workspaceId, sites(link.to())));
    }

    private Optional<String> refusal(String workspaceId, Stream<String> sites)
    {
        return sites.flatMap(site -> access.refusal(workspaceId, site).stream()).findFirst();
    }

    /** The tasks whose work a review reads. It was told what they came from. */
    private Stream<AgentTask> reviewed(AgentReview review)
    {
        return (review.number().isPresent() ? ownership.taskIds(review.workspaceId(), review.number().getAsInt()).stream() : review.sourceTaskId().stream())
                .flatMap(id -> tasks.find(TaskId.valueOf(id)).stream());
    }

    /** The open tasks that have something of a source. It stays in their conversations when the user limits the source. */
    public List<AgentTask> openTasks(SourceLimit source)
    {
        return tasks.listLive().stream().filter(AgentTask::interactive).filter(task -> held(task).stream().anyMatch(link -> of(link, source))).collect(toImmutableList());
    }

    private boolean of(WorkLink link, SourceLimit source)
    {
        return switch (source.kind()) {
            case JIRA -> sites(link.to()).anyMatch(source.id()::equals);
            case WEB -> page(link).flatMap(SourceAccess::host).filter(source::covers).isPresent();
        };
    }

    /**
     * A task of another repository handed over only its request, which the user read when that had to stay behind. What earlier tasks of a pull
     * request read may stand in their answers and in what is still open on it.
     */
    private List<WorkLink> held(AgentTask task)
    {
        String key = WorkLink.task(task.id().toString());
        List<WorkLink> from = origins.of(key, Optional.empty()).stream().filter(link -> task.workspaceId().equals(Optional.of(link.workspaceId())))
                .collect(toImmutableList());
        Stream<String> others = from.stream().map(WorkLink::to).flatMap(each -> Stream.concat(WorkLink.taskId(each).stream(), workers(task.workspaceId().orElseThrow(), each)))
                .filter(id -> tasks.find(TaskId.valueOf(id)).filter(other -> other.workspaceId().equals(task.workspaceId())).isPresent()).map(WorkLink::task);
        Stream<WorkLink> had = Stream.concat(Stream.of(key), others).flatMap(each -> links.from(each).stream())
                .filter(link -> ImmutableList.of(CAME_FROM, NAMED, READ).contains(link.kind()));
        return Stream.concat(from.stream(), had).distinct().collect(toImmutableList());
    }

    /** The tasks of a pull request of the workspace's own repository, by its key. */
    private Stream<String> workers(String workspaceId, String key)
    {
        return WorkLink.pullRequestNumber(key).filter(number -> ownership.key(workspaceId, number).equals(Optional.of(key))).stream()
                .flatMap(number -> ownership.taskIds(workspaceId, number).stream());
    }

    /** The site of a ticket, or of the tickets that a work item is about, by its key. */
    private Stream<String> sites(String key)
    {
        Stream<WorkItem> items = LookUp.name(key, "").filter(name -> AgendaRefs.kind(name) == AgendaRefs.Kind.WORK).map(AgendaRefs::id).flatMap(workItems::find).stream();
        return Stream.concat(site(key), items.flatMap(item -> Stream.concat(item.epicId().stream().flatMap(HeldSources::site),
                item.links().stream().flatMap(link -> link.jiraSource().map(JiraIssueSource::cloudId).stream()))));
    }

    private static Stream<String> site(String ticket)
    {
        return EpicSources.ticket(ticket).map(EpicSources.Ticket::cloudId).stream();
    }

    private static Optional<String> page(WorkLink link)
    {
        return WorkLink.isPage(link.to()) ? link.address().or(() -> LookUp.name(link.to(), "")) : Optional.empty();
    }
}
