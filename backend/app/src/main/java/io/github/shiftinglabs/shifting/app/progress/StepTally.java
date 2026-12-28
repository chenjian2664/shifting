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

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentEventEnvelope;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ActivityState;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.CommandActionKind;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.LifecyclePhase;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.Now;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.Step;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress.What;
import io.github.shiftinglabs.shifting.core.domain.TurnSnapshot;

import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

import static com.google.common.collect.ImmutableList.toImmutableList;

/**
 * What a task's agent, and the agents it started, did since the work began, counted from the task's log as it grows. It keeps the names of files only
 * to count each once, and gives none of them out.
 */
final class StepTally
{
    /** An answer that comes sooner is a rule's, not the person's. */
    private static final long LEAST_WAIT = 5_000;
    /** Any other command shows once it runs for so long: most are over before anyone reads of them. */
    private static final long LEAST_RUN = 15_000;
    private static final Set<String> LOOKING = ImmutableSet.of("Read", "Grep", "Glob", "LS", "WebSearch", "WebFetch");
    private static final Set<String> CHANGING = ImmutableSet.of("Edit", "MultiEdit", "NotebookEdit", "Write");
    /** The shell some CLIs name before the command itself. */
    private static final Pattern SHELL = Pattern.compile("^\\S*sh +-\\w+ +['\"]?");
    /** A shell command that begins by looking around, where its CLI doesn't say what it does. */
    private static final Pattern LOOKS = Pattern.compile("(?:(?:cd +\\S+|pwd) *(?:&&|;) *)?(?:cat(?! *(?:>|<<))|head|tail|nl|bat|less|awk|sed +-n|rg|grep|find|ls|tree|wc"
            + "|git +(?:show|diff|log|blame|grep|status|ls-files))(?=\\s|$)");
    /** One that prints files anywhere in it: which and how many can't be told. */
    private static final Pattern PRINTS = Pattern.compile("(?:^|[;&(\\n]|\\|\\||\\bdo\\b|\\bthen\\b) *(?:cat(?! *(?:>|<<))|head|tail|nl|bat|less|awk|sed +-n)(?=\\s)");

    private final long startedAt;
    private final Set<String> read = new HashSet<>();
    private boolean readMore;
    private final Map<String, Running> running = new HashMap<>();
    private final Set<String> waiting = new HashSet<>();
    private Optional<Long> readAt = Optional.empty();
    private Optional<Long> changedAt = Optional.empty();
    /** The first command that may have changed files since they were last compared: what a shell does to them the log doesn't say. */
    private Optional<Long> touchedAt = Optional.empty();
    private Optional<Long> testedAt = Optional.empty();
    private Optional<Long> waitedAt = Optional.empty();
    private int tests;
    private Optional<Boolean> passed = Optional.empty();
    private long waitingSince;
    private int waits;
    private long waited;
    private Now doing;

    StepTally(long startedAt)
    {
        this.startedAt = startedAt;
        this.doing = new Now(What.START, startedAt);
    }

    /** A command that isn't over, and whether it runs the tests. */
    private record Running(long since, Optional<TestCommands.Found> tests) {}

    void take(AgentEventEnvelope event)
    {
        long at = event.occurredAt().toEpochMilli();
        switch (event.payload()) {
            case AgentEventPayload.ApprovalRequested requested -> {
                if (waiting.isEmpty()) {
                    waitingSince = at;
                }
                waiting.add(requested.approvalId());
            }
            case AgentEventPayload.ApprovalResolved resolved -> {
                if (waiting.remove(resolved.approvalId()) && waiting.isEmpty() && at - waitingSince >= LEAST_WAIT) {
                    waitedAt = waitedAt.or(() -> Optional.of(waitingSince));
                    waits++;
                    waited += at - waitingSince;
                }
            }
            case AgentEventPayload.CommandActivity command -> command(event.source().providerItemId().orElse(event.eventId().toString()), command, at);
            case AgentEventPayload.FileActivity ignored -> changes(at);
            case AgentEventPayload.ToolActivity tool -> {
                if (LOOKING.contains(tool.name()) || tool.name().endsWith("code_query")) {
                    reads(at);
                    // Its description also says which lines, and a long file is read in parts.
                    tool.description().filter(ignored -> tool.name().equals("Read")).map(said -> said.split(" · ")[0]).ifPresent(read::add);
                }
                else if (CHANGING.contains(tool.name())) {
                    changes(at);
                }
            }
            case AgentEventPayload.Lifecycle lifecycle when event.source().parentProviderThreadId().isEmpty() && (lifecycle.phase() == LifecyclePhase.TURN_STARTED ||
                    lifecycle.phase() == LifecyclePhase.TURN_COMPLETED || lifecycle.phase() == LifecyclePhase.INTERRUPTED) -> {
                // Whatever a turn left open ended with it.
                running.clear();
                waiting.clear();
                doing = new Now(What.START, at);
            }
            default -> {}
        }
    }

