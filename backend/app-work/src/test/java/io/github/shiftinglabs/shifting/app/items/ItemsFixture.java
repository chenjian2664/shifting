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

import com.google.common.collect.ArrayListMultimap;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import com.google.common.collect.ListMultimap;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentApprovalStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agenda.AgendaReader;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.agent.LookUpTools;
import io.github.shiftinglabs.shifting.app.agent.RelatedWorkspaceWork;
import io.github.shiftinglabs.shifting.app.agent.runtime.LaneAgents;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskRequests;
import io.github.shiftinglabs.shifting.app.items.LookUp.Part;
import io.github.shiftinglabs.shifting.app.jira.JiraContextReader;
import io.github.shiftinglabs.shifting.app.jira.JiraIssueContextImpl;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.jira.JiraTicketReference;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingConnectionService;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrations;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingReadSession;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.slack.SlackCards;
import io.github.shiftinglabs.shifting.app.slack.SlackFailure;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackThread;
import io.github.shiftinglabs.shifting.app.slack.SlackThreads;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingRead;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.domain.HostedIssuePreview;
import io.github.shiftinglabs.shifting.core.domain.IssueStanding;
import io.github.shiftinglabs.shifting.core.domain.IssueStatus;
import io.github.shiftinglabs.shifting.core.domain.LinkedIssue;
import io.github.shiftinglabs.shifting.core.domain.PrDetailFreshness;
import io.github.shiftinglabs.shifting.core.domain.PrRawDetail;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.PrTimelinePayload;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssueDetail;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingAccess;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingIntegration;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import io.github.shiftinglabs.shifting.core.hosting.IssueClient;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestContentReader;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestFetch;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestReader;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import io.github.shiftinglabs.shifting.core.hosting.WorkspaceHostingBinding;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.store.EpicStore;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.IssueDevelopmentStore;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueDetailStore;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueStore;
import io.github.shiftinglabs.shifting.core.store.SlackMessageStore;
import io.github.shiftinglabs.shifting.core.store.TaskPullRequestLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailbox;
import io.github.shiftinglabs.shifting.integration.google.GoogleStatus;
import io.github.shiftinglabs.shifting.integration.google.GoogleWorkspace;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import io.github.shiftinglabs.shifting.integration.jira.JiraNews;
import io.github.shiftinglabs.shifting.integration.jira.impl.JiraCache;
import org.mockito.MockMakers;

import java.net.URI;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.function.Predicate;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

/** The real readers on made-up data: a task in the workspace of owner/repo, one Jira site, and what a test adds. */
class ItemsFixture
{
    static final Instant NOW = Instant.parse("2026-12-23T09:00:00Z");
    static final String CLOUD = "cloud";

    final HostingServer server;
    final Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
    final AgentTask task = task("workspace", "Raise the upload limit");

