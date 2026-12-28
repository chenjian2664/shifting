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
import io.github.shiftinglabs.shifting.app.git.command.GitCommandRunner;
import io.github.shiftinglabs.shifting.app.git.command.GitCommandRunner.Result;
import io.github.shiftinglabs.shifting.app.service.credentials.CredentialService;
import org.springframework.stereotype.Component;

import java.nio.file.Path;
import java.time.Duration;
import java.util.List;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.base.Preconditions.checkState;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/**
 * An open pull request's commits in the clone of the fork that copies them. References of their own keep them there while the backport runs, so
 * the fork's task needs no way to the other repository.
 */
@Component
class EarlyCommits
{
    private static final Duration FETCH = Duration.ofMinutes(10);
    private static final Duration SEARCH = Duration.ofSeconds(60);
    private final GitCommandRunner git;
    private final CredentialService credentials;

    EarlyCommits(GitCommandRunner git, CredentialService credentials)
    {
        this.git = requireNonNull(git, "git is null");
        this.credentials = requireNonNull(credentials, "credentials is null");
    }

    /** {@code commits} is those the pull request adds, oldest first, without its merges. */
    record Range(String base, String head, List<String> commits)
    {
        Range
        {
            commits = ImmutableList.copyOf(commits);
        }
    }

    /** Reads the pull request and its base branch as they are now. */
    Range fetch(Path fork, String backportId, String sourceWorkspaceId, String url, String headRef, String baseBranch)
    {
        requireSuccess(git.run(fork, FETCH, credentials.gitAuthenticationEnvironment(sourceWorkspaceId, ImmutableList.of(url)),
                ImmutableList.of("fetch", "--quiet", "--no-tags", "--no-write-fetch-head", url,
                        "+" + headRef + ":" + head(backportId), "+refs/heads/" + baseBranch + ":" + base(backportId))), "Could not read the pull request's commits");
        String head = read(fork, "rev-parse", head(backportId));
        String base = read(fork, "merge-base", head, base(backportId));
        List<String> commits = read(fork, "rev-list", "--reverse", "--no-merges", base + ".." + head).lines().collect(toImmutableList());
        return new Range(base, head, commits);
    }

    /** Whether these commits are in the clone, as those that landed are once their branch was read. */
    boolean has(Path fork, List<String> commits)
    {
        return commits.stream().allMatch(commit -> git.run(fork, "cat-file", "-e", commit + "^{commit}").successful());
    }

    /** Whether the pull request's side has this word, before the pull request or with it. */
    boolean publicWord(Path fork, String backportId, String word)
    {
        return found(fork, word, ImmutableList.of(head(backportId), base(backportId)));
    }

    /** Whether the fork itself has this word. */
    boolean forkWord(Path fork, List<String> branches, String word)
    {
        // The task's branch goes with its worktree.
        List<String> there = branches.stream().filter(branch -> git.run(fork, "rev-parse", "--verify", "--quiet", branch).successful()).collect(toImmutableList());
        checkState(!there.isEmpty(), "The fork's code is not in its clone");
        return found(fork, word, there);
    }

    /** Whether the pull request touches a line with this word. */
    boolean changed(Path fork, String backportId, String word)
    {
        checkArgument(word.matches("[\\w$]+"), "Not a name");
        String base = read(fork, "merge-base", head(backportId), base(backportId));
        Result result = git.runLocalBounded(fork, SEARCH, GitCommandRunner.MAXIMUM_OUTPUT_BYTES,
                ImmutableList.of("diff", "--quiet", "-G" + word.replace("$", "\\$"), base, head(backportId)));
        checkState(result.exitCode() == 0 || result.exitCode() == 1, "Could not read what the pull request changes");
        return result.exitCode() == 1;
    }

    void forget(Path fork, String backportId)
    {
        git.run(fork, "update-ref", "-d", head(backportId));
        git.run(fork, "update-ref", "-d", base(backportId));
    }

    private boolean found(Path fork, String word, List<String> trees)
    {
        // Letter case is no difference: a product's name is the same name in any.
        Result result = git.runLocalBounded(fork, SEARCH, GitCommandRunner.MAXIMUM_OUTPUT_BYTES,
                ImmutableList.<String>builder().add("grep", "--quiet", "--ignore-case", "--word-regexp", "--fixed-strings", "-e", word).addAll(trees).build());
        checkState(result.exitCode() == 0 || result.exitCode() == 1, "Could not search the code: %s", result.output().strip());
        return result.exitCode() == 0;
    }

    private String read(Path fork, String... arguments)
    {
        Result result = git.run(fork, arguments);
        requireSuccess(result, "Could not read the pull request's commits");
        return result.output().strip();
    }

    private static void requireSuccess(Result result, String what)
    {
        checkState(result.successful() && !result.truncated(), "%s: %s", what, result.output().strip());
    }

    private static String head(String backportId)
    {
        return "refs/shifting/early-backport/" + backportId + "/head";
    }

    private static String base(String backportId)
    {
        return "refs/shifting/early-backport/" + backportId + "/base";
    }
}
