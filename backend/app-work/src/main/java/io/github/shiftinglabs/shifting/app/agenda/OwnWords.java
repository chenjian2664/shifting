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
package io.github.shiftinglabs.shifting.app.agenda;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentTurnOrigin;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.app.service.recent.PrMovement;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineComment;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/**
 * What others said on the user's own pull request that nothing answered yet. A push answers what came before it, but one a task made
 * answers only what was said before the task was asked: the task never saw what came while it worked.
 */
@Component
class OwnWords
{
    private final AgentTurnStore turns;
    private final TaskPullRequestOwnership ownership;

    OwnWords(AgentTurnStore turns, TaskPullRequestOwnership ownership)
    {
        this.turns = requireNonNull(turns, "turns is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
    }

    /** The task's work behind a push: when the user asked for it, and when it ended, if it has. */
    record Run(Instant asked, Optional<Instant> ended) {}

    /** Someone's words that wait on the user. */
    record Words(String from, Instant at) {}

    /** The task's work that made the pull request's last push; empty when the user, or nothing known, made it. */
    Optional<Run> lastPush(PullRequest pr, Optional<String> workspaceId)
    {
        if (pr.headPushedAt() == null || workspaceId.isEmpty()) {
            return Optional.empty();
        }
        Instant pushed = pr.headPushedAt();
        return ownership.taskIds(workspaceId.orElseThrow(), pr.number()).stream()
                .map(id -> turns.list(TaskId.valueOf(id)))
                .flatMap(history -> history.stream().filter(turn -> ranAt(turn, pushed)).map(turn -> run(turn, history)))
                .max(Comparator.comparing(Run::asked));
    }

    private static boolean ranAt(AgentTurn turn, Instant moment)
    {
        return !turn.createdAt().isAfter(moment) && turn.endedAt().filter(moment::isAfter).isEmpty();
    }

    /** A step Shifting ran itself, such as publishing, belongs to the turn the user asked for. */
    private static Run run(AgentTurn turn, List<AgentTurn> history)
    {
        Instant asked = turn.developmentOrigin().map(DevelopmentTurnOrigin::parentUserTurnId)
                .flatMap(parent -> history.stream().filter(each -> each.id().equals(parent)).findFirst())
                .map(AgentTurn::createdAt).orElse(turn.createdAt());
        return new Run(asked, turn.endedAt());
    }

    /** Until when the last push answers what was said; nothing is answered before a first push. */
    static Instant answeredUntil(PullRequest pr, Optional<Run> push)
    {
        return push.map(Run::asked).orElse(Optional.ofNullable(pr.headPushedAt()).orElse(Instant.EPOCH));
    }

    /** Each person's newest words that neither the push nor the user's own words answered, the newest person first. An approval asks for nothing. */
    static List<Words> unanswered(List<PrTimelineEvent> timeline, PullRequest pr, Optional<Run> push, String viewer)
    {
        Instant answered = answeredUntil(pr, push);
        List<Said> said = said(timeline);
        List<Said> yours = said.stream().filter(each -> each.by().equalsIgnoreCase(viewer)).collect(toImmutableList());
        Set<String> people = new LinkedHashSet<>();
        return said.stream()
                .filter(each -> !each.by().equalsIgnoreCase(viewer) && !each.bot() && !each.settled() && each.at().isAfter(answered))
                .filter(each -> yours.stream().noneMatch(reply -> reply.at().isAfter(each.at()) && answers(reply, each, push)))
                .sorted(Comparator.comparing(Said::at).reversed())
                .filter(each -> people.add(each.by()))
                .map(each -> new Words(each.by(), each.at()))
                .collect(toImmutableList());
    }

    /** The agent answers as the user while it works, so a reply it wrote then answers only where it was written. */
    private static boolean answers(Said reply, Said words, Optional<Run> push)
    {
        boolean agents = push.filter(run -> !reply.at().isBefore(run.asked()) && run.ended().filter(reply.at()::isAfter).isEmpty()).isPresent();
        return !agents || reply.thread().isPresent() && reply.thread().equals(words.thread());
    }

    /** Whether a stored review asked for changes, so what became of it can be told. */
    static boolean askedForChanges(List<PrTimelineEvent> timeline)
    {
        return timeline.stream().anyMatch(event -> "reviewed".equals(event.event()) && "CHANGES_REQUESTED".equalsIgnoreCase(event.payload().state()));
    }

    private record Said(String by, Instant at, boolean bot, boolean settled, Optional<Long> thread) {}

    private static List<Said> said(List<PrTimelineEvent> timeline)
    {
        List<Said> said = new ArrayList<>();
        for (PrTimelineEvent event : timeline) {
            switch (event.event()) {
                case "commented" -> add(said, event.actor(), event.timestamp(), event.payload().actorBot(), false, Optional.empty());
                // A review without words speaks through its threads.
                case "reviewed" -> {
                    boolean asks = "CHANGES_REQUESTED".equalsIgnoreCase(event.payload().state());
                    boolean quiet = "APPROVED".equalsIgnoreCase(event.payload().state()) || !asks && (event.body() == null || event.body().isBlank());
                    add(said, event.actor(), event.timestamp(), event.payload().actorBot(), quiet, Optional.empty());
                }
                case "review_thread" -> {
                    Optional<Long> thread = event.payload().comments().stream().findFirst().map(PrTimelineComment::remoteId);
                    event.payload().comments().forEach(comment -> add(said, comment.actor(), comment.timestamp(), comment.actorBot(), event.payload().resolved(), thread));
                }
                default -> {}
            }
        }
        return ImmutableList.copyOf(said);
    }

    private static void add(List<Said> said, String actor, Instant at, boolean bot, boolean settled, Optional<Long> thread)
    {
        if (actor != null && at != null) {
            said.add(new Said(actor, at, bot || PrMovement.bot(actor), settled, thread));
        }
    }
}
