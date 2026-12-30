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
package io.github.shiftinglabs.shifting.app.discussion;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnService;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnState;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport;
import io.github.shiftinglabs.shifting.agent.spi.ReviewThreadReply;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskInput;
import io.github.shiftinglabs.shifting.app.review.CommentWordsService;
import io.github.shiftinglabs.shifting.app.service.ai.OutgoingPrivacy;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply.Chore;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixStore;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.untyped;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/**
 * What an agent prepares on this Mac for the user's own pull request, which waits until the user sends it: the comments it was asked about
 * with its answers, the chore it mends, and the commit each of them stands on. Only {@link #post} writes to the pull request, with the
 * replies the user approved.
 */
@Service
public class HeldAnswers
{
    // The rounds the user's own words start; what they change says that the first answers were not what they wanted.
    private static final String CHANGE = AgentTurn.HELD_PREFIX + "change:";
    // Both are followed by the rule that sends what comes of the round, where the user handed it that.
    private static final String PREPARE = AgentTurn.HELD_PREFIX + "prepare:";
    private static final String MEND = AgentTurn.HELD_PREFIX + "mend:";
    private static final Pattern SENDS = Pattern.compile("(?:" + PREPARE + "|" + MEND + ")([^:@]+)@(\\d+):.*");
    // The rounds that make what the user picked, once they approved the replies word by word.
    private static final String PICKED = AgentTurn.HELD_PREFIX + "picked:";
    // Ends the kind of a round whose agent is told to LOOK.
    private static final String LOOKED = "looked:";
    private static final String LOOK = "Everyone may read the repository your commits go to. Before you report, commit your work and inspect every commit that is not on "
            + "the pull request yet, " + OutgoingPrivacy.INSPECTION + " Take what you brought in out of the commits you made in this turn. If anything sensitive is left, "
            + "report readyForDelivery=false and say in message what kind it is, without quoting private values.";
    private static final String UNFINISHED = "The agent did not finish it";
    /** Why nothing was sent of what the user read and turned down. */
    public static final String NOT_SENT = "You did not send it";

    private final AgentTurnService turns;
    private final ReviewCommentReader comments;
    private final ReviewFixStore store;
    private final PullRequestService pullRequests;
    private final CommentWordsService words;
    private final Clock clock;
    private final ReviewReplyPoster poster;

