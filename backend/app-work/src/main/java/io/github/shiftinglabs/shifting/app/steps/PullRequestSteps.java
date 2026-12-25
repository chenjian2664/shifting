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
import io.github.shiftinglabs.shifting.agent.core.TurnId;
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
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static java.util.Comparator.comparing;
import static java.util.Objects.requireNonNull;

/**
 * What is planned for a pull request, and who may plan it: the user by hand, or a task's agent on the user's own words. Without such words an
 * agent only has an idea, which waits for the user. {@link StepRunner} does the steps.
 */
@Service
public class PullRequestSteps
{
    private static final int MOST = 30;
    private static final int IDEAS = 5;
    private static final Set<State> OPEN = ImmutableSet.of(State.IDEA, State.PLANNED, State.ASKS, State.FAILED, State.UNSURE);

    private final PullRequestStepStore steps;
    private final TaskPullRequestOwnership ownership;
    private final PullRequestStore pullRequests;
    private final Map<Class<? extends StepAction>, StepWork> works;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    /** Published once a step was planned or sent, so that one whose moment has come does not wait for the next look. */
    public record StepsPlanned() {}

    public PullRequestSteps(PullRequestStepStore steps, TaskPullRequestOwnership ownership, PullRequestStore pullRequests, List<StepWork> works, ApplicationEventPublisher events,
            Clock clock)
    {
        this.steps = requireNonNull(steps, "steps is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.works = works.stream().collect(toImmutableMap(StepWork::kind, work -> work));
        this.events = requireNonNull(events, "events is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** When the moment of a step was; empty while it is still to come. */
    static Optional<Instant> moment(PullRequestStep step, Optional<PullRequest> pullRequest)
    {
        return switch (step.moment()) {
            case NOW -> Optional.of(step.createdAt());
            case OPENED -> pullRequest.map(PullRequest::createdAt);
            case MERGED -> pullRequest.filter(PullRequestSteps::merged).map(pull -> Optional.ofNullable(pull.mergedAt()).orElse(pull.updatedAt()));
        };
    }

    static boolean merged(PullRequest pullRequest)
    {
        return pullRequest.mergedAt() != null || "merged".equalsIgnoreCase(pullRequest.state());
    }

    /** What a step does, with the address of its pull request in the words. What the user is shown before they send it is what goes out. */
    static StepAction addressed(PullRequestStep step, Optional<PullRequest> pullRequest)
    {
        return pullRequest.map(PullRequest::htmlUrl).map(step.action()::withPullRequest).orElse(step.action());
    }

    StepWork work(StepAction action)
    {
        return Optional.ofNullable(works.get(action.getClass())).orElseThrow(() -> new IllegalArgumentException("Shifting cannot do this step here"));
    }

    /** The steps of a pull request, with those that its tasks planned before it was there, in the order they were planned. What the user left out is gone. */
    public List<PullRequestStep> list(String workspaceId, int number)
    {
        return Stream.concat(
                        ownership.key(workspaceId, number).stream().flatMap(key -> steps.listByPullRequest(key).stream()),
                        ownership.makers(workspaceId, number).stream().flatMap(task -> steps.listByTask(task).stream()).filter(step -> step.pullRequest().isEmpty()))
                .filter(step -> step.state() != State.LEFT_OUT || step.detail().isPresent())
                .sorted(comparing(PullRequestStep::createdAt).thenComparing(PullRequestStep::id)).collect(toImmutableList());
    }

    /** The steps planned in a task, which its conversation shows at the turn that planned them. */
    public List<PullRequestStep> listByTask(String taskId)
    {
        return steps.listByTask(taskId).stream().filter(step -> step.state() != State.LEFT_OUT).collect(toImmutableList());
    }

    /** What waits for the user's click after its moment, for Home. */
    public List<PullRequestStep> waiting()
    {
        return steps.listIn(ImmutableSet.of(State.ASKS, State.FAILED, State.UNSURE));
    }

    /** The user plans a step by hand. */
    public PullRequestStep add(String workspaceId, int number, Moment moment, StepAction action)
    {
        String key = ownership.key(workspaceId, number).orElseThrow(() -> new IllegalArgumentException("Shifting does not follow this repository"));
        StepAction checked = work(action).check(workspaceId, action);
        checkArgument(steps.listByPullRequest(key).stream().filter(step -> OPEN.contains(step.state())).count() < MOST, "A pull request has at most %s steps", MOST);
        Instant now = clock.instant();
        PullRequestStep step = new PullRequestStep(UUID.randomUUID().toString(), workspaceId, Optional.of(key), Optional.empty(), Optional.empty(),
                stillToCome(moment, key), checked, Author.USER, Optional.empty(), State.PLANNED, Optional.empty(), 0, Optional.empty(), Optional.empty(), 0, now, now);
        return plan(step);
    }

    /**
     * A task's agent plans a step. Asked for twice in one turn, it is one step.
     *
     * @param said the user's sentence that asks for it; without one it is only an idea
     */
    public PullRequestStep add(AgentTask task, TurnId turn, Moment moment, StepAction action, Optional<String> said)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        String taskId = task.id().toString();
        StepAction checked = work(action).check(workspaceId, action);
        List<PullRequestStep> before = steps.listByTask(taskId);
        checkArgument(before.stream().filter(step -> OPEN.contains(step.state())).count() < MOST, "A task plans at most %s steps", MOST);
        checkArgument(said.isPresent() || before.stream().filter(step -> step.state() == State.IDEA).count() < IDEAS, "%s ideas already wait for the user", IDEAS);
        Optional<String> key = key(task, workspaceId);
        Instant now = clock.instant();
        PullRequestStep step = new PullRequestStep(stableId(taskId + "\n" + turn + "\n" + moment + "\n" + checked).toString(), workspaceId, key, Optional.of(taskId),
                Optional.of(turn.toString()), key.map(pull -> stillToCome(moment, pull)).orElse(moment), checked, Author.AGENT, said, said.isPresent() ? State.PLANNED : State.IDEA,
                Optional.empty(), 0, Optional.empty(), Optional.empty(), 0, now, now);
        return plan(step);
    }

    /** Keeps what a task's agent sent at once, with the user's yes on its card, beside what the pull request's steps sent. */
    public void sent(AgentTask task, TurnId turn, StepAction action, Optional<String> result)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        Instant now = clock.instant();
        steps.insertIfAbsent(new PullRequestStep(UUID.randomUUID().toString(), workspaceId, key(task, workspaceId), Optional.of(task.id().toString()), Optional.of(turn.toString()),
                Moment.NOW, action, Author.AGENT, Optional.empty(), State.DONE, Optional.empty(), 1, Optional.empty(), result, 0, now, now));
    }

    private Optional<String> key(AgentTask task, String workspaceId)
    {
        return ownership.linkedPullRequest(task).flatMap(pull -> ownership.key(workspaceId, pull.number()));
    }

    private PullRequestStep plan(PullRequestStep step)
    {
        steps.insertIfAbsent(step);
        events.publishEvent(new StepsPlanned());
        return steps.find(step.id()).orElseThrow();
    }

    /** What waits for a moment that has passed is done at once. */
    private Moment stillToCome(Moment moment, String key)
    {
        Optional<PullRequest> pull = find(key);
        return moment == Moment.OPENED && pull.isPresent() || moment == Moment.MERGED && pull.filter(PullRequestSteps::merged).isPresent() ? Moment.NOW : moment;
    }

    /** The pull request of a step as it was last read; empty while its task has none. */
    Optional<PullRequest> pullRequest(PullRequestStep step)
    {
        return step.pullRequest().flatMap(this::find);
    }

    private Optional<PullRequest> find(String key)
    {
        return pullRequests.findByHostingRepository(WorkLink.repositoryId(key).orElseThrow(), WorkLink.pullRequestNumber(key).orElseThrow());
    }

    /** The user's own words or another moment for a step that is not under way. */
    public PullRequestStep change(String id, long revision, Moment moment, StepAction action)
    {
        PullRequestStep step = require(id, revision);
        StepAction checked = work(action).check(step.workspaceId(), action);
        PullRequestStep changed = step.toBuilder().moment(step.pullRequest().map(key -> stillToCome(moment, key)).orElse(moment)).action(checked).updatedAt(clock.instant())
                .author(checked.equals(step.action()) ? step.author() : Author.USER).build();
        return save(step, changed);
    }

    /** The user adds an agent's idea. */
    public PullRequestStep accept(String id, long revision)
    {
        PullRequestStep step = require(id, revision);
        checkArgument(step.state() == State.IDEA, "This step is planned already");
        PullRequestStep planned = step.in(State.PLANNED, Optional.empty(), clock.instant());
        boolean passed = step.pullRequest().filter(key -> stillToCome(step.moment(), key) == Moment.NOW).isPresent();
        return save(step, passed ? planned.toBuilder().released(Optional.of(clock.instant())).build() : planned);
    }

    /** The user sends what waited for their click. */
    public PullRequestStep send(String id, long revision)
    {
        PullRequestStep step = require(id, revision);
        return save(step, step.release(clock.instant()));
    }

    /** The user looked, and what nobody knew of is there. */
    public PullRequestStep found(String id, long revision)
    {
        PullRequestStep step = require(id, revision);
        checkArgument(step.state() == State.UNSURE, "Nobody has to look for this step");
        return save(step, step.in(State.DONE, Optional.empty(), clock.instant()));
    }

    /** The user does not want it. */
    public void leaveOut(String id, long revision)
    {
        PullRequestStep step = require(id, revision);
        save(step, step.in(State.LEFT_OUT, Optional.empty(), clock.instant()));
    }

    public PullRequestStep require(String id)
    {
        return steps.find(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "This step is gone"));
    }

    private PullRequestStep require(String id, long revision)
    {
        PullRequestStep step = require(id);
        if (step.revision() != revision || !OPEN.contains(step.state())) {
            throw changedMeanwhile();
        }
        return step;
    }

    private PullRequestStep save(PullRequestStep read, PullRequestStep changed)
    {
        if (!steps.update(read, changed)) {
            throw changedMeanwhile();
        }
        events.publishEvent(new StepsPlanned());
        return require(read.id());
    }

    private static ResponseStatusException changedMeanwhile()
    {
        return new ResponseStatusException(HttpStatus.CONFLICT, "This step changed meanwhile. Look at it again.");
    }
}
