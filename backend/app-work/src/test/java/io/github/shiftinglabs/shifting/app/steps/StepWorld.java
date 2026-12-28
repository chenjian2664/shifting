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

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentEventEnvelope;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload;
import io.github.shiftinglabs.shifting.agent.core.AgentEventSource;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.EventId;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.QueuedInputStore;
import io.github.shiftinglabs.shifting.agent.core.store.TaskLogStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.JiraTools;
import io.github.shiftinglabs.shifting.app.agent.StepTools;
import io.github.shiftinglabs.shifting.app.agent.TaskPublicationService;
import io.github.shiftinglabs.shifting.app.agent.TaskTurnWords;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.items.PrivateItems;
import io.github.shiftinglabs.shifting.app.items.SlackPlaces;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRefreshService;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.utils.BackgroundWorker;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.AssistantFollowStore;
import io.github.shiftinglabs.shifting.core.store.IssueDevelopmentStore;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestTaskStore;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleStatus;
import io.github.shiftinglabs.shifting.integration.google.GoogleWorkspace;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.mockito.MockMakers;
import org.slf4j.LoggerFactory;

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

/** The real tool with which an agent plans steps, the steps and their runner, for tasks that talk, a user who clicks, and pull requests that come and go. */
class StepWorld
{
    private static final Instant NOW = Instant.parse("2026-11-15T12:00:00Z");
    private static final AgentTurnSettings SETTINGS = new AgentTurnSettings(Optional.of("model"), Optional.empty(), AgentPermissionPolicy.AUTO,
            Duration.ofMinutes(10), ImmutableList.of(), Optional.empty(), Optional.empty());

