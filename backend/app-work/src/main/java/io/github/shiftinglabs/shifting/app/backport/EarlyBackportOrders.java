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

import io.github.shiftinglabs.shifting.core.backport.EarlyBackport;

import java.util.List;
import java.util.Optional;

import static java.util.stream.Collectors.joining;

/** What the fork's task is told as it copies a pull request that has not merged, and each time that one moves. */
final class EarlyBackportOrders
{
    private static final String STEPS = """
            Then, in this order:
            1. Check what the pull request breaks here before you fix anything. Take every public name it changed or removed, from
               git diff %1$s %2$s, and search this repository for every use of each. Then compile every module without stopping at the
               first error, such as with Maven's --fail-at-end. Never report one error at a time.
            2. Call %3$s once with all of it, grouped by the public name that causes it and not by file. When nothing breaks, call it with no causes.
            3. Fix this repository so that it builds and its tests pass. Do it in commits of your own on top of the copied ones, one for each cause,
               and never inside a copied commit, so that each can be taken out again. Fix everything here, also what the user may ask to
               change there: until that comes, this repository's tests have to run.
            4. When its tests show a further cause, call %3$s again with the whole list.

            Nothing goes back the other way. Never write to that repository, open a pull request, an issue or a comment there, or link to it.
            In commits, the pull request's text and comments here, name it only as `%4$s` in backticks, which makes no link.
            What this repository uses, breaks or needs belongs into this conversation and %3$s only. The user decides what is asked there.
            The pull request here stays a draft until that one merges; do not mark it ready for review.
            """;

    private EarlyBackportOrders() {}

    static String first(EarlyBackport backport, String title, EarlyCommits.Range range)
    {
        return """
                Shifting · Backport before the merge
                Copy the open pull request `%s`, “%s”, into this repository now, so that this repository's CI runs before it merges.
                Its commits are in this clone already. Cherry-pick them in this order with git cherry-pick -x, each as a commit of its own, and resolve
                a conflict with the smallest change that keeps what this repository does:
                %s

                """.formatted(name(backport), title, lines(range.commits())) + steps(backport, range);
    }

    /** {@code landed} is whether the pull request merged, so these are the commits that stay. */
    static String again(EarlyBackport backport, EarlyCommits.Range range, boolean landed)
    {
        String asked = backport.asked().filter(sent -> !sent.lines().isEmpty()).map(sent -> "The user had asked there for this:\n"
                + sent.lines().stream().map(line -> "- " + line).collect(joining("\n")) + "\n").orElse("");
        return """
                Shifting · Backport before the merge
                The pull request `%s` %s. Put these commits in the place of the ones you copied from it before, in this order and each with
                git cherry-pick -x, and keep this repository's own commits on top of them:
                %s
                %sTake out each fix of this repository's own that is not needed any more: build and test without it to find out.

                """.formatted(name(backport), landed ? "merged. What landed can have other commits than it had while it was open" : "has other commits now",
                        lines(range.commits()), asked)
                + steps(backport, range);
    }

    /** As code, so that the host makes no link back to it. */
    static String name(EarlyBackport backport)
    {
        return backport.sourceRepository() + "#" + backport.number();
    }

    private static String steps(EarlyBackport backport, EarlyCommits.Range range)
    {
        return STEPS.formatted(range.base(), range.head(), EarlyBackportTools.CHECK_TOOL_NAME, name(backport));
    }

    private static String lines(List<String> commits)
    {
        return commits.stream().map(commit -> "- " + commit).collect(joining("\n"));
    }

    /** What the user sends to the pull request's own task. */
    static String request(List<String> lines)
    {
        return Optional.of(lines).filter(all -> all.size() == 1).map(all -> "Please change this in the pull request: " + all.getFirst() + ".")
                .orElseGet(() -> "Please change this in the pull request:\n" + lines.stream().map(line -> "- " + line).collect(joining("\n")));
    }
}