    public HeldAnswers(AgentTurnService turns, ReviewCommentReader comments, ReviewFixStore store, PullRequestService pullRequests, CommentWordsService words, Clock clock)
    {
        this.turns = requireNonNull(turns, "turns is null");
        this.comments = requireNonNull(comments, "comments is null");
        this.store = requireNonNull(store, "store is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.words = requireNonNull(words, "words is null");
        this.clock = requireNonNull(clock, "clock is null");
        this.poster = new ReviewReplyPoster(store, pullRequests, clock);
    }

    /** What the user picked for a comment that asks for their decision. */
    public record Picked(long commentId, String question, String label)
    {
        public Picked
        {
            requireNonNull(question, "question is null");
            requireNonNull(label, "label is null");
        }
    }

    /** How sending the replies went; one that failed may be on the pull request or not, and is never sent again. */
    public record Sent(int posted, int failed) {}

    static boolean isHeld(ReviewFixReply reply)
    {
        return reply.requestKey().startsWith(AgentTurn.HELD_PREFIX);
    }

    /** Whether the answer comes from a round the user's own words started, so it is not what the agent first wrote. */
    public static boolean changed(ReviewFixReply answer)
    {
        return answer.requestKey().startsWith(CHANGE);
    }

    /** Whether the round makes what the user picked, whose replies they read before they let them go out. */
    public static boolean picked(ReviewFixReply answer)
    {
        return answer.requestKey().startsWith(PICKED);
    }

    /**
     * The rule that sends what an agent prepares for it as soon as it is ready.
     *
     * @param version the revision the user handed it that in, since a later one may not
     */
    public record Sender(String ruleId, long version) {}

    /** The rule that asked for it and may send it; empty for what the user sends, also once they took it up themselves. */
    public static Optional<Sender> sender(ReviewFixReply prepared)
    {
        return Optional.of(SENDS.matcher(prepared.requestKey())).filter(Matcher::matches).map(key -> new Sender(key.group(1), Long.parseLong(key.group(2))));
    }

    /** Whether the agent was told to look for private text in what it commits, and to report it ready only with none left. */
    public static boolean looked(ReviewFixReply answer)
    {
        return answer.requestKey().contains(":" + LOOKED);
    }

    /** The held answer to a comment, sent, given up or waiting. */
    public Optional<ReviewFixReply> find(TaskId taskId, long commentId)
    {
        return store.listByTask(taskId.toString()).stream().filter(reply -> isHeld(reply) && reply.commentId() == commentId).findFirst();
    }

    /** The answers the agent was last asked for together with this comment's, its own included; empty when nobody asked about the comment. */
    public List<ReviewFixReply> round(TaskId taskId, long commentId)
    {
        Optional<String> key = find(taskId, commentId).map(ReviewFixReply::requestKey);
        return store.listByTask(taskId.toString()).stream().filter(row -> key.filter(row.requestKey()::equals).isPresent()).collect(toImmutableList());
    }

    /** Whether the commit is one the task's answers stood on, so the user sent it with them. */
    public boolean stoodOn(TaskId taskId, String commit)
    {
        return store.listByTask(taskId.toString()).stream().anyMatch(reply -> isHeld(reply) && reply.head().filter(commit::equals).isPresent());
    }

    /** Whether the next round goes on from the commit: it holds work that waits for the user, or that they never turned down. */
    public boolean goesOn(TaskId taskId, String commit)
    {
        return store.listByTask(taskId.toString()).stream()
                .anyMatch(reply -> isHeld(reply) && reply.head().filter(commit::equals).isPresent() && reply.failure().filter(NOT_SENT::equals).isEmpty());
    }

    /** What went out to the pull request without the user's look at it, or is about to. Nobody has read its commit before a reviewer approves that. */
    public List<ReviewFixReply> unread(TaskId taskId, PullRequest pr)
    {
        return store.listByTask(taskId.toString()).stream()
                .filter(reply -> isHeld(reply) && reply.repo().equalsIgnoreCase(pr.repo()) && reply.number() == pr.number() && reply.head().isPresent()
                        && reply.postAt().isPresent() && (reply.failure().isEmpty() || reply.postStartedAt().isPresent()))
                .collect(toImmutableList());
    }

    /** What an agent is at or waits for the user with, in every task. */
    public List<ReviewFixReply> waiting()
    {
        return store.listWaiting(AgentTurn.HELD_PREFIX);
    }

    public List<ReviewFixReply> waiting(TaskId taskId)
    {
        return store.listByTask(taskId.toString()).stream().filter(reply -> isHeld(reply) && reply.waiting()).collect(toImmutableList());
    }

    /** The open comments people left on the user's own pull request that no agent of its task was asked about. A bot's are left to the user. */
    public List<ReviewThreadItem> unasked(PullRequest pr, Optional<TaskId> taskId)
    {
        return ReviewFixService.unasked(comments.openThreads(pr), pr, taskId.map(id -> store.listByTask(id.toString())).orElse(ImmutableList.of()))
                .stream().filter(thread -> !thread.latest().bot()).collect(toImmutableList());
    }

    /** The comments these answers are about, by id, as the reviewers wrote them, even where the thread went on since. */
    public Map<Long, ReviewThreadItem> comments(PullRequest pr, List<ReviewFixReply> answers)
    {
        return comments.reviewComments(pr.repo(), pr.number(), answers.stream().filter(row -> row.chore().isEmpty()).map(ReviewFixReply::commentId).collect(toImmutableSet()));
    }

    /** Those by people who can push to the repository, read from the host now, newest first, so what is over one round's limit has a newest one left to start by. */
    public List<ReviewThreadItem> fromPushers(PullRequest pr, List<ReviewThreadItem> threads)
    {
        Set<Long> pushers = pullRequests.reviewCommentsByPushers(pr.repo(), pr.number());
        return threads.stream().filter(thread -> pushers.contains(thread.latestCommentId()))
                .sorted(Comparator.comparing((ReviewThreadItem thread) -> thread.latest().createdAt().orElse(Instant.EPOCH)).reversed())
                .limit(ReviewFixService.MAXIMUM_THREADS).collect(toImmutableList());
    }

    /**
     * Asks the task's agent to answer the comments, by the rule that starts it.
     *
     * @param sender the rule that sends the answers as soon as they are ready, where the user handed it that
     * @param look whether the agent looks for private text first, since the user may let its work go out without reading it, and everyone may
     * @return the idempotency key of what it sent the agent
     */
    public synchronized String prepare(AgentTask task, PullRequest pr, List<ReviewThreadItem> threads, String rule, Optional<Sender> sender, boolean look)
    {
        makeWay(task.id());
        String key = key(PREPARE, sender, look, task.id());
        send(task, key, untyped("# Answer reviewers\n\nReviewers left new comments on pull request #" + pr.number() + ". Answer every one of them, and hold your work here for "
                + "the user: they send it.\n\n" + rule + (look ? "\n\n" + LOOK : "") + "\n\n"
                + ReviewFixService.comments(threads, words.samples(task.workspaceId(), pr.repo(), pr.number()))));
        Instant now = clock.instant();
        threads.stream().map(thread -> ReviewFixReply.requested(task.id().toString(), pr.repo(), pr.number(), thread.rootCommentId(), thread.latestCommentId(), key, now))
                .forEach(asked -> ask(sending(asked, sender)));
        return key;
    }

    /**
     * Asks the task's agent to mend the pull request, by the rule that starts it.
     *
     * @param what what is wrong and what to do about it, in a sentence or two
     * @param seen when the chore was seen
     * @param sender the rule that sends the fix as soon as it is ready, where the user handed it that
     * @param look whether the agent looks for private text first, since nobody reads the fix before everyone may
     * @return the idempotency key of what it sent the agent
     */
    public synchronized String mend(AgentTask task, PullRequest pr, Chore chore, Instant seen, String what, String rule, Optional<Sender> sender, boolean look)
    {
        makeWay(task.id());
        String key = key(MEND, sender, look, task.id());
        Instant now = clock.instant();
        ReviewFixReply asked = ReviewFixReply.requested(task.id().toString(), pr.repo(), pr.number(), chore, seen, key, now);
        send(task, key, untyped("# Fix pull request #" + pr.number() + "\n\n" + what + " Hold your work here for the user: they push it.\n\n" + rule
                + (look ? "\n\n" + LOOK : "") + "\n\nThen " + report(ImmutableList.of(asked)) + "."));
        ask(sending(asked, sender));
        return key;
    }

    /** What a rule may send goes out by itself from the start. */
    private static ReviewFixReply sending(ReviewFixReply asked, Optional<Sender> sender)
    {
        return sender.isPresent() ? asked.heldUntil(asked.requestedAt()) : asked;
    }

    /** What the user stopped, or never finished, makes way for a new round. */
    private void makeWay(TaskId taskId)
    {
        waiting(taskId).stream().filter(row -> row.head().isEmpty()).forEach(row -> store.update(row.failed(UNFINISHED)));
    }

    private void ask(ReviewFixReply asked)
    {
        store.insertIfAbsent(asked);
        store.update(asked);
    }

    /** Tells the agent what the user wants changed about one answer, or about what it mended. */
    public synchronized void change(AgentTask task, long commentId, String said)
    {
        List<ReviewFixReply> rows = waiting(task.id());
        ReviewFixReply about = rows.stream().filter(row -> row.commentId() == commentId).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("That no longer waits for you"));
        askAgain(task, CHANGE, rows, new SentWords(about.chore().isPresent() ? "The user read your fix before pushing it. They say: "
                : "The user read your answers before sending them. About comment " + commentId + " they say: ", said,
                "\n\nChange it, run the tests that cover it, commit it, and " + report(rows) + "."));
    }

