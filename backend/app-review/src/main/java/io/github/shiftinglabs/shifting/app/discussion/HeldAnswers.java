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
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixStore;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.untyped;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/**
 * Answers to review comments that an agent prepares on this Mac and that wait until the user sends them: which comments it was asked
 * about, what it answered, and the commit each answer stands on. Only {@link #post} writes to the pull request, with the replies the
 * user approved.
 */
@Service
public class HeldAnswers
{
    // The rounds the user's own words start; what they change says that the first answers were not what they wanted.
    private static final String CHANGE = AgentTurn.HELD_PREFIX + "change:";
    private static final String PREPARE = AgentTurn.HELD_PREFIX + "prepare:";
    private static final String REPORT = "report again with reviewReplies for each of these comments: ";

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

    /** The comments of every task that an agent answers or whose answer waits for the user. */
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
        return ReviewFixService.unasked(comments.openThreads(pr.repo(), pr.number()), pr, taskId.map(id -> store.listByTask(id.toString())).orElse(ImmutableList.of()))
                .stream().filter(thread -> !thread.latest().bot()).collect(toImmutableList());
    }

    /** The comments these answers are about, by id, as the reviewers wrote them, even where the thread went on since. */
    public Map<Long, ReviewThreadItem> comments(PullRequest pr, List<ReviewFixReply> answers)
    {
        return comments.reviewComments(pr.repo(), pr.number(), answers.stream().map(ReviewFixReply::commentId).collect(toImmutableSet()));
    }

    /** Those by people who can push to the repository, read from the host now, newest first, so what is over one round's limit has a newest one left to start by. */
    public List<ReviewThreadItem> fromPushers(PullRequest pr, List<ReviewThreadItem> threads)
    {
        return ReviewFixService.fromPushers(pullRequests, pr, threads.stream()
                .sorted(Comparator.comparing((ReviewThreadItem thread) -> thread.latest().createdAt().orElse(Instant.EPOCH)).reversed()).collect(toImmutableList()));
    }

    /** Asks the task's agent to answer the comments, by the rule that starts it. */
    public synchronized void prepare(AgentTask task, PullRequest pr, List<ReviewThreadItem> threads, String rule)
    {
        // One they stopped, or that never finished, makes way for the new round.
        waiting(task.id()).stream().filter(row -> row.head().isEmpty()).forEach(row -> store.update(row.failed("The agent did not finish its answer to this comment")));
        String key = key(PREPARE, task.id());
        send(task, key, untyped("# Answer reviewers\n\nReviewers left new comments on pull request #" + pr.number() + ". Answer every one of them, and hold your work here for "
                + "the user: they send it.\n\n" + rule + "\n\n" + ReviewFixService.comments(threads, words.samples(task.workspaceId(), pr.repo(), pr.number()))));
        Instant now = clock.instant();
        threads.forEach(thread -> {
            ReviewFixReply asked = ReviewFixReply.requested(task.id().toString(), pr.repo(), pr.number(), thread.rootCommentId(), thread.latestCommentId(), key, now);
            store.insertIfAbsent(asked);
            store.update(asked);
        });
    }

    /** Tells the agent what the user wants changed about one answer. */
    public synchronized void change(AgentTask task, long commentId, String said)
    {
        List<ReviewFixReply> rows = waiting(task.id());
        checkArgument(rows.stream().anyMatch(row -> row.commentId() == commentId), "That comment no longer waits for an answer");
        askAgain(task, CHANGE, rows, new SentWords("The user read your answers before sending them. About comment " + commentId + " they say: ", said,
                "\n\nChange it, run the tests that cover it, commit it, and " + REPORT + ids(rows) + "."));
    }

    /** Goes on with work that did not finish, or that no longer fits the pull request, as {@code why} says. */
    public synchronized void again(AgentTask task, PullRequest pr, String why)
    {
        List<ReviewFixReply> rows = waiting(task.id());
        checkArgument(!rows.isEmpty(), "No comment waits for an answer any more");
        askAgain(task, PREPARE, rows, untyped("# Answer reviewers\n\n" + why + " Then " + REPORT + ids(rows) + ".\n\n"
                + ReviewFixService.comments(ImmutableList.copyOf(comments(pr, rows).values()), words.samples(task.workspaceId(), pr.repo(), pr.number()))));
    }

    /**
     * Has the agent make what the user picked, and keeps the replies they approved to go out with it. A comment whose answer they have not
     * seen yet is asked about again with the others, and waits for them.
     */
    public synchronized void changeAndSend(AgentTask task, List<Picked> picked, Map<Long, String> approved)
    {
        List<ReviewFixReply> rows = waiting(task.id());
        Set<Long> seen = rows.stream().filter(row -> row.head().isPresent()).map(ReviewFixReply::commentId).collect(toImmutableSet());
        Set<Long> changes = picked.stream().map(Picked::commentId).collect(toImmutableSet());
        askAgain(task, PREPARE, rows, new SentWords("The user decided and approved the replies. They picked: ",
                picked.stream().map(pick -> "“" + pick.label() + "” for comment " + pick.commentId() + " (" + pick.question() + ")").collect(joining("; ")),
                ".\n\nMake that change and nothing else, run the tests that cover it, commit it, and " + REPORT + ids(rows)
                        + ". Shifting sends everything as soon as you report it ready."));
        Instant now = clock.instant();
        waiting(task.id()).stream().filter(row -> seen.contains(row.commentId())).forEach(row -> store.update(
                row.answered(approved.getOrDefault(row.commentId(), row.reply().orElseThrow()), row.fixed() || changes.contains(row.commentId())).heldUntil(now)));
    }

    /** Has the answers wait for the user's click again, after what they approved could not go out by itself. */
    public synchronized void askUser(TaskId taskId)
    {
        waiting(taskId).stream().filter(row -> row.postAt().isPresent()).forEach(row -> store.update(row.answered(row.reply().orElseThrow(), row.fixed())));
    }

    /**
     * Keeps the answers of a round that ended, with the commit they stand on.
     *
     * @param head the task's newest commit; empty when the turn left its change uncommitted, which nobody can send
     */
    public synchronized void ended(AgentTurn turn, Optional<String> head)
    {
        List<ReviewFixReply> rows = waiting(turn.taskId());
        Optional<DevelopmentResultReport> report = turn.developmentResult()
                .filter(result -> result.readyForDelivery() && turn.state() == TurnState.COMPLETED && head.isPresent());
        if (report.isEmpty()) {
            // Answers that were ready before still are, so only the comments this round was about stop waiting beside them.
            if (rows.stream().anyMatch(row -> row.head().isPresent())) {
                rows.stream().filter(row -> row.head().isEmpty()).forEach(row -> store.update(row.failed("The agent did not finish its answer to this comment")));
            }
            return;
        }
        Map<Long, ReviewThreadReply> answers = report.orElseThrow().reviewReplies().stream()
                .collect(toImmutableMap(ReviewThreadReply::commentId, Function.identity(), (first, _) -> first));
        for (ReviewFixReply row : rows) {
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

    /** The comments that still wait: one whose thread was resolved, or that the user answered on the pull request, no longer does. */
    public synchronized List<ReviewFixReply> settled(TaskId taskId, PullRequest pr)
    {
        Map<Long, String> settled = comments.settled(pr.repo(), pr.number(), pr.author());
        ImmutableList.Builder<ReviewFixReply> left = ImmutableList.builder();
        for (ReviewFixReply row : waiting(taskId)) {
            if (row.postStartedAt().isPresent()) {
                // A post cut off before its outcome was saved may be on the pull request, so it is never sent again.
                store.update(row.failed("The reply's outcome is unknown; check the thread before answering it again"));
            }
            else if (settled.containsKey(row.commentId())) {
                store.update(row.failed(settled.get(row.commentId())));
            }
            else {
                left.add(row);
            }
        }
        return left.build();
    }

    /** Gives up every answer that still waits, so nothing of it is sent. */
    public synchronized void drop(TaskId taskId, String reason)
    {
        waiting(taskId).forEach(row -> store.update(row.failed(reason)));
    }

    /**
     * Posts the answers with the replies the user approved, once the change they describe is on the pull request, and resolves the threads
     * the change settled. A comment written since keeps its thread open.
     */
    public synchronized Sent post(TaskId taskId, PullRequest pr, Map<Long, String> approved)
    {
        Set<Long> latest = comments.openThreads(pr.repo(), pr.number()).stream().map(ReviewThreadItem::latestCommentId).collect(toImmutableSet());
        int posted = 0;
        int failed = 0;
        for (ReviewFixReply row : settled(taskId, pr)) {
            if (row.head().isEmpty()) {
                continue;
            }
            String text = approved.getOrDefault(row.commentId(), row.reply().orElseThrow());
            if (poster.post(row.answered(text, row.fixed()), latest.contains(row.commentId())).postedAt().isPresent()) {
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

    private String key(String round, TaskId taskId)
    {
        return round + taskId + ":" + clock.instant().toEpochMilli();
    }

    private static String ids(List<ReviewFixReply> rows)
    {
        return rows.stream().map(row -> Long.toString(row.commentId())).collect(joining(", "));
    }
}
