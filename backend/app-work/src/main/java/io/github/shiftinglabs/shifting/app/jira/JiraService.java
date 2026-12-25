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
package io.github.shiftinglabs.shifting.app.jira;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemView;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceException;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssueLocks;
import io.github.shiftinglabs.shifting.integration.jira.JiraQuery;
import io.github.shiftinglabs.shifting.integration.jira.impl.JiraCache;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static io.github.shiftinglabs.shifting.integration.jira.JiraText.unescape;
import static java.util.Objects.requireNonNull;

/** Application workflows and scheduling around the independently compiled Jira connector. */
@Service
public class JiraService
{
    private static final Logger log = LoggerFactory.getLogger(JiraService.class);
    /** A ticket's key, or its browser address with its site's host before the key. */
    private static final Pattern MENTION = Pattern.compile("https://([^/\\s]+)/browse/([A-Z][A-Z0-9_]+-[1-9][0-9]*)|\\b([A-Z][A-Z0-9_]+-[1-9][0-9]*)\\b");
    private static final int LINKED_TICKETS = 10;

    private final JiraClient client;
    private final JiraIssueContextImpl context;
    private final JiraIssueTaskStore tasks;
    private final WorkspaceStore workspaces;
    private final ObjectProvider<AppSettingsService> appSettings;
    private final WorkItemStore workItems;
    private final JiraCache cache;
    // Work items depend on Jira tickets, so release an unmarked Epic's work only when needed.
    private final ObjectProvider<WorkItemService> work;
    private final JiraConnections connections;
    private final SourceAccess access;

    public JiraService(JiraClient client, JiraIssueContextImpl context, JiraIssueTaskStore tasks, WorkspaceStore workspaces,
            ObjectProvider<AppSettingsService> appSettings, WorkItemStore workItems, ObjectProvider<WorkItemService> work, JiraCache cache, JiraConnections connections,
            SourceAccess access)
    {
        this.client = requireNonNull(client, "client is null");
        this.context = requireNonNull(context, "context is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        // Agent initialization reads Jira context and depends on settings; resolve settings only for refresh.
        this.appSettings = requireNonNull(appSettings, "appSettings is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
        this.work = requireNonNull(work, "work is null");
        this.cache = requireNonNull(cache, "cache is null");
        this.connections = requireNonNull(connections, "connections is null");
        this.access = requireNonNull(access, "access is null");
    }

    /**
     * Stops here when the user keeps the site's tickets out of the repository.
     *
     * @throws IllegalArgumentException with the reason
     */
    public void requireAllowed(String workspaceId, String cloudId)
    {
        access.refusal(workspaceId, cloudId).ifPresent(reason -> {
            throw new IllegalArgumentException(reason);
        });
    }

    /**
     * Stops here when nothing can be written to the site through this account now.
     *
     * @throws IllegalArgumentException with what the user can do about it
     */
    public void requireSignedIn(String connectionId, String cloudId)
    {
        checkArgument(connections.list().stream().filter(connection -> connection.id().equals(connectionId) && connection.state().equals("connected"))
                .flatMap(connection -> connection.sites().stream()).anyMatch(site -> site.id().equals(cloudId)),
                "The sign-in to this Jira site ended. Reconnect it in Settings → Integrations → Jira.");
    }

    /** The sites whose tickets the repository may use, by cloud id. */
    public Predicate<String> allowedSites(String workspaceId)
    {
        return access.openSites(workspaceId);
    }

    public JiraDtos.Detail unlinkTask(String connectionId, String cloudId, String issueId, String taskId)
    {
        return JiraIssueLocks.withLock(cloudId, issueId, () -> {
            tasks.findBySource(cloudId, issueId).ifPresent(link -> {
                if (!link.taskId().equals(taskId)) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "This ticket's task changed. Refresh before unlinking it.");
                }
                context.assignWorkspace(cloudId, issueId, link.workspaceId());
                tasks.retire(taskId, false);
            });
            return detail(connectionId, cloudId, issueId, false);
        });
    }