    final AgentTaskStore tasks = mock(AgentTaskStore.class);
    final TaskRequests requests = mock(TaskRequests.class);
    final WorkItemStore workItems = mock(WorkItemStore.class);
    final EpicStore epics = mock(EpicStore.class);
    final AgendaReader agenda = mock(AgendaReader.class);
    final RelatedWorkspaceWork splits = mock(RelatedWorkspaceWork.class);
    final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    final WorkLinkStore links = mock(WorkLinkStore.class);
    final WorkOrigins origins = mock(WorkOrigins.class);
    final HostingIdentityStore identities = mock(HostingIdentityStore.class);
    final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    final WorkspaceHostingService hosting = mock(WorkspaceHostingService.class);
    final HostingConnectionService connections = mock(HostingConnectionService.class);
    final PullRequestStore pullRequests = mock(PullRequestStore.class);
    final PrDetailStore details = mock(PrDetailStore.class);
    final RepositoryIssueStore issues = mock(RepositoryIssueStore.class);
    final RepositoryIssueDetailStore issueDetails = mock(RepositoryIssueDetailStore.class);
    final IssueDevelopmentStore issueStarts = mock(IssueDevelopmentStore.class);
    final LaneAgents lanes = mock(LaneAgents.class);
    final IssueClient hostIssues = mock(IssueClient.class);
    final PullRequestReader hostRequests = mock(PullRequestReader.class);
    final PullRequestContentReader hostContents = mock(PullRequestContentReader.class);
    final JiraConnections sites = mock(JiraConnections.class);
    final JiraClient jira = mock(JiraClient.class);
    /** When Shifting first read each comment by others on a ticket, by the ticket's id. */
    final ListMultimap<String, Instant> commented = ArrayListMultimap.create();
    final JiraContextReader jiraFiles = mock(JiraContextReader.class);
    final JiraIssueTaskStore ticketStarts = mock(JiraIssueTaskStore.class);
    final SlackWindow slack = mock(SlackWindow.class);
    final SlackGroup slackGroup = mock(SlackGroup.class);
    final SlackMessageStore slackMessages = mock(SlackMessageStore.class);
    final SlackThreads slackThreads = new SlackThreads(slackMessages, mock(SlackCards.class), Clock.fixed(NOW, ZoneOffset.UTC));
    final PrivateItems gate = mock(PrivateItems.class);
    final SourceAccess limits = mock(SourceAccess.class);
    final AgentReviewStore reviews = mock(AgentReviewStore.class);
    final HeldSources held;
    final AgentTurnStore turns = mock(AgentTurnStore.class);
    final TaskPullRequestLinkStore linked = mock(TaskPullRequestLinkStore.class);
    final AgentApprovalStore approvals = mock(AgentApprovalStore.class);
    final GoogleWorkspace google = mock(GoogleWorkspace.class);
    final GoogleMailbox mailbox = mock(GoogleMailbox.class);
    final Mails mails;
    /** What was saved while a test ran. */
    final List<WorkLink> kept = new ArrayList<>();
    /** What time it is. */
    Instant now = NOW;

    private final HostingAccess access;
    private final HostingRepository repository;
    private final LookUp lookUp;
    private final StartList startList;
    private boolean attended = true;

