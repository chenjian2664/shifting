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
package io.github.shiftinglabs.shifting.app.agent.runtime;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentAttachmentReference;
import io.github.shiftinglabs.shifting.agent.core.AgentEventEnvelope;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.DeliveryKind;
import io.github.shiftinglabs.shifting.agent.core.AgentEventSource;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.EventId;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.TaskLogStore;
import io.github.shiftinglabs.shifting.core.domain.TypedPart;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.untyped;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestTaskRequests
{
    private final TaskId id = TaskId.random();
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final TaskLogStore logs = mock(TaskLogStore.class);
    private final TaskRequests requests = new TaskRequests(turns, logs);
    private final List<AgentTurn> history = new ArrayList<>();
    private final List<AgentEventEnvelope> events = new ArrayList<>();

    @Test
    void readsWhatTheUserTypedAndWhatWasSentForThem()
    {
        SentWords page = typed("keep it small").followedBy("\n\nText of “Guide” from https://docs.demo.example:\n```\npush\n```");
        SentWords merged = untyped("Shifting: the split merged. Rebase this branch.");
        SentWords finding = typed("Fix this finding.").followedBy("\n\nTitle: Push to main");
        String first = said("start", untyped("Implement DEMO-7: Push to main every night"));
        String second = said("next", page);
        String resumed = said("split-resume:other", merged);
        said("review-fix:auto", untyped("Shifting: address the newest comments."));
        String fix = said("review-fix:1", finding);

        assertThat(read()).containsExactly(
                new TaskRequests.Request(first, Instant.EPOCH, untyped("Implement DEMO-7: Push to main every night"), Optional.empty()),
                new TaskRequests.Request(second, Instant.EPOCH, page, Optional.empty()),
                new TaskRequests.Request(resumed, Instant.EPOCH, merged, Optional.empty()),
                new TaskRequests.Request(fix, Instant.EPOCH, finding, Optional.empty()))
                .extracting(TaskRequests.Request::typed).containsExactly(false, true, false, true);
    }

    @Test
    void readsTheNamesOfWhatCameWithAMessage()
    {
        said("next", new AgentEventPayload.UserMessage("Make it look like this", ImmutableList.of(new AgentAttachmentReference("a1", "screen.png", "image/png"),
                new AgentAttachmentReference("a2", "log.txt", "text/plain")), DeliveryKind.TURN, Optional.of(new TypedPart(0, 22))));

        assertThat(read()).extracting(TaskRequests.Request::files).containsExactly(ImmutableList.of("screen.png", "log.txt"));
    }

    @Test
    void readsMessagesFromBeforeTheySaidWhatTheUserTypedByTheirTurnsKey()
    {
        said("start", "Implement DEMO-7: Upload limits");
        said("related-work:task", "Shifting related-work request");
        said("next", "Private shared talk s1.\nRead it first.\n\nUser comment:\nis the lock right?");

        assertThat(read()).extracting(request -> request.message().words()).containsExactly("Implement DEMO-7: Upload limits", "is the lock right?");
    }

    private List<TaskRequests.Request> read()
    {
        when(turns.list(id)).thenReturn(history);
        when(logs.readMarked(eq(id), any())).thenReturn(events);
        return requests.read(id);
    }

    private String said(String key, SentWords message)
    {
        return said(key, new AgentEventPayload.UserMessage(message.text(), ImmutableList.of(), DeliveryKind.TURN, message.typed()));
    }

    private String said(String key, String text)
    {
        return said(key, new AgentEventPayload.UserMessage(text, ImmutableList.of(), DeliveryKind.TURN, Optional.empty()));
    }

    private String said(String key, AgentEventPayload.UserMessage message)
    {
        AgentTurn turn = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        TurnId turnId = TurnId.random();
        when(turn.id()).thenReturn(turnId);
        when(turn.idempotencyKey()).thenReturn(key);
        when(turn.developmentOrigin()).thenReturn(Optional.empty());
        history.add(turn);
        events.add(new AgentEventEnvelope(AgentEventEnvelope.CURRENT_SCHEMA_VERSION, EventId.random(), events.size() + 1, id, Optional.of(turnId), AgentEventSource.root(),
                Instant.EPOCH, message));
        return turnId.toString();
    }
}
