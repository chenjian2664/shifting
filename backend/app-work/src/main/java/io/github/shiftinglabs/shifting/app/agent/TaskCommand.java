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

import com.google.common.collect.ImmutableMap;

import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static java.util.Locale.ENGLISH;
import static java.util.regex.Pattern.CASE_INSENSITIVE;
import static java.util.stream.Collectors.joining;

/**
 * The transcript keeps the user's short command; only the provider's input carries the full brief.
 */
final class TaskCommand
{
    private static final Pattern COMMAND = Pattern.compile("^\\s*/contribute(\\s+series)?(?:\\s+|$)", CASE_INSENSITIVE);
    /** A focus word right after {@code /contribute} or its {@code series} narrows it to one kind of change; any other words stay the user's own instructions. */
    static final Map<String, String> FOCUSES = ImmutableMap.of(
            "bug", "A bug fix: a concrete problem users or operators hit under realistic conditions, shown by a reproduction, "
                    + "with a regression test that fails before the fix and passes after.",
            "performance", "A performance improvement: less CPU, memory, I/O, or allocation on a path that runs often or on large inputs, "
                    + "with before/after measurements from the repository's benchmarks or a focused measurement. "
                    + "Skip micro-optimizations the measurement cannot show.",
            "cleanup", "A small cleanup: dead or duplicated code, a convoluted expression with a simpler equivalent, a misleading name or stale comment, "
                    + "or hand-written code an existing helper already covers. Behavior stays the same and the existing tests still pass. "
                    + "Keep it to one coherent change a reviewer can read in a minute; skip formatting-only churn, broad refactors, and matters of taste.",
            "tests", "A test improvement: a test for important behavior that has none, or a flaky test fixed at its cause. "
                    + "A new test must fail when the behavior it covers breaks; do not fix flakiness with retries or longer timeouts.",
            "docs", "A documentation fix: documentation, comments, or error messages that contradict the code, or a missing step users need. "
                    + "Check each claim against the code; skip rewording that does not change meaning.");
    /** Too large for one small contribution, so only a series takes it on. */
    static final String CAPABILITY = "A step toward a capability that is missing and wanted: an open issue, a specification the project follows, "
            + "or a maintainer's words ask for it. Each step is useful alone or changes nothing for users yet.";
    private static final String STYLE = """
            - Match the surrounding code: naming, formatting, comment density, and test layout. Run the repository's formatter and linter \
            when it has them.
            - Follow the repository's commit-message style from its history, one logical change per commit.
            """;
    private static final String PULL_REQUEST = """
            Write the pull-request title and description as any contributor would:
            - Use the repository's template. Keep its headings and checkboxes and fill in only what applies.
            - Add only what the title leaves out, in a few short sentences: the problem and why it matters, then how the change solves it. \
            When the title already explains the change, leave the description empty.
            - Leave tests and local verification out: no description of added tests, commands, test runs or their results, or "tested locally".
            - Add no AI attribution, disclosure, co-author, or generated-with text, and leave any AI-use question in the template unanswered.
            """;
    private static final String CONTRIBUTE = """
            Find one small, worthwhile contribution to this repository.

            %s

            Look for candidates in both places:
            - The code: read the source and tests yourself, starting with code that runs often or changed recently, and find problems there \
            directly rather than only through the issue tracker.
            - The tracker: open issues that are well scoped and unclaimed.

            Before choosing:
            1. Read the contribution guidelines and the pull-request template.
            2. Search open and recently closed issues and pull requests for the candidate. Skip anything already fixed, claimed, or in review.
            3. Confirm the problem in the code and gather the evidence its kind needs.

            If nothing qualifies, say so and stop instead of manufacturing a change.

            Implement the smallest justified change:
            """ + STYLE + "\n" + PULL_REQUEST;
    /** Work toward one goal that takes several changes. The user picks the goal before anything is changed, since their name stands on all of it. */
    private static final String SERIES = """
            Find a direction for a series of contributions to this repository: one goal that takes several changes, which together tell a complete story.

            %s

            First survey the repository and leave the branch as it is. A throwaway test or benchmark is fine; remove it afterwards.
            1. Read the contribution guidelines, the pull-request template, and how recent larger work here was split into commits and pull requests.
            2. When my words at the end name a goal, survey that one. When they name an area, look only there. Look for a problem that repeats in many \
            places, a slow path with several causes, bugs that share a cause or break the same promise to users, or a missing capability that takes \
            several steps. Read the source, tests and recent history yourself, and the open issues.
            3. Before you read deeply into a candidate, search issues and pull requests for it, open and closed. Leave out what is fixed or in review, and \
            what a maintainer declined, however long ago: read the comments on every issue and pull request that the code or a TODO names.
            4. For what is left, find the places it applies to and the evidence that lets me choose. Where it promises a gain, measure where things \
            stand now, so that the end can be compared with it. Say of each claim whether you ran it or only read it in the code.

            A direction qualifies only when all of this holds:
            - One sentence says where it ends, and one thing shows that it got there: a measurement, a count, or a behavior with its test.
            - At least three changes each bring that end closer, and each is correct and worth keeping even if the ones after it never land. \
            A cleanup or a documentation fix on the way does not count toward the three.
            - Nobody else is working on it: no open pull request, and no assignee or claim with activity in the last three months. Name an older \
            claim or a stale pull request, since I may have to ask there first.
            Unrelated fixes that only share a module are not a direction. If none qualifies, say so and stop instead of manufacturing one.

            Then let me choose, also when only one qualifies. One good direction is enough; write down at most three, the best first, and never one to \
            fill the list. Give each its end and what shows it, the evidence with file names and numbers, its risks, its changes in order with one line \
            each, and how they would be split into pull requests. \
            Then ask which one to take with your tool for asking the user a question with options, with the end and the number of changes in each option. \
            Without such a tool, end your turn with that question. Until I choose, commit nothing and save no work items.

            Once I choose, first confirm with a run what you only read in the code. When that changes the end or drops the changes below three, tell me \
            before you go on.

            Split the direction I choose like this:
            - One pull request with several commits, when the changes touch the same code or a reviewer needs to see them together.
            - Separate pull requests, when the changes do not need each other, such as the same fix in several modules. Do the first one here and start \
            at most two more as splits with related_workspace_work, so that at most three wait for reviewers.
            - A change that needs an earlier one goes into the same pull request, or waits until that one merges. Do not build a pull request on \
            another one's branch.

            When it takes more than one pull request, start the splits, then save the direction with work_items, when it is offered, before you change code. \
            Make one item for the goal, marked as an Epic, whose description has the end, what shows it, the numbers measured now, and all changes in order. \
            Add to it one item for each pull request, in order: with task "this" for the one made here, with a split's targetTaskId as task for the one that \
            it makes, and with waitsOn for one that others have to merge before. A direction that fits this pull request needs no items.
            An agent that sees nothing else reads an item that nobody works on yet, and the request of a split, so say what to change and where, \
            the evidence, what is out of scope, to check first that nobody made the change meanwhile, and the rules below for changes and pull requests. \
            The Epic is private: never mention it in a commit or a pull request.

            Implement each change:
            - Put preparation first, such as a rename, a move or a shared helper, in commits of its own without a change in behavior.
            - Every commit builds, passes the tests that cover it, and stays right without the later ones.
            """ + STYLE + "\n" + PULL_REQUEST + """
            - Say in one sentence which goal this pull request serves, and link the public issue or the pull requests that belong to it. When the goal \
            is a number, give it before and after.
            """;

