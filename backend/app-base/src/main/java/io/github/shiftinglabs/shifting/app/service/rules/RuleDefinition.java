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
package io.github.shiftinglabs.shifting.app.service.rules;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;

import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * What a rule file says, as {@link RuleText} reads it: the event it starts from and its filters, the job it does, the user's action
 * that counts as agreeing with it, how long to wait for that action, and the instructions in plain words.
 */
public record RuleDefinition(
        String name,
        Event event,
        List<String> repositories,
        List<String> paths,
        List<String> labels,
        List<String> authors,
        List<String> hosts,
        List<String> operations,
        boolean ownedLines,
        Action action,
        Agreement agreement,
        int withinDays,
        String body)
{
    public RuleDefinition
    {
        checkText(name, "name", 100);
        requireNonNull(event, "event is null");
        repositories = ImmutableList.copyOf(repositories);
        paths = ImmutableList.copyOf(paths);
        labels = ImmutableList.copyOf(labels);
        authors = ImmutableList.copyOf(authors);
        hosts = ImmutableList.copyOf(hosts);
        operations = ImmutableList.copyOf(operations);
        requireNonNull(action, "action is null");
        requireNonNull(agreement, "agreement is null");
        checkArgument(withinDays > 0, "withinDays must be positive");
        checkText(body, "body");
    }

    /** Whether a record kept for {@code other} still judges this rule: only the name and the instructions may differ. */
    public boolean sameTrigger(RuleDefinition other)
    {
        return event == other.event && repositories.equals(other.repositories) && paths.equals(other.paths) && labels.equals(other.labels)
                && authors.equals(other.authors) && hosts.equals(other.hosts) && operations.equals(other.operations) && ownedLines == other.ownedLines
                && action == other.action && agreement == other.agreement && withinDays == other.withinDays;
    }

    /** By how many kinds of place it is kept from doing its job everywhere. */
    public int filters()
    {
        return (int) Stream.of(repositories, paths, labels, authors).filter(values -> !values.isEmpty()).count() + (ownedLines ? 1 : 0);
    }

    /** Whether another rule does the same job at the same event, wherever each of them does. */
    boolean sameJob(RuleDefinition other)
    {
        return event == other.event && action == other.action;
    }

    /**
     * How far the rule goes once the user turns it on. It prepares work for them where a click of theirs still follows: a review, answers to
     * reviewers, a fix, or a task for an issue. It does the rest itself, a review that follows every push too, since its findings stay drafts
     * either way. Empty for a job Shifting cannot do: rebases, backports and tasks for pull requests have no step that stops before publishing.
     */
    public Optional<AgentRule.Mode> whenOn()
    {
        return switch (action) {
            case REVIEW -> Optional.of(event == Event.PULL_REQUEST_UPDATED ? AgentRule.Mode.AUTO : AgentRule.Mode.SUGGEST);
            case ANSWER, FIX -> Optional.of(AgentRule.Mode.SUGGEST);
            case TASK -> event == Event.ISSUE_ASSIGNED ? Optional.of(AgentRule.Mode.SUGGEST) : Optional.empty();
            case MERGE, ALLOW, CHECK, RERUN -> Optional.of(AgentRule.Mode.AUTO);
            case REBASE, BACKPORT -> Optional.empty();
        };
    }

    /** Whether it prepares something that goes out with the user's click, which they can hand over as well. */
    public boolean sends()
    {
        return action == Action.ANSWER || action == Action.FIX;
    }

    /** An event Shifting matches in code, with the jobs and the agreeing actions that fit it. */
    public enum Event
    {
        REVIEW_REQUESTED(true, ImmutableSet.of(Action.REVIEW, Action.TASK), ImmutableSet.of(Agreement.REVIEWED)),
        PULL_REQUEST_UPDATED(true, ImmutableSet.of(Action.REVIEW, Action.TASK), ImmutableSet.of(Agreement.REVIEWED)),
        ISSUE_ASSIGNED(false, ImmutableSet.of(Action.TASK), ImmutableSet.of(Agreement.STARTED_TASK)),
        PULL_REQUEST_BEHIND(true, ImmutableSet.of(Action.REBASE, Action.TASK), ImmutableSet.of(Agreement.UPDATED_BRANCH)),
        PULL_REQUEST_MERGED(true, ImmutableSet.of(Action.BACKPORT, Action.TASK), ImmutableSet.of(Agreement.OPENED_BACKPORT)),
        PULL_REQUEST_READY(true, ImmutableSet.of(Action.MERGE), ImmutableSet.of(Agreement.MERGED)),
        // A chore on the user's own pull request: red checks or a conflict with its base, which a push of the fix answers.
        CHORE_WAITING(true, ImmutableSet.of(Action.FIX), ImmutableSet.of(Agreement.UPDATED_BRANCH)),
        // Red checks on the user's own pull request wherever they may run them again, which some failures need nothing more than.
        CHECKS_FAILED(true, ImmutableSet.of(Action.RERUN), ImmutableSet.of(Agreement.RERAN_CHECKS)),
        // Comments of reviewers on the code of the user's own pull request, once they have been quiet for a while.
        REVIEWER_COMMENTED(true, ImmutableSet.of(Action.ANSWER), ImmutableSet.of(Agreement.SENT_ANSWERS)),
        // A development task whose agent called its work ready, which the user may read and send back for more.
        TASK_READY(false, ImmutableSet.of(Action.CHECK), ImmutableSet.of(Agreement.ASKED_FOR_CHANGES)),
        // Auto-Review fix asks about the reviewer who wrote the comments, not the pull request's author.
        REVIEW_FIX_REQUESTED(false, ImmutableSet.of(Action.ALLOW), ImmutableSet.of(Agreement.ALLOWED)),
        PERMISSION_REQUESTED(false, ImmutableSet.of(Action.ALLOW), ImmutableSet.of(Agreement.ALLOWED));

        private final boolean pullRequest;
        private final Set<Action> actions;
        private final Set<Agreement> agreements;

        Event(boolean pullRequest, Set<Action> actions, Set<Agreement> agreements)
        {
            this.pullRequest = pullRequest;
            this.actions = actions;
            this.agreements = agreements;
        }

        public String key()
        {
            return name().toLowerCase(Locale.ROOT).replace('_', '-');
        }

        /** Whether the event is about a pull request, so that its changed files can be matched against {@code paths}. */
        public boolean pullRequest()
        {
            return pullRequest;
        }

        public Set<Action> actions()
        {
            return actions;
        }

        public Set<Agreement> agreements()
        {
            return agreements;
        }
    }

    /** The job a rule does, each through a flow Shifting already has. */
    public enum Action
    {
        REVIEW,
        TASK,
        REBASE,
        BACKPORT,
        MERGE,
        ALLOW,
        // Mends the chore in the pull request's task on this Mac; the user pushes it, or Shifting does once they handed it that too.
        FIX,
        // Writes the task's brief by the user's pull request rules and sends the rules it breaks back to the task.
        CHECK,
        // Reads the failed logs, and runs the checks again where the same code may pass.
        RERUN,
        // Makes the changes the comments ask for and writes the replies in the pull request's task. The user sends them, or Shifting does, once they
        // handed it that too and there is nothing in them to read.
        ANSWER;

        public String key()
        {
            return name().toLowerCase(Locale.ROOT).replace('_', '-');
        }
    }

    /** The user's own action that shows a run agreed with them. */
    public enum Agreement
    {
        REVIEWED,
        STARTED_TASK,
        UPDATED_BRANCH,
        OPENED_BACKPORT,
        MERGED,
        ALLOWED,
        ASKED_FOR_CHANGES,
        RERAN_CHECKS,
        SENT_ANSWERS;

        public String key()
        {
            return name().toLowerCase(Locale.ROOT).replace('_', '-');
        }
    }
}
