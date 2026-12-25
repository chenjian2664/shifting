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
package io.github.shiftinglabs.shifting.integration.jira.impl;

import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;

import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.integration.jira.JiraIdentifiers.segment;
import static java.util.Objects.requireNonNull;

/** When Shifting first read each comment that was not there the last time it read the ticket's comments. */
final class CommentArrivals
{
    private static final Duration KEPT = Duration.ofDays(30);

    private final JiraCache cache;

    CommentArrivals(JiraCache cache)
    {
        this.cache = requireNonNull(cache, "cache is null");
    }

    void keep(JiraIssue before, JiraIssue read, Instant at)
    {
        Set<String> known = before.comments().stream().map(JiraDtos.Comment::id).collect(toImmutableSet());
        List<String> came = read.comments().stream().map(JiraDtos.Comment::id).filter(id -> !known.contains(id)).collect(toImmutableList());
        if (came.isEmpty()) {
            return;
        }
        Map<String, Instant> arrived = new HashMap<>(of(read));
        arrived.values().removeIf(earlier -> earlier.isBefore(at.minus(KEPT)));
        // Another account can have read it first.
        came.forEach(id -> arrived.putIfAbsent(id, at));
        cache.write(key(read), new Arrivals(arrived));
    }

    /** By the comment's id. */
    Map<String, Instant> of(JiraIssue ticket)
    {
        return cache.read(key(ticket), Arrivals.class).map(Arrivals::comments).orElse(ImmutableMap.of());
    }

    private static String key(JiraIssue ticket)
    {
        return "arrivals." + segment(ticket.cloudId()) + "." + segment(ticket.id());
    }

    private record Arrivals(Map<String, Instant> comments)
    {
        private Arrivals
        {
            comments = ImmutableMap.copyOf(comments);
        }
    }
}