    /** Goes on with work that did not finish, or that no longer fits the pull request, as {@code why} says. */
    public synchronized void again(AgentTask task, PullRequest pr, String why)
    {
        List<ReviewFixReply> rows = waiting(task.id());
        checkArgument(!rows.isEmpty(), "Nothing waits to be done any more");
        List<ReviewThreadItem> threads = ImmutableList.copyOf(comments(pr, rows).values());
        askAgain(task, PREPARE, rows, untyped((threads.isEmpty() ? "# Fix pull request #" + pr.number() : "# Answer reviewers") + "\n\n" + why + " Then " + report(rows) + "."
                + (threads.isEmpty() ? "" : "\n\n" + ReviewFixService.comments(threads, words.samples(task.workspaceId(), pr.repo(), pr.number())))));
    }

    /**
     * Has the agent make what the user picked, and keeps the replies they approved to go out with it. A comment whose answer they have not
     * seen yet is asked about again with the others, and waits for them.
     *
     * @param look whether the agent looks for private text first, since nobody reads the change before everyone may
     */
    public synchronized void changeAndSend(AgentTask task, List<Picked> picked, Map<Long, String> approved, boolean look)
    {
        List<ReviewFixReply> rows = waiting(task.id());
        Set<Long> seen = rows.stream().filter(row -> row.head().isPresent()).map(ReviewFixReply::commentId).collect(toImmutableSet());
        Set<Long> changes = picked.stream().map(Picked::commentId).collect(toImmutableSet());
        // An agent wrote the questions, so they stand beside what the user picked.
        askAgain(task, PICKED + (look ? LOOKED : ""), rows, new SentWords("The user decided and approved the replies. They picked: ",
                picked.stream().map(pick -> "“" + pick.label() + "” for comment " + pick.commentId()).collect(joining("; ")),
                ".\n\n" + picked.stream().map(pick -> "You had asked about comment " + pick.commentId() + ": " + pick.question()).collect(joining("\n"))
                        + "\n\nMake that change and nothing else, run the tests that cover it, commit it, and " + report(rows)
                        + ". Shifting sends everything as soon as you report it ready." + (look ? "\n\n" + LOOK : "")));
        Instant now = clock.instant();
        waiting(task.id()).stream().filter(row -> seen.contains(row.commentId())).forEach(row -> store.update(
                row.answered(approved.getOrDefault(row.commentId(), row.reply().orElseThrow()), row.fixed() || changes.contains(row.commentId())).heldUntil(now)));
    }

