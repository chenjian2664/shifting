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
package io.github.shiftinglabs.shifting.app.progress;

import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentApproval;
import io.github.shiftinglabs.shifting.agent.core.AgentEventEnvelope;
import io.github.shiftinglabs.shifting.agent.core.AgentStorageException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.LogMark;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentApprovalStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.TaskLogStore;
import io.github.shiftinglabs.shifting.app.agent.RunningTask;
import io.github.shiftinglabs.shifting.app.agent.RunningTaskReader;
import io.github.shiftinglabs.shifting.app.agent.TurnSnapshots;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.End;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.How;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.Kind;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.Now;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.Step;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.What;
import io.github.shiftinglabs.shifting.core.domain.TurnSnapshot;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import io.github.shiftinglabs.shifting.core.review.ReviewStep;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.OptionalLong;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/**
 * How far a task's agent or an agent's review is, for its person to show others. Asked every few seconds while it's shown, it reads each task's log
 * once, and from then on only what's new in it.
 */
@Service
public class WorkProgressReader
{
    private static final Duration FOLLOWED = Duration.ofMinutes(30);
    /** How often the working files are compared while an agent changes them. */
    private static final Duration COMPARED = Duration.ofSeconds(20);
    /** Work that was asked for starts by then, or it was taken back. */
    private static final Duration STARTS = Duration.ofMinutes(1);
    private static final int PAGE = 500;

    private final AgentTaskStore tasks;
    private final AgentTurnStore turns;
    private final AgentApprovalStore approvals;
    private final TaskLogStore logs;
    private final TurnSnapshots snapshots;
    private final RunningTaskReader running;
    private final AgentReviewStore reviews;
    private final Clock clock;
    private final Cache<String, Followed> followed = CacheBuilder.newBuilder().expireAfterAccess(FOLLOWED).maximumSize(100).build();

