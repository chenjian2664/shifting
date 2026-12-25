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
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.RelatedWorkspaceWork;
import io.github.shiftinglabs.shifting.app.items.PullRequestTickets.News;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestsRefreshed;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.utils.BackgroundWorker;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueTask;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequest.Origin;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemContextLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingPullRequest;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.store.IssueDevelopmentStore;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.core.domain.PullRequest.Origin.AUTHORED;
import static io.github.shiftinglabs.shifting.core.domain.PullRequest.Origin.OTHER;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NAMED;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TestPullRequestTickets
{
    private static final Instant NOW = Instant.parse("2026-12-23T09:00:00Z");
    private static final Duration DAY = Duration.ofDays(1);
    private static final Workspace WORKSPACE = new Workspace("ws1", "Repository", 1, RepoRef.of("owner", "repo"), Optional.empty(), Optional.empty(), 1,
            RepoRef.of("owner", "repo"), Workspace.Topology.DIRECT, "main", "https://github.com/owner/repo.git", Optional.empty(), Optional.empty(), "/managed/repo",
            Optional.empty(), Optional.empty(), 0, NOW, NOW, HostingServer.GITHUB_COM);

    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final WorkLinkStore links = mock(WorkLinkStore.class);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final JiraIssueTaskStore starts = mock(JiraIssueTaskStore.class);
    private final WorkItemStore workItems = mock(WorkItemStore.class);
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final PullRequestService pullRequests = mock(PullRequestService.class);
    private final PullRequestStore rows = mock(PullRequestStore.class);
    private final JiraClient jira = mock(JiraClient.class);
    private final JiraConnections connections = mock(JiraConnections.class);
    private final JiraNews news = mock(JiraNews.class);
    private final AppSettingsService settings = mock(AppSettingsService.class);
    private final Clock clock = mock(Clock.class);
    private final PullRequestTickets tickets = new PullRequestTickets(ownership, new WorkOrigins(links, tasks, mock(IssueDevelopmentStore.class), starts, workItems, ownership,
            mock(RelatedWorkspaceWork.class)), links, workItems, tasks, workspaces, pullRequests, rows, jira, connections, news, settings, clock,
            new BackgroundWorker(Runnable::run, LoggerFactory.getLogger(TestPullRequestTickets.class)));

    private final Map<String, JiraIssue> saved = new HashMap<>();
    private final List<PullRequest> stored = new ArrayList<>();
    /** The tickets that Jira was asked for, by the account that asked and their id. */
    private final List<String> read = new ArrayList<>();

    @BeforeEach
    void setUp()
    {
        when(clock.instant()).thenReturn(NOW);
        when(workspaces.findAll()).thenReturn(ImmutableList.of(WORKSPACE));
        when(workspaces.findById("ws1")).thenReturn(Optional.of(WORKSPACE));
        when(workspaces.findHostingRepositoryId("ws1")).thenReturn(Optional.of(8L));
        when(ownership.key(eq("ws1"), anyInt())).thenAnswer(call -> Optional.of(WorkLink.pullRequest(8, call.getArgument(1))));
        when(pullRequests.storedCandidates()).thenReturn(stored);
        when(rows.findHostingIdentities(any())).thenAnswer(call -> call.<Set<Long>>getArgument(0).stream()
                .collect(toImmutableMap(id -> id, id -> new HostingPullRequest(id, 8, id.intValue()))));
        when(jira.cachedIssue(eq("cloud"), anyString())).thenAnswer(call -> Optional.ofNullable(saved.get(call.<String>getArgument(1))));
        doAnswer(call -> read.add(call.getArgument(0) + " " + call.getArgument(2))).when(jira).refreshChanged(anyString(), anyString(), anyString());
        signedIn(connection("account", "connected", "cloud"));
    }

    @Test
    void aTicketIsBehindThePullRequestHoweverTheWorkCameFromIt()
    {
        IntStream.rangeClosed(1, 9).forEach(id -> ticket(id, Optional.empty()));
        AgentTask started = task(NOW);
        when(starts.findByTaskId(started.id().toString())).thenReturn(Optional.of(new JiraIssueTask(started.id().toString(), "ws1", new JiraIssueSource("account", "cloud", "1",
                "DEMO-1", "https://demo.atlassian.net/browse/DEMO-1", "Uploads fail over 10 MB", "", NOW), "Implement DEMO-1", NOW)));
        AgentTask fromItsPage = task(NOW);
        from(key(fromItsPage), jira(2));
        // A ticket made from the answer to a question, which was asked about another ticket in Slack.
        AgentTask fix = task(NOW);
        AgentTask question = task(NOW);
        from(key(fix), jira(3));
        from(jira(3), key(question));
        from(key(question), WorkLink.slack("slack:C1:1"), jira(4));
        made(40, started, fromItsPage, fix);
        WorkItem linked = work("w2", ImmutableList.of(source(7)));
        work("w1", ImmutableList.of(source(5), pullRequestLink("Owner/Repo#40")), jira(6), linked.id());
        work("w3", ImmutableList.of(source(8), pullRequestLink("owner/repo#41")));

        assertThat(keys(40)).containsExactly("DEMO-1", "DEMO-2", "DEMO-3", "DEMO-4", "DEMO-5", "DEMO-6", "DEMO-7");
        assertThat(keys(41)).containsExactly("DEMO-8");
    }

    @Test
    void aTaskBringsTheTicketOfItsWorkItemBeforeThatNamesThePullRequest()
    {
        ticket(5, Optional.empty());
        AgentTask task = task(NOW);
        made(40, task);
        work("w1", ImmutableList.of(source(5), new WorkItemLink(key(task), new GoalItem(GoalItemKind.TASK, task.id().toString(), "Task", task.title(), NOW))));

        assertThat(keys(40)).containsExactly("DEMO-5");
    }

    @Test
    void theNextRoundKeepsTheTicketsOfTheOneBefore()
    {
        ticket(1, Optional.empty());
        ticket(2, Optional.empty());
        AgentTask first = task(NOW);
        AgentTask next = task(NOW);
        AgentTask elsewhere = task(NOW);
        made(40, first);
        made(41, elsewhere);
        made(45, next);
        from(key(first), jira(1), WorkLink.pullRequest(8, 45));
        from(key(elsewhere), jira(2));
        // The upstream has a #41 as well.
        from(key(next), WorkLink.pullRequest(8, 40), WorkLink.pullRequest(9, 41));

        assertThat(keys(45)).containsExactly("DEMO-1");
    }

    @Test
    void countsFromWhenTheWorkBegan()
    {
        ticket(1, Optional.empty());
        when(news.unseenComments(any(), any())).thenAnswer(call -> (int) Duration.between(call.getArgument(1), NOW).toDays());
        AgentTask task = task(NOW.minus(DAY.multipliedBy(3)));
        from(key(task), jira(1));
        IntStream.of(40, 41, 42).forEach(number -> made(number, task));
        pull(40, AUTHORED, "open", NOW.minus(DAY));
        pull(41, AUTHORED, "open", NOW.minus(DAY.multipliedBy(5)));
        pull(42, OTHER, "open", NOW.minus(DAY.multipliedBy(60)));
        pull(43, OTHER, "open", NOW.minus(DAY.multipliedBy(2)));
        work("w1", ImmutableList.of(source(1), pullRequestLink("owner/repo#43")));

        assertThat(counts(40)).as("its task is older").containsExactly(3);
        assertThat(counts(41)).as("opened by hand before the first task").containsExactly(5);
        assertThat(counts(42)).as("somebody else's, where only the task is the user's work").containsExactly(3);
        assertThat(counts(43)).as("no task").containsExactly(2);
    }

    @Test
    void tellsAtOnceWhatIsSaved()
    {
        JiraIssue ticket = ticket(7, Optional.empty());
        when(news.unseenComments(eq(ticket), any())).thenReturn(2);
        AgentTask task = task(NOW);
        from(key(task), jira(7), jira(9));
        made(40, task);

        // The other one was never read.
        assertThat(tickets.newComments("ws1", 40)).containsExactly(new News("DEMO-7", 2, "Uploads fail over 7 MB", "In progress", "account", "cloud", "7"));
        assertThat(read).isEmpty();
    }

    @Test
    void aTicketOpensWithAnAccountThatIsStillThere()
    {
        JiraIssue ticket = ticket(1, Optional.empty());
        behind(40, 1);
        signedIn(connection("ended", "error", "cloud"), connection("added", "connected", "cloud"));
        // The account that read it was removed, and that copy is all there is.
        when(jira.cachedIssue("cloud", "1")).thenReturn(Optional.empty());
        when(jira.cachedIssues(ImmutableSet.of(new TicketId("cloud", "1")))).thenReturn(ImmutableList.of(ticket));

        assertThat(tickets.newComments("ws1", 40)).containsExactly(new News("DEMO-1", 0, "Uploads fail over 1 MB", "In progress", "added", "cloud", "1"));
        signedIn();
        assertThat(tickets.newComments("ws1", 40)).as("what is saved still shows").extracting(News::connectionId).containsExactly("account");
    }

    @Test
    void theListsBringWhatWasSaidBehindOpenPullRequests()
    {
        IntStream.rangeClosed(1, 5).forEach(id -> ticket(id, Optional.empty()));
        List<AgentTask> made = IntStream.rangeClosed(1, 5).mapToObj(id -> {
            AgentTask task = task(NOW);
            from(key(task), jira(id));
            return task;
        }).collect(toImmutableList());
        made(41, made.get(0));
        made(42, made.get(0), made.get(1));
        made(43, made.get(2));
        made(44, made.get(3));
        made(45, made.get(4));
        pull(41, AUTHORED, "open", NOW);
        pull(42, AUTHORED, "open", NOW);
        PullRequest helped = pull(43, OTHER, "open", NOW);
        pull(44, AUTHORED, "merged", NOW);
        pull(45, OTHER, "open", NOW);
        // Only one of the user's tasks on somebody else's pull requests is still open.
        when(tasks.listLive()).thenReturn(ImmutableList.of(made.get(2)));
        when(ownership.linkedPullRequests("ws1", ImmutableList.of(made.get(2)))).thenReturn(ImmutableMap.of(made.get(2).id().toString(), helped));

        tickets.listsRefreshed(new PullRequestsRefreshed());

        assertThat(read).as("each once, and none behind the merged or the stranger's pull request").containsExactly("account 1", "account 2", "account 3");
    }

    @Test
    void aTicketThatTheUserOnlyNamedIsReadForTheAgentAndIsNotBehindThePullRequest()
    {
        IntStream.rangeClosed(1, 3).forEach(id -> ticket(id, Optional.empty()));
        AgentTask task = task(NOW);
        made(40, task);
        pull(40, AUTHORED, "open", NOW);
        when(links.from(key(task))).thenReturn(ImmutableList.of(link(key(task), CAME_FROM, jira(1)), link(key(task), NAMED, jira(2)), link(key(task), READ, jira(3))));

        tickets.listsRefreshed(new PullRequestsRefreshed());
        assertThat(read).containsExactly("account 1", "account 2");
        read.clear();
        when(clock.instant()).thenReturn(NOW.plus(Duration.ofMinutes(3)));
        tickets.opened("ws1", 40, false);
        assertThat(read).containsExactly("account 1", "account 2");
        assertThat(keys(40)).containsExactly("DEMO-1");
    }

    @Test
    void inQuietHoursOnlyTheUserAsksJira()
    {
        behind(40, 1);
        when(settings.inQuietHours()).thenReturn(true);

        tickets.listsRefreshed(new PullRequestsRefreshed());
        tickets.opened("ws1", 40, true);
        assertThat(read).isEmpty();
        tickets.opened("ws1", 40, false);
        assertThat(read).containsExactly("account 1");
    }

    @Test
    void aPassReadsTwentyTicketsTheLongestUnreadFirst()
    {
        // Five were read just now, and each of the others an hour before the one before it. The last was only listed.
        IntStream.rangeClosed(1, 5).forEach(id -> ticket(id, Optional.of(NOW.minusSeconds(100))));
        IntStream.rangeClosed(6, 29).forEach(id -> ticket(id, Optional.of(NOW.minus(Duration.ofHours(id)))));
        behind(40, IntStream.rangeClosed(1, 30).toArray());

        tickets.listsRefreshed(new PullRequestsRefreshed());

        assertThat(read).containsExactlyElementsOf(IntStream.rangeClosed(0, 19).mapToObj(back -> "account " + (30 - back)).collect(toImmutableList()));
    }

    @Test
    void aTicketThatCannotBeReadGivesWayToTheOthers()
    {
        behind(40, IntStream.rangeClosed(1, 21).toArray());
        doAnswer(call -> {
            read.add(call.getArgument(2));
            throw new IllegalStateException("Jira request was rejected (HTTP 404)");
        }).when(jira).refreshChanged(anyString(), anyString(), anyString());

        tickets.listsRefreshed(new PullRequestsRefreshed());
        assertThat(read).hasSize(20).doesNotContain("21");
        read.clear();
        when(clock.instant()).thenReturn(NOW.plus(Duration.ofMinutes(30)));
        tickets.listsRefreshed(new PullRequestsRefreshed());
        assertThat(read).hasSize(20).startsWith("21");
        tickets.opened("ws1", 40, false);
        assertThat(read).as("all but one were tried just now").hasSize(21);
    }

    @Test
    void thePageOfAnOpenPullRequestAsksAgainAfterTwoMinutes()
    {
        ticket(1, Optional.of(NOW.minusSeconds(110)));
        ticket(2, Optional.of(NOW.minusSeconds(130)));
        behind(40, 1, 2);

        tickets.opened("ws1", 40, false);
        assertThat(read).containsExactly("account 2");
        tickets.opened("ws1", 40, false);
        assertThat(read).as("it was tried just now").hasSize(1);

        when(clock.instant()).thenReturn(NOW.plus(Duration.ofMinutes(3)));
        pull(40, AUTHORED, "closed", NOW);
        tickets.opened("ws1", 40, false);
        assertThat(read).as("nobody waits for a closed one").hasSize(1);
        pull(40, AUTHORED, "open", NOW);
        tickets.opened("ws1", 40, false);
        assertThat(read).containsExactly("account 2", "account 1", "account 2");
    }

    @Test
    void aSiteWhoseSignInEndedIsNotAsked()
    {
        behind(40, 1, 2, 3);
        signedIn(connection("account", "error", "cloud"), connection("another", "connected", "elsewhere"));
        tickets.listsRefreshed(new PullRequestsRefreshed());
        tickets.opened("ws1", 40, false);
        assertThat(read).isEmpty();
        assertThat(keys(40)).as("what is saved stays").hasSize(3);

        // It ends with the first request.
        signedIn(connection("account", "connected", "cloud"));
        doAnswer(call -> {
            read.add(call.getArgument(2));
            signedIn(connection("account", "error", "cloud"));
            throw new IllegalStateException("Jira request was rejected (HTTP 401)");
        }).when(jira).refreshChanged(anyString(), anyString(), anyString());
        tickets.listsRefreshed(new PullRequestsRefreshed());
        assertThat(read).containsExactly("1");
    }

    @Test
    void anotherAccountOnTheSiteReadsForOneThatSignedOut()
    {
        behind(40, 1);
        signedIn(connection("account", "error", "cloud"), connection("another", "connected", "cloud"));

        tickets.opened("ws1", 40, false);

        assertThat(read).containsExactly("another 1");
    }

    private List<String> keys(int number)
    {
        return tickets.newComments("ws1", number).stream().map(News::key).collect(toImmutableList());
    }

    private List<Integer> counts(int number)
    {
        return tickets.newComments("ws1", number).stream().map(News::count).collect(toImmutableList());
    }

    /** The user's own open pull request with a task that came from these tickets, of which those that have no copy yet were only listed. */
    private void behind(int number, int... ids)
    {
        IntStream.of(ids).filter(id -> !saved.containsKey(Integer.toString(id))).forEach(id -> ticket(id, Optional.empty()));
        AgentTask task = task(NOW);
        from(key(task), IntStream.of(ids).mapToObj(TestPullRequestTickets::jira).toArray(String[]::new));
        made(number, task);
        pull(number, AUTHORED, "open", NOW);
    }

    /** A saved ticket, whose comments were read then. */
    private JiraIssue ticket(int number, Optional<Instant> readAt)
    {
        String id = Integer.toString(number);
        JiraIssue issue = new JiraIssue("account", "cloud", id, "DEMO-" + id, "https://demo.atlassian.net/browse/DEMO-" + id, "Uploads fail over " + id + " MB", "", "Story",
                new JiraDtos.Status("3", "In progress", "indeterminate"), Optional.of(new JiraDtos.Person("ana", "Ana", Optional.empty())), ImmutableList.of(), Optional.empty(),
                Optional.empty(), false, false, NOW, Optional.empty(), Optional.empty(), ImmutableList.of(), false, Optional.empty(), Optional.empty());
        saved.put(id, issue);
        when(jira.detail("account", "cloud", id, false)).thenReturn(JiraDtos.Detail.builder().issue(issue).fetchedAt(readAt).build());
        return issue;
    }

    private AgentTask task(Instant created)
    {
        TaskId id = TaskId.random();
        AgentTask task = created(id, Optional.of("ws1"), true, "Raise the limit", AgentLaneId.CLAUDE_CLI, RepositoryIdentity.valueOf("owner/repo"), Path.of("/tmp", id.toString()),
                AgentPermissionPolicy.AUTO, created);
        when(tasks.find(id)).thenReturn(Optional.of(task));
        return task;
    }

    private void made(int number, AgentTask... by)
    {
        when(ownership.makers("ws1", number)).thenReturn(Stream.of(by).map(task -> task.id().toString()).collect(ImmutableSet.toImmutableSet()));
    }

    private void from(String key, String... origins)
    {
        when(links.from(key)).thenReturn(Stream.of(origins).map(origin -> link(key, CAME_FROM, origin)).collect(toImmutableList()));
    }

    private static WorkLink link(String key, WorkLink.Kind kind, String to)
    {
        return new WorkLink(key, kind, to, "ws1", NOW, "Raise the limit", Optional.empty());
    }

    private PullRequest pull(int number, Origin origin, String state, Instant opened)
    {
        PullRequest pull = new PullRequest(number, "owner/repo", number, "Raise the limit", "ana", "https://github.com/owner/repo/pull/" + number, opened, opened, origin,
                ImmutableList.of(), null, false, null, null, null, ImmutableList.of(), null, 1, 1, 0, state, null, null, null, null, null, null, null, null, null, null);
        when(rows.findByHostingRepository(8, number)).thenReturn(Optional.of(pull));
        stored.removeIf(other -> other.number() == number);
        stored.add(pull);
        return pull;
    }

    private WorkItem work(String id, List<WorkItemLink> linked, String... context)
    {
        WorkItem item = new WorkItem(id, "ws1", "Upload limits", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY, WorkItem.State.WORKING, 1, linked,
                ImmutableList.of(), NOW, NOW, WorkItem.Priority.NORMAL, ImmutableList.of(), Optional.empty(), 0,
                Stream.of(context).map(target -> new WorkItemContextLink(target, "Linked")).collect(toImmutableList()), Optional.empty());
        when(workItems.find(id)).thenReturn(Optional.of(item));
        linked.forEach(link -> when(workItems.findByIdentity(link.identity())).thenReturn(Optional.of(item)));
        List<WorkItem> known = workItems.linkingRepository("owner/repo");
        when(workItems.linkingRepository("owner/repo")).thenReturn(linked.stream().noneMatch(link -> link.reference().kind() == GoalItemKind.PULL_REQUEST) ? known
                : ImmutableList.<WorkItem>builder().addAll(known).add(item).build());
        return item;
    }

    private static WorkItemLink source(int id)
    {
        return new WorkItemLink(jira(id), new GoalItem(GoalItemKind.JIRA, GoalItem.jiraKey("account", "cloud", Integer.toString(id)), "DEMO-" + id, "Upload limits", NOW));
    }

    private static WorkItemLink pullRequestLink(String key)
    {
        return new WorkItemLink("PULL_REQUEST:" + key, new GoalItem(GoalItemKind.PULL_REQUEST, key, key.substring(key.indexOf('#')), "Raise the limit", NOW));
    }

    private void signedIn(JiraDtos.Connection... accounts)
    {
        when(connections.list()).thenReturn(ImmutableList.copyOf(accounts));
    }

    private static JiraDtos.Connection connection(String id, String state, String site)
    {
        return new JiraDtos.Connection(id, state, ImmutableList.of(new JiraDtos.Site(site, "Demo", "https://" + site + ".atlassian.net")), Optional.empty(), Optional.empty(),
                Optional.empty(), Optional.empty(), Optional.empty(), "oauth", Optional.empty());
    }

    private static String key(AgentTask task)
    {
        return WorkLink.task(task.id().toString());
    }

    private static String jira(int id)
    {
        return WorkLink.jira("cloud", Integer.toString(id));
    }
}
