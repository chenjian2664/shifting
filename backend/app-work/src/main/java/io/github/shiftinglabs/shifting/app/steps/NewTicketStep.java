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

import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.workitem.UnifiedWorkItem;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemCommand;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemPublicationService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemPublicationService.Publication;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NewTicket;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/**
 * Creates a Jira ticket the way the user pushes a work item to Jira: from a work item of its own, whose id comes from the step. What that work
 * item knows decides whether there is a ticket, so doing it again never makes a second one.
 */
@Component
class NewTicketStep
        implements StepWork
{
    private static final String RELATES = "relates to";
    private static final String LOST = "Jira did not answer, so the ticket may be there already. If it is, link it on its work item, under Push to remote.";

    private final JiraService jira;
    private final WorkItemService work;
    private final WorkItemStore items;
    private final WorkItemPublicationService publications;
    private final HeldSources held;
    private final WorkOrigins origins;

    NewTicketStep(JiraService jira, WorkItemService work, WorkItemStore items, WorkItemPublicationService publications, HeldSources held, WorkOrigins origins)
    {
        this.jira = requireNonNull(jira, "jira is null");
        this.work = requireNonNull(work, "work is null");
        this.items = requireNonNull(items, "items is null");
        this.publications = requireNonNull(publications, "publications is null");
        this.held = requireNonNull(held, "held is null");
        this.origins = requireNonNull(origins, "origins is null");
    }

    @Override
    public Class<NewTicket> kind()
    {
        return NewTicket.class;
    }

    @Override
    public StepAction check(String workspaceId, StepAction action)
    {
        NewTicket ticket = (NewTicket) action;
        jira.requireAllowed(workspaceId, ticket.cloudId());
        jira.requireSignedIn(ticket.connectionId(), ticket.cloudId());
        String title = ticket.title().strip();
        checkArgument(title.lines().count() == 1, "Give the ticket a title on one line");
        Optional<String> relates = ticket.relates().map(key -> key.strip().toUpperCase(Locale.ROOT));
        checkArgument(relates.stream().allMatch(key -> key.matches("[A-Z][A-Z0-9_]*-[1-9][0-9]*")), "Name the ticket it relates to by its key, such as DEMO-7");
        String project = ticket.project().strip().toUpperCase(Locale.ROOT);
        return new NewTicket(ticket.connectionId(), ticket.cloudId(), project, type(ticket, project), title, ticket.body().strip(), relates);
    }

    /** The id of the work type, which people and agents name as Jira shows it. */
    private String type(NewTicket ticket, String project)
    {
        String named = ticket.type().strip();
        List<JiraDtos.Choice> types = jira.publicationTypes(ticket.connectionId(), ticket.cloudId(), project);
        return types.stream().filter(type -> type.id().equals(named) || type.name().equalsIgnoreCase(named)).findFirst().map(JiraDtos.Choice::id)
                .orElseThrow(() -> new IllegalArgumentException("%s has no work type “%s”. Choose one of these: %s".formatted(project, named,
                        types.stream().map(JiraDtos.Choice::name).collect(joining(", ")))));
    }

    @Override
    public boolean repeatable()
    {
        return true;
    }

    @Override
    public Outcome run(PullRequestStep step, Optional<PullRequest> pullRequest)
    {
        NewTicket ticket = (NewTicket) step.action();
        String id = stableId("step:" + step.id()).toString();
        // The user's click came after Jira's answer had got lost: they looked, and there is no ticket.
        items.find(id).flatMap(WorkItemService::pendingPublication).filter(lost -> step.released().filter(click -> click.isAfter(lost.at())).isPresent())
                .ifPresent(lost -> work.publicationMissing(step.workspaceId(), id, lost.operationId()));
        if (!begun(id)) {
            try {
                jira.requireAllowed(step.workspaceId(), ticket.cloudId());
                publications.publish(step.workspaceId(), id, new Publication(UnifiedWorkItem.Source.JIRA, workItem(step, id, ticket).revision(),
                        Optional.of(ticket.connectionId()), Optional.of(ticket.cloudId()), Optional.of(ticket.project()), Optional.of(ticket.type())));
            }
            catch (RuntimeException failure) {
                if (!begun(id)) {
                    return Outcome.failed(failure);
                }
            }
        }
        Optional<JiraIssueSource> made = made(id);
        made.ifPresent(created -> step.taskId().ifPresent(task -> origins.made(task, WorkLink.jira(created.cloudId(), created.issueId()), created.updatedAt())));
        return made.map(created -> new Outcome(State.DONE, ticket.relates().flatMap(key -> relate(step.workspaceId(), created, key)), Optional.of(created.url())))
                .orElseGet(() -> new Outcome(State.UNSURE, Optional.of(LOST), Optional.of(AgendaRefs.work(id))));
    }

    /** Whether its work item has a ticket, or may have one that nobody heard of. */
    private boolean begun(String id)
    {
        return made(id).isPresent() || items.find(id).flatMap(WorkItemService::pendingPublication).isPresent();
    }

    /** The ticket that this or an earlier try made, or that the user linked after its answer had got lost. */
    private Optional<JiraIssueSource> made(String id)
    {
        return items.find(id).flatMap(item -> item.links().stream().map(WorkItemLink::jiraSource).flatMap(Optional::stream).findFirst());
    }

    /** The work item that becomes the ticket, with the words as the user sees them now. */
    private WorkItem workItem(PullRequestStep step, String id, NewTicket ticket)
    {
        String workspaceId = step.workspaceId();
        Optional<WorkItem> saved = items.find(id);
        if (saved.isEmpty()) {
            work.create(workspaceId, id, ticket.title(), WorkItem.Kind.DEVELOP, ticket.body(), WorkItem.CompletionRule.MERGED_DELIVERY);
            // What an agent planned may retell what its task had read, also after the user changed a word of it.
            step.taskId().ifPresent(task -> held.wrote(task, workspaceId, id));
        }
        else if (saved.filter(item -> item.title().equals(ticket.title()) && item.acceptanceCriteria().equals(ticket.body())).isEmpty()) {
            work.change(workspaceId, id, new WorkItemCommand(UUID.randomUUID().toString(), saved.orElseThrow().revision(), WorkItemCommand.Action.EDIT,
                    Optional.of(ticket.title()), Optional.of(ticket.body()), Optional.empty(), "", Optional.empty(), Optional.empty(), false));
        }
        return work.requireItem(workspaceId, id);
    }

    /**
     * Links the new ticket to another one. It is there with or without that link.
     *
     * @return why it has no link, or may have none
     */
    private Optional<String> relate(String workspaceId, JiraIssueSource created, String key)
    {
        boolean asked = false;
        try {
            jira.requireAllowed(workspaceId, created.cloudId());
            JiraDtos.LinkType type = jira.linkTypes(created.connectionId(), created.cloudId()).stream().filter(link -> link.outward().equalsIgnoreCase(RELATES))
                    .findFirst().orElseThrow(() -> new IllegalArgumentException("This Jira site has no link “" + RELATES + "”"));
            // Only a ticket that was read can be linked, and Jira's answer to a creation is no such read.
            jira.refreshIssue(created.connectionId(), created.cloudId(), created.issueId());
            asked = true;
            jira.link(created.connectionId(), created.cloudId(), created.issueId(), type.id(), true, key);
            return Optional.empty();
        }
        catch (RuntimeException failure) {
            boolean lost = asked && !WorkItemPublicationService.refused(failure);
            return Optional.of((lost ? "It may lack the link to " : "It is not linked to ") + key + ": " + WorkItemPublicationService.reason(failure));
        }
    }
}
