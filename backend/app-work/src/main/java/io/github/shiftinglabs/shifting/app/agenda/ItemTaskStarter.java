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
package io.github.shiftinglabs.shifting.app.agenda;

import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.AgentProviderStatus;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs.Kind;
import io.github.shiftinglabs.shifting.app.agent.InteractiveAgentTaskStarter;
import io.github.shiftinglabs.shifting.app.agent.InteractiveTaskStart;
import io.github.shiftinglabs.shifting.app.agent.IssueDevelopmentService;
import io.github.shiftinglabs.shifting.app.agent.IssueSourceInput;
import io.github.shiftinglabs.shifting.app.agent.JiraSourceInput;
import io.github.shiftinglabs.shifting.app.agent.TaskFile;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelSetting;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelType;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.service.settings.ModelSettingsService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssue;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink.PullRequestUpdates;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssueLocks;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Function;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.untyped;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static java.util.Objects.requireNonNull;

/**
 * Starts a task for a work item, an issue or a Jira ticket the way the item's own Start button does: with the item's own first message,
 * the repository's development model unless another agent is named, and the user's saved automation. An issue or a ticket that already
 * has a task keeps it, and the start returns that task, until its work is over; then the start makes the next one.
 */
@Component
public class ItemTaskStarter
{
    /** The kinds of ref a task starts from. */
    public static final Set<Kind> SOURCES = ImmutableSet.of(Kind.WORK, Kind.ISSUE, Kind.JIRA);
    // Twins of the composer's own first messages, in WorkItemsScreen.tsx and AgentTasksView.tsx; change them together.
    private static final String WORK_ITEM_START = "Develop this work item: %s\n\nDeliver only this work item.";
    private static final String ISSUE_START = "Implement %s";
    private static final String JIRA_START = "Implement %s: %s";
    private static final int TITLE = 200;

    private final InteractiveAgentTaskStarter starter;
    private final ModelSettingsService models;
    private final AppSettingsService settings;
    private final WorkspaceStore workspaces;
    private final WorkItemStore workItems;
    private final RepositoryIssueStore issues;
    private final JiraService jira;
    private final WorkItemService work;
    private final IssueDevelopmentService development;

    /** The tickets that the latest starts gave their repository, by their tasks, for one that the user stops. */
    private final Cache<TaskId, Assigned> assigned = CacheBuilder.newBuilder().maximumSize(100).build();

    private record Assigned(String cloudId, String issueId, String workspaceId) {}

