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
package io.github.shiftinglabs.shifting.app.backport;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import com.google.common.util.concurrent.Striped;
import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskService;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnService;
import io.github.shiftinglabs.shifting.agent.core.AutomationLevel;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.QueueAgentInputCommand;
import io.github.shiftinglabs.shifting.agent.core.RenameAgentTaskCommand;
import io.github.shiftinglabs.shifting.agent.core.StartAgentTurnCommand;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.TurnState;
import io.github.shiftinglabs.shifting.agent.core.store.AgentApprovalStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.InteractiveAgentTaskCreator;
import io.github.shiftinglabs.shifting.app.agent.PullRequestTaskService;
import io.github.shiftinglabs.shifting.app.cherrypick.MergedPullRequestResolver;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrations;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelType;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.service.settings.ModelSettingsService;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingRead;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRelationships;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRelationships.Position;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRepositoryContext;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRepositoryService;
import io.github.shiftinglabs.shifting.core.backport.BackportChain;
import io.github.shiftinglabs.shifting.core.backport.BackportChainStore;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Ask;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Asked;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Cause;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Check;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.State;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackportStore;
import io.github.shiftinglabs.shifting.core.cherrypick.MergedPullRequestRange;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestIdentity;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.Lock;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.base.Preconditions.checkState;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.untyped;
import static io.github.shiftinglabs.shifting.app.utils.Locks.withLock;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static java.util.Objects.requireNonNull;

/**
 * Copies an open pull request into a fork so that the fork's CI runs beside its own, and keeps the copy up to date until it merges. An ordinary
 * task of the fork does the work. {@link BackportChainService} is the other way, which waits for the merge.
 *
 * <p>Nothing of the fork goes to the pull request's side by itself. What can go is a request that the user picked and read, made of a name the
 * public code has and a fixed sentence, or of the user's own words, checked by {@link PublicWords}.
 */
@Service
public class EarlyBackportService
{
    private static final Logger log = LoggerFactory.getLogger(EarlyBackportService.class);
    private static final int MAXIMUM_CAUSES = 200;
    /** How long the host's last answer is trusted while the stored row says nothing new. */
    private static final Duration RECHECK = Duration.ofMinutes(10);
    private final EarlyBackportStore store;
    private final BackportChainStore chains;
    private final EarlyCommits commits;
    private final MergedPullRequestResolver landed;
    private final WorkspaceStore workspaces;
    private final WorkspaceRelationships relationships;
    private final WorkspaceRepositoryService repositories;
    private final WorkspaceHostingService hosting;
    private final HostingIntegrations integrations;
    private final PullRequestStore pullRequests;
    private final TaskPullRequestOwnership ownership;
    private final PullRequestTaskService pullRequestTasks;
    private final InteractiveAgentTaskCreator creator;
    private final AgentTaskStore tasks;
    private final AgentTurnStore turns;
    private final AgentApprovalStore approvals;
    private final AgentTaskService taskService;
    private final AgentTurnService turnService;
    private final ModelSettingsService models;
    private final AppSettingsService settings;
    private final Clock clock;
    private final Striped<Lock> locks = Striped.lock(64);
    private final Map<String, Instant> asked = new ConcurrentHashMap<>();

