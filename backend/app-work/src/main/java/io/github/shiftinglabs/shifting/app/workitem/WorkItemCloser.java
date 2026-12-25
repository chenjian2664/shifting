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
package io.github.shiftinglabs.shifting.app.workitem;

import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceIssueService;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.workspace.WorkspaceException.requireWorkspace;
import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.INTERNAL;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PRIVATE;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PUBLIC;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.UNKNOWN;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/**
 * Closes a work item's issue or ticket as its close rule says: on the user's click, or by itself when the user chose that for the item.
 * Nothing is written for work that has no rule.
 */
@Service
public class WorkItemCloser
{
    private static final Logger log = LoggerFactory.getLogger(WorkItemCloser.class);
    private static final String COMMENTED = "close-commented:";
    private static final String WITH_COMMENT = ", with a comment";

    private final WorkItemService work;
    private final WorkspaceStore workspaces;
    private final JiraService jira;
    private final WorkspaceIssueService issues;
    private final HostingIdentityStore identities;

    public WorkItemCloser(WorkItemService work, WorkspaceStore workspaces, JiraService jira, WorkspaceIssueService issues, HostingIdentityStore identities)
    {
        this.work = requireNonNull(work, "work is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.jira = requireNonNull(jira, "jira is null");
        this.issues = requireNonNull(issues, "issues is null");
        this.identities = requireNonNull(identities, "identities is null");
    }

    /** Work of every workspace whose issue or ticket waits on the user: ready while the rule asks first, or a close that failed. */
    public List<WorkItemView> waiting()
    {
        return workspaces.findAll().stream().map(Workspace::id).flatMap(workspaceId -> work.list(workspaceId).stream())
                .filter(item -> item.closing().filter(closing -> !closing.dismissed() && (closing.stage() == WorkItemClosing.Stage.FAILED
                        || closing.stage() == WorkItemClosing.Stage.READY && closing.rule().mode() == CloseRule.Mode.ASK)).isPresent())
                .collect(toImmutableList());
    }

    /** Closes what is ready under a rule the user set to close by itself; a failure waits for the user instead of trying again. */
    public void closeReady()
    {
        for (Workspace workspace : workspaces.findAll()) {
            for (WorkItemView item : work.list(workspace.id())) {
                closeIfReady(item);
            }
        }
    }

    public void closeIfReady(String workspaceId, String id)
    {
        closeIfReady(work.view(work.requireItem(workspaceId, id)));
    }

    private void closeIfReady(WorkItemView item)
    {
        Optional<WorkItemClosing> closing = item.closing();
        try {
            if (closing.filter(found -> found.stage() == WorkItemClosing.Stage.READY && found.rule().mode() == CloseRule.Mode.AUTO).isPresent()) {
                close(item.workspaceId(), item.id());
            }
            else if (item.state() == WorkItem.State.DONE && closing.filter(found -> found.stage() == WorkItemClosing.Stage.CLOSED).isPresent()) {
                // The ticket was done before. Somebody who opens it again later is not overruled.
                work.receipt(item.workspaceId(), item.id(), WorkItemService.CLOSED + target(work.requireItem(item.workspaceId(), item.id())), closing.orElseThrow().detail());
            }
        }
        catch (RuntimeException failure) {
            log.warn("Work {} could not close its source: {}", item.id(), failure.toString());
        }
    }

    /** Each round may comment on the source and close it once, so its receipts name the round. */
    private static String target(WorkItem item)
    {
        return WorkItemService.source(item).orElseThrow().identity() + WorkItemService.newestRound(item).map(round -> ":" + round).orElse("");
    }

    /** Closes the work's issue or ticket now, as the user's click asks; a failure is recorded on the work and thrown. */
    public WorkItemView close(String workspaceId, String id)
    {
        WorkItem item = work.requireItem(workspaceId, id);
        WorkItemView view = work.view(item);
        WorkItemClosing closing = view.closing().orElseThrow(() -> new IllegalArgumentException("This work has no close rule"));
        if (closing.stage() == WorkItemClosing.Stage.CLOSED) {
            return view;
        }
        checkArgument(closing.stage() != WorkItemClosing.Stage.WAITING, closing.detail());
        WorkItemLink source = WorkItemService.source(item).orElseThrow();
        boolean told = toldOfTheMerge(item, view);
        Optional<String> comment = closing.rule().comment() && !told ? Optional.of(comment(view, WorkItemService.currentPulls(view.links(), view.history())))
                : Optional.empty();
        String target = target(item);
        try {
            String done = switch (source.reference().kind()) {
                case JIRA -> {
                    JiraIssueSource ticket = source.jiraSource().orElseThrow();
                    jira.requireAllowed(workspaceId, ticket.cloudId());
                    yield jira.closeWork(ticket, closing.rule().status(), comment, closeOperation(target, comment))
                            .map(moved -> "Moved " + ticket.key() + " to " + moved.status().name() + (told || comment.isPresent() ? WITH_COMMENT : ""))
                            .orElse(ticket.key() + WorkItemService.ALREADY_DONE);
                }
                case ISSUE -> {
                    int number = source.issueSource().orElseThrow().number();
                    boolean commented = comment.isPresent() && post(item, number, comment.orElseThrow(), COMMENTED + target);
                    // A pull request that says so closes its issue by itself when it merges.
                    if (!issues.preview(workspaceId, number).state().equals("open")) {
                        yield commented ? "Commented on #" + number + ", which was closed already" : "#" + number + WorkItemService.ALREADY_DONE;
                    }
                    issues.close(workspaceId, number);
                    yield "Closed #" + number + (told || commented ? WITH_COMMENT : "");
                }
                case PULL_REQUEST, TASK -> throw new IllegalStateException("A work item's source is an issue or a ticket");
            };
            work.receipt(workspaceId, id, WorkItemService.CLOSED + target, done);
        }
        catch (RuntimeException failure) {
            work.receipt(workspaceId, id, WorkItemService.CLOSE_FAILED + UUID.randomUUID(),
                    "Could not close " + closing.source() + ": " + WorkItemPublicationService.reason(failure));
            throw failure;
        }
        return work.view(work.requireItem(workspaceId, id));
    }

    /** Not now: no card asks again until the rule is set again; the work's own page still offers to close it. */
    public WorkItemView dismiss(String workspaceId, String id)
    {
        WorkItemClosing closing = work.view(work.requireItem(workspaceId, id)).closing().orElseThrow(() -> new IllegalArgumentException("This work has no close rule"));
        work.receipt(workspaceId, id, WorkItemService.CLOSE_DISMISSED + UUID.randomUUID(), "Not now: " + closing.source() + " stays open");
        return work.view(work.requireItem(workspaceId, id));
    }

    /**
     * The Jira write's idempotency key. A retry with the same comment reuses it, so the comment is never posted twice; once a new link
     * changes the comment, Jira would refuse the old key for the new words, so the new comment gets its own.
     */
    static String closeOperation(String target, Optional<String> comment)
    {
        return stableId("close\n" + target + "\n" + comment.orElse("")).toString();
    }

    /**
     * Comments on an issue once. After a lost answer the comment may be there, and people would read a second one, so none follows.
     *
     * @return whether it is there for sure
     */
    private boolean post(WorkItem item, int number, String comment, String operation)
    {
        Set<String> done = item.history().stream().map(WorkItemEvent::operationId).collect(toImmutableSet());
        if (done.contains(operation) || done.contains(operation + WorkItemService.UNCONFIRMED)) {
            return done.contains(operation);
        }
        try {
            issues.comment(item.workspaceId(), number, comment);
        }
        catch (RuntimeException failure) {
            if (!WorkItemPublicationService.refused(failure)) {
                work.receipt(item.workspaceId(), item.id(), operation + WorkItemService.UNCONFIRMED, "Could not confirm the comment on #" + number);
            }
            throw failure;
        }
        work.receipt(item.workspaceId(), item.id(), operation, "Commented on #" + number + " with the linked pull requests");
        return true;
    }

    /** Whether the comment that a task's start chose has told the source of every merge already. One merge needs no second comment. */
    private static boolean toldOfTheMerge(WorkItem item, WorkItemView view)
    {
        List<String> merged = WorkItemService.currentPulls(view.links(), view.history()).stream().filter(link -> link.state() == GoalItemState.MERGED)
                .flatMap(link -> link.url().stream()).collect(toImmutableList());
        Set<String> done = item.history().stream().map(WorkItemEvent::operationId).collect(toImmutableSet());
        return !merged.isEmpty() && merged.stream().allMatch(url -> item.links().stream().filter(link -> link.reference().kind() == GoalItemKind.TASK)
                .anyMatch(link -> done.contains(WorkItemService.update(link.reference().key(), "merged", url) + WorkItemService.POSTED)));
    }

    /**
     * The comment on the work's issue or ticket, as it reads with these pull requests. One that is still open has to end first, so it reads as
     * merged. An issue that everyone can read never names one that not everyone can.
     */
    public String comment(WorkItemView item, List<GoalItemView> pulls)
    {
        boolean unmerged = item.state() != WorkItem.State.DONE && !pulls.isEmpty() && pulls.stream().allMatch(pull -> pull.state() == GoalItemState.ENDED);
        return (unmerged ? "The pull requests closed without merging" : "The work is done")
                + list(pulls.stream().filter(pull -> mayName(item, pull)).collect(toImmutableList()));
    }

    /** The same on a ticket that still has to get its work. */
    public static String comment(List<GoalItemView> pulls)
    {
        return "The work is done" + list(pulls);
    }

    private static String list(List<GoalItemView> pulls)
    {
        return pulls.isEmpty() ? "." : pulls.stream().map(pull -> {
            String how = pull.state() == GoalItemState.WORKING ? "merged" : pull.status().toLowerCase(Locale.ROOT);
            return "\n- " + pull.key() + " " + how + pull.url().map(url -> ": " + url).orElse("");
        }).collect(joining("", ":", ""));
    }

    private boolean mayName(WorkItemView item, GoalItemView pull)
    {
        boolean issue = item.links().stream().map(GoalItemView::kind).filter(kind -> kind == GoalItemKind.ISSUE || kind == GoalItemKind.JIRA).findFirst()
                .filter(GoalItemKind.ISSUE::equals).isPresent();
        String repository = pull.key().substring(0, pull.key().lastIndexOf('#'));
        if (!issue || watches(requireWorkspace(workspaces, item.workspaceId()), repository)) {
            return true;
        }
        // One whose host has not said yet who can read it is open where the issue is, and closed where the pull request is.
        RepositoryVisibility readers = visibility(item.workspaceId());
        List<Workspace> watching = workspaces.findAll().stream().filter(workspace -> watches(workspace, repository)).collect(toImmutableList());
        return readers == PRIVATE || readers == INTERNAL || !watching.isEmpty() && watching.stream().allMatch(workspace -> visibility(workspace.id()) == PUBLIC);
    }

    private static boolean watches(Workspace workspace, String repository)
    {
        return workspace.monitoredRepository().fullName().equalsIgnoreCase(repository);
    }

    /** Who can read the workspace's issues and pull requests. */
    private RepositoryVisibility visibility(String workspaceId)
    {
        return workspaces.findHostingRepositoryId(workspaceId).map(identities::visibility).orElse(UNKNOWN);
    }
}
