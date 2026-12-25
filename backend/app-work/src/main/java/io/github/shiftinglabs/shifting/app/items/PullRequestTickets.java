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

import com.google.common.collect.ImmutableListMultimap;
import com.google.common.collect.ImmutableSet;
import com.google.common.collect.Maps;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRows;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestsRefreshed;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.utils.BackgroundWorker;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemContextLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingPullRequest;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient.TicketId;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import io.github.shiftinglabs.shifting.integration.jira.JiraNews;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableListMultimap.toImmutableListMultimap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.workspace.WorkspaceException.requireWorkspace;
import static io.github.shiftinglabs.shifting.core.domain.PullRequest.Origin.AUTHORED;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NAMED;
import static java.util.Comparator.naturalOrder;
import static java.util.Objects.requireNonNull;
import static java.util.function.Function.identity;

/**
 * The Jira tickets behind a pull request: what its tasks came from, what its work items are about, and what the user linked to those. People answer
 * there while the work goes on, so Shifting reads their comments again as long as the pull request is open, whoever the ticket is assigned to.
 */
@Component
public class PullRequestTickets
{
    private static final Logger log = LoggerFactory.getLogger(PullRequestTickets.class);
    private static final Duration FRESH = Duration.ofMinutes(2);
    /** A ticket that changed is half a dozen requests. */
    private static final int TICKETS_PER_PASS = 20;

    private final TaskPullRequestOwnership ownership;
    private final WorkOrigins origins;
    private final WorkLinkStore links;
    private final WorkItemStore workItems;
    private final AgentTaskStore tasks;
    private final WorkspaceStore workspaces;
    private final PullRequestService pullRequests;
    private final PullRequestStore pullRequestStore;
    private final PullRequestRows rows;
    private final JiraClient jira;
    private final JiraConnections connections;
    private final JiraNews news;
    private final AppSettingsService settings;
    private final Clock clock;
    private final BackgroundWorker worker;
    /** A ticket that did not change or cannot be read keeps its old copy, and must not stand first in every pass for it. */
    private final Map<TicketId, Instant> asked = new ConcurrentHashMap<>();

    /**
     * A ticket as it is saved.
     *
     * @param count how many comments others wrote since the user last opened it in Shifting or, when they never did, since the work began
     * @param connectionId the account that opens it, with the site and the id: several sites can have the same key
     */
    public record News(String key, int count, String title, String status, String connectionId, String cloudId, String issueId)
    {
        public News
        {
            requireNonNull(key, "key is null");
            requireNonNull(title, "title is null");
            requireNonNull(status, "status is null");
            requireNonNull(connectionId, "connectionId is null");
            requireNonNull(cloudId, "cloudId is null");
            requireNonNull(issueId, "issueId is null");
        }
    }

    @Autowired
    public PullRequestTickets(TaskPullRequestOwnership ownership, WorkOrigins origins, WorkLinkStore links, WorkItemStore workItems, AgentTaskStore tasks,
            WorkspaceStore workspaces, PullRequestService pullRequests, PullRequestStore pullRequestStore, JiraClient jira, JiraConnections connections, JiraNews news,
            AppSettingsService settings, Clock clock)
    {
        this(ownership, origins, links, workItems, tasks, workspaces, pullRequests, pullRequestStore, jira, connections, news, settings, clock,
                new BackgroundWorker("pull-request-tickets", log));
    }

