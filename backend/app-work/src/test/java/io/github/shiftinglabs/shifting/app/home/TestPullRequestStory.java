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
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentMetrics;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskSummary;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.home.DecisionHistory.Entry;
import io.github.shiftinglabs.shifting.app.home.DecisionHistory.Facts;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.items.WorkRefs;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixAttempt;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixAttempt.FailureEvidence;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixAttemptId;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixRun;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixRunId;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixStore;
import io.github.shiftinglabs.shifting.core.domain.DecisionEvent;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PrReviewState;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NewTicket;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingProvider;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.net.URI;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NOT_READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestPullRequestStory
{
    // Late on the user's day, so that the next day is not a day later by the clock.
    private static final Instant OPENED = LocalDateTime.of(2026, 12, 1, 22, 0).atZone(ZoneId.systemDefault()).toInstant();
    private static final String SHA = "a".repeat(40);
    private static final String PULL = WorkLink.pullRequest(8, 40);
    private static final Optional<String> NONE = Optional.empty();
    private static final Email TELL_CLEO = new Email("ana@demo.example", ImmutableList.of("cleo@demo.example"), ImmutableList.of(), "Upload limits", "20 MB works now.");

    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final WorkOrigins origins = mock(WorkOrigins.class);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final WorkLinkStore links = mock(WorkLinkStore.class);
    private final CiAutofixStore repairs = mock(CiAutofixStore.class);
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final PullRequestStore pullRequests = mock(PullRequestStore.class);
    private final PrDetailStore details = mock(PrDetailStore.class);
    private final HostingIdentityStore identities = mock(HostingIdentityStore.class);
    private final Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
    private final PullRequestStepStore steps = mock(PullRequestStepStore.class);
    private final WorkItemStore workItems = mock(WorkItemStore.class);
    private final PullRequestStory story = new PullRequestStory(ownership, origins, new WorkRefs(tasks, identities), links, tasks, turns, repairs, workspaces, pullRequests,
            details, steps, workItems);
    private final AgentTask task = task("Read the upload limit from the settings", "workspace", true);
    private final String id = task.id().toString();
    private final Map<String, Entry> rows = new LinkedHashMap<>();

    @BeforeEach
    void setUp()
    {
        when(ownership.key("workspace", 40)).thenReturn(Optional.of(PULL));
        when(ownership.names("workspace", "owner/repo")).thenReturn(true);
        when(ownership.taskIds("workspace", 40)).thenReturn(ImmutableSet.of(id));
        when(workspaces.findById("workspace")).thenReturn(Optional.of(workspace));
        when(workspace.provider()).thenReturn(HostingProvider.GITHUB);
        when(identities.findRepository(8)).thenReturn(Optional.of(new HostingRepository(8, 1, "8", "owner/repo", URI.create("https://github.com/owner/repo"),
                URI.create("https://github.com/owner/repo.git"), NONE, NONE)));
        when(identities.findInstance(1)).thenReturn(Optional.of(new HostingInstance(1, HostingProvider.GITHUB, URI.create("https://github.com"),
                URI.create("https://api.github.com"))));
    }

    @Test
    void tellsWhoWorkedOnItAndWhatTheyReadAndCouldNotRead()
    {
        when(turns.countRequested(task.id())).thenReturn(5);
        when(links.from(WorkLink.task(id))).thenReturn(ImmutableList.of(
                link(READ, WorkLink.jira("cloud", "10042"), "DEMO-7 Uploads fail over 10 MB", 60),
                // It opened its own pull request, too.
                link(READ, PULL, "owner/repo#40 Read the upload limit from the settings", 70),
                link(NOT_READ, WorkLink.unopened("DEMO-3"), "DEMO-3 no answer", 80),
                link(READ, WorkLink.jira("cloud", "10003"), "DEMO-3 Proxy settings", 90),
                link(READ, "ISSUE:github.com:7001", "owner/repo#31 Blank error on a large upload", 100),
                link(NOT_READ, WorkLink.unopened("DEMO-9"), "DEMO-9 Jira sign-in ended", 110),
                link(NOT_READ, WorkLink.unopened("owner/other#9"), "owner/other#9 not found or no access", 120)));

        tell();

        assertThat(row("agent:" + id)).isEqualTo(new Entry("agent:" + id, OPENED, "Worked on", "codex", Optional.of(id), NONE, ImmutableList.of(
                new WorkRef(WorkRef.TASK, "task:" + id, task.title(), "5 turns", "", NONE, Optional.of("workspace"))), Optional.empty()));
        Entry read = row("read:" + id);
        assertThat(read.at()).isEqualTo(OPENED.plusSeconds(100));
        assertThat(read.label()).isEqualTo("Read");
        assertThat(read.text()).isEqualTo("DEMO-7, DEMO-3 and owner/repo#31");
        assertThat(read.taskId()).contains(id);
        assertThat(read.links()).extracting(WorkRef::name).containsExactly("DEMO-7", "DEMO-3", "owner/repo#31");
        Entry unread = row("unread:" + id);
        assertThat(unread.at()).isEqualTo(OPENED.plusSeconds(120));
        assertThat(unread.label()).isEqualTo("Could not read");
        assertThat(unread.text()).isEqualTo("DEMO-9: Jira sign-in ended; owner/other#9: not found or no access");
        assertThat(unread.links()).extracting(WorkRef::facts).containsExactly("Jira sign-in ended", "not found or no access");
    }

    @Test
    void aTicketThatWasReadByItsKeyLaterIsNoLongerMissing()
    {
        String address = "https://demo.atlassian.net/browse/DEMO-8";
        when(links.from(WorkLink.task(id))).thenReturn(ImmutableList.of(
                link(NOT_READ, WorkLink.unopened(address), address + " Jira sign-in ended", 60),
                new WorkLink(WorkLink.task(id), READ, WorkLink.jira("cloud", "10008"), "workspace", OPENED.plusSeconds(90), "DEMO-8 Blank error", Optional.of(address))));

        tell();

        assertThat(row("read:" + id).text()).isEqualTo("DEMO-8");
        assertThat(rows).doesNotContainKey("unread:" + id);
    }

    @Test
    void anEndedTaskSaysWhenAndThingsWithoutANameGoByTheirTitle()
    {
        Instant ended = LocalDateTime.of(2026, 12, 3, 12, 0).atZone(ZoneId.systemDefault()).toInstant();
        AgentTask completed = task.complete(new TaskSummary("Done", Optional.empty(), AgentMetrics.empty(), NONE, ImmutableList.of()), ended, ended.plusSeconds(60));
        when(tasks.find(task.id())).thenReturn(Optional.of(completed));
        when(turns.countRequested(task.id())).thenReturn(1);
        String page = "https://wiki.demo.example/upload-limits";
        when(links.from(WorkLink.task(id))).thenReturn(ImmutableList.of(link(READ, WorkLink.page(page), page + " Upload limits", 60)));

        tell();

        assertThat(row("agent:" + id).links()).extracting(WorkRef::facts).containsExactly("1 turn · ended Dec 3");
        assertThat(row("read:" + id).text()).isEqualTo("“Upload limits”");
        assertThat(rows).doesNotContainKey("unread:" + id);
    }

    @Test
    void namesWhatStartedTheWorkInTheOrderOfItsText()
    {
        String key = WorkLink.task(id);
        String ticket = WorkLink.jira("cloud", "10042");
        // As the walk back finds them, the nearest first.
        when(origins.of(key, Optional.of(PULL))).thenReturn(ImmutableList.of(
                new WorkLink(key, CAME_FROM, ticket, "workspace", OPENED, "DEMO-7 Uploads fail", NONE),
                new WorkLink(key, CAME_FROM, WorkLink.work("limits"), "workspace", OPENED, "Upload limits", NONE),
                new WorkLink(ticket, CAME_FROM, WorkLink.slack("slack:C1:1"), "workspace", OPENED, "Slack, #support", NONE)));
        rows.put("started:" + key, new Entry("started:" + key, OPENED, "Started from", "Slack, #support → DEMO-7 Uploads fail and Upload limits", Optional.of(id)));

        tell();

        assertThat(row("started:" + key).text()).isEqualTo("Slack, #support → DEMO-7 Uploads fail and Upload limits");
        assertThat(row("started:" + key).links()).extracting(WorkRef::name).containsExactly("Slack, #support", "DEMO-7", "work:limits");

        // An agent made the ticket in another task, from which the user gets to the rest.
        AgentTask maker = task("Raise the limit", "workspace", true);
        when(origins.madeIn(ticket)).thenReturn(Optional.of(new WorkLink(ticket, CAME_FROM, WorkLink.task(maker.id().toString()), "workspace", OPENED,
                "task “Raise the limit”", NONE)));
        tell();
        assertThat(row("started:" + key).links()).extracting(WorkRef::name).containsExactly("Slack, #support", "task:" + maker.id(), "DEMO-7", "work:limits");

        // The user went on in that task, too, which is one thing.
        when(origins.of(key, Optional.of(PULL))).thenReturn(ImmutableList.of(new WorkLink(key, CAME_FROM, WorkLink.task(maker.id().toString()), "workspace", OPENED,
                "task “Raise the limit”", NONE), new WorkLink(key, CAME_FROM, ticket, "workspace", OPENED, "DEMO-7 Uploads fail", NONE)));
        tell();
        assertThat(row("started:" + key).links()).extracting(WorkRef::name).containsExactly("task:" + maker.id(), "DEMO-7");
    }

    @Test
    void aMergeSaysHowLongItTookAndWhatTheWorkTook()
    {
        AgentTask repairer = task("CI Autofix owner/repo#40", "workspace", false);
        CiAutofixRun repaired = run(repairer, "build / test failed", "build / test failed", "build / lint failed");
        CiAutofixRun watched = run(repairer).finish(CiAutofixRun.FinishReason.GREEN, "Passed", OPENED.plusSeconds(400));
        CiAutofixRun failed = run(repairer, "build / test failed").finish(CiAutofixRun.FinishReason.MAX_ATTEMPTS, "Gave up", OPENED.plusSeconds(500));
        when(repairs.listByParentTaskId(id)).thenReturn(ImmutableList.of(repaired.finish(CiAutofixRun.FinishReason.GREEN, "Passed", OPENED.plusSeconds(300)), watched, failed));
        when(turns.countRequested(task.id())).thenReturn(4);
        stored("merged", OPENED.plus(Duration.ofHours(12)));
        reviewed(true, "c1", "c2", "c3", "c4", "c5", "c6");
        when(pullRequests.findCheckRepairs(40)).thenReturn(ImmutableList.of(OPENED.plusSeconds(300), OPENED.plus(Duration.ofDays(9))));

        tell();

        Entry repair = row("repair:" + repaired.id());
        assertThat(repair.at()).isEqualTo(OPENED.plusSeconds(300));
        assertThat(repair.label()).isEqualTo("Repaired");
        assertThat(repair.text()).isEqualTo("2 failed checks");
        assertThat(repair.taskId()).contains(repairer.id().toString());
        // No page shows a repair task.
        assertThat(repair.links()).containsExactly(new WorkRef(WorkRef.TASK, "task:" + repairer.id(), "CI Autofix owner/repo#40", "", "", NONE, NONE));
        assertThat(rows.keySet()).filteredOn(key -> key.startsWith("repair:")).hasSize(1);
        // Four turns the user asked for, and an agent worked on the checks three and one times.
        assertThat(row("result:" + PULL)).isEqualTo(new Entry("result:" + PULL, OPENED.plus(Duration.ofHours(12)), "Merged", "after 1 day", NONE, NONE, ImmutableList.of(),
                Optional.of(new Facts(Optional.of(4 + 3 + 1), Optional.of(5), Optional.of(1)))));
    }

    @Test
    void leavesOutACountNobodyKnows()
    {
        stored("closed", OPENED.plusSeconds(60));
        reviewed(false, "c1", "c2");
        tell();
        assertThat(row("result:" + PULL)).isEqualTo(new Entry("result:" + PULL, OPENED.plusSeconds(60), "Closed", "the same day", NONE, NONE, ImmutableList.of(),
                Optional.of(new Facts(Optional.of(0), Optional.empty(), Optional.of(0)))));

        reviewed(true, "c1", "c2");
        when(workspace.provider()).thenReturn(HostingProvider.GITLAB);
        when(ownership.taskIds("workspace", 40)).thenReturn(ImmutableSet.of(id, TaskId.random().toString()));
        tell();
        assertThat(row("result:" + PULL).facts()).contains(new Facts(Optional.empty(), Optional.empty(), Optional.of(0)));

        stored("open", OPENED);
        rows.clear();
        tell();
        assertThat(rows).doesNotContainKey("result:" + PULL);
    }

    @Test
    void goesOnInTheTasksAndPullRequestsThatCameFromIt()
    {
        AgentTask next = task("Limit by plan", "workspace", true);
        String backport = WorkLink.pullRequest(8, 44);
        PullRequest later = pull(44, "open", OPENED.plusSeconds(900), null, true);
        when(pullRequests.findByHostingRepository(8, 44)).thenReturn(Optional.of(later));
        when(links.to(PULL)).thenReturn(ImmutableList.of(
                came(WorkLink.task(next.id().toString())), came(backport),
                // It was started on this pull request and works on it.
                came(WorkLink.task(id)),
                came(WorkLink.task(TaskId.random().toString())), came(WorkLink.work("limits")),
                new WorkLink(WorkLink.task(next.id().toString()), READ, PULL, "workspace", OPENED, "owner/repo#40 Read the limit", NONE)));

        tell();

        assertThat(rows.keySet()).filteredOn(key -> key.startsWith("went:")).containsExactly("went:" + WorkLink.task(next.id().toString()), "went:" + backport);
        assertThat(row("went:" + WorkLink.task(next.id().toString()))).isEqualTo(new Entry("went:" + WorkLink.task(next.id().toString()), OPENED, "Went on in", "Limit by plan",
                Optional.of(next.id().toString()), NONE,
                ImmutableList.of(new WorkRef(WorkRef.TASK, "task:" + next.id(), "Limit by plan", "", "", NONE, Optional.of("workspace"))), Optional.empty()));
        assertThat(row("went:" + backport).at()).isEqualTo(OPENED.plusSeconds(900));
        assertThat(row("went:" + backport).links()).containsExactly(
                new WorkRef(WorkRef.PULL_REQUEST, "owner/repo#44", "Title 44", "", "draft", Optional.of("https://github.com/owner/repo/pull/44"), NONE));
    }

    @Test
    void aDeletedTaskIsNamedButOpensNowhere()
    {
        String gone = TaskId.random().toString();
        String key = WorkLink.task(gone);
        when(ownership.taskIds("workspace", 40)).thenReturn(ImmutableSet.of(gone));
        when(origins.of(key, Optional.of(PULL))).thenReturn(ImmutableList.of(new WorkLink(key, CAME_FROM, WorkLink.jira("cloud", "10042"), "workspace", OPENED,
                "DEMO-7 Uploads fail", Optional.of("https://demo.atlassian.net/browse/DEMO-7"))));
        CiAutofixRun repaired = run(task("CI Autofix owner/repo#40", "workspace", false), "build / test failed").finish(CiAutofixRun.FinishReason.GREEN, "Passed", OPENED);
        when(repairs.listByParentTaskId(gone)).thenReturn(ImmutableList.of(repaired));
        when(turns.find(any())).thenReturn(Optional.empty());
        stored("merged", OPENED);
        DecisionEvent worked = event(gone, DecisionEvent.workedOn(gone), task.title(), "Worked on", "codex");
        DecisionEvent started = event(gone, "started:" + key, "Title", "Started from", "DEMO-7 Uploads fail");
        for (DecisionEvent event : ImmutableList.of(worked, started)) {
            rows.put(event.id(), new Entry(event.id(), event.at(), event.label(), event.text(), event.taskId()));
        }

        story.add("workspace", 40, ImmutableList.of(worked, started), rows);

        assertThat(row(worked.id()).links()).containsExactly(new WorkRef(WorkRef.TASK, "task:" + gone, task.title(), "deleted", "", NONE, NONE));
        assertThat(row(started.id()).links()).extracting(WorkRef::name).containsExactly("DEMO-7");
        assertThat(row("repair:" + repaired.id()).links()).isEmpty();
        assertThat(row("repair:" + repaired.id()).taskId()).isEmpty();
        assertThat(row("result:" + PULL).facts().orElseThrow().turns()).isEmpty();
    }

    @Test
    void tellsWhatItsStepsDidWithWhatEachOneNames()
    {
        stored("merged", OPENED.plusSeconds(30));
        PullRequestStep told = done("slack", new SlackMessage("T1", "C1", Optional.empty(), "ana in #uploads", "An upload over the limit says why now."),
                "https://demo.slack.com/archives/C1/p1");
        when(steps.listByPullRequest(PULL)).thenReturn(ImmutableList.of(told,
                done("comment", new TicketComment("connection", "cloud", "10042", "DEMO-7", "Merged: {pull request}"), "https://demo.atlassian.net/browse/DEMO-7"),
                done("ticket", new NewTicket("connection", "cloud", "DEMO", "10001", "Name the limit in the API docs", "", Optional.of("DEMO-7")),
                        "https://demo.atlassian.net/browse/DEMO-12"),
                done("email", TELL_CLEO, "https://mail.demo.example/1"),
                told.toBuilder().id("failed").state(State.FAILED).build(), told.toBuilder().id("planned").state(State.PLANNED).build()));

        tell();

        assertThat(rows.keySet()).filteredOn(key -> key.startsWith("step:")).containsExactly("step:slack", "step:comment", "step:ticket", "step:email");
        assertThat(row("step:slack")).isEqualTo(new Entry("step:slack", OPENED.plusSeconds(60), "Told ana in #uploads", "An upload over the limit says why now.", NONE, NONE,
                ImmutableList.of(new WorkRef(WorkRef.SLACK, "ana in #uploads", "", "", "", Optional.of("https://demo.slack.com/archives/C1/p1"), NONE)), Optional.empty()));
        assertThat(ImmutableList.of(row("step:comment"), row("step:ticket"), row("step:email"))).extracting(Entry::label, Entry::text).containsExactly(
                tuple("Commented on DEMO-7", "Merged: https://github.com/owner/repo/pull/40"), tuple("Created DEMO-12", "Name the limit in the API docs"),
                tuple("Emailed cleo", "Upload limits\n\n20 MB works now."));
        assertThat(row("step:ticket").links()).extracting(WorkRef::name, WorkRef::address)
                .containsExactly(tuple("DEMO-12", Optional.of("https://demo.atlassian.net/browse/DEMO-12")));
        assertThat(row("step:email").links()).extracting(WorkRef::name, WorkRef::address).containsExactly(tuple("cleo", Optional.of("https://mail.demo.example/1")));
    }

    @Test
    void aTaskThatAStepStartedIsToldOnceAndNamedAlsoWhenItIsDeleted()
    {
        AgentTask next = task("Limit by plan", "workspace", true);
        String key = WorkLink.task(next.id().toString());
        String gone = TaskId.random().toString();
        when(links.to(PULL)).thenReturn(ImmutableList.of(came(key)));
        when(steps.listByPullRequest(PULL)).thenReturn(ImmutableList.of(done("next", nextTask("Limit"), "task:" + next.id()),
                done("deleted", nextTask("Limit by day"), "task:" + gone)));

        tell();

        WorkRef opens = new WorkRef(WorkRef.TASK, "task:" + next.id(), "Limit by plan", "", "", NONE, Optional.of("workspace"));
        assertThat(row("went:" + key)).isEqualTo(new Entry("went:" + key, OPENED, "Started", "Limit by plan", Optional.of(next.id().toString()), NONE, ImmutableList.of(opens),
                Optional.empty()));
        assertThat(rows.keySet()).filteredOn(id -> id.startsWith("step:")).containsExactly("step:deleted");
        assertThat(row("step:deleted").label()).isEqualTo("Started Limit by day");
        assertThat(row("step:deleted").links()).containsExactly(new WorkRef(WorkRef.TASK, "task:" + gone, "Limit by day", "deleted", "", NONE, NONE));
    }

    @Test
    void whatAnAgentSentWithTheUsersYesIsToldOnceAndOutlivesItsTask()
    {
        PullRequestStep sent = sent("sent", TELL_CLEO, "https://mail.demo.example/1").toBuilder().pullRequest(NONE).build();
        // Saved while the task had no pull request yet.
        when(steps.listByTask(id)).thenReturn(ImmutableList.of(sent, sent.toBuilder().id("elsewhere").pullRequest(Optional.of(WorkLink.pullRequest(8, 41))).build()));
        Entry allowed = new Entry("resolved:card", OPENED.plusSeconds(50), "You let the dev agent email cleo", "Upload limits\n\n20 MB works now.", Optional.of(id));
        rows.put(allowed.id(), allowed);

        tell();

        assertThat(rows.keySet()).noneMatch(key -> key.startsWith("step:"));
        WorkRef email = new WorkRef(WorkRef.LINK, "cleo", "", "", "", Optional.of("https://mail.demo.example/1"), NONE);
        assertThat(row("resolved:card")).isEqualTo(allowed.withLinks(ImmutableList.of(email)));

        rows.clear();
        tell();
        assertThat(row("step:sent")).isEqualTo(new Entry("step:sent", sent.updatedAt(), "You let the dev agent email cleo", "Upload limits\n\n20 MB works now.", Optional.of(id))
                .withLinks(ImmutableList.of(email)));
    }

    @Test
    void theYesToANewTicketNamesTheTicketOnceItIsThere()
    {
        NewTicket ticket = new NewTicket("connection", "cloud", "DEMO", "10001", "Name the limit in the API docs", "They say 10 MB.", NONE);
        when(steps.listByPullRequest(PULL)).thenReturn(ImmutableList.of(sent("sent", ticket, "https://demo.atlassian.net/browse/DEMO-12")));
        rows.put("resolved:card", new Entry("resolved:card", OPENED, "You let the dev agent create a ticket", ticket.title(), Optional.of(id)));

        tell();

        assertThat(rows.keySet()).noneMatch(key -> key.startsWith("step:"));
        assertThat(row("resolved:card")).isEqualTo(new Entry("resolved:card", OPENED, "You let the dev agent create DEMO-12", ticket.title(), Optional.of(id))
                .withLinks(ImmutableList.of(new WorkRef(WorkRef.TICKET, "DEMO-12", ticket.title(), "", "", Optional.of("https://demo.atlassian.net/browse/DEMO-12"), NONE))));
    }

    @Test
    void theSameWordsToTwoPlacesHaveARowEach()
    {
        PullRequestStep toCleo = sent("cleo", TELL_CLEO, "https://mail.demo.example/1");
        Email tellBen = new Email("ana@demo.example", ImmutableList.of("ben@demo.example"), ImmutableList.of(), TELL_CLEO.subject(), TELL_CLEO.body());
        when(steps.listByPullRequest(PULL)).thenReturn(ImmutableList.of(toCleo, sent("ben", tellBen, "https://mail.demo.example/2"),
                sent("seven", new TicketComment("connection", "cloud", "10042", "DEMO-7", "Fixed."), "https://demo.atlassian.net/browse/DEMO-7"),
                sent("eight", new TicketComment("connection", "cloud", "10043", "DEMO-8", "Fixed."), "https://demo.atlassian.net/browse/DEMO-8")));
        String mail = "Upload limits\n\n20 MB works now.";
        yes("ben", 10, "email ben", mail);
        yes("cleo", 20, "email cleo", mail);
        yes("eight", 30, "comment on DEMO-8", "Fixed.");
        yes("seven", 40, "comment on DEMO-7", "Fixed.");

        tell();

        assertThat(rows.keySet()).noneMatch(key -> key.startsWith("step:"));
        assertThat(rows.values()).filteredOn(row -> row.id().startsWith("resolved:")).extracting(Entry::id, Entry::label, row -> row.links().getFirst().address().orElseThrow())
                .containsExactly(
                        tuple("resolved:ben", "You let the dev agent email ben", "https://mail.demo.example/2"),
                        tuple("resolved:cleo", "You let the dev agent email cleo", "https://mail.demo.example/1"),
                        tuple("resolved:eight", "You let the dev agent comment on DEMO-8", "https://demo.atlassian.net/browse/DEMO-8"),
                        tuple("resolved:seven", "You let the dev agent comment on DEMO-7", "https://demo.atlassian.net/browse/DEMO-7"));
    }

    @Test
    void eachOfTwoMessagesThatSayTheSameOpensItsOwn()
    {
        SlackMessage message = new SlackMessage("T1", "C1", Optional.empty(), "ana in #uploads", "Can you try it again?");
        when(steps.listByPullRequest(PULL)).thenReturn(ImmutableList.of(
                sent("first", message, "https://demo.slack.com/archives/C1/p1").toBuilder().createdAt(OPENED.plusSeconds(20)).build(),
                sent("second", message, "https://demo.slack.com/archives/C1/p2").toBuilder().createdAt(OPENED.plusSeconds(40)).build()));
        yes("first", 10, "tell ana in #uploads", message.text());
        yes("second", 30, "tell ana in #uploads", message.text());

        tell();

        assertThat(ImmutableList.of(row("resolved:first"), row("resolved:second"))).flatExtracting(Entry::links).extracting(WorkRef::address)
                .containsExactly(Optional.of("https://demo.slack.com/archives/C1/p1"), Optional.of("https://demo.slack.com/archives/C1/p2"));
        assertThat(rows.keySet()).noneMatch(key -> key.startsWith("step:"));
    }

    @Test
    void aNewTicketThatTheUserFoundThemselvesIsNamedOnceItsWorkItemHasIt()
    {
        NewTicket ticket = new NewTicket("connection", "cloud", "DEMO", "10001", "Name the limit in the API docs", "", NONE);
        when(steps.listByPullRequest(PULL)).thenReturn(ImmutableList.of(done("ticket", ticket, "work:item")));
        tell();
        assertThat(row("step:ticket").label()).isEqualTo("Created a ticket");
        assertThat(row("step:ticket").links()).extracting(WorkRef::address).containsExactly(Optional.empty());

        when(workItems.find("item")).thenReturn(Optional.of(item()));
        tell();
        assertThat(row("step:ticket").label()).isEqualTo("Created DEMO-7");
        assertThat(row("step:ticket").links()).extracting(WorkRef::address).containsExactly(Optional.of("https://demo.atlassian.net/browse/DEMO-7"));
    }

    @Test
    void aPlannedStepWithTheWordsOfAnAllowedOneHasItsOwnRow()
    {
        PullRequestStep planned = sent("planned", new TicketComment("connection", "cloud", "10042", "DEMO-7", "Merged."), "https://demo.example").toBuilder()
                .moment(Moment.MERGED).said(Optional.of("when this is merged, comment on DEMO-7")).build();
        // This one failed after the user had allowed it, and they sent it again themselves.
        PullRequestStep again = sent("again", new TicketComment("connection", "cloud", "10042", "DEMO-7", "Merged."), "https://demo.example").toBuilder()
                .released(Optional.of(OPENED)).build();
        when(steps.listByPullRequest(PULL)).thenReturn(ImmutableList.of(planned, again));
        rows.put("resolved:card", new Entry("resolved:card", OPENED, "You let the dev agent comment on DEMO-7", "Merged.", Optional.of(id)));
        tell();
        assertThat(ImmutableList.of(row("step:planned"), row("step:again"))).extracting(Entry::label).containsOnly("Commented on DEMO-7");
    }

    @Test
    void tellsWhatBecameOfItsTicket()
    {
        stored("merged", OPENED.plusSeconds(600));
        String operation = WorkItemService.update(id, "merged", "https://github.com/owner/repo/pull/40") + WorkItemService.POSTED;
        WorkItem item = item(event("attempt:" + id, "Execution attempt started", 10), event("merged:owner/repo#40", "Pull request #40 merged", 610),
                event(operation, "Posted an update. Pull request merged: https://github.com/owner/repo/pull/40", 620),
                event("closed:JIRA:5:cloud:10042:" + id, "Set DEMO-7 to Done", 630));
        when(workItems.forPullRequest("workspace", "owner/repo#40")).thenReturn(ImmutableList.of(item));

        tell();

        List<WorkRef> ticket = ImmutableList.of(new WorkRef(WorkRef.TICKET, "DEMO-7", "Uploads fail over 10 MB", "", "",
                Optional.of("https://demo.atlassian.net/browse/DEMO-7"), NONE));
        assertThat(rows.values()).filteredOn(row -> row.id().startsWith("step:")).containsExactly(
                new Entry("step:" + operation, OPENED.plusSeconds(620), "Commented on DEMO-7", "Pull request merged: https://github.com/owner/repo/pull/40", NONE)
                        .withLinks(ticket),
                new Entry("step:item:closed", OPENED.plusSeconds(630), "Set DEMO-7 to Done", "", NONE).withLinks(ticket));

        // Somebody else had set the ticket to Done before.
        rows.clear();
        WorkItem finished = item(event("merged:owner/repo#40", "Pull request #40 merged", 610), event("closed:JIRA:5:cloud:10042", "DEMO-7 is already done", 630));
        when(workItems.forPullRequest("workspace", "owner/repo#40")).thenReturn(ImmutableList.of(finished));
        tell();
        assertThat(rows.keySet()).noneMatch(id -> id.startsWith("step:"));

        // The user finished the work while this one was still open.
        when(workItems.forPullRequest("workspace", "owner/repo#40")).thenReturn(ImmutableList.of(item));
        rows.clear();
        stored("open", OPENED);
        tell();
        assertThat(rows.keySet()).noneMatch(id -> id.startsWith("step:"));
    }

    @Test
    void whatSomebodyElseHadClosedIsNotToldAsShiftings()
    {
        stored("merged", OPENED.plusSeconds(600));
        WorkItem item = item(event("merged:owner/repo#40", "Pull request #40 merged", 610), event("closed:JIRA:5:cloud:10042", "DEMO-7 is already done", 630));
        when(workItems.forPullRequest("workspace", "owner/repo#40")).thenReturn(ImmutableList.of(item));
        tell();
        assertThat(rows.keySet()).noneMatch(id -> id.startsWith("step:"));
    }

    private static PullRequestStep done(String id, StepAction action, String result)
    {
        return new PullRequestStep(id, "workspace", Optional.of(PULL), NONE, NONE, Moment.MERGED, action, Author.USER, NONE, State.DONE, Optional.empty(), 1, NONE,
                Optional.of(result), 2, OPENED, OPENED.plusSeconds(60));
    }

    /** One that an agent did at once after the user had said yes to its card. */
    private PullRequestStep sent(String stepId, StepAction action, String result)
    {
        return done(stepId, action, result).toBuilder().taskId(Optional.of(id)).moment(Moment.NOW).author(Author.AGENT).createdAt(OPENED.plusSeconds(60)).build();
    }

    /** The row of that yes. */
    private void yes(String card, int seconds, String asked, String words)
    {
        rows.put("resolved:" + card, new Entry("resolved:" + card, OPENED.plusSeconds(seconds), "You let the dev agent " + asked, words, Optional.of(id)));
    }

    private static NextTask nextTask(String title)
    {
        return new NextTask(title, "Let each plan have its own limit.", NONE, NONE, NONE, Optional.empty());
    }

    private WorkItem item(WorkItemEvent... history)
    {
        WorkItemLink ticket = GoalReferenceReader.jiraLink(new JiraIssueSource("connection", "cloud", "10042", "DEMO-7", "https://demo.atlassian.net/browse/DEMO-7",
                "Uploads fail over 10 MB", "", OPENED), OPENED);
        WorkItemLink attempt = new WorkItemLink(WorkItemLink.taskIdentity(id), new GoalItem(GoalItemKind.TASK, id, "Task", task.title(), OPENED), Optional.empty(),
                ticket.jiraSource(), Optional.of(new WorkItemLink.PullRequestUpdates(true, true)));
        return new WorkItem("item", "workspace", "Uploads fail over 10 MB", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY, WorkItem.State.DONE, 0,
                ImmutableList.of(ticket, attempt), ImmutableList.copyOf(history), OPENED, OPENED, WorkItem.Priority.NORMAL, ImmutableList.of(), NONE, 0, ImmutableList.of(),
                Optional.empty());
    }

    private static WorkItemEvent event(String operation, String detail, int seconds)
    {
        return new WorkItemEvent(operation, "", "RECEIPT", detail, OPENED.plusSeconds(seconds));
    }

    private void tell()
    {
        story.add("workspace", 40, ImmutableList.of(), rows);
    }

    private Entry row(String key)
    {
        assertThat(rows).containsKey(key);
        return rows.get(key);
    }

    private AgentTask task(String title, String workspaceId, boolean interactive)
    {
        AgentTask made = created(TaskId.random(), Optional.of(workspaceId), interactive, title, AgentLaneId.CODEX_CLI, new RepositoryIdentity("owner", "repo"),
                Path.of("/tmp/task"), AgentPermissionPolicy.AUTO, OPENED);
        when(tasks.find(made.id())).thenReturn(Optional.of(made));
        return made;
    }

    private void stored(String state, Instant ended)
    {
        PullRequest pr = pull(40, state, OPENED, state.equals("open") ? null : ended, false);
        when(pullRequests.findByHostingRepository(8, 40)).thenReturn(Optional.of(pr));
    }

    private static PullRequest pull(int number, String state, Instant opened, Instant ended, boolean draft)
    {
        return new PullRequest(number, "owner/repo", number, "Title " + number, "ana", "https://github.com/owner/repo/pull/" + number, opened, opened,
                PullRequest.Origin.AUTHORED, ImmutableList.of(), null, draft, null, null, null, ImmutableList.of(), null, 214, 106, 0, state, ended,
                state.equals("merged") ? ended : null, null, null, null, null, null, null, null, null);
    }

    private void reviewed(boolean complete, String... commits)
    {
        StoredPrDetail detail = mock(StoredPrDetail.class, withSettings().mockMaker(MockMakers.INLINE));
        List<PrReviewState> reviews = ImmutableList.copyOf(commits).stream().map(commit -> new PrReviewState(1L, "ben", "", false, "COMMENTED", OPENED, "", "", commit)).toList();
        when(detail.reviews()).thenReturn(reviews);
        when(detail.reviewsComplete()).thenReturn(complete);
        when(details.find(40)).thenReturn(Optional.of(detail));
    }

    /** A run on the task's pull request with one attempt for each failure, each by a turn of the agent that repairs. */
    private CiAutofixRun run(AgentTask repairer, String... failures)
    {
        CiAutofixRun run = CiAutofixRun.create(CiAutofixRunId.random(), "run", new CiAutofixRun.Scope(PullRequestRef.of("owner", "repo", 40), RepoRef.of("owner", "repo"),
                "workspace", RepoRef.of("owner", "repo"), "ana", "upload-limit", "main", "codex", Optional.of(id)), SHA, SHA, SHA, new CiAutofixRun.Authorization(OPENED), OPENED);
        for (String failure : failures) {
            CiAutofixAttempt attempt = CiAutofixAttempt.create(CiAutofixAttemptId.random(), run.id(), run.attempts().size() + 1, SHA,
                    ImmutableList.of(new FailureEvidence("ci-" + run.attempts().size(), failure, 1, 1, 1, 1, Optional.empty())), OPENED);
            AgentTurn turn = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
            TurnId turnId = TurnId.random();
            when(turn.taskId()).thenReturn(repairer.id());
            when(turns.find(turnId)).thenReturn(Optional.of(turn));
            run = run.addAttempt(attempt, OPENED).linkAttemptTurn(attempt.id(), turnId.toString(), OPENED).clearCurrentTurn(turnId.toString(), OPENED);
        }
        return run;
    }

    private WorkLink link(WorkLink.Kind kind, String to, String title, int seconds)
    {
        return new WorkLink(WorkLink.task(id), kind, to, "workspace", OPENED.plusSeconds(seconds), title, NONE);
    }

    private static WorkLink came(String from)
    {
        return new WorkLink(from, CAME_FROM, PULL, "workspace", OPENED, "owner/repo#40 Read the upload limit from the settings", NONE);
    }

    private static DecisionEvent event(String taskId, String id, String title, String label, String text)
    {
        return new DecisionEvent("pr:workspace:owner/repo#40", Optional.of("workspace"), Optional.of(taskId), NONE, id, title, label, text, OPENED);
    }
}
