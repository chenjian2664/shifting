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
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.agent.RelatedWorkspaceWork;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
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
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Queue;
import java.util.Set;
import java.util.stream.Stream;

import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.WORKS_ON;
import static java.util.Objects.requireNonNull;

/**
 * What the user's work came from: what a start carried, and what that came from in turn, back to the first. A start from an issue, a ticket, a
 * work item, a pull request or a task that split it off is read from where that start is kept. One from a Slack message, an email, an ended task
 * or a pull request that has ended, a ticket made from an answer, a web page that was attached, and a pull request that goes on from another have
 * a saved link.
 *
 * <p>So has an issue or a ticket that an agent made for later work, but that work is not another round of the maker's: it takes over neither what
 * the maker was asked nor where that came from, and is only told in which task the thing was made.
 */
@Component
public class WorkOrigins
{
    private static final Logger log = LoggerFactory.getLogger(WorkOrigins.class);
    // Longer than any real walk; it only bounds the reads.
    private static final int STEPS = 20;
    private static final int TITLE = 200;

    private final WorkLinkStore links;
    private final AgentTaskStore tasks;
    private final IssueDevelopmentStore issues;
    private final JiraIssueTaskStore tickets;
    private final WorkItemStore workItems;
    private final TaskPullRequestOwnership ownership;
    private final RelatedWorkspaceWork splits;