    /** The accepted Start development action also moves a To Do ticket into its workflow's working status. */
    public JiraIssue startDevelopment(JiraIssue issue, Runnable beforeWrite)
    {
        return JiraIssueLocks.withLock(issue.cloudId(), issue.id(), () -> {
            JiraDtos.Detail detail = detail(issue.connectionId(), issue.cloudId(), issue.id(), true);
            if (detail.error().isPresent() || !detail.issue().updatedAt().equals(issue.updatedAt())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Jira issue changed or could not be refreshed. Refresh it before starting development.");
            }
            if (!"new".equalsIgnoreCase(detail.issue().status().category())) {
                return detail.issue();
            }
            List<JiraDtos.Transition> working = detail.transitions().stream()
                    .filter(transition -> "indeterminate".equalsIgnoreCase(transition.to().category())).collect(ImmutableList.toImmutableList());
            List<JiraDtos.Transition> named = working.stream()
                    .filter(transition -> "In Progress".equalsIgnoreCase(transition.to().name())).collect(ImmutableList.toImmutableList());
            List<JiraDtos.Transition> candidates = named.isEmpty() ? working : named;
            if (candidates.size() != 1 || candidates.getFirst().fields().stream().anyMatch(JiraDtos.Field::required)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Jira needs a status choice or required fields. Move this ticket to In Progress, then start development again.");
            }
            JiraDtos.Detail moved = client.transition(issue.connectionId(), issue.cloudId(), issue.id(), issue.updatedAt(), candidates.getFirst().id(),
                    ImmutableMap.of(), _ -> beforeWrite.run());
            if (moved.error().isPresent() || !"indeterminate".equalsIgnoreCase(moved.issue().status().category())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Jira's status change could not be confirmed. Refresh the ticket before starting development again.");
            }
            return moved.issue();
        });
    }

    /**
     * Whether the finished work of a ticket still has to move it, so that nothing is said on one that somebody else finished.
     *
     * @throws ResponseStatusException with the reason when Jira would not move it from where it stands
     */
    public boolean canCloseWork(JiraIssueSource source, Optional<String> status)
    {
        return toDone(source, fresh(source, detail(source.connectionId(), source.cloudId(), source.issueId(), true)), status).isPresent();
    }