    public WorkProgressReader(AgentTaskStore tasks, AgentTurnStore turns, AgentApprovalStore approvals, TaskLogStore logs, TurnSnapshots snapshots, RunningTaskReader running,
            AgentReviewStore reviews, Clock clock)
    {
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.approvals = requireNonNull(approvals, "approvals is null");
        this.logs = requireNonNull(logs, "logs is null");
        this.snapshots = requireNonNull(snapshots, "snapshots is null");
        this.running = requireNonNull(running, "running is null");
        this.reviews = requireNonNull(reviews, "reviews is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    private static final class Followed
    {
        private final StepTally tally;
        private OptionalLong read = OptionalLong.empty();
        private List<TurnSnapshot.File> files = ImmutableList.of();
        /** When the files were last compared, and up to which turn's end; nothing changes after that. */
        private Instant comparedAt = Instant.EPOCH;
        private Optional<AgentTurn> comparedTo = Optional.empty();

        Followed(Instant since)
        {
            this.tally = new StepTally(since.toEpochMilli());
        }
    }

    /** What a task did since then, or since its person last asked it for something; empty when there's no such task any more. */
    public Optional<WorkProgress> ofTask(TaskId id, Optional<Instant> asked)
    {
        Optional<AgentTask> found = tasks.find(id);
        Optional<RunningTask> row = running.find(id);
        if (found.isEmpty() || row.isEmpty() && asked.isEmpty()) {
            return Optional.empty();
        }
        AgentTask task = found.get();
        List<AgentTurn> stored = turns.list(id).stream().sorted(Comparator.comparing(AgentTurn::createdAt)).collect(toImmutableList());
        List<AgentTurn> all = stored.stream().filter(turn -> !turn.knownUnsent()).collect(toImmutableList());
        Instant since = asked.or(() -> all.reversed().stream().filter(turn -> turn.developmentOrigin().isEmpty()).findFirst().map(AgentTurn::createdAt)).orElse(task.createdAt());
        List<AgentTurn> work = all.stream().filter(turn -> !turn.createdAt().isBefore(since)).collect(toImmutableList());
        Followed known = followed.asMap().computeIfAbsent(id + "@" + since.toEpochMilli(), ignored -> new Followed(since));
        synchronized (known) {
            if (!work.isEmpty()) {
                read(id, work.getFirst(), known);
                compare(task, work, known);
            }
            Optional<AgentTurn> lost = stored.stream().filter(turn -> turn.knownUnsent() && !turn.createdAt().isBefore(since)).findFirst();
            return Optional.of(progress(task, work, row, since, lost, known));
        }
    }

    private void read(TaskId id, AgentTurn first, Followed known)
    {
        try {
            if (known.read.isEmpty()) {
                known.read = logs.readMarked(id, ImmutableSet.of(LogMark.TURN_STARTED)).stream()
                        .filter(event -> event.turnId().filter(first.id()::equals).isPresent())
                        .mapToLong(event -> event.sequence() - 1)
                        .findFirst();
            }
            while (known.read.isPresent()) {
                List<AgentEventEnvelope> page = logs.readAfter(id, known.read.getAsLong(), PAGE);
                if (page.isEmpty()) {
                    return;
                }
                page.forEach(known.tally::take);
                known.read = OptionalLong.of(page.getLast().sequence());
            }
        }
        catch (AgentStorageException ignored) {
            // A damaged log tells nothing more; how the work stands is known without it.
        }
    }

    private void compare(AgentTask task, List<AgentTurn> work, Followed known)
    {
        AgentTurn last = work.getLast();
        Instant now = clock.instant();
        boolean over = last.state().terminal();
        if (over ? known.comparedTo.filter(turn -> turn.id().equals(last.id())).isPresent() : !known.tally.mayHaveChanged() || now.isBefore(known.comparedAt.plus(COMPARED))) {
            return;
        }
        known.comparedAt = now;
        known.comparedTo = Optional.of(last).filter(ignored -> over);
        Optional<TurnSnapshot> start = snapshots.find(work.getFirst());
        Optional<TurnSnapshot> end = snapshots.find(last);
        if (start.isPresent() && end.isPresent()) {
            snapshots.changed(task, start.get(), end.get()).ifPresent(files -> {
                known.files = files;
                known.tally.compared(!files.isEmpty(), last.endedAt().orElse(now).toEpochMilli());
            });
        }
    }

    private WorkProgress progress(AgentTask task, List<AgentTurn> work, Optional<RunningTask> row, Instant since, Optional<AgentTurn> lost, Followed known)
    {
        long now = clock.millis();
        Kind kind = row.filter(stands -> stands.kind() == RunningTask.Kind.CI_FIX).isPresent() ? Kind.CHECK : Kind.TASK;
        List<Step> steps = known.tally.steps(known.files);
        RunningTask.Status status = row.map(RunningTask::status).orElse(RunningTask.Status.STOPPED);
        boolean live = row.filter(stands -> stands.endedAt().isEmpty() && stands.ciWait().isEmpty()).isPresent();
        if (work.isEmpty()) {
            // Behind what the task did before, or about to start.
            return live || since.plus(STARTS).isAfter(clock.instant()) ? new WorkProgress(kind, steps, Optional.of(known.tally.now(now)), Optional.empty())
                    // It never reached the agent, or its person took it back.
                    : ended(kind, steps, lost.isPresent() ? How.FAILED : How.STOPPED, lost.flatMap(AgentTurn::endedAt).orElse(since).toEpochMilli());
        }
        AgentTurn last = work.getLast();
        long end = last.endedAt().map(Instant::toEpochMilli).orElse(now);
        if (!live) {
            How how = switch (status) {
                // It only waits for the checks of what it pushed.
                case RUNNING, WAITING, BLOCKED, COMPLETED -> How.DONE;
                case FAILED -> How.FAILED;
                case STOPPED -> How.STOPPED;
            };
            return ended(kind, steps, how, end);
        }
        Now doing = known.tally.now(now);
        if (status == RunningTask.Status.BLOCKED || status == RunningTask.Status.WAITING && doing.what() != What.WAIT) {
            doing = new Now(What.WAIT, Math.max(doing.since(), last.endedAt().map(Instant::toEpochMilli).orElse(0L)));
        }
        else if (last.state().terminal() && task.developmentContinuationUnfinished()) {
            doing = new Now(What.PUSH, end);
        }
        return new WorkProgress(kind, steps, Optional.of(doing), Optional.empty());
    }

    private static WorkProgress ended(Kind kind, List<Step> steps, How how, long at)
    {
        return new WorkProgress(kind, steps, Optional.empty(), Optional.of(new End(how, at)));
    }

    /**
     * How far an agent's review is that began then or later, or its latest. Once the agent is through, the rest is its person's; that ends with the review they
     * post, which only the pull request tells. How much it found it never says.
     */
    public Optional<WorkProgress> ofReview(String id, Optional<Instant> asked)
    {
        Optional<AgentReview> review = reviews.findReview(id);
        if (review.isEmpty()) {
            return Optional.empty();
        }
        Optional<ReviewRun> latest = reviews.findLatestRun(id).filter(run -> asked.filter(since -> run.createdAt().isBefore(since)).isEmpty());
        if (latest.isEmpty()) {
            long since = asked.orElseGet(() -> review.get().createdAt()).toEpochMilli();
            return Optional.of(new WorkProgress(Kind.REVIEW, ImmutableList.of(Step.of(What.START, since)), Optional.of(new Now(What.START, since)), Optional.empty()));
        }
        ReviewRun run = latest.get();
        long start = run.createdAt().toEpochMilli();
        ImmutableList.Builder<Step> steps = ImmutableList.<Step>builder().add(Step.of(What.START, asked.map(Instant::toEpochMilli).orElse(start)));
        Optional<Long> checked = checkedAt(review.get(), run);
        if (run.state().terminal() || checked.isPresent()) {
            steps.add(Step.of(What.READ, start, run.diff().size()));
        }
        checked.filter(ignored -> run.state().terminal()).ifPresent(at -> steps.add(Step.of(What.CHECK, at)));
        long end = run.endedAt().map(Instant::toEpochMilli).orElse(start);
        return Optional.of(switch (run.state()) {
            case RUNNING -> new WorkProgress(Kind.REVIEW, steps.build(), Optional.of(waitingSince(review.get()).map(since -> new Now(What.WAIT, since))
                    .or(() -> checked.map(at -> new Now(What.CHECK, at)))
                    .orElse(new Now(What.READ, start))), Optional.empty());
            case ACCEPTED -> new WorkProgress(Kind.REVIEW, steps.build(), Optional.of(new Now(What.PERSON, end)), Optional.empty());
            case STOPPED -> ended(Kind.REVIEW, steps.build(), How.STOPPED, end);
            case INCOMPLETE, FAILED -> ended(Kind.REVIEW, steps.build(), How.FAILED, end);
        });
    }

    /** Since when the agent checks what it found: with a turn of its own, or right as it reads. */
    private Optional<Long> checkedAt(AgentReview review, ReviewRun run)
    {
        return run.steps().stream()
                .filter(step -> step.kind() == ReviewStep.Kind.VALIDATE)
                .findFirst()
                .flatMap(step -> turns.findByIdempotencyKey(TaskId.valueOf(review.taskId()), step.key(run.id())))
                .map(AgentTurn::createdAt)
                .or(() -> run.investigation().map(ignored -> run.updatedAt()))
                .map(Instant::toEpochMilli);
    }

    private Optional<Long> waitingSince(AgentReview review)
    {
        return approvals.listPending().stream()
                .map(AgentApproval::request)
                .filter(request -> request.taskId().toString().equals(review.taskId()))
                .map(request -> request.requestedAt().toEpochMilli())
                .min(Comparator.naturalOrder());
    }
}
