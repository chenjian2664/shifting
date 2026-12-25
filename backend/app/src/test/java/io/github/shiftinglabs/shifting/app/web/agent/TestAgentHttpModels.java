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
package io.github.shiftinglabs.shifting.app.web.agent;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentApprovalEvents;
import io.github.shiftinglabs.shifting.agent.core.AgentEventEnvelope;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.AssistantMessage;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.MessageKind;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.MessagePhase;
import io.github.shiftinglabs.shifting.agent.core.AgentEventSource;
import io.github.shiftinglabs.shifting.agent.core.AgentHistoryPage;
import io.github.shiftinglabs.shifting.agent.core.ApprovalId;
import io.github.shiftinglabs.shifting.agent.core.ApprovalRequest;
import io.github.shiftinglabs.shifting.agent.core.EventId;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.spi.ProviderAgentEventSource;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.Instant;
import java.util.Optional;
import java.util.OptionalLong;

import static io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest.Decision.ALLOW_ONCE;
import static io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest.Decision.DENY;
import static org.assertj.core.api.Assertions.assertThat;

class TestAgentHttpModels
{
    private static final TaskId TASK = TaskId.random();
    private static final TurnId TURN = TurnId.random();

    @ParameterizedTest
    @EnumSource(ProviderApprovalRequest.Kind.class)
    void aCardKeepsItsKindWhereverItIsRead(ProviderApprovalRequest.Kind kind)
    {
        // The window draws what Shifting's own tools write as such, and Codex's requests as commands.
        ProviderApprovalRequest request = new ProviderApprovalRequest(kind, "Write in Slack", "ana in #uploads · Demo\n\nIt works now.", ImmutableList.of(),
                ImmutableList.of(ALLOW_ONCE, DENY), false, ProviderAgentEventSource.root(), Instant.EPOCH);
        ApprovalRequest pending = new ApprovalRequest(ApprovalId.random(), TASK, TURN, request, Instant.EPOCH.plusSeconds(60));
        assertThat(AgentHttpModels.pendingApproval(pending).approvalKind()).isEqualTo(kind.name());
        assertThat(AgentApprovalEvents.requested("approval", request).approvalKind().name()).isEqualTo(kind.name());
    }

    @Test
    void historyLeavesOutOnlyPiecesTheirCompletedMessageDirectlyReplaces()
    {
        AgentHistoryPage page = new AgentHistoryPage(ImmutableList.of(
                piece(11, "item-a", "Look"), piece(12, "item-a", "ing"), completed(13, "item-a", "Looking", MessagePhase.FINAL),
                piece(14, "item-b", "Run"), piece(15, "item-c", "Other"), completed(16, "item-b", "Running", MessagePhase.FINAL),
                piece(17, "item-d", "Answ"), completed(18, "item-d", "Answer", MessagePhase.PARTIAL),
                piece(19, "item-e", "Still streaming")), OptionalLong.of(400), OptionalLong.empty(), 19);

        AgentHttpModels.HistoryResponse history = AgentHttpModels.history(page);

        assertThat(history.events()).extracting(AgentHttpModels.EventResponse::sequence).containsExactly(13L, 14L, 15L, 16L, 18L, 19L);
        assertThat(history.firstSequence()).hasValue(11);
        assertThat(history.lastSequence()).hasValue(19);
        assertThat(history.beforeCursor()).contains("400");
        assertThat(AgentHttpModels.history(new AgentHistoryPage(ImmutableList.of(), OptionalLong.empty(), OptionalLong.empty(), 0)).firstSequence()).isEmpty();
    }

    private static AgentEventEnvelope piece(long sequence, String item, String text)
    {
        return envelope(sequence, item, Optional.empty(), new AssistantMessage(MessageKind.COMMENTARY, MessagePhase.PARTIAL, text));
    }

    private static AgentEventEnvelope completed(long sequence, String item, String text, MessagePhase phase)
    {
        return envelope(sequence, item, Optional.of("event-" + sequence), new AssistantMessage(MessageKind.COMMENTARY, phase, text));
    }

    private static AgentEventEnvelope envelope(long sequence, String item, Optional<String> providerEventId, AssistantMessage message)
    {
        AgentEventSource source = new AgentEventSource(Optional.of("thread"), Optional.empty(), Optional.empty(), Optional.empty(), Optional.of(item), providerEventId);
        return new AgentEventEnvelope(AgentEventEnvelope.CURRENT_SCHEMA_VERSION, EventId.random(), sequence, TASK, Optional.of(TURN), source,
                Instant.parse("2026-11-03T00:00:00Z"), message);
    }
}