    private void command(String item, AgentEventPayload.CommandActivity command, long at)
    {
        if (!command.actions().isEmpty() && command.actions().stream().noneMatch(action -> action.kind() == CommandActionKind.OTHER)) {
            reads(at);
            command.actions().stream()
                    .filter(action -> action.kind() == CommandActionKind.READ)
                    .flatMap(action -> action.path().or(action::name).stream())
                    .forEach(read::add);
            return;
        }
        String line = String.join(" ", command.argv());
        if (!running.containsKey(item)) {
            String shell = SHELL.matcher(line).replaceFirst("");
            readMore |= PRINTS.matcher(shell).find();
            if (LOOKS.matcher(shell).lookingAt()) {
                reads(at);
            }
            else {
                touchedAt = touchedAt.or(() -> Optional.of(at));
            }
        }
        Running known = running.computeIfAbsent(item, ignored -> new Running(at, TestCommands.in(line)));
        boolean over = command.state() == ActivityState.COMPLETED || command.state() == ActivityState.FAILED;
        if (over) {
            running.remove(item);
        }
        known.tests().ifPresent(found -> {
            testedAt = Optional.of(known.since());
            if (over) {
                tests++;
                passed = command.exitCode().filter(ignored -> found.decides()).map(code -> code == 0)
                        .or(() -> command.output().filter(ignored -> !command.truncated()).flatMap(TestCommands::outcome));
                doing = new Now(What.START, at);
            }
            else {
                goes(What.TEST, known.since());
            }
        });
    }

    private void reads(long at)
    {
        readAt = readAt.or(() -> Optional.of(at));
        goes(What.READ, at);
    }

    private void changes(long at)
    {
        changedAt = changedAt.or(() -> Optional.of(at));
        goes(What.CHANGE, at);
    }

    private void goes(What what, long since)
    {
        if (doing.what() != what) {
            doing = new Now(what, since);
        }
    }

    /** Whether files may differ from when they were last compared. */
    boolean mayHaveChanged()
    {
        return changedAt.isPresent() || touchedAt.isPresent();
    }

    /** What comparing the files said by then, which counts however they were changed. */
    void compared(boolean differ, long at)
    {
        if (differ) {
            changedAt = changedAt.or(() -> touchedAt).or(() -> Optional.of(at));
        }
        touchedAt = Optional.empty();
    }

    /** What was done so far, in the order it began, with the files that differ by now. */
    List<Step> steps(List<TurnSnapshot.File> files)
    {
        ImmutableList.Builder<Step> steps = ImmutableList.builder();
        readAt.ifPresent(at -> steps.add(Step.of(What.READ, at, readMore ? 0 : read.size())));
        changedAt.ifPresent(at -> steps.add(files.isEmpty() ? Step.of(What.CHANGE, at)
                : new Step(What.CHANGE, at, Optional.of(files.size()), Optional.of(files.stream().mapToInt(TurnSnapshot.File::added).sum()),
                        Optional.of(files.stream().mapToInt(TurnSnapshot.File::removed).sum()), Optional.empty(), Optional.empty())));
        testedAt.filter(ignored -> tests > 0).ifPresent(at -> steps.add(new Step(What.TEST, at, Optional.of(tests), Optional.empty(), Optional.empty(), Optional.empty(), passed)));
        waitedAt.ifPresent(at -> steps.add(new Step(What.WAIT, at, Optional.of(waits), Optional.empty(), Optional.empty(), Optional.of(waited), Optional.empty())));
        return ImmutableList.<Step>builder()
                .add(Step.of(What.START, startedAt))
                .addAll(steps.build().stream().sorted(Comparator.comparingLong(Step::at)).collect(toImmutableList()))
                .build();
    }

    Now now(long at)
    {
        if (!waiting.isEmpty()) {
            return new Now(What.WAIT, waitingSince);
        }
        return running.values().stream()
                .filter(command -> command.tests().isEmpty() && at - command.since() >= LEAST_RUN && doing.what() != What.TEST)
                .max(Comparator.comparingLong(Running::since))
                .map(command -> new Now(What.RUN, command.since()))
                .orElse(doing);
    }
}
