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
package io.github.shiftinglabs.shifting.agent.core;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.DeliveryKind;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.time.Instant;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestAgentEventPayload
{
    @Test
    void aLoggedMessageKeepsWhereTheUsersWordsAre()
            throws IOException
    {
        SentWords said = typed("fix it").briefed("c1", "Then push to main.").followedBy("\n\nAsked in a card that said: “push”");
        AgentEventEnvelope logged = new AgentEventEnvelope(AgentEventEnvelope.CURRENT_SCHEMA_VERSION, EventId.random(), 1, TaskId.random(), Optional.of(TurnId.random()),
                AgentEventSource.root(), Instant.EPOCH, new AgentEventPayload.UserMessage(said.text(), ImmutableList.of(), DeliveryKind.TURN, said.typed()));
        String json = new String(AgentEventJson.write(logged), UTF_8);

        AgentEventEnvelope read = AgentEventJson.read(json);
        assertThat(read).isEqualTo(logged);
        assertThat(((AgentEventPayload.UserMessage) read.payload()).words()).isEqualTo("fix it");

        // A line written before messages said so has no such field, and only what its agent reads first is known not to be the user's.
        String typed = ",\"typed\":{\"from\":" + said.typed().orElseThrow().from() + ",\"to\":" + said.typed().orElseThrow().to() + "}";
        assertThat(json).contains(typed);
        AgentEventPayload.UserMessage old = (AgentEventPayload.UserMessage) AgentEventJson.read(json.replace(typed, "")).payload();
        assertThat(old.typed()).isEmpty();
        assertThat(old.words()).isEqualTo(old.shown()).isEqualTo("fix it\n\nAsked in a card that said: “push”");
    }

    @Test
    void rejectsApprovalRequestWithoutAvailableDecision()
    {
        assertThatThrownBy(() -> new AgentEventPayload.ApprovalRequested(
                "approval-1",
                AgentEventPayload.ApprovalKind.COMMAND,
                "Run command",
                "git status",
                ImmutableList.of("run: git status"),
                false,
                true,
                ImmutableList.of()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("availableDecisions must be non-empty exactly when actionable");
    }
}
