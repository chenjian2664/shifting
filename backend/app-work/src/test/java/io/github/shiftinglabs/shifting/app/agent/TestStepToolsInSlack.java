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
package io.github.shiftinglabs.shifting.app.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalDecision;
import io.github.shiftinglabs.shifting.app.items.PrivateItems;
import io.github.shiftinglabs.shifting.app.items.SlackPlaces;
import io.github.shiftinglabs.shifting.app.items.SlackPlaces.Place;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.slack.SlackAddress;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup.Workspace;
import io.github.shiftinglabs.shifting.app.steps.PullRequestSteps;
import io.github.shiftinglabs.shifting.app.steps.PullRequestSteps.Way;
import io.github.shiftinglabs.shifting.app.steps.PullRequestSteps.Wish;
import io.github.shiftinglabs.shifting.app.steps.StepRunner;
import io.github.shiftinglabs.shifting.app.steps.StepWork.Outcome;
import io.github.shiftinglabs.shifting.app.steps.TicketSteps;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import io.github.shiftinglabs.shifting.core.domain.UserWords;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.integration.google.GoogleWorkspace;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static io.github.shiftinglabs.shifting.app.agent.TestStepTools.connection;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** The part of the tool that writes in Slack, and what it does at once on a card. */
class TestStepToolsInSlack
{
    private static final Instant NOW = Instant.parse("2026-12-20T12:00:00Z");
    private static final Workspace DEMO = new Workspace("T1", "Demo", "https://demo.slack.com/", "U1", true, ImmutableList.of());
    private static final String THREAD = "https://demo.slack.com/archives/C1/p1766600000000100";
    private static final String CARD = "slack:C1:1766600000.000100";
    private static final String SENTENCE = "When this is merged, tell ana in the thread that it works.";
    private static final SlackMessage ANSWER = new SlackMessage("T1", "C1", Optional.of("1766600000.000100"), "ana in #uploads", "It works with 20 MB now.");

