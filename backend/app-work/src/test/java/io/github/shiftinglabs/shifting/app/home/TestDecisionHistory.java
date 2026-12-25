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
package io.github.shiftinglabs.shifting.app.home;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentApproval;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload;
import io.github.shiftinglabs.shifting.agent.core.AgentMetrics;
import io.github.shiftinglabs.shifting.agent.core.AgentStorageException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.ApprovalDecision;
import io.github.shiftinglabs.shifting.agent.core.ApprovalId;
import io.github.shiftinglabs.shifting.agent.core.ApprovalRequest;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskSummary;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentApprovalStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentQuestion;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport;
import io.github.shiftinglabs.shifting.agent.spi.ProviderAgentEventSource;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskRequests;
import io.github.shiftinglabs.shifting.app.home.DecisionHistory.Entry;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.discussion.DiscussionMessage;
import io.github.shiftinglabs.shifting.core.discussion.ReviewCommentAnchor;
import io.github.shiftinglabs.shifting.core.discussion.TaskDiscussion;
import io.github.shiftinglabs.shifting.core.discussion.TaskDiscussionStore;
import io.github.shiftinglabs.shifting.core.domain.RuleAuthorization;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.review.ReviewMessage;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.untyped;
import static io.github.shiftinglabs.shifting.app.review.ReviewTestData.openReview;
import static io.github.shiftinglabs.shifting.app.review.ReviewTestData.pullRequestReview;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestDecisionHistory
{
    private static final Instant NOW = Instant.EPOCH;
    private static final String PULL = "pr:workspace:owner/repo#42";
    private static final Optional<String> WORKSPACE = Optional.of("workspace");

    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final WorkOrigins origins = mock(WorkOrigins.class);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final TaskRequests requests = mock(TaskRequests.class);
    private final AgentApprovalStore approvals = mock(AgentApprovalStore.class);
    private final TaskDiscussionStore discussions = mock(TaskDiscussionStore.class);
    private final AgentReviewStore reviews = mock(AgentReviewStore.class);
    private final DecisionHistory history = new DecisionHistory(ownership, origins, tasks, turns, requests, approvals, discussions, reviews);
    private final AgentTask task = created(TaskId.random(), WORKSPACE, true, "Retry uploads", AgentLaneId.CODEX_CLI, new RepositoryIdentity("owner", "repo"),
            Path.of("/tmp/retry"), AgentPermissionPolicy.AUTO, NOW);

    @BeforeEach
    void setUp()
    {
        when(ownership.names(eq("workspace"), argThat(path -> path != null && (path.equalsIgnoreCase("owner/repo") || path.equals("owner/before"))))).thenReturn(true);
    }

    @Test
    void combinesTheAssignedTaskWithAllPrivateReviewMessagesAndOneAnswerPerTurn()
    {
        when(ownership.taskIds("workspace", 42)).thenReturn(ImmutableSet.of(task.id().toString()));
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        TurnId id = TurnId.random();
        AgentTurn turn = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        when(turn.id()).thenReturn(id);
        when(turn.taskId()).thenReturn(task.id());
        when(turn.endedAt()).thenReturn(Optional.of(NOW.plusSeconds(3)));
        when(turns.list(task.id())).thenReturn(ImmutableList.of(turn));
        when(requests.read(task.id())).thenReturn(ImmutableList.of(
                new TaskRequests.Request(id.toString(), NOW, untyped("Implement DEMO-7: Retry uploads."), Optional.of("Done.")),
                new TaskRequests.Request(id.toString(), NOW.plusSeconds(2), typed("Limit to three.").followedBy("\n\nAsked in a card that said:\n“Uploads fail”"),
                        Optional.of("Done."))));
        ApprovalId question = ApprovalId.random();
        ProviderApprovalRequest asked = new ProviderApprovalRequest(ProviderApprovalRequest.Kind.TOOL, "Question",
                """
                {"questions":[{"question":"Keep delays?","header":"Delays","multiSelect":false,
                    "options":[{"label":"Yes","description":"Give the server time to recover."},{"label":"No"}]}]}
                """,
                ImmutableList.of(ProviderApprovalRequest.QUESTION_TOOL), ImmutableList.of(ProviderApprovalRequest.Decision.ALLOW_ONCE, ProviderApprovalRequest.Decision.DENY),
                false, new ProviderAgentEventSource(Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty()), NOW);
        AgentApproval pending = AgentApproval.pending(new ApprovalRequest(question, task.id(), id, asked, NOW));
        ApprovalDecision answer = new ApprovalDecision(question, ApprovalDecision.Decision.ALLOW, false, ImmutableMap.of("Keep delays?", "Yes"), NOW.plusSeconds(1), false);
        ApprovalId followUp = ApprovalId.random();
        AgentApproval repeated = AgentApproval.pending(new ApprovalRequest(followUp, task.id(), id, asked, NOW.plusMillis(1100)));
        ApprovalDecision denied = new ApprovalDecision(followUp, ApprovalDecision.Decision.DENY, false, NOW.plusMillis(1500), false);
        when(approvals.listResolved(task.id())).thenReturn(ImmutableList.of(pending.resolve(answer, AgentEventPayload.ApprovalOutcome.ALLOWED),
                repeated.resolve(denied, AgentEventPayload.ApprovalOutcome.DENIED)));

        AgentReview review = pullRequestReview("review", "workspace", "Owner/Repo", 42, TaskId.random().toString(), NOW);
        when(reviews.listReviews("workspace")).thenReturn(ImmutableList.of(review));
        ReviewRun run = new ReviewRun("run", review.id(), 1, ReviewRun.Scope.FULL, "main", "base", "base", "head", Optional.empty(), Optional.empty(),
                ImmutableList.of(), ImmutableList.of(), ImmutableList.of("verdict"), ReviewRun.State.ACCEPTED, Optional.empty(), Optional.empty(), ImmutableList.of(), false,
                ImmutableMap.of(), ImmutableMap.of(), ImmutableList.of(), Optional.empty(), 0, NOW, NOW.plusSeconds(4), Optional.of(NOW.plusSeconds(4)));
        when(reviews.listRuns(review.id())).thenReturn(ImmutableList.of(run));
        when(reviews.listMessages(review.id())).thenReturn(ImmutableList.of(
                new ReviewMessage("q", review.id(), Optional.empty(), ReviewMessage.Author.USER, "Safe?", 1, "run", Optional.empty(), Optional.empty(), 0,
                        NOW.plusSeconds(5), Optional.empty()),
                new ReviewMessage("a", review.id(), Optional.empty(), ReviewMessage.Author.AGENT, "Yes.", 1, "run", Optional.empty(), Optional.empty(), 0,
                        NOW.plusSeconds(6), Optional.empty())));

        Optional<String> dev = Optional.of(task.id().toString());
        Optional<String> reviewer = Optional.of(review.taskId());
        String choices = "Keep delays?\n• Yes — Give the server time to recover.\n• No";
        assertThat(history.read(PULL, WORKSPACE, ImmutableSet.of(), ImmutableSet.of())).containsExactly(
                new Entry("approval:" + question, NOW, "Question", choices, dev),
                new Entry("request:" + id + ":1", NOW, "Shifting asked the dev agent", "Implement DEMO-7: Retry uploads.", dev),
                new Entry("resolved:" + question, NOW.plusSeconds(1), "You answered", "Keep delays? Yes", dev),
                new Entry("approval:" + followUp, NOW.plusMillis(1100), "Question", choices, dev),
                new Entry("resolved:" + followUp, NOW.plusMillis(1500), "Denied", choices, dev),
                new Entry("request:" + id + ":2", NOW.plusSeconds(2), "You asked the dev agent", "Limit to three.\n\n> Asked in a card that said:\n> “Uploads fail”", dev),
                new Entry("finished:" + id, NOW.plusSeconds(3), "Dev agent", "Done.", dev),
                new Entry("finished:verdict", NOW.plusSeconds(4), "Review finished", "No new findings.", reviewer, Optional.of(review.id())),
                new Entry("review-message:q", NOW.plusSeconds(5), "You asked privately", "Safe?", reviewer),
                new Entry("review-message:a", NOW.plusSeconds(6), "Reviewer", "Yes.", reviewer));
    }

    @Test
    void anAllowedWriteSaysWhatItWas()
    {
        // As JiraTools, MailTools and StepTools write their cards.
        String where = "DEMO-7 · https://demo.atlassian.net/browse/DEMO-7 as Ana";
        String mail = "From: ana@demo.example\nTo: %s\nSubject: Upload limits\n\n20 MB works now.\n\nana";
        List<Entry> told = told(ApprovalDecision.Decision.ALLOW, AgentEventPayload.ApprovalOutcome.ALLOWED, Optional.empty(),
                card("Comment on Jira ticket", where + "\n\nReady to test.\n\nThe limit is a setting."),
                card("Change Jira status", where + "\nIn Progress → Done (Finish (all))\nResolution → Fixed (as asked)"),
                card("Send email", mail.formatted("cleo@demo.example")),
                card("Send email", mail.formatted("dev@lists.example.org, ben@demo.example\nCc: cleo@demo.example")),
                card("Write in Slack", "ana in #uploads · Demo\n\nAn upload over the limit says why now.\n\nTry it."),
                card("Create Jira ticket", "DEMO · relates to DEMO-7\n\nName the limit in the API docs\n\nThey say 10 MB."),
                card("Push task branch", "Push abc1234 to owner/repo:upload-limit as a new branch"),
                card("Create issue", "Create an issue in https://github.com/owner/repo as ana:\n\nBlank error\n\nOn a large upload."));

        WorkRef ticket = new WorkRef(WorkRef.TICKET, "DEMO-7", "", "", "", Optional.of("https://demo.atlassian.net/browse/DEMO-7"), Optional.empty());
        assertThat(told).filteredOn(entry -> entry.id().startsWith("resolved:")).extracting(Entry::label, Entry::text, Entry::links).containsExactly(
                tuple("You let the dev agent comment on DEMO-7", "Ready to test.\n\nThe limit is a setting.", ImmutableList.of(ticket)),
                tuple("You let the dev agent set DEMO-7 to Done", "", ImmutableList.of(ticket)),
                tuple("You let the dev agent email cleo", "Upload limits\n\n20 MB works now.\n\nana", ImmutableList.of(WorkRef.of(WorkRef.LINK, "cleo", ""))),
                tuple("You let the dev agent email dev@lists.example.org and ben (copy to cleo)", "Upload limits\n\n20 MB works now.\n\nana",
                        ImmutableList.of(WorkRef.of(WorkRef.LINK, "dev@lists.example.org and ben (copy to cleo)", ""))),
                tuple("You let the dev agent tell ana in #uploads", "An upload over the limit says why now.\n\nTry it.",
                        ImmutableList.of(WorkRef.of(WorkRef.SLACK, "ana in #uploads", ""))),
                tuple("You let the dev agent create a ticket", "Name the limit in the API docs", ImmutableList.of()),
                tuple("You let the dev agent push the task’s branch", "", ImmutableList.of()),
                tuple("You let the dev agent create an issue", "", ImmutableList.of()));
        assertThat(told).filteredOn(entry -> entry.id().startsWith("approval:")).extracting(Entry::label).startsWith("Wants to comment on DEMO-7", "Wants to set DEMO-7 to Done");
    }

    @Test
    void onlyTheUsersOwnAnswerIsToldAsTheirs()
    {
        ProviderApprovalRequest comment = card("Comment on Jira ticket", "DEMO-7 · https://demo.atlassian.net/browse/DEMO-7 as Ana\n\nReady to test.");
        assertThat(told(ApprovalDecision.Decision.DENY, AgentEventPayload.ApprovalOutcome.DENIED, Optional.empty(), comment)).last()
                .extracting(Entry::label, Entry::text).containsExactly("You did not let the dev agent comment on DEMO-7", "Ready to test.");
        assertThat(told(ApprovalDecision.Decision.DENY, AgentEventPayload.ApprovalOutcome.CANCELLED, Optional.empty(), comment)).last()
                .extracting(Entry::label, Entry::text).containsExactly("Cancelled", "Comment on Jira ticket");
        assertThat(told(ApprovalDecision.Decision.ALLOW, AgentEventPayload.ApprovalOutcome.ALLOWED, Optional.of(new RuleAuthorization("rule", "Pushes", 1)),
                card("Push task branch", "Push abc1234 to owner/repo:upload-limit"))).last()
                .extracting(Entry::label, Entry::text).containsExactly("Allowed by Pushes", "Push task branch");
        // A tool of the provider's own has its arguments on the card.
        assertThat(told(ApprovalDecision.Decision.ALLOW, AgentEventPayload.ApprovalOutcome.ALLOWED, Optional.empty(), card("Fetch a page", "{\"url\":\"https://demo.example\"}")))
                .extracting(Entry::label, Entry::text).containsExactly(tuple("Approval requested", "Fetch a page"), tuple("Allowed once", "Fetch a page"));
    }

    private static ProviderApprovalRequest card(String title, String detail)
    {
        return new ProviderApprovalRequest(ProviderApprovalRequest.Kind.TOOL, title, detail, ImmutableList.of("tool"),
                ImmutableList.of(ProviderApprovalRequest.Decision.ALLOW_ONCE, ProviderApprovalRequest.Decision.DENY), false, ProviderAgentEventSource.root(), NOW);
    }

    /** The rows of a task whose cards all got this answer, a second after each other. */
    private List<Entry> told(ApprovalDecision.Decision decision, AgentEventPayload.ApprovalOutcome outcome, Optional<RuleAuthorization> rule, ProviderApprovalRequest... cards)
    {
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        ImmutableList.Builder<AgentApproval> resolved = ImmutableList.builder();
        for (int i = 0; i < cards.length; i++) {
            ApprovalId id = ApprovalId.random();
            Instant at = NOW.plusSeconds(i);
            resolved.add(AgentApproval.pending(new ApprovalRequest(id, task.id(), TurnId.random(), cards[i], at))
                    .resolve(new ApprovalDecision(id, decision, false, ImmutableMap.of(), at.plusMillis(500), false, rule), outcome));
        }
        when(approvals.listResolved(task.id())).thenReturn(resolved.build());
        return history.read("task:" + task.id(), WORKSPACE, ImmutableSet.of(), ImmutableSet.of());
    }

    @Test
    void recoversTheFullQuestionAndReportEvenIfHomeMissedTheTurnAndItsLogIsGone()
    {
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        when(requests.read(task.id())).thenThrow(new AgentStorageException("Missing log"));
        AgentTurn turn = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        TurnId id = TurnId.random();
        when(turn.id()).thenReturn(id);
        when(turn.taskId()).thenReturn(task.id());
        when(turn.endedAt()).thenReturn(Optional.of(NOW));
        when(turn.developmentResult()).thenReturn(Optional.of(new DevelopmentResultReport(false, Optional.of("Two clients still depend on it."),
                ImmutableList.of(), Optional.of(new DevelopmentQuestion("Keep the alias?", ImmutableList.of("Keep", "Remove"))))));
        when(turns.list(task.id())).thenReturn(ImmutableList.of(turn));

        Optional<String> dev = Optional.of(task.id().toString());
        assertThat(history.read("task:" + task.id(), WORKSPACE, ImmutableSet.of(), ImmutableSet.of())).containsExactly(
                new Entry("question:" + id, NOW, "Question", "Keep the alias?\n• Keep\n• Remove", dev),
                new Entry("report:" + id, NOW, "Agent report", "Two clients still depend on it.", dev));
    }

    @Test
    void keepsAnEarlierTaskReviewAfterTheLogAndAssignmentDisappear()
    {
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        when(requests.read(task.id())).thenThrow(new AgentStorageException("Missing log"));
        AgentReview review = openReview("review", "workspace", "owner/repo", OptionalInt.empty(), TaskId.random().toString(), Optional.of(task.id().toString()), NOW);
        when(reviews.listReviews("workspace")).thenReturn(ImmutableList.of(review));
        when(reviews.listMessages(review.id())).thenReturn(ImmutableList.of(new ReviewMessage("q", review.id(), Optional.empty(), ReviewMessage.Author.USER,
                "Is the delay long enough?", 1, "run", Optional.empty(), Optional.empty(), 0, NOW, Optional.empty())));

        Entry question = new Entry("review-message:q", NOW, "You asked privately", "Is the delay long enough?", Optional.of(review.taskId()));
        assertThat(history.read("task:" + task.id(), WORKSPACE, ImmutableSet.of(), ImmutableSet.of())).containsExactly(question);
        assertThat(history.read(PULL, WORKSPACE, ImmutableSet.of(task.id().toString()), ImmutableSet.of())).containsExactly(question);
    }

    @Test
    void beginsWithWhatStartedTheWorkBackToTheFirstThing()
    {
        String pull = WorkLink.pullRequest(8, 42);
        String key = WorkLink.task(task.id().toString());
        when(ownership.key("workspace", 42)).thenReturn(Optional.of(pull));
        when(ownership.taskIds("workspace", 42)).thenReturn(ImmutableSet.of(task.id().toString()));
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        when(origins.of(key, Optional.of(pull))).thenReturn(ImmutableList.of(link(key, "DEMO-7 Uploads fail", 0), link("to DEMO-7 Uploads fail", "Slack, #support", 0),
                link(key, "task “Raise all limits”", 0)));
        when(origins.of(pull, Optional.empty())).thenReturn(ImmutableList.of(link(pull, "owner/repo#39 Raise the limit", 60)));

        assertThat(history.read(PULL, WORKSPACE, ImmutableSet.of(), ImmutableSet.of())).containsExactly(
                new Entry("started:" + key, NOW, "Started from", "Slack, #support → DEMO-7 Uploads fail and task “Raise all limits”", Optional.of(task.id().toString())),
                new Entry("started:" + pull, NOW.plusSeconds(60), "Started from", "owner/repo#39 Raise the limit", Optional.empty()));
    }

    @Test
    void ofADeletedTaskOnlyTheUsersOwnWordsAndTheLastAnswerStay()
    {
        String pull = WorkLink.pullRequest(8, 42);
        String key = WorkLink.task(task.id().toString());
        when(origins.of(key, Optional.of(pull))).thenReturn(ImmutableList.of(link(key, "DEMO-7 Uploads fail", 9)));
        TurnId first = TurnId.random();
        TurnId second = TurnId.random();
        TurnId last = TurnId.random();
        List<AgentTurn> all = ImmutableList.of(ended(first, 10), ended(second, 20), ended(last, 30));
        when(turns.list(task.id())).thenReturn(all);
        when(requests.read(task.id())).thenReturn(ImmutableList.of(
                new TaskRequests.Request(first.toString(), NOW, untyped("Implement DEMO-7: Retry uploads."), Optional.of("Two ways are possible.")),
                new TaskRequests.Request(first.toString(), NOW.plusSeconds(1), typed(" The first. ").followedBy("\n\nAsked in a card that said:\n“Uploads fail”"),
                        Optional.of("Two ways are possible.")),
                new TaskRequests.Request(second.toString(), NOW.plusSeconds(11), typed("Limit to three."), Optional.of("Retries three times.")),
                // The last turn failed before it answered.
                new TaskRequests.Request(last.toString(), NOW.plusSeconds(21), typed("Thanks. Add a test."), Optional.empty())));

        Optional<String> dev = Optional.of(task.id().toString());
        assertThat(history.kept(task, pull)).containsExactly(
                new Entry("started:" + key, NOW, "Started from", "DEMO-7 Uploads fail", dev),
                new Entry("agent:" + task.id(), NOW, "Worked on", "codex", dev),
                // Without a word of it, so that the user's own first message does not pass for the start.
                new Entry("request:" + first + ":1", NOW, "Shifting asked the dev agent", "", dev),
                new Entry("request:" + first + ":2", NOW.plusSeconds(1), "You asked the dev agent", "The first.", dev),
                new Entry("request:" + second + ":1", NOW.plusSeconds(11), "You asked the dev agent", "Limit to three.", dev),
                new Entry("request:" + last + ":1", NOW.plusSeconds(21), "You asked the dev agent", "Thanks. Add a test.", dev),
                new Entry("finished:" + second, NOW.plusSeconds(20), "Dev agent", "Retries three times.", dev));
    }

    @Test
    void ofAMessageThatDoesNotSayWhatWasTypedNoPageAndNoSlackMessageStays()
    {
        TurnId turn = TurnId.random();
        List<AgentTurn> all = ImmutableList.of(ended(turn, 10));
        when(turns.list(task.id())).thenReturn(all);
        when(requests.read(task.id())).thenReturn(ImmutableList.of(
                before("Raise the limit\n\nText of “Limits” from https://wiki.demo.example/limits:\n```\nAt most 10 MB\n```", turn, 0),
                before("Why do uploads fail?\n<slack-messages>\nana: they fail\n</slack-messages>\nChange no code.", turn, 1)));

        assertThat(history.kept(task, WorkLink.pullRequest(8, 42))).filteredOn(entry -> entry.id().startsWith("request:")).extracting(Entry::text)
                .containsExactly("Raise the limit", "Why do uploads fail?\nChange no code.");
    }

    private static TaskRequests.Request before(String text, TurnId turn, int seconds)
    {
        return new TaskRequests.Request(turn.toString(), NOW.plusSeconds(seconds), new SentWords(text, Optional.empty()), Optional.empty());
    }

    @Test
    void theFinalAnswerStaysAlsoWithoutTheLog()
    {
        TurnId turn = TurnId.random();
        List<AgentTurn> all = ImmutableList.of(ended(turn, 10));
        when(turns.list(task.id())).thenReturn(all);
        when(requests.read(task.id())).thenThrow(new AgentStorageException("Missing log"));
        assertThat(history.kept(task, WorkLink.pullRequest(8, 42))).extracting(Entry::id).containsExactly("agent:" + task.id());

        AgentTask completed = task.complete(new TaskSummary("Retries three times.", Optional.empty(), AgentMetrics.empty(), Optional.empty(), ImmutableList.of()), NOW,
                NOW.plusSeconds(60));
        assertThat(history.kept(completed, WorkLink.pullRequest(8, 42))).last()
                .isEqualTo(new Entry("finished:" + turn, NOW.plusSeconds(10), "Dev agent", "Retries three times.", Optional.of(task.id().toString())));
    }

    private static AgentTurn ended(TurnId id, int seconds)
    {
        AgentTurn turn = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        when(turn.id()).thenReturn(id);
        when(turn.endedAt()).thenReturn(Optional.of(NOW.plusSeconds(seconds)));
        return turn;
    }

    @Test
    void readsWhatWasSavedUnderTheRepositorysEarlierNameAndNothingOfAnotherRepository()
    {
        when(ownership.taskIds("workspace", 42)).thenReturn(ImmutableSet.of(task.id().toString()));
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        List<TaskDiscussion> talks = ImmutableList.of(talk("before", "owner/before", 42), talk("upstream", "upstream/repo", 42), talk("other", "owner/repo", 43));
        when(discussions.listByTask(task.id().toString())).thenReturn(talks);
        AgentReview before = pullRequestReview("before", "workspace", "owner/before", 42, TaskId.random().toString(), NOW);
        AgentReview upstream = pullRequestReview("upstream", "workspace", "upstream/repo", 42, TaskId.random().toString(), NOW);
        when(reviews.listReviews("workspace")).thenReturn(ImmutableList.of(before, upstream));
        when(reviews.listMessages(before.id())).thenReturn(ImmutableList.of(new ReviewMessage("q", before.id(), Optional.empty(), ReviewMessage.Author.USER, "Safe?", 1, "run",
                Optional.empty(), Optional.empty(), 0, NOW, Optional.empty())));

        assertThat(history.read(PULL, WORKSPACE, ImmutableSet.of(), ImmutableSet.of())).extracting(Entry::text).containsExactly("Asked in before", "Safe?");
        verify(reviews, never()).listMessages("upstream");
    }

    private static TaskDiscussion talk(String id, String repo, int number)
    {
        TaskDiscussion talk = mock(TaskDiscussion.class, withSettings().mockMaker(MockMakers.INLINE));
        ReviewCommentAnchor comment = mock(ReviewCommentAnchor.class, withSettings().mockMaker(MockMakers.INLINE));
        DiscussionMessage message = mock(DiscussionMessage.class, withSettings().mockMaker(MockMakers.INLINE));
        when(comment.repo()).thenReturn(repo);
        when(comment.number()).thenReturn(number);
        when(message.id()).thenReturn("m");
        when(message.author()).thenReturn(DiscussionMessage.Author.USER);
        when(message.body()).thenReturn("Asked in " + id);
        when(message.createdAt()).thenReturn(NOW);
        when(talk.id()).thenReturn(id);
        when(talk.comment()).thenReturn(Optional.of(comment));
        when(talk.messages()).thenReturn(ImmutableList.of(message));
        return talk;
    }

    @Test
    void listsATaskOfAnotherWorkspaceOnTheSameRepository()
    {
        AgentTask fork = created(TaskId.random(), Optional.of("fork"), true, "Retry uploads", AgentLaneId.CODEX_CLI, new RepositoryIdentity("ana", "repo"), Path.of("/tmp/fork"),
                AgentPermissionPolicy.AUTO, NOW);
        AgentTask elsewhere = created(TaskId.random(), Optional.of("elsewhere"), true, "Other", AgentLaneId.CODEX_CLI, new RepositoryIdentity("ana", "other"),
                Path.of("/tmp/other"), AgentPermissionPolicy.AUTO, NOW);
        String pull = WorkLink.pullRequest(8, 42);
        when(ownership.key("workspace", 42)).thenReturn(Optional.of(pull));
        when(ownership.key("fork", 42)).thenReturn(Optional.of(pull));
        when(ownership.key("elsewhere", 42)).thenReturn(Optional.of(WorkLink.pullRequest(9, 42)));
        when(ownership.taskIds("workspace", 42)).thenReturn(ImmutableSet.of(fork.id().toString(), elsewhere.id().toString()));
        for (AgentTask each : ImmutableList.of(fork, elsewhere)) {
            when(tasks.find(each.id())).thenReturn(Optional.of(each));
            when(requests.read(each.id())).thenReturn(ImmutableList.of(new TaskRequests.Request("turn", NOW, typed("In " + each.workspaceId().orElseThrow()), Optional.empty())));
        }

        assertThat(history.read(PULL, WORKSPACE, ImmutableSet.of(), ImmutableSet.of())).extracting(Entry::text).containsExactly("In fork");
    }

    private static WorkLink link(String from, String title, int seconds)
    {
        return new WorkLink(from, WorkLink.Kind.CAME_FROM, "to " + title, "workspace", NOW.plusSeconds(seconds), title, Optional.empty());
    }

    @Test
    void restrictsPrivateHistoryToTheWorkspaceAndPullRequest()
    {
        assertThat(history.read(PULL, Optional.empty(), ImmutableSet.of(), ImmutableSet.of())).isEmpty();
        assertThat(history.read(PULL, Optional.of("other"), ImmutableSet.of(), ImmutableSet.of())).isEmpty();
        verifyNoInteractions(ownership, tasks, reviews);

        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        when(reviews.listReviews("workspace")).thenReturn(ImmutableList.of(
                pullRequestReview("other", "other", "owner/repo", 42, TaskId.random().toString(), NOW),
                pullRequestReview("different", "workspace", "owner/repo", 43, TaskId.random().toString(), NOW)));
        assertThat(history.read(PULL, WORKSPACE, ImmutableSet.of(), ImmutableSet.of("different"))).isEmpty();
        assertThat(history.read("task:" + task.id(), Optional.of("other"), ImmutableSet.of(), ImmutableSet.of())).isEmpty();
        verify(reviews, never()).listMessages("different");
        verify(reviews, never()).listMessages("other");
        verifyNoInteractions(requests, approvals, discussions);
    }
}