    public EarlyBackportService(EarlyBackportStore store, BackportChainStore chains, EarlyCommits commits, MergedPullRequestResolver landed, WorkspaceStore workspaces,
            WorkspaceRelationships relationships, WorkspaceRepositoryService repositories, WorkspaceHostingService hosting, HostingIntegrations integrations,
            PullRequestStore pullRequests, TaskPullRequestOwnership ownership, PullRequestTaskService pullRequestTasks, InteractiveAgentTaskCreator creator,
            AgentTaskStore tasks, AgentTurnStore turns, AgentApprovalStore approvals, AgentTaskService taskService, AgentTurnService turnService,
            ModelSettingsService models, AppSettingsService settings, Clock clock)
    {
        this.store = requireNonNull(store, "store is null");
        this.chains = requireNonNull(chains, "chains is null");
        this.commits = requireNonNull(commits, "commits is null");
        this.landed = requireNonNull(landed, "landed is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.relationships = requireNonNull(relationships, "relationships is null");
        this.repositories = requireNonNull(repositories, "repositories is null");
        this.hosting = requireNonNull(hosting, "hosting is null");
        this.integrations = requireNonNull(integrations, "integrations is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.pullRequestTasks = requireNonNull(pullRequestTasks, "pullRequestTasks is null");
        this.creator = requireNonNull(creator, "creator is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.approvals = requireNonNull(approvals, "approvals is null");
        this.taskService = requireNonNull(taskService, "taskService is null");
        this.turnService = requireNonNull(turnService, "turnService is null");
        this.models = requireNonNull(models, "models is null");
        this.settings = requireNonNull(settings, "settings is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** A fork that a pull request of this workspace can be copied into. */
    public record Destination(String workspaceId, String repository) {}

    /** What the fork's task does now. */
    public enum Work { CHECKING, WORKING, NEEDS_YOU, RESTING }

    /** {@code sentence} is what the pull request's task would get. */
    public record Choice(Ask ask, String sentence) {}

    /** {@code suggested} is whether asking there spares more than one fix here. */
    public record CauseView(String id, String name, String what, List<String> files, Ask ask, boolean suggested, List<Choice> choices) {}

    /** {@code current} is whether it is about the commits that are copied now. */
    public record CheckView(String head, boolean current, List<CauseView> causes, int own) {}

    /**
     * What a page shows.
     *
     * @param source whether the page that asks is the copied pull request's own; the other side's causes are then counted and not told
     * @param open how many changes the user could still ask for, as far as Shifting suggests it
     * @param waitsForAnswer whether the user asked for something and the pull request has not moved since
     */
    public record View(String id, boolean source, EarlyBackport.State state, Optional<String> reason, String sourceWorkspaceId, String sourceRepository, int number, boolean merged,
            String targetWorkspaceId, String targetRepository, String targetTaskId, Optional<Integer> pullRequest, Optional<Boolean> draft, Work work,
            int open, Optional<CheckView> check, List<String> asked, boolean waitsForAnswer) {}

    /** {@code cause} is the id of one that was found. */
    public record Pick(String cause, Ask ask) {}

    /**
     * What the user sends.
     *
     * @param head the head the picks were made for, so none goes for a list that changed meanwhile
     * @param words the user's own, beside the picks
     */
    public record Question(String head, List<Pick> picks, Optional<String> words)
    {
        public Question
        {
            picks = ImmutableList.copyOf(picks);
            requireNonNull(words, "words is null");
        }
    }

    public List<Destination> destinations(String workspaceId)
    {
        return relationships.related(workspaceId).stream().filter(related -> related.position() == Position.DOWNSTREAM)
                .flatMap(related -> workspaces.findById(related.workspaceId()).stream())
                .map(workspace -> new Destination(workspace.id(), workspace.monitoredRepository().fullName())).collect(toImmutableList());
    }

    /** Those the pull request is part of, on either side. */
    public List<View> list(String workspaceId, int number)
    {
        return store.list().stream().filter(each -> each.involves(workspaceId)).flatMap(each -> {
            boolean source = each.sourceWorkspaceId().equals(workspaceId) && each.number() == number;
            return source || each.targetWorkspaceId().equals(workspaceId) && copy(each).filter(pull -> pull.number() == number).isPresent()
                    ? Stream.of(view(each, source)) : Stream.empty();
        }).collect(toImmutableList());
    }

    /** The user's click. It covers the branch and the draft pull request in the fork, and nothing on the pull request's own side. */
    public View start(String workspaceId, int number, String destination)
    {
        String place = stableId("early-backport:" + workspaceId + ":" + number + ":" + destination).toString();
        return withLock(locks.get(place), () -> {
            Optional<EarlyBackport> saved = store.list().stream().filter(each -> each.state() == State.ACTIVE && each.sourceWorkspaceId().equals(workspaceId)
                    && each.number() == number && each.targetWorkspaceId().equals(destination)).findFirst();
            if (saved.isPresent()) {
                return view(saved.orElseThrow(), true);
            }
            Workspace source = workspaces.findById(workspaceId).orElseThrow(() -> new IllegalArgumentException("Workspace is unavailable"));
            checkArgument(destinations(workspaceId).stream().anyMatch(each -> each.workspaceId().equals(destination)), "Link that repository as a Fork of this one first");
            relationships.requireRelated(workspaceId, destination);
            relationships.requireTransferAllowed(source.monitoredRepository(), workspaces.findById(destination).orElseThrow().monitoredRepository());
            checkArgument(chains.list().stream().noneMatch(chain -> waitsFor(chain, workspaceId, number, destination)),
                    "A backport there waits for the merge already; stop it first");
            PullRequestIdentity pr = identity(source, number);
            checkArgument(pr.state() == PullRequestIdentity.State.OPEN, "This pull request is not open any more; backport it after the merge");
            WorkspaceRepositoryContext fork = repositories.requireReadyRepository(destination);
            // A stopped one can start again. It keeps its row, which keeps its task behind the wall and its pull request a draft.
            TaskId target = TaskId.random();
            String id = stableId("early-backport:" + place + ":" + target).toString();
            EarlyCommits.Range range = commits.fetch(fork.repository(), id, workspaceId, url(source), integrations.of(source.server()).contents().headRef(number), pr.baseBranch());
            checkArgument(!range.commits().isEmpty(), "This pull request has no commits to copy");
            Instant now = clock.instant();
            EarlyBackport fresh = new EarlyBackport(id, workspaceId, source.monitoredRepository().fullName(), number,
                    pullRequestTasks.find(workspaceId, source.monitoredRepository().fullName(), number).map(task -> task.id().toString()), destination, target.toString(),
                    range.head(), false, Optional.empty(), Optional.empty(), State.ACTIVE, Optional.empty(), 0, now, now);
            // Saved first: the wall between both sides stands before the task has its first word.
            EarlyBackport backport = store.createOrGet(fresh);
            String title = pullRequest(backport).map(PullRequest::title).orElse(EarlyBackportOrders.name(backport));
            try {
                create(backport, target, EarlyBackportOrders.first(backport, title, range), key(backport));
            }
            catch (RuntimeException failure) {
                store.save(require(id).stopped(Optional.ofNullable(failure.getMessage()), clock.instant()));
                throw failure;
            }
            taskService.rename(new RenameAgentTaskCommand(target, taskService.get(target).version(), clip("Backport: " + title)));
            return view(require(id), true);
        });
    }

    private static boolean waitsFor(BackportChain chain, String workspaceId, int number, String destination)
    {
        return (chain.state() == BackportChain.State.ACTIVE || chain.state() == BackportChain.State.BLOCKED) && chain.source().workspaceId().equals(workspaceId)
                && chain.sourcePullRequest().filter(pr -> pr.number() == number).isPresent()
                && chain.hops().stream().anyMatch(hop -> !hop.completed() && hop.route().workspaceId().equals(destination));
    }

    /** Ends it. The fork's branch, pull request and task stay. */
    public View stop(String workspaceId, String id)
    {
        return withLock(locks.get(id), () -> {
            EarlyBackport backport = involving(workspaceId, id);
            if (backport.state() == State.ACTIVE) {
                backport = store.save(backport.stopped(Optional.empty(), clock.instant()));
                turns.findActive(TaskId.valueOf(backport.targetTaskId())).ifPresent(turn -> turnService.cancelActive(turn.id()));
            }
            return view(backport, backport.sourceWorkspaceId().equals(workspaceId));
        });
    }

    /** What the fork's task found, as its own turn reports it. */
    public String report(String taskId, TurnId turnId, List<Cause> causes, int own)
    {
        EarlyBackport found = ofTarget(taskId).orElseThrow(() -> new IllegalArgumentException("This task copies no open pull request"));
        checkState(turns.findActive(TaskId.valueOf(taskId)).filter(turn -> turn.id().equals(turnId) && turn.cancellationRequestedAt().isEmpty()).isPresent(),
                "This turn has ended");
        checkArgument(causes.size() <= MAXIMUM_CAUSES, "Group these by the public name that causes them; there are more than %s", MAXIMUM_CAUSES);
        checkArgument(causes.stream().map(Cause::name).distinct().count() == causes.size(), "Name each public cause once, with all of its files");
        return withLock(locks.get(found.id()), () -> {
            EarlyBackport backport = require(found.id());
            WorkspaceRepositoryContext fork = repositories.requireLocalRepository(backport.targetWorkspaceId());
            causes.forEach(cause -> checkName(backport, fork, cause.name()));
            store.save(backport.checked(new Check(backport.copiedHead(), causes, own, clock.instant()), clock.instant()));
            return "Saved. The user sees it and decides what is asked in the pull request. Go on and fix everything here.";
        });
    }

    /** Sends one message to the pull request's own task, as the user's. */
    public View ask(String workspaceId, String id, Question question)
    {
        return withLock(locks.get(id), () -> {
            EarlyBackport backport = involving(workspaceId, id);
            checkArgument(backport.targetWorkspaceId().equals(workspaceId), "Ask from the pull request in the fork");
            checkState(backport.state() == State.ACTIVE && !backport.merged(), "The pull request is not open any more");
            Check check = backport.check().filter(found -> found.head().equals(question.head()) && found.head().equals(backport.copiedHead()))
                    .orElseThrow(() -> new IllegalStateException("The pull request has moved; look at the new list first"));
            WorkspaceRepositoryContext fork = repositories.requireLocalRepository(workspaceId);
            Stream<String> picked = question.picks().stream().map(pick -> {
                Cause cause = check.causes().stream().filter(each -> each.id().equals(pick.cause())).findFirst()
                        .orElseThrow(() -> new IllegalArgumentException("That is not on the list"));
                checkName(backport, fork, cause.name());
                return pick.ask().about(cause.name());
            });
            List<String> lines = Stream.concat(picked, question.words().map(String::strip).filter(words -> !words.isEmpty()).stream()).collect(toImmutableList());
            if (lines.isEmpty()) {
                // Everything is fixed here, and the other side hears nothing.
                return view(store.save(backport.decided(new Asked(check.head(), lines, clock.instant()), clock.instant())), false);
            }
            question.words().filter(words -> !words.isBlank()).ifPresent(words -> requirePublic(backport, fork, words));
            AgentTask task = pullRequestTasks.assign(backport.sourceWorkspaceId(), backport.sourceRepository(), backport.number());
            send(task, EarlyBackportOrders.request(lines), "early-backport-ask:" + stableId(id + ":" + check.head() + ":" + lines));
            return view(store.save(backport.asked(new Asked(check.head(), lines, clock.instant()), task.id().toString(), clock.instant())), false);
        });
    }

    /** Follows the pull request: other commits, the merge, or its end. Told by what the repository's sync stored, so waiting costs the host nothing. */
    public void advance(String id)
    {
        Lock lock = locks.get(id);
        if (!lock.tryLock()) {
            return;
        }
        try {
            EarlyBackport backport = require(id);
            if (backport.state() != State.ACTIVE || backport.merged() || turns.findActive(TaskId.valueOf(backport.targetTaskId())).isPresent()) {
                return;
            }
            try {
                follow(backport);
            }
            catch (AgentConflictException busy) {
                // Its CI repair or delivery has the checkout; the next look finds it free.
                log.debug("The copy {} waits for its task: {}", id, busy.getMessage());
            }
            catch (RuntimeException failure) {
                EarlyBackport now = require(id);
                Optional<String> why = Optional.ofNullable(failure.getMessage()).or(() -> Optional.of("Could not follow the pull request"));
                if (now.state() == State.ACTIVE && !now.reason().equals(why)) {
                    store.save(now.withReason(why, clock.instant()));
                }
                throw failure;
            }
        }
        finally {
            lock.unlock();
        }
    }

    private void follow(EarlyBackport backport)
    {
        String id = backport.id();
        Optional<AgentTask> target = tasks.find(TaskId.valueOf(backport.targetTaskId())).filter(task -> task.state() == TaskState.OPEN && task.archivedAt().isEmpty());
        if (target.isEmpty()) {
            store.save(backport.stopped(Optional.of("Its task has ended"), clock.instant()));
            return;
        }
        Workspace source = workspaces.findById(backport.sourceWorkspaceId()).orElseThrow(() -> new IllegalStateException("Workspace is unavailable"));
        if (backport.sourceTaskId().isEmpty()) {
            Optional<AgentTask> development = pullRequestTasks.find(source.id(), backport.sourceRepository(), backport.number());
            if (development.isPresent()) {
                // Its work hangs under that task from now on.
                store.save(backport.withSourceTask(development.orElseThrow().id().toString(), clock.instant()));
                return;
            }
        }
        Instant now = clock.instant();
        boolean news = pullRequest(backport).filter(row -> !row.state().equals("open")
                || row.headPushedAt() != null && row.headPushedAt().isAfter(backport.updatedAt())).isPresent();
        if (!news && Optional.ofNullable(asked.get(id)).filter(at -> at.isAfter(now.minus(RECHECK))).isPresent()) {
            return;
        }
        PullRequestIdentity pr = identity(source, backport.number());
        asked.put(id, now);
        if (pr.state() == PullRequestIdentity.State.CLOSED) {
            store.save(backport.stopped(Optional.of(EarlyBackportOrders.name(backport) + " was closed without a merge"), clock.instant()));
            return;
        }
        boolean merged = pr.state() == PullRequestIdentity.State.MERGED;
        if (!merged && pr.headSha().equals(backport.copiedHead())) {
            if (backport.reason().isPresent()) {
                store.save(backport.withReason(Optional.empty(), clock.instant()));
            }
            return;
        }
        if (!merged && hosting.viewerLogin(source.id()).filter(pr.author()::equalsIgnoreCase).isEmpty()) {
            // Start covered the commits that were there. The fork's own CI runs what is copied, so later ones by somebody else wait until a maintainer took them.
            Optional<String> waits = Optional.of("New commits by somebody else wait for the merge");
            if (!backport.reason().equals(waits)) {
                store.save(backport.withReason(waits, clock.instant()));
            }
            return;
        }
        WorkspaceRepositoryContext fork = repositories.requireReadyRepository(backport.targetWorkspaceId());
        EarlyCommits.Range range = commits.fetch(fork.repository(), id, source.id(), url(source),
                integrations.of(source.server()).contents().headRef(backport.number()), pr.baseBranch());
        if (merged) {
            PullRequestRef ref = PullRequestRef.of(source.monitoredRepository().owner(), source.monitoredRepository().repo(), backport.number());
            MergedPullRequestRange stays = landed.resolve(source.id(), source.upstreamRepositoryId().isPresent() ? "upstream" : "origin", ref);
            checkState(commits.has(fork.repository(), stays.commits()), "What landed is not in the fork's clone yet");
            range = new EarlyCommits.Range(stays.sourceBaseSha(), stays.mergeSha(), stays.commits());
        }
        EarlyBackport next = backport.copied(merged ? stays(range) : range.head(), merged, clock.instant());
        // Saved after it was told, or a task that is busy now would never hear of it. The key tells it once.
        startTurn(target.orElseThrow(), EarlyBackportOrders.again(backport, range, merged), key(next));
        store.save(next);
    }

    private static String stays(EarlyCommits.Range range)
    {
        return range.commits().getLast();
    }

    private void create(EarlyBackport backport, TaskId target, String message, String key)
    {
        var model = models.agentModel(AgentModelType.DEVELOPMENT, Optional.of(backport.targetWorkspaceId()));
        DevelopmentAutomation saved = settings.developmentAutomation();
        // Without its draft there is no CI to look at, and Start said that one opens.
        DevelopmentAutomation automation = saved.level().includes(AutomationLevel.DRAFT_PR) ? saved : new DevelopmentAutomation(true, AutomationLevel.DRAFT_PR, saved.ciLaneId());
        AgentTaskDefaults defaults = new AgentTaskDefaults(Optional.of(model.model()), model.effort(), AgentPermissionPolicy.AUTO)
                .withDevelopmentAutomation(new DevelopmentAutomation(true, automation.level(), automation.ciLaneId()));
        creator.createRelated(target, backport.targetWorkspaceId(), message, new AgentLaneId(model.configId()), defaults, key, Optional.empty());
        turnService.start(StartAgentTurnCommand.trustedInitialInteractiveTurn(target, untyped(message), ImmutableList.of(), key)
                .withDevelopmentAutomation(defaults.developmentAutomation()));
    }

    private void startTurn(AgentTask task, String message, String key)
    {
        turnService.start(new StartAgentTurnCommand(task.id(), task.version(), untyped(message), ImmutableList.of(), key)
                .withDevelopmentAutomation(task.defaults().developmentAutomation()));
    }

    private void send(AgentTask task, String message, String key)
    {
        if (turns.findByIdempotencyKey(task.id(), key).isPresent() || turnService.findQueuedByIdempotencyKey(task.id(), key).isPresent()) {
            return;
        }
        if (turns.findActive(task.id()).isPresent()) {
            turnService.enqueue(new QueueAgentInputCommand(task.id(), task.version(), typed(message), ImmutableList.of(), key, Optional.empty()));
            return;
        }
        StartAgentTurnCommand start = task.version() == 0 && turns.list(task.id()).isEmpty()
                ? StartAgentTurnCommand.trustedInitialInteractiveTurn(task.id(), typed(message), ImmutableList.of(), key)
                : new StartAgentTurnCommand(task.id(), task.version(), typed(message), ImmutableList.of(), key);
        turnService.start(start.withDevelopmentAutomation(task.defaults().developmentAutomation()));
    }

    private void checkName(EarlyBackport backport, WorkspaceRepositoryContext fork, String name)
    {
        PublicWords.checkName(name, word -> commits.publicWord(fork.repository(), backport.id(), word), word -> commits.changed(fork.repository(), backport.id(), word));
    }

    private void requirePublic(EarlyBackport backport, WorkspaceRepositoryContext fork, String words)
    {
        checkText(words, "words", 2_000);
        ImmutableList.Builder<String> branches = ImmutableList.<String>builder().add("refs/remotes/" + fork.pullRequestRemote() + "/" + fork.defaultBranch());
        tasks.find(TaskId.valueOf(backport.targetTaskId())).flatMap(AgentTask::taskWorktree).ifPresent(worktree -> branches.add("refs/heads/" + worktree.generatedBranch()));
        String repository = fork.monitoredRepository().repo();
        PublicWords.privateWord(words, word -> !word.equalsIgnoreCase(repository) && commits.publicWord(fork.repository(), backport.id(), word),
                word -> commits.forkWord(fork.repository(), branches.build(), word)).ifPresent(word -> {
                    throw new IllegalArgumentException("“" + word + "” is not in the public code. Take it out to send this.");
                });
        checkArgument(!words.toLowerCase(Locale.ROOT).contains(fork.monitoredRepository().fullName().toLowerCase(Locale.ROOT)),
                "Take the name of this repository out to send this.");
    }

    private View view(EarlyBackport backport, boolean source)
    {
        Optional<PullRequest> copy = copy(backport);
        Optional<Check> check = backport.check();
        boolean current = check.filter(found -> found.head().equals(backport.copiedHead())).isPresent();
        boolean decided = backport.asked().filter(sent -> sent.head().equals(backport.copiedHead())).isPresent();
        return new View(backport.id(), source, backport.state(), backport.reason(), backport.sourceWorkspaceId(), backport.sourceRepository(), backport.number(), backport.merged(),
                backport.targetWorkspaceId(),
                workspaces.findById(backport.targetWorkspaceId()).map(workspace -> workspace.monitoredRepository().fullName()).orElse("another repository"),
                backport.targetTaskId(), copy.map(PullRequest::number), copy.map(PullRequest::draft), work(backport, current),
                current && !decided && !backport.merged() ? (int) check.orElseThrow().causes().stream().filter(EarlyBackportService::suggested).count() : 0,
                source ? Optional.empty()
                        : check.map(found -> new CheckView(found.head(), current, found.causes().stream().map(EarlyBackportService::view).collect(toImmutableList()), found.own())),
                source ? ImmutableList.of() : backport.asked().map(Asked::lines).orElse(ImmutableList.of()),
                decided && !backport.asked().orElseThrow().lines().isEmpty());
    }

    private static CauseView view(Cause cause)
    {
        return new CauseView(cause.id(), cause.name(), cause.what(), cause.files(), cause.ask(), suggested(cause),
                Stream.of(Ask.values()).map(ask -> new Choice(ask, ask.about(cause.name()))).collect(toImmutableList()));
    }

    private static boolean suggested(Cause cause)
    {
        return cause.files().size() > 1;
    }

    private Work work(EarlyBackport backport, boolean checked)
    {
        Optional<AgentTurn> latest = turns.findLatest(ImmutableSet.of(TaskId.valueOf(backport.targetTaskId()))).values().stream().findFirst();
        if (latest.isEmpty()) {
            return Work.CHECKING;
        }
        TurnState state = latest.orElseThrow().state();
        if (state == TurnState.ACCEPTED || state == TurnState.RUNNING) {
            return !approvals.listPending(latest.orElseThrow().id()).isEmpty() ? Work.NEEDS_YOU : checked ? Work.WORKING : Work.CHECKING;
        }
        return state == TurnState.COMPLETED ? Work.RESTING : Work.NEEDS_YOU;
    }

    private Optional<PullRequest> copy(EarlyBackport backport)
    {
        return tasks.find(TaskId.valueOf(backport.targetTaskId())).flatMap(ownership::linkedPullRequest);
    }

    private Optional<PullRequest> pullRequest(EarlyBackport backport)
    {
        return workspaces.findHostingRepositoryId(backport.sourceWorkspaceId()).flatMap(repository -> pullRequests.findByHostingRepository(repository, backport.number()));
    }

    public Optional<EarlyBackport> ofTarget(String taskId)
    {
        return store.list().stream().filter(each -> each.targetTaskId().equals(taskId) && each.state() == State.ACTIVE).findFirst();
    }

    private PullRequestIdentity identity(Workspace source, int number)
    {
        WorkspaceHostingRead selected = hosting.captureRead(source.id());
        return integrations.of(selected.target()).contents().identity(selected.target(), number);
    }

    private EarlyBackport involving(String workspaceId, String id)
    {
        return store.find(id).filter(each -> each.involves(workspaceId)).orElseThrow(() -> new IllegalArgumentException("Backport is unavailable"));
    }

    private EarlyBackport require(String id)
    {
        return store.find(id).orElseThrow(() -> new IllegalArgumentException("Backport is unavailable"));
    }

    private static String url(Workspace source)
    {
        return source.upstreamCloneUrl().orElse(source.originCloneUrl());
    }

    private static String key(EarlyBackport backport)
    {
        return "early-backport:" + backport.targetTaskId() + ":" + backport.copiedHead() + (backport.merged() ? ":merged" : "");
    }

    private static String clip(String title)
    {
        return title.length() <= RenameAgentTaskCommand.MAX_LENGTH ? title : title.substring(0, RenameAgentTaskCommand.MAX_LENGTH - 1) + "…";
    }

    /** Names each cause by its place in the report, which the screen picks by. */
    static List<Cause> numbered(List<Cause> causes)
    {
        return IntStream.range(0, causes.size()).mapToObj(index -> new Cause("c" + (index + 1), causes.get(index).name(), causes.get(index).what(), causes.get(index).files(),
                causes.get(index).ask())).collect(toImmutableList());
    }
}
