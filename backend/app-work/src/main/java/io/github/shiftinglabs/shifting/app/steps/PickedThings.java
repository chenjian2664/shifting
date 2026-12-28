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
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.agent.IssueDevelopmentService;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.UserWords;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Optional;
import java.util.regex.Matcher;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;
import static java.util.Objects.requireNonNullElse;

/** The things that the user picks from a composer's lists, as they are saved. No site is asked for them. */
@Component
class PickedThings
{
    private final JiraService jira;
    private final RepositoryIssueStore issues;
    private final WorkspaceStore workspaces;
    private final WorkItemStore items;
    private final PullRequestStore pullRequests;
    private final PrDetailStore details;
    private final WorkItemService work;
    private final IssueDevelopmentService development;

    /**
     * @param ref as the composer's lists name it
     * @param name what people call it, such as "DEMO-7"
     * @param said the comments on it that are saved
     */
    record Thing(String ref, String name, String title, String text, List<String> said)
    {
        Thing
        {
            requireNonNull(ref, "ref is null");
            requireNonNull(name, "name is null");
            requireNonNull(title, "title is null");
            requireNonNull(text, "text is null");
            said = ImmutableList.copyOf(said);
        }
    }

    PickedThings(JiraService jira, RepositoryIssueStore issues, WorkspaceStore workspaces, WorkItemStore items, PullRequestStore pullRequests, PrDetailStore details,
            WorkItemService work, IssueDevelopmentService development)
    {
        this.jira = requireNonNull(jira, "jira is null");
        this.issues = requireNonNull(issues, "issues is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.items = requireNonNull(items, "items is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.details = requireNonNull(details, "details is null");
        this.work = requireNonNull(work, "work is null");
        this.development = requireNonNull(development, "development is null");
    }

    /** The ref of a pick as a message has it. */
    static String ref(String pick)
    {
        Matcher picked = UserWords.PICK.matcher(pick);
        checkArgument(picked.matches(), "This is no picked thing");
        return picked.group(2);
    }

    /** Whether a task can deliver it. Another pull request is only read. */
    static boolean isWork(String ref)
    {
        return switch (AgendaRefs.kind(ref)) {
            case JIRA, ISSUE, WORK -> true;
            default -> false;
        };
    }

    /** What is saved of it; empty once it is gone. */
    Optional<Thing> find(String ref)
    {
        return switch (AgendaRefs.kind(ref)) {
            case JIRA -> ticket(ref).map(ticket -> new Thing(ref, ticket.key(), ticket.title(), ticket.body(),
                    ticket.comments().stream().map(PickedThings::said).collect(toImmutableList())));
            case ISSUE -> issue(ref).map(issue -> new Thing(ref, "#" + issue.number(), issue.title(), issue.body(), ImmutableList.of()));
            case WORK -> items.find(AgendaRefs.id(ref)).map(item -> new Thing(ref, item.title(), item.title(), item.acceptanceCriteria(), ImmutableList.of()));
            case PR -> AgendaRefs.numbered(ref).flatMap(number -> pullRequests.findIdByRepoAndNumber(number.repo(), number.number())).flatMap(pullRequests::findById)
                    .map(pull -> new Thing(ref, "#" + pull.number(), pull.title(),
                            details.find(pull.id()).map(detail -> requireNonNullElse(detail.raw().body(), "")).orElse(""), ImmutableList.of()));
            default -> Optional.empty();
        };
    }

    /**
     * Makes the new task the work on what it delivers, as a start from the page of that does. A task is the work of one thing, so one that has its own stays
     * there.
     *
     * @throws RuntimeException when that is gone or closed, or another task is at work on it
     */
    void deliver(AgentTask task, String ref, String instructions)
    {
        String taskId = task.id().toString();
        if (work.forTask(taskId).isPresent()) {
            return;
        }
        Optional<WorkItem> item = Optional.of(ref).filter(name -> AgendaRefs.kind(name) == AgendaRefs.Kind.WORK).flatMap(name -> items.find(AgendaRefs.id(name)));
        // Work that stands for an issue or a ticket is started as that.
        Optional<WorkItemLink> source = item.flatMap(WorkItemService::source);
        Optional<JiraIssueSource> ticket = ticket(ref).map(PickedThings::source).or(() -> source.flatMap(WorkItemLink::jiraSource));
        Optional<HostedIssueSource> issue = issue(ref).or(() -> source.flatMap(WorkItemLink::issueSource));
        if (ticket.isPresent()) {
            development.assignTask(task, ticket.orElseThrow(), instructions);
        }
        else if (issue.isPresent()) {
            development.assignTask(task, issue.orElseThrow(), instructions);
        }
        else {
            WorkItem own = item.orElseThrow(() -> new IllegalArgumentException("What the task delivers is gone"));
            work.link(own.workspaceId(), own.id(), own.revision(), GoalItemKind.TASK, taskId);
        }
    }

    private static JiraIssueSource source(JiraIssue ticket)
    {
        return new JiraIssueSource(ticket.connectionId(), ticket.cloudId(), ticket.id(), ticket.key(), ticket.url(), ticket.title(), ticket.body(), ticket.updatedAt());
    }

    private Optional<JiraIssue> ticket(String ref)
    {
        String id = AgendaRefs.id(ref);
        int split = id.lastIndexOf(':');
        return AgendaRefs.kind(ref) != AgendaRefs.Kind.JIRA || split < 0 ? Optional.empty() : jira.cachedIssue(id.substring(0, split), id.substring(split + 1));
    }

    private Optional<HostedIssueSource> issue(String ref)
    {
        return Optional.of(ref).filter(name -> AgendaRefs.kind(name) == AgendaRefs.Kind.ISSUE).flatMap(AgendaRefs::numbered)
                .flatMap(number -> AgendaRefs.issueWorkspace(number, workspaces).flatMap(workspace -> issues.find(workspaces, workspace, number.number())
                .map(issue -> new HostedIssueSource(workspace.issueHost(), issue.id(), workspace.monitoredRepository().fullName(), issue.number(), issue.htmlUrl(), issue.title(),
                        issue.body(), issue.updatedAt()))));
    }

    private static String said(JiraDtos.Comment comment)
    {
        return comment.author().displayName() + ": " + comment.body();
    }
}