    private final TaskId id = TaskId.random();
    private final AgentTask task = created(id, Optional.of("workspace"), true, "Read the limit", AgentLaneId.CODEX_CLI, RepositoryIdentity.valueOf("owner/repo"),
            Path.of("/tmp/task"), AgentPermissionPolicy.AUTO, NOW);
    private final AgentTurn turn = AgentTurn.accepted(TurnId.random(), id, "first", new AgentTurnSettings(Optional.of("model"), Optional.empty(), AgentPermissionPolicy.AUTO,
            Duration.ofMinutes(10), ImmutableList.of(), Optional.empty(), Optional.empty()), NOW);
    private final TaskPublicationService publications = mock(TaskPublicationService.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final TaskTurnWords words = mock(TaskTurnWords.class);
    private final PullRequestSteps steps = mock(PullRequestSteps.class);
    private final StepRunner runner = mock(StepRunner.class);
    private final SlackPlaces places = mock(SlackPlaces.class);
    private final WorkOrigins origins = mock(WorkOrigins.class);
    private final PrivateItems privateItems = mock(PrivateItems.class);
    private final JiraConnections connections = mock(JiraConnections.class);
    private final ObjectMapper mapper = new ObjectMapper();
    private final StepTools feature = new StepTools(provider(publications), turns, words, mock(JiraTools.class), connections, mock(GoogleWorkspace.class), provider(steps),
            provider(mock(TicketSteps.class)), provider(origins), provider(privateItems), provider(places), provider(runner), mapper);
    private final List<String> asked = new ArrayList<>();
    private ProviderApprovalDecision decision = ProviderApprovalDecision.allow();

    @BeforeEach
    void setUp()
    {
        when(publications.offered(id)).thenReturn(Optional.of(task));
        when(publications.eligible(id)).thenReturn(Optional.of(task));
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
        when(words.startedByUser(any(), any())).thenReturn(true);
        when(words.sentences(any(), any(), anyString())).thenAnswer(call -> {
            String typed = SlackAddress.toThreads(call.getArgument(2));
            return UserWords.sentences(typed, typed);
        });
        when(words.wrote(any(), any(), anyString())).thenReturn(true);
        when(words.said(any())).thenReturn(ImmutableList.of(SENTENCE));
        when(privateItems.closed(any())).thenReturn(true);
        when(origins.of(any(), any())).thenReturn(ImmutableList.of());
        when(places.thread("workspace", SlackAddress.of(THREAD).orElseThrow()))
                .thenReturn(new Place(DEMO, "C1", Optional.of("1766600000.000100"), "ana in #uploads", Optional.of("Uploads over 10 MB fail")));
        when(places.channel("workspace", "#uploads")).thenReturn(new Place(DEMO, "C1", Optional.empty(), "#uploads", Optional.empty()));
        when(places.workspace("T1")).thenReturn("Demo");
        when(steps.ready(any(), any())).thenAnswer(call -> call.getArgument(1));
        when(steps.checked(any(), any())).thenAnswer(call -> call.getArgument(1));
        when(words.wroteAt(any(), any(), any())).thenReturn(turn.createdAt());
        when(steps.add(any(), any(), any(), any())).thenAnswer(call -> step(call.getArgument(3),
                call.<Wish>getArgument(1).way() == Way.BY_ITSELF ? State.PLANNED : State.IDEA, Optional.empty()));
    }

    @Test
    void theThreadThatTheWorkCameFromIsAnsweredOnceThePullRequestMerges()
            throws Exception
    {
        when(origins.of(WorkLink.task(id.toString()), Optional.empty())).thenReturn(ImmutableList.of(new WorkLink(WorkLink.task(id.toString()), WorkLink.Kind.CAME_FROM,
                WorkLink.slack(CARD), "workspace", NOW, "Slack, #uploads", Optional.of(THREAD))));

        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "words", SENTENCE)).path("note").asText()).startsWith("Planned.");
        verify(steps).add(task, new Wish(turn.id(), turn.createdAt(), Optional.of(SENTENCE), Way.BY_ITSELF), Moment.MERGED, ANSWER);
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "words", "When this is merged, tell Ana")).path("note").asText()).as("who began it")
                .startsWith("Planned.");
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "words", "When this is merged, tell me")).path("note").asText())
                .startsWith("Saved, but not to go by itself");
    }

    @Test
    void aThreadOrAChannelCountsOnlyWhenTheUserNamedIt()
            throws Exception
    {
        SlackMessage inChannel = new SlackMessage("T1", "C1", Optional.empty(), "#uploads", ANSWER.text());
        String sentence = "Once it is merged, post in #uploads that it works.";
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", "uploads", "words", sentence)).path("note").asText())
                .startsWith("Saved, but not to go by itself, because the user did not name #uploads");
        verify(steps).add(task, new Wish(turn.id(), turn.createdAt(), Optional.of(sentence), Way.ASKED), Moment.MERGED, inChannel);

        when(words.said(any())).thenReturn(ImmutableList.of(sentence));
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", "#uploads", "words", sentence)).path("note").asText()).startsWith("Planned.");
        verify(steps).add(task, new Wish(turn.id(), turn.createdAt(), Optional.of(sentence), Way.BY_ITSELF), Moment.MERGED, inChannel);

        // The user pasted the link to an answer in the thread.
        String answer = "https://demo.slack.com/archives/C1/p1766610000000200?thread_ts=1766600000.000100&cid=C1";
        String linked = "When it is merged, reply in the thread " + answer;
        when(words.said(any())).thenReturn(ImmutableList.of(linked));
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", answer, "words", linked)).path("note").asText()).startsWith("Planned.");
        verify(steps).add(task, new Wish(turn.id(), turn.createdAt(), Optional.of(linked), Way.BY_ITSELF), Moment.MERGED, ANSWER);

        assertThatThrownBy(() -> call("merges", ImmutableMap.of("text", ANSWER.text()))).hasMessageContaining("did not come from a thread in Slack");
    }

    @ParameterizedTest
    @ValueSource(strings = {"When this is merged, tell #uploads that uploads over 10 MB don't fail any more", "Once it lands, drop a note in #uploads.",
            "After the merge, let the uploads channel know: it works, no need to split files", "Post it in #uploads as soon as this is merged",
            "When this is merged, comment on DEMO-7 and announce it in #uploads", "When it's merged, message #uploads", "When this is merged, give #uploads a heads up"})
    void theUserCanTellAChannelInManyWays(String sentence)
            throws Exception
    {
        when(words.said(any())).thenReturn(ImmutableList.of(sentence));
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", "#uploads", "words", sentence)).path("note").asText()).startsWith("Planned.");
    }

    @ParameterizedTest
    @ValueSource(strings = {"When this is merged, don't tell #uploads yet", "When this is merged, tell #random, not #uploads", "Tell #uploads that we look into it"})
    void aChannelIsToldNothingWhenTheWordsLeaveItOutOrNameNoMoment(String sentence)
            throws Exception
    {
        when(words.said(any())).thenReturn(ImmutableList.of(sentence));
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", "#uploads", "words", sentence)).path("note").asText())
                .startsWith("Saved, but not to go by itself");
    }

    @ParameterizedTest
    @ValueSource(strings = {"#2026-launch", "#公告", "#émission"})
    void whateverAChannelIsCalledTheSentenceHasToNameIt(String channel)
            throws Exception
    {
        String other = "When this is merged, post it in Slack in #uploads.";
        String own = "When this is merged, post it in Slack in " + channel + ".";
        when(words.said(any())).thenReturn(ImmutableList.of("The numbers in " + channel + " are old.", other));
        when(places.channel("workspace", channel)).thenReturn(new Place(DEMO, "C9", Optional.empty(), channel, Optional.empty()));
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", channel, "words", other)).path("note").asText())
                .startsWith("Saved, but not to go by itself, because the user did not name " + channel);
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", channel, "words", own)).path("note").asText()).startsWith("Planned.");
    }

    @Test
    void aLongerNameInAnotherScriptIsAnotherChannel()
            throws Exception
    {
        String sentence = "When this is merged, tell #上传讨论 that it works.";
        when(words.said(any())).thenReturn(ImmutableList.of(sentence));
        when(places.channel("workspace", "#上传")).thenReturn(new Place(DEMO, "C9", Optional.empty(), "#上传", Optional.empty()));
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", "#上传", "words", sentence)).path("note").asText())
                .startsWith("Saved, but not to go by itself, because the user did not name #上传");
    }

    @Test
    void aMailToWhoeverBeganTheThreadIsNoMessageInIt()
            throws Exception
    {
        when(origins.of(WorkLink.task(id.toString()), Optional.empty())).thenReturn(ImmutableList.of(new WorkLink(WorkLink.task(id.toString()), WorkLink.Kind.CAME_FROM,
                WorkLink.slack(CARD), "workspace", NOW, "Slack, #uploads", Optional.of(THREAD))));
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "words", "When this is merged, write ana a mail that it works.")).path("note").asText())
                .startsWith("Saved, but not to go by itself, because the user's words do not say in plain English that they want this done");
    }

    @Test
    void aSentenceAboutAnotherPlaceDoesNotMeanTheThread()
            throws Exception
    {
        when(origins.of(WorkLink.task(id.toString()), Optional.empty())).thenReturn(ImmutableList.of(new WorkLink(WorkLink.task(id.toString()), WorkLink.Kind.CAME_FROM,
                WorkLink.slack(CARD), "workspace", NOW, "Slack, #uploads", Optional.of(THREAD))));
        for (String sentence : ImmutableList.of("When this is merged, post in the channel #random about the ticket",
                "When this is merged, answer the thread https://demo.slack.com/archives/C2/p1766600000000300")) {
            assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "words", sentence)).path("note").asText()).as(sentence).startsWith("Saved, but not to go by itself");
        }
    }

    @Test
    void aChannelsDayGivesNoThreadAndANamedWorkspaceHasToBeTheUsersToo()
            throws Exception
    {
        when(origins.of(WorkLink.task(id.toString()), Optional.empty())).thenReturn(ImmutableList.of(new WorkLink(WorkLink.task(id.toString()), WorkLink.Kind.CAME_FROM,
                WorkLink.slack("slack:C1:catchup"), "workspace", NOW, "Slack, #uploads", Optional.of(THREAD))));
        assertThatThrownBy(() -> call("merges", ImmutableMap.of("text", ANSWER.text()))).hasMessageContaining("did not come from a thread in Slack");

        when(places.channel("workspace", "#uploads in acme")).thenReturn(new Place(DEMO, "C1", Optional.empty(), "#uploads in Acme", Optional.empty()));
        String sentence = "Once it is merged, post in #uploads that it works.";
        when(words.said(any())).thenReturn(ImmutableList.of(sentence));
        assertThat(call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", "#uploads in Acme", "words", sentence)).path("note").asText())
                .startsWith("Saved, but not to go by itself, because the user did not name acme");
    }

    @Test
    void inAPublicRepositoryNothingIsToldOfAPlaceThatTheUserDidNotBring()
    {
        when(privateItems.refusal(eq(task), eq(THREAD), any())).thenReturn(Optional.of(THREAD + " is private"));
        when(privateItems.refusal(eq(task), eq("#uploads"), any())).thenReturn(Optional.of("#uploads is private"));

        assertThatThrownBy(() -> call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", THREAD))).hasMessage(THREAD + " is private");
        assertThatThrownBy(() -> call("merges", ImmutableMap.of("text", ANSWER.text(), "channel", "uploads"))).hasMessage("#uploads is private");
        verify(places, never()).thread(any(), any());
        verify(places, never()).channel(any(), any());
    }

    @Test
    void whatGoesOutNowIsShownToTheLetterFirst()
            throws Exception
    {
        Map<String, Object> message = ImmutableMap.of("text", ANSWER.text(), "channel", THREAD);
        when(runner.now(task, turn.id(), ANSWER)).thenReturn(Outcome.done(Optional.of(THREAD)));
        assertThat(text("now", message)).isEqualTo("Done. It is at " + THREAD + ". Tell the user in one line.");
        assertThat(asked).containsExactly("Write in Slack|ana in #uploads · Demo · “Uploads over 10 MB fail”\n\nIt works with 20 MB now.");

        when(runner.now(task, turn.id(), ANSWER)).thenReturn(Outcome.unsure("Slack gave no answer"));
        assertThat(text("now", message)).contains("Nobody knows whether it went out", "Do not do it again");

        when(runner.now(task, turn.id(), ANSWER)).thenReturn(Outcome.failed("Slack says the channel is archived"));
        assertThatThrownBy(() -> text("now", message)).hasMessage("It was not done, and nothing of it waits: Slack says the channel is archived");

        decision = ProviderApprovalDecision.deny();
        clearInvocations(runner);
        assertThat(text("now", message)).isEqualTo("Not approved. Nothing was posted. Do not retry without a new user request.");
        verify(runner, never()).now(any(), any(), any());
    }

    @Test
    void aTicketOfNowIsShownWithItsTypeAndItsPlace()
            throws Exception
    {
        JiraDtos.Site site = new JiraDtos.Site("cloud", "Demo", "https://demo.example");
        when(connections.list()).thenReturn(ImmutableList.of(connection("connection", site)));
        when(runner.now(eq(task), eq(turn.id()), any())).thenReturn(Outcome.done(Optional.of("https://demo.example/browse/DOCS-1")));
        Map<String, Object> bug = ImmutableMap.of("operation", "plan", "when", "now", "do", "new_ticket", "type", "Bug", "project", "DOCS", "title", "Name the limit",
                "text", "It is in the settings now.");
        tool(bug);
        assertThat(asked).containsExactly("Create Jira ticket|Bug in DOCS\n\nName the limit\n\nIt is in the settings now.");

        when(connections.list()).thenReturn(ImmutableList.of(connection("connection", site), connection("second", new JiraDtos.Site("other", "Acme", "https://acme.example"))));
        tool(ImmutableMap.<String, Object>builder().putAll(bug).put("project", "https://acme.example/browse/DOCS").buildKeepingLast());
        assertThat(asked.getLast()).as("another site may have a project with the same key").startsWith("Create Jira ticket|Bug in DOCS · Acme\n\n");
    }

    @Test
    void whatCannotGoOutNowIsSaidBeforeTheUserIsAsked()
    {
        when(steps.ready(eq(task), any())).thenThrow(new IllegalStateException("Waits until Shifting’s window is open"));

        assertThatThrownBy(() -> text("now", ImmutableMap.of("text", ANSWER.text(), "channel", THREAD))).hasMessageContaining("window is open");
        assertThat(asked).isEmpty();
        assertThatThrownBy(() -> tool(ImmutableMap.of("operation", "plan", "when", "now", "do", "next_task", "title", "Limit by plan", "text", "Go on")))
                .hasMessageContaining("Only slack and new_ticket are done now here");
    }

    private JsonNode call(String when, Map<String, Object> what)
            throws Exception
    {
        return mapper.readTree(text(when, what));
    }

    private String text(String when, Map<String, Object> what)
            throws Exception
    {
        return tool(ImmutableMap.<String, Object>builder().put("operation", "plan").put("when", when).put("do", "slack")
                .put("how", what.containsKey("words") ? "by_itself" : "ask_first").putAll(what).buildOrThrow());
    }

    private String tool(Map<String, Object> input)
            throws Exception
    {
        return tools(feature, attended(id, (request, _) -> {
            asked.add(request.title() + "|" + request.detail());
            return CompletableFuture.completedFuture(decision);
        })).get(StepTools.TOOL_NAME).call(mapper.writeValueAsString(input));
    }

    private static PullRequestStep step(StepAction action, State state, Optional<String> result)
    {
        return new PullRequestStep("step-1", "workspace", Optional.of("PULL:1:40"), Optional.empty(), Optional.empty(), Moment.MERGED, action, Author.AGENT, Optional.empty(),
                state, Optional.empty(), 1, Optional.empty(), result, 1, NOW, NOW);
    }
}
