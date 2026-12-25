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

import com.fasterxml.jackson.databind.JsonNode;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.core.domain.PrActivitySummary;
import io.github.shiftinglabs.shifting.integration.jira.JiraChange;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import io.github.shiftinglabs.shifting.integration.jira.JiraNews;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.function.Predicate;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.integration.jira.JiraIdentifiers.segment;
import static java.util.Objects.requireNonNull;

/** Reads the history of the tickets that moved: their field changes in one request for all, and the newest comments of each. */
public class DefaultJiraNews
        implements JiraNews
{
    private static final Duration KEPT = Duration.ofDays(14);
    private static final Duration LOOKS_KEPT = Duration.ofDays(30);
    private static final int CHANGES_KEPT = 50;
    private static final int COMMENTS_READ = 10;
    private static final int COMMENT_READS = 8;
    private static final int HISTORY_PAGES = 20;

    private final DefaultJiraConnections connections;
    private final JiraCache cache;
    private final JiraSiteFields fields;
    private final CommentArrivals arrivals;
    private final Clock clock;

    public DefaultJiraNews(DefaultJiraConnections connections, JiraCache cache, JiraSiteFields fields, Clock clock)
    {
        this.connections = requireNonNull(connections, "connections is null");
        this.cache = requireNonNull(cache, "cache is null");
        this.fields = requireNonNull(fields, "fields is null");
        this.arrivals = new CommentArrivals(cache);
        this.clock = requireNonNull(clock, "clock is null");
    }

    @Override
    public List<TicketNews> news(String connectionId, String cloudId, List<String> issueIds, boolean refresh)
    {
        List<JiraIssue> tickets = tickets(connectionId, cloudId, issueIds);
        if (refresh) {
            Instant since = clock.instant().minus(KEPT);
            List<JiraIssue> moved = tickets.stream().filter(ticket -> ticket.updatedAt().isAfter(since))
                    .filter(ticket -> saved(ticket).map(known -> known.through().isBefore(ticket.updatedAt())).orElse(true)).collect(toImmutableList());
            if (!moved.isEmpty()) {
                read(connectionId, cloudId, moved, since);
            }
        }
        Looks looks = looks(cloudId);
        return tickets.stream().map(ticket -> news(ticket, looks)).collect(toImmutableList());
    }

    @Override
    public synchronized List<TicketNews> looked(String connectionId, String cloudId, List<String> issueIds)
    {
        Looks before = looks(cloudId);
        List<JiraIssue> tickets = tickets(connectionId, cloudId, issueIds);
        Instant now = clock.instant();
        Instant from = Stream.of(before.from(), now.minus(LOOKS_KEPT)).max(Comparator.naturalOrder()).orElseThrow();
        Map<String, Instant> kept = new HashMap<>(before.tickets());
        kept.values().removeIf(at -> !at.isAfter(from));
        tickets.forEach(ticket -> kept.put(ticket.id(), now));
        cache.write(looksKey(cloudId), new Looks(from, kept));
        return tickets.stream().map(ticket -> news(ticket, before)).collect(toImmutableList());
    }

    @Override
    public int unseenComments(JiraIssue ticket, Instant began)
    {
        // An older look is not kept, so what is older may have been seen.
        Instant earliest = Stream.of(began, clock.instant().minus(LOOKS_KEPT)).max(Comparator.naturalOrder()).orElseThrow();
        Instant since = cache.read(looksKey(ticket.cloudId()), Looks.class).map(looks -> looks.tickets().get(ticket.id())).orElse(earliest);
        return byOthers(ticket, comment -> JiraMapping.instant(comment.created()).isAfter(since));
    }

    @Override
    public int commentsReadBetween(JiraIssue ticket, Instant after, Instant until)
    {
        Map<String, Instant> arrived = arrivals.of(ticket);
        return byOthers(ticket, comment -> {
            Instant read = Optional.ofNullable(arrived.get(comment.id())).orElseGet(() -> JiraMapping.instant(comment.created()));
            return read.isAfter(after) && !read.isAfter(until);
        });
    }

    private static int byOthers(JiraIssue ticket, Predicate<JiraDtos.Comment> counts)
    {
        return (int) ticket.comments().stream().filter(comment -> !comment.mine() && !comment.created().isBlank()).filter(counts).count();
    }

    private TicketNews news(JiraIssue ticket, Looks looks)
    {
        return new TicketNews(ticket.id(), looks.tickets().getOrDefault(ticket.id(), looks.from()), saved(ticket).map(SavedChanges::changes).orElse(ImmutableList.of()));
    }

    private List<JiraIssue> tickets(String connectionId, String cloudId, List<String> issueIds)
    {
        checkArgument(issueIds.size() <= 1000, "Too many tickets");
        return issueIds.stream().distinct().flatMap(id -> cache.read(segment(connectionId) + "." + segment(cloudId) + ".issue." + segment(id), JiraIssue.class).stream())
                .collect(toImmutableList());
    }

    private void read(String connectionId, String cloudId, List<JiraIssue> moved, Instant since)
    {
        Map<String, List<JiraChange>> changed = history(connectionId, cloudId, moved);
        String siteUrl = connections.site(connectionId, cloudId).url();
        // Jira's history leaves comments out, and a ticket can have one beside any other change, so each ticket that moved is asked for its newest.
        Semaphore turns = new Semaphore(COMMENT_READS);
        try (ExecutorService reads = Executors.newVirtualThreadPerTaskExecutor()) {
            moved.forEach(ticket -> reads.execute(() -> {
                turns.acquireUninterruptibly();
                try {
                    Stream<JiraChange> all = Stream.concat(changed.getOrDefault(ticket.id(), ImmutableList.of()).stream(),
                            comments(connectionId, cloudId, siteUrl, ticket).stream());
                    cache.write(changesKey(ticket), new SavedChanges(ticket.updatedAt(), all.filter(change -> change.at().isAfter(since))
                            .sorted(Comparator.comparing(JiraChange::at).reversed()).limit(CHANGES_KEPT).collect(toImmutableList())));
                }
                catch (RuntimeException ignored) {
                    // Not saved, so the next read asks for this ticket again.
                }
                finally {
                    turns.release();
                }
            }));
        }
    }

    private List<JiraChange> comments(String connectionId, String cloudId, String siteUrl, JiraIssue ticket)
    {
        JsonNode page = connections.request(connectionId, cloudId, "/rest/api/3/issue/" + segment(ticket.id()) + "/comment?orderBy=-created&maxResults=" + COMMENTS_READ,
                "GET", Optional.empty());
        return JiraMapping.nodes(page.path("comments")).stream().map(value -> JiraMapping.comment(siteUrl, Optional.empty(), value))
                .map(comment -> new JiraChange("comment:" + comment.id(), JiraChange.Kind.COMMENT, JiraMapping.instant(comment.created()), Optional.of(comment.author()),
                        Optional.empty(), Optional.empty(), Optional.empty(), PrActivitySummary.excerpt(comment.body())))
                .collect(toImmutableList());
    }

    /** The changes that make news, by ticket. Edits of other fields show on the ticket itself. */
    private Map<String, List<JiraChange>> history(String connectionId, String cloudId, List<JiraIssue> moved)
    {
        JiraSiteFields.Fields site = fields.of(connectionId, cloudId);
        List<String> wanted = Stream.of(Stream.of("status", "priority", "assignee", "duedate"), site.sprint().stream(), site.points().stream()).flatMap(each -> each)
                .limit(10).collect(toImmutableList());
        Map<String, List<JiraChange>> result = new HashMap<>();
        Optional<String> next = Optional.empty();
        for (int page = 0; page < HISTORY_PAGES; page++) {
            Map<String, Object> request = new LinkedHashMap<>(ImmutableMap.of("issueIdsOrKeys", moved.stream().map(JiraIssue::id).collect(toImmutableList()),
                    "fieldIds", wanted, "maxResults", 5000));
            next.ifPresent(token -> request.put("nextPageToken", token));
            JsonNode response = connections.request(connectionId, cloudId, "/rest/api/3/changelog/bulkfetch", "POST", Optional.of(request));
            JiraMapping.nodes(response.path("issueChangeLogs")).forEach(ticket -> result.computeIfAbsent(ticket.path("issueId").asText(), _ -> new ArrayList<>())
                    .addAll(JiraMapping.changes(ticket.path("changeHistories"))));
            Optional<String> token = JiraMapping.text(response, "nextPageToken");
            if (token.isEmpty() || token.equals(next)) {
                break;
            }
            next = token;
        }
        return result;
    }

    private Optional<SavedChanges> saved(JiraIssue ticket)
    {
        return cache.read(changesKey(ticket), SavedChanges.class);
    }

    private synchronized Looks looks(String cloudId)
    {
        return cache.read(looksKey(cloudId), Looks.class).orElseGet(() -> {
            Looks first = new Looks(clock.instant().minus(Duration.ofDays(1)), ImmutableMap.of());
            cache.write(looksKey(cloudId), first);
            return first;
        });
    }

    private static String changesKey(JiraIssue ticket)
    {
        return "changes." + segment(ticket.cloudId()) + "." + segment(ticket.id());
    }

    private static String looksKey(String cloudId)
    {
        return "looks." + segment(cloudId);
    }

    /**
     * One ticket's changes.
     *
     * @param through the ticket's own update time when they were read
     */
    private record SavedChanges(Instant through, List<JiraChange> changes) {}

    /**
     * When the user looked at a site's tickets.
     *
     * @param from counts as the last look at every ticket that has none of its own
     */
    private record Looks(Instant from, Map<String, Instant> tickets)
    {
        private Looks
        {
            tickets = ImmutableMap.copyOf(tickets);
        }
    }
}