    /**
     * Lets go out what waits, once the user's own words to the task brought its work to the pull request. What came of a pick waits for their
     * click, since something kept it from going out before.
     *
     * @param commit the task's newest commit, which the pull request has now
     * @param changed whether the turn those words started changed the work, so that only what its agent answered again is known to fit
     * @param again what that agent answered
     */
    public synchronized void approve(TaskId taskId, String commit, boolean changed, List<ReviewThreadReply> again)
    {
        Map<Long, ReviewThreadReply> answered = again.stream().collect(toImmutableMap(ReviewThreadReply::commentId, Function.identity(), (first, _) -> first));
        Instant now = clock.instant();
        for (ReviewFixReply row : waiting(taskId)) {
            Optional<ReviewThreadReply> answer = Optional.ofNullable(answered.get(row.commentId()));
            // One the round so far has not reported on is saved when that is read.
            ReviewFixReply stands = answer.map(said -> row.answeredAt(commit, said.body(), said.fixed()))
                    .orElseGet(() -> row.head().isEmpty() ? row : row.answeredAt(commit, row.reply().orElseThrow(), row.fixed()));
            store.update(!picked(row) && (answer.isPresent() || !changed) ? stands.heldUntil(now) : stands);
        }
    }

    /** Has what is ready wait for the user's click again, after what they approved could not go out by itself. */
    public synchronized void askUser(TaskId taskId)
    {
        waiting(taskId).stream().filter(row -> row.postAt().isPresent() && row.head().isPresent())
                .forEach(row -> store.update(row.answered(row.reply().orElseThrow(), row.fixed())));
    }