    private final TaskPublicationService publications = mock(TaskPublicationService.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final TaskLogStore logs = mock(TaskLogStore.class);
    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final PullRequestStore pullRequests = mock(PullRequestStore.class);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final InMemoryPullRequestStepStore store = new InMemoryPullRequestStepStore();
    private final ObjectMapper mapper = new ObjectMapper();
    private final Set<String> makers = new HashSet<>();
    private final StepRunner runner;
    private final StepTools tool;
    final MovingClock clock = new MovingClock(NOW);
    final PullRequestSteps steps;
    /** What went out, the first one first. */
    final List<PullRequestStep> ran = new ArrayList<>();
    /** What holds every step back that could go. */
    Optional<String> waitsFor = Optional.empty();
    /** The one that a task starts with now. */
    String model = "opus";

    StepWorld()
    {
        PrivateItems privateItems = mock(PrivateItems.class);
        when(privateItems.closed(any())).thenReturn(true);
        JiraConnections connections = mock(JiraConnections.class);
        when(connections.list()).thenReturn(ImmutableList.of(new JiraDtos.Connection("connection", "connected",
                ImmutableList.of(new JiraDtos.Site("cloud", "Demo", "https://demo.example")), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.of(new JiraDtos.Account("connection", "Riley", Optional.empty())), Optional.empty(), "api_token", Optional.empty())));
        JiraClient jira = mock(JiraClient.class);
        JiraIssue ticket = new JiraIssue("connection", "cloud", "7", "DEMO-7", "https://demo.example/browse/DEMO-7", "Uploads fail", "", "Bug",
                new JiraDtos.Status("3", "In Progress", "indeterminate"), Optional.empty(), ImmutableList.of(), Optional.empty(), Optional.empty(), false, false, NOW,
                Optional.empty(), Optional.empty(), ImmutableList.of(), false, Optional.empty(), Optional.empty());
        when(jira.refreshIssueByKey("connection", "cloud", "DEMO-7")).thenReturn(ticket);
        GoogleWorkspace google = mock(GoogleWorkspace.class);
        GoogleAccount riley = new GoogleAccount("riley@demo.example", "people/r", "riley@demo.example", "Riley", GoogleAccount.State.READY, Optional.empty());
        when(google.status()).thenReturn(new GoogleStatus(new GoogleStatus.Connector(GoogleStatus.ConnectorState.READY, 0, Optional.empty()), ImmutableList.of(riley),
                Optional.empty()));
        when(ownership.makers(anyString(), anyInt())).thenAnswer(_ -> ImmutableSet.copyOf(makers));
        when(ownership.ownPullRequest(any())).thenReturn(Optional.empty());

        steps = new PullRequestSteps(store, ownership, pullRequests, ImmutableList.of(new Work(TicketComment.class), new Work(Email.class), new Work(NextTask.class)), _ -> {},
                clock);
        runner = new StepRunner(store, steps, tasks, provider(mock(PullRequestRefreshService.class)), clock,
                new BackgroundWorker(Runnable::run, LoggerFactory.getLogger(StepWorld.class)));
        TaskTurnWords words = new TaskTurnWords(turns, mock(QueuedInputStore.class), logs, mock(IssueDevelopmentStore.class), mock(JiraIssueTaskStore.class),
                mock(PullRequestTaskStore.class), mock(AssistantFollowStore.class));
        JiraTools tickets = new JiraTools(provider(publications), turns, mock(JiraIssueTaskStore.class), jira, connections, mock(SourceAccess.class), words,
                provider(privateItems), provider(mock(HeldSources.class)), provider(steps), mapper);
        tool = new StepTools(provider(publications), turns, words, tickets, connections, google, provider(steps), provider(mock(TicketSteps.class)),
                provider(mock(WorkOrigins.class)), provider(privateItems), provider(mock(SlackPlaces.class)), provider(runner), mapper);
    }

    /** A task with its conversation. */
    final class Talk
    {
        private final TaskId id = TaskId.random();
        private final AgentTask task = created(id, true, "Read the limit", TitleSource.USER, AgentLaneId.CODEX_CLI,
                new TaskWorktree(id, "workspace", new RepositoryIdentity("owner", "repo"), Path.of("/tmp", id.toString()), "shifting/task/" + id, "a".repeat(40)),
                AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), NOW);
        private final List<AgentEventEnvelope> events = new ArrayList<>();
        private AgentTurn turn;

        Talk()
        {
            when(publications.offered(id)).thenReturn(Optional.of(task));
            when(publications.eligible(id)).thenReturn(Optional.of(task));
            when(logs.readMarked(eq(id), any())).thenReturn(events);
            when(tasks.find(id)).thenReturn(Optional.of(task));
            makers.add(id.toString());
        }

        /** The user sends a message that begins a turn. */
        void turn(String message)
        {
            turn = AgentTurn.accepted(TurnId.random(), id, TurnId.random().toString(), SETTINGS, clock.instant());
            when(turns.findActive(id)).thenReturn(Optional.of(turn));
            says(message);
        }

        /** The user sends another one while the agent works. */
        void says(String message)
        {
            events.add(new AgentEventEnvelope(AgentEventEnvelope.CURRENT_SCHEMA_VERSION, EventId.random(), events.size() + 1, id, Optional.of(turn.id()), AgentEventSource.root(),
                    clock.instant(), new AgentEventPayload.UserMessage(message, ImmutableList.of(), AgentEventPayload.DeliveryKind.TURN, typed(message).typed())));
        }

        /** The agent plans something, and hears this. */
        String plan(String when, String how, String said, Map<String, Object> what)
        {
            ImmutableMap.Builder<String, Object> input = ImmutableMap.<String, Object>builder().put("operation", "plan").put("when", when).put("how", how).putAll(what);
            return call((said.isEmpty() ? input : input.put("words", said)).buildOrThrow());
        }

        String leaveOut(PullRequestStep step, String said)
        {
            Map<String, Object> input = ImmutableMap.of("operation", "leave_out", "step", step.id());
            return call(said.isEmpty() ? input : ImmutableMap.<String, Object>builder().putAll(input).put("words", said).buildOrThrow());
        }

        private String call(Map<String, Object> input)
        {
            try {
                JsonNode answer = mapper.readTree(tools(tool, attended(id.toString())).get("pull_request_steps").call(mapper.writeValueAsString(input)));
                return answer.path("note").asText();
            }
            catch (RuntimeException refused) {
                throw refused;
            }
            catch (Exception e) {
                throw new AssertionError(e);
            }
        }

        AgentTask task()
        {
            return task;
        }

        /** Shifting reads that this is the task's pull request. */
        void owns(PullRequest pull)
        {
            when(ownership.ownPullRequest(task)).thenReturn(Optional.of(pull));
        }
    }

