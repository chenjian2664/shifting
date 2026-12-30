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
package io.github.shiftinglabs.shifting.app.assistant;

import com.google.common.base.CharMatcher;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentTurnOrigin;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.QueuedInputStore;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.agent.runtime.InputDelivery;
import io.github.shiftinglabs.shifting.app.answers.AnswersView;
import io.github.shiftinglabs.shifting.app.answers.ReviewAnswers;
import io.github.shiftinglabs.shifting.app.event.EventReader;
import io.github.shiftinglabs.shifting.app.notices.ToldTasks;
import io.github.shiftinglabs.shifting.app.rules.RuleWork;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleService;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleView;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply.Chore;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import io.github.shiftinglabs.shifting.core.domain.AssistantAssessment;
import io.github.shiftinglabs.shifting.core.domain.AssistantReport;
import io.github.shiftinglabs.shifting.core.domain.DelegatedPick;
import io.github.shiftinglabs.shifting.core.domain.EventRead;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail;
import io.github.shiftinglabs.shifting.core.domain.RuleAuthorization;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import io.github.shiftinglabs.shifting.core.store.AssistantFollowStore;
import io.github.shiftinglabs.shifting.core.store.DelegatedPickStore;
import io.github.shiftinglabs.shifting.core.store.EventReadStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.Set;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Comparator.comparing;
import static java.util.Objects.requireNonNull;

/**
 * What the Assistant handled in the last week, for Home: what it did without being asked, and what it read that needed nothing from the
 * user. Read from the records of each on every look.
 */
@Component
public class AssistantFinished
{
    private static final Duration WEEK = Duration.ofDays(7);
    private static final String REVIEW = "review:";
    private static final String FIX = "fix:";
    private static final String CHECK = "check:";
    private static final String RERUN = "rerun:";
    private static final Map<DelegatedPick.Kind, String> ALLOW = ImmutableMap.of(
            DelegatedPick.Kind.PUSH, "the push",
            DelegatedPick.Kind.PR_DESCRIPTION, "the PR description edit",
            DelegatedPick.Kind.REVIEW_REPLIES, "the review replies",
            DelegatedPick.Kind.CLOSE, "closing its PR");
    private static final Map<PullRequestDetail.CiStatus, String> CAME = ImmutableMap.of(
            PullRequestDetail.CiStatus.PASSING, "They pass now",
            PullRequestDetail.CiStatus.FAILING, "They failed again",
            PullRequestDetail.CiStatus.PENDING, "They are running now");

    private final DelegatedPickStore picks;
    private final AgentTaskStore tasks;
    private final AgentTurnStore turns;
    private final QueuedInputStore queue;
    private final TaskPullRequestOwnership ownership;
    private final AgentRuleService rules;
    private final AssistantDecisions decisions;
    private final AssistantFollowStore follows;
    private final EventReadStore updates;
    private final AssistantRows rows;
    private final AssistantSettings settings;
    private final ToldTasks toldTasks;
    private final PullRequestStore pullRequests;
    private final ReviewAnswers answers;
    private final Clock clock;

