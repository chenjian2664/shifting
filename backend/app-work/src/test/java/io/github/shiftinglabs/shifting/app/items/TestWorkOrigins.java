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
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.RelatedWorkspaceWork;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.IssueTask;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueTask;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.IssueDevelopmentStore;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.junit.jupiter.api.Test;

import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.WORKS_ON;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TestWorkOrigins
{
    private static final Instant NOW = Instant.parse("2026-12-23T09:00:00Z");
    private static final String TICKET = WorkLink.jira("cloud", "10042");

    private final WorkLinkStore links = mock(WorkLinkStore.class);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final IssueDevelopmentStore issues = mock(IssueDevelopmentStore.class);
    private final JiraIssueTaskStore tickets = mock(JiraIssueTaskStore.class);
    private final WorkItemStore workItems = mock(WorkItemStore.class);
    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final RelatedWorkspaceWork splits = mock(RelatedWorkspaceWork.class);
    private final WorkOrigins origins = new WorkOrigins(links, tasks, issues, tickets, workItems, ownership, splits);

    @Test
    void goesFromAFixBackToTheTicketTheQuestionAndTheSlackMessage()
    {
        AgentTask question = task("Why do uploads fail?");
        AgentTask fix = task("Raise the limit");
        when(tickets.findByTaskId(fix.id().toString())).thenReturn(Optional.of(new JiraIssueTask(fix.id().toString(), "ws1", new JiraIssueSource("connection", "cloud", "10042",
                "DEMO-7", "https://demo.atlassian.net/browse/DEMO-7", "Uploads fail over 10 MB", "", NOW), "Implement DEMO-7", NOW)));
        when(links.from(TICKET)).thenReturn(ImmutableList.of(link(TICKET, WorkLink.task(question.id().toString()), "task “Why do uploads fail?”")));
        String card = WorkLink.slack("slack:C1:1");
        when(links.from(WorkLink.task(question.id().toString()))).thenReturn(ImmutableList.of(link(WorkLink.task(question.id().toString()), card, "Slack, #support")));

        assertThat(origins.of(WorkLink.task(fix.id().toString()), Optional.empty())).extracting(WorkLink::title)
                .containsExactly("DEMO-7 Uploads fail over 10 MB", "task “Why do uploads fail?”", "Slack, #support");
        assertThat(origins.madeIn(TICKET)).as("that ticket goes on from the question").isEmpty();
    }

    @Test
    void workOnWhatAnAgentMadeForLaterIsNoOtherRoundOfTheTaskThatMadeIt()
    {
        AgentTask maker = task("Raise the limit");
        String made = WorkLink.task(maker.id().toString());
        String issue = "ISSUE:github.com:7031";
        String later = WorkLink.task(TaskId.random().toString());
        when(links.from(later)).thenReturn(ImmutableList.of(link(later, issue, "owner/repo#31 Name the limit")));
        when(links.from(made)).thenReturn(ImmutableList.of(link(made, TICKET, "DEMO-7 Uploads fail over 10 MB")));

        origins.made(maker.id().toString(), issue, NOW);
        WorkLink saved = link(issue, made, "task “Raise the limit”");
        verify(links).save(saved);
        when(links.from(issue)).thenReturn(ImmutableList.of(saved));

        assertThat(origins.of(later, Optional.empty())).extracting(WorkLink::to).containsExactly(issue);
        assertThat(origins.of(issue, Optional.empty())).isEmpty();
        assertThat(origins.madeIn(issue)).contains(saved);

        // An agent's work item says it too, once it is published.
        when(links.from(issue)).thenReturn(ImmutableList.of());
        when(workItems.findByIdentity(issue)).thenReturn(Optional.of(item(maker, NOW)));
        WorkLink written = link("WORK:upload-limits", made, "task “Raise the limit”");
        when(links.from("WORK:upload-limits")).thenReturn(ImmutableList.of(written));
        assertThat(origins.madeIn(issue)).contains(written);

        // Also when that answered a question in Slack, since nothing goes on from a work item that was published.
        when(links.from(made)).thenReturn(ImmutableList.of(link(made, WorkLink.slack("slack:C1:1"), "Slack, #support")));
        assertThat(origins.of(issue, Optional.empty())).isEmpty();
        assertThat(origins.madeIn(issue)).contains(written);

        // Of a deleted one that left no pull request nothing is there to open.
        when(tasks.find(maker.id())).thenReturn(Optional.empty());
        assertThat(origins.madeIn(issue)).isEmpty();
    }

    @Test
    void aMakerThatIsGoneOrCannotBeSavedChangesNothing()
    {
        origins.made(TaskId.random().toString(), "ISSUE:github.com:7031", NOW);
        verify(links, never()).save(any());

        doThrow(new IllegalStateException("The database is locked")).when(links).save(any());
        origins.made(task("Raise the limit").id().toString(), "ISSUE:github.com:7031", NOW);
        verify(links).save(any());
    }

    @Test
    void neitherLoopsNorGoesThroughWhatTheReaderHas()
    {
        AgentTask task = task("Address the review");
        String key = WorkLink.task(task.id().toString());
        String pull = WorkLink.pullRequest(42, 7);
        String replaced = WorkLink.pullRequest(42, 3);
        when(ownership.startedFrom(task)).thenReturn(Optional.of(link(key, pull, "owner/repo#7 Raise the limit")));
        when(links.from(pull)).thenReturn(ImmutableList.of(link(pull, replaced, "owner/repo#3 Raise the limit")));
        // What a task made is not what it came from.
        when(links.from(key)).thenReturn(ImmutableList.of(new WorkLink(key, WORKS_ON, WorkLink.pullRequest(42, 9), "ws1", NOW, "owner/repo#9 Raise it more", Optional.empty())));
        when(links.from(replaced)).thenReturn(ImmutableList.of(link(replaced, key, "task “Address the review”")));

        assertThat(origins.of(key, Optional.empty())).extracting(WorkLink::to).containsExactly(pull, replaced);
        // The history of the pull request itself does not list it as what its task started from.
        assertThat(origins.of(key, Optional.of(pull))).isEmpty();
        assertThat(origins.of(pull, Optional.empty())).extracting(WorkLink::to).containsExactly(replaced, key);
    }

    @Test
    void readsAStartFromAnIssueAndFromAnotherTaskWhereTheyAreKept()
    {
        AgentTask parent = task("Move the parser");
        AgentTask split = task("Fix the lexer first");
        String id = split.id().toString();
        when(issues.findByTaskId(id)).thenReturn(Optional.of(new IssueTask(id, "ws1", new HostedIssueSource("github.com", 7001, "owner/repo", 31,
                "https://github.com/owner/repo/issues/31", "Blank error on\na large upload", "", NOW), Optional.empty(), NOW)));
        when(splits.sourceTask(split)).thenReturn(Optional.of(parent));

        assertThat(origins.of(WorkLink.task(id), Optional.empty())).extracting(WorkLink::title, WorkLink::at)
                .containsExactly(tuple("owner/repo#31 Blank error on a large upload", NOW),
                        tuple("task “Move the parser”", NOW));
        assertThat(origins.of(WorkLink.task(parent.id().toString()), Optional.empty())).isEmpty();
        assertThat(origins.of(WorkLink.task(TaskId.random().toString()), Optional.empty())).isEmpty();
    }

    @Test
    void aWorkItemCountsOnlyWhenTheTaskWasStartedFromIt()
    {
        AgentTask task = task("Raise the limit");
        String key = WorkLink.task(task.id().toString());
        when(workItems.findByIdentity(key)).thenReturn(Optional.of(item(task, task.createdAt())));
        assertThat(origins.of(key, Optional.empty())).extracting(WorkLink::to, WorkLink::title).containsExactly(tuple("WORK:upload-limits", "Upload limits"));

        // The user linked the task to the item, or put it in an Epic, once it was at work.
        when(workItems.findByIdentity(key)).thenReturn(Optional.of(item(task, task.createdAt().plusSeconds(600))));
        assertThat(origins.of(key, Optional.empty())).isEmpty();
    }

    @Test
    void aRepairCameFromTheTaskWhoseCheckoutItWorksIn()
    {
        AgentTask developer = task("Raise the limit");
        TaskId id = TaskId.random();
        when(tasks.find(id)).thenReturn(Optional.of(created(id, false, "Repair the checks", TitleSource.USER, AgentLaneId.CODEX_CLI, new TaskWorktree(developer.id(), "ws1",
                new RepositoryIdentity("owner", "repo"), Path.of("/tmp", developer.id().toString()), "shifting/task/" + developer.id(), "a".repeat(40)),
                AgentTaskDefaults.forPermission(AgentPermissionPolicy.CI_AUTOFIX), NOW)));
        when(tickets.findByTaskId(developer.id().toString())).thenReturn(Optional.of(new JiraIssueTask(developer.id().toString(), "ws1", new JiraIssueSource("connection", "cloud",
                "10042", "DEMO-7", "https://demo.atlassian.net/browse/DEMO-7", "Uploads fail over 10 MB", "", NOW), "Implement DEMO-7", NOW)));

        assertThat(origins.of(WorkLink.task(id.toString()), Optional.empty())).extracting(WorkLink::title)
                .containsExactly("task “Raise the limit”", "DEMO-7 Uploads fail over 10 MB");
        // Its own turns cannot publish anyway.
        assertThat(origins.bound(id.toString())).isFalse();
    }

    @Test
    void anOpenTaskOfAnIssueATicketOrAWorkItemIsBoundToIt()
    {
        AgentTask task = task("Raise the limit");
        String id = task.id().toString();
        assertThat(origins.bound(id)).isFalse();
        // Tied to it later, by hand.
        when(workItems.findByIdentity(WorkLink.task(id))).thenReturn(Optional.of(item(task, NOW.plusSeconds(600))));
        assertThat(origins.bound(id)).isTrue();
        when(workItems.findByIdentity(WorkLink.task(id))).thenReturn(Optional.empty());
        when(issues.findByTaskId(id)).thenReturn(Optional.of(new IssueTask(id, "ws1", new HostedIssueSource("github.com", 7001, "owner/repo", 31,
                "https://github.com/owner/repo/issues/31", "Blank error", "", NOW), Optional.empty(), NOW)));
        assertThat(origins.bound(id)).isTrue();
        when(issues.findByTaskId(id)).thenReturn(Optional.of(new IssueTask(id, "another", new HostedIssueSource("github.com", 7001, "owner/repo", 31,
                "https://github.com/owner/repo/issues/31", "Blank error", "", NOW), Optional.empty(), NOW)));
        assertThat(origins.bound(id)).isFalse();
        assertThat(origins.bound(TaskId.random().toString())).isFalse();
    }

    @Test
    void aDeletedTaskEndsTheLine()
    {
        String key = WorkLink.task(task("Raise the limit").id().toString());
        String deleted = WorkLink.task(TaskId.random().toString());
        when(links.from(key)).thenReturn(ImmutableList.of(link(key, deleted, "task “Why do uploads fail?”")));
        when(links.from(deleted)).thenReturn(ImmutableList.of(link(deleted, WorkLink.slack("slack:C1:1"), "Slack, #support")));

        assertThat(origins.of(key, Optional.empty())).isEmpty();
    }

    @Test
    void theLineGoesOnThroughADeletedTaskThatHadAPullRequest()
    {
        String key = WorkLink.task(task("Limit by plan").id().toString());
        String gone = TaskId.random().toString();
        String deleted = WorkLink.task(gone);
        when(links.from(key)).thenReturn(ImmutableList.of(link(key, deleted, "task “Raise the limit”")));
        when(links.from(deleted)).thenReturn(ImmutableList.of(link(deleted, TICKET, "DEMO-7 Uploads fail over 10 MB"),
                new WorkLink(deleted, WORKS_ON, WorkLink.pullRequest(42, 7), "ws1", NOW, "owner/repo#7 Raise the limit", Optional.empty())));

        assertThat(origins.of(key, Optional.empty())).extracting(WorkLink::to).containsExactly(deleted, TICKET);
        assertThat(origins.of(deleted, Optional.empty())).extracting(WorkLink::to).containsExactly(TICKET);
        assertThat(origins.deleted("task:" + gone)).isTrue();
        assertThat(origins.deleted("task:" + WorkLink.taskId(key).orElseThrow())).isFalse();
        assertThat(origins.deleted("DEMO-7")).isFalse();
    }

    @Test
    void savesAStartThatIsKeptWithTheTask()
    {
        AgentTask fix = task("Raise the limit");
        String key = WorkLink.task(fix.id().toString());
        when(tickets.findByTaskId(fix.id().toString())).thenReturn(Optional.of(new JiraIssueTask(fix.id().toString(), "ws1", new JiraIssueSource("connection", "cloud", "10042",
                "DEMO-7", "https://demo.atlassian.net/browse/DEMO-7", "Uploads fail over 10 MB", "", NOW), "Implement DEMO-7", NOW)));
        // What that came from has links of its own.
        when(links.from(TICKET)).thenReturn(ImmutableList.of(link(TICKET, WorkLink.slack("slack:C1:1"), "Slack, #support")));

        origins.keep(fix);

        verify(links).save(new WorkLink(key, CAME_FROM, TICKET, "ws1", NOW, "DEMO-7 Uploads fail over 10 MB", Optional.of("https://demo.atlassian.net/browse/DEMO-7")));
        verify(links, times(1)).save(any());
    }

    private static WorkItem item(AgentTask task, Instant linked)
    {
        GoalItem reference = new GoalItem(GoalItemKind.TASK, task.id().toString(), "Task", task.title(), linked);
        return new WorkItem("upload-limits", "ws1", "Upload limits", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY, WorkItem.State.WORKING, 1,
                ImmutableList.of(new WorkItemLink(WorkLink.task(task.id().toString()), reference)), ImmutableList.of(), NOW.minusSeconds(600), NOW, WorkItem.Priority.NORMAL,
                ImmutableList.of(), Optional.empty(), 0, ImmutableList.of(), Optional.empty());
    }

    private static WorkLink link(String from, String to, String title)
    {
        return new WorkLink(from, CAME_FROM, to, "ws1", NOW, title, Optional.empty());
    }

    private AgentTask task(String title)
    {
        AgentTask task = created(TaskId.random(), Optional.of("ws1"), true, title, AgentLaneId.CODEX_CLI, new RepositoryIdentity("owner", "repo"), Path.of("/tmp/task"),
                AgentPermissionPolicy.AUTO, NOW);
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        return task;
    }
}
