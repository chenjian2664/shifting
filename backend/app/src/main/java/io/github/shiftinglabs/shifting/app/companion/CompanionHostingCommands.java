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

import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.ChangeIssue;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.ChangePullRequest;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.PullRequestTarget;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRead;
import io.github.shiftinglabs.shifting.app.service.pr.UnsavedPullRequests;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.domain.PrRawDetail;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import org.springframework.stereotype.Component;

import java.util.Optional;
import java.util.function.Supplier;

import static io.github.shiftinglabs.shifting.app.companion.CompanionOutcome.done;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.answered;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.checked;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.require;
import static java.util.Objects.requireNonNull;

/** What a phone changes on GitHub, checked against what GitHub says now and made with this computer's own sign-in. */
@Component
class CompanionHostingCommands
{
    private final CompanionHostingChanges changes;
    private final CompanionPullRequestTargets targets;
    private final WorkspaceHostingService hosting;
    private final UnsavedPullRequests unsaved;

    CompanionHostingCommands(CompanionHostingChanges changes, CompanionPullRequestTargets targets, WorkspaceHostingService hosting, UnsavedPullRequests unsaved)
    {
        this.changes = requireNonNull(changes, "changes is null");
        this.targets = requireNonNull(targets, "targets is null");
        this.hosting = requireNonNull(hosting, "hosting is null");
        this.unsaved = requireNonNull(unsaved, "unsaved is null");
    }

    CompanionOutcome pullRequest(CompanionCall call, ChangePullRequest change)
    {
        return UnsavedPullRequests.named(change.target().workspaceId()).map(name -> named(call, change, name)).orElseGet(() -> watched(call, change));
    }

    private CompanionOutcome watched(CompanionCall call, ChangePullRequest change)
    {
        PullRequestTarget target = change.target();
        PullRequestRead route = targets.route(target);
        String base = authorizedBase(call, change, () -> targets.current(call, target, route).baseRef());
        return changed(target.workspaceId(), () -> changes.pullRequest(route, target.expectedHead(), base, change.change()));
    }

    /** A repository the phone names, which this host watches nowhere: GitHub is read now and changed with this host's sign-in. */
    private CompanionOutcome named(CompanionCall call, ChangePullRequest change, String name)
    {
        PullRequestTarget target = change.target();
        UnsavedPullRequests.Repository repository = repository(name);
        require(Long.toString(repository.accountId()).equals(target.hostingAccountId()), "The Cloud host's GitHub account changed");
        String base = authorizedBase(call, change, () -> {
            PrRawDetail now = checked(() -> unsaved.current(repository, target.number()), "The pull request could not be refreshed");
            call.authorize();
            require(target.expectedHead().equalsIgnoreCase(now.headSha()), "The pull request changed; view its current head before acting");
            require(now.mergedAt() == null && "open".equalsIgnoreCase(now.state()), "This pull request is no longer open");
            return now.baseRef();
        });
        return changed(target.workspaceId(), () -> changes.named(repository, target.number(), target.expectedHead(), base, change.change()));
    }

    CompanionOutcome issue(CompanionCall call, ChangeIssue change)
    {
        HostingTarget issues = UnsavedPullRequests.named(change.workspaceId()).map(name -> repository(name).target())
                .orElseGet(() -> checked(() -> hosting.captureRead(change.workspaceId()), "The workspace or hosting account is no longer available").target());
        call.authorize();
        return changed(change.workspaceId(), () -> changes.issue(issues, change.number(), change.change()));
    }

    private UnsavedPullRequests.Repository repository(String name)
    {
        return checked(() -> unsaved.repository(name), "The Cloud host's GitHub sign-in can't see " + name);
    }

    /** Authorizes the change. One at the head its phone showed does so through {@code current}, which names the branch it goes to; any other has none. */
    private static String authorizedBase(CompanionCall call, ChangePullRequest change, Supplier<String> current)
    {
        if (CompanionHostingChanges.atHead(change.change())) {
            return current.get();
        }
        call.authorize();
        return null;
    }

    private static CompanionOutcome changed(String workspaceId, Supplier<String> change)
    {
        return done("Done on GitHub", "change", answered(change, "GitHub didn't take the change; refresh and try again"), Optional.of(workspaceId));
    }
}
