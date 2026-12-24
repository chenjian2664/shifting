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
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.home.DecisionHistory.Entry;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.items.WorkRefs;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.DecisionEvent;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.DecisionEventStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestDecisionTimelines
{
    private static final Instant NOW = Instant.EPOCH;
    private static final Optional<String> WORKSPACE = Optional.of("workspace");
    private static final String PULL = "pr:workspace:owner/repo#42";
    private static final String ACCOUNT_PULL = "pr:account-3-17:owner/repo#42";

    private final DecisionEventStore events = mock(DecisionEventStore.class);
    private final DecisionHistory history = mock(DecisionHistory.class);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final PullRequestStore pulls = mock(PullRequestStore.class);
    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final PullRequestStory stories = mock(PullRequestStory.class);
    private final WorkOrigins origins = mock(WorkOrigins.class);
    private final WorkRefs refs = mock(WorkRefs.class);
    private final WorkLinkStore links = mock(WorkLinkStore.class);
    private final DecisionTimelines timelines = new DecisionTimelines(events, history, tasks, workspaces, pulls, ownership, stories, origins, refs, links);

    @Test
    void thePullRequestOutlivesItsTaskAndUsesOnlyItsOwnCachedRow()
    {
        TaskId reviewer = TaskId.random();
        DecisionEvent review = new DecisionEvent(PULL, WORKSPACE, Optional.of(reviewer.toString()), Optional.of("review"), "verdict", "Title", "Reviewed", "Ready", NOW);
        DecisionEvent account = new DecisionEvent(ACCOUNT_PULL, Optional.empty(), Optional.empty(), Optional.empty(), "comment", "Title", "Comment", "Ready?", NOW);
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(tasks.find(reviewer)).thenReturn(Optional.of(task));
        timelines.record(ImmutableList.of(review, account));
        verify(events).save(ImmutableList.of(review, account));
        when(events.latest()).thenReturn(ImmutableList.of(review, account));
        when(workspaces.findHostingRepositoryId("workspace")).thenReturn(Optional.of(8L));
        PullRequest watched = openPull();
        PullRequest discovered = openPull();
        when(pulls.findByHostingRepository(8L, ImmutableSet.of(42))).thenReturn(ImmutableMap.of(42, watched));
        when(pulls.findById(17L)).thenReturn(Optional.of(discovered));

        assertThat(timelines.open()).containsExactly(review, account);
        // Nobody should ask for the log of a task that is gone, and Home may not know yet that it is.
        when(tasks.find(reviewer)).thenReturn(Optional.empty());
        DecisionEvent outlived = new DecisionEvent(PULL, WORKSPACE, Optional.empty(), Optional.of("review"), "verdict", "Title", "Reviewed", "Ready", NOW);
        assertThat(timelines.open()).containsExactly(outlived, account);
        timelines.record(ImmutableList.of(review, account));
        verify(events).save(ImmutableList.of(account));
        when(watched.state()).thenReturn("closed");
        assertThat(timelines.open()).containsExactly(account);
        when(discovered.state()).thenReturn("MERGED");
        assertThat(timelines.open()).isEmpty();
        verifyNoInteractions(history);
    }

    @Test
    void missingOrMismatchedRowsDoNotOpenUnrelatedTimelines()
    {
        DecisionEvent account = new DecisionEvent(ACCOUNT_PULL, Optional.empty(), Optional.empty(), Optional.empty(), "comment", "Title", "Comment", "Ready?", NOW);
        when(events.latest()).thenReturn(ImmutableList.of(account));
        assertThat(timelines.open()).isEmpty();

        PullRequest row = openPull();
        when(pulls.findById(17L)).thenReturn(Optional.of(row));
        when(row.number()).thenReturn(7);
        assertThat(timelines.open()).isEmpty();
        when(row.number()).thenReturn(42);
        when(row.repo()).thenReturn("other/repo");
        assertThat(timelines.open()).isEmpty();
    }

    @Test
    void aStandaloneTaskKeepsItsCardBetweenTurnsWhileOpenInItsWorkspace()
    {
        TaskId id = TaskId.random();
        DecisionEvent result = new DecisionEvent("task:" + id, WORKSPACE, Optional.of(id.toString()), Optional.empty(), "result", "Task", "Finished turn", "Done", NOW);
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(tasks.find(id)).thenReturn(Optional.of(task));
        timelines.record(ImmutableList.of(result));
        verify(events).save(ImmutableList.of(result));
        when(events.latest()).thenReturn(ImmutableList.of(result));
        when(tasks.listLive()).thenReturn(ImmutableList.of(task));
        when(task.id()).thenReturn(id);
        when(task.state()).thenReturn(TaskState.OPEN);
        when(task.workspaceId()).thenReturn(WORKSPACE);
        when(task.archivedAt()).thenReturn(Optional.empty());
        assertThat(timelines.open()).containsExactly(result);

        when(task.workspaceId()).thenReturn(Optional.of("other"));
        assertThat(timelines.open()).isEmpty();
        when(task.workspaceId()).thenReturn(WORKSPACE);
        when(task.archivedAt()).thenReturn(Optional.of(NOW));
        assertThat(timelines.open()).isEmpty();
        when(task.archivedAt()).thenReturn(Optional.empty());
        when(task.state()).thenReturn(TaskState.COMPLETED);
        assertThat(timelines.open()).isEmpty();
    }

    @Test
    void anEarlierTaskOpensTheWholePullWithTheFullAnswerInPlaceOfItsNotice()
    {
        String dev = TaskId.random().toString();
        String reviewer = TaskId.random().toString();
        DecisionEvent comment = new DecisionEvent(PULL, WORKSPACE, Optional.empty(), Optional.empty(), "comment", "Title", "Comment", "Another case?", NOW.plusSeconds(3));
        DecisionEvent result = new DecisionEvent(PULL, WORKSPACE, Optional.of(dev), Optional.empty(), "finished:dev", "Title", "Finished turn", "Done", NOW.plusSeconds(1));
        DecisionEvent review = new DecisionEvent(PULL, WORKSPACE, Optional.of(reviewer), Optional.of("review"), "verdict", "Title", "Review", "One finding", NOW);
        // The workspace watched this one before; it has a pull request with the same number.
        DecisionEvent upstream = new DecisionEvent("pr:workspace:upstream/repo#42", WORKSPACE, Optional.empty(), Optional.empty(), "theirs", "Title", "Comment", "Merge it", NOW);
        when(ownership.names("workspace", "owner/repo")).thenReturn(true);
        when(events.history("task:" + dev)).thenReturn(ImmutableList.of(upstream, comment, result, review));
        Entry answer = new Entry("finished:dev", NOW.plusSeconds(2), "Dev agent", "Added a regression test.", Optional.of(dev));
        Entry request = new Entry("request:dev", NOW.plusSeconds(1), "You asked", "Cover the empty input.", Optional.of(dev));
        when(history.read(PULL, WORKSPACE, ImmutableSet.of(dev, reviewer), ImmutableSet.of("review"))).thenReturn(ImmutableList.of(request, answer));

        assertThat(timelines.timeline("task:" + dev, false)).containsExactly(
                new Entry("comment", comment.at(), "Comment", "Another case?", Optional.empty()),
                answer,
                request,
                new Entry("verdict", NOW, "Review", "One finding", Optional.of(reviewer), Optional.of("review")));
    }

    @Test
    void readsTheHistoryOfWorkNoCardEverShowed()
    {
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.id()).thenReturn("workspace");
        when(workspaces.findById("workspace")).thenReturn(Optional.of(workspace));
        Entry request = new Entry("request:dev", NOW, "You asked", "Cover the empty input.", Optional.of("dev"));
        when(history.read(PULL, WORKSPACE, ImmutableSet.of(), ImmutableSet.of())).thenReturn(ImmutableList.of(request));
        assertThat(timelines.timeline(PULL, false)).containsExactly(request);

        TaskId id = TaskId.random();
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(task.workspaceId()).thenReturn(WORKSPACE);
        when(tasks.find(id)).thenReturn(Optional.of(task));
        when(history.read("task:" + id, WORKSPACE, ImmutableSet.of(), ImmutableSet.of())).thenReturn(ImmutableList.of(request));
        assertThat(timelines.timeline("task:" + id, false)).containsExactly(request);

        // An account's own pull request outside every workspace has no task here.
        assertThat(timelines.timeline(ACCOUNT_PULL, false)).isEmpty();
        verify(history).read(ACCOUNT_PULL, Optional.empty(), ImmutableSet.of(), ImmutableSet.of());
        verifyNoInteractions(stories);
    }

    @Test
    void anAccountsOwnPullRequestKeepsItsSavedRows()
    {
        DecisionEvent comment = new DecisionEvent(ACCOUNT_PULL, Optional.empty(), Optional.empty(), Optional.empty(), "comment", "Title", "Comment", "Ready?", NOW);
        when(events.history(ACCOUNT_PULL)).thenReturn(ImmutableList.of(comment));

        Entry shown = new Entry("comment", NOW, "Comment", "Ready?", Optional.empty());
        assertThat(timelines.timeline(ACCOUNT_PULL, false)).containsExactly(shown);
        assertThat(timelines.timeline(ACCOUNT_PULL, true)).containsExactly(shown);
        verifyNoInteractions(stories);
    }

    @Test
    void onlyAStoryTellsWhichTasksWorkedOnThePullRequest()
    {
        when(ownership.names("workspace", "owner/repo")).thenReturn(true);
        String gone = TaskId.random().toString();
        String deleted = DecisionEvent.workedOn(gone);
        DecisionEvent worked = new DecisionEvent(PULL, WORKSPACE, Optional.of(gone), Optional.empty(), deleted, "Raise the limit", "Worked on", "codex", NOW);
        DecisionEvent asked = new DecisionEvent(PULL, WORKSPACE, Optional.empty(), Optional.empty(), "request:1:1", "Title", "You asked the dev agent", "Raise it", NOW);
        when(events.history(PULL)).thenReturn(ImmutableList.of(worked, asked));

        assertThat(timelines.timeline(PULL, false)).extracting(Entry::id).containsExactly("request:1:1");
        verifyNoInteractions(stories);

        doAnswer(call -> {
            Map<String, Entry> rows = call.getArgument(3);
            rows.put("result:PULL:8:42", new Entry("result:PULL:8:42", NOW.plusSeconds(60), "Merged", "the same day", Optional.empty()));
            return null;
        }).when(stories).add(eq("workspace"), eq(42), eq(ImmutableList.of(worked, asked)), any());
        assertThat(timelines.timeline(PULL, true)).extracting(Entry::id).containsExactly("result:PULL:8:42", deleted, "request:1:1");
    }

    @Test
    void whatStaysOfATaskIsSavedForEachOfItsPullRequests()
    {
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        TaskId id = TaskId.random();
        when(task.id()).thenReturn(id);
        when(task.workspaceId()).thenReturn(WORKSPACE);
        when(task.title()).thenReturn("Raise the limit");
        String key = WorkLink.task(id.toString());
        WorkLink first = new WorkLink(key, WorkLink.Kind.WORKS_ON, WorkLink.pullRequest(8, 42), "workspace", NOW, "Owner/Repo#42 Limits", Optional.empty());
        WorkLink second = new WorkLink(key, WorkLink.Kind.WORKS_ON, WorkLink.pullRequest(8, 43), "workspace", NOW, "Owner/Repo#43 More limits", Optional.empty());
        when(ownership.workLinks(task)).thenReturn(ImmutableList.of(first, second));
        WorkRef limits = WorkRef.of(WorkRef.PULL_REQUEST, "Owner/Repo#42", "Limits");
        WorkRef more = WorkRef.of(WorkRef.PULL_REQUEST, "Owner/Repo!43", "More limits");
        when(refs.pullRequest(first.to(), Optional.empty())).thenReturn(Optional.of(limits));
        when(refs.pullRequest(second.to(), Optional.empty())).thenReturn(Optional.of(more));
        String worked = DecisionEvent.workedOn(id.toString());
        Optional<String> dev = Optional.of(id.toString());
        when(history.kept(task, first.to())).thenReturn(ImmutableList.of(new Entry(worked, NOW, "Worked on", "codex", dev),
                new Entry("request:1:1", NOW, "You asked the dev agent", "x".repeat(70_000), dev)));
        when(history.kept(task, second.to())).thenReturn(ImmutableList.of(new Entry(worked, NOW, "Worked on", "codex", dev)));

        assertThat(timelines.keptIn(task)).containsExactly(limits, more);
        verifyNoInteractions(links, origins, events);

        Runnable last = timelines.keep(task);

        verify(links).save(first);
        verify(links).save(second);
        verify(origins).keep(task);
        // A longer text would make the delete fail.
        List<DecisionEvent> kept = ImmutableList.of(
                new DecisionEvent(PULL, WORKSPACE, dev, Optional.empty(), worked, "Raise the limit", "Worked on", "codex", NOW),
                new DecisionEvent(PULL, WORKSPACE, dev, Optional.empty(), "request:1:1", "Limits", "You asked the dev agent", "x".repeat(65_535) + "…", NOW),
                new DecisionEvent("pr:workspace:owner/repo#43", WORKSPACE, dev, Optional.empty(), worked, "Raise the limit", "Worked on", "codex", NOW));
        verify(events).save(kept);
        // The delete can fail until the task itself goes, and then the task keeps the rest.
        verify(events, never()).keep(any(), any());
        last.run();
        verify(events).keep(id.toString(), kept);
    }

    @Test
    void whatACutOffDeleteSavedStaysOnceTheConversationIsGone()
    {
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        TaskId id = TaskId.random();
        when(task.id()).thenReturn(id);
        when(task.workspaceId()).thenReturn(WORKSPACE);
        when(task.title()).thenReturn("Raise the limit");
        WorkLink link = new WorkLink(WorkLink.task(id.toString()), WorkLink.Kind.WORKS_ON, WorkLink.pullRequest(8, 42), "workspace", NOW, "Owner/Repo#42 Limits", Optional.empty());
        when(ownership.workLinks(task)).thenReturn(ImmutableList.of(link));
        when(refs.pullRequest(link.to(), Optional.empty())).thenReturn(Optional.of(WorkRef.of(WorkRef.PULL_REQUEST, "Owner/Repo#42", "Limits")));
        Optional<String> dev = Optional.of(id.toString());
        DecisionEvent worked = new DecisionEvent(PULL, WORKSPACE, dev, Optional.empty(), DecisionEvent.workedOn(id.toString()), "Raise the limit", "Worked on", "codex", NOW);
        when(history.kept(task, link.to())).thenReturn(ImmutableList.of(new Entry(worked.id(), NOW, worked.label(), worked.text(), dev)));
        DecisionEvent asked = new DecisionEvent(PULL, WORKSPACE, dev, Optional.empty(), "request:1:1", "Limits", "You asked the dev agent", "Limit to three.", NOW);
        DecisionEvent answer = new DecisionEvent(PULL, WORKSPACE, dev, Optional.empty(), "finished:2", "Limits", "Dev agent", "Retries three times.", NOW.plusSeconds(9));
        DecisionEvent earlier = new DecisionEvent(PULL, WORKSPACE, dev, Optional.empty(), "finished:1", "Limits", "Dev agent", "Two ways are possible.", NOW);
        DecisionEvent talk = new DecisionEvent(PULL, WORKSPACE, dev, Optional.empty(), "talk:1", "Limits", "You asked privately", "Is it safe?", NOW);
        DecisionEvent other = new DecisionEvent(PULL, WORKSPACE, Optional.of("other"), Optional.empty(), "request:3:1", "Limits", "You asked the dev agent", "Add a test.", NOW);
        when(events.history(PULL)).thenReturn(ImmutableList.of(answer, talk, asked, earlier, other));

        timelines.keep(task).run();

        verify(events).keep(id.toString(), ImmutableList.of(worked, asked, answer));
    }

    @Test
    void aTaskWithoutAPullRequestLeavesNothing()
    {
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        TaskId id = TaskId.random();
        when(task.id()).thenReturn(id);
        assertThat(timelines.keptIn(task)).isEmpty();
        timelines.keep(task).run();
        verify(events).save(ImmutableList.of());
        verify(events).keep(id.toString(), ImmutableList.of());
        verifyNoInteractions(links, history);
    }

    @Test
    void aWrongScopeRejectsTheWholeBatchBeforeSavingAnything()
    {
        DecisionEvent valid = new DecisionEvent(PULL, WORKSPACE, Optional.empty(), Optional.empty(), "comment", "Title", "Comment", "Ready?", NOW);
        DecisionEvent wrong = new DecisionEvent(PULL, Optional.of("other"), Optional.empty(), Optional.empty(), "comment", "Title", "Comment", "Ready?", NOW);
        DecisionEvent privateTask = new DecisionEvent(ACCOUNT_PULL, Optional.empty(), Optional.of(TaskId.random().toString()), Optional.empty(),
                "result", "Task", "Result", "", NOW);

        assertThatThrownBy(() -> timelines.record(ImmutableList.of(valid, wrong))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> timelines.record(ImmutableList.of(privateTask))).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(events);
    }

    private static PullRequest openPull()
    {
        PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pull.repo()).thenReturn("Owner/Repo");
        when(pull.number()).thenReturn(42);
        when(pull.state()).thenReturn("open");
        return pull;
    }
}
