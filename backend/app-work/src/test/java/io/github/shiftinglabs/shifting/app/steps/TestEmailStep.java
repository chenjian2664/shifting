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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.steps.StepWork.Outcome;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailbox;
import io.github.shiftinglabs.shifting.integration.google.GoogleOutgoingMail;
import io.github.shiftinglabs.shifting.integration.google.GoogleSentMail;
import io.github.shiftinglabs.shifting.integration.google.GoogleStatus;
import io.github.shiftinglabs.shifting.integration.google.GoogleWorkspace;
import io.github.shiftinglabs.shifting.integration.google.UnconfirmedMailException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TestEmailStep
{
    private static final Email EMAIL = new Email("ana@demo.example", ImmutableList.of("cleo@demo.example"), ImmutableList.of("ben@demo.example"), "Upload limits",
            "20 MB works now.");

    private final GoogleWorkspace google = mock(GoogleWorkspace.class);
    private final GoogleMailbox mailbox = mock(GoogleMailbox.class);
    private final EmailStep emails = new EmailStep(google, mailbox);

    @BeforeEach
    void setUp()
    {
        account(GoogleAccount.State.READY);
        when(mailbox.send(anyString(), any())).thenReturn(new GoogleSentMail("m1", "t1"));
    }

    @Test
    void whatCannotBeSentIsRefusedBeforeItIsPlanned()
    {
        assertThat(emails.check("workspace", new Email("Ana@demo.example", EMAIL.to(), EMAIL.cc(), EMAIL.subject(), EMAIL.body()))).isEqualTo(EMAIL);
        assertThatThrownBy(() -> emails.check("workspace", new Email("kim@demo.example", EMAIL.to(), EMAIL.cc(), EMAIL.subject(), EMAIL.body())))
                .hasMessage("kim@demo.example is not connected. Add it in Settings → Integrations → Google Workspace.");
        assertThatThrownBy(() -> emails.check("workspace", new Email(EMAIL.from(), ImmutableList.of("cleo"), EMAIL.cc(), EMAIL.subject(), EMAIL.body())))
                .hasMessage("cleo is not an email address.");
        account(GoogleAccount.State.EXPIRED);
        assertThatThrownBy(() -> emails.check("workspace", EMAIL))
                .hasMessage("The Google sign-in for ana@demo.example ended. Reconnect it in Settings → Integrations → Google Workspace.");
        verify(mailbox, never()).send(anyString(), any());
    }

    @Test
    void sendsExactlyWhatWasPlannedOnce()
    {
        assertThat(run()).isEqualTo(Outcome.done(Optional.of("https://mail.google.com/mail/?authuser=ana%40demo.example#all/t1")));
        verify(mailbox).send("profile", new GoogleOutgoingMail(EMAIL.to(), EMAIL.cc(), EMAIL.subject(), EMAIL.body(), Optional.empty(), Optional.empty()));
    }

    @Test
    void anEndedSignInSaysHowToGoOnAndARefusalWhy()
    {
        // Shifting learns that a sign-in ended only when a call fails.
        doThrow(new IllegalStateException("The Google sign-in for ana@demo.example ended. Reconnect it in Settings.")).when(mailbox).send(anyString(), any());
        assertThat(run()).isEqualTo(Outcome.failed("The Google sign-in for ana@demo.example ended. Reconnect it in Settings."));
        account(GoogleAccount.State.EXPIRED);
        assertThat(run()).isEqualTo(Outcome.failed("The Google sign-in for ana@demo.example ended. Reconnect it in Settings → Integrations → Google Workspace."));
        verify(mailbox).send(anyString(), any());
    }

    @Test
    void aLostAnswerIsUnsure()
    {
        doThrow(new UnconfirmedMailException()).when(mailbox).send(anyString(), any());
        assertThat(run()).isEqualTo(Outcome.unsure("Google did not answer, so the email may have gone out already. Look at Sent in Gmail first."));
    }

    private Outcome run()
    {
        Instant now = Instant.EPOCH;
        return emails.run(new PullRequestStep("step", "workspace", Optional.of("PULL:8:40"), Optional.empty(), Optional.empty(), Moment.MERGED, EMAIL, Author.USER,
                Optional.empty(), State.STARTED, Optional.empty(), 1, Optional.empty(), Optional.empty(), 1, now, now), Optional.empty());
    }

    private void account(GoogleAccount.State state)
    {
        GoogleAccount account = new GoogleAccount("profile", "people/ana", "ana@demo.example", "Ana", state, Optional.empty());
        when(google.status()).thenReturn(new GoogleStatus(new GoogleStatus.Connector(GoogleStatus.ConnectorState.READY, 0, Optional.empty()), ImmutableList.of(account),
                Optional.empty()));
    }
}
