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
package io.github.shiftinglabs.shifting.app.companion;

import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.AddRepository;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.AnswerWorkItemClose;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.CreateWork;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.DraftWork;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.LinkWorkItem;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.RemoveRepository;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.SetWorkItemCloseRule;
import io.github.shiftinglabs.shifting.app.workitem.UnifiedWorkItem;
import io.github.shiftinglabs.shifting.app.workitem.WorkDrafts;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemCloser;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemClosing;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemPublicationService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.app.workspace.WatchRepositoryCommand;
import io.github.shiftinglabs.shifting.app.workspace.WatchRepositoryPreview;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceDeletionService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceException;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRepositoryService;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import org.springframework.stereotype.Component;

import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.companion.CompanionOutcome.done;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.answered;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.checked;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.require;
import static java.util.Objects.requireNonNull;

/** What a phone changes in this Mac's repositories and their work items. */
@Component
class CompanionWorkCommands
{
    private final CompanionCatalogService catalog;
    private final WorkspaceRepositoryService repositories;
    private final WorkspaceDeletionService deletion;
    private final WorkItemService work;
    private final WorkItemCloser closer;
    private final CompanionWorkDrafts drafts;

    CompanionWorkCommands(CompanionCatalogService catalog, WorkspaceRepositoryService repositories, WorkspaceDeletionService deletion, WorkItemService work,
            WorkItemCloser closer, CompanionWorkDrafts drafts)
    {
        this.catalog = requireNonNull(catalog, "catalog is null");
        this.repositories = requireNonNull(repositories, "repositories is null");
        this.deletion = requireNonNull(deletion, "deletion is null");
        this.work = requireNonNull(work, "work is null");
        this.closer = requireNonNull(closer, "closer is null");
        this.drafts = requireNonNull(drafts, "drafts is null");
    }

    /**
     * Adds a repository with the routing the desktop recommends, read again from GitHub here: a repository that isn't public, as GitHub says now,
     * needs its full name typed back, so no stale search result or altered request copies private code. One that needs a new fork gets it
     * only with the person's consent, which the request carries.
     */
    CompanionOutcome addRepository(CompanionCall call, AddRepository add)
    {
        WatchRepositoryPreview preview = checked(() -> repositories.previewWatch(add.repositoryId(), Optional.empty()), "That repository can't be read on GitHub now");
        String name = preview.selectedRepository().fullName();
        require(name.equals(add.fullName()), "That repository changed on GitHub; search for it again");
        require("public".equals(preview.visibility()) || add.confirm().filter(name::equals).isPresent(), "Confirm copying " + name + " before adding it");
        call.authorize();
        // The same repository again returns the workspace it already has.
        String added;
        try {
            added = repositories.watch(new WatchRepositoryCommand(add.repositoryId(), preview.recommendedTopology(), preview.fingerprint(), Optional.empty(),
                    add.createFork())).id();
        }
        catch (WorkspaceException | IllegalArgumentException | IllegalStateException refused) {
            throw CompanionRefused.of(refused, "That repository can't be added now");
        }
        return done("Added " + name, "repository", added, Optional.of(added));
    }

    CompanionOutcome removeRepository(CompanionCall call, RemoveRepository remove)
    {
        authorizeIn(call, remove.workspaceId());
        // Refused while a task runs there or cleans up: the phone offers Remove again once it ends.
        try {
            deletion.delete(remove.workspaceId(), true, remove.repository());
        }
        catch (WorkspaceException | AgentConflictException busy) {
            throw CompanionRefused.of(busy, "This repository can't be removed now; try again when its tasks end");
        }
        return done("Removed " + remove.repository(), "repository", remove.workspaceId(), Optional.empty());
    }

    CompanionOutcome link(CompanionCall call, LinkWorkItem link)
    {
        authorizeIn(call, link.workspaceId());
        GoalItemKind kind = GoalItemKind.valueOf(link.link());
        answered(() -> link.linked() ? work.link(link.workspaceId(), link.workItemId(), link.expectedRevision(), kind, link.key())
                : work.unlink(link.workspaceId(), link.workItemId(), link.expectedRevision(), kind, link.key()), "This work item changed; refresh it and try again");
        return done((link.linked() ? "Linked " : "Unlinked ") + link.key(), "workItem", link.workItemId(), Optional.of(link.workspaceId()));
    }

    CompanionOutcome setCloseRule(CompanionCall call, SetWorkItemCloseRule rule)
    {
        authorizeIn(call, rule.workspaceId());
        Optional<CloseRule> value = rule.mode().map(mode -> new CloseRule(CloseRule.Mode.valueOf(mode), rule.status(), rule.comment()));
        answered(() -> work.setCloseRule(rule.workspaceId(), rule.workItemId(), rule.expectedRevision(), value), "This work item changed; refresh it and try again");
        return done(value.isEmpty() ? "Close rule off" : "Close rule saved", "workItem", rule.workItemId(), Optional.of(rule.workspaceId()));
    }

    CompanionOutcome answerClose(CompanionCall call, AnswerWorkItemClose answer)
    {
        authorizeIn(call, answer.workspaceId());
        if (!answer.close()) {
            answered(() -> closer.dismiss(answer.workspaceId(), answer.workItemId()), "This work item changed; refresh it and try again");
            return done("Not now", "workItem", answer.workItemId(), Optional.of(answer.workspaceId()));
        }
        // The closer records a failure on the item, and a second close skips the comment it already posted, so Try again is safe.
        String said = answered(() -> closer.close(answer.workspaceId(), answer.workItemId()), "The issue or ticket couldn't be closed; see the work item on the Mac")
                .closing().map(WorkItemClosing::detail).orElse("Closed");
        return done(said, "workItem", answer.workItemId(), Optional.of(answer.workspaceId()));
    }

    CompanionOutcome draft(CompanionCall call, DraftWork draft)
    {
        call.authorize();
        answered(() -> {
            drafts.ask(draft.conversationId(), WorkDrafts.Destination.valueOf(draft.destination()), draft.text());
            return draft;
        }, "The Mac couldn't start the draft");
        return done("Drafting on the Mac", "workItem", draft.conversationId(), Optional.empty());
    }

    CompanionOutcome create(CompanionCall call, CreateWork create)
    {
        authorizeIn(call, create.workspaceId());
        Optional<WorkItemPublicationService.Publication> jira = create.project().map(project -> new WorkItemPublicationService.Publication(
                UnifiedWorkItem.Source.JIRA, 0, create.connectionId(), create.cloudId(), Optional.of(project), create.issueTypeId()));
        String id = answered(() -> drafts.create(create.conversationId(), create.workspaceId(), jira), "The work couldn't be created; see New work on the Mac").id();
        return done("Created on the Mac", "workItem", id, Optional.of(create.workspaceId()));
    }

    private void authorizeIn(CompanionCall call, String workspaceId)
    {
        checked(() -> catalog.watchedWorkspace(workspaceId), "This repository is no longer here");
        call.authorize();
    }
}
