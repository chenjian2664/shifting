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

import com.fasterxml.jackson.core.JsonProcessingException;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.agent.core.AgentEventEnvelope;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ActivityState;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ApprovalKind;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ApprovalOption;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ApprovalOutcome;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ChangeKind;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.CommandAction;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.CommandActionKind;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.LifecyclePhase;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.MessageKind;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.MessagePhase;
import io.github.shiftinglabs.shifting.agent.core.AgentEventSource;
import io.github.shiftinglabs.shifting.agent.core.AgentMetrics;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.EventId;
import io.github.shiftinglabs.shifting.agent.core.LogMark;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.TurnState;
import io.github.shiftinglabs.shifting.agent.core.store.AgentApprovalStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.TaskLogStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.ProviderTurnRef;
import io.github.shiftinglabs.shifting.app.agent.RunningTask;
import io.github.shiftinglabs.shifting.app.agent.RunningTaskReader;
import io.github.shiftinglabs.shifting.app.agent.TurnSnapshots;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.End;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.How;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.Kind;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.Now;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.Step;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.What;
import io.github.shiftinglabs.shifting.app.service.pr.CheckProgress;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;
import io.github.shiftinglabs.shifting.core.domain.TurnSnapshot;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import io.github.shiftinglabs.shifting.core.review.ReviewStep;
import io.github.shiftinglabs.shifting.support.JsonContracts;
import org.junit.jupiter.api.Test;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.OptionalLong;
import java.util.concurrent.atomic.AtomicReference;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TestWorkProgressReader
{
    private static final Instant START = Instant.ofEpochMilli(2_000_000_000_000L);

    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final AgentApprovalStore approvals = mock(AgentApprovalStore.class);
    private final TaskLogStore logs = mock(TaskLogStore.class);
    private final TurnSnapshots snapshots = mock(TurnSnapshots.class);
    private final RunningTaskReader running = mock(RunningTaskReader.class);
    private final AgentReviewStore reviews = mock(AgentReviewStore.class);
    private final AtomicReference<Instant> now = new AtomicReference<>(START);
    private final Clock clock = new Clock()
    {
        @Override
        public ZoneOffset getZone()
        {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone)
        {
            return this;
        }

        @Override
        public Instant instant()
        {
            return now.get();
        }
    };
    private final WorkProgressReader reader = new WorkProgressReader(tasks, turns, approvals, logs, snapshots, running, reviews, clock);
    private final TaskId id = TaskId.random();
    private final AgentTask task = created(id, Optional.of("workspace"), true, "Never charge twice", AgentLaneId.CODEX_CLI, RepositoryIdentity.valueOf("owner/repo"),
            Path.of("/tmp/worktree"), AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), START);
    private final List<AgentEventEnvelope> log = new ArrayList<>();

    {
        when(tasks.find(id)).thenReturn(Optional.of(task));
        when(logs.readMarked(eq(id), any())).thenAnswer(_ -> log.stream().filter(event -> LogMark.of(event).isPresent()).collect(toImmutableList()));
        when(logs.readAfter(eq(id), anyLong(), anyInt())).thenAnswer(call -> {
            long after = call.getArgument(1);
            int limit = call.getArgument(2);
            return log.stream().filter(event -> event.sequence() > after).limit(limit).collect(toImmutableList());
        });
        when(snapshots.find(any())).thenReturn(Optional.empty());
        when(approvals.listPending()).thenReturn(ImmutableList.of());
    }

    @Test
    void aTasksStepsAreCountedAsTheyHappenAndNothingOfItsWordsIsTold()
            throws JsonProcessingException
    {
        AgentTurn before = finished(turn(-600), TurnState.COMPLETED, -500);
        AgentTurn turn = turn(0);
        when(turns.list(id)).thenReturn(ImmutableList.of(before, turn));
        stands(RunningTask.Status.RUNNING, Optional.empty());
        started(before, -600);
        command(before, "old", ActivityState.COMPLETED, "npm test", -590, Optional.of(0));
        started(turn, 1);
        assertThat(progress()).isEqualTo(goes(What.START, 1, step(What.START, 0)));

        tool(turn, "Read", "src/secret-plans.ts", 60);
        tool(turn, "Read", "src/secret-plans.ts", 70);
        tool(turn, "Grep", "API_KEY=hunter2", 80);
        reads(turn, "payments.ts", 90);
        // A subagent's work counts as the task's.
        add(turn, new AgentEventSource(Optional.of("agent"), Optional.of("root"), Optional.empty(), Optional.empty(), Optional.of("sub"), Optional.empty()),
                new AgentEventPayload.ToolActivity("Read", ActivityState.COMPLETED, "", Optional.empty(), Optional.of("src/order.ts")), 95);
        assertThat(progress()).isEqualTo(goes(What.READ, 60, step(What.START, 0), counted(What.READ, 60, 3)));

        TurnSnapshot snapshot = TurnSnapshot.started(turn.id().toString(), id.toString(), "a".repeat(40));
        when(snapshots.find(turn)).thenReturn(Optional.of(snapshot));
        when(snapshots.changed(any(), eq(snapshot), eq(snapshot))).thenReturn(Optional.of(ImmutableList.of(new TurnSnapshot.File("src/payments.ts", 60, 12),
                new TurnSnapshot.File("src/secret-plans.ts", 4, 0))));
        add(turn, item("edit"), new AgentEventPayload.FileActivity(ActivityState.COMPLETED, "src/payments.ts", ChangeKind.MODIFIED, Optional.of("+hunter2\n")), 300);
        Step changed = new Step(What.CHANGE, at(300), Optional.of(2), Optional.of(64), Optional.of(12), Optional.empty(), Optional.empty());
        assertThat(progress()).isEqualTo(goes(What.CHANGE, 300, step(What.START, 0), counted(What.READ, 60, 3), changed));

        // A rule's answer comes at once; the person's takes its time, however many questions there are.
        asks(turn, "rule", 310);
        answers(turn, "rule", 311);
        asks(turn, "one", 400);
        asks(turn, "two", 410);
        assertThat(progress().now()).contains(new Now(What.WAIT, at(400)));
        answers(turn, "one", 500);
        assertThat(progress().now()).contains(new Now(What.WAIT, at(400)));
        answers(turn, "two", 640);
        Step waited = new Step(What.WAIT, at(400), Optional.of(1), Optional.empty(), Optional.empty(), Optional.of(240_000L), Optional.empty());

        command(turn, "migrate", ActivityState.STARTED, "npm run migrate -- --db test --password hunter2", 650, Optional.empty());
        now.set(START.plusSeconds(655));
        assertThat(progress().now()).contains(new Now(What.CHANGE, at(300)));
        now.set(START.plusSeconds(670));
        assertThat(progress().now()).contains(new Now(What.RUN, at(650)));
        command(turn, "migrate", ActivityState.COMPLETED, "npm run migrate -- --db test --password hunter2", 680, Optional.of(0));

        command(turn, "tests", ActivityState.STARTED, "npm test", 700, Optional.empty());
        assertThat(progress()).isEqualTo(goes(What.TEST, 700, step(What.START, 0), counted(What.READ, 60, 3), changed, waited));
        command(turn, "tests", ActivityState.FAILED, "npm test", 730, Optional.of(1));
        assertThat(progress()).isEqualTo(goes(What.START, 730, step(What.START, 0), counted(What.READ, 60, 3), changed, waited, tested(700, 1, Optional.of(false))));
        command(turn, "again", ActivityState.COMPLETED, "npm test 2>&1 | tail -5", 800, Optional.of(0));
        add(turn, item("said"), new AgentEventPayload.AssistantMessage(MessageKind.ANSWER, MessagePhase.FINAL, "The password was hunter2"), 810);
        assertThat(progress().steps()).contains(tested(800, 2, Optional.empty()));

        AgentTurn over = finished(turn, TurnState.COMPLETED, 900);
        when(turns.list(id)).thenReturn(ImmutableList.of(before, over));
        when(snapshots.find(over)).thenReturn(Optional.of(snapshot));
        stands(RunningTask.Status.COMPLETED, Optional.of(at(900)));
        WorkProgress ended = progress();
        assertThat(ended.end()).contains(new End(How.DONE, at(900)));
        assertThat(JsonContracts.mapper().writeValueAsString(ended)).doesNotContain("hunter2", "secret", "payments", "npm", "src", "migrate", "password");
    }

    /** The commands, and what they said, are a real agent's. */
    @Test
    void readsWhatItCannotCountWithoutANumberAndTakesTheTestsAtTheirWord()
    {
        AgentTurn turn = turn(0);
        when(turns.list(id)).thenReturn(ImmutableList.of(turn));
        stands(RunningTask.Status.RUNNING, Optional.empty());
        started(turn, 1);
        command(turn, "looks", ActivityState.STARTED, "git status --short && git log --oneline -3 && ls -la", 5, Optional.empty());
        assertThat(progress()).isEqualTo(goes(What.READ, 5, step(What.START, 0), step(What.READ, 5)));
        tool(turn, "Read", "Read src/payments.js \u00b7 lines 1\u201340", 6);
        tool(turn, "Read", "Read src/payments.js \u00b7 from line 40", 7);
        command(turn, "writes", ActivityState.COMPLETED, "cat > src/key.js <<'EOF'\nexport const key = 1;\nEOF", 8, Optional.of(0));
        assertThat(progress().steps()).containsExactly(step(What.START, 0), counted(What.READ, 5, 1));
        command(turn, "prints", ActivityState.COMPLETED, "find src test -type f && for f in $(find src test -type f); do echo \"== $f\"; cat \"$f\"; done", 9, Optional.of(0));
        assertThat(progress().steps()).containsExactly(step(What.START, 0), step(What.READ, 5));

        says(turn, "first", "npm test 2>&1 | tail -25", "\u2139 pass 1\n\u2139 fail 1\n\u2139 cancelled 0\n\n\u2716 failing tests:", 24, false);
        assertThat(progress().steps()).containsExactly(step(What.START, 0), step(What.READ, 5), tested(24, 1, Optional.of(false)));
        says(turn, "second", "npm test 2>&1 | tail -12", "\u2139 pass 2\n\u2139 fail 0\n\u2139 cancelled 0", 28, false);
        assertThat(progress().steps()).contains(tested(28, 2, Optional.of(true)));
        // Its end may be what was cut away.
        says(turn, "third", "npm test 2>&1 | cat", "\u2139 pass 2\n\u2139 fail 0\n", 40, true);
        assertThat(progress().steps()).contains(tested(40, 3, Optional.empty()));
    }

    /** Another real agent's: it changes files from a script in its shell, of which its log says no more than that. */
    @Test
    void findsWhatAShellChangedInTheFilesThemselves()
    {
        AgentTurn turn = turn(0);
        when(turns.list(id)).thenReturn(ImmutableList.of(turn));
        stands(RunningTask.Status.RUNNING, Optional.empty());
        TurnSnapshot snapshot = TurnSnapshot.started(turn.id().toString(), id.toString(), "a".repeat(40));
        when(snapshots.find(turn)).thenReturn(Optional.of(snapshot));
        when(snapshots.changed(any(), eq(snapshot), eq(snapshot))).thenReturn(Optional.of(ImmutableList.of()));
        started(turn, 1);
        shell(turn, "looks", "/bin/zsh -lc 'git status --short --branch'", 7, 0);
        assertThat(progress()).isEqualTo(goes(What.READ, 7, step(What.START, 0), step(What.READ, 7)));
        reads(turn, "README.md", 9);
        assertThat(progress().steps()).containsExactly(step(What.START, 0), counted(What.READ, 7, 1));
        shell(turn, "more", "/bin/zsh -lc \"cat src/bank.js && git log -5 --oneline\"", 10, 0);
        assertThat(progress().steps()).containsExactly(step(What.START, 0), step(What.READ, 7));
        // Nothing differs after a command that might have changed something.
        shell(turn, "installs", "/bin/zsh -lc 'npm ci'", 20, 0);
        now.set(START.plusSeconds(60));
        assertThat(progress().steps()).containsExactly(step(What.START, 0), step(What.READ, 7));

        when(snapshots.changed(any(), eq(snapshot), eq(snapshot))).thenReturn(Optional.of(ImmutableList.of(new TurnSnapshot.File("test/payments.test.js", 7, 0),
                new TurnSnapshot.File("src/payments.js", 1, 1))));
        shell(turn, "script", "/bin/zsh -lc \"python3 - <<'PY'\np='src/payments.js'\nopen(p,'w').write(s)\nPY\nnpm test\"", 70, 1);
        shell(turn, "commits", "/bin/zsh -lc 'git commit -am \"Make payment retries idempotent\"'", 76, 0);
        now.set(START.plusSeconds(120));
        Step changed = new Step(What.CHANGE, at(70), Optional.of(2), Optional.of(8), Optional.of(1), Optional.empty(), Optional.empty());
        assertThat(progress().steps()).containsExactly(step(What.START, 0), step(What.READ, 7), changed, tested(70, 1, Optional.of(false)));
    }

    @Test
    void workEndsAsItsTaskDoesAndWaitsWhereItsPersonIsNeeded()
    {
        AgentTurn turn = finished(turn(0), TurnState.FAILED, 60);
        when(turns.list(id)).thenReturn(ImmutableList.of(turn));
        started(turn, 1);
        stands(RunningTask.Status.FAILED, Optional.of(at(60)));
        assertThat(progress().end()).contains(new End(How.FAILED, at(60)));
        stands(RunningTask.Status.STOPPED, Optional.of(at(60)));
        assertThat(progress().end()).contains(new End(How.STOPPED, at(60)));
        stands(RunningTask.Status.BLOCKED, Optional.empty());
        assertThat(progress().now()).contains(new Now(What.WAIT, at(60)));
        // The checks of what it pushed go on without it.
        when(running.find(id)).thenReturn(Optional.of(row(RunningTask.Kind.CI_FIX, RunningTask.Status.RUNNING, Optional.empty(), Optional.of(new CheckProgress(1, 3)))));
        assertThat(progress()).extracting(WorkProgress::kind, WorkProgress::end).containsExactly(Kind.CHECK, Optional.of(new End(How.DONE, at(60))));

        // Asked for just now, it starts soon; taken back before it did, it never happened.
        now.set(START.plusSeconds(100));
        stands(RunningTask.Status.COMPLETED, Optional.of(at(60)));
        assertThat(reader.ofTask(id, Optional.of(START.plusSeconds(90)))).contains(goes(What.START, 90, step(What.START, 90)));
        now.set(START.plusSeconds(151));
        assertThat(reader.ofTask(id, Optional.of(START.plusSeconds(90))).orElseThrow().end()).contains(new End(How.STOPPED, at(90)));
        // Nobody stopped what couldn't start.
        AgentTurn lost = turn(92).markDeliveryStarted(START.plusSeconds(92)).finishKnownUnsent(AgentMetrics.empty(), "No CLI", START.plusSeconds(93));
        when(turns.list(id)).thenReturn(ImmutableList.of(turn, lost));
        assertThat(reader.ofTask(id, Optional.of(START.plusSeconds(90))).orElseThrow().end()).contains(new End(How.FAILED, at(93)));

        // Without a moment it's what its person last asked for.
        assertThat(reader.ofTask(id, Optional.empty()).orElseThrow().steps()).containsExactly(step(What.START, 0));
        when(tasks.find(id)).thenReturn(Optional.empty());
        assertThat(reader.ofTask(id, Optional.of(START))).isEmpty();
    }

    @Test
    void aReviewGoesFromTheAgentToItsPersonAndNeverSaysWhatItFound()
    {
        when(reviews.findReview("review")).thenReturn(Optional.of(new AgentReview("review", "workspace", "owner/repo", OptionalInt.of(41), OptionalLong.empty(), id.toString(),
                Optional.empty(), AgentReview.State.OPEN, false, Optional.empty(), Optional.empty(), Optional.empty(), 0, START.minusSeconds(3600), START, Optional.empty(),
                Optional.empty())));
        when(reviews.findLatestRun("review")).thenReturn(Optional.empty());
        assertThat(review()).extracting(WorkProgress::steps, WorkProgress::now).containsExactly(ImmutableList.of(step(What.START, 0)), Optional.of(new Now(What.START, at(0))));

        // One from before isn't the one that was asked for.
        ReviewStep reads = ReviewStep.initial();
        stands(ReviewRun.State.ACCEPTED, -100, Optional.of(-50), reads);
        assertThat(review().now()).contains(new Now(What.START, at(0)));

        stands(ReviewRun.State.RUNNING, 5, Optional.empty(), reads);
        assertThat(review()).extracting(WorkProgress::steps, WorkProgress::now).containsExactly(ImmutableList.of(step(What.START, 0)), Optional.of(new Now(What.READ, at(5))));
        ReviewStep validates = reads.next(ReviewStep.Kind.VALIDATE);
        AgentTurn checks = turn(120);
        when(turns.findByIdempotencyKey(id, validates.key("run"))).thenReturn(Optional.of(checks));
        stands(ReviewRun.State.RUNNING, 5, Optional.empty(), reads, validates);
        assertThat(review()).extracting(WorkProgress::steps, WorkProgress::now)
                .containsExactly(ImmutableList.of(step(What.START, 0), counted(What.READ, 5, 2)), Optional.of(new Now(What.CHECK, at(120))));

        stands(ReviewRun.State.ACCEPTED, 5, Optional.of(300), reads, validates);
        assertThat(review()).extracting(WorkProgress::steps, WorkProgress::now)
                .containsExactly(ImmutableList.of(step(What.START, 0), counted(What.READ, 5, 2), step(What.CHECK, 120)), Optional.of(new Now(What.PERSON, at(300))));
        stands(ReviewRun.State.INCOMPLETE, 5, Optional.of(300), reads, validates);
        assertThat(review().end()).contains(new End(How.FAILED, at(300)));
        stands(ReviewRun.State.STOPPED, 5, Optional.of(300), reads);
        assertThat(review().end()).contains(new End(How.STOPPED, at(300)));
        assertThat(reader.ofReview("gone", Optional.of(START))).isEmpty();
    }

    private WorkProgress review()
    {
        return reader.ofReview("review", Optional.of(START)).orElseThrow();
    }

    private void stands(ReviewRun.State state, long createdAt, Optional<Integer> endedAt, ReviewStep... steps)
    {
        String sha = "a".repeat(40);
        when(reviews.findLatestRun("review")).thenReturn(Optional.of(new ReviewRun("run", "review", 1, ReviewRun.Scope.FULL, "main", sha, sha, sha, Optional.empty(),
                Optional.empty(), ImmutableList.of(), ImmutableList.of(new DiffFile("payments.ts", "modified", 1, 0, "patch"), new DiffFile("order.ts", "added", 1, 0, "patch")),
                ImmutableList.of(), state, Optional.empty(), Optional.empty(), ImmutableList.copyOf(steps), false, ImmutableMap.of(), ImmutableMap.of(), ImmutableList.of(),
                Optional.empty(), 0, START.plusSeconds(createdAt), START.plusSeconds(createdAt), endedAt.map(START::plusSeconds))));
    }

    private WorkProgress progress()
    {
        return reader.ofTask(id, Optional.of(START)).orElseThrow();
    }

    private static WorkProgress goes(What what, long since, Step... steps)
    {
        return new WorkProgress(Kind.TASK, ImmutableList.copyOf(steps), Optional.of(new Now(what, at(since))), Optional.empty());
    }

    private static Step step(What what, long at)
    {
        return Step.of(what, at(at));
    }

    private static Step counted(What what, long at, int count)
    {
        return Step.of(what, at(at), count);
    }

    private static Step tested(long at, int runs, Optional<Boolean> passed)
    {
        return new Step(What.TEST, at(at), Optional.of(runs), Optional.empty(), Optional.empty(), Optional.empty(), passed);
    }

    private static long at(long seconds)
    {
        return START.toEpochMilli() + seconds * 1000;
    }

    private void stands(RunningTask.Status status, Optional<Long> endedAt)
    {
        when(running.find(id)).thenReturn(Optional.of(row(RunningTask.Kind.TASK, status, endedAt, Optional.empty())));
    }

    private RunningTask row(RunningTask.Kind kind, RunningTask.Status status, Optional<Long> endedAt, Optional<CheckProgress> ciWait)
    {
        return new RunningTask(id.toString(), "ws1", "Never charge twice", "owner/repo", kind, id.toString(), status, START, Optional.empty(), OptionalInt.of(41),
                Optional.empty(), "Codex", Optional.empty(), endedAt.map(Instant::ofEpochMilli), Optional.empty(), OptionalInt.empty(), Optional.empty(), Optional.empty(),
                Optional.empty(), false, Optional.empty(), Optional.empty(), ciWait);
    }

    private AgentTurn turn(long created)
    {
        return AgentTurn.accepted(TurnId.random(), id, "turn" + created, new AgentTurnSettings(Optional.empty(), Optional.empty(), AgentPermissionPolicy.AUTO, Duration.ZERO,
                ImmutableList.of(), Optional.empty(), Optional.empty()), START.plusSeconds(created));
    }

    private static AgentTurn finished(AgentTurn turn, TurnState state, long endedAt)
    {
        return turn.markDeliveryStarted(turn.createdAt()).running(new ProviderTurnRef("provider-turn"), Optional.empty())
                .finish(state, AgentMetrics.empty(), state == TurnState.COMPLETED ? Optional.empty() : Optional.of("Stopped"), START.plusSeconds(endedAt));
    }

    private void started(AgentTurn turn, long at)
    {
        add(turn, AgentEventSource.root(), new AgentEventPayload.Lifecycle(LifecyclePhase.TURN_STARTED, "Turn started"), at);
    }

    private void tool(AgentTurn turn, String name, String about, long at)
    {
        add(turn, item(name + at), new AgentEventPayload.ToolActivity(name, ActivityState.COMPLETED, "hunter2", Optional.empty(), Optional.of(about)), at);
    }

    private void reads(AgentTurn turn, String file, long at)
    {
        add(turn, item("cat" + at), new AgentEventPayload.CommandActivity(ActivityState.COMPLETED, ImmutableList.of("cat " + file), Optional.of("hunter2"), Optional.of(0), false,
                Optional.empty(), Optional.empty(), ImmutableList.of(new CommandAction(CommandActionKind.READ, Optional.of(file), Optional.empty(), Optional.empty())), false,
                Optional.empty()), at);
    }

    private void command(AgentTurn turn, String item, ActivityState state, String line, long at, Optional<Integer> exitCode)
    {
        add(turn, item(item), new AgentEventPayload.CommandActivity(state, ImmutableList.of(line), Optional.empty(), exitCode, false, Optional.empty(), Optional.empty(),
                ImmutableList.of(), false, Optional.empty()), at);
    }

    private void shell(AgentTurn turn, String item, String line, long at, int exitCode)
    {
        add(turn, item(item), new AgentEventPayload.CommandActivity(ActivityState.COMPLETED, ImmutableList.of(line), Optional.of("hunter2"), Optional.of(exitCode), false,
                Optional.empty(), Optional.empty(), ImmutableList.of(new CommandAction(CommandActionKind.OTHER, Optional.of(line), Optional.empty(), Optional.empty())), false,
                Optional.empty()), at);
    }

    private void says(AgentTurn turn, String item, String line, String output, long at, boolean truncated)
    {
        add(turn, item(item), new AgentEventPayload.CommandActivity(ActivityState.COMPLETED, ImmutableList.of(line), Optional.of(output), Optional.of(0), truncated,
                Optional.empty(), Optional.empty(), ImmutableList.of(), false, Optional.empty()), at);
    }

    private void asks(AgentTurn turn, String approval, long at)
    {
        add(turn, AgentEventSource.root(), new AgentEventPayload.ApprovalRequested(approval, ApprovalKind.COMMAND, "Run hunter2", "npm run migrate", ImmutableList.of(), false,
                true, ImmutableList.copyOf(ApprovalOption.values())), at);
    }

    private void answers(AgentTurn turn, String approval, long at)
    {
        add(turn, AgentEventSource.root(), new AgentEventPayload.ApprovalResolved(approval, ApprovalOutcome.ALLOWED, false), at);
    }

    private static AgentEventSource item(String item)
    {
        return new AgentEventSource(Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.of(item), Optional.empty());
    }

    private void add(AgentTurn turn, AgentEventSource source, AgentEventPayload payload, long at)
    {
        log.add(new AgentEventEnvelope(AgentEventEnvelope.CURRENT_SCHEMA_VERSION, EventId.random(), log.size() + 1, id, Optional.of(turn.id()), source,
                START.plusSeconds(at), payload));
    }
}
