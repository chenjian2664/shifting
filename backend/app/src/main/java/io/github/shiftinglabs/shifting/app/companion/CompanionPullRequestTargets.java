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

import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.PullRequestTarget;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRead;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingRead;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail;
import org.springframework.stereotype.Component;

import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.checked;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.require;
import static java.util.Objects.requireNonNull;

/** The watched pull request a phone's request names. */
@Component
class CompanionPullRequestTargets
{
    private final WorkspaceHostingService hosting;
    private final PullRequestService pulls;

    CompanionPullRequestTargets(WorkspaceHostingService hosting, PullRequestService pulls)
    {
        this.hosting = requireNonNull(hosting, "hosting is null");
        this.pulls = requireNonNull(pulls, "pulls is null");
    }

    PullRequestRead route(PullRequestTarget target)
    {
        return checked(() -> {
            WorkspaceHostingRead workspace = hosting.captureRead(target.workspaceId());
            require(Long.toString(workspace.session().accountId()).equals(target.hostingAccountId()), "The workspace's hosting account changed");
            return pulls.prepareRead(target.workspaceId(), workspace.repository().fullPath(), target.number());
        }, "The workspace or hosting account is no longer available");
    }

    /** Reads the pull request again, then authorizes the request on it: still open, and at the head its phone showed. */
    PullRequestDetail current(CompanionCall call, PullRequestTarget target, PullRequestRead route)
    {
        PullRequestDetail detail = checked(() -> pulls.refreshForAction(route), "The pull request could not be refreshed");
        call.authorize();
        require(Long.toString(route.session().accountId()).equals(target.hostingAccountId()) && target.expectedHead().equalsIgnoreCase(detail.headSha()),
                "The pull request changed; view its current head before acting");
        require(detail.mergedAt() == null && "open".equalsIgnoreCase(detail.state()), "This pull request is no longer open");
        return detail;
    }
}