    public WorkOrigins(WorkLinkStore links, AgentTaskStore tasks, IssueDevelopmentStore issues, JiraIssueTaskStore tickets, WorkItemStore workItems,
            TaskPullRequestOwnership ownership, RelatedWorkspaceWork splits)
    {
        this.links = requireNonNull(links, "links is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.issues = requireNonNull(issues, "issues is null");
        this.tickets = requireNonNull(tickets, "tickets is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.splits = requireNonNull(splits, "splits is null");
    }

    /**
     * What the thing with this key came from, nearest first, each once; empty when nothing was saved, as for work that began with the user's words.
     *
     * @param known the key of what the reader has already, which is neither listed nor followed
     */
    public List<WorkLink> of(String key, Optional<String> known)
    {
        ImmutableList.Builder<WorkLink> found = ImmutableList.builder();
        Set<String> seen = new HashSet<>();
        known.ifPresent(seen::add);
        seen.add(key);
        Queue<String> open = new ArrayDeque<>(ImmutableList.of(key));
        for (int step = 0; step < STEPS && !open.isEmpty(); step++) {
            direct(open.remove()).filter(link -> kept(link.to()) && seen.add(link.to())).forEach(link -> {
                found.add(link);
                open.add(link.to());
            });
        }
        return found.build();
    }

    /**
     * Saves in which task an agent made an issue or a ticket. That is there by now, so a failure here is not the caller's.
     *
     * @param key that of the issue or the ticket
     */
    public void made(String taskId, String key, Instant at)
    {
        try {
            tasks.find(TaskId.valueOf(taskId)).ifPresent(task -> links.save(new WorkLink(key, CAME_FROM, WorkLink.task(taskId), task.workspaceId().orElseThrow(), at,
                    WorkLink.taskTitle(clip(task.title(), TITLE)), Optional.empty())));
        }
        catch (RuntimeException failure) {
            log.warn("The task {} is not saved as the maker of {}", taskId, key, failure);
        }
    }

    /** The task in which an agent made this issue or ticket for later work, or wrote the work item that was published as it. */
    public Optional<WorkLink> madeIn(String key)
    {
        return !isTracked(key) ? Optional.empty() : Stream.concat(Stream.of(key), workItems.findByIdentity(key).stream().map(item -> WorkLink.work(item.id())))
                .flatMap(from -> links.from(from).stream()).filter(link -> link.kind() == CAME_FROM && WorkLink.taskId(link.to()).isPresent() && kept(link.to()))
                // What of() goes through is told there.
                .filter(link -> !link.from().equals(key) || madeForLater(link)).findFirst();
    }

    private static boolean isTracked(String key)
    {
        return key.startsWith("ISSUE:") || key.startsWith("JIRA:");
    }

    /** One that was made from the answer to a question in Slack goes on from that. */
    private boolean madeForLater(WorkLink link)
    {
        return WorkLink.taskId(link.to()).isPresent() && links.from(link.to()).stream().noneMatch(start -> start.kind() == CAME_FROM && WorkLink.isSlack(start.to()));
    }

    /**
     * Whether an open task belongs to an issue, a ticket or a work item, also one that it was tied to later. What such a task did is published
     * by Shifting alone.
     */
    public boolean bound(String taskId)
    {
        return tasks.find(TaskId.valueOf(taskId)).filter(task -> task.interactive() && task.state() == TaskState.OPEN && task.worktreeRemovedAt().isEmpty())
                .flatMap(AgentTask::workspaceId)
                .filter(workspace -> Stream.of(issues.findByTaskId(taskId).map(IssueTask::workspaceId), tickets.findByTaskId(taskId).map(JiraIssueTask::workspaceId),
                        workItems.findByIdentity(WorkLink.task(taskId)).map(WorkItem::workspaceId)).anyMatch(Optional.of(workspace)::equals))
                .isPresent();
    }

    /** Saves what the task came from for the time after it: a start from an issue, a ticket or a work item is kept with the task and goes with it. */
    public void keep(AgentTask task)
    {
        direct(WorkLink.task(task.id().toString())).forEach(links::save);
    }

    /** Whether this names a task that was deleted, so nothing opens it any more. */
    boolean deleted(String name)
    {
        return AgendaRefs.kind(name) == AgendaRefs.Kind.TASK && deletedTask(AgendaRefs.id(name));
    }

    private boolean deletedTask(String id)
    {
        return tasks.find(TaskId.valueOf(id)).isEmpty();
    }

    /** A deleted task leaves the line, unless it had a pull request: then it is still known what it came from. */
    private boolean kept(String key)
    {
        return WorkLink.taskId(key).filter(this::deletedTask).isEmpty() || links.from(key).stream().anyMatch(link -> link.kind() == WORKS_ON);
    }

    /** What a start button carried comes before what the user attached to it. */
    private Stream<WorkLink> direct(String key)
    {
        Stream<WorkLink> saved = links.from(key).stream().filter(link -> link.kind() == CAME_FROM && !(isTracked(key) && madeForLater(link)));
        return Stream.concat(WorkLink.taskId(key).flatMap(id -> tasks.find(TaskId.valueOf(id))).stream()
                .flatMap(task -> task.interactive() ? started(task) : owner(task).stream()), saved);
    }

    /** A repair works in the checkout of the task it is for. */
    private Optional<WorkLink> owner(AgentTask task)
    {
        return task.taskWorktree().map(TaskWorktree::taskId).filter(id -> !id.equals(task.id())).flatMap(tasks::find)
                .map(other -> link(task, WorkLink.task(other.id().toString()), WorkLink.taskTitle(other.title()), Optional.empty()));
    }

    /** The start as its own table keeps it. An issue or a ticket also has a work item, which is the same start. */
    private Stream<WorkLink> started(AgentTask task)
    {
        String id = task.id().toString();
        Optional<WorkLink> item = issues.findByTaskId(id).map(start -> issue(task, start.source()))
                .or(() -> tickets.findByTaskId(id).map(start -> ticket(task, start.source())))
                .or(() -> workItems.findByIdentity(WorkLink.task(id)).filter(work -> carried(work, task))
                        .map(work -> link(task, WorkLink.work(work.id()), work.title(), Optional.empty())));
        return Stream.of(item, ownership.startedFrom(task), split(task)).flatMap(Optional::stream);
    }

    /** A start saves the task on its work item as of the task's own creation; a task that is linked by hand or put in an Epic is saved later. */
    private static boolean carried(WorkItem work, AgentTask task)
    {
        return work.links().stream().map(WorkItemLink::reference)
                .anyMatch(link -> link.kind() == GoalItemKind.TASK && link.key().equals(task.id().toString()) && !link.addedAt().isAfter(task.createdAt()));
    }

    private static WorkLink issue(AgentTask task, HostedIssueSource issue)
    {
        return link(task, WorkItemLink.issueIdentity(issue.host(), issue.issueId()), issue.repo() + "#" + issue.number() + " " + issue.title(), Optional.of(issue.url()));
    }

    private static WorkLink ticket(AgentTask task, JiraIssueSource ticket)
    {
        return link(task, WorkLink.jira(ticket.cloudId(), ticket.issueId()), ticket.key() + " " + ticket.title(), Optional.of(ticket.url()));
    }

    private Optional<WorkLink> split(AgentTask task)
    {
        return splits.sourceTask(task).map(source -> link(task, WorkLink.task(source.id().toString()), WorkLink.taskTitle(source.title()), Optional.empty()));
    }

    private static WorkLink link(AgentTask task, String to, String title, Optional<String> address)
    {
        return new WorkLink(WorkLink.task(task.id().toString()), CAME_FROM, to, task.workspaceId().orElseThrow(), task.createdAt(), clip(title, TITLE), address);
    }
}