    PullRequestTickets(TaskPullRequestOwnership ownership, WorkOrigins origins, WorkLinkStore links, WorkItemStore workItems, AgentTaskStore tasks, WorkspaceStore workspaces,
            PullRequestService pullRequests, PullRequestStore pullRequestStore, JiraClient jira, JiraConnections connections, JiraNews news, AppSettingsService settings,
            Clock clock, BackgroundWorker worker)
    {
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.origins = requireNonNull(origins, "origins is null");
        this.links = requireNonNull(links, "links is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.pullRequestStore = requireNonNull(pullRequestStore, "pullRequestStore is null");
        this.rows = new PullRequestRows(pullRequestStore, workspaces);
        this.jira = requireNonNull(jira, "jira is null");
        this.connections = requireNonNull(connections, "connections is null");
        this.news = requireNonNull(news, "news is null");
        this.settings = requireNonNull(settings, "settings is null");
        this.clock = requireNonNull(clock, "clock is null");
        this.worker = requireNonNull(worker, "worker is null");
    }

    /** The tickets behind a pull request that are saved, the nearest first, each with its new comments. Nobody is asked for it. */
    public List<News> newComments(String workspaceId, int number)
    {
        Workspace workspace = requireWorkspace(workspaces, workspaceId);
        Instant began = began(workspace, number);
        return behind(workspace, number, linking(workspace)).stream().flatMap(id -> saved(id).stream().map(ticket -> new News(ticket.key(), news.unseenComments(ticket, began),
                ticket.title(), ticket.status().name(), account(id).orElse(ticket.connectionId()), id.cloudId(), id.issueId()))).collect(toImmutableList());
    }

    /**
     * The user looks at a pull request, so what others wrote on its tickets is read again behind them.
     *
     * @param automatic whether its open page asks by itself, which stays idle in quiet hours
     */
    public void opened(String workspaceId, int number, boolean automatic)
    {
        if (automatic && settings.inQuietHours()) {
            return;
        }
        worker.run("The tickets behind #" + number + " could not be read again", () -> workspaces.findById(workspaceId)
                .filter(workspace -> rows.find(workspace, number).filter(PullRequest::open).isPresent())
                .ifPresent(workspace -> read(followed(workspace, number, linking(workspace)))));
    }

    @EventListener
    public void listsRefreshed(PullRequestsRefreshed event)
    {
        worker.runUnlessBusy("The tickets behind open pull requests could not be read again", () -> {
            // The user can refresh the lists at any time.
            if (!settings.inQuietHours()) {
                read(behindOpenPullRequests());
            }
        });
    }

    @PreDestroy
    public void close()
    {
        worker.close();
    }

    /** Those of the user's own pull requests, and of every other one that an open task of theirs works on. */
    private Set<TicketId> behindOpenPullRequests()
    {
        Collection<HostingPullRequest> mine = pullRequestStore.findHostingIdentities(pullRequests.storedCandidates().stream().filter(pr -> pr.open() && pr.origin() == AUTHORED)
                .map(PullRequest::id).collect(toImmutableSet())).values();
        ImmutableListMultimap<String, AgentTask> working = tasks.listLive().stream().filter(task -> task.interactive() && task.workspaceId().isPresent())
                .collect(toImmutableListMultimap(task -> task.workspaceId().orElseThrow(), identity()));
        ImmutableSet.Builder<TicketId> found = ImmutableSet.builder();
        for (Workspace workspace : workspaces.findAll()) {
            Optional<Long> repository = workspaces.findHostingRepositoryId(workspace.id());
            List<WorkItem> linking = linking(workspace);
            Stream.concat(mine.stream().filter(pr -> repository.equals(Optional.of(pr.repositoryId()))).map(HostingPullRequest::number),
                            ownership.linkedPullRequests(workspace.id(), working.get(workspace.id())).values().stream().filter(PullRequest::open).map(PullRequest::number))
                    .distinct().forEach(number -> found.addAll(followed(workspace, number, linking)));
        }
        return found.build();
    }

    private void read(Set<TicketId> tickets)
    {
        Instant stale = clock.instant().minus(FRESH);
        Maps.toMap(tickets, this::lastRead).entrySet().stream().filter(last -> last.getValue().isBefore(stale) && account(last.getKey()).isPresent())
                .sorted(Map.Entry.comparingByValue()).limit(TICKETS_PER_PASS).map(Map.Entry::getKey).forEach(this::read);
    }

    private void read(TicketId ticket)
    {
        // Asked for each one, since a sign-in can end on the way.
        account(ticket).ifPresent(connectionId -> {
            asked.put(ticket, clock.instant());
            try {
                jira.refreshChanged(connectionId, ticket.cloudId(), ticket.issueId());
            }
            catch (RuntimeException failure) {
                log.debug("Ticket {} could not be read again: {}", ticket.issueId(), failure.toString());
            }
        });
    }

    private Instant lastRead(TicketId ticket)
    {
        Optional<Instant> read = saved(ticket).flatMap(issue -> jira.detail(issue.connectionId(), issue.cloudId(), issue.id(), false).fetchedAt());
        return Stream.of(read, Optional.ofNullable(asked.get(ticket))).flatMap(Optional::stream).max(naturalOrder()).orElse(Instant.EPOCH);
    }

    /** The signed-in account that opens the ticket: the one that read it last, or else any on its site. */
    private Optional<String> account(TicketId ticket)
    {
        List<String> signedIn = connections.list().stream().filter(connection -> connection.state().equals("connected"))
                .filter(connection -> connection.sites().stream().anyMatch(site -> site.id().equals(ticket.cloudId()))).map(JiraDtos.Connection::id).collect(toImmutableList());
        return saved(ticket).map(JiraIssue::connectionId).filter(signedIn::contains).or(() -> signedIn.stream().findFirst());
    }

    /** A ticket as an account that is still there read it, or else as one read it that was removed since. */
    private Optional<JiraIssue> saved(TicketId ticket)
    {
        return jira.cachedIssue(ticket.cloudId(), ticket.issueId()).or(() -> jira.cachedIssues(ImmutableSet.of(ticket)).stream().findFirst());
    }

    /** The user's own pull request can be older than its first task. On somebody else's, their work began with the task. */
    private Instant began(Workspace workspace, int number)
    {
        List<Instant> starts = ownership.makers(workspace.id(), number).stream().flatMap(id -> tasks.find(TaskId.valueOf(id)).stream()).map(AgentTask::createdAt)
                .collect(toImmutableList());
        Optional<Instant> opened = rows.find(workspace, number).filter(pr -> starts.isEmpty() || pr.origin() == AUTHORED).map(PullRequest::createdAt);
        return Stream.concat(starts.stream(), opened.stream()).min(naturalOrder()).orElseGet(clock::instant);
    }

    /** The work of any workspace that links a pull request of this one's repository. */
    private List<WorkItem> linking(Workspace workspace)
    {
        return workItems.linkingRepository(workspace.monitoredRepository().fullName());
    }

    /** The tickets behind a pull request, and those that the user named in its tasks: the agents of these hear of new comments there, too. */
    private Set<TicketId> followed(Workspace workspace, int number, List<WorkItem> linking)
    {
        Stream<WorkLink> said = ownership.makers(workspace.id(), number).stream().flatMap(task -> links.from(WorkLink.task(task)).stream());
        return Stream.concat(behind(workspace, number, linking).stream(), tickets(said.filter(link -> link.kind() == NAMED).map(WorkLink::to))).collect(toImmutableSet());
    }

    private Set<TicketId> behind(Workspace workspace, int number, List<WorkItem> linking)
    {
        Set<String> from = new LinkedHashSet<>();
        cameFrom(workspace.id(), number, from);
        String key = GoalItem.numberedKey(workspace.monitoredRepository().fullName(), number);
        Stream<WorkItem> work = Stream.concat(from.stream().flatMap(each -> work(each).stream()), linking.stream().filter(item -> item.links().stream()
                .map(WorkItemLink::reference).anyMatch(link -> link.kind() == GoalItemKind.PULL_REQUEST && link.key().equalsIgnoreCase(key))));
        return tickets(Stream.concat(from.stream(), work.flatMap(this::about))).collect(toImmutableSet());
    }

    private static Stream<TicketId> tickets(Stream<String> keys)
    {
        return keys.flatMap(key -> EpicSources.ticket(key).stream()).map(ticket -> new TicketId(ticket.cloudId(), ticket.issueId()));
    }

    /** Adds the tasks of a pull request and all that they came from. A task that goes on from an earlier pull request came from what that one came from. */
    private void cameFrom(String workspaceId, int number, Set<String> found)
    {
        for (String task : ownership.makers(workspaceId, number)) {
            found.add(WorkLink.task(task));
            for (WorkLink link : origins.of(WorkLink.task(task), Optional.empty())) {
                if (found.add(link.to())) {
                    WorkLink.pullRequestNumber(link.to()).filter(round -> ownership.key(workspaceId, round).equals(Optional.of(link.to())))
                            .ifPresent(round -> cameFrom(workspaceId, round, found));
                }
            }
        }
    }

    /** The work item that holds this source or task, or is it. */
    private Optional<WorkItem> work(String key)
    {
        return key.startsWith("WORK:") ? workItems.find(key.substring("WORK:".length())) : workItems.findByIdentity(key);
    }

    /** What a work item is about, and what the user linked to it. A linked ticket that has work of its own is saved as that work. */
    private Stream<String> about(WorkItem item)
    {
        return Stream.concat(sources(item), item.contextLinks().stream().map(WorkItemContextLink::targetId)
                .flatMap(target -> Stream.concat(Stream.of(target), workItems.find(target).stream().flatMap(PullRequestTickets::sources))));
    }

    private static Stream<String> sources(WorkItem item)
    {
        return item.links().stream().map(WorkItemLink::identity);
    }
}
