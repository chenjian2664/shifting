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

import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailbox;
import io.github.shiftinglabs.shifting.integration.google.GoogleOutgoingMail;
import io.github.shiftinglabs.shifting.integration.google.GoogleWorkspace;
import io.github.shiftinglabs.shifting.integration.google.UnconfirmedMailException;
import org.springframework.stereotype.Component;

import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.app.workitem.WorkItemPublicationService.reason;
import static java.util.Objects.requireNonNull;

/** Sends an email from one of the user's Google accounts. Google cannot be asked whether it has one, so in doubt it goes out only once. */
@Component
class EmailStep
        implements StepWork
{
    private final GoogleWorkspace google;
    private final GoogleMailbox mailbox;

    EmailStep(GoogleWorkspace google, GoogleMailbox mailbox)
    {
        this.google = requireNonNull(google, "google is null");
        this.mailbox = requireNonNull(mailbox, "mailbox is null");
    }

    @Override
    public Class<Email> kind()
    {
        return Email.class;
    }

    @Override
    public StepAction check(String workspaceId, StepAction action)
    {
        Email email = (Email) action;
        String from = sender(email).email();
        outgoing(email).check();
        return new Email(from, email.to(), email.cc(), email.subject(), email.body());
    }

    @Override
    public Outcome run(PullRequestStep step, Optional<PullRequest> pullRequest)
    {
        Email email = (Email) step.action();
        try {
            GoogleAccount account = sender(email);
            return Outcome.done(Optional.of(account.threadPage(mailbox.send(account.profile(), outgoing(email)))));
        }
        catch (UnconfirmedMailException lost) {
            return Outcome.unsure(reason(lost));
        }
        catch (RuntimeException refused) {
            return Outcome.failed(refused);
        }
    }

    private GoogleAccount sender(Email email)
    {
        GoogleAccount account = google.status().accounts().stream().filter(connected -> connected.email().equalsIgnoreCase(email.from())).findFirst()
                .orElseThrow(() -> new IllegalArgumentException(email.from() + " is not connected. Add it in Settings → Integrations → Google Workspace."));
        checkArgument(account.state() == GoogleAccount.State.READY, "The Google sign-in for %s ended. Reconnect it in Settings → Integrations → Google Workspace.",
                account.email());
        return account;
    }

    private static GoogleOutgoingMail outgoing(Email email)
    {
        return new GoogleOutgoingMail(email.to(), email.cc(), email.subject(), email.body(), Optional.empty(), Optional.empty());
    }
}
