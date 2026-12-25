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
package io.github.shiftinglabs.shifting.app.steps;

import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestDetailRefreshed;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRefreshService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestsRefreshed;
import io.github.shiftinglabs.shifting.app.steps.PullRequestSteps.StepsPlanned;
import io.github.shiftinglabs.shifting.app.steps.StepWork.Outcome;
import io.github.shiftinglabs.shifting.app.utils.BackgroundWorker;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static java.util.Objects.requireNonNull;

/**
 * Does the planned steps of pull requests, one after the other and each once: at once, when the pull request opens or when it merges, wherever
 * that was done and also when Shifting did not run then. A step is saved as begun before anything goes out, so whatever stops Shifting, it
 * never goes out a second time by itself.
 */
@Component
public class StepRunner
{
    private static final Logger log = LoggerFactory.getLogger(StepRunner.class);
    private static final String FAILURE = "Planned steps could not be looked at";
    /** Words to people go out by themselves only while they are news. */
    private static final Duration NEWS = Duration.ofDays(1);
    /** So long the user has at least to look at what an agent planned for the opening, since Shifting may open the pull request right after the answer. */
    private static final Duration LOOK = Duration.ofMinutes(5);
    private static final Set<State> PLANNED = ImmutableSet.of(State.PLANNED);
    private static final Set<State> STARTED = ImmutableSet.of(State.STARTED);

    private final PullRequestStepStore steps;
    private final PullRequestSteps planned;
    private final TaskPullRequestOwnership ownership;
    private final PullRequestStore pullRequests;
    private final AgentTaskStore tasks;
    private final ObjectProvider<PullRequestRefreshService> refresh;
    private final Clock clock;
    private final BackgroundWorker worker;

    @Autowired
    public StepRunner(PullRequestStepStore steps, PullRequestSteps planned, TaskPullRequestOwnership ownership, PullRequestStore pullRequests, AgentTaskStore tasks,
            ObjectProvider<PullRequestRefreshService> refresh, Clock clock)
    {
        this(steps, planned, ownership, pullRequests, tasks, refresh, clock, new BackgroundWorker("pull-request-steps", log));
    }

