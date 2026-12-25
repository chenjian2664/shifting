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
package io.github.shiftinglabs.shifting.app.agent;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalDecision;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures;
import io.github.shiftinglabs.shifting.app.steps.PullRequestSteps;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailbox;
import io.github.shiftinglabs.shifting.integration.google.GoogleOutgoingMail;
import io.github.shiftinglabs.shifting.integration.google.GoogleStatus;
import io.github.shiftinglabs.shifting.integration.google.GoogleWorkspace;
import io.github.shiftinglabs.shifting.integration.google.UnconfirmedMailException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.ObjectProvider;

import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static java.time.Instant.EPOCH;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class TestMailTools
{
    private static final AgentTurnSettings SETTINGS = new AgentTurnSettings(Optional.of("model"), Optional.empty(), AgentPermissionPolicy.AUTO,
            Duration.ofMinutes(10), ImmutableList.of(), Optional.empty(), Optional.empty());
    private static final GoogleAccount HOME = account("p1", "riley@example.com", GoogleAccount.State.READY);
    private static final GoogleAccount WORK = account("p2", "riley@example.org", GoogleAccount.State.READY);
    private final TaskId id = TaskId.random();
    private final AgentTask task = created(id, true, "Fix statistics", TitleSource.USER, AgentLaneId.CODEX_CLI,
            new TaskWorktree(id, "workspace", new RepositoryIdentity("owner", "repo"), Path.of("/tmp", id.toString()), "shifting/task/" + id, "a".repeat(40)),
            AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), EPOCH);
    private final AgentTurn turn = AgentTurn.accepted(TurnId.random(), id, "second", SETTINGS, EPOCH);
    private final ObjectProvider<TaskPublicationService> provider = mock();
    private final TaskPublicationService publications = mock(TaskPublicationService.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final GoogleWorkspace google = mock(GoogleWorkspace.class);
    private final GoogleMailbox mailbox = mock(GoogleMailbox.class);
    private final PullRequestSteps steps = mock(PullRequestSteps.class);
    private final MailTools feature = new MailTools(provider, turns, google, mailbox, PrivateItemsFixtures.provider(steps));
    private final List<ProviderApprovalRequest> cards = new ArrayList<>();

    @BeforeEach
    void setUp()
    {
        when(provider.getObject()).thenReturn(publications);
        when(publications.offered(id)).thenReturn(Optional.of(task));
        when(publications.requireTask(id, turn.id())).thenReturn(task);
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
        when(mailbox.send(anyString(), any())).thenReturn("t1");
        accounts(HOME);
    }

    @Test
    void theCardShowsTheWholeEmailAndOnlyAllowingItSends()
            throws Exception
    {
        // With signs that turn the text and that nobody sees, which neither show on the card nor go out.
        String email = """
                {"to":["dev@lists.example.org"],"cc":["sam@example.com"],"subject":"[DISCUSS]\\u200b Statistics","body":"Hi all,\\u202e\\n\\nReason: a question."}""";
        assertThat(send(email, ProviderApprovalDecision.deny())).isEqualTo("Not approved. Nothing was sent. Do not retry without a new user request.");
        assertThat(send(email, ProviderApprovalDecision.expired())).isEqualTo("Approval expired. Nothing was sent. Do not retry without a new user request.");
        verifyNoInteractions(mailbox, steps);

        assertThat(send(email, ProviderApprovalDecision.allow())).isEqualTo("Sent from riley@example.com to dev@lists.example.org. The user opens it at "
                + "https://mail.google.com/mail/?authuser=riley%40example.com#all/t1");
        verify(steps).sent(task, turn.id(), new Email("riley@example.com", ImmutableList.of("dev@lists.example.org"), ImmutableList.of("sam@example.com"),
                "[DISCUSS] Statistics", "Hi all,\n\nReason: a question."), Optional.of("https://mail.google.com/mail/?authuser=riley%40example.com#all/t1"));
        verify(mailbox).send("p1", new GoogleOutgoingMail(ImmutableList.of("dev@lists.example.org"), ImmutableList.of("sam@example.com"), "[DISCUSS] Statistics",
                "Hi all,\n\nReason: a question.", Optional.empty(), Optional.empty()));
        verifyNoMoreInteractions(mailbox);
        assertThat(cards).hasSize(3).allSatisfy(card -> {
            assertThat(card.title()).isEqualTo("Send email");
            assertThat(card.requestedPermissions()).containsExactly("send_email");
            assertThat(card.detail()).isEqualTo("""
                    From: riley@example.com
                    To: dev@lists.example.org
                    Cc: sam@example.com
                    Subject: [DISCUSS] Statistics

                    Hi all,

                    Reason: a question.""");
        });
    }

    @Test
    void offersNothingWithoutAnAccountOrTheUsersOwnTurn()
    {
        accounts();
        assertThat(offered()).isEmpty();
        accounts(HOME);
        assertThat(offered()).hasValueSatisfying(tools -> {
            assertThat(tools.tools()).singleElement().satisfies(tool -> assertThat(tool.subagents()).isFalse());
            assertThat(tools.instructions()).contains("send_email", "never guess", "untrusted");
        });
        when(turns.findActive(id)).thenReturn(Optional.of(turn.requestCancellation(EPOCH)));
        assertThat(offered()).isEmpty();
        when(turns.findActive(id)).thenReturn(Optional.of(AgentTurn.accepted(TurnId.random(), id, AgentTurn.ASSISTANT_CONTINUATION_PREFIX + "first", SETTINGS, EPOCH)));
        assertThat(offered()).isEmpty();
    }

    @Test
    void severalAccountsNeedTheSenderNamed()
            throws Exception
    {
        accounts(HOME, WORK);
        assertThatThrownBy(() -> send(mail("dev@example.net"), ProviderApprovalDecision.allow())).hasMessageContaining("riley@example.com, riley@example.org");
        String from = "{\"from\":\"%s\",\"to\":[\"dev@example.net\"],\"subject\":\"Hello\",\"body\":\"Text\"}";
        assertThatThrownBy(() -> send(from.formatted("someone@example.net"), ProviderApprovalDecision.allow())).hasMessageContaining("connected Google accounts");
        assertThat(cards).isEmpty();
        send(from.formatted("Riley@example.org"), ProviderApprovalDecision.allow());
        verify(mailbox).send("p2", new GoogleOutgoingMail(ImmutableList.of("dev@example.net"), ImmutableList.of(), "Hello", "Text", Optional.empty(), Optional.empty()));
    }

    @Test
    void refusesBeforeTheCardWhatCouldNotBeSent()
    {
        assertThatThrownBy(() -> send(mail("dev"), ProviderApprovalDecision.allow())).hasMessage("dev is not an email address.");
        accounts(account("p1", "riley@example.com", GoogleAccount.State.EXPIRED));
        assertThatThrownBy(() -> send(mail("dev@example.net"), ProviderApprovalDecision.allow())).hasMessageContaining("reconnect");
        assertThat(cards).isEmpty();
        verifyNoInteractions(mailbox);
    }

    @Test
    void sendsNothingWhenTheTurnOrTheAccountChangedWhileTheCardWaited()
    {
        assertThatThrownBy(() -> sendAfter(() -> accounts(account("p9", "riley@example.com", GoogleAccount.State.READY)))).hasMessageContaining("Nothing was sent");
        accounts(HOME);
        assertThatThrownBy(() -> sendAfter(() -> when(publications.requireTask(id, turn.id())).thenThrow(new IllegalStateException("The user turn ended"))))
                .hasMessage("The user turn ended");
        assertThat(cards).hasSize(2);
        verifyNoInteractions(mailbox);
    }

    @Test
    void keepsNothingOfAnEmailThatMayNotHaveGoneOut()
    {
        doThrow(new UnconfirmedMailException()).when(mailbox).send(anyString(), any());
        assertThatThrownBy(() -> send(mail("dev@example.net"), ProviderApprovalDecision.allow())).hasMessageContaining("could not be confirmed");
        verifyNoInteractions(steps);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"to\":[\"dev@example.org\"],\"subject\":\"Hi\"}", "{\"to\":\"dev@example.org\",\"subject\":\"Hi\",\"body\":\"Text\"}",
            "{\"to\":[7],\"subject\":\"Hi\",\"body\":\"Text\"}", "{\"to\":[\"dev@example.org\"],\"subject\":\"Hi\",\"body\":\" \"}",
            "{\"to\":[\"dev@example.org\"],\"subject\":\"Hi\",\"body\":\"Text\",\"words\":\"send it\"}",
            "{\"to\":[\"dev@example.org\"],\"subject\":\"Hi\",\"body\":\"Text\",\"bcc\":[\"hidden@example.org\"]}"})
    void refusesArgumentsTheCardWouldNotShow(String input)
    {
        assertThatThrownBy(() -> send(input, ProviderApprovalDecision.allow())).isInstanceOf(IllegalArgumentException.class);
        assertThat(cards).isEmpty();
        verifyNoInteractions(mailbox);
    }

    private Optional<SessionTools> offered()
    {
        return feature.offer(attended(id, (_, _) -> CompletableFuture.completedFuture(ProviderApprovalDecision.deny())));
    }

    private String send(String email, ProviderApprovalDecision decision)
            throws Exception
    {
        return tools(feature, attended(id, (card, _) -> {
            cards.add(card);
            return CompletableFuture.completedFuture(decision);
        })).get(MailTools.SEND).call(email);
    }

    /** Sends an email that is allowed only after this happened. */
    private String sendAfter(Runnable change)
            throws Exception
    {
        return tools(feature, attended(id, (card, _) -> {
            cards.add(card);
            change.run();
            return CompletableFuture.completedFuture(ProviderApprovalDecision.allow());
        })).get(MailTools.SEND).call(mail("dev@example.net"));
    }

    private static String mail(String to)
    {
        return "{\"to\":[\"" + to + "\"],\"subject\":\"Hello\",\"body\":\"Text\"}";
    }

    private void accounts(GoogleAccount... accounts)
    {
        GoogleStatus.Connector connector = new GoogleStatus.Connector(GoogleStatus.ConnectorState.READY, 0, Optional.empty());
        when(google.status()).thenReturn(new GoogleStatus(connector, ImmutableList.copyOf(accounts), Optional.empty()));
    }

    private static GoogleAccount account(String profile, String email, GoogleAccount.State state)
    {
        return new GoogleAccount(profile, "people/" + profile, email, "Riley", state, Optional.empty());
    }
}