    AssistantFinished(DelegatedPickStore picks, AgentTaskStore tasks, AgentTurnStore turns, QueuedInputStore queue, TaskPullRequestOwnership ownership,
            AgentRuleService rules, AssistantDecisions decisions, AssistantFollowStore follows, EventReadStore updates, AssistantRows rows, AssistantSettings settings,
            ToldTasks toldTasks, PullRequestStore pullRequests, ReviewAnswers answers, Clock clock)
    {
        this.picks = requireNonNull(picks, "picks is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.queue = requireNonNull(queue, "queue is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.rules = requireNonNull(rules, "rules is null");
        this.decisions = requireNonNull(decisions, "decisions is null");
        this.follows = requireNonNull(follows, "follows is null");
        this.updates = requireNonNull(updates, "updates is null");
        this.rows = requireNonNull(rows, "rows is null");
        this.settings = requireNonNull(settings, "settings is null");
        this.toldTasks = requireNonNull(toldTasks, "toldTasks is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.answers = requireNonNull(answers, "answers is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /**
     * Each list is newest first.
     *
     * @param answering what it is still at, or the user stopped
     */
    public record Week(List<Did> did, List<Quiet> quiet, List<Answering> answering) {}

    /**
     * What an agent is still preparing for a pull request: answers to its reviewers, a fix, or both.
     *
     * @param title the pull request's
     * @param comments what it answers, such as "3 comments by kenji-mori"
     * @param chore what it mends
     * @param stopped whether the user stopped it, and may start it again
     * @param sending whether it pushes and replies once it is done, as the user approved
     */
    public record Answering(String taskId, String workspaceId, String title, String key, Optional<String> comments, Optional<Chore> chore, boolean stopped, boolean sending,
            Instant at, AgendaTarget target)
    {
        public Answering
        {
            checkText(taskId, "taskId");
            checkText(workspaceId, "workspaceId");
            checkText(title, "title");
            checkText(key, "key");
            requireNonNull(comments, "comments is null");
            requireNonNull(chore, "chore is null");
            requireNonNull(at, "at is null");
            requireNonNull(target, "target is null");
        }
    }

    /**
     * One thing the Assistant did.
     *
     * @param id what Wrong names for a card Decide for me answered; a rule's run is its rule and key
     * @param title the task, pull request or issue it was about
     * @param key the pull request or issue, as owner/repo#number, a ticket's key, or a task's repository
     * @param why what it did and, once known, what came of it
     * @param steps what happened, in order
     * @param at when the last of it happened
     * @param rule what it acted under: Decide for me, or the rule's name
     * @param acts the rule's id while it is still on, which the user can turn off
     * @param decided whether Decide for me answered it, which the user can mark wrong
     * @param waitRemovedSeconds for a card Decide for me answered, how long the user takes to answer that kind themselves: the wait it removed
     */
    public record Did(String id, String title, String key, String why, List<Step> steps, Instant at, Optional<AgendaTarget> target, String rule,
            Optional<String> acts, boolean decided, boolean wrong, OptionalLong waitRemovedSeconds)
    {
        public Did
        {
            checkText(id, "id");
            checkText(title, "title");
            checkText(key, "key");
            checkText(why, "why");
            steps = ImmutableList.copyOf(steps);
            requireNonNull(at, "at is null");
            requireNonNull(target, "target is null");
            checkText(rule, "rule");
            requireNonNull(acts, "acts is null");
            requireNonNull(waitRemovedSeconds, "waitRemovedSeconds is null");
        }
    }

    public record Step(Instant at, String text) {}

    /**
     * One thing the Assistant read that needed nothing from the user: a task's newest finish, or a pull request's or issue's newest activity.
     *
     * @param id the ref of the task, pull request or issue
     * @param key the pull request or issue, as owner/repo#number, or the task's repository
     * @param state a pull request's or issue's open, draft, merged or closed; empty for a task without a pull request
     * @param why why it needed nothing
     * @param what what the finish came to, or what happened
     * @param checked what the finish's own evidence shows was checked
     * @param notChecked what it leaves unchecked
     * @param bots whether only bots wrote the activity
     * @param told whether the user is told the next time this task finishes; a pull request's own row holds the same for its updates
     */
    public record Quiet(String id, String title, String key, Optional<String> state, String why, String what, List<String> checked, List<String> notChecked, Instant at,
            AgendaTarget target, boolean bots, boolean told)
    {
        public Quiet
        {
            checkText(id, "id");
            checkText(title, "title");
            checkText(key, "key");
            requireNonNull(state, "state is null");
            checkText(why, "why");
            checkText(what, "what");
            checked = ImmutableList.copyOf(checked);
            notChecked = ImmutableList.copyOf(notChecked);
            requireNonNull(at, "at is null");
            requireNonNull(target, "target is null");
        }
    }

    public Week lastWeek()
    {
        Instant since = clock.instant().minus(WEEK);
        // The finish of what the Assistant sent a task is part of that row, not a row of its own.
        Set<TurnId> sent = new HashSet<>();
        List<Answering> answering = answers.working().stream().map(AssistantFinished::answering).collect(toImmutableList());
        // What an agent is at has a row of its own, and what it could not finish a card.
        Set<String> unfinished = Stream.concat(answering.stream().map(Answering::taskId),
                answers.asking().entrySet().stream().filter(asked -> asked.getValue().state() == AnswersView.State.FAILED).map(Map.Entry::getKey)).collect(toImmutableSet());
        List<Did> did = Stream.concat(decided(since), ruleWork(since, sent, unfinished)).sorted(comparing(Did::at).reversed()).collect(toImmutableList());
        List<Quiet> quiet = Stream.concat(finishes(since, sent), activity(since)).sorted(comparing(Quiet::at).reversed()).collect(toImmutableList());
        return new Week(did, quiet, answering);
    }

    private static Answering answering(ReviewAnswers.Working work)
    {
        PullRequest pr = work.pr();
        String workspaceId = work.task().workspaceId().orElseThrow();
        return new Answering(work.task().id().toString(), workspaceId, pr.title(), pr.repo() + "#" + pr.number(), work.comments(), work.chore(), work.stopped(), work.sending(),
                work.since(), AgendaTarget.pull(pr.id(), pr.repo(), pr.number(), Optional.of(workspaceId)));
    }

    /** The cards Decide for me answered. */
    private Stream<Did> decided(Instant since)
    {
        List<DelegatedPick> answered = picks.listAfter(since).stream().filter(DelegatedPick::acted).collect(toImmutableList());
        // The user's own answer times are read only when Decide for me answered something.
        Map<DelegatedPick.Kind, Duration> waits = answered.isEmpty() ? ImmutableMap.of() : decisions.answerTimes();
        return answered.stream().map(pick -> {
            Optional<AgentTask> task = tasks.find(TaskId.valueOf(pick.taskId()));
            String did = pick.pick() == DelegatedPick.Pick.ALLOW ? "Allowed " + ALLOW.getOrDefault(pick.kind(), "it")
                    : "Answered “" + pick.answers().values().stream().findFirst().orElse("") + "”";
            return new Did(pick.approvalId(), task.map(AgentTask::title).orElse("A task"),
                    task.map(found -> key(found, ownership.linkedPullRequest(found))).orElse("A deleted task"), did + ". " + pick.because(),
                    ImmutableList.of(new Step(pick.at(), did)), pick.at(), task.flatMap(AssistantFinished::target), "Decide for me", Optional.empty(), true,
                    pick.wrong(), waits.containsKey(pick.kind()) ? OptionalLong.of(waits.get(pick.kind()).toSeconds()) : OptionalLong.empty());
        });
    }

    /** What the rules did: an action the user authorized that happened, or work a suggestion started. A watching rule did nothing, and a failed action has a card. */
    private Stream<Did> ruleWork(Instant since, Set<TurnId> sent, Set<String> unfinished)
    {
        Map<String, AgentRuleView> known = rules.kept().stream().collect(toImmutableMap(AgentRuleView::id, rule -> rule));
        List<RuleRun> runs = rules.recentRuns().stream().filter(run -> !run.occurredAt().isBefore(since) && did(run).isPresent())
                .filter(run -> RuleWork.held(run).filter(work -> unfinished.contains(work.task().toString()) && answers.outcome(work.task(), work.id()).isEmpty()).isEmpty())
                .collect(toImmutableList());
        Map<String, AssistantRow> about = rows.titles(runs.stream().map(AssistantFinished::ref).filter(ref -> AgendaRefs.kind(ref) != AgendaRefs.Kind.TASK).toList());
        return runs.stream().map(run -> {
            Optional<AgentRuleView> rule = Optional.ofNullable(known.get(run.ruleId()));
            List<Step> steps = new ArrayList<>();
            Optional<ReviewAnswers.Outcome> outcome = RuleWork.held(run).filter(_ -> run.authorization().isPresent())
                    .flatMap(work -> answers.outcome(work.task(), work.id()));
            String why = handedTo(run).map(task -> handOff(run, task, steps, sent)).or(() -> rerun(run, steps)).orElseGet(() -> {
                String did = answeredByItself(run, outcome).or(() -> did(run)).orElseThrow();
                steps.add(new Step(run.occurredAt(), did));
                return did + "." + run.skipped().map(reason -> " " + reason + ". Nothing was sent.")
                        .orElseGet(() -> !run.suggestion() ? "" : run.authorization().isEmpty() ? " " + answer(run.verdict()) : sent(run, outcome));
            });
            return new Did(run.ruleId() + ":" + run.key(), run.title(), run.subject(), why, steps, steps.getLast().at(),
                    Optional.ofNullable(about.get(ref(run))).map(AssistantRow::target).or(() -> handedTo(run).flatMap(tasks::find).flatMap(AssistantFinished::target)),
                    rule.map(saved -> saved.rule().name()).or(() -> run.authorization().map(RuleAuthorization::ruleName)).orElse("A rule"),
                    rule.filter(AgentRuleView::on).map(AgentRuleView::id), false, false, OptionalLong.empty());
        });
    }

    /** The comments that a rule answered to the end, where the user handed it that. */
    private static Optional<String> answeredByItself(RuleRun run, Optional<ReviewAnswers.Outcome> outcome)
    {
        return outcome.filter(ReviewAnswers.Outcome::itself).filter(_ -> run.key().contains(":comments:")).flatMap(_ -> run.because()).map(comments -> "Answered " + comments);
    }

    /** What came of work that the user handed to the rule to the end; it can still come to them. */
    private static String sent(RuleRun run, Optional<ReviewAnswers.Outcome> outcome)
    {
        if (RuleWork.held(run).isEmpty()) {
            return "";
        }
        return outcome.map(came -> !came.sent() ? " " + came.reason().orElseThrow() + "." : !came.itself() ? " You sent it."
                : run.key().contains(":comments:") ? " It pushed the change and replied." : " It pushed the fix.").orElse(" It waits for you to check it.");
    }

    /** The task a run sent its work back to. */
    private static Optional<TaskId> handedTo(RuleRun run)
    {
        return RuleWork.held(run).isPresent() ? Optional.empty()
                : run.work().filter(work -> work.startsWith(FIX) || work.startsWith(CHECK)).map(work -> TaskId.valueOf(work.substring(work.indexOf(':') + 1)));
    }

    /** Adds what happened, what the Assistant asked its task to do, and what came of it; returns all three as the row's sentence. */
    private String handOff(RuleRun run, TaskId task, List<Step> steps, Set<TurnId> sent)
    {
        boolean conflict = run.key().contains(":chore:conflict:");
        boolean check = run.work().filter(work -> work.startsWith(CHECK)).isPresent();
        Optional<AgentTurn> turn = InputDelivery.find(queue, turns, task, "rule:" + run.ruleId() + ":" + run.key()).turn();
        steps.add(new Step(run.occurredAt(), check ? "The task finished its work" : conflict ? "It conflicted with its base branch" : "A check failed on your last push"));
        steps.add(new Step(turn.map(AgentTurn::createdAt).orElse(run.occurredAt()),
                check ? "The Assistant sent it back with the rules it breaks" : "The Assistant asked the task to fix it"));
        String did = check ? "Sent it back with the rules it breaks." : conflict ? "Sent its conflict to the task." : "Sent its failed check to the task.";
        for (AssistantAssessment read : turn.isEmpty() ? ImmutableList.<AssistantAssessment>of() : follows.assessments(task.toString()).stream()
                .sorted(comparing(AssistantAssessment::at).reversed()).toList()) {
            Optional<AgentTurn> ended = finished(read).filter(found -> asked(found).equals(turn.orElseThrow().id()));
            if (ended.isPresent()) {
                String came = read.report().deliveryReason();
                steps.add(new Step(ended.flatMap(AgentTurn::endedAt).orElse(read.at()), CharMatcher.is('.').trimTrailingFrom(came)));
                sent.add(turn.orElseThrow().id());
                return did + " " + came;
            }
        }
        return did;
    }

    /** Adds what failed, the rerun, and what the checks of that push came to since; returns the row's sentence. */
    private Optional<String> rerun(RuleRun run, List<Step> steps)
    {
        return run.work().filter(work -> work.startsWith(RERUN)).map(work -> {
            Instant asked = Instant.parse(work.substring(RERUN.length()));
            steps.add(new Step(run.occurredAt(), "A check failed on your last push"));
            steps.add(new Step(asked, "The Assistant ran the failed checks again"));
            long id = Long.parseLong(AgendaRefs.id(run.key()).split(":")[0]);
            Optional<Step> came = pullRequests.findById(id)
                    // The checks of a later push say nothing about this one's.
                    .filter(pr -> AgentRuleService.rerunKey(pr, run.authorization().orElseThrow().ruleVersion()).equals(run.key()))
                    .flatMap(pr -> Optional.ofNullable(pullRequests.findCiStatusTimes(ImmutableSet.of(id)).get(id)).filter(at -> !at.isBefore(asked))
                            .flatMap(at -> Optional.ofNullable(CAME.get(pr.ciStatus())).map(text -> new Step(at, text))));
            came.ifPresent(steps::add);
            return "Reran its failed checks: " + run.because().orElseThrow() + "." + came.map(step -> " " + step.text() + ".").orElse("");
        });
    }

    private Optional<AgentTurn> finished(AssistantAssessment read)
    {
        return read.finishedTurn().map(TurnId::valueOf).flatMap(turns::find);
    }

    /** The turn that took the message a finish answers: the steps Shifting adds after a turn, such as its checks, carry on from it. */
    private static TurnId asked(AgentTurn turn)
    {
        return turn.developmentOrigin().map(DevelopmentTurnOrigin::parentUserTurnId).orElse(turn.id());
    }

    /** What a run did, when it did anything the user would look for here. */
    private static Optional<String> did(RuleRun run)
    {
        if (run.key().contains(":review-fix:")) {
            return run.because();
        }
        boolean review = run.work().filter(work -> work.startsWith(REVIEW)).isPresent();
        if (run.key().contains(":comments:")) {
            // The comments are kept on a run whose agent began, also once the user settled them without its answers.
            return run.because().map(comments -> (comments.startsWith("1 ") ? "Drafted an answer to " : "Drafted answers to ") + comments);
        }
        if (run.key().contains(":chore:") && run.because().isPresent()) {
            return run.because().map(chore -> (run.skipped().isPresent() ? "Worked on " : "Fixed ") + chore);
        }
        if (run.authorization().isEmpty()) {
            return run.suggestion() && run.work().isPresent() && run.skipped().isEmpty() ? Optional.of(review ? "Prepared a review" : "Started a task") : Optional.empty();
        }
        return run.outcome().flatMap(outcome -> switch (outcome) {
            case STARTED -> Optional.of(review ? "Started a review" : "Started the work");
            case RESULT_READY -> Optional.of(review ? "Reviewed it" : "Finished the work");
            case QUEUED -> Optional.of("Queued it to merge");
            case MERGED -> Optional.of("Merged for you, as you asked from now on");
            case FAILED, STARTING, WAITING, CANCELLED, UNKNOWN -> Optional.empty();
        });
    }

    /** What the user then did with work a rule prepared. */
    private static String answer(RuleRun.Verdict verdict)
    {
        return switch (verdict) {
            case AGREED -> "You used it as it was.";
            case EDITED -> "You changed it first.";
            case DISAGREED -> "You did not take it.";
            case PENDING -> "It waits for you to check it.";
        };
    }

    /** The ref of what a run was about, which its key starts with. */
    private static String ref(RuleRun run)
    {
        return switch (AgendaRefs.kind(run.key())) {
            case PR -> "pr:" + run.subject();
            case ISSUE -> "issue:" + run.subject();
            default -> run.key();
        };
    }

    /** The newest finish of each open task, where the Assistant kept it quiet. */
    private Stream<Quiet> finishes(Instant since, Set<TurnId> sent)
    {
        // With quiet finishes off every finish tells the user, whatever the read said.
        if (!settings.permissions().quietFinishes()) {
            return Stream.empty();
        }
        return tasks.listLive().stream()
                .filter(task -> task.interactive() && task.archivedAt().isEmpty() && task.workspaceId().isPresent())
                .flatMap(task -> ToldTasks.quietFinish(follows.assessments(task.id().toString()), clock.instant()).flatMap(read -> finish(task, read, since, sent)).stream());
    }

    private Optional<Quiet> finish(AgentTask task, AssistantAssessment read, Instant since, Set<TurnId> sent)
    {
        String id = task.id().toString();
        AssistantReport report = read.report();
        return finished(read).filter(turn -> !sent.contains(asked(turn)) && !delivered(turn)).flatMap(AgentTurn::endedAt)
                .filter(ended -> !ended.isBefore(since) && !toldTasks.tells(id, ended))
                .map(ended -> {
                    Optional<PullRequest> pr = ownership.linkedPullRequest(task);
                    return new Quiet(AgendaRefs.task(id), task.title(), key(task, pr), pr.map(AssistantRows::state), report.deliveryReason(),
                            report.assessment().orElse(report.deliveryReason()), report.checked(), report.notChecked(), ended, target(task).orElseThrow(), false,
                            toldTasks.wanted(id));
                });
    }

    /** Work a turn published tells the user once, whatever its read said. */
    private static boolean delivered(AgentTurn turn)
    {
        return turn.developmentOrigin().filter(origin -> origin.kind() == DevelopmentTurnOrigin.Kind.CREATE_DRAFT_PR).isPresent()
                && turn.developmentResult().filter(DevelopmentResultReport::readyForDelivery).isPresent();
    }

    /** The pull requests and issues whose newest activity asked nothing of the user. */
    private Stream<Quiet> activity(Instant since)
    {
        List<EventRead> quiet = updates.findAfter(since).stream().filter(read -> !read.needsYou()).collect(toImmutableList());
        Map<String, AssistantRow> about = rows.titles(quiet.stream().map(EventRead::subject).toList());
        return quiet.stream().flatMap(read -> Optional.ofNullable(about.get(read.subject())).map(row -> new Quiet(read.subject(), row.title(),
                row.target().repo().orElseThrow() + "#" + row.target().number().orElseThrow(), row.state(), read.why(), read.happening(), ImmutableList.of(), ImmutableList.of(),
                // An issue's newest event is its opening, and words can wait long for their first read: what is older than the week counts from its read.
                read.newest().isBefore(since) ? read.at() : read.newest(), row.target(), EventReader.botsOnly(read), false)).stream());
    }

    private static String key(AgentTask task, Optional<PullRequest> pr)
    {
        return pr.map(found -> found.repo() + "#" + found.number()).orElse(task.repository().toString());
    }

    private static Optional<AgendaTarget> target(AgentTask task)
    {
        return task.workspaceId().map(workspace -> AgendaTarget.of(AgendaTarget.Kind.TASK, workspace, task.id().toString()));
    }
}