    /**
     * Keeps the answers of a round that ended, with the commit they stand on.
     *
     * @param head the task's newest commit; empty when the turn left its change uncommitted, which nobody can send
     * @param published the pull request's newest commit
     */
    public synchronized void ended(AgentTurn turn, Optional<String> head, Optional<String> published)
    {
        List<ReviewFixReply> rows = waiting(turn.taskId());
        Optional<DevelopmentResultReport> report = turn.developmentResult()
                .filter(result -> result.readyForDelivery() && turn.state() == TurnState.COMPLETED && head.isPresent());
        if (report.isEmpty()) {
            // Answers that were ready before still are, so only the comments this round was about stop waiting beside them.
            if (rows.stream().anyMatch(row -> row.head().isPresent())) {
                makeWay(turn.taskId());
            }
            return;
        }
        // Where the branch was before the round.
        Optional<String> before = rows.stream().flatMap(row -> row.head().stream()).findFirst().or(() -> published);
        Map<Long, ReviewThreadReply> answers = report.orElseThrow().reviewReplies().stream()
                .collect(toImmutableMap(ReviewThreadReply::commentId, Function.identity(), (first, _) -> first));
        for (ReviewFixReply row : rows) {
            if (row.chore().isPresent()) {
                // Only a round about the fix speaks of it; one that answers comments beside it leaves its words.
                boolean own = row.requestKey().equals(turn.idempotencyKey());
                String said = (own ? report.orElseThrow().message() : Optional.<String>empty()).or(row::reply).orElse("The agent did not say what it changed");
                store.update(own && before.equals(head) ? row.failed("The agent found nothing to change") : row.answeredAt(head.orElseThrow(), said, true));
                continue;
            }
            Optional<ReviewThreadReply> answer = Optional.ofNullable(answers.get(row.commentId()));
            boolean fixed = answer.map(ReviewThreadReply::fixed).orElse(row.fixed());
            // What the user approved is what goes out, whatever the agent would write now, unless the change it speaks of was not made.
            boolean approved = row.postAt().isPresent() && (fixed || !row.fixed());
            Optional<String> text = (approved ? row.reply() : Optional.<String>empty()).or(() -> answer.map(ReviewThreadReply::body)).or(row::reply);
            store.update(text.map(body -> (approved ? row : row.answered(body, fixed)).answeredAt(head.orElseThrow(), body, fixed))
                    .orElseGet(() -> row.failed("The agent finished without answering this comment")));
        }
    }

    /** Whether the user dealt with the comment on the pull request itself: they wrote after it, or its thread is resolved. */
    public boolean settled(PullRequest pr, long commentId)
    {
        return comments.settled(pr.repo(), pr.number(), pr.author()).containsKey(commentId);
    }

    /**
     * What still waits. A comment whose thread was resolved, or that the user answered on the pull request, no longer does, and neither does
     * a chore that is gone by itself, as after the checks ran again.
     */
    public synchronized List<ReviewFixReply> settled(TaskId taskId, PullRequest pr)
    {
        Map<Long, String> settled = comments.settled(pr.repo(), pr.number(), pr.author());
        ImmutableList.Builder<ReviewFixReply> left = ImmutableList.builder();
        for (ReviewFixReply row : waiting(taskId)) {
            if (row.postStartedAt().isPresent()) {
                // A post cut off before its outcome was saved may be on the pull request, so it is never sent again.
                store.update(row.failed("The reply's outcome is unknown; check the thread before answering it again"));
            }
            else if (row.chore().filter(chore -> !needs(pr, chore)).isPresent()) {
                store.update(row.failed("The pull request no longer needs it"));
            }
            else if (row.chore().isEmpty() && settled.containsKey(row.commentId())) {
                store.update(row.failed(settled.get(row.commentId())));
            }
            else {
                left.add(row);
            }
        }
        return left.build();
    }

