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
package io.github.shiftinglabs.shifting.app.repository.github;

import com.google.common.collect.ImmutableSortedSet;

import java.util.Locale;
import java.util.Set;
import java.util.stream.Stream;

import static java.util.Comparator.naturalOrder;
import static java.util.stream.Collectors.joining;

/**
 * What Shifting reads across a GitHub account: every public repository, and a private one only while the user watches it.
 *
 * @param watched full names of the watched repositories that GitHub did not say are public
 */
public record GitHubReadScope(Set<String> watched)
{
    public static final GitHubReadScope PUBLIC_ONLY = new GitHubReadScope(ImmutableSortedSet.of());

    public GitHubReadScope
    {
        watched = watched.stream().map(GitHubReadScope::lower).collect(ImmutableSortedSet.toImmutableSortedSet(naturalOrder()));
    }

    /** Terms that make GitHub leave out everything else, so it never reaches Shifting. Only its advanced issue search knows the OR. */
    public String search()
    {
        // ponytail: GitHub documents five ORs a search and took forty when tried; split the search if it ever refuses one.
        return watched.isEmpty() ? "is:public" : Stream.concat(Stream.of("is:public"), watched.stream().map(name -> "repo:" + name)).collect(joining(" OR ", "(", ")"));
    }

    /** For an answer that GitHub cannot limit: whether to keep what it says about this repository. */
    public boolean includes(String repository, boolean isPublic)
    {
        return isPublic || watched.contains(lower(repository));
    }

    /** The scope for one item's page: what its own repository says belongs there, whoever can read it. */
    public GitHubReadScope with(String repository)
    {
        return new GitHubReadScope(ImmutableSortedSet.<String>naturalOrder().addAll(watched).add(lower(repository)).build());
    }

    private static String lower(String name)
    {
        return name.toLowerCase(Locale.ROOT);
    }
}
