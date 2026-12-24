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
package io.github.shiftinglabs.shifting.app.answers;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.spi.ReviewDecision;
import io.github.shiftinglabs.shifting.agent.spi.TestRun;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply.Chore;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static java.util.Objects.requireNonNull;

/**
 * What one task holds for the user on their pull request, as its card draws it: answers to its reviewers, and what was mended.
 *
 * @param since when they became what they are now: asked for, ready, stopped or failed
 * @param sending whether the user approved them to go out as soon as the change they picked is made
 * @param head the commit a click sends, which holds every ready answer; empty while none is ready
 * @param commits how many commits that sends
 * @param onto the base branch they were moved onto, so that they take the place of the pull request's own; empty for commits on top of them
 * @param tests how the agent's tests of the change ended
 * @param problem why the agent could not finish, in its own or the provider's words
 * @param fix what the agent mended beside the answers; the files it changed are among the other ones
 * @param otherFiles what the click sends besides the changes the answers show, such as their tests
 */
public record AnswersView(String taskId, String workspaceId, String repo, int number, String url, State state, Instant since, boolean sending, Optional<String> head,
        int commits, Optional<String> onto, int additions, int deletions, Optional<TestRun> tests, Optional<String> problem, Optional<Moved> moved, Optional<Fix> fix,
        List<Answer> answers, List<Change> otherFiles)
{
    public AnswersView
    {
        requireNonNull(taskId, "taskId is null");
        requireNonNull(workspaceId, "workspaceId is null");
        requireNonNull(repo, "repo is null");
        requireNonNull(url, "url is null");
        requireNonNull(state, "state is null");
        requireNonNull(since, "since is null");
        requireNonNull(head, "head is null");
        requireNonNull(onto, "onto is null");
        requireNonNull(tests, "tests is null");
        requireNonNull(problem, "problem is null");
        requireNonNull(moved, "moved is null");
        requireNonNull(fix, "fix is null");
        answers = ImmutableList.copyOf(answers);
        otherFiles = ImmutableList.copyOf(otherFiles);
    }

    public enum State
    {
        /** The agent works on all of them. */
        WORKING,
        /** At least one is ready to send; the agent may work on the others meanwhile. */
        READY,
        /** The branch has commits the answers do not stand on, so they no longer fit. */
        MOVED,
        /** The agent ended without answers to send, such as when a test fails after its change. */
        FAILED,
        /** The user stopped the agent. */
        STOPPED,
    }

    /**
     * What the agent mended, which no comment asked for.
     *
     * @param id what a request to change it names, as a comment's id names its answer
     * @param ready whether a click sends it; the agent still works on one that is not
     * @param said what was wrong and what it changed, in the agent's own words
     */
    public record Fix(long id, Chore chore, boolean ready, Optional<String> said)
    {
        public Fix
        {
            requireNonNull(chore, "chore is null");
            requireNonNull(said, "said is null");
        }
    }

    /**
     * One reviewer's comment and its answer.
     *
     * @param threadId the comment that opened its thread, which is how the pull request's activity names the thread
     * @param at when it was written
     * @param code the line of code the comment is on
     * @param ready whether a click sends it; the agent still works on one that is not
     * @param changed whether the agent changed the code for it
     * @param test the test the agent added for it
     * @param decision what only the user can answer, with the two answers they pick from
     */
    public record Answer(long commentId, long threadId, String author, String comment, Optional<Instant> at, Optional<String> url, Optional<String> path, Optional<Integer> line,
            Optional<String> code, boolean ready, Optional<String> reply, boolean changed, Optional<String> test, Optional<Change> change, Optional<ReviewDecision> decision)
    {
        public Answer
        {
            requireNonNull(author, "author is null");
            requireNonNull(comment, "comment is null");
            requireNonNull(at, "at is null");
            requireNonNull(url, "url is null");
            requireNonNull(path, "path is null");
            requireNonNull(line, "line is null");
            requireNonNull(code, "code is null");
            requireNonNull(reply, "reply is null");
            requireNonNull(test, "test is null");
            requireNonNull(change, "change is null");
            requireNonNull(decision, "decision is null");
        }
    }

    /**
     * What a click changes in one file.
     *
     * @param patch the diff's hunks; empty for a file without lines to show
     * @param cut whether the patch leaves out the end of a long change
     */
    public record Change(String path, int additions, int deletions, String patch, boolean cut)
    {
        public Change
        {
            requireNonNull(path, "path is null");
            requireNonNull(patch, "patch is null");
        }
    }

    /**
     * Commits someone else added to the branch.
     *
     * @param by who; empty when they only brought the base branch in, or came from this Mac
     */
    public record Moved(Optional<String> by, int commits)
    {
        public Moved
        {
            requireNonNull(by, "by is null");
        }
    }
}