    /** Whether the chore may still be there: checks that run again, or a conflict the host still looks for, say nothing yet. */
    private static boolean needs(PullRequest pr, Chore chore)
    {
        return switch (chore) {
            case FAILING_CHECKS -> pr.ciStatus() != PullRequestDetail.CiStatus.PASSING;
            case CONFLICT -> !Boolean.TRUE.equals(pr.mergeable());
        };
    }

    /** Gives up everything that still waits, so nothing of it is sent. */
    public synchronized void drop(TaskId taskId, String reason)
    {
        waiting(taskId).forEach(row -> store.update(row.failed(reason)));
    }

    /** Whether somebody wrote in the thread of a comment after it, so that an answer to that comment alone may not fit any more. */
    public boolean wentOn(PullRequest pr, List<ReviewFixReply> answers)
    {
        Set<Long> latest = latest(pr);
        return answers.stream().anyMatch(row -> row.chore().isEmpty() && !latest.contains(row.commentId()));
    }

    /** The newest comment of every open thread. */
    private Set<Long> latest(PullRequest pr)
    {
        return comments.openThreads(pr).stream().map(ReviewThreadItem::latestCommentId).collect(toImmutableSet());
    }

    /**
     * Posts the answers with the replies the user approved, once the change they describe is on the pull request, and resolves the threads
     * the change settled. A comment written since keeps its thread open. What was mended is sent with that change, so nothing is posted for it.
     *
     * @param unread whether the user did not look at it first, which {@link #unread(TaskId, PullRequest)} then tells
     */
    public synchronized Sent post(TaskId taskId, PullRequest pr, Map<Long, String> approved, boolean unread)
    {
        Set<Long> latest = latest(pr);
        int posted = 0;
        int failed = 0;
        for (ReviewFixReply row : settled(taskId, pr)) {
            if (row.head().isEmpty()) {
                continue;
            }
            ReviewFixReply said = row.answered(approved.getOrDefault(row.commentId(), row.reply().orElseThrow()), row.fixed());
            ReviewFixReply going = unread ? said.heldUntil(clock.instant()) : said;
            if (row.chore().isPresent()) {
                store.update(going.posted(clock.instant()));
                continue;
            }
            if (poster.post(going, latest.contains(row.commentId())).postedAt().isPresent()) {
                posted++;
            }
            else {
                failed++;
            }
        }
        return new Sent(posted, failed);
    }

    private void askAgain(AgentTask task, String round, List<ReviewFixReply> rows, SentWords message)
    {
        String key = key(round, task.id());
        send(task, key, message);
        Instant now = clock.instant();
        rows.forEach(row -> store.update(row.askedAgain(key, now)));
    }

    private void send(AgentTask task, String key, SentWords message)
    {
        TaskInput.send(turns, task.id(), task.version(), message, key, false, Optional.of(DevelopmentAutomation.COMMIT_ONLY));
    }

    private String key(String round, Optional<Sender> sender, boolean look, TaskId taskId)
    {
        return key(round + sender.map(by -> by.ruleId() + "@" + by.version() + ":").orElse("") + (look ? LOOKED : ""), taskId);
    }

    private String key(String round, TaskId taskId)
    {
        return round + taskId + ":" + clock.instant().toEpochMilli();
    }

    /** How the agent reports on what it was asked: a reply to each comment, and what it mended in words for the user. */
    private static String report(List<ReviewFixReply> rows)
    {
        String ids = rows.stream().filter(row -> row.chore().isEmpty()).map(row -> Long.toString(row.commentId())).collect(joining(", "));
        String mended = rows.stream().anyMatch(row -> row.chore().isPresent())
                ? " with message set to one short sentence for the user, in plain everyday words: what was wrong and what you changed" : "";
        return "report" + mended + (ids.isEmpty() ? "" : (mended.isEmpty() ? " with" : ", and") + " reviewReplies for each of these comments: " + ids);
    }
}
