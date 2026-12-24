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
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.memory.Memory;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.springframework.stereotype.Component;

import java.util.HashSet;
import java.util.LinkedHashSet;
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
 * every task that it came from or whose answer it read, for those of a pull request that it goes on from, and for those whose work it reviews.
 * What it wrote may retell them, so it goes no further than they may.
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

    /**
     * Why nothing that the Assistant wrote in a conversation may reach the repository, by what it was handed and asked about there, and by the
     * tasks that the conversation started or heard from; empty when it may.
     */
    public Optional<String> refusal(String workspaceId, Set<String> refs, List<AssistantItem> said)
    {
        if (!access.limited(workspaceId)) {
            return Optional.empty();
        }
        Stream<String> asked = said.stream().flatMap(item -> item.ask().stream()).flatMap(ask -> Stream.concat(
                ask.jira().flatMap(ticket -> access.refusal(workspaceId, ticket.cloudId())).stream(),
                ask.pages().stream().flatMap(page -> access.pageRefusal(workspaceId, page.url()).stream())));
        Stream<String> heard = said.stream().flatMap(item -> Stream.concat(
                item.report().stream().flatMap(report -> Stream.concat(ref(report.target()), report.evidence().stream())),
                item.receipt().flatMap(AssistantReceipt::target).stream().flatMap(HeldSources::ref)));
        return Stream.concat(asked, Stream.concat(refs.stream(), heard).distinct().flatMap(ref -> refusal(workspaceId, ref).stream())).findFirst();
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

    /** Why the repository may have nothing of what a ref names, by what is saved; empty when it may. */
    Optional<String> refusal(String workspaceId, String ref)
    {
        // Most repositories may have everything, and then nothing is looked up.
        if (!access.limited(workspaceId)) {
            return Optional.empty();
        }
        String id = AgendaRefs.id(ref);
        return switch (AgendaRefs.kind(ref)) {
            case JIRA -> Optional.of(id).filter(ticket -> ticket.contains(":")).flatMap(ticket -> access.refusal(workspaceId, ticket.substring(0, ticket.lastIndexOf(':'))));
            case EPIC -> refusal(workspaceId, sites(id));
            case WORK -> refusal(workspaceId, sites(WorkLink.work(id)));
            case TASK -> wrote(workspaceId, id, tasks.find(TaskId.valueOf(id)).flatMap(AgentTask::workspaceId));
            case REVIEW -> reviews.findReview(id).stream().flatMap(this::reviewed).flatMap(task -> wrote(workspaceId, task, Optional.empty()).stream()).findFirst();
            default -> Optional.empty();
        };
    }

    /** Why nothing that the task wrote may reach the repository; empty when it may. */
    public Optional<String> refusal(String workspaceId, AgentTask task)
    {
        return wrote(workspaceId, task.id().toString(), task.workspaceId());
    }

    /** Why the memory may not reach the repository; empty when it may. What its writer had is told by saved links, also once that task is deleted. */
    Optional<String> refusal(String workspaceId, Memory memory)
    {
        return memory.origin().taskId().flatMap(writer -> wrote(workspaceId, writer, Optional.of(memory.workspaceId())));
    }

    private Optional<String> wrote(String workspaceId, String taskId, Optional<String> own)
    {
        return access.limited(workspaceId) ? held(taskId, own).stream().flatMap(link -> refusal(workspaceId, link).stream()).findFirst() : Optional.empty();
    }

    /** Why the repository may not have what a link leads to; empty when it may. */
    Optional<String> refusal(String workspaceId, WorkLink link)
    {
        return page(link).map(address -> access.pageRefusal(workspaceId, address)).orElseGet(() -> refusal(workspaceId, sites(link)));
    }

    private Optional<String> refusal(String workspaceId, Stream<String> sites)
    {
        return sites.flatMap(site -> access.refusal(workspaceId, site).stream()).findFirst();
    }

    /** The tasks whose work a review reads. It was told what they came from. */
    private Stream<String> reviewed(AgentReview review)
    {
        return review.number().isPresent() ? ownership.taskIds(review.workspaceId(), review.number().getAsInt()).stream() : review.sourceTaskId().stream();
    }

    /** The open tasks that have something of a source. It stays in their conversations when the user limits the source. */
    public List<AgentTask> openTasks(SourceLimit source)
    {
        return tasks.listLive().stream().filter(AgentTask::interactive)
                .filter(task -> held(task.id().toString(), task.workspaceId()).stream().anyMatch(link -> of(link, source))).collect(toImmutableList());
    }

    private boolean of(WorkLink link, SourceLimit source)
    {
        return switch (source.kind()) {
            case JIRA -> sites(link).anyMatch(source.id()::equals);
            case WEB -> page(link).flatMap(SourceAccess::host).filter(source::covers).isPresent();
        };
    }

    private Set<WorkLink> held(String taskId, Optional<String> workspaceId)
    {
        Set<WorkLink> had = new LinkedHashSet<>();
        Set<String> seen = new HashSet<>();
        add(WorkLink.task(taskId), workspaceId, seen, had);
        reviews.findReviewByTask(taskId).stream().flatMap(this::reviewed).forEach(id -> add(WorkLink.task(id), Optional.empty(), seen, had));
        return had;
    }

    /**
     * What a task has, by its links, which outlive it when it had a pull request or saved a memory.
     *
     * @param workspaceId the repository that the task has to be of. One of another repository handed over only its request, which the user read
     *         when that had to stay behind. Empty when its answer was read, wherever it is
     */
    private void add(String task, Optional<String> workspaceId, Set<String> seen, Set<WorkLink> had)
    {
        if (!seen.add(task + workspaceId)) {
            return;
        }
        Stream.concat(origins.of(task, Optional.empty()).stream(), links.from(task).stream().filter(link -> link.kind() == NAMED || link.kind() == READ))
                .filter(link -> workspaceId.isEmpty() || workspaceId.equals(Optional.of(link.workspaceId()))).forEach(link -> {
                    had.add(link);
                    if (WorkLink.taskId(link.to()).isPresent()) {
                        add(link.to(), link.kind() == READ ? Optional.empty() : Optional.of(link.workspaceId()), seen, had);
                    }
                    else if (link.kind() == CAME_FROM) {
                        // What earlier tasks of a pull request read may stand in their answers and in what is still open on it.
                        workers(link.workspaceId(), link.to()).forEach(id -> add(WorkLink.task(id), Optional.of(link.workspaceId()), seen, had));
                    }
                });
    }

    /** The tasks of a pull request of the workspace's own repository, by its key. */
    private Stream<String> workers(String workspaceId, String key)
    {
        return WorkLink.pullRequestNumber(key).filter(number -> ownership.key(workspaceId, number).equals(Optional.of(key))).stream()
                .flatMap(number -> ownership.taskIds(workspaceId, number).stream());
    }

    /** The sites of what a link leads to. An Epic tells its work, too. */
    private Stream<String> sites(WorkLink link)
    {
        return Stream.concat(sites(link.to()), epic(link.to()).stream().flatMap(epic -> workItems.list(link.workspaceId()).stream()
                .filter(item -> item.epicId().equals(Optional.of(epic)))).flatMap(HeldSources::sites));
    }

    /** The site of a ticket, or of the tickets that a work item is about, by its key. An Epic is one of these. */
    private Stream<String> sites(String key)
    {
        String source = epic(key).orElse(key);
        return Stream.concat(site(source), EpicSources.localId(source).or(() -> named(source, AgendaRefs.Kind.WORK)).flatMap(workItems::find).stream()
                .flatMap(HeldSources::sites));
    }

    private static Stream<String> sites(WorkItem item)
    {
        return Stream.concat(item.epicId().stream().flatMap(HeldSources::site), item.links().stream().flatMap(link -> link.jiraSource().map(JiraIssueSource::cloudId).stream()));
    }

    private static Optional<String> epic(String key)
    {
        return named(key, AgendaRefs.Kind.EPIC);
    }

    private static Optional<String> named(String key, AgendaRefs.Kind kind)
    {
        return LookUp.name(key, "").filter(name -> AgendaRefs.kind(name) == kind).map(AgendaRefs::id);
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