    private TaskCommand() {}

    /** Replace only a leading command, keeping the user's additional instructions. */
    static String expand(String message)
    {
        Matcher command = COMMAND.matcher(message);
        if (!command.find()) {
            return message;
        }
        boolean series = command.group(1) != null;
        String rest = message.substring(command.end()).strip();
        String[] words = rest.split("\\s+", 2);
        Optional<String> focus = Optional.ofNullable(FOCUSES.get(words[0].toLowerCase(ENGLISH)));
        if (focus.isPresent()) {
            rest = words.length > 1 ? words[1] : "";
        }
        String brief = series ? series(focus) : contribute(focus);
        return rest.isEmpty() ? brief.strip() : brief + "\n" + rest;
    }

    static String contribute(Optional<String> focus)
    {
        String kinds = focus.map(kind -> "Look only for this kind of change:\n- " + kind)
                .orElseGet(() -> FOCUSES.values().stream().map(kind -> "- " + kind)
                        .collect(joining("\n", "Any of these kinds qualifies; when several do, choose the one with the clearest benefit to users:\n", "")));
        return CONTRIBUTE.formatted(kinds);
    }

    static String series(Optional<String> focus)
    {
        String kinds = focus.map(kind -> "Every change in it is of this kind:\n- " + kind)
                .orElseGet(() -> Stream.concat(FOCUSES.values().stream(), Stream.of(CAPABILITY)).map(kind -> "- " + kind)
                        .collect(joining("\n", "Every change in it is of one of these kinds, and they may be mixed when they serve the same goal:\n", "")));
        return SERIES.formatted(kinds);
    }
}