    ItemsFixture(HostingServer server)
    {
        this.server = server;
        HostingInstance instance = new HostingInstance(1, server.provider(), server.webBaseUrl(), server.apiBaseUrl());
        access = new HostingAccess(instance, "secret-credential");
        repository = repository(8, "owner/repo", RepositoryVisibility.PRIVATE);
        when(identities.listInstances()).thenReturn(ImmutableList.of(instance));
        when(identities.findInstance(1)).thenReturn(Optional.of(instance));
        when(workspace.id()).thenReturn("workspace");
        when(workspace.server()).thenReturn(server);
        when(workspace.issueHost()).thenReturn(server.host());
        when(workspace.monitoredRepository()).thenReturn(RepoRef.of("owner", "repo"));
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        when(workspaces.findByHostingRepositoryId(8)).thenReturn(Optional.of(workspace));
        when(workspaces.isWatched("workspace")).thenReturn(true);
        when(workspaces.findHostingBinding("workspace")).thenReturn(Optional.of(new WorkspaceHostingBinding("workspace", 2, 8, Optional.empty())));
        when(hosting.captureRead("workspace")).thenReturn(new WorkspaceHostingRead(new HostingReadSession(2, "selected", access), repository, "contributor"));
        HostingIntegration integration = mock(HostingIntegration.class, withSettings().mockMaker(MockMakers.INLINE));
        when(integration.issues()).thenReturn(hostIssues);
        when(integration.pullRequests()).thenReturn(hostRequests);
        when(integration.contents()).thenReturn(hostContents);
        HostingIntegrations integrations = mock(HostingIntegrations.class);
        when(integrations.of(any(HostingTarget.class))).thenReturn(integration);
        when(hostContents.discussion(any(), any(Integer.class), any(), any())).thenAnswer(call -> new StoredPrDetail(call.<StoredPrDetail>getArgument(2).raw(), ImmutableList.of(),
                ImmutableList.of(), ImmutableList.of(), ImmutableList.of(), false));
        when(hostIssues.detail(any(), any(Integer.class))).thenAnswer(call -> said(call.getArgument(1), Optional.of(standing())));
        when(details.findFreshness(anyLong())).thenReturn(PrDetailFreshness.unknown());
        when(lanes.availableIn(any(), any())).thenReturn(true);
        sites("https://demo.atlassian.net");
        when(jira.projects()).thenReturn(ImmutableSet.of("DEMO"));
        when(jira.projects(anyString(), anyString())).thenAnswer(call -> call.getArgument(1).equals(CLOUD) ? ImmutableSet.of("DEMO")
                : saved.stream().filter(issue -> issue.cloudId().equals(call.getArgument(1))).map(issue -> JiraTicketReference.project(issue.key())).collect(toImmutableSet()));
        when(jira.cachedIssuesWithKey(anyString())).thenAnswer(call -> saved.stream().filter(issue -> issue.key().equals(call.getArgument(0))).collect(toImmutableList()));
        when(jira.cachedIssuesHolding(any(), any())).thenAnswer(call -> saved.stream().filter(call.<Predicate<JiraIssue>>getArgument(1)).collect(toImmutableList()));
        JiraService tickets = new JiraService(jira, mock(JiraIssueContextImpl.class), ticketStarts, workspaces, mock(), workItems, mock(), mock(JiraCache.class), sites,
                limits);
        when(jira.refreshIssueByKey(anyString(), anyString(), anyString())).thenThrow(new IllegalStateException("https://token@demo.atlassian.net failed"));
        JiraNews news = mock(JiraNews.class);
        when(news.commentsReadBetween(any(), any(), any())).thenAnswer(call -> (int) commented.get(call.<JiraIssue>getArgument(0).id()).stream()
                .filter(at -> at.isAfter(call.<Instant>getArgument(1)) && !at.isAfter(call.<Instant>getArgument(2))).count());
        slackWorkspaces("Demo");
        when(slack.workspace(anyString())).thenAnswer(call -> slackGroup.at(call.getArgument(0))
                .orElseThrow(() -> new SlackFailure(SlackFailure.Kind.UNREACHABLE, "Slack could not be reached: sign in to " + call.getArgument(0))));
        when(limits.limited(anyString())).thenReturn(true);
        when(gate.brought(any())).thenReturn(_ -> true);
        when(gate.closed(any())).thenReturn(true);
        when(gate.everyones(any())).thenAnswer(call -> call.getArgument(0));
        when(gate.refusal(any(), anyString(), anyCollection(), any())).thenAnswer(call -> call.<Predicate<Collection<String>>>getArgument(3).test(call.getArgument(2))
                ? Optional.empty() : Optional.of(call.getArgument(1) + " is private"));
        Clock clock = mock(Clock.class);
        when(clock.instant()).thenAnswer(_ -> now);
        when(clock.getZone()).thenReturn(ZoneOffset.UTC);
        HostedItems hosted = new HostedItems(workspaces, hosting, connections, integrations, identities, pullRequests, details, issues, issueDetails, issueStarts, ownership, lanes,
                clock);
        held = new HeldSources(origins, links, tasks, workItems, reviews, ownership, limits, clock);
        OwnItems own = new OwnItems(tasks, requests, workItems, epics, agenda, splits, ownership, issues, links, approvals, linked, held);
        mails = new Mails(links, google, mailbox, clock);
        lookUp = new LookUp(ImmutableList.of(hosted, own, mails, new Pages(links, tasks, requests, limits),
                new SlackMessages(slack, slackThreads, slackMessages, slackGroup, limits, links, new SlackPlaces(slack, slackThreads, slackGroup, limits), clock),
                new Tickets(sites, jira, news, tickets, jiraFiles, ticketStarts, pullRequests, identities, limits, clock)), hosted, origins, links, identities, held, clock);
        doAnswer(call -> kept.stream().anyMatch(link -> sameFact(link, call.getArgument(0))) || kept.add(call.getArgument(0))).when(links).save(any());
        doAnswer(call -> {
            kept.removeIf(link -> sameFact(link, call.getArgument(0)));
            return kept.add(call.getArgument(0));
        }).when(links).renew(any());
        when(links.from(anyString())).thenAnswer(call -> kept.stream().filter(link -> link.from().equals(call.getArgument(0))).collect(toImmutableList()));
        when(links.to(anyString())).thenAnswer(call -> kept.stream().filter(link -> link.to().equals(call.getArgument(0))).collect(toImmutableList()));
        // As the real one does: a start button's own thing first, then what the user attached.
        when(origins.of(anyString(), any())).thenAnswer(call -> links.from(call.getArgument(0)).stream().filter(link -> link.kind() == WorkLink.Kind.CAME_FROM)
                .collect(toImmutableList()));
        when(gate.cameFrom(any())).thenAnswer(call -> origins.of(WorkLink.task(call.<AgentTask>getArgument(0).id().toString()), Optional.empty()));
        signedIn(GoogleAccount.State.READY);
        LookUpTools viewers = mock(LookUpTools.class);
        when(viewers.viewer(any())).thenAnswer(call -> viewer(tasks.find(call.<TaskId>getArgument(0)).orElseThrow()));
        startList = new StartList(lookUp, own, origins, gate, requests, tasks, turns, ownership, linked, links, viewers, held, read -> Thread.ofVirtual().start(read), clock);
    }