    PullRequest open(int number)
    {
        PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        Instant now = clock.instant();
        when(pull.repo()).thenReturn("owner/repo");
        when(pull.number()).thenReturn(number);
        when(pull.state()).thenReturn("open");
        when(pull.createdAt()).thenReturn(now);
        when(ownership.key("workspace", number)).thenReturn(Optional.of(WorkLink.pullRequest(8, number)));
        when(pullRequests.findByHostingRepository(8, number)).thenReturn(Optional.of(pull));
        return pull;
    }

    void close(PullRequest pull)
    {
        Instant now = clock.instant();
        when(pull.state()).thenReturn("closed");
        when(pull.closedAt()).thenReturn(now);
    }

    static void reopen(PullRequest pull)
    {
        when(pull.state()).thenReturn("open");
        when(pull.closedAt()).thenReturn(null);
    }

    void merge(PullRequest pull)
    {
        Instant now = clock.instant();
        when(pull.state()).thenReturn("merged");
        when(pull.mergedAt()).thenReturn(now);
    }

    /** Shifting looks for what it can do now, a while later, so that nothing waits any more only to be looked at first. */
    void look()
    {
        clock.now = clock.now.plus(Duration.ofMinutes(6));
        runner.check();
    }

    /** All that there is, also what is over. */
    List<PullRequestStep> all()
    {
        return store.listIn(ImmutableSet.copyOf(State.values()));
    }

    List<PullRequestStep> in(State state)
    {
        return store.listIn(ImmutableSet.of(state));
    }

    PullRequestStep now(PullRequestStep step)
    {
        return steps.require(step.id());
    }

    /** The user clicks Add. */
    void add(PullRequestStep step)
    {
        steps.send(step.id(), now(step).revision());
    }

    /** The words of what went out. */
    List<String> sent()
    {
        return ran.stream().map(step -> text(step.action())).collect(toImmutableList());
    }

    static String text(StepAction action)
    {
        return switch (action) {
            case TicketComment comment -> comment.text();
            case Email email -> email.body();
            case NextTask next -> next.text();
            default -> throw new AssertionError(action);
        };
    }

    static Map<String, Object> comment(String text)
    {
        return ImmutableMap.of("do", "ticket_comment", "ticket", "DEMO-7", "text", text);
    }

    static Map<String, Object> email(String text, String... to)
    {
        return ImmutableMap.of("do", "email", "to", ImmutableList.copyOf(to), "subject", "Limits", "text", text);
    }

    static Map<String, Object> next(String text)
    {
        return ImmutableMap.of("do", "next_task", "title", "Limit by plan", "text", text);
    }

    private final class Work
            implements StepWork
    {
        private final Class<? extends StepAction> kind;

        private Work(Class<? extends StepAction> kind)
        {
            this.kind = kind;
        }

        @Override
        public Class<? extends StepAction> kind()
        {
            return kind;
        }

        @Override
        public StepAction check(String workspaceId, StepAction action)
        {
            return action instanceof NextTask next && next.model().isEmpty()
                    ? new NextTask(next.title(), next.text(), Optional.of("claude"), Optional.of(model), Optional.empty(), next.draft()) : action;
        }

        @Override
        public Optional<String> waitsFor(StepAction action)
        {
            return waitsFor;
        }

        @Override
        public Outcome run(PullRequestStep step, Optional<PullRequest> pullRequest)
        {
            ran.add(step);
            return Outcome.done(Optional.of("https://demo.example/done"));
        }
    }
}
