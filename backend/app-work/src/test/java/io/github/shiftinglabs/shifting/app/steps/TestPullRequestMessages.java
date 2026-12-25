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

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup.Workspace;
import io.github.shiftinglabs.shifting.app.slack.SlackThread;
import io.github.shiftinglabs.shifting.app.slack.SlackThread.Post;
import io.github.shiftinglabs.shifting.app.slack.SlackThreads;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow;
import io.github.shiftinglabs.shifting.app.steps.PullRequestMessages.How;
import io.github.shiftinglabs.shifting.app.steps.PullRequestMessages.Message;
import io.github.shiftinglabs.shifting.app.steps.PullRequestMessages.Place;
import io.github.shiftinglabs.shifting.app.utils.BackgroundWorker;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.AssistantConversation;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.AssistantStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailAddress;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailThread;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailbox;
import io.github.shiftinglabs.shifting.integration.google.GoogleMessage;
import io.github.shiftinglabs.shifting.integration.google.GoogleStatus;
import io.github.shiftinglabs.shifting.integration.google.GoogleWorkspace;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;
import org.slf4j.LoggerFactory;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestPullRequestMessages
{
    private static final Instant MET = Instant.parse("2025-12-20T12:00:00Z");
    private static final String FIRST = "1766200000.000100";
    private static final String THREAD = "https://demo.slack.com/archives/C1/p1766200000000100";
    private static final Workspace DEMO = new Workspace("T1", "Demo", "https://demo.slack.com/", "U1", true, ImmutableList.of());
    private static final GoogleAccount ACCOUNT = new GoogleAccount("p1", "people/1", "ana@demo.example", "Ana", GoogleAccount.State.READY, Optional.empty());

    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final WorkOrigins origins = mock(WorkOrigins.class);
    private final WorkLinkStore links = mock(WorkLinkStore.class);
    private final PullRequestSteps steps = mock(PullRequestSteps.class);
    private final SlackGroup group = mock(SlackGroup.class);
    private final SlackThreads threads = mock(SlackThreads.class);
    private final SlackWindow window = mock(SlackWindow.class);
    private final GoogleWorkspace google = mock(GoogleWorkspace.class);
    private final GoogleMailbox mailbox = mock(GoogleMailbox.class);
    private final AssistantStore talks = mock(AssistantStore.class);
    private final AppSettingsService settings = mock(AppSettingsService.class);
    private final Clock clock = mock(Clock.class);
    private final PullRequestMessages messages = new PullRequestMessages(ownership, origins, links, steps, group, threads, window, google, mailbox, talks,
            settings, clock, new BackgroundWorker(Runnable::run, LoggerFactory.getLogger(TestPullRequestMessages.class)));

    @BeforeEach
    void setUp()
    {
        when(clock.instant()).thenReturn(MET.plus(Duration.ofDays(1)));
        when(ownership.key("workspace", 40)).thenReturn(Optional.of("PULL:1:40"));
        when(ownership.makers("workspace", 40)).thenReturn(ImmutableSet.of("task-1"));
        when(group.at("demo.slack.com")).thenReturn(Optional.of(DEMO));
        when(window.windowOpen()).thenReturn(true);
        when(threads.kept(any(), any(), any())).thenReturn(Optional.empty());
        when(talks.findStart(anyString())).thenReturn(Optional.empty());
        signedIn(ImmutableList.of(ACCOUNT));
    }

    @Test
    void theThreadWhereItWasAskedShowsItsWordsAndWhatOthersWroteSince()
    {
        came(link(WorkLink.slack("slack:C1:" + FIRST), WorkLink.Kind.CAME_FROM, "Slack, #uploads", THREAD));
        kept(post(FIRST, "ana", "U2", "Uploads over 10 MB fail\nfor a customer"), post("1766210000.000200", "me", "U1", "I look at it"),
                post("1766220000.000300", "ana", "U2", "Thanks"), post("1766230000.000400", "cleo", "U3", "Any news?"));

        assertThat(only()).isEqualTo(new Message("SLACK:slack:C1:" + FIRST, "SLACK:slack:C1:" + FIRST, "slack", "Uploads over 10 MB fail for a customer", "ana in #uploads",
                How.ASKED, at(FIRST), Optional.of(THREAD), Optional.of(new Place("T1", "C1", Optional.of(FIRST), "ana in #uploads")),
                ImmutableList.of(at("1766220000.000300"), at("1766230000.000400"))));
    }

    @Test
    void whatIsNotReadYetGoesByWhatItWasCalledAndIsReadBehindTheAnswer()
    {
        when(links.from("TASK:task-1")).thenReturn(ImmutableList.of(link(WorkLink.slack("slack:C1:" + FIRST), WorkLink.Kind.READ, THREAD + " ben in #platform", THREAD),
                // A whole channel is no message, and a ticket has its own place.
                link(WorkLink.slack("slack:C9"), WorkLink.Kind.READ, "#uploads #uploads in Demo", "https://demo.slack.com/archives/C9"),
                link(WorkLink.jira("cloud", "7"), WorkLink.Kind.READ, "DEMO-7 Uploads fail", "https://demo.example/browse/DEMO-7")));

        // Its old name is no place to answer at.
        assertThat(only()).extracting(Message::title, Message::who, Message::how, Message::at, Message::place)
                .containsExactly("ben in #platform", "Slack", How.READ, MET, Optional.empty());
        verify(window).thread("T1", "C1", FIRST);

        // A page that asks every few seconds does not ask Slack every few seconds.
        messages.list("workspace", 40, true);
        verify(window, times(1)).thread(any(), any(), any());
        when(clock.instant()).thenReturn(MET.plus(Duration.ofDays(1)).plus(Duration.ofMinutes(6)));
        messages.list("workspace", 40, true);
        verify(window, times(1)).thread(any(), any(), any());
        messages.list("workspace", 40, false);
        verify(window, times(2)).thread(any(), any(), any());
        when(clock.instant()).thenReturn(MET.plus(Duration.ofDays(1)).plus(Duration.ofMinutes(40)));
        messages.list("workspace", 40, true);
        verify(window, times(3)).thread(any(), any(), any());

        // A page that stays open over night reads nothing, but one that is opened does.
        when(settings.inQuietHours()).thenReturn(true);
        when(clock.instant()).thenReturn(MET.plus(Duration.ofDays(2)));
        messages.list("workspace", 40, true);
        verify(window, times(3)).thread(any(), any(), any());
        messages.list("workspace", 40, false);
        verify(window, times(4)).thread(any(), any(), any());
    }

    @Test
    void aChannelsDayIsNoThreadAndADirectMessageIsAnsweredWithoutOne()
    {
        came(link(WorkLink.slack("slack:C1:catchup"), WorkLink.Kind.CAME_FROM, "Slack, #uploads", THREAD));
        kept(post(FIRST, "ben", "U3", "Lunch?"));
        assertThat(only()).extracting(Message::title, Message::who, Message::place).containsExactly("Slack, #uploads", "Slack", Optional.empty());

        came(link(WorkLink.slack("slack:D1:" + FIRST), WorkLink.Kind.CAME_FROM, "Slack, ana", "https://demo.slack.com/archives/D1/p1766200000000100"));
        when(threads.kept("T1", "D1", FIRST)).thenReturn(Optional.of(new SlackThreads.Read(MET, new SlackThread("D1", Optional.empty(),
                ImmutableList.of(post(FIRST, "ana", "U2", "Uploads fail"))))));
        assertThat(only().place()).contains(new Place("T1", "D1", Optional.empty(), "ana"));
    }

    @Test
    void aClosedWindowIsAskedForNothing()
    {
        when(window.windowOpen()).thenReturn(false);
        came(link(WorkLink.slack("slack:C1:" + FIRST), WorkLink.Kind.CAME_FROM, "Slack, #uploads", THREAD));

        assertThat(only().title()).isEqualTo("Slack, #uploads");
        verify(window, never()).thread(any(), any(), any());
    }

    @Test
    void whatWentOutStandsFirstWithTheAnswersToIt()
    {
        came(link(WorkLink.slack("slack:C1:" + FIRST), WorkLink.Kind.CAME_FROM, "Slack, #uploads", THREAD));
        kept(post(FIRST, "ana", "U2", "Uploads fail"), post("1766300000.000100", "ana", "U2", "For PNG, too?"), post("1766310000.000200", "me", "U1", "It works now"),
                post("1766320000.000300", "ana", "U2", "Great"));
        when(mailbox.thread("p1", "t1", "Upload limits")).thenReturn(new GoogleMailThread(ImmutableList.of(mail("ana@demo.example", MET),
                mail("cleo@demo.example", MET.plusSeconds(60))), 0, false));
        PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pull.htmlUrl()).thenReturn("https://github.com/owner/repo/pull/40");
        when(steps.pullRequest(any())).thenReturn(Optional.of(pull));
        when(steps.list("workspace", 40)).thenReturn(ImmutableList.of(
                step(new SlackMessage("T1", "C1", Optional.of(FIRST), "ana in #uploads", "It works now: {pull request}"), State.DONE,
                        "https://demo.slack.com/archives/C1/p1766310000000200?thread_ts=" + FIRST, 10),
                step(new Email("ana@demo.example", ImmutableList.of("cleo@demo.example"), ImmutableList.of("ben@demo.example"), "Upload limits", "It works."), State.DONE,
                        ACCOUNT.threadPage("t1"), 20),
                step(new SlackMessage("T1", "C1", Optional.empty(), "#uploads", "Not yet"), State.PLANNED, "", 30),
                step(new TicketComment("connection", "cloud", "7", "DEMO-7", "Merged"), State.DONE, "https://demo.example/browse/DEMO-7", 40)));

        assertThat(messages.list("workspace", 40, true)).extracting(Message::title, Message::who, message -> message.answers().size(), Message::conversation).containsExactly(
                tuple("It works now: https://github.com/owner/repo/pull/40", "you in #uploads", 1, "SLACK:slack:C1:" + FIRST),
                tuple("Upload limits", "you to cleo@demo.example (copy to ben@demo.example)", 1, "MAIL:p1:t1"),
                // What she asked before the message went out by itself is still open.
                tuple("Uploads fail", "ana in #uploads", 2, "SLACK:slack:C1:" + FIRST));
    }

    @Test
    void anEmailThatTheWorkCameFromSaysWhoWroteItAndWhoAnswered()
    {
        came(link(WorkLink.mail("p1", "t1"), WorkLink.Kind.CAME_FROM, "Upload limits for the demo", ACCOUNT.threadPage("t1")));
        when(mailbox.thread("p1", "t1", "Upload limits for the demo")).thenReturn(new GoogleMailThread(ImmutableList.of(mail("cleo@demo.example", MET.minusSeconds(60)),
                mail("ana@demo.example", MET.plusSeconds(60)), mail("cleo@demo.example", MET.plusSeconds(120))), 0, false));

        assertThat(only()).isEqualTo(new Message("MAIL:p1:t1", "MAIL:p1:t1", "mail", "Upload limits for the demo", "Cleo", How.ASKED, MET.minusSeconds(60),
                Optional.of(ACCOUNT.threadPage("t1")), Optional.empty(), ImmutableList.of(MET.plusSeconds(120))));

        // A sign-in that ended leaves what is known.
        signedIn(ImmutableList.of());
        assertThat(only().who()).isEqualTo("Cleo");
    }

    @Test
    void theTalkThatStartedATaskOpensHere()
    {
        String id = "0c6a3f0e-5b1d-4c39-9d43-7f1f3a2b9e10";
        when(talks.findStart("task-1")).thenReturn(Optional.of(AssistantConversation.start(id, "Uploads fail", MET)));

        assertThat(only()).extracting(Message::kind, Message::title, Message::address).containsExactly("talk", "Uploads fail", Optional.of("#/assistant/" + id));
        messages.list("workspace", 40, true);
        verify(talks, times(1)).findStart("task-1");
    }

    private void signedIn(List<GoogleAccount> accounts)
    {
        when(google.status()).thenReturn(new GoogleStatus(new GoogleStatus.Connector(GoogleStatus.ConnectorState.READY, 0, Optional.empty()), accounts, Optional.empty()));
    }

    private Message only()
    {
        assertThat(messages.list("workspace", 40, true)).hasSize(1);
        return messages.list("workspace", 40, true).getFirst();
    }

    private void came(WorkLink link)
    {
        when(origins.of("TASK:task-1", Optional.of("PULL:1:40"))).thenReturn(ImmutableList.of(link));
    }

    private void kept(Post... posts)
    {
        when(threads.kept("T1", "C1", FIRST)).thenReturn(Optional.of(new SlackThreads.Read(MET, new SlackThread("C1", Optional.of("#uploads"), ImmutableList.copyOf(posts)))));
    }

    private static Post post(String ts, String author, String authorId, String text)
    {
        return Post.read(ts, authorId, author, text, Optional.empty());
    }

    private static Instant at(String ts)
    {
        return post(ts, "", "", "").sentAt();
    }

    private static WorkLink link(String to, WorkLink.Kind kind, String title, String address)
    {
        return new WorkLink("TASK:task-1", kind, to, "workspace", MET, title, Optional.of(address));
    }

    private static GoogleMessage mail(String from, Instant at)
    {
        String name = from.startsWith("cleo") ? "Cleo" : "";
        return new GoogleMessage("m", "t1", new GoogleMailAddress(name, from), ImmutableList.of(), ImmutableList.of(), ImmutableList.of(), "", Optional.of(at), Optional.empty(),
                "", "", ImmutableList.of(), false);
    }

    private static PullRequestStep step(StepAction action, State state, String result, int minutes)
    {
        Instant at = MET.plus(Duration.ofMinutes(minutes));
        return new PullRequestStep("step-" + minutes, "workspace", Optional.of("PULL:1:40"), Optional.empty(), Optional.empty(), Moment.MERGED, action, Author.USER,
                Optional.empty(), state, Optional.empty(), 1, Optional.empty(), Optional.of(result).filter(address -> !address.isEmpty()), 1, at, at);
    }
}