    public ItemTaskStarter(
            InteractiveAgentTaskStarter starter,
            ModelSettingsService models,
            AppSettingsService settings,
            WorkspaceStore workspaces,
            WorkItemStore workItems,
            RepositoryIssueStore issues,
            JiraService jira,
            WorkItemService work,
            IssueDevelopmentService development)
    {
        this.starter = requireNonNull(starter, "starter is null");
        this.models = requireNonNull(models, "models is null");
        this.settings = requireNonNull(settings, "settings is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
        this.issues = requireNonNull(issues, "issues is null");
        this.jira = requireNonNull(jira, "jira is null");
        this.work = requireNonNull(work, "work is null");
        this.development = requireNonNull(development, "development is null");
    }

    /** Where a new task starts, with what first message, from which source and with which files, which the message names. */
    public record Start(String workspaceId, SentWords message, Optional<IssueSourceInput> issue, Optional<JiraSourceInput> jira, Optional<String> workItemId,
            List<TaskFile> files)
    {
        public Start
        {
            requireNonNull(workspaceId, "workspaceId is null");
            requireNonNull(message, "message is null");
            requireNonNull(issue, "issue is null");
            requireNonNull(jira, "jira is null");
            requireNonNull(workItemId, "workItemId is null");
            files = ImmutableList.copyOf(files);
        }

        public Start(String workspaceId, SentWords message, Optional<IssueSourceInput> issue, Optional<JiraSourceInput> jira, Optional<String> workItemId)
        {
            this(workspaceId, message, issue, jira, workItemId, ImmutableList.of());
        }

        /** The task of its issue or ticket that it comes after; empty when there was none, or when that one goes on. */
        public Optional<String> replaces()
        {
            return issue.flatMap(IssueSourceInput::replaces).or(() -> jira.flatMap(JiraSourceInput::replaces));
        }

        /** The same start, source and links with {@code text} as its first message. */
        public Start saying(SentWords text)
        {
            return new Start(workspaceId, text, issue, jira, workItemId, files);
        }

        /** The same start with {@code files}, which go into the task's folder before its first turn. */
        public Start with(List<TaskFile> files)
        {
            return new Start(workspaceId, message, issue, jira, workItemId, files);
        }
    }

    /**
     * What a start began.
     *
     * @param task the task, or the one the item already had
     * @param fresh whether the start made the task rather than finding the item's own
     * @param agent the agent's name with the model it runs
     * @param automation what the task does on its own once a turn ends
     */
    public record Started(AgentTask task, boolean fresh, String agent, DevelopmentAutomation automation) {}

    /** The item's own first message, as its Start button sends it. */
    public Start item(String ref)
    {
        return item(ref, Optional.empty());
    }

    /** {@link #item(String)}, with a Jira ticket that has no repository yet assigned to {@code workspaceId} first. */
    public Start item(String ref, Optional<String> workspaceId)
    {
        return switch (AgendaRefs.kind(ref)) {
            case WORK -> {
                WorkItem item = workItems.find(AgendaRefs.id(ref)).orElseThrow(() -> new IllegalArgumentException("That work item is gone"));
                yield new Start(item.workspaceId(), untyped(WORK_ITEM_START.formatted(item.title())), Optional.empty(), Optional.empty(), Optional.of(item.id()));
            }
            case ISSUE -> {
                AgendaRefs.Numbered numbered = AgendaRefs.numbered(ref).orElseThrow(() -> new IllegalArgumentException("That issue ref is not valid"));
                Workspace workspace = AgendaRefs.issueWorkspace(numbered, workspaces).orElseThrow(() -> new IllegalArgumentException("That issue's repository is not watched"));
                RepositoryIssue issue = issues.find(workspaces, workspace, numbered.number())
                        .orElseThrow(() -> new IllegalArgumentException("That issue is not loaded; refresh its repository's issues on the Mac"));
                yield new Start(workspace.id(), untyped(ISSUE_START.formatted(issue.title())), Optional.of(new IssueSourceInput(issue.id(), issue.number(), issue.updatedAt(),
                        before(workspace.id(), issue))), Optional.empty(), Optional.empty());
            }
            case JIRA -> {
                JiraIssue ticket = ticket(ref);
                Optional<String> assigned = ticket.workspace().map(link -> link.id());
                if (assigned.isEmpty() && workspaceId.isPresent()) {
                    jira.assignWorkspace(ticket.connectionId(), ticket.cloudId(), ticket.id(), workspaceId.orElseThrow());
                    assigned = workspaceId;
                }
                String workspace = assigned.orElseThrow(() -> new IllegalArgumentException("Assign that ticket to a repository on the Mac first"));
                checkArgument(workspaceId.map(workspace::equals).orElse(true), "That ticket belongs to another repository");
                yield new Start(workspace, untyped(JIRA_START.formatted(ticket.key(), ticket.title())), Optional.empty(), Optional.of(new JiraSourceInput(ticket.connectionId(),
                        ticket.cloudId(), ticket.id(), ticket.key(), ticket.title(), ticket.body(), ticket.updatedAt(), before(ticket))), Optional.empty());
            }
            default -> throw new IllegalArgumentException("A task starts from a work, issue or jira ref");
        };
    }

    /**
     * What a task on the user's own words is about, as the link to save before its start. The item is not started by it, so it keeps its state and
     * still offers its own start. Empty for what is no item, is gone, or opens only elsewhere: work in its own repository, and an issue on its host.
     */
    public Optional<WorkLink> origin(TaskId task, String workspaceId, String ref, Instant at)
    {
        String from = WorkLink.task(task.toString());
        return switch (AgendaRefs.kind(ref)) {
            case WORK -> workItems.find(AgendaRefs.id(ref)).filter(item -> item.workspaceId().equals(workspaceId))
                    .map(item -> new WorkLink(from, CAME_FROM, WorkLink.work(item.id()), workspaceId, at, clip(item.title(), TITLE), Optional.empty()));
            case ISSUE -> AgendaRefs.numbered(ref).flatMap(numbered -> AgendaRefs.issueWorkspace(numbered, workspaces)
                    .filter(workspace -> workspaces.findById(workspaceId).filter(own -> own.server().equals(workspace.server())).isPresent())
                    .map(workspace -> issue(from, workspaceId, workspace, numbered.number(), at)));
            case JIRA -> {
                JiraIssue ticket = ticket(ref);
                yield Optional.of(new WorkLink(from, CAME_FROM, WorkLink.jira(ticket.cloudId(), ticket.id()), workspaceId, at, clip(ticket.key() + " " + ticket.title(), TITLE),
                        Optional.of(ticket.url())));
            }
            default -> Optional.empty();
        };
    }

    private WorkLink issue(String from, String workspaceId, Workspace workspace, int number, Instant at)
    {
        String name = workspace.monitoredRepository().fullName() + "#" + number;
        String address = workspace.server().provider().issueUrl(workspace.server().webBaseUrl(), workspace.monitoredRepository().fullName(), number).toString();
        // Only open ones are saved. A closed one opens by its address.
        return issues.find(workspaces, workspace, number).map(issue -> new WorkLink(from, CAME_FROM, WorkItemLink.issueIdentity(workspace.issueHost(), issue.id()), workspaceId, at,
                clip(name + " " + issue.title(), TITLE), Optional.of(address))).orElseGet(() -> new WorkLink(from, CAME_FROM, WorkLink.page(address), workspaceId, at, name,
                        Optional.of(address)));
    }

    /** The task of an issue or ticket that its next start comes after: the last one, once its work is over. */
    public Optional<String> before(String ref)
    {
        // A ticket without a repository has no start to read it from yet.
        return AgendaRefs.kind(ref) == Kind.JIRA ? before(ticket(ref)) : item(ref).replaces();
    }

    /** Whether a task that was started on an item is still its own. One that was unlinked from its ticket goes on without it. */
    public boolean has(String ref, TaskId task)
    {
        return AgendaRefs.kind(ref) != Kind.JIRA || ticket(ref).task().filter(link -> link.id().equals(task.toString())).isPresent();
    }

    private Optional<String> before(String workspaceId, RepositoryIssue issue)
    {
        return development.metadata(workspaceId, issue.id()).developmentTask().filter(IssueDevelopmentService.TaskLink::ended).map(IssueDevelopmentService.TaskLink::taskId);
    }

    private static Optional<String> before(JiraIssue ticket)
    {
        return ticket.task().filter(JiraDtos.TaskLink::ended).map(JiraDtos.TaskLink::id);
    }

    /** Puts the work that a task was started for back as it stood, when the start was stopped and its task goes. */
    public void takeBack(TaskId taskId)
    {
        work.takeBack(taskId.toString());
    }

    /** Takes back the repository that a stopped start gave its ticket. Its task is gone by now, or was never saved. */
    public void releaseTicket(TaskId taskId)
    {
        Optional.ofNullable(assigned.asMap().remove(taskId)).ifPresent(ticket -> jira.releaseWorkspace(ticket.cloudId(), ticket.issueId(), ticket.workspaceId()));
    }

    /** Whether the work on an issue or ticket is finished, so that only the user's own start opens it again. */
    public boolean finished(String ref)
    {
        return workItems.findByIdentity(options(ref).sourceId()).filter(item -> item.state() == WorkItem.State.DONE).isPresent();
    }

    private JiraIssue ticket(String ref)
    {
        String[] parts = AgendaRefs.id(ref).split(":", 2);
        checkArgument(parts.length == 2, "That Jira ref is not valid");
        return jira.cachedIssue(parts[0], parts[1]).orElseThrow(() -> new IllegalArgumentException("That ticket is not cached; open it on the Mac first"));
    }

    /**
     * What the start dialog can offer without assigning a ticket, preparing a worktree or starting a turn.
     *
     * @param closedWorkspaceIds the watched repositories that the user closed to the site of the ticket, or of the ticket whose Epic the work is in
     */
    public record Options(Kind kind, String sourceId, String label, Optional<String> workspaceId, Optional<Long> revision,
            WorkItem.CompletionRule completionRule, Optional<CloseRule> closeRule, List<String> closedWorkspaceIds) {}

    public Options options(String ref)
    {
        if (AgendaRefs.kind(ref) == Kind.JIRA) {
            JiraIssue ticket = ticket(ref);
            String identity = WorkItemLink.jiraIdentity(ticket.cloudId(), ticket.id());
            Optional<WorkItem> owner = workItems.findByIdentity(identity);
            return options(Kind.JIRA, identity, ticket.key(), ticket.workspace().map(link -> link.id()), owner);
        }
        Start start = item(ref);
        if (start.workItemId().isPresent()) {
            WorkItem item = work.requireItem(start.workspaceId(), start.workItemId().orElseThrow());
            start = workItem(item.workspaceId(), item.id());
            if (start.workItemId().isPresent()) {
                return options(Kind.WORK, item.id(), "Local work item", Optional.of(item.workspaceId()), Optional.of(item));
            }
        }
        if (start.jira().isPresent()) {
            JiraSourceInput ticket = start.jira().orElseThrow();
            return options(AgendaRefs.jira(ticket.cloudId(), ticket.issueId()));
        }
        IssueSourceInput issue = start.issue().orElseThrow();
        Workspace workspace = workspaces.findById(start.workspaceId()).orElseThrow();
        String identity = WorkItemLink.issueIdentity(workspace.issueHost(), issue.issueId());
        return options(Kind.ISSUE, identity, workspace.monitoredRepository().fullName() + "#" + issue.number(), Optional.of(workspace.id()), workItems.findByIdentity(identity));
    }

    private Options options(Kind kind, String identity, String label, Optional<String> assigned, Optional<WorkItem> owner)
    {
        // An issue is as open as its repository, whatever Epic it is in.
        List<String> closed = EpicSources.ticket(identity).or(() -> owner.filter(_ -> kind == Kind.WORK).flatMap(WorkItem::epicId).flatMap(EpicSources::ticket))
                .map(ticket -> workspaces.findAll().stream().map(Workspace::id).filter(id -> !jira.allowedSites(id).test(ticket.cloudId())).collect(toImmutableList()))
                .orElse(ImmutableList.of());
        return new Options(kind, identity, label, assigned.or(() -> owner.map(WorkItem::workspaceId)), owner.map(WorkItem::revision),
                owner.map(WorkItem::completionRule).orElse(WorkItem.CompletionRule.MERGED_DELIVERY), owner.flatMap(WorkItem::closeRule), closed);
    }

    public record ItemSettings(String sourceId, Optional<Long> revision, WorkItem.CompletionRule completionRule,
            Optional<PullRequestUpdates> updates, Optional<CloseRule> closeRule)
    {
        public ItemSettings
        {
            checkText(sourceId, "sourceId");
            requireNonNull(revision, "revision is null");
            requireNonNull(completionRule, "completionRule is null");
            requireNonNull(updates, "updates is null");
            requireNonNull(closeRule, "closeRule is null");
        }
    }

    public record Choice(String workspaceId, String laneId, String model, Optional<String> effort, DevelopmentAutomation automation, ItemSettings itemSettings)
    {
        public Choice
        {
            checkText(workspaceId, "workspaceId");
            checkText(laneId, "laneId");
            checkText(model, "model");
            requireNonNull(effort, "effort is null");
            requireNonNull(automation, "automation is null");
            requireNonNull(itemSettings, "itemSettings is null");
        }
    }

    /** Validate the selected workspace's own catalog before any Jira assignment or transition. */
    private void validate(String ref, Choice choice)
    {
        Options current = options(ref);
        ItemSettings item = choice.itemSettings();
        String workspace = choice.workspaceId();
        checkArgument(current.sourceId().equals(item.sourceId()) && current.revision().equals(item.revision()), "The work changed. Open Start again.");
        checkArgument(current.workspaceId().map(workspace::equals).orElse(true), "This item belongs to another workspace. Open Start again.");
        checkArgument(current.kind() == Kind.WORK ? item.updates().isEmpty() && item.closeRule().isEmpty() : item.updates().isPresent(), "Check the source update options");
        checkArgument(current.kind() == Kind.JIRA || item.closeRule().flatMap(CloseRule::status).isEmpty(), "Only Jira has a workflow status");
        checkArgument(current.kind() == Kind.WORK || current.completionRule() == item.completionRule(), "The completion rule changed. Open Start again.");
        workspaces.findById(workspace).orElseThrow(() -> new IllegalArgumentException("That workspace is no longer watched"));
        models.validateWorkspaceAccess(choice.laneId(), Optional.of(workspace));
        checkArgument(models.get(Optional.of(workspace)).providers().stream().anyMatch(provider -> provider.id().equals(choice.laneId())
                        && (provider.readiness() == AgentProviderStatus.Readiness.READY || provider.readiness() == AgentProviderStatus.Readiness.DEGRADED)
                        && provider.capabilities().permissionPolicies().contains(AgentPermissionPolicy.AUTO)),
                "Choose an available development agent for this workspace");
        models.validateSelection(choice.laneId(), choice.model(), choice.effort(), Optional.empty());
        choice.automation().ciLaneId().ifPresent(lane -> models.validateWorkspaceAccess(lane.value(), Optional.of(workspace)));
        settings.validateDevelopmentAutomation(choice.automation());
    }

    /** {@code words} are the user's own, after the item's first message. */
    public void startConfigured(String ref, Choice choice, TaskId taskId, String key, Optional<String> words)
    {
        validate(ref, choice);
        String workspace = choice.workspaceId();
        Start item = switch (AgendaRefs.kind(ref)) {
            case WORK -> workItem(workspace, AgendaRefs.id(ref));
            case JIRA -> {
                JiraIssue ticket = ticket(ref);
                yield JiraIssueLocks.withLock(ticket.cloudId(), ticket.id(), () -> item(ref, Optional.of(workspace)));
            }
            default -> item(ref);
        };
        checkArgument(item.workspaceId().equals(workspace), "This item belongs to another workspace");
        Start start = words.map(text -> item.saying(item.message().adding("\n\nThe user adds: ", text.strip(), ""))).orElse(item);
        Optional<DevelopmentAutomation> automation = Optional.of(choice.automation());
        AgentTaskDefaults defaults = new AgentTaskDefaults(Optional.of(choice.model()), choice.effort(), AgentPermissionPolicy.AUTO, Optional.empty(), automation);
        InteractiveTaskStart request = new InteractiveTaskStart(taskId, workspace, start.message(), new AgentLaneId(choice.laneId()), defaults, key, automation,
                start.issue(), start.jira(), start.workItemId(), ImmutableList.of(), ImmutableList.of());
        admit(request, choice.itemSettings());
    }

    /** A detail page may also supply edited instructions, attachments and the exact source the user reviewed. */
    public AgentTask startConfigured(InteractiveTaskStart request, ItemSettings item)
    {
        // A lost create response can be retried after the attempt itself advanced the item's revision.
        if (work.forTask(request.taskId().toString()).isPresent()) {
            return starter.start(request);
        }
        String workspaceId = request.workspaceId();
        Workspace workspace = workspaces.findById(workspaceId).orElseThrow(() -> new IllegalArgumentException("That workspace is no longer watched"));
        String ref = request.issueSource().map(issue -> AgendaRefs.issue(workspace, issue.number()))
                .or(() -> request.jiraSource().map(ticket -> AgendaRefs.jira(ticket.cloudId(), ticket.issueId())))
                .or(() -> request.workItemId().map(AgendaRefs::work))
                .orElseThrow(() -> new IllegalArgumentException("Choose a work item, issue or ticket"));
        validate(ref, new Choice(workspaceId, request.laneId().value(), request.defaults().model().orElseThrow(), request.defaults().effort(),
                request.initialAutomation().orElseThrow(() -> new IllegalArgumentException("Choose task automation")), item));
        request.jiraSource().ifPresent(source -> JiraIssueLocks.withLock(source.cloudId(), source.issueId(), () -> {
            JiraIssue ticket = ticket(ref);
            checkArgument(ticket.connectionId().equals(source.connectionId()) && ticket.updatedAt().equals(source.updatedAt()), "Refresh the ticket before starting");
            if (ticket.workspace().isEmpty()) {
                assigned.put(request.taskId(), new Assigned(ticket.cloudId(), ticket.id(), workspaceId));
            }
            return item(ref, Optional.of(workspaceId));
        }));
        return admit(request, item);
    }

    private AgentTask admit(InteractiveTaskStart request, ItemSettings item)
    {
        return starter.start(request, persist -> work.admitConfiguredAttempt(request.taskId(), item.sourceId(), item.revision(), item.completionRule(),
                item.updates(), item.closeRule(), persist), () -> {}, () -> {});
    }

    /** A task with no item behind it: the user's own words, in a watched repository's workspace. */
    public Start freeText(String workspaceId, SentWords words)
    {
        workspaces.findById(workspaceId).orElseThrow(() -> new IllegalArgumentException("That repository is not watched any more"));
        return new Start(workspaceId, words, Optional.empty(), Optional.empty(), Optional.empty());
    }

    /** Resolves the work's owned source in its exact workspace; never converts source-backed work into an unlinked prompt. */
    public Start workItem(String workspaceId, String id)
    {
        WorkItem item = workItems.find(id).orElseThrow(() -> new IllegalArgumentException("That work item is gone"));
        checkArgument(item.workspaceId().equals(workspaceId), "Work item belongs to another workspace");
        Workspace workspace = workspaces.findById(workspaceId).orElseThrow(() -> new IllegalArgumentException("That workspace is gone"));
        var sources = item.links().stream().filter(link -> link.reference().kind() == GoalItemKind.ISSUE || link.reference().kind() == GoalItemKind.JIRA).toList();
        checkArgument(sources.size() <= 1, "Choose the work item's source on the Mac");
        if (sources.isEmpty()) {
            return new Start(workspaceId, untyped(WORK_ITEM_START.formatted(item.title())), Optional.empty(), Optional.empty(), Optional.of(id));
        }
        WorkItemLink source = sources.getFirst();
        if (source.reference().kind() == GoalItemKind.ISSUE) {
            int separator = source.reference().key().lastIndexOf('#');
            checkArgument(separator > 0 && source.reference().key().substring(0, separator).equalsIgnoreCase(workspace.monitoredRepository().fullName()),
                    "The source issue belongs to another repository");
            int number = Integer.parseInt(source.reference().key().substring(separator + 1));
            RepositoryIssue issue = issues.find(workspaces, workspace, number).orElseThrow(() -> new IllegalArgumentException("Refresh this source issue on the Mac"));
            checkArgument(source.identity().equals(WorkItemLink.issueIdentity(workspace.issueHost(), issue.id())), "Source issue identity changed");
            return new Start(workspaceId, untyped(ISSUE_START.formatted(issue.title())), Optional.of(new IssueSourceInput(issue.id(), issue.number(), issue.updatedAt(),
                    before(workspaceId, issue))), Optional.empty(), Optional.empty());
        }
        EpicSources.Ticket identity = EpicSources.ticket(source.identity()).orElseThrow();
        JiraIssue ticket = jira.cachedIssue(identity.cloudId(), identity.issueId()).orElseThrow(() -> new IllegalArgumentException("Refresh this source ticket on the Mac"));
        checkArgument(ticket.workspace().filter(value -> value.id().equals(workspaceId)).isPresent(), "Source ticket belongs to another workspace");
        return new Start(workspaceId, untyped(JIRA_START.formatted(ticket.key(), ticket.title())), Optional.empty(), Optional.of(new JiraSourceInput(ticket.connectionId(),
                ticket.cloudId(), ticket.id(), ticket.key(), ticket.title(), ticket.body(), ticket.updatedAt(), before(ticket))), Optional.empty());
    }

    /**
     * Guards the work's revision inside the existing atomic task/source write, after all slow preparation has finished.
     * A {@code prompt} replaces only the first message; the task keeps the item's source and links.
     */
    public Optional<Started> startWorkItem(Start canonical, Optional<SentWords> prompt, String workItemId, long expectedRevision, TaskId taskId, String key,
            Consumer<Runnable> authorizeAdmission, Runnable beforeEffect)
    {
        work.requireNewAttempt(canonical.workspaceId(), workItemId, expectedRevision);
        checkArgument(workItem(canonical.workspaceId(), workItemId).equals(canonical), "Work source changed; refresh before starting");
        Start start = prompt.map(canonical::saying).orElse(canonical);
        Runnable checkEffect = () -> {
            work.requireNewAttempt(start.workspaceId(), workItemId, expectedRevision);
            beforeEffect.run();
        };
        return start(start, Optional.empty(), taskId, key, settings.developmentAutomation(), request -> {
            AgentTask task = starter.start(request, persist -> authorizeAdmission.accept(() -> work.admitAttempt(start.workspaceId(), workItemId,
                    expectedRevision, persist)), () -> authorizeAdmission.accept(() -> {}), checkEffect);
            checkArgument(task.id().equals(taskId), "Open the source's existing task on the Mac");
            return task;
        });
    }

    /**
     * Starts it as {@code taskId}, with {@code key} for its first turn, so a start repeated after an unknown outcome finds what it began.
     * Empty when the agent is not ready.
     */
    public Optional<Started> start(Start start, Optional<String> agent, TaskId taskId, String key)
    {
        return start(start, agent, taskId, key, settings.developmentAutomation());
    }

    /** Rechecks authority after slow preparation and before task persistence and initial-turn admission. */
    public Optional<Started> start(Start start, Optional<String> agent, TaskId taskId, String key, Consumer<Runnable> authorizeAdmission,
            Runnable authorizeTurn, Runnable beforeEffect)
    {
        checkArgument(start.issue().isEmpty() && start.jira().isEmpty() && start.workItemId().isEmpty(), "Use source-aware admission for a work item");
        return start(start, agent, taskId, key, settings.developmentAutomation(),
                request -> starter.start(request, authorizeAdmission, authorizeTurn, beforeEffect));
    }

    /** Starts it with this automation rather than the user's saved one, such as a rule's work, which only commits locally. */
    public Optional<Started> start(Start start, Optional<String> agent, TaskId taskId, String key, DevelopmentAutomation automation)
    {
        return start(start, agent, taskId, key, automation, starter::start);
    }

    private Optional<Started> start(Start start, Optional<String> agent, TaskId taskId, String key, DevelopmentAutomation automation,
            Function<InteractiveTaskStart, AgentTask> create)
    {
        AgentModelSetting development = models.agentModel(AgentModelType.DEVELOPMENT, Optional.of(start.workspaceId()));
        String lane = agent.orElse(development.configId());
        Optional<ModelSettingsService.Provider> provider = models.get().providers().stream().filter(candidate -> candidate.id().equals(lane)).findFirst();
        if (provider.filter(ready -> ready.readiness() == AgentProviderStatus.Readiness.READY).isEmpty()) {
            return Optional.empty();
        }
        boolean usual = lane.equals(development.configId());
        Optional<String> model = Optional.ofNullable(usual ? development.model() : provider.orElseThrow().selectedModel()).filter(value -> !value.isBlank());
        Optional<String> effort = model.isEmpty() ? Optional.empty()
                : (usual ? development.effort() : Optional.ofNullable(provider.orElseThrow().selectedEffort())).filter(value -> !value.isBlank());
        AgentTask task = create.apply(new InteractiveTaskStart(taskId, start.workspaceId(), start.message(), new AgentLaneId(lane),
                new AgentTaskDefaults(model, effort, AgentPermissionPolicy.AUTO, Optional.empty(), Optional.of(automation)),
                key, Optional.of(automation), start.issue(), start.jira(), start.workItemId(), ImmutableList.of(), start.files()));
        String name = provider.orElseThrow().label() + " " + (usual ? development.modelLabel() : model.orElse(""));
        return Optional.of(new Started(task, task.id().equals(taskId), name.strip(), automation));
    }
}
