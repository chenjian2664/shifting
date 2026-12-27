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
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentAttachmentReference;
import io.github.shiftinglabs.shifting.agent.core.AgentEventEnvelope;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.LogMark;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.TaskLogStore;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/** What a task's agent was asked, with what it answered. What Shifting sends on its own is left out, except for a task's first message. */
@Component
public class TaskRequests
{
    // Turns Shifting sends on its own. A message of one counts only when it holds words of the user's, such as a finding they had fixed.
    private static final List<String> MACHINE_TURNS = ImmutableList.of("review-fix:", "assistant-continuation:", "related-work:", "ci-restart:", "ci-autofix:");

    private final AgentTurnStore turns;
    private final TaskLogStore logs;

    public TaskRequests(AgentTurnStore turns, TaskLogStore logs)
    {
        this.turns = requireNonNull(turns, "turns is null");
        this.logs = requireNonNull(logs, "logs is null");
    }

    /**
     * One message to the agent.
     *
     * @param turnId the turn it started
     * @param message what was sent; none of it is the user's when a Start button, a rule or another agent wrote it
     * @param answer the agent's final answer of that turn, once it gave one
     * @param files the names of the pictures and files that came with the message
     */
    public record Request(String turnId, Instant at, SentWords message, Optional<String> answer, List<String> files)
    {
        public Request(String turnId, Instant at, SentWords message, Optional<String> answer)
        {
            this(turnId, at, message, answer, ImmutableList.of());
        }

        public Request
        {
            requireNonNull(turnId, "turnId is null");
            requireNonNull(at, "at is null");
            requireNonNull(message, "message is null");
            requireNonNull(answer, "answer is null");
            files = ImmutableList.copyOf(files);
        }

        /** Whether the user typed any of it. */
        public boolean typed()
        {
            return !message.words().isBlank();
        }

        /** The user's words, then what stood beside them as a quote. */
        public String quoted()
        {
            String words = message.words().strip();
            String beside = message.beside();
            return words.isEmpty() || beside.isEmpty() ? words + beside : words + "\n\n" + beside.lines().map(line -> "> " + line).collect(joining("\n"));
        }
    }

    /** The messages, oldest first; none once the task's log is no longer kept. */
    public List<Request> read(TaskId taskId)
    {
        List<AgentTurn> all = turns.list(taskId);
        Set<String> theirs = all.stream()
                .filter(turn -> turn.developmentOrigin().isEmpty() && MACHINE_TURNS.stream().noneMatch(turn.idempotencyKey()::startsWith))
                .map(turn -> turn.id().toString())
                .collect(ImmutableSet.toImmutableSet());
        Optional<String> first = all.stream().findFirst().map(turn -> turn.id().toString());
        Map<String, String> answers = new HashMap<>();
        List<AgentEventEnvelope> said = new ArrayList<>();
        // The log's index gives every turn's words and final answer, however long the task ran.
        for (AgentEventEnvelope event : logs.readMarked(taskId, EnumSet.of(LogMark.USER, LogMark.ANSWER))) {
            if (event.turnId().isEmpty()) {
                continue;
            }
            if (event.payload() instanceof AgentEventPayload.UserMessage) {
                said.add(event);
            }
            event.rootAnswer().ifPresent(answer -> answers.put(event.turnId().orElseThrow().toString(), answer));
        }
        ImmutableList.Builder<Request> requests = ImmutableList.builder();
        for (AgentEventEnvelope event : said) {
            AgentEventPayload.UserMessage message = (AgentEventPayload.UserMessage) event.payload();
            String turn = event.turnId().orElseThrow().toString();
            // A message from before messages said what the user typed has only its turn to go by.
            boolean counts = theirs.contains(turn) || message.typed().isPresent() && (!message.words().isBlank() || first.equals(Optional.of(turn)));
            if (counts) {
                requests.add(new Request(turn, event.occurredAt(), message.sent(), Optional.ofNullable(answers.get(turn)),
                        message.attachments().stream().map(AgentAttachmentReference::name).collect(ImmutableList.toImmutableList())));
            }
        }
        return requests.build();
    }
}
