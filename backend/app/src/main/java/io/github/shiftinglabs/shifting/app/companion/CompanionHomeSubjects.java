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

import com.google.common.primitives.Longs;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agenda.AgendaView;
import io.github.shiftinglabs.shifting.app.agent.RunningTask;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.PullFacts;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Subject;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Ticket;
import io.github.shiftinglabs.shifting.app.notices.AppNotice;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import io.github.shiftinglabs.shifting.core.domain.CachedPrMetadata;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.hosting.HostingProvider;
import io.github.shiftinglabs.shifting.core.hosting.HostingPullRequest;
import io.github.shiftinglabs.shifting.core.hosting.HostingUrls;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.IssueDevelopmentStore;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Pattern;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.companion.CompanionReadBounds.complete;
import static io.github.shiftinglabs.shifting.app.companion.CompanionReadBounds.text;
import static java.util.Objects.requireNonNull;

/** What a card, a pick or a row of the phone's Home is about, and what that is linked to. All of it comes from stored data. */
@Component
class CompanionHomeSubjects
{
    private static final int LINKS = 6;
    private static final int PAGE = 1024;
    private static final Pattern LOGIN = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_.-]{0,49}");

    private final AgentTaskStore tasks;
    private final IssueDevelopmentStore issueTasks;
    private final JiraIssueTaskStore jiraTasks;
    private final AgentReviewStore reviewStore;
    private final WorkItemStore workItems;
    private final PullRequestStore pullRequests;
    private final PrDetailStore details;
    private final WorkspaceStore workspaces;
    private final HostingIdentityStore identities;

    CompanionHomeSubjects(AgentTaskStore tasks, IssueDevelopmentStore issueTasks, JiraIssueTaskStore jiraTasks, AgentReviewStore reviewStore, WorkItemStore workItems,
            PullRequestStore pullRequests, PrDetailStore details, WorkspaceStore workspaces, HostingIdentityStore identities)
    {
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.issueTasks = requireNonNull(issueTasks, "issueTasks is null");
        this.jiraTasks = requireNonNull(jiraTasks, "jiraTasks is null");
        this.reviewStore = requireNonNull(reviewStore, "reviewStore is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.details = requireNonNull(details, "details is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.identities = requireNonNull(identities, "identities is null");
    }

    Subject item(AgendaView.Item item)
    {
        AgendaTarget target = item.target();
        return switch (target.kind()) {
            case PULL -> pull(target.repo().orElseThrow(), target.number().orElseThrow(), target.workspaceId(), target.id().flatMap(CompanionHomeSubjects::rowId));
            case ISSUE -> issue(item.status().equals("done") ? "closed" : "open", target.repo().orElseThrow(), target.number().orElseThrow(), title(item.title()),
                    item.author().map(login -> text(login, 200)), target.workspaceId());
            // A ticket without its key is named by its title already.
            case JIRA -> jira(item.where().orElse(item.title()), item.where().flatMap(_ -> title(item.title())), target.workspaceId(),
                    target.cloudId().flatMap(cloud -> target.id().map(id -> new Ticket(cloud, id))));
            case WORK -> note("open", item.title(), target.workspaceId(), target.id());
            case TASK -> target.id().flatMap(CompanionHomeSubjects::taskId).flatMap(tasks::find)
                    .map(task -> task(task, switch (task.state().name()) {
                        case "OPEN" -> "waiting";
                        case "FAILED" -> "failed";
                        default -> "done";
                    }))
                    .orElse(task("done", item.title(), target.workspaceId(), Optional.empty()));
            case REVIEW -> task("waiting", item.title(), target.workspaceId(),
                    target.id().flatMap(reviewStore::findReview).filter(review -> target.workspaceId().filter(review.workspaceId()::equals).isPresent()).map(AgentReview::taskId));
        };
    }

    /** The pull request a notice is about, else its task. */
    Subject notice(AppNotice notice, String state)
    {
        return notice.pullRequest().flatMap(PullRequestRef::parse).map(ref -> pull(ref.repoFullName(), ref.number(), Optional.of(notice.workspaceId())))
                .orElseGet(() -> task(state, notice.title(), Optional.of(notice.workspaceId()), Optional.of(notice.taskId())));
    }

    static Subject task(AgentTask task, String state)
    {
        return task(state, task.title(), task.workspaceId(), Optional.of(task.id().toString()));
    }

    static Subject running(RunningTask task)
    {
        return task("running", task.title(), Optional.of(task.workspaceId()), Optional.of(task.id()));
    }

    static Subject task(String state, String title, Optional<String> workspaceId, Optional<String> taskId)
    {
        return new Subject("task", state, text(title, 512), Optional.empty(), Optional.empty(), workspaceId, Optional.empty(), taskId, Optional.empty(), Optional.empty());
    }

    Subject pull(String repo, int number, Optional<String> workspaceId)
    {
        return pull(repo, number, workspaceId, Optional.empty());
    }

    /** {@code rowId} names its stored row, which outside a workspace says which host it is on. */
    private Subject pull(String repo, int number, Optional<String> workspaceId, Optional<Long> rowId)
    {
        Optional<PullRequest> row = stored(repo, number);
        String state = row.map(pr -> pr.mergedAt() != null || "merged".equalsIgnoreCase(pr.state()) ? "merged" : "closed".equalsIgnoreCase(pr.state()) ? "closed"
                : pr.draft() ? "draft" : "open").orElse("open");
        return new Subject("pullRequest", state, text(repo + "#" + number, 512), row.flatMap(pr -> title(pr.title())),
                row.map(PullRequest::author).filter(login -> login != null && isLogin(login)), workspaceId, Optional.of(number), Optional.empty(),
                Optional.empty(), Optional.empty(), page(workspaceId, rowId.flatMap(pullRequests::findHostingIdentity).filter(found -> found.number() == number), repo,
                        (provider, web, path) -> provider.pullRequestUrl(web, path, number)));
    }

    private Subject issue(String state, String repo, int number, Optional<String> title, Optional<String> author, Optional<String> workspaceId)
    {
        return new Subject("issue", state, text(repo + "#" + number, 512), title, author, workspaceId, Optional.of(number), Optional.empty(), Optional.empty(), Optional.empty(),
                page(workspaceId, Optional.empty(), repo, (provider, web, path) -> provider.issueUrl(web, path, number)));
    }

    private static Subject jira(String ref, Optional<String> title, Optional<String> workspaceId, Optional<Ticket> ticket)
    {
        return new Subject("jira", "open", text(ref, 512), title, Optional.empty(), workspaceId, Optional.empty(), Optional.empty(), Optional.empty(), ticket);
    }

    private static Subject note(String state, String title, Optional<String> workspaceId, Optional<String> workItemId)
    {
        return new Subject("note", state, text(title, 512), Optional.empty(), Optional.empty(), workspaceId, Optional.empty(), Optional.empty(), workItemId, Optional.empty());
    }

    /**
     * The page of what no watched repository here has, which the phone can't open in its app. Its host and path are the ones stored with
     * its workspace or its row, never read from {@code repo}, which two hosts can share; {@code repo} only has to agree with them.
     */
    private Optional<String> page(Optional<String> workspaceId, Optional<HostingPullRequest> row, String repo, PageAddress address)
    {
        if (workspaceId.isPresent()) {
            return workspaceId.filter(id -> !workspaces.isWatched(id)).flatMap(workspaces::findById)
                    .filter(workspace -> workspace.monitoredRepository().fullName().equalsIgnoreCase(repo))
                    .flatMap(workspace -> page(address, workspace.server().provider(), workspace.server().webBaseUrl(), workspace.monitoredRepository().fullName()));
        }
        return row.flatMap(identity -> identities.findRepository(identity.repositoryId()))
                .filter(repository -> repository.fullPath().equalsIgnoreCase(repo))
                .flatMap(repository -> identities.findInstance(repository.instanceId())
                        .flatMap(host -> page(address, host.provider(), host.webBaseUrl(), repository.fullPath())));
    }

    /** Only an https page; one that can't be an address is left out, as it must never cost the phone its Home. */
    private static Optional<String> page(PageAddress address, HostingProvider provider, URI web, String path)
    {
        try {
            return Optional.of(HostingUrls.canonicalHttpUrl(address.of(provider, web, path)).toASCIIString())
                    .filter(page -> page.startsWith("https://") && complete(page, PAGE));
        }
        catch (IllegalArgumentException notAnAddress) {
            return Optional.empty();
        }
    }

    private interface PageAddress
    {
        URI of(HostingProvider provider, URI web, String path);
    }

    private static Optional<Long> rowId(String id)
    {
        return Optional.ofNullable(Longs.tryParse(id));
    }

    /**
     * What a card's task and pull request are linked to: the task itself, its pull request, the issue or Jira ticket it was started from, and
     * its work item; the card's own subject left out, so nothing shows twice. All from stored data.
     */
    List<Subject> links(Optional<String> taskId, Optional<String> pullRequest, Optional<String> workItemId, Optional<String> workspaceId, Subject own)
    {
        List<Subject> links = new ArrayList<>();
        Optional<String> task = taskId.flatMap(CompanionHomeSubjects::taskId).map(TaskId::toString);
        task.flatMap(id -> tasks.find(TaskId.valueOf(id))).ifPresent(found -> links.add(task(found, found.state().name().equals("FAILED") ? "failed" : "running")));
        pullRequest.flatMap(PullRequestRef::parse).ifPresent(ref -> links.add(pull(ref.repoFullName(), ref.number(), workspaceId,
                workspaceId.isPresent() ? Optional.empty() : stored(ref.repoFullName(), ref.number()).map(PullRequest::id))));
        task.flatMap(issueTasks::findByTaskId).ifPresent(link -> links.add(issue("open", link.source().repo(), link.source().number(), title(link.source().title()),
                Optional.empty(), Optional.of(link.workspaceId()))));
        task.flatMap(jiraTasks::findByTaskId).ifPresent(link -> links.add(jira(link.source().key(), title(link.source().title()), Optional.of(link.workspaceId()),
                Optional.of(new Ticket(link.source().cloudId(), link.source().issueId())))));
        workItemId.flatMap(workItems::find).ifPresent(item -> links.add(note(item.state().name().toLowerCase(Locale.ROOT), item.title(), Optional.of(item.workspaceId()),
                Optional.of(item.id()))));
        return links.stream().filter(link -> !(link.kind().equals(own.kind()) && link.ref().equals(own.ref()) || link.taskId().isPresent() && link.taskId().equals(own.taskId())))
                .limit(LINKS).collect(toImmutableList());
    }

    /** A pull request's size from its stored metadata, with no remote read; a host that gave no line counts leaves none to show. */
    Optional<PullFacts> pullSize(Subject subject)
    {
        if (!subject.kind().equals("pullRequest")) {
            return Optional.empty();
        }
        return PullRequestRef.parse(subject.ref()).flatMap(ref -> pullRequests.findIdByRepoAndNumber(ref.repoFullName(), ref.number()))
                .flatMap(details::findMetadata).map(CachedPrMetadata::raw).filter(raw -> raw.additions() >= 0 && raw.deletions() >= 0)
                .map(raw -> new PullFacts(raw.commits(), Optional.of(raw.changedFiles()).filter(files -> files >= 0), raw.additions(), raw.deletions()));
    }

    Optional<PullRequest> stored(String repo, int number)
    {
        return pullRequests.findIdByRepoAndNumber(repo, number).flatMap(pullRequests::findById);
    }

    private static Optional<String> title(String value)
    {
        return Optional.of(value).filter(found -> !found.isBlank()).map(found -> text(found, 400));
    }

    /** Whether this can be a login, whose face the phone then shows. */
    static boolean isLogin(String value)
    {
        return LOGIN.matcher(value).matches();
    }

    static Optional<TaskId> taskId(String id)
    {
        try {
            return Optional.of(TaskId.valueOf(CompanionRequestContract.uuid(id)));
        }
        catch (IllegalArgumentException notATask) {
            return Optional.empty();
        }
    }
}