    StepRunner(PullRequestStepStore steps, PullRequestSteps planned, TaskPullRequestOwnership ownership, PullRequestStore pullRequests, AgentTaskStore tasks,
            ObjectProvider<PullRequestRefreshService> refresh, Clock clock, BackgroundWorker worker)
    {
        this.steps = requireNonNull(steps, "steps is null");
        this.planned = requireNonNull(planned, "planned is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.refresh = requireNonNull(refresh, "refresh is null");
        this.clock = requireNonNull(clock, "clock is null");
        this.worker = requireNonNull(worker, "worker is null");
    }

    /** What was begun when Shifting stopped, then the merges that happened meanwhile. */
    @EventListener(ApplicationReadyEvent.class)
    public void restore()
    {
        worker.run(FAILURE, () -> {
            steps.listIn(STARTED).forEach(this::goOn);
            check();
        });
    }

    /** Lists and other checks save a merge without a word to anybody, so the saved rows are looked at, too. */
    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT1M", scheduler = "backgroundJobScheduler")
    public void look()
    {
        worker.runUnlessBusy(FAILURE, this::check);
    }

    @EventListener
    public void detailRefreshed(PullRequestDetailRefreshed event)
    {
        worker.run(FAILURE, this::check);
    }

    @EventListener
    public void stepsPlanned(StepsPlanned event)
    {
        worker.run(FAILURE, this::check);
    }

    /** A list says nothing about a pull request that left it, so each one that a step waits for is read again. */
    @EventListener
    public void listsRefreshed(PullRequestsRefreshed event)
    {
        worker.run(FAILURE, () -> {
            Set<PullRequest> open = steps.listIn(PLANNED).stream().flatMap(step -> pullRequest(step).stream()).filter(TaskPullRequestOwnership::isOpen).collect(toImmutableSet());
            open.forEach(pull -> worker.attempt("Could not read a pull request that steps wait for", () -> refresh.getObject().refreshDetail(pull.repo(), pull.number())));
            check();
        });
    }

    /**
     * Does at once what waited for the user's click, and tells how it went. What something holds back, such as an app that is closed, is refused with
     * the reason, or they would take it for sent.
     */
    public PullRequestStep send(String id, long revision)
    {
        StepAction action = planned.require(id).action();
        StepWork work = planned.work(action);
        work.waitsFor(action).ifPresent(reason -> {
            throw new IllegalArgumentException(reason);
        });
        PullRequestStep begun = planned.begin(id, revision);
        end(begun, atOnce(run(work, begun, pullRequest(begun))));
        return planned.require(id);
    }

    /** What the user waits for does not go out later, when they no longer think of it. */
    private static Outcome atOnce(Outcome outcome)
    {
        return outcome.state() == State.PLANNED ? Outcome.failed(outcome.detail().orElse("It could not be done now")) : outcome;
    }

    void check()
    {
        // Also one that failed or waits for the user, whose words may name the pull request.
        steps.listIn(PullRequestSteps.OPEN).stream().filter(step -> step.pullRequest().isEmpty())
                .forEach(step -> worker.attempt("The pull request of a step could not be looked for", () -> attach(step)));
        List<PullRequestStep> waiting = steps.listIn(PLANNED);
        waiting.forEach(step -> worker.attempt("A step of " + step.pullRequest().orElse("a task") + " could not be done", () -> look(step)));
    }

    private void look(PullRequestStep step)
    {
        Optional<PullRequest> pull = pullRequest(step);
        Optional<Instant> due = step.released().or(() -> PullRequestSteps.moment(step, pull));
        if (due.isEmpty()) {
            if (step.pullRequest().isEmpty() && task(step).filter(task -> !task.state().terminal()).isEmpty()) {
                steps.update(step, step.in(State.LEFT_OUT, Optional.of("Its task ended without a pull request"), clock.instant()));
            }
            return;
        }
        if (step.moment() == Moment.OPENED && step.author() == Author.AGENT && step.released().isEmpty() && step.createdAt().isAfter(clock.instant().minus(LOOK))) {
            return;
        }
        // When a pull request stopped being a draft is not kept, but it changed then.
        Instant since = pull.filter(_ -> step.moment() == Moment.OPENED).map(PullRequest::updatedAt).filter(due.orElseThrow()::isBefore).orElse(due.orElseThrow());
        if (step.action().speaks() && since.isBefore(clock.instant().minus(NEWS))) {
            steps.update(step, step.in(State.ASKS, Optional.empty(), clock.instant()));
            return;
        }
        StepWork work = planned.work(step.action());
        if (work.waitsFor(step.action()).isPresent()) {
            return;
        }
        // Nobody else has it from here on: not the user, who may be changing its words, and not a second look.
        if (steps.update(step, step.begin(clock.instant()))) {
            PullRequestStep begun = steps.find(step.id()).orElseThrow();
            end(begun, run(work, begun, pull));
        }
    }

    /**
     * Does at once what the user allowed a task's agent on a card, and tells how it went. What failed is told to the agent alone and waits nowhere, so
     * a second try of it is not one of two.
     */
    public Outcome now(AgentTask task, TurnId turn, StepAction action)
    {
        PullRequestStep begun = planned.begin(task, turn, action);
        Outcome outcome = atOnce(run(planned.work(action), begun, pullRequest(begun)));
        if (outcome.state() == State.FAILED) {
            steps.update(begun, begun.in(State.LEFT_OUT, Optional.empty(), clock.instant()));
        }
        else {
            end(begun, outcome);
        }
        return outcome;
    }

    /** The first pull request of its task takes the step. */
    private void attach(PullRequestStep step)
    {
        task(step).flatMap(ownership::ownPullRequest).flatMap(pull -> ownership.key(step.workspaceId(), pull.number()))
                .ifPresent(key -> steps.update(step, step.toBuilder().pullRequest(Optional.of(key)).build()));
    }

    private Optional<AgentTask> task(PullRequestStep step)
    {
        return tasks.find(TaskId.valueOf(step.taskId().orElseThrow()));
    }

    private Optional<PullRequest> pullRequest(PullRequestStep step)
    {
        return step.pullRequest().flatMap(key -> pullRequests.findByHostingRepository(WorkLink.repositoryId(key).orElseThrow(), WorkLink.pullRequestNumber(key).orElseThrow()));
    }

    private Outcome run(StepWork work, PullRequestStep step, Optional<PullRequest> pull)
    {
        StepAction action = PullRequestSteps.addressed(step.action(), pull);
        Optional<String> lacks = PullRequestSteps.unaddressed(action, pull);
        if (lacks.isPresent()) {
            return Outcome.failed(lacks.orElseThrow());
        }
        try {
            return work.run(step.toBuilder().action(action).build(), pull);
        }
        catch (RuntimeException failure) {
            log.warn("A planned step ended with an error", failure);
            return work.repeatable() ? Outcome.failed(failure) : Outcome.unsure("Shifting did not hear whether it went out. " + Outcome.reason(failure));
        }
    }

    private void end(PullRequestStep begun, Outcome outcome)
    {
        PullRequestStep ended = begun.in(outcome.state(), outcome.detail(), clock.instant()).toBuilder().result(outcome.result()).build();
        if (!steps.update(begun, ended)) {
            log.warn("The end of step {} was not saved: {}", begun.id(), outcome.state());
        }
    }

    /** Shifting stopped in the middle of it. */
    private void goOn(PullRequestStep begun)
    {
        if (planned.work(begun.action()).repeatable()) {
            steps.update(begun, begun.in(State.PLANNED, Optional.empty(), clock.instant()));
        }
        else {
            end(begun, Outcome.unsure("Shifting stopped before it heard whether it went out"));
        }
    }

    @PreDestroy
    public void close()
    {
        worker.close();
    }
}
