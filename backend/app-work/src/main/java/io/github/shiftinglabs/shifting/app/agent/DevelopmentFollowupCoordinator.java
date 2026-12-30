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
package io.github.shiftinglabs.shifting.app.agent;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnService;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentTurnCompletion;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentTurnOrigin;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.TurnState;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport;
import io.github.shiftinglabs.shifting.app.access.PublicationReview;
import io.github.shiftinglabs.shifting.app.ci.CiAutofixService;
import io.github.shiftinglabs.shifting.app.ci.StartCiAutofixCommand;
import io.github.shiftinglabs.shifting.app.discussion.HeldAnswers;
import io.github.shiftinglabs.shifting.app.discussion.ReviewFixService;
import io.github.shiftinglabs.shifting.app.review.ReviewRound;
import io.github.shiftinglabs.shifting.app.service.ai.AgentAttribution;
import io.github.shiftinglabs.shifting.app.service.ai.OutgoingPrivacy;
import io.github.shiftinglabs.shifting.app.service.ai.TextOnlyHelper;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingConnectionService;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrations;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingPublication;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingRead;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackportStore;
import io.github.shiftinglabs.shifting.core.domain.CreatedPullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestIdentity;
import io.github.shiftinglabs.shifting.core.domain.PullRequestReplacement;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import io.github.shiftinglabs.shifting.core.store.PullRequestReplacementStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.Executor;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.base.Preconditions.checkState;
import static io.github.shiftinglabs.shifting.app.config.AsyncConfig.IO_EXECUTOR;
import static java.util.Objects.requireNonNull;

/** One live continuation per development task; neither history reads nor restart replay it. */
@Component
public class DevelopmentFollowupCoordinator
{
    private static final Logger log = LoggerFactory.getLogger(DevelopmentFollowupCoordinator.class);
    static final String REVIEW_HOLD = "Waiting for the reviewer before publishing";

    private final AgentTurnService turns;
    private final AgentTurnStore turnStore;
    private final DevelopmentGitInspector git;
    private final Executor executor;
    private final CiAutofixService ciAutofix;
    private final WorkspaceHostingService hosting;
    private final HostingConnectionService connections;
    private final HostingIntegrations integrations;
    private final HostingPublication publication;
    private final Clock clock;
    private final DevelopmentBranchService branches;
    private final ReviewFixService reviewFixes;
    private final PullRequestReplacementStore replacements;
    private final IssueDevelopmentService development;
    private final TextOnlyHelper textOnly;
    private final ReviewRound reviewRound;
    private final TaskPullRequestOwnership ownership;
    private final HeldAnswers held;
    private final TaskTurnWords words;
    private final EarlyBackportStore early;
    private final ConcurrentMap<TaskId, Accepted> accepted = new ConcurrentHashMap<>();
    private final ConcurrentMap<TaskId, PendingPublication> publications = new ConcurrentHashMap<>();