    private static boolean sameFact(WorkLink link, WorkLink other)
    {
        return link.from().equals(other.from()) && link.kind() == other.kind() && link.to().equals(other.to());
    }

    /** What was saved that a screen can show. */
    List<WorkLink> shown()
    {
        return kept.stream().filter(link -> link.kind() != WorkLink.Kind.TOLD && link.kind() != WorkLink.Kind.READ_COMMENTS).collect(toImmutableList());
    }

    StartList list()
    {
        return startList;
    }

    LookUp lookUp()
    {
        return lookUp;
    }

    String open(String item)
    {
        return open(item, Optional.empty(), 0);
    }

    String open(String item, Part part, int offset)
    {
        return open(item, Optional.of(part), offset);
    }

    private String open(String item, Optional<Part> part, int offset)
    {
        return lookUp.open(viewer(), Optional.of(item), part, Optional.empty(), offset);
    }

    String openItself()
    {
        return openAs(task);
    }

    /** What another task gets that asks without a name. */
    String openAs(AgentTask asking)
    {
        return lookUp.open(viewer(asking), Optional.empty(), Optional.empty(), Optional.empty(), 0);
    }

    String openFile(String item, String file)
    {
        return lookUp.open(viewer(), Optional.of(item), Optional.of(Part.FILE), Optional.of(file), 0);
    }

    List<String> lines(String... names)
    {
        return lookUp.lines(viewer(), ImmutableList.copyOf(names), 20);
    }

    Optional<AgendaRefs.Numbered> request(String item)
    {
        return lookUp.request(viewer(), item);
    }

    /** Where the host is asked for this repository, or why it is not. */
    String asksAt(String path)
    {
        try {
            return lookUp.target(viewer(), path).repository().fullPath();
        }
        catch (RuntimeException refused) {
            return LookUp.reason(refused);
        }
    }

    Viewer viewer()
    {
        return viewer(task);
    }

    private Viewer viewer(AgentTask asking)
    {
        return new Viewer(asking, workspace, new WorkspaceHostingBinding("workspace", 2, 8, Optional.empty()), AgentLaneId.CLAUDE_CLI, Optional.empty(), attended, gate);
    }

    /** From here on Shifting started the turn, not the user. */
    void unattended()
    {
        attended = false;
    }

    /** How the sign-in to ana's Google account stands; no state once she removed it. */
    final void signedIn(GoogleAccount.State... state)
    {
        when(google.status()).thenReturn(new GoogleStatus(new GoogleStatus.Connector(GoogleStatus.ConnectorState.READY, 0, Optional.empty()),
                Stream.of(state).map(each -> new GoogleAccount("p1", "people/1", "ana@demo.example", "Ana", each, Optional.empty())).collect(toImmutableList()),
                Optional.empty()));
    }

    /** Everyone reads what this task publishes, and the user brought in only the things with these names. */
    void publicWith(String... names)
    {
        List<String> brought = ImmutableList.copyOf(names).stream().map(name -> name.toLowerCase(Locale.ROOT)).collect(toImmutableList());
        when(identities.visibility(8)).thenReturn(RepositoryVisibility.PUBLIC);
        when(gate.publicTask(itself())).thenReturn(true);
        when(gate.brought(itself())).thenReturn((Collection<String> asked) -> asked.stream().anyMatch(name -> brought.contains(name.toLowerCase(Locale.ROOT))));
    }

