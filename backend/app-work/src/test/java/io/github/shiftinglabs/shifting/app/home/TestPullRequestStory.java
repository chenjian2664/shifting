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
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixAttempt;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixAttempt.FailureEvidence;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixAttemptId;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixRun;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixRunId;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixStore;
import io.github.shiftinglabs.shifting.core.domain.DecisionEvent;
import io.github.shiftinglabs.shifting.core.domain.PrReviewState;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingProvider;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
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
    private final PullRequestStory story = new PullRequestStory(ownership, origins, new WorkRefs(tasks, identities), links, tasks, turns, repairs, workspaces, pullRequests,
            details);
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

        assertThat(row("agent:" + id).links()).extracting(WorkRef::facts).containsExactly("1 turn · ended 3 Dec");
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
