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

import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemPublicationService;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;

import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static java.util.Objects.requireNonNull;

/** Comments on a Jira ticket as the user. Each attempt has an operation of its own, which the connector posts once. */
@Component
class TicketCommentStep
        implements StepWork
{
    private final JiraService jira;
    private final JiraClient client;

    TicketCommentStep(JiraService jira, JiraClient client)
    {
        this.jira = requireNonNull(jira, "jira is null");
        this.client = requireNonNull(client, "client is null");
    }

    @Override
    public Class<TicketComment> kind()
    {
        return TicketComment.class;
    }

    @Override
    public StepAction check(String workspaceId, StepAction action)
    {
        TicketComment comment = (TicketComment) action;
        jira.requireAllowed(workspaceId, comment.cloudId());
        jira.requireSignedIn(comment.connectionId(), comment.cloudId());
        // The key that the user reads is that of the ticket which gets the comment.
        JiraIssue ticket = ticket(comment);
        return new TicketComment(ticket.connectionId(), ticket.cloudId(), ticket.id(), ticket.key(), comment.text());
    }

    @Override
    public Outcome run(PullRequestStep step, Optional<PullRequest> pullRequest)
    {
        TicketComment comment = (TicketComment) step.action();
        AtomicBoolean asked = new AtomicBoolean();
        Optional<String> address = Optional.empty();
        try {
            jira.requireAllowed(step.workspaceId(), comment.cloudId());
            address = Optional.of(ticket(comment).url());
            client.comment(comment.connectionId(), comment.cloudId(), comment.issueId(), comment.text(), ImmutableMap.of(),
                    stableId("step:" + step.id() + ":" + step.attempt()).toString(), Optional.empty(), () -> asked.set(true));
            return Outcome.done(address);
        }
        catch (RuntimeException failure) {
            String lost = "Jira did not answer, so the comment may be there already. Look at " + comment.key() + " first.";
            return nothingSent(failure, asked.get()) ? Outcome.failed(failure) : new Outcome(State.UNSURE, Optional.of(lost), address);
        }
    }

    /** Whether Jira surely has no comment. A conflict says that this attempt was sent before, and nobody knows how that ended. */
    private static boolean nothingSent(RuntimeException failure, boolean asked)
    {
        boolean conflict = failure instanceof ResponseStatusException answer && answer.getStatusCode().isSameCodeAs(HttpStatus.CONFLICT);
        return WorkItemPublicationService.refused(failure) || !asked && !conflict;
    }

    /** The ticket as it is saved. One that Shifting has not seen is read once, since only a saved one can get a comment. */
    private JiraIssue ticket(TicketComment comment)
    {
        try {
            return jira.issue(comment.connectionId(), comment.cloudId(), comment.issueId());
        }
        catch (ResponseStatusException notSeen) {
            return jira.refreshIssue(comment.connectionId(), comment.cloudId(), comment.issueId());
        }
    }
}