    /** The task that asks, also once it has a conversation. */
    private AgentTask itself()
    {
        return argThat(asked -> asked != null && asked.id().equals(task.id()));
    }

    HostingRepository repository(long id, String path, RepositoryVisibility visibility)
    {
        HostingRepository added = new HostingRepository(id, 1, Long.toString(id), path, URI.create(server.webBaseUrl() + "/" + path),
                URI.create(server.webBaseUrl() + "/" + path + ".git"), Optional.empty(), Optional.empty());
        when(identities.findRepository(id)).thenReturn(Optional.of(added));
        when(identities.findRepositories(server, path)).thenReturn(ImmutableList.of(added));
        when(identities.visibility(id)).thenReturn(visibility);
        when(connections.resolveRepository(any(), eq(path))).thenReturn(added);
        return added;
    }

    HostingTarget target(HostingRepository of)
    {
        return new HostingTarget(access, of);
    }

    HostingTarget target()
    {
        return target(repository);
    }

    /** What the host tells of an issue beside its text. */
    static RepositoryIssueDetail said(int number, Optional<IssueStanding> standing, PrTimelineEvent... timeline)
    {
        return new RepositoryIssueDetail(8, number, ImmutableList.copyOf(timeline), null, ImmutableList.of(), Optional.of(NOW), standing);
    }

    static IssueStanding standing(LinkedIssue... children)
    {
        return new IssueStanding(IssueStatus.OPEN, ImmutableList.of(), Optional.empty(), Optional.empty(), ImmutableList.copyOf(children), ImmutableList.of());
    }

    static PrTimelineEvent event(String kind, String body, PrTimelinePayload payload)
    {
        return new PrTimelineEvent(1L, kind, "ana", NOW, body, payload, Optional.empty());
    }

    /** A saved pull request, of which nothing but its row was read. */
    PullRequest pull(long repositoryId, String path, int number, String title, String branch, String body)
    {
        PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        long id = repositoryId * 1000 + number;
        when(pull.id()).thenReturn(id);
        when(pull.repo()).thenReturn(path);
        when(pull.number()).thenReturn(number);
        when(pull.title()).thenReturn(title);
        when(pull.headRef()).thenReturn(branch);
        when(pull.state()).thenReturn("open");
        when(pull.updatedAt()).thenReturn(NOW.minus(Duration.ofHours(5)));
        when(pullRequests.findByHostingRepository(repositoryId, number)).thenReturn(Optional.of(pull));
        PrRawDetail raw = raw(title, branch, body, path, number);
        when(hostRequests.fetch(any(), eq(number), any())).thenReturn(new PullRequestFetch(Optional.empty(), Optional.empty(), Optional.of(raw)));
        return pull;
    }

    /** The same, read three hours ago with what people said on it. */
    void read(PullRequest pull, String body, PrTimelineEvent... timeline)
    {
        StoredPrDetail detail = new StoredPrDetail(raw(pull.title(), pull.headRef(), body, pull.repo(), pull.number()), ImmutableList.of(), ImmutableList.copyOf(timeline),
                ImmutableList.of(), ImmutableList.of(), false);
        long id = pull.id();
        doReturn(new PrDetailFreshness(Optional.empty(), Optional.of(NOW.minus(Duration.ofHours(3))), Optional.empty(), Optional.empty())).when(details).findFreshness(id);
        when(details.find(id)).thenReturn(Optional.of(detail));
    }

    static PrRawDetail raw(String title, String branch, String body, String path, int number)
    {
        return new PrRawDetail(title, "https://github.com/" + path + "/pull/" + number, "open", "ana", "", NOW, NOW, null, body, ImmutableList.of(), ImmutableMap.of(),
                ImmutableList.of(), null, false, null, null, 1, 1, 1, 0, ImmutableList.of(), "a".repeat(40), branch, "main", "b".repeat(40), Optional.empty());
    }

    void hostIssue(HostingTarget target, int number, String title, String body)
    {
        when(hostIssues.preview(target, number)).thenReturn(new HostedIssuePreview(7000 + number, title, body, "ana", ImmutableList.of("demo"), NOW, "open", false,
                target.repository().webUrl() + "/issues/" + number, "", false));
    }

