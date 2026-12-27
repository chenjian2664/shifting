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

import java.util.List;
import java.util.Optional;
import java.util.function.Predicate;

import static com.google.common.base.Preconditions.checkArgument;
import static java.util.Objects.requireNonNull;

/** Supplies frozen reference data, repository guidelines, memory and review context, at an accepted turn's provider launch boundary. */
@FunctionalInterface
public interface ReviewTurnInputResolver
{
    /**
     * Composes the provider input after turn acceptance, including when queued input starts or resumes.
     *
     * <p>The application resolves the accepted assignment and persists the exact reference binding
     * before returning. The original message remains the transcript input; additional reference
     * bodies belong to the review snapshot. Ordinary tasks and context-disabled runs return it
     * unchanged. This method runs outside the task monitor and provider session, without an enclosing
     * transaction. The caller rechecks cancellation and worktree ownership before provider launch.
     *
     * <p>Preparation is not proof of provider delivery. The existing turn's delivery-start timestamp,
     * known-unsent flag, and provider reference retain that distinction; preparation must neither
     * submit input itself nor retry a submission with an uncertain result.
     *
     * @param task task owning the accepted turn and its worktree claim
     * @param turn persisted accepted turn whose immutable settings govern this launch
     * @param message original accepted input, before any review reference data
     * @param words what the user typed of it
     * @return nonblank complete provider input with bounded, delimited reference material
     * @throws RuntimeException when required reference preparation fails; the provider is not started
     */
    String prepare(AgentTask task, AgentTurn turn, String message, String words);

    /**
     * Refuses a message that brings along something the task's repository may not have, before it is saved, wherever the task stands.
     *
     * @throws IllegalArgumentException with the reason, when it does
     */
    default void checkMessage(AgentTask task, SentWords message) {}

    /** The same for a message that the agent gets now, so from then on the task has what it brings along. */
    default void acceptMessage(AgentTask task, SentWords message)
    {
        checkMessage(task, message);
    }

    /**
     * Refuses words that the running turn may not get, before they are saved or sent.
     *
     * @throws AgentConflictException when it may not
     */
    default void checkSteer(AgentTask task, SentWords words) {}

    /** Called once the agent has a message that the user added to its running turn, or may have it, and the log holds it. A failure here changes nothing. */
    default void added(AgentTask task, SentWords message) {}

    /** Called after the provider acknowledged the exact prepared input; usage bookkeeping must not affect the running turn. */
    default void delivered(AgentTask task, AgentTurn turn) {}

    /** Called once a turn has ended and its events are in the task log; it must neither fail nor delay the turn's settlement. */
    default void finished(AgentTask task, AgentTurn turn) {}

    /**
     * Reads the reference data that goes with every accepted turn's provider input: what the work started from, before the message,
     * and after it the repository's guideline files at a commit the turn cannot change, then the repository memories that match the
     * turn. It runs before {@link #prepare} and never fails the turn: a part that cannot be read is left out.
     */
    default Reference reference(AgentTask task, AgentTurn turn)
    {
        return Reference.NONE;
    }

    /**
     * The latest turn the provider acknowledged that carried a kind of reference data, while that data is still in the task's one
     * conversation word for word: neither that turn nor any since compacted it. A turn can then leave the same data out.
     *
     * @param turns the task's turns, oldest first
     * @param carried whether a turn carried that kind of reference data
     */
    static Optional<AgentTurn> stillInConversation(List<AgentTurn> turns, Predicate<AgentTurn> carried)
    {
        if (turns.isEmpty()) {
            return Optional.empty();
        }
        var lane = turns.getLast().settings().flatMap(AgentTurnSettings::laneId);
        for (AgentTurn turn : turns.reversed()) {
            if (!turn.settings().flatMap(AgentTurnSettings::laneId).equals(lane)) {
                return Optional.empty();
            }
            if (turn.metrics().counters().compactions() > 0) {
                return Optional.empty();
            }
            if (turn.providerTurnReference().isPresent() && carried.test(turn)) {
                return Optional.of(turn);
            }
        }
        return Optional.empty();
    }

    /**
     * The guideline files and memories a turn carries, by path and as delivered, and the delimited reference text that carries them.
     *
     * @param start what the work started from, when this turn tells the agent
     * @param before that as the agent reads it, or a few lines on where its work stands, in front of everything else
     */
    record Reference(List<String> guidelines, List<TurnMemory> memories, String text, Optional<TurnStart> start, String before)
    {
        public static final Reference NONE = new Reference(ImmutableList.of(), ImmutableList.of(), "");

        public Reference
        {
            guidelines = ImmutableList.copyOf(guidelines);
            memories = ImmutableList.copyOf(memories);
            requireNonNull(text, "text is null");
            checkArgument((guidelines.isEmpty() && memories.isEmpty()) == text.isEmpty(), "reference parts and text disagree");
            requireNonNull(start, "start is null");
            requireNonNull(before, "before is null");
            checkArgument(start.isEmpty() || !before.isEmpty(), "the start has no text");
        }

        public Reference(List<String> guidelines, List<TurnMemory> memories, String text)
        {
            this(guidelines, memories, text, Optional.empty(), "");
        }

        public Reference(Optional<TurnStart> start, String before)
        {
            this(ImmutableList.of(), ImmutableList.of(), "", start, before);
        }

        /** This reference followed by another, as one block of reference data. Only one of them has something in front. */
        public Reference plus(Reference next)
        {
            String joined = text.isEmpty() || next.text().isEmpty() ? text + next.text() : text + "\n\n" + next.text();
            Reference tells = before.isEmpty() ? next : this;
            return new Reference(ImmutableList.<String>builder().addAll(guidelines).addAll(next.guidelines()).build(),
                    ImmutableList.<TurnMemory>builder().addAll(memories).addAll(next.memories()).build(), joined, tells.start(), tells.before());
        }

        public String append(String message)
        {
            return text.isEmpty() ? message : message + "\n\n" + text;
        }

        /** The whole input with what the work started from in front, which no reader of the message may take for the user's words. */
        public String prepend(String input)
        {
            return before.isEmpty() ? input : before + "\n\n" + input;
        }
    }
}