    public DevelopmentFollowupCoordinator(AgentTurnService turns, AgentTurnStore turnStore, DevelopmentGitInspector git, @Qualifier(IO_EXECUTOR) Executor executor,
            CiAutofixService ciAutofix, WorkspaceHostingService hosting, HostingIntegrations integrations, HostingPublication publication, Clock clock,
            DevelopmentBranchService branches, ReviewFixService reviewFixes,
            HostingConnectionService connections, PullRequestReplacementStore replacements, IssueDevelopmentService development, TextOnlyHelper textOnly, ReviewRound reviewRound,
            TaskPullRequestOwnership ownership, HeldAnswers held, TaskTurnWords words, EarlyBackportStore early)
    {
        this.early = requireNonNull(early, "early is null");
        this.reviewRound = requireNonNull(reviewRound, "reviewRound is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.held = requireNonNull(held, "held is null");
        this.words = requireNonNull(words, "words is null");
        this.development = requireNonNull(development, "development is null");
        this.textOnly = requireNonNull(textOnly, "textOnly is null");
        this.reviewFixes = requireNonNull(reviewFixes, "reviewFixes is null");
        this.replacements = requireNonNull(replacements, "replacements is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.turnStore = requireNonNull(turnStore, "turnStore is null");
        this.git = requireNonNull(git, "git is null");
        this.executor = requireNonNull(executor, "executor is null");
        this.ciAutofix = requireNonNull(ciAutofix, "ciAutofix is null");
        this.hosting = requireNonNull(hosting, "hosting is null");
        this.connections = requireNonNull(connections, "connections is null");
        this.integrations = requireNonNull(integrations, "integrations is null");
        this.publication = requireNonNull(publication, "publication is null");
        this.clock = requireNonNull(clock, "clock is null");
        this.branches = requireNonNull(branches, "branches is null");
    }

    /** Called after turn admission and before provider launch, outside the task lock. */
    public void accepted(AgentTask task, AgentTurn turn)
    {
        DevelopmentBaseline baseline = git.capture(task);
        Optional<Accepted> previous = Optional.ofNullable(accepted.get(task.id()));
        boolean pending = priorQuestion(task.id(), turn.id()) || task.developmentDeliveryPending() || previous.filter(prior -> prior.localPending()
                || changed(prior.baseline().local(), baseline.local())).isPresent();
        DevelopmentAutomation automation = turn.settings().orElseThrow().developmentAutomation().orElse(DevelopmentAutomation.LOCAL_ONLY);
        CompletableFuture<RemoteBaseline> priorRemote = previous.map(Accepted::remote).orElseGet(() -> CompletableFuture.completedFuture(RemoteBaseline.NONE));
        // The remote read reaches the network, so it runs beside the turn instead of inside Send; only the turn's end uses it.
        CompletableFuture<RemoteBaseline> remote = automation.autoDraftPr()
                ? priorRemote.thenApplyAsync(prior -> readRemote(baseline, previous.map(Accepted::baseline), prior), executor)
                : priorRemote.thenApply(RemoteBaseline::carried);
        Accepted captured = new Accepted(turn.id(), baseline, pending, remote);
        accepted.put(task.id(), captured);
        // Stop can settle the turn while the capture above is still in flight.
        if (turnStore.findActive(task.id()).filter(active -> active.id().equals(turn.id())).isEmpty()) {
            accepted.remove(task.id(), captured);
        }
    }

    private RemoteBaseline readRemote(DevelopmentBaseline baseline, Optional<DevelopmentBaseline> priorBaseline, RemoteBaseline prior)
    {
        try {
            DevelopmentPublicationFacts current = git.inspectPublication(baseline.worktree(), baseline.route());
            // A queued turn captures its baseline after the previous turn's CLI publication.
            boolean published = prior.failure().isEmpty() && priorBaseline.filter(value -> value.route().equals(baseline.route())).isPresent()
                    && prior.publication().filter(original -> newlyPublished(baseline, original, current)).isPresent();
            return new RemoteBaseline(Optional.of(current), Optional.empty(), prior.pending() || published);
        }
        catch (RuntimeException failure) {
            // Remote prerequisites must not prevent the initial local development work.
            return new RemoteBaseline(Optional.empty(), Optional.of(message(failure)), prior.pending());
        }
    }

    public void completed(DevelopmentTurnCompletion completion)
    {
        requireNonNull(completion, "completion is null");
        try {
            Instant activatedAt = Instant.now(clock);
            executor.execute(() -> advance(completion, activatedAt));
        }
        catch (RuntimeException failure) {
            fail(completion, "Could not start the development follow-up: " + message(failure));
            forget(completion);
        }
    }

    /**
     * Has the turn's delivery publish what the branch holds, also when the turn adds nothing to it: one of its tools left the publication to it, and
     * an earlier turn may have made the commits.
     */
    public void publicationLeft(TaskId taskId, TurnId turnId)
    {
        accepted.computeIfPresent(taskId, (_, source) -> source.turnId().equals(turnId) ? new Accepted(turnId, source.baseline(), true, source.remote()) : source);
    }

    /** Keeps the accepted destination and starting revision while adopting a verified unpublished name. */
    public void branchRenamed(TaskId taskId, TaskWorktree previous, TaskWorktree renamed)
    {
        accepted.computeIfPresent(taskId, (id, source) -> {
            if (source.baseline().worktree().equals(renamed)) {
                return source;
            }
            checkState(source.baseline().worktree().equals(previous), "The accepted development branch changed");
            DevelopmentBaseline baseline = source.baseline();
            return new Accepted(source.turnId(), new DevelopmentBaseline(renamed, baseline.route().withHeadBranch(renamed.generatedBranch()), baseline.local()),
                    source.localPending(), source.remote().thenApply(remote ->
                            new RemoteBaseline(Optional.of(new DevelopmentPublicationFacts(Optional.empty(), ImmutableList.of())), Optional.empty(), remote.pending())));
        });
    }

    /** An approved replacement changes the publication destination without changing the turn's code. */
    public void pullRequestReplaced(AgentTask task, TurnId turnId)
    {
        DevelopmentBaseline baseline = git.capture(task);
        DevelopmentPublicationFacts publication = git.inspectPublication(baseline.worktree(), baseline.route());
        accepted.computeIfPresent(task.id(), (id, source) -> {
            checkState(source.turnId().equals(turnId), "The development turn changed during PR replacement");
            DevelopmentBaseline rerouted = new DevelopmentBaseline(baseline.worktree(), baseline.route(), source.baseline().local());
            return new Accepted(turnId, rerouted, source.localPending(),
                    CompletableFuture.completedFuture(new RemoteBaseline(Optional.of(publication), Optional.empty(), false)));
        });
    }

    private void advance(DevelopmentTurnCompletion completion, Instant activatedAt)
    {
        if (!owns(completion)) {
            forget(completion);
            return;
        }
        Delivery delivery = new Delivery(completion, activatedAt);
        try {
            switch (delivery.run()) {
                case FINISHED -> finish(completion, false);
                case WAITING_FOR_USER -> finish(completion, true);
                case HELD_FOR_REVIEW -> hold(completion);
                case HANDED_TO_QUEUE -> {}
            }
        }
        catch (RuntimeException failure) {
            fail(completion, delivery.step.label + ": " + message(failure)
                    + (delivery.step == Step.CREATE_DRAFT_PR ? ". Remote result may have changed; inspect the branch and PR before another publication attempt." : ""));
        }
        finally {
            forget(completion);
        }
    }

    private void forget(DevelopmentTurnCompletion completion)
    {
        accepted.computeIfPresent(completion.task().id(), (id, value) -> value.turnId().equals(completion.turn().id()) ? null : value);
    }

    /** How a turn's delivery ended. The stages only say it, and {@link #advance} settles the turn. */
    private enum End { FINISHED, WAITING_FOR_USER, HELD_FOR_REVIEW, HANDED_TO_QUEUE }

    private enum Step
    {
        CHECK_RESULT("Check development result"),
        AUTO_COMMIT("Auto commit"),
        REVIEW_ROUND("Review round"),
        CHECK_PUBLICATION("Check publication"),
        CREATE_DRAFT_PR("Create draft PR"),
        UPDATE_SOURCE("Update work item"),
        CI_AUTOFIX("CI Autofix");

        private final String label;

        Step(String label)
        {
            this.label = label;
        }
    }

    /** Takes one finished turn's work to its pull request, as far as the accepted automation goes. */
    private final class Delivery
    {
        private final DevelopmentTurnCompletion completion;
        private final Instant activatedAt;
        // The stage a failure is reported under.
        private Step step = Step.CHECK_RESULT;

        private Delivery(DevelopmentTurnCompletion completion, Instant activatedAt)
        {
            this.completion = completion;
            this.activatedAt = activatedAt;
        }

        private End run()
        {
            requireSuccessful(completion);
            Optional<PullRequestReplacement> replacement = replacements.find(completion.task().id().toString()).filter(operation -> !operation.completed());
            checkState(replacement.isEmpty(), "PR replacement is unfinished; ask the agent to retry replace_task_pull_request with branch %s",
                    replacement.map(PullRequestReplacement::branch).orElse(""));
            if (completion.turn().developmentResult().filter(DevelopmentResultReport::readyForDelivery).isPresent()) {
                turns.executeDevelopmentAction(completion.task().id(), completion.turn().id(), () -> branches.prepare(completion.task()));
            }
            // Read after the branch is prepared, which can rename it in the accepted baseline.
            Optional<Accepted> captured = Optional.ofNullable(accepted.get(completion.task().id()))
                    .filter(value -> value.turnId().equals(completion.turn().id()));
            DevelopmentAutomation automation = completion.turn().settings().orElseThrow().developmentAutomation().orElse(DevelopmentAutomation.LOCAL_ONLY);
            if (!automation.enabled()) {
                return End.FINISHED;
            }
            // A turn that only answered a question leaves the checkout exactly as it was accepted, so a
            // missing report withholds nothing and means the same as readyForDelivery=false: wait for the
            // user. A turn that did change something must still report, or finished work would be dropped.
            if (completion.turn().developmentResult().isEmpty() && captured.isPresent() && !undelivered(captured.get())) {
                return End.WAITING_FOR_USER;
            }
            if (!requireResult(completion).readyForDelivery()) {
                return End.FINISHED;
            }
            Accepted source = captured.orElseThrow(() -> new IllegalStateException("The accepted development baseline is unavailable"));
            if (turns.handoffDevelopmentContinuationToQueue(completion.task().id(), completion.turn().id())) {
                return End.HANDED_TO_QUEUE;
            }
            return deliver(source, automation);
        }

        private End deliver(Accepted source, DevelopmentAutomation automation)
        {
            DevelopmentBaseline baseline = source.baseline();
            DevelopmentLocalFacts local = inspectLocal(baseline);
            boolean pendingWork = changed(baseline.local(), local) || source.pendingDelivery();
            if (local.uncommittedFileCount() > 0) {
                if (!pendingWork || !automation.autoCommit()) {
                    return End.FINISHED;
                }
                Optional<DevelopmentLocalFacts> committed = commit(baseline, local);
                if (committed.isEmpty()) {
                    return End.FINISHED;
                }
                local = committed.orElseThrow();
            }
            if (local.commitCount() == 0 || !local.diffFromBase()) {
                return End.FINISHED;
            }
            // New work waits for the repository's reviewer once; work this turn did not add was already reviewed or published, and held work
            // is the user's own to read.
            if (pendingWork && !completion.turn().publicationHeld()) {
                step = Step.REVIEW_ROUND;
                if (reviewRound.holdsDelivery(completion.task())) {
                    return End.HELD_FOR_REVIEW;
                }
            }
            if (automation.autoDraftPr()) {
                publish(source, automation, local, pendingWork);
            }
            return End.FINISHED;
        }

        /** Has the agent commit what its turn left open; empty when it asks the user instead. */
        private Optional<DevelopmentLocalFacts> commit(DevelopmentBaseline baseline, DevelopmentLocalFacts before)
        {
            step = Step.AUTO_COMMIT;
            DevelopmentTurnCompletion committed = followup(DevelopmentTurnOrigin.Kind.AUTO_COMMIT, commitPrompt(baseline, before));
            if (!requireResult(committed).readyForDelivery()) {
                return Optional.empty();
            }
            DevelopmentLocalFacts after = inspectLocal(baseline);
            checkState(after.uncommittedFileCount() == 0, "Auto commit left uncommitted task changes");
            checkState(!after.headSha().equals(before.headSha()), "Auto commit did not create a commit");
            checkState(git.isAncestor(baseline.worktree(), before.headSha(), after.headSha()), "Auto commit rewrote existing task history");
            return Optional.of(after);
        }

        private void publish(Accepted source, DevelopmentAutomation automation, DevelopmentLocalFacts local, boolean pendingWork)
        {
            step = Step.CHECK_PUBLICATION;
            DevelopmentBaseline baseline = source.baseline();
            RemoteBaseline remote = source.remote().join();
            checkState(remote.failure().isEmpty(), "Remote baseline unavailable: %s", remote.failure().orElse(""));
            DevelopmentPublicationFacts before = remote.publication().orElseThrow(() -> new IllegalStateException("The accepted remote baseline is unavailable"));
            DevelopmentPublicationFacts now = git.inspectPublication(baseline.worktree(), baseline.route());
            RemoteState original = RemoteState.of(baseline.route(), before);
            RemoteState current = RemoteState.of(baseline.route(), now);
            checkState(current.keepsPullRequest(original), "The task's pull request changed during development");
            if (current.merged()) {
                return;
            }
            boolean newWork = pendingWork || newlyPublished(baseline, before, now);
            Optional<PullRequestIdentity> published = current.pullRequestAt(local.headSha());
            if (newWork && published.isEmpty()) {
                published = createDraftPr(baseline, local, original, current);
                if (published.isEmpty()) {
                    return;
                }
            }
            if (published.isPresent()) {
                updateSource(published.orElseThrow());
                if (newWork && automation.autoCiFix()) {
                    startCi(automation, published.orElseThrow());
                }
                if (newWork && words.startedByUser(completion.turn())) {
                    // What Shifting held for the user on this branch went out with their own turn, so its replies go after it.
                    held.approve(completion.task().id(), local.headSha(), changed(baseline.local(), local), requireResult(completion).reviewReplies());
                }
            }
            publishReviewReplies(baseline, automation);
        }

        /** Has the agent publish this revision with Shifting's tool; empty when it asks the user instead, or when the pull request was merged meanwhile. */
        private Optional<PullRequestIdentity> createDraftPr(DevelopmentBaseline baseline, DevelopmentLocalFacts local, RemoteState original, RemoteState current)
        {
            // An explicitly requested CLI push can finish before the generated draft-creation step.
            checkState(current.at(local.headSha()) || current.head().equals(original.head()), "The remote branch changed during development");
            checkState(current.samePullRequest(original), "The pull request changed during development");
            // The lease replaces commits the task once held, even when a queued turn took over an earlier
            // turn's rewrite; commits it never held are someone else's work.
            checkState(current.head().isEmpty() || git.branchHeld(baseline.worktree(), current.head().orElseThrow()),
                    "The PR branch has commits this task never had; ask the agent to rebase onto it first");
            boolean publicPublication = publicPublication(baseline);
            step = Step.CREATE_DRAFT_PR;
            PendingPublication window = new PendingPublication(completion.task(), completion.turn().id(), baseline, local.headSha(), current, publicPublication);
            publications.put(completion.task().id(), window);
            DevelopmentTurnCompletion published;
            try {
                published = followup(DevelopmentTurnOrigin.Kind.CREATE_DRAFT_PR, publicationPrompt(baseline, local, current.pullRequest(), publicPublication));
            }
            finally {
                // The window authorizes exactly this follow-up; a later turn must not publish.
                publications.remove(completion.task().id(), window);
            }
            return requireResult(published).readyForDelivery() ? verifyPublished(baseline, local, current) : Optional.empty();
        }

        private Optional<PullRequestIdentity> verifyPublished(DevelopmentBaseline baseline, DevelopmentLocalFacts local, RemoteState before)
        {
            DevelopmentLocalFacts after = inspectLocal(baseline);
            checkState(after.uncommittedFileCount() == 0 && after.headSha().equals(local.headSha()), "Publication changed the verified local revision");
            RemoteState now = RemoteState.of(baseline.route(), git.inspectPublication(baseline.worktree(), baseline.route()));
            checkState(now.keepsPullRequest(before), "Publication replaced the task's pull request");
            if (now.merged()) {
                return Optional.empty();
            }
            checkState(now.at(local.headSha()), "Remote result unknown: pushed revision was not verified");
            Optional<PullRequestIdentity> verified = now.pullRequestAt(local.headSha());
            checkState(verified.isPresent(), "Remote result unknown: matching pull request was not verified");
            checkState(before.pullRequest().isPresent() || verified.orElseThrow().draft(), "The created pull request is not a draft");
            return verified;
        }

        private void updateSource(PullRequestIdentity pullRequest)
        {
            step = Step.UPDATE_SOURCE;
            ownership.opened(completion.task(), pullRequest.pullRequest().number());
            requireOwned();
            development.pullRequestPublished(completion.task().id().toString(), pullRequest);
        }

        /** CI Autofix watches the pull request beside the task, which takes messages again once this finishes. */
        private void startCi(DevelopmentAutomation automation, PullRequestIdentity pullRequest)
        {
            step = Step.CI_AUTOFIX;
            requireOwned();
            ciAutofix.startDevelopment(new StartCiAutofixCommand(
                    completion.task().workspaceId().orElseThrow(),
                    pullRequest.pullRequest().number(),
                    automation.ciLaneId().orElse(completion.task().laneId()),
                    "development-ci:" + completion.task().id() + ":" + pullRequest.pullRequest().number() + ":" + pullRequest.headSha()),
                    completion.task().id(), pullRequest, activatedAt);
        }

        /**
         * Review replies reach the pull request only once the fix they describe is the pushed head, read fresh here. Posting is the
         * review service's to report, so a failure here never stops the delivery that already happened.
         */
        private void publishReviewReplies(DevelopmentBaseline baseline, DevelopmentAutomation automation)
        {
            if (!automation.reviewFix()
                    || (completion.turn().developmentResult().filter(report -> !report.reviewReplies().isEmpty()).isEmpty() && !reviewFixes.awaitingPost(completion.task().id()))) {
                return;
            }
            try {
                DevelopmentLocalFacts local = inspectLocal(baseline);
                boolean pushed = local.uncommittedFileCount() == 0
                        && git.inspectPublication(baseline.worktree(), baseline.route()).remoteHeadSha().filter(local.headSha()::equals).isPresent();
                reviewFixes.publish(completion.task().id(), completion.turn().id(), pushed);
            }
            catch (RuntimeException failure) {
                log.warn("Review replies for turn {} were not posted", completion.turn().id(), failure);
            }
        }

        private DevelopmentTurnCompletion followup(DevelopmentTurnOrigin.Kind kind, String prompt)
        {
            requireOwned();
            return turns.startGeneratedTurn(completion.task().id(), new DevelopmentTurnOrigin(kind, completion.turn().id()), prompt).toCompletableFuture().join();
        }

        private void requireOwned()
        {
            checkState(owns(completion), "Development automation was stopped");
        }
    }

    private DevelopmentLocalFacts inspectLocal(DevelopmentBaseline baseline)
    {
        DevelopmentLocalFacts local = git.inspectLocal(baseline.worktree(), baseline.route());
        if (local.gitOperationInProgress()) {
            throw new IllegalStateException("A " + git.openOperation(baseline.worktree()) + " is still open in this task's worktree; ask the agent to finish or stop it");
        }
        return local;
    }

    static Optional<PullRequestIdentity> matchingPr(DevelopmentPublicationRoute route, DevelopmentPublicationFacts facts)
    {
        checkState(facts.matchingPullRequests().size() <= 1, "Several pull requests match the task branch");
        Optional<PullRequestIdentity> found = facts.matchingPullRequests().stream().findFirst();
        route.assignedPullRequest().ifPresent(assigned -> checkState(found.map(PullRequestIdentity::pullRequest).filter(assigned::equals).isPresent(),
                "The assigned pull request is unavailable; no replacement will be created"));
        found.ifPresent(pr -> {
            checkState(pr.state() != PullRequestIdentity.State.CLOSED, "The task's pull request is closed without merging");
            checkState(pr.headRepository().equals(route.headRepository()) && pr.headBranch().equals(route.headBranch())
                    && pr.baseRepository().equals(route.baseRepository()) && pr.baseBranch().equals(route.baseBranch()),
                    "Pull request base or head does not match the accepted destination");
            // Merging may delete or advance the source branch; the PR still records the delivered result.
            checkState(pr.state() == PullRequestIdentity.State.MERGED || facts.remoteHeadSha().filter(pr.headSha()::equals).isPresent(),
                    "Pull request and remote branch revisions do not agree");
        });
        return found;
    }

    /** Whether the turn left code or commits the accepted automation would still have to deliver. */
    private boolean undelivered(Accepted source)
    {
        return source.pendingDelivery() || changed(source.baseline().local(), inspectLocal(source.baseline()));
    }

    private boolean priorQuestion(TaskId taskId, TurnId acceptedTurn)
    {
        return lastReported(turnStore.list(taskId).reversed().stream().filter(turn -> !turn.id().equals(acceptedTurn)))
                .filter(turn -> turn.state() == TurnState.COMPLETED)
                .filter(turn -> !turn.developmentResult().orElseThrow().readyForDelivery()).isPresent();
    }

    /** The newest turn that reported a result. A summary turn does not count: its report records the summary alone, so it answers no question asked before it. */
    private static Optional<AgentTurn> lastReported(Stream<AgentTurn> newestFirst)
    {
        return newestFirst.filter(turn -> turn.developmentOrigin().filter(origin -> origin.kind() == DevelopmentTurnOrigin.Kind.REFINE_SUMMARY).isEmpty())
                .filter(turn -> turn.developmentResult().isPresent())
                .findFirst();
    }

    private static boolean changed(DevelopmentLocalFacts before, DevelopmentLocalFacts after)
    {
        return !before.headSha().equals(after.headSha()) || !before.fingerprint().equals(after.fingerprint());
    }

    private static boolean newlyPublished(DevelopmentBaseline baseline, DevelopmentPublicationFacts original, DevelopmentPublicationFacts current)
    {
        if (baseline.local().uncommittedFileCount() > 0) {
            return false;
        }
        RemoteState before = RemoteState.of(baseline.route(), original);
        RemoteState now = RemoteState.of(baseline.route(), current);
        checkState(now.keepsPullRequest(before), "The task's pull request changed during development");
        if (now.merged()) {
            return !before.merged();
        }
        if (now.head().equals(before.head()) && now.samePullRequest(before)) {
            return false;
        }
        // A push or PR creation can publish finished work without changing the local checkout.
        checkState(now.at(baseline.local().headSha()), "The published revision does not match the clean task revision");
        return true;
    }

    private static void requireSuccessful(DevelopmentTurnCompletion completion)
    {
        checkState(completion.turn().state() == TurnState.COMPLETED, "%s", completion.turn().terminalReason().orElse("Development turn did not complete successfully"));
        checkState(completion.turn().cancellationRequestedAt().isEmpty(), "Development was stopped before delivery");
        checkState(completion.providerQuiescent(), "Provider shutdown could not be verified");
        checkState(completion.failure().isEmpty(), "Development turn cleanup failed: %s", completion.failure().orElse(""));
    }

    private static DevelopmentResultReport requireResult(DevelopmentTurnCompletion completion)
    {
        requireSuccessful(completion);
        return completion.turn().developmentResult().orElseThrow(() -> new IllegalStateException("The root agent did not report a valid development result"));
    }

    /**
     * @param awaitingUser forces the waiting branch for a turn that reported nothing and delivered nothing,
     *         whose own absent report the queue handoff would otherwise read as work not yet ready
     */
    private void finish(DevelopmentTurnCompletion completion, boolean awaitingUser)
    {
        if (!owns(completion)) {
            return;
        }
        boolean waitingForAnswer = awaitingUser || lastReported(turnStore.list(completion.task().id()).reversed().stream())
                .filter(turn -> !turn.developmentResult().orElseThrow().readyForDelivery()).isPresent();
        if (!waitingForAnswer && turns.handoffDevelopmentContinuationToQueue(completion.task().id(), completion.turn().id())) {
            return;
        }
        if (owns(completion)) {
            turns.finishDevelopmentContinuation(completion.task().id(), completion.turn().id());
        }
    }

    /** Stops before publishing while the review round runs; queued input goes first, and the round's answer delivers the work. */
    private void hold(DevelopmentTurnCompletion completion)
    {
        if (!owns(completion) || turns.handoffDevelopmentContinuationToQueue(completion.task().id(), completion.turn().id())) {
            return;
        }
        if (owns(completion)) {
            turns.holdDevelopmentContinuation(completion.task().id(), completion.turn().id(), REVIEW_HOLD);
        }
    }

    private boolean owns(DevelopmentTurnCompletion completion)
    {
        return turns.ownsDevelopmentContinuation(completion.task().id(), completion.turn().id());
    }

    private void fail(DevelopmentTurnCompletion completion, String reason)
    {
        if (!owns(completion)) {
            return;
        }
        try {
            turns.failDevelopmentContinuation(completion.task().id(), completion.turn().id(),
                    "Automation stopped. " + reason + (reason.endsWith(".") ? "" : ".") + " Send another message to retry.");
        }
        catch (RuntimeException failure) {
            log.error("Could not settle development follow-up failure for task {}", completion.task().id(), failure);
        }
    }

    static String commitPrompt(DevelopmentBaseline baseline, DevelopmentLocalFacts local)
    {
        return """
                Shifting · Auto commit
                The accepted Auto commit setting authorizes committing only the completed task changes.
                Worktree: %s. Branch: %s. Expected starting HEAD: %s.

                Work only in this worktree and branch. Verify ownership, branch and HEAD before changes; stop and report any mismatch.
                Make focused commits from the actual changes using repository commit conventions.
                Preserve existing commits: never amend, rebase, reset, or change branches. Do not discard changes to clean
                the checkout. Exclude ignored build output and credentials. Never add an attribution, co-authorship, or
                generated-with trailer. Preserve previously reported local validation limitations.
                Do not push or create a pull request in this turn.

                Call report_development_result before ending: readyForDelivery=false with a question if a user decision
                remains, and ask it in the final response; otherwise report readiness. Shifting controls later stages using accepted automation settings.
                """.formatted(quote(baseline.worktree().canonicalWorktree().toString()), quote(baseline.worktree().generatedBranch()), local.headSha());
    }

    /**
     * Publishes the pending revision for one task; the provider tool calls this instead of a shell.
     *
     * <p>Only an open publication window authorizes the write, and the window carries the verified
     * revision, the accepted destination, and the remote lease. The caller chooses the title and
     * body and nothing else, so a session cannot retarget the push, publish a different commit, or
     * reach a credential. Repeating the call is safe: an already-published revision reports the
     * existing pull request rather than opening a second one.
     *
     * @param taskId task whose publication window must be open
     * @param title pull request title
     * @param body pull request body
     * @return a short result naming the created or reused pull request
     */
    public String publishDraftPullRequest(String taskId, String title, String body)
    {
        requireNonNull(taskId, "taskId is null");
        requireNonNull(title, "title is null");
        requireNonNull(body, "body is null");
        checkArgument(!title.isBlank(), "The pull request title is blank");
        TaskId id = TaskId.valueOf(taskId);
        PendingPublication window = publications.get(id);
        checkState(window != null, "Shifting is not requesting a draft pull request for this task right now; to open one, use %s", PullRequestTools.PULL_REQUEST_TOOL_NAME);
        // A window outlives the manual turn it was opened for, so identity is checked here rather
        // than by removing it: only a publication turn may spend one.
        TurnId turn = publicationTurn(window).orElseThrow(() -> new IllegalStateException("This turn is not Shifting's draft pull request request"));
        AgentTask task = window.task();
        String cleanTitle = AgentAttribution.strip(title);
        checkArgument(!cleanTitle.isBlank(), "The pull request title is only an attribution");
        String cleanBody = AgentAttribution.clean(textOnly, body, task.laneId(), task.defaults().model(), task.defaults().effort());
        DevelopmentPublicationRoute route = window.baseline().route();
        String publishTitle = early.withoutLinks(taskId, cleanTitle);
        String publishBody = early.withoutLinks(taskId, route.server().provider().withoutCommands(cleanBody));
        if (window.publicPublication() && PublicationReview.required()) {
            WorkspaceHostingRead account = publicationHosting(window.baseline());
            String from = route.headRepository().fullName() + ":" + route.headBranch();
            String to = route.baseRepository().fullName() + ":" + route.baseBranch();
            String action = window.remote().pullRequest().map(pr -> "Update " + pr.url())
                    .orElse("Open a draft pull request\n\n" + publishTitle + "\n\n" + publishBody);
            String revision = (window.remote().at(window.localHead()) ? "Use commit " : "Push commit ") + window.localHead();
            String preview = route.server().webBaseUrl() + " as " + account.login() + "\n" + from + " → " + to + "\n" + revision + "\n" + action;
            return PublicationReview.publish(id, preview, () -> publish(window, turn, publishTitle, publishBody, Optional.of(account)));
        }
        return publish(window, turn, publishTitle, publishBody, Optional.empty());
    }

    private String publish(PendingPublication window, TurnId turn, String publishTitle, String publishBody, Optional<WorkspaceHostingRead> reviewed)
    {
        // A decision can arrive after the user stopped the turn, changed accounts or changed the checkout.
        requirePublication(window, turn);
        DevelopmentPublicationRoute route = window.baseline().route();
        TaskWorktree worktree = window.baseline().worktree();
        DevelopmentLocalFacts local = git.inspectLocal(worktree, route);
        checkState(local.headSha().equals(window.localHead()) && local.uncommittedFileCount() == 0, "The verified local revision changed; publication was not attempted");
        checkState(publicPublication(window.baseline()) == window.publicPublication(), "Publication visibility changed; retry with the current visibility flag");
        DevelopmentPublicationFacts facts = git.inspectPublication(worktree, route);
        requirePublication(window, turn);
        local = git.inspectLocal(worktree, route);
        checkState(local.headSha().equals(window.localHead()) && local.uncommittedFileCount() == 0, "The checked revision changed; publication is held");
        RemoteState remote = RemoteState.of(route, facts);
        if (reviewed.isPresent()) {
            checkState(remote.head().equals(window.remote().head()) && remote.samePullRequest(window.remote()), "The remote branch or pull request changed during approval");
        }
        if (!remote.merged() && !remote.at(window.localHead())) {
            checkState(remote.head().equals(window.remote().head()), "The remote branch changed; publication was not attempted");
            if (remote.pullRequest().isEmpty()) {
                publication.check(publicationHosting(window.baseline()).target(), route.headRepository().fullName(),
                        route.headBranch(), route.baseBranch(), publishTitle, publishBody);
            }
            reviewed.ifPresent(account -> TaskPublicationService.requireSameAccount(account, publicationHosting(window.baseline())));
            requirePublication(window, turn);
            git.pushDevelopmentHead(worktree, route, window.localHead(), window.remote().head());
            remote = RemoteState.of(route, git.inspectPublication(worktree, route));
        }
        Optional<PullRequestIdentity> existing = remote.pullRequest();
        checkState(existing.isEmpty() || remote.keepsPullRequest(window.remote()), "Publication replaced the task's pull request");
        if (remote.merged()) {
            return "Pull request " + existing.orElseThrow().url() + " is already merged.";
        }
        checkState(remote.at(window.localHead()), "The pushed revision was not verified on the remote branch");
        if (existing.isPresent()) {
            return "Pushed " + window.localHead() + "; pull request " + existing.orElseThrow().url() + " already tracks this branch.";
        }
        WorkspaceHostingRead selected = publicationHosting(window.baseline());
        reviewed.ifPresent(account -> TaskPublicationService.requireSameAccount(account, selected));
        requirePublication(window, turn);
        checkState(reviewed.isEmpty() || window.remote().pullRequest().isEmpty(), "The pull request to update is no longer available");
        CreatedPullRequest created = integrations.of(selected.target()).writer().create(selected.target(),
                route.headRepository(), route.headBranch(), route.baseBranch(), publishTitle, publishBody, true);
        return "Pushed " + window.localHead() + "; created draft pull request " + created.url();
    }

    private void requirePublication(PendingPublication window, TurnId turn)
    {
        checkState(publications.get(window.task().id()) == window && publicationTurn(window).filter(turn::equals).isPresent(), "Publication was stopped");
    }

    private Optional<TurnId> publicationTurn(PendingPublication window)
    {
        DevelopmentTurnOrigin origin = new DevelopmentTurnOrigin(DevelopmentTurnOrigin.Kind.CREATE_DRAFT_PR, window.turnId());
        return turnStore.findActive(window.task().id())
                .filter(turn -> turn.cancellationRequestedAt().isEmpty())
                .filter(turn -> turn.developmentOrigin().filter(origin::equals).isPresent())
                .map(AgentTurn::id);
    }

    /** One task's authorization to publish: the accepted destination, revision, and the remote its lease was taken on. */
    private record PendingPublication(AgentTask task, TurnId turnId, DevelopmentBaseline baseline, String localHead, RemoteState remote, boolean publicPublication)
    {
        private PendingPublication
        {
            requireNonNull(task, "task is null");
            requireNonNull(turnId, "turnId is null");
            requireNonNull(baseline, "baseline is null");
            requireNonNull(localHead, "localHead is null");
            requireNonNull(remote, "remote is null");
        }
    }

    /** The workspace's account, as long as the workspace still points at the repository this work was accepted for. */
    private WorkspaceHostingRead publicationHosting(DevelopmentBaseline baseline)
    {
        WorkspaceHostingRead selected = hosting.captureRead(baseline.worktree().workspaceId());
        checkState(selected.session().access().server().equals(baseline.route().server())
                && selected.repository().fullPath().equals(baseline.route().baseRepository().fullName()), "The publication repository changed");
        return selected;
    }

    private boolean publicPublication(DevelopmentBaseline baseline)
    {
        DevelopmentPublicationRoute route = baseline.route();
        WorkspaceHostingRead selected = publicationHosting(baseline);
        RepositoryVisibility push = requireNonNull(connections.visibility(selected.session(), route.headRepository().fullName()), "push visibility is null");
        RepositoryVisibility target = route.headRepository().equals(route.baseRepository()) ? push
                : requireNonNull(connections.visibility(selected.session(), route.baseRepository().fullName()), "target visibility is null");
        checkState(push != RepositoryVisibility.UNKNOWN && target != RepositoryVisibility.UNKNOWN, "Publication repository visibility is unknown; retry publication");
        return push == RepositoryVisibility.PUBLIC || target == RepositoryVisibility.PUBLIC;
    }

    static String publicationPrompt(DevelopmentBaseline baseline, DevelopmentLocalFacts local, Optional<PullRequestIdentity> pullRequest, boolean publicPublication)
    {
        DevelopmentPublicationRoute route = baseline.route();
        String prInstruction = pullRequest
                .map(pr -> "Pull request " + pr.url() + " already tracks this branch; publishing updates it and creates no second one.")
                .orElse("No pull request tracked this branch at verification.");
        return """
                Shifting · Create draft PR
                The accepted Auto draft PR setting requests this single publication of the verified revision.
                For public tasks with private input, the tool asks the user to approve this revision once.
                Worktree: %s. Branch: %s. Exact clean HEAD to publish: %s.
                Base repository/branch: %s / %s. Push repository/branch: %s / %s.
                publicPublication: %s (Shifting checked both destinations).
                %s

                Use this flag and do not look up repository visibility.
                If publicPublication=false, skip the publication privacy inspection.
                If publicPublication=true, before calling the publication tool inspect proposed PR title/body and outgoing history %s..%s,
                %s
                If unsure, do not publish: report readyForDelivery=false without quoting private values.
                Leave cleanup for a development turn.

                Recheck branch, exact HEAD, clean staged/unstaged/untracked status (excluding ignored build output),
                and no open Git operation. Stop and report any mismatch.
                Do not commit, edit code, amend, rebase, reset, switch branches, or run an independent CI repair loop.
                Call %s exactly once with title and body as tool input; never write a body file.
                Shifting owns the push and the pull request: exact HEAD, its own lease, draft PR creation or existing PR update.
                Never run git push, a gh or glab command, or other remote writes; never read or ask for credentials.

                For publicPublication=true, sanitize title/body against private sources using *** or synthetic examples.
                Derive title and body from the actual change and repository PR template. The body adds only what the title leaves out:
                the problem and why, then a sentence on how. When the title already explains the change, answer only the template's
                required choices. Leave other sections exactly as the template leaves them. Don't describe tests; they are in the diff.
                Keep local execution details private to this task: commands run, test classes, counts, pass/fail results,
                build or validation outcomes, logs, tooling, sandbox and environment limitations. Never put these in the PR,
                including Testing, Validation or Test plan sections. Never add an attribution, co-authorship, or generated-with trailer,
                or an AI disclosure, even if the repository requires one.

                If the tool refuses or its result is uncertain, stop without retrying and report its response.
                Call report_development_result before ending: readyForDelivery=false with a question if a user decision is needed;
                otherwise report readiness.
                """.formatted(quote(baseline.worktree().canonicalWorktree().toString()), quote(baseline.worktree().generatedBranch()), local.headSha(),
                        route.baseRepository().fullName(), quote(route.baseBranch()), route.headRepository().fullName(), quote(route.headBranch()),
                        publicPublication, prInstruction, route.baseSha(), local.headSha(), OutgoingPrivacy.INSPECTION, DevelopmentTools.PUBLISH_TOOL_NAME);
    }

    private static String quote(String value)
    {
        return "'" + value.replace("'", "'\"'\"'") + "'";
    }

    private static String message(RuntimeException failure)
    {
        Throwable cause = failure instanceof CompletionException && failure.getCause() != null ? failure.getCause() : failure;
        return Optional.ofNullable(cause.getMessage()).filter(value -> !value.isBlank()).orElse(cause.getClass().getSimpleName());
    }

    private record Accepted(TurnId turnId, DevelopmentBaseline baseline, boolean localPending, CompletableFuture<RemoteBaseline> remote)
    {
        /** Waits for the remote read when the accepted turn needed one; only a turn's completion asks. */
        private boolean pendingDelivery()
        {
            return localPending || remote.join().pending();
        }
    }

    /** The remote branch and pull request as a turn was accepted, and whether earlier publication still awaits delivery. */
    private record RemoteBaseline(Optional<DevelopmentPublicationFacts> publication, Optional<String> failure, boolean pending)
    {
        private static final RemoteBaseline NONE = new RemoteBaseline(Optional.empty(), Optional.empty(), false);

        private RemoteBaseline carried()
        {
            return new RemoteBaseline(Optional.empty(), Optional.empty(), pending);
        }
    }

    /** What the host shows for the task's branch: its head, and the pull request that tracks it. */
    private record RemoteState(Optional<String> head, Optional<PullRequestIdentity> pullRequest)
    {
        private static RemoteState of(DevelopmentPublicationRoute route, DevelopmentPublicationFacts facts)
        {
            return new RemoteState(facts.remoteHeadSha(), matchingPr(route, facts));
        }

        private boolean at(String sha)
        {
            return head.filter(sha::equals).isPresent();
        }

        private boolean merged()
        {
            return pullRequest.filter(pr -> pr.state() == PullRequestIdentity.State.MERGED).isPresent();
        }

        private boolean samePullRequest(RemoteState other)
        {
            return pullRequest.map(PullRequestIdentity::pullRequest).equals(other.pullRequest.map(PullRequestIdentity::pullRequest));
        }

        /** A branch may gain a pull request, but never trade the one it had. */
        private boolean keepsPullRequest(RemoteState before)
        {
            return before.pullRequest.isEmpty() || samePullRequest(before);
        }

        /** The pull request, when it and the branch both show this commit. */
        private Optional<PullRequestIdentity> pullRequestAt(String sha)
        {
            return pullRequest.filter(pr -> at(sha) && pr.headSha().equals(sha));
        }
    }
}