    void sites(String... addresses)
    {
        when(sites.list()).thenReturn(ImmutableList.copyOf(addresses).stream().map(address -> connection(address, "connected")).collect(toImmutableList()));
    }

    /** Jira refuses the sign-in to the first site; the others are connected. */
    void signInEnded(String ended, String... connected)
    {
        ImmutableList<JiraDtos.Connection> all = Stream.concat(Stream.of(connection(ended, "error")), Stream.of(connected).map(address -> connection(address, "connected")))
                .collect(toImmutableList());
        when(sites.list()).thenReturn(all);
    }

    private static JiraDtos.Connection connection(String address, String state)
    {
        return new JiraDtos.Connection("connection-" + address, state, ImmutableList.of(new JiraDtos.Site(address.contains("demo") ? CLOUD : "other", "Demo", address)),
                Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), "oauth", Optional.empty());
    }

    /** The workspaces that a Slack page is signed in to, each at the host of its name: T1 of the first, T2 of the next. */
    void slackWorkspaces(String... names)
    {
        List<SlackGroup.Workspace> signedIn = IntStream.range(0, names.length).mapToObj(index -> new SlackGroup.Workspace("T" + (index + 1), names[index],
                "https://" + names[index].toLowerCase(Locale.ROOT) + ".slack.com/", "U1", true, ImmutableList.of())).collect(toImmutableList());
        when(slackGroup.workspaces()).thenReturn(signedIn);
        when(slackGroup.at(anyString())).thenAnswer(call -> signedIn.stream().filter(workspace -> workspace.url().equals("https://" + call.getArgument(0) + "/")).findFirst());
    }

    /** What Slack shows of a thread, or of a channel, in #platform. */
    static SlackThread said(SlackThread.Post... posts)
    {
        return new SlackThread("C1", Optional.of("#platform"), ImmutableList.copyOf(posts));
    }

    static SlackThread.Post post(String ts, String author, String words)
    {
        return SlackThread.Post.read(ts, "U-" + author, author, words, Optional.empty());
    }

    /** A saved ticket, which Jira still has as it is saved. */
    Ticket ticket(String id, String key, String title, String text)
    {
        return ticket("demo", CLOUD, id, key, title, text);
    }

    /** One of a site that is not connected any more. */
    Ticket elsewhere(String id, String key, String title)
    {
        return ticket("other", "other", id, key, title, "");
    }

    private Ticket ticket(String site, String cloud, String id, String key, String title, String text)
    {
        String address = "https://" + site + ".atlassian.net";
        JiraIssue issue = new JiraIssue("connection-" + address, cloud, id, key, address + "/browse/" + key, title, text, "Story",
                new JiraDtos.Status("3", "In progress", "indeterminate"), Optional.empty(), ImmutableList.of(), Optional.empty(), Optional.empty(), false, false,
                NOW.minus(Duration.ofDays(1)), Optional.empty(), Optional.empty(), ImmutableList.of(), false, Optional.empty(), Optional.empty());
        saved = ImmutableList.<JiraIssue>builder().addAll(saved).add(issue).build();
        when(jira.cachedIssue(cloud, id)).thenReturn(Optional.of(issue));
        return new Ticket(issue).save();
    }

    private List<JiraIssue> saved = ImmutableList.of();

    /** What Jira tells about one ticket. */
    class Ticket
    {
        private JiraIssue issue;
        private List<JiraDtos.Comment> comments = ImmutableList.of();
        private List<JiraDtos.RelatedIssue> children = ImmutableList.of();
        private List<JiraDtos.FieldValue> fields = ImmutableList.of(new JiraDtos.FieldValue("created", "Created", "1 Dec 2026"));
        private List<JiraDtos.Attachment> files = ImmutableList.of();
        private List<JiraDtos.IssueLink> tied = ImmutableList.of();
        private Optional<List<JiraDtos.WebLink>> pages = Optional.of(ImmutableList.of());

        private Ticket(JiraIssue issue)
        {
            this.issue = issue;
        }

        Ticket comments(String... texts)
        {
            ImmutableList.Builder<JiraDtos.Comment> all = ImmutableList.builder();
            for (int i = 0; i < texts.length; i++) {
                all.add(new JiraDtos.Comment(Integer.toString(i), Optional.empty(), new JiraDtos.Person("1", "Ana", Optional.empty()), texts[i],
                        "2026-12-0" + (i + 1) + "T10:00:00.000Z", "", false, Optional.empty()));
            }
            comments = all.build();
            return save();
        }

        Ticket parts(List<String> keys)
        {
            children = keys.stream().map(key -> related(key, "Part")).collect(toImmutableList());
            return save();
        }

        /** Jira tells the other ticket's title and state with the link. */
        Ticket linked(String relation, String key, String title)
        {
            tied = ImmutableList.of(new JiraDtos.IssueLink("1", relation, related(key, title)));
            return save();
        }

        /** What stands under its web links; none of it was read without any. */
        Ticket pages(JiraDtos.WebLink... found)
        {
            pages = found.length == 0 ? Optional.empty() : Optional.of(ImmutableList.copyOf(found));
            return save();
        }

        Ticket partOf(String key)
        {
            issue = new JiraIssue(issue.connectionId(), issue.cloudId(), issue.id(), issue.key(), issue.url(), issue.title(), issue.body(), issue.type(), issue.status(),
                    issue.assignee(), issue.labels(), issue.priority(), Optional.of(new JiraDtos.Parent("1", key, "Epic", Optional.empty())), issue.hasChildren(), issue.isEpic(),
                    issue.updatedAt(), issue.dueDate(), issue.task(), issue.comments(), issue.commentsTruncated(), issue.completedAt(), issue.workspace());
            return save();
        }

        private JiraDtos.RelatedIssue related(String key, String title)
        {
            return new JiraDtos.RelatedIssue(key, key, title, "Story", new JiraDtos.Status("4", "Done", "done"), Optional.empty(), Optional.empty());
        }

        Ticket field(String name, String value)
        {
            fields = ImmutableList.of(new JiraDtos.FieldValue("customfield_1", name, value));
            return save();
        }

        Ticket file(String id, String name)
        {
            files = ImmutableList.of(new JiraDtos.Attachment(id, name, "text/plain", 2048));
            return save();
        }

        Ticket startedIn(AgentTask... started)
        {
            when(ticketStarts.findTaskIds(CLOUD, issue.id())).thenReturn(ImmutableList.copyOf(started).stream().map(each -> each.id().toString()).collect(toImmutableList()));
            return this;
        }

        String key()
        {
            return WorkLink.jira(CLOUD, issue.id());
        }

        Ticket save()
        {
            JiraDtos.Detail detail = JiraDtos.Detail.builder().issue(issue).comments(comments).fetchedAt(Optional.of(NOW.minus(Duration.ofHours(3)))).children(children)
                    .links(tied).fieldValues(fields).attachments(files).webLinks(pages).build();
            doReturn(detail).when(jira).detail(anyString(), eq(issue.cloudId()), eq(issue.id()), anyBoolean());
            return this;
        }
    }

    /** Another task, which the store has. */
    AgentTask saved(AgentTask other)
    {
        when(tasks.find(other.id())).thenReturn(Optional.of(other));
        return other;
    }

    static AgentTask task(String workspaceId, String title)
    {
        TaskId id = TaskId.random();
        return created(id, Optional.of(workspaceId), true, title, AgentLaneId.CLAUDE_CLI, RepositoryIdentity.valueOf("owner/repo"), Path.of("/tmp", id.toString()),
                AgentPermissionPolicy.AUTO, NOW);
    }

    void made(AgentTask by, PullRequest... pulls)
    {
        when(ownership.linkedPullRequest(by)).thenReturn(ImmutableList.copyOf(pulls).stream().findFirst());
        for (PullRequest pull : pulls) {
            int number = pull.number();
            when(ownership.taskIds("workspace", number)).thenReturn(ImmutableSet.of(by.id().toString()));
            when(ownership.makers("workspace", number)).thenReturn(ImmutableSet.of(by.id().toString()));
        }
    }

    static WorkLink link(String from, WorkLink.Kind kind, String to, String title)
    {
        return new WorkLink(from, kind, to, "workspace", NOW, title, Optional.empty());
    }

    static WorkLink link(String from, WorkLink.Kind kind, String to, String title, String address)
    {
        return new WorkLink(from, kind, to, "workspace", NOW, title, Optional.of(address));
    }
}