    /**
     * Moves a ticket into a done status of its workflow for its finished work. That is the one named, or else the one that is called Done, as
     * people are told where none is named. A workflow may have only one of another name, which is meant then, too.
     *
     * @return the ticket as it is now; empty when it was done already and stays as it is
     */
    public Optional<JiraIssue> closeWork(JiraIssueSource source, Optional<String> status)
    {
        return JiraIssueLocks.withLock(source.cloudId(), source.issueId(), () -> {
            JiraDtos.Detail detail = fresh(source, detail(source.connectionId(), source.cloudId(), source.issueId(), true));
            return toDone(source, detail, status).map(transition -> {
                JiraDtos.Detail moved = client.transition(source.connectionId(), source.cloudId(), source.issueId(), detail.issue().updatedAt(), transition.id(),
                        ImmutableMap.of());
                if (moved.error().isPresent() || !"done".equalsIgnoreCase(moved.issue().status().category())) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "Jira's status change could not be confirmed. Refresh " + source.key() + " and check it.");
                }
                return moved.issue();
            });
        });
    }

    /** The move that finishes a ticket; empty when it is done already. */
    private Optional<JiraDtos.Transition> toDone(JiraIssueSource source, JiraDtos.Detail detail, Optional<String> status)
    {
        if ("done".equalsIgnoreCase(detail.issue().status().category())) {
            return Optional.empty();
        }
        String name = status.orElseGet(() -> {
            List<String> names = doneStatuses(detail.issue());
            return names.size() == 1 ? names.getFirst() : "Done";
        });
        List<JiraDtos.Transition> there = done(detail).filter(transition -> transition.to().name().equalsIgnoreCase(name)).collect(toImmutableList());
        if (there.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Jira does not offer " + name + " for " + source.key() + " now. Move it there yourself, "
                    + "or name another done status.");
        }
        return Optional.of(there.stream().filter(transition -> transition.fields().stream().noneMatch(JiraDtos.Field::required)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT, "Jira asks for more fields to move " + source.key() + " to " + name
                        + ". Move it there yourself.")));
    }

    /**
     * Stops here when the workflow of the ticket has no done status of this name, before anybody counts on it.
     *
     * @throws IllegalArgumentException with those that it has
     */
    public void requireDoneStatus(JiraIssue ticket, String status)
    {
        List<String> done = doneStatuses(ticket);
        checkArgument(done.isEmpty() || done.stream().anyMatch(status::equalsIgnoreCase), "%s is not a done status of %s, which has: %s", status, ticket.key(),
                String.join(", ", done));
    }

    /** The names of the done statuses that the workflow of a ticket has. Where Jira does not say what a status counts as, its name has to do. */
    private List<String> doneStatuses(JiraIssue ticket)
    {
        return client.statuses(ticket.connectionId(), ticket.cloudId(), project(ticket.key()), ticket.type()).stream()
                .filter(each -> each.category().isEmpty() || "done".equalsIgnoreCase(each.category())).map(JiraDtos.Status::name).distinct().collect(toImmutableList());
    }

    /** Whether the ticket can go to this done status from where it stands. */
    public static boolean offers(JiraDtos.Detail detail, String status)
    {
        return done(detail).anyMatch(transition -> transition.to().name().equalsIgnoreCase(status));
    }

    private static Stream<JiraDtos.Transition> done(JiraDtos.Detail detail)
    {
        return detail.transitions().stream().filter(transition -> "done".equalsIgnoreCase(transition.to().category()));
    }

    private static JiraDtos.Detail fresh(JiraIssueSource source, JiraDtos.Detail detail)
    {
        if (detail.error().isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Jira could not be refreshed. Try again once " + source.key() + " opens in Jira.");
        }
        return detail;
    }

    /** Detached attempts retain context but can no longer write to the ticket. */
    public void pullRequestPublished(String taskId, String url)
    {
        tasks.findByTaskId(taskId).ifPresent(link -> JiraIssueLocks.withLock(link.source().cloudId(), link.source().issueId(), () -> {
            JiraIssueSource source = link.source();
            if (tasks.findBySource(source.cloudId(), source.issueId()).filter(current -> current.taskId().equals(taskId)).isEmpty()
                    || access.refusal(link.workspaceId(), source.cloudId()).isPresent()) {
                return null;
            }
            String operationId = stableId(source.identity() + "\n" + url).toString();
            String key = "development-comment." + operationId;
            if (!cache.read(key, PullRequestComment.class).map(PullRequestComment::completed).orElse(false)) {
                String body = "I opened a PR to address this issue. Work is still in progress, and I’m waiting for review.\n" + url;
                client.comment(source.connectionId(), source.cloudId(), source.issueId(), body, ImmutableMap.of(), operationId, Optional.empty());
                cache.write(key, new PullRequestComment(body, true));
            }
            return null;
        }));
    }

    private record PullRequestComment(String body, boolean completed) {}

    public boolean isEpic(String cloudId, String issueId)
    {
        return context.isEpic(cloudId, issueId);
    }

    public Optional<String> assignedWorkspace(String cloudId, String issueId)
    {
        return context.assignedWorkspace(cloudId, issueId);
    }

    public void recordRead(String connectionId, String cloudId, String issueId, int dwellSeconds)
    {
        context.recordRead(issue(connectionId, cloudId, issueId), dwellSeconds);
    }

    // Not a sync the closing app may cut off: the tickets whose comments are still to be read are known only to the running poll.
    @Scheduled(fixedDelay = 600000, initialDelay = 60000, scheduler = "backgroundJobScheduler")
    public void poll()
    {
        if (!appSettings.getObject().inQuietHours()) {
            client.refreshWatched();
        }
    }

    public JiraDtos.Detail epic(String connectionId, String cloudId, String issueId, boolean epic)
    {
        return JiraIssueLocks.withLock(cloudId, issueId, () -> {
            JiraIssue issue = issue(connectionId, cloudId, issueId);
            if (epic && tasks.findBySource(cloudId, issueId).isPresent()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "This ticket already has a development task.");
            }
            if (epic && issue.workspace().isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Assign a Shifting workspace before marking this ticket as an Epic.");
            }
            if (!epic) {
                // Unmarking removes the Epic's view first: a failure then leaves the ticket marked, and retrying unmarks it again.
                issue.workspace().ifPresent(workspace -> work.getObject().releaseEpic(workspace.id(), WorkItemLink.jiraIdentity(cloudId, issueId)));
            }
            context.setEpic(cloudId, issueId, epic);
            return detail(connectionId, cloudId, issueId, false);
        });
    }

    public JiraDtos.Detail assignWorkspace(String connectionId, String cloudId, String issueId, String workspaceId)
    {
        checkArgument(workspaceId != null && !workspaceId.isBlank(), "Workspace is required");
        requireAllowed(workspaceId, cloudId);
        return JiraIssueLocks.withLock(cloudId, issueId, () -> {
            JiraIssue issue = issue(connectionId, cloudId, issueId);
            WorkspaceException.requireWorkspace(workspaces, workspaceId);
            if (issue.task().filter(task -> !task.workspaceId().equals(workspaceId)).isPresent()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "This ticket's development task belongs to another workspace.");
            }
            // A launch must match both this assignment and the work item's workspace; moving only one strands the ticket.
            if (workItems.findByIdentity(WorkItemLink.jiraIdentity(cloudId, issueId)).filter(item -> !item.workspaceId().equals(workspaceId)).isPresent()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "This ticket's work item belongs to another workspace.");
            }
            context.assignWorkspace(cloudId, issueId, workspaceId);
            return detail(connectionId, cloudId, issueId, false);
        });
    }

    /** Takes back the workspace that a stopped start gave the ticket. */
    public void releaseWorkspace(String cloudId, String issueId, String workspaceId)
    {
        JiraIssueLocks.withLock(cloudId, issueId, () -> {
            context.releaseWorkspace(cloudId, issueId, workspaceId);
            return null;
        });
    }

    public WorkItemView createLocalChild(String connectionId, String cloudId, String issueId, String id, String title, String description)
    {
        JiraIssue parent = issue(connectionId, cloudId, issueId);
        String workspaceId = parent.workspace().orElseThrow(() -> new IllegalArgumentException("Assign a Shifting workspace before adding local work")).id();
        if (!parent.isEpic()) {
            epic(connectionId, cloudId, issueId, true);
        }
        return work.getObject().createInEpic(workspaceId, id, WorkItemLink.jiraIdentity(cloudId, issueId), title,
                WorkItem.Kind.DEVELOP, description, WorkItem.CompletionRule.MERGED_DELIVERY);
    }

    public JiraDtos.Detail refreshDetail(String connectionId, String cloudId, String issueId, boolean automatic)
    {
        return detail(connectionId, cloudId, issueId, !automatic || !appSettings.getObject().inQuietHours());
    }

    public List<JiraDtos.Board> findBoards(String connectionId, String cloudId, String words)
    {
        return client.findBoards(connectionId, cloudId, words);
    }

    public List<JiraDtos.Person> findPeople(String connectionId, String cloudId, String words)
    {
        return client.findPeople(connectionId, cloudId, words);
    }

    public List<JiraDtos.Sprint> sprints(String connectionId, String cloudId, Optional<Long> boardId, boolean refresh)
    {
        return client.sprints(connectionId, cloudId, boardId, refresh);
    }

    public JiraDtos.IssuePage issues(String connectionId, String cloudId, JiraQuery query, boolean refresh, Optional<String> nextPageToken)
    {
        return client.issues(connectionId, cloudId, query, refresh, nextPageToken);
    }

    public JiraIssue issue(String connectionId, String cloudId, String issueId)
    {
        return client.issue(connectionId, cloudId, issueId);
    }

    public JiraDtos.IssuePage workspaceIssues(String workspaceId, boolean refresh)
    {
        WorkspaceException.requireWorkspace(workspaces, workspaceId);
        List<JiraIssue> assigned = client.cachedIssues().stream()
                .filter(issue -> issue.workspace().filter(workspace -> workspace.id().equals(workspaceId)).isPresent())
                .sorted(Comparator.comparing(JiraIssue::updatedAt).reversed()).collect(ImmutableList.toImmutableList());
        List<JiraIssue> result = new ArrayList<>();
        Optional<String> error = Optional.empty();
        for (JiraIssue issue : assigned) {
            if (refresh) {
                try {
                    issue = client.refreshIssue(issue.connectionId(), issue.cloudId(), issue.id());
                }
                catch (RuntimeException failure) {
                    error = Optional.of("Some tickets could not be refreshed. Showing saved tickets. Refresh to try again.");
                }
            }
            result.add(issue);
        }
        return new JiraDtos.IssuePage(result, refresh && error.isEmpty() ? Optional.of(Instant.now()) : Optional.empty(), error, Optional.empty());
    }

    public Optional<JiraIssue> cachedIssue(String cloudId, String issueId)
    {
        return client.cachedIssue(cloudId, issueId);
    }

    public JiraIssue refreshIssue(String connectionId, String cloudId, String issueId)
    {
        return client.refreshIssue(connectionId, cloudId, issueId);
    }

    public JiraIssue refreshIssueByKey(String connectionId, String cloudId, String key)
    {
        return client.refreshIssueByKey(connectionId, cloudId, key);
    }

    /**
     * The ticket with this key as Jira has it now, saved like any other read. With a host, only the connected site there is asked; without one,
     * each connected site in turn, first those with a saved ticket from the key's project, until one has it. {@code reading} runs once, before
     * the first request. Empty when no connected site matches; when every site asked fails, the last failure is thrown.
     */
    public Optional<JiraIssue> readByKey(String key, Optional<String> host, Runnable reading)
    {
        Set<String> known = host.isPresent() ? ImmutableSet.of() : client.searchableCachedIssues().stream()
                .filter(ticket -> project(ticket.key()).equals(project(key))).map(JiraIssue::cloudId).collect(toImmutableSet());
        List<SiteAccount> sites = connections.list().stream().filter(connection -> connection.state().equals("connected"))
                .flatMap(connection -> connection.sites().stream().filter(site -> host.map(value -> on(site, value)).orElse(true))
                        .map(site -> new SiteAccount(connection.id(), site.id())))
                .sorted(Comparator.comparing(site -> !known.contains(site.siteId())))
                .collect(toImmutableList());
        if (sites.isEmpty()) {
            return Optional.empty();
        }
        reading.run();
        RuntimeException failure = new IllegalStateException("No connected Jira site has " + key);
        for (SiteAccount site : sites) {
            try {
                return Optional.of(client.refreshIssueByKey(site.connectionId(), site.siteId(), key));
            }
            catch (RuntimeException next) {
                failure = next;
            }
        }
        throw failure;
    }

    /** A ticket another one points to, and how: its Jira link's relation, "parent", or "mentioned in description". */
    public record LinkedTicket(String key, String relation) {}

    /**
     * Direct references in order: parent, Jira links either way, then tickets mentioned on the same site.
     * A bare key counts only for a project known to this connection so "UTF-8" is no ticket.
     */
    public List<LinkedTicket> linkedTickets(JiraIssue issue, List<JiraDtos.IssueLink> links)
    {
        Map<String, String> linked = new LinkedHashMap<>();
        issue.parent().ifPresent(parent -> linked.put(parent.key(), "parent"));
        links.forEach(link -> linked.putIfAbsent(link.issue().key(), link.relation()));
        Optional<String> site = host(issue.url());
        Set<String> projects = ImmutableSet.<String>builder().add(project(issue.key())).addAll(client.projects(issue.connectionId(), issue.cloudId())).build();
        MENTION.matcher(unescape(issue.body())).results()
                .flatMap(mention -> mention.group(3) != null
                        ? Stream.of(mention.group(3)).filter(key -> projects.contains(project(key)))
                        : Stream.of(mention.group(2)).filter(key -> site.filter(mention.group(1)::equalsIgnoreCase).isPresent()))
                .forEach(key -> linked.putIfAbsent(key, "mentioned in description"));
        linked.remove(issue.key());
        return linked.entrySet().stream().map(entry -> new LinkedTicket(entry.getKey(), entry.getValue())).collect(toImmutableList());
    }

    private static String project(String key)
    {
        return key.substring(0, key.lastIndexOf('-')).toUpperCase(Locale.ROOT);
    }

    private static Optional<String> host(String url)
    {
        try {
            return Optional.ofNullable(URI.create(url).getHost());
        }
        catch (IllegalArgumentException malformed) {
            return Optional.empty();
        }
    }

    private static boolean on(JiraDtos.Site site, String host)
    {
        return (site.url().toLowerCase(Locale.ROOT) + "/").startsWith("https://" + host.toLowerCase(Locale.ROOT) + "/");
    }

    private record SiteAccount(String connectionId, String siteId) {}

    public JiraDtos.Detail detail(String connectionId, String cloudId, String issueId, boolean refresh)
    {
        return client.detail(connectionId, cloudId, issueId, refresh);
    }

    public List<JiraDtos.Choice> publicationTypes(String connectionId, String cloudId, String project)
    {
        return client.publicationTypes(connectionId, cloudId, project);
    }

    public JiraIssueSource publishWorkItem(String connectionId, String cloudId, String project, String type, String title, String body)
    {
        return client.publishWorkItem(connectionId, cloudId, project, type, title, body);
    }

    public List<JiraDtos.LinkType> linkTypes(String connectionId, String cloudId)
    {
        return client.linkTypes(connectionId, cloudId);
    }

    public JiraDtos.Detail link(String connectionId, String cloudId, String issueId, String typeId, boolean outward, String key)
    {
        return client.link(connectionId, cloudId, issueId, typeId, outward, key);
    }

    public JiraDtos.Detail update(String connectionId, String cloudId, String issueId, Instant expected, Map<String, Object> fields)
    {
        return client.update(connectionId, cloudId, issueId, expected, fields);
    }

    public JiraDtos.Detail transition(String connectionId, String cloudId, String issueId, Instant expected, String transitionId, Map<String, Object> fields)
    {
        return client.transition(connectionId, cloudId, issueId, expected, transitionId, fields);
    }

    public JiraDtos.Detail move(String connectionId, String cloudId, String issueId, Instant expected, Optional<Long> sprintId)
    {
        return client.move(connectionId, cloudId, issueId, expected, sprintId);
    }

    public JiraDtos.Detail comment(String connectionId, String cloudId, String issueId, String body, Map<String, String> mentions, String operationId, Optional<String> parentId)
    {
        return client.comment(connectionId, cloudId, issueId, body, mentions, operationId, parentId);
    }

    public JiraDtos.Detail editComment(String connectionId, String cloudId, String issueId, String commentId, String body, Map<String, String> mentions, String expectedUpdated)
    {
        return client.editComment(connectionId, cloudId, issueId, commentId, body, mentions, expectedUpdated);
    }

    public List<JiraIssue> cachedIssues(Set<JiraClient.TicketId> tickets)
    {
        return client.cachedIssues(tickets);
    }

    public List<JiraIssue> cachedIssues(String connectionId, String cloudId)
    {
        return client.cachedIssues(connectionId, cloudId);
    }

    public List<JiraIssue> cachedIssues()
    {
        return client.cachedIssues();
    }

    public List<JiraIssue> searchableCachedIssues()
    {
        return client.searchableCachedIssues();
    }

    public List<JiraIssue> attention()
    {
        return client.attention();
    }
}
