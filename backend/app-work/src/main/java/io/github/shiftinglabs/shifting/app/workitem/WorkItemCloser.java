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

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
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
import java.util.UUID;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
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
        // Those that the start of the task chose have told of the merge already, or may have.
        List<String> told = tellOfTheMerge(item, view);
        boolean sure = !told.isEmpty() && told.stream().allMatch(event -> event.endsWith(WorkItemService.POSTED));
        Optional<String> comment = closing.rule().comment() && told.isEmpty() ? Optional.of(comment(view, WorkItemService.currentPulls(view.links(), view.history())))
                : Optional.empty();
        String target = target(item);
        String operation = stableId("comment\n" + target).toString();
        try {
            String done = switch (source.reference().kind()) {
                case JIRA -> {
                    JiraIssueSource ticket = source.jiraSource().orElseThrow();
                    jira.requireAllowed(workspaceId, ticket.cloudId());
                    if (!jira.canCloseWork(ticket, closing.rule().status())) {
                        yield ticket.key() + WorkItemService.ALREADY_DONE;
                    }
                    boolean commented = comment.isPresent() && work.sayOnce(workspaceId, id, operation, comment.orElseThrow(), WorkItemCloser::refused, attempt ->
                            jira.comment(ticket.connectionId(), ticket.cloudId(), ticket.issueId(), comment.orElseThrow(), ImmutableMap.of(), attempt, Optional.empty()));
                    yield jira.closeWork(ticket, closing.rule().status())
                            .map(moved -> "Set " + ticket.key() + " to " + moved.status().name() + (sure || commented ? WITH_COMMENT : ""))
                            .orElse(ticket.key() + WorkItemService.ALREADY_DONE);
                }
                case ISSUE -> {
                    int number = source.issueSource().orElseThrow().number();
                    boolean commented = comment.isPresent() && work.sayOnce(workspaceId, id, operation, comment.orElseThrow(), WorkItemCloser::refused,
                            _ -> issues.comment(workspaceId, number, comment.orElseThrow()));
                    // A pull request that says so closes its issue by itself when it merges.
                    if (!issues.preview(workspaceId, number).state().equals("open")) {
                        yield commented ? "Commented on #" + number + ", which was closed already" : "#" + number + WorkItemService.ALREADY_DONE;
                    }
                    issues.close(workspaceId, number);
                    yield "Closed #" + number + (sure || commented ? WITH_COMMENT : "");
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

    /** A comment that surely is not there may be posted again. After a lost answer people would read a second one, so none follows. */
    private static boolean refused(String last)
    {
        return last.endsWith(WorkItemService.NOT_POSTED);
    }

    /**
     * What became of the comments that tasks' starts chose for the merges, when each merge has one that is there or may be. One merge needs no
     * second comment.
     */
    private static List<String> tellOfTheMerge(WorkItem item, WorkItemView view)
    {
        List<Optional<String>> told = WorkItemService.currentPulls(view.links(), view.history()).stream().filter(link -> link.state() == GoalItemState.MERGED)
                .flatMap(link -> link.url().stream()).map(url -> item.links().stream().filter(link -> link.reference().kind() == GoalItemKind.TASK)
                        .map(link -> WorkItemService.update(link.reference().key(), WorkItemService.ended(true), url))
                        .flatMap(operation -> item.history().reversed().stream().map(WorkItemEvent::operationId).filter(event -> event.startsWith(operation)).findFirst().stream())
                        .filter(last -> !refused(last)).findFirst()).collect(toImmutableList());
        return told.stream().allMatch(Optional::isPresent) ? told.stream().flatMap(Optional::stream).collect(toImmutableList()) : ImmutableList.of();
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
