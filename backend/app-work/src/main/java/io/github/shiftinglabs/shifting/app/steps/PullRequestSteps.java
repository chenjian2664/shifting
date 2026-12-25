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

import com.google.common.collect.ImmutableList;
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
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NewTicket;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.base.Preconditions.checkState;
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
    private static final Logger log = LoggerFactory.getLogger(PullRequestSteps.class);
    private static final int MOST = 30;
    private static final int IDEAS = 5;
    /** So long the user has at least to look at what an agent planned for the opening. */
    private static final Duration LOOK = Duration.ofMinutes(5);
    static final Set<State> OPEN = ImmutableSet.of(State.IDEA, State.PLANNED, State.ASKS, State.FAILED, State.UNSURE);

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
            case OPENED -> pullRequest.filter(PullRequestSteps::opened).map(PullRequest::createdAt);
            case MERGED -> pullRequest.filter(PullRequestSteps::merged).map(pull -> Optional.ofNullable(pull.mergedAt()).orElse(pull.updatedAt()));
        };
    }

    /** A draft is not out yet, and one that was closed without a merge is out no more. */
    private static boolean opened(PullRequest pullRequest)
    {
        return merged(pullRequest) || TaskPullRequestOwnership.isOpen(pullRequest) && !pullRequest.draft();
    }

    static boolean merged(PullRequest pullRequest)
    {
        return pullRequest.mergedAt() != null || "merged".equalsIgnoreCase(pullRequest.state());
    }

    /** What a step does, with the address of its pull request in the words. What the user is shown before they send it is what goes out. */
    static StepAction addressed(StepAction action, Optional<PullRequest> pullRequest)
    {
        return pullRequest.map(PullRequest::htmlUrl).map(action::withPullRequest).orElse(action);
    }

    /** Why the words of an {@link #addressed} step still lack the address of its pull request, when they do. */
    static Optional<String> unaddressed(StepAction action, Optional<PullRequest> pullRequest)
    {
        // Any address tells whether they still wait for theirs.
        return action.equals(action.withPullRequest("#")) ? Optional.empty()
                : Optional.of(pullRequest.isEmpty() ? "Its words name the pull request, and there is none yet" : "Its words are too long with the address of the pull request");
    }

    /** Whether it can still be changed, sent or left out. */
    public static boolean isOpen(PullRequestStep step)
    {
        return OPEN.contains(step.state());
    }

    /** Whether an agent had it by itself, and the user did not add it. */
    private static boolean isIdea(PullRequestStep step)
    {
        return step.state() == State.IDEA || step.state() == State.LEFT_OUT && step.said().isEmpty();
    }

    StepWork work(StepAction action)
    {
        return Optional.ofNullable(works.get(action.getClass())).orElseThrow(() -> new IllegalArgumentException("Shifting cannot do this step here"));
    }

    /** The steps of a pull request, with those that its tasks planned before it was there, in the order they were planned. What the user left out is gone. */
    public List<PullRequestStep> list(String workspaceId, int number)
    {
        Optional<String> key = ownership.key(workspaceId, number);
        Optional<Instant> opened = key.flatMap(this::find).map(PullRequest::createdAt);
        return Stream.concat(
                        key.stream().flatMap(pull -> steps.listByPullRequest(pull).stream()),
                        ownership.makers(workspaceId, number).stream().flatMap(task -> steps.listByTask(task).stream()).filter(step -> step.pullRequest().isEmpty())
                                // What a task plans later, and not for this one, waits for its next one.
                                .filter(step -> !OPEN.contains(step.state()) || opened.filter(step.createdAt()::isBefore).isPresent()))
                .filter(step -> step.state() != State.LEFT_OUT || step.detail().isPresent())
                .sorted(comparing(PullRequestStep::createdAt).thenComparing(PullRequestStep::id)).collect(toImmutableList());
    }

    /** When the pull request of a planned step closed without a merge, as long as nobody opens it again. The step does nothing then. */
    Optional<Instant> closed(PullRequestStep step)
    {
        return step.moment() == Moment.NOW || step.released().isPresent() || step.state() != State.PLANNED && step.state() != State.IDEA ? Optional.empty()
                : pullRequest(step).filter(pull -> !merged(pull)).flatMap(pull -> TaskPullRequestOwnership.allEnded(ImmutableList.of(pull)));
    }

    /** What holds a step back although its moment has come. */
    Optional<String> waitsFor(PullRequestStep step)
    {
        return step.state() != State.PLANNED || step.released().or(() -> moment(step, pullRequest(step))).isEmpty() ? Optional.empty()
                : work(step.action()).waitsFor(step.action()).or(step::detail)
                        .or(() -> Optional.of("Goes in a few minutes, so that you can look at it first").filter(_ -> isToBeLookedAt(step)));
    }

    /** Whether an agent planned it for the opening just now. Shifting may open the pull request right after its answer, and the user should see the words first. */
    boolean isToBeLookedAt(PullRequestStep step)
    {
        return step.moment() == Moment.OPENED && step.author() == Author.AGENT && step.released().isEmpty() && step.createdAt().isAfter(clock.instant().minus(LOOK));
    }

    /** The steps of a task's pull request, or those planned in the task while it has none. */
    public List<PullRequestStep> list(AgentTask task)
    {
        return current(task).map(pull -> list(task.workspaceId().orElseThrow(), pull.number()))
                .orElseGet(() -> listByTask(task.id().toString()).stream().filter(step -> closed(step).isEmpty()).collect(toImmutableList()));
    }

    /** The number of the pull request that a task works on, which the user may call it by. */
    public Optional<Integer> number(AgentTask task)
    {
        return current(task).map(PullRequest::number);
    }

    /** The pull request that a task's steps are for. After one that closed without a merge they wait for the next one of the task. */
    private Optional<PullRequest> current(AgentTask task)
    {
        return ownership.ownPullRequest(task).filter(pull -> !TaskPullRequestOwnership.isAbandoned(pull));
    }

    /** The key of that pull request; empty while there is none. */
    Optional<String> key(AgentTask task)
    {
        return current(task).flatMap(pull -> ownership.key(task.workspaceId().orElseThrow(), pull.number()));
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
        checkArgument(steps.listByPullRequest(key).stream().filter(PullRequestSteps::isOpen).count() < MOST, "A pull request has at most %s steps", MOST);
        Instant now = clock.instant();
        PullRequestStep step = new PullRequestStep(UUID.randomUUID().toString(), workspaceId, Optional.of(key), Optional.empty(), Optional.empty(),
                stillToCome(moment, key), checked, Author.USER, Optional.empty(), State.PLANNED, Optional.empty(), 0, Optional.empty(), Optional.empty(), 0, now, now);
        return plan(step);
    }

    /**
     * A task's agent plans a step. The same step again while it is still to come is no second one, also when another task of the pull request has
     * it, and the user's sentence turns an idea into a plan. One message goes to a place at a moment, so new words take the place of those that an
     * agent planned there. What is said once the moment has passed would be done before anybody could look at it, so it is an idea, too, also when it
     * takes the place of words that still wait. An idea that was left out does not come back by itself, and nothing that the user left out comes back
     * in the same turn.
     *
     * @param said the user's sentence that asks for it; without one it is only an idea
     */
    public PullRequestStep add(AgentTask task, TurnId turn, Moment moment, StepAction action, Optional<String> said)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        String taskId = task.id().toString();
        StepAction checked = work(action).check(workspaceId, action);
        Optional<String> key = key(task);
        Moment due = key.map(pull -> stillToCome(moment, pull)).orElse(moment);
        State state = said.isPresent() && due == moment ? State.PLANNED : State.IDEA;
        Instant now = clock.instant();
        Optional<String> inTurn = Optional.of(turn.toString());
        List<PullRequestStep> there = around(task).stream().filter(step -> step.moment() == due || step.moment() == moment)
                .filter(step -> step.action().equals(checked) || samePlace(step.action(), checked)).collect(toImmutableList());
        checkArgument(there.stream().noneMatch(step -> step.state() == State.LEFT_OUT && step.author() == Author.USER && step.turnId().equals(inTurn)),
                "The user left this out while you worked. Only a new message of theirs brings it back. Tell them so");
        List<PullRequestStep> same = there.stream().filter(step -> step.action().equals(checked)).collect(toImmutableList());
        Optional<PullRequestStep> open = same.stream().filter(PullRequestSteps::isOpen).findFirst();
        if (open.isPresent()) {
            PullRequestStep step = open.orElseThrow();
            boolean askedNow = step.state() == State.IDEA && state == State.PLANNED;
            return askedNow ? save(step, step.in(state, Optional.empty(), now).toBuilder().turnId(inTurn).said(said).build()) : step;
        }
        Optional<PullRequestStep> other = there.stream().filter(step -> said.isPresent() && step.state() != State.IDEA && step.state() != State.LEFT_OUT)
                .filter(step -> isOpen(step) || step.turnId().equals(inTurn)).findFirst();
        if (other.isPresent()) {
            PullRequestStep step = other.orElseThrow();
            checkArgument(isWordedByAgent(step), "The user has their own words for this place, or it went out or waits for their click, so nothing is planned. "
                    + "list shows it. Tell them so");
            return save(step, step.toBuilder().workspaceId(workspaceId).taskId(Optional.of(taskId)).turnId(inTurn).action(checked).said(said.filter(_ -> state == State.PLANNED))
                    .state(state).createdAt(now).updatedAt(now).build());
        }
        List<PullRequestStep> before = steps.listByTask(taskId);
        long left = same.stream().filter(step -> step.state() == State.LEFT_OUT).count();
        checkArgument(said.isPresent() || left == 0, "This was left out before, so only the user's own words bring it back");
        checkArgument(before.stream().filter(PullRequestSteps::isOpen).count() < MOST, "A task plans at most %s steps", MOST);
        // One that the user left out counts on, or it would come back in other words.
        checkArgument(state == State.PLANNED || before.stream().filter(PullRequestSteps::isIdea).count() < IDEAS,
                "%s ideas of this task already wait for the user or were left out, so leave no more", IDEAS);
        // Two calls at once make one step, too.
        String id = stableId(taskId + "\n" + turn + "\n" + due + "\n" + checked + "\n" + left).toString();
        PullRequestStep step = new PullRequestStep(id, workspaceId, key, Optional.of(taskId), inTurn, due, checked, Author.AGENT,
                said.filter(_ -> state == State.PLANNED), state, Optional.empty(), 0, Optional.empty(), Optional.empty(), 0, now, now);
        return plan(step);
    }

    /** What an agent planned to say in the same place, whose words are an agent's to change as long as the user has not written their own. */
    public Optional<PullRequestStep> worded(AgentTask task, Moment moment, StepAction action)
    {
        return around(task).stream().filter(step -> step.moment() == moment && samePlace(step.action(), action) && isWordedByAgent(step)).findFirst();
    }

    private static boolean isWordedByAgent(PullRequestStep step)
    {
        return step.state() == State.PLANNED && step.author() == Author.AGENT;
    }

    /** The steps of a task's pull request, and those that wait for it to be there, also what was left out. What an earlier one had is not among them. */
    private List<PullRequestStep> around(AgentTask task)
    {
        return Stream.concat(key(task).stream().flatMap(pull -> steps.listByPullRequest(pull).stream()),
                steps.listByTask(task.id().toString()).stream().filter(step -> step.pullRequest().isEmpty())).collect(toImmutableList());
    }

    /**
     * What an agent wants to do at once, as the user sees it on a card: with the pull request's address in its words. What cannot be done now is
     * refused before they are asked.
     */
    public StepAction ready(AgentTask task, StepAction action)
    {
        StepAction checked = work(action).check(task.workspaceId().orElseThrow(), action);
        Optional<PullRequest> pull = ownership.ownPullRequest(task);
        StepAction ready = addressed(checked, pull);
        unaddressed(ready, pull).or(() -> work(ready).waitsFor(ready)).ifPresent(reason -> {
            throw new IllegalStateException(reason);
        });
        return ready;
    }

    /** Begins what the user allowed. The same is not begun again in one turn unless the first surely did not happen. */
    PullRequestStep begin(AgentTask task, TurnId turn, StepAction action)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        String taskId = task.id().toString();
        long tried = steps.listByTask(taskId).stream().filter(step -> step.moment() == Moment.NOW && step.state() == State.LEFT_OUT && step.action().equals(action)).count();
        String id = stableId(taskId + "\n" + turn + "\n" + Moment.NOW + "\n" + action + "\n" + tried).toString();
        checkState(steps.find(id).isEmpty(), "This was done in this turn already, or it may have been. Tell the user so");
        Instant now = clock.instant();
        steps.insertIfAbsent(new PullRequestStep(id, workspaceId, key(task), Optional.of(taskId), Optional.of(turn.toString()), Moment.NOW, action, Author.AGENT,
                Optional.empty(), State.STARTED, Optional.empty(), 1, Optional.empty(), Optional.empty(), 0, now, now));
        return require(id);
    }

    /** Whether both say something to the same people in the same place. */
    private static boolean samePlace(StepAction one, StepAction other)
    {
        return switch (one) {
            case SlackMessage message -> other instanceof SlackMessage also && message.team().equals(also.team()) && message.channel().equals(also.channel())
                    && message.thread().equals(also.thread());
            case TicketComment comment -> other instanceof TicketComment also && comment.cloudId().equals(also.cloudId()) && comment.issueId().equals(also.issueId());
            case Email email -> other instanceof Email also && email.to().equals(also.to());
            case NewTicket _, NextTask _ -> false;
        };
    }

    /**
     * Keeps what a task's agent sent at once, with the user's yes on its card, beside what the pull request's steps sent. It is out by then, so
     * the agent must not hear of a failure here: it would take it for one of the send.
     */
    public void sent(AgentTask task, TurnId turn, StepAction action, Optional<String> result)
    {
        try {
            String workspaceId = task.workspaceId().orElseThrow();
            Instant now = clock.instant();
            steps.insertIfAbsent(new PullRequestStep(UUID.randomUUID().toString(), workspaceId, key(task), Optional.of(task.id().toString()),
                    Optional.of(turn.toString()), Moment.NOW, action, Author.AGENT, Optional.empty(), State.DONE, Optional.empty(), 1, Optional.empty(), result, 0, now, now));
        }
        catch (RuntimeException failure) {
            log.warn("What task {} sent was not kept", task.id(), failure);
        }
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
        return find(key).filter(pull -> moment == Moment.OPENED && opened(pull) || moment == Moment.MERGED && merged(pull)).isPresent() ? Moment.NOW : moment;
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

    /** The user's own words or another moment for a step that is not under way, which is their yes to it, too. */
    public PullRequestStep change(String id, long revision, Moment moment, StepAction action)
    {
        PullRequestStep step = require(id, revision);
        StepAction checked = work(action).check(step.workspaceId(), action);
        return save(step, agreed(step.toBuilder().moment(due(step, moment)).action(checked).author(checked.equals(step.action()) ? step.author() : Author.USER).build()));
    }

    /** The step with the user's yes of now: it goes at once when its moment has passed, however long ago, and else not before that comes. */
    private PullRequestStep agreed(PullRequestStep step)
    {
        Instant now = clock.instant();
        return step.in(State.PLANNED, Optional.empty(), now).toBuilder().released(Optional.of(now).filter(_ -> due(step, step.moment()) == Moment.NOW)).build();
    }

    private Moment due(PullRequestStep step, Moment moment)
    {
        return step.pullRequest().map(key -> stillToCome(moment, key)).orElse(moment);
    }

    /** The user adds an agent's idea, or sends what waited for their click. A place gets one message, so an idea takes the place of what an agent planned there. */
    public PullRequestStep send(String id, long revision)
    {
        PullRequestStep step = require(id, revision);
        if (step.state() == State.IDEA) {
            step.pullRequest().map(steps::listByPullRequest).orElseGet(() -> steps.listByTask(step.taskId().orElseThrow())).stream()
                    .filter(other -> isWordedByAgent(other) && other.pullRequest().equals(step.pullRequest()) && other.moment() == step.moment()
                            && samePlace(other.action(), step.action()))
                    .forEach(other -> save(other, other.in(State.LEFT_OUT, Optional.empty(), clock.instant())));
        }
        return save(step, agreed(step));
    }

    /** The user looked, and what nobody knew of is there. */
    public PullRequestStep found(String id, long revision)
    {
        PullRequestStep step = require(id, revision);
        checkArgument(step.state() == State.UNSURE, "Nobody has to look for this step");
        return save(step, step.in(State.DONE, Optional.empty(), clock.instant()));
    }

    /** The user does not want it, which is their word on it from here on. */
    public void leaveOut(String id, long revision)
    {
        PullRequestStep step = require(id, revision);
        save(step, step.in(State.LEFT_OUT, Optional.empty(), clock.instant()).toBuilder().author(Author.USER).build());
    }

    /** Leaves a step out for them. With a reason it stays on the page of the pull request, which shows why it is not done. */
    public void leaveOut(String id, long revision, Optional<String> why)
    {
        PullRequestStep step = require(id, revision);
        save(step, step.in(State.LEFT_OUT, why, clock.instant()));
    }

    /** Begins what waited for the user's click. */
    PullRequestStep begin(String id, long revision)
    {
        PullRequestStep step = require(id, revision);
        Instant now = clock.instant();
        return save(step, step.release(now).begin(now));
    }

    public PullRequestStep require(String id)
    {
        return steps.find(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "This step is gone"));
    }

    private PullRequestStep require(String id, long revision)
    {
        PullRequestStep step = require(id);
        if (step.revision() != revision || !isOpen(step)) {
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
