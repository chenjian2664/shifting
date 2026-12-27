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

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.MissingNode;
import com.google.common.base.Suppliers;
import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.RecentReason;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssueContext;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssueLocks;
import io.github.shiftinglabs.shifting.integration.jira.JiraQuery;
import io.github.shiftinglabs.shifting.integration.jira.JiraText;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.UriComponentsBuilder;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.base.Throwables.throwIfUnchecked;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static io.github.shiftinglabs.shifting.integration.jira.JiraIdentifiers.segment;
import static io.github.shiftinglabs.shifting.integration.jira.impl.JiraMapping.nodes;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/** Explicit remote refresh and edits, with cache-only reads for the UI and agents. */
public class DefaultJiraClient
        implements JiraClient
{
    private static final String BOARD_FIELDS = "summary,issuetype,status,assignee,labels,priority,parent,subtasks,updated,duedate,resolutiondate,statuscategorychangedate";
    private static final String FIELDS = BOARD_FIELDS + ",description,issuelinks";
    private static final Map<String, Object> DETAIL_FIELDS = ImmutableMap.of("fields", "*all,-comment,-worklog", "expand", "names,schema");
    private static final Map<String, Object> PAGE_FIELDS = ImmutableMap.of("fields", "*all,-comment,-worklog", "expand", "names,schema,changelog");
    private static final String KEY = "[A-Z][A-Z0-9_]*-[1-9][0-9]*";
    private static final Pattern ISSUE_CACHE_KEY = Pattern.compile("[A-Za-z0-9_-]+\\.([A-Za-z0-9_-]+)\\.issue\\.([A-Za-z0-9_-]+)");
    private static final int MAX_PAGES = 20;
    // ponytail: one search names every ticket of a workspace, and its address has to stay short; ask in parts once a workspace has more.
    private static final int MAX_NAMED = 500;
    /** A ticket that was read so shortly after it changed is read once more: a comment that came just as it was read can be missing. */
    private static final Duration SETTLED = Duration.ofMinutes(1);
    private static final String WATCHED_KEY = "watched";
    private final DefaultJiraConnections connections;
    private final JiraCache cache;
    private final JiraActivityLog activity;
    private final JiraIssueContext context;
    private final JiraSiteFields fields;
    private final CommentArrivals arrivals;
    private final ObjectMapper responses;
    private final ExecutorService reads = Executors.newVirtualThreadPerTaskExecutor();
    private final Map<Scope, FutureTask<JiraDtos.IssuePage>> refreshes = new ConcurrentHashMap<>();
    // Which rows hold the ticket with a key. Going through every saved ticket is slow, so it happens once and each save adds its own.
    private final Supplier<Map<String, Set<String>>> rows = Suppliers.memoize(this::savedRows);
    /** Whether Jira still has a workspace's ticket for this account. Asked only once a search was refused, and forgotten after a while. */
    private final Cache<String, Boolean> present = CacheBuilder.newBuilder().expireAfterWrite(Duration.ofHours(1)).build();

    public DefaultJiraClient(DefaultJiraConnections connections, JiraCache cache, JiraActivityLog activity, JiraIssueContext context, JiraSiteFields fields, ObjectMapper responses)
    {
        this.connections = requireNonNull(connections, "connections is null");
        this.cache = requireNonNull(cache, "cache is null");
        this.activity = requireNonNull(activity, "activity is null");
        this.context = requireNonNull(context, "context is null");
        this.fields = requireNonNull(fields, "fields is null");
        this.arrivals = new CommentArrivals(cache);
        this.responses = requireNonNull(responses, "responses is null").copy().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    }

    @Override
    public void close()
    {
        reads.shutdownNow();
    }

    @Override
    public List<JiraDtos.Board> findBoards(String connectionId, String cloudId, String words)
    {
        JsonNode response = get(connectionId, cloudId, query("/rest/agile/1.0/board", ImmutableMap.of("name", searched(words), "maxResults", 20)));
        return Page.read(response, "values", item -> JiraMapping.response(item, JiraDtos.Board.class, responses)).items();
    }

    @Override
    public List<JiraDtos.Person> findPeople(String connectionId, String cloudId, String words)
    {
        return nodes(get(connectionId, cloudId, query("/rest/api/3/user/search", ImmutableMap.of("query", searched(words), "maxResults", 20)))).stream()
                .filter(user -> user.path("active").asBoolean(true) && user.path("accountType").asText("atlassian").equals("atlassian"))
                .map(JiraMapping::person).collect(toImmutableList());
    }

    private static String searched(String words)
    {
        checkArgument(words != null && !words.isBlank() && words.length() <= 200, "Search for 1–200 characters");
        return words.strip();
    }

    @Override
    public List<JiraDtos.Sprint> sprints(String connectionId, String cloudId, Optional<Long> boardId, boolean refresh)
    {
        checkArgument(boardId.map(id -> id > 0).orElse(true), "Invalid board id");
        JiraQuery active = new JiraQuery(Optional.empty(), ImmutableList.of(), JiraQuery.Sprints.ACTIVE, true, ImmutableList.of(), Optional.empty(), false);
        Set<Long> boards = boardId.map(ImmutableSet::of).orElseGet(() -> page(new Scope(connectionId, cloudId, active)).sprints().stream()
                .flatMap(sprint -> sprint.boardId().stream()).collect(toImmutableSet()));
        List<FutureTask<List<JiraDtos.Sprint>>> pending = boards.stream().map(id -> new FutureTask<>(() -> boardSprints(connectionId, cloudId, id, refresh)))
                .collect(toImmutableList());
        try {
            pending.forEach(reads::execute);
            return pending.stream().flatMap(read -> join(read).stream()).collect(toImmutableMap(JiraDtos.Sprint::id, sprint -> sprint, (first, _) -> first)).values().stream()
                    .sorted(Comparator.comparing((JiraDtos.Sprint sprint) -> sprint.state().equals("active") ? 0 : sprint.state().equals("future") ? 1 : 2)
                            .thenComparing(JiraDtos.Sprint::id, Comparator.reverseOrder()))
                    .collect(toImmutableList());
        }
        finally {
            pending.forEach(read -> read.cancel(true));
        }
    }

    private List<JiraDtos.Sprint> boardSprints(String connectionId, String cloudId, long boardId, boolean refresh)
    {
        String key = siteKey(connectionId, cloudId) + ".sprints." + boardId;
        if (refresh) {
            try {
                cache.write(key, paged(connectionId, cloudId, "/rest/agile/1.0/board/" + boardId + "/sprint", "values", ImmutableMap.of("state", "active,future,closed"),
                        item -> JiraMapping.response(item, JiraDtos.Sprint.class, responses)));
            }
            catch (ResponseStatusException failure) {
                if (failure.getStatusCode() != HttpStatus.UNPROCESSABLE_ENTITY) {
                    throw failure;
                }
                // Jira rejects the sprint list of a board without sprints, such as a Kanban board.
                cache.write(key, ImmutableList.of());
            }
        }
        return cache.read(key, JiraDtos.Sprint[].class).map(ImmutableList::copyOf).orElseGet(ImmutableList::of);
    }

    @Override
    public JiraDtos.IssuePage issues(String connectionId, String cloudId, JiraQuery query, Optional<String> workspaceId, boolean refresh, Optional<String> nextPageToken)
    {
        Scope scope = new Scope(segment(connectionId), segment(cloudId), query, workspaceId);
        checkArgument(nextPageToken.map(token -> !token.isBlank() && token.length() <= 16384).orElse(true), "Invalid page token");
        checkArgument(refresh || nextPageToken.isEmpty(), "Page tokens require a refresh");
        if (refresh) {
            watch(scope.connectionId(), scope.cloudId());
            return refreshScope(scope, nextPageToken);
        }
        return page(scope);
    }

    private JiraDtos.IssuePage refreshScope(Scope scope, Optional<String> nextPageToken)
    {
        // A slow history must not hold up another search; concurrent readers of the same scope share its refresh.
        FutureTask<JiraDtos.IssuePage> work = new FutureTask<>(() -> fetchScope(scope, nextPageToken));
        FutureTask<JiraDtos.IssuePage> running = refreshes.putIfAbsent(scope, work);
        if (running != null) {
            return join(running);
        }
        try {
            work.run();
            return join(work);
        }
        finally {
            refreshes.remove(scope, work);
        }
    }

    /** One remote page per request; the returned projection contains the tickets loaded for this scope so far. */
    private JiraDtos.IssuePage fetchScope(Scope scope, Optional<String> nextPageToken)
    {
        JiraDtos.IssuePage previous = page(scope);
        // Another reader or the scheduled poll may already have loaded this cursor. Return its newer projection.
        if (nextPageToken.isPresent() && !nextPageToken.equals(previous.nextPageToken())) {
            return previous;
        }
        List<String> named = scope.workspaceId().isEmpty() ? ImmutableList.of() : tickets(scope).stream().map(JiraIssue::id)
                .filter(id -> !Boolean.FALSE.equals(present.getIfPresent(issueKey(scope.connectionId(), scope.cloudId(), id)))).limit(MAX_NAMED).collect(toImmutableList());
        if (scope.workspaceId().isPresent() && named.isEmpty()) {
            JiraDtos.IssuePage page = new JiraDtos.IssuePage(ImmutableList.of(), Optional.of(Instant.now()), Optional.empty(), Optional.empty());
            cache.write(scope.key(), page);
            return page;
        }
        try {
            String siteUrl = connections.site(scope.connectionId(), scope.cloudId()).url();
            JiraQuery wanted = scope.query();
            JiraSiteFields.Fields site = fields.of(scope.connectionId(), scope.cloudId());
            Map<String, Object> params = new LinkedHashMap<>();
            params.put("maxResults", 100);
            // A board returns descriptions as wiki markup, so only a search can bring them along.
            params.put("fields", Stream.of(Stream.of(BOARD_FIELDS), wanted.boardId().isEmpty() ? Stream.of("description") : Stream.<String>empty(),
                            site.sprint().stream(), site.team().stream())
                    .flatMap(each -> each).collect(joining(",")));
            params.put("jql", jql(wanted, site, named));
            nextPageToken.ifPresent(token -> params.put("nextPageToken", token));
            JsonNode response = get(scope.connectionId(), scope.cloudId(),
                    query(wanted.boardId().map(id -> "/rest/software/1.0/board/" + id + "/issue").orElse("/rest/api/3/search/jql"), params));
            Optional<String> next = response.path("isLast").asBoolean() ? Optional.empty() : JiraMapping.text(response, "nextPageToken");
            if (next.isPresent() && next.equals(nextPageToken)) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira repeated a page token. Refresh tickets to start again.");
            }
            List<JsonNode> items = nodes(response.path("issues"));
            Map<String, JsonNode> descriptions = wanted.boardId().isEmpty()
                    ? items.stream().collect(toImmutableMap(item -> item.path("id").asText(), item -> item.path("fields").path("description"), (first, _) -> first))
                    : descriptions(scope.connectionId(), scope.cloudId(), items);
            Map<String, JiraIssue> result = new LinkedHashMap<>();
            if (nextPageToken.isPresent()) {
                previous.issues().forEach(issue -> result.put(issue.id(), issue));
            }
            for (JsonNode item : items) {
                JiraIssue issue = JiraMapping.issue(scope.connectionId(), scope.cloudId(), siteUrl, item,
                        descriptions.getOrDefault(item.path("id").asText(), MissingNode.getInstance()));
                JiraIssue saved = saveIssue(issue, false, true);
                if (!wanted.completed() || "done".equals(saved.status().category())) {
                    result.put(saved.id(), saved);
                }
                else {
                    result.remove(saved.id());
                }
            }
            boolean more = nextPageToken.isPresent();
            JiraDtos.IssuePage page = new JiraDtos.IssuePage(ImmutableList.copyOf(result.values()), Optional.of(Instant.now()), Optional.empty(), next,
                    joined(more ? previous.sprints() : ImmutableList.of(), JiraMapping.activeSprints(items, site.sprint()), JiraDtos.Sprint::id),
                    joined(more ? previous.teams() : ImmutableList.of(), JiraMapping.teams(items, site.team()), JiraDtos.Choice::id));
            cache.write(scope.key(), page);
            return page;
        }
        catch (ResponseStatusException failure) {
            // Jira refuses a whole search that names a ticket it doesn't have. Without that one the list starts again.
            if (failure.getStatusCode() == HttpStatus.UNPROCESSABLE_ENTITY && findsGone(scope, named)) {
                return fetchScope(scope, Optional.empty());
            }
            JiraDtos.IssuePage failed = new JiraDtos.IssuePage(previous.issues(), previous.fetchedAt(),
                    Optional.of(reason(failure)),
                    previous.nextPageToken(), previous.sprints(), previous.teams());
            cache.write(scope.key(), failed);
            return failed;
        }
    }

    /** The saved tickets of the scope's workspace, the last changed first. */
    private List<JiraIssue> tickets(Scope scope)
    {
        return cachedIssues(scope.connectionId(), scope.cloudId()).stream().filter(scope::holds)
                .sorted(Comparator.comparing(JiraIssue::updatedAt).reversed()).collect(toImmutableList());
    }

    /** Asks for each of these tickets that was not asked for lately, and answers whether one is gone. */
    private boolean findsGone(Scope scope, List<String> issueIds)
    {
        boolean found = false;
        for (String id : issueIds) {
            String key = issueKey(scope.connectionId(), scope.cloudId(), id);
            if (present.getIfPresent(key) != null) {
                continue;
            }
            try {
                refreshIssue(scope.connectionId(), scope.cloudId(), id);
                present.put(key, true);
            }
            catch (ResponseStatusException failure) {
                if (failure.getStatusCode() != HttpStatus.NOT_FOUND) {
                    return found;
                }
                present.put(key, false);
                found = true;
            }
        }
        return found;
    }

    /** The page names what could not be read, so this is only why. */
    private static String reason(RuntimeException failure)
    {
        return failure instanceof ResponseStatusException refused && refused.getReason() != null ? refused.getReason() : "Jira did not say why.";
    }

    private static <T, K> List<T> joined(List<T> first, List<T> second, Function<T, K> id)
    {
        return Stream.concat(second.stream(), first.stream()).collect(toImmutableMap(id, value -> value, (kept, _) -> kept)).values().asList();
    }

    /** The search for a list, among the {@code named} tickets alone unless there are none. */
    private static String jql(JiraQuery query, JiraSiteFields.Fields site, List<String> named)
    {
        List<String> clauses = new ArrayList<>();
        if (!named.isEmpty()) {
            clauses.add("id in (" + String.join(",", named) + ")");
        }
        if (query.completed()) {
            clauses.add("statusCategory = Done");
        }
        List<String> whose = new ArrayList<>();
        if (query.mine()) {
            whose.add("assignee = currentUser()");
            // A co-assignee is a site-defined field; numeric ids avoid ambiguous or renamed JQL field names.
            site.coassignees().forEach(id -> whose.add("cf[" + id.substring("customfield_".length()) + "] = currentUser()"));
        }
        if (!query.people().isEmpty()) {
            whose.add(query.people().stream().map(id -> '"' + id + '"').collect(joining(", ", "assignee in (", ")")));
        }
        query.team().ifPresent(id -> whose.add("assignee in membersOf(\"id:" + id + "\")"));
        if (!whose.isEmpty()) {
            clauses.add(whose.size() > 1 ? "(" + String.join(" OR ", whose) + ")" : whose.getFirst());
        }
        // A site without sprints has no such field to search by, so there every ticket counts.
        if (site.sprint().isPresent()) {
            if (!query.sprintIds().isEmpty()) {
                clauses.add(query.sprintIds().stream().map(String::valueOf).collect(joining(", ", "sprint in (", ")")));
            }
            else if (query.sprints() == JiraQuery.Sprints.ACTIVE) {
                clauses.add("sprint in openSprints()");
            }
            else if (query.sprints() == JiraQuery.Sprints.BACKLOG) {
                clauses.add("(sprint is EMPTY OR sprint not in openSprints()) AND statusCategory != Done");
            }
        }
        if (clauses.isEmpty()) {
            // Enhanced search requires a JQL restriction even when every visible ticket is requested.
            clauses.add("project IS NOT EMPTY");
        }
        return String.join(" AND ", clauses) + " ORDER BY " + (query.completed() ? "statusCategoryChangedDate DESC, resolved DESC" : "updated DESC");
    }

    private void refreshWatchedScope(Scope scope)
    {
        Optional<String> next = Optional.empty();
        for (int page = 0; page < MAX_PAGES; page++) {
            JiraDtos.IssuePage result = refreshScope(scope, next);
            if (result.error().isPresent() || result.nextPageToken().isEmpty()) {
                break;
            }
            next = result.nextPageToken();
        }
    }

    /** Board endpoints return descriptions as wiki markup, so a board page caches the same rich-text projection as a ticket read. */
    private Map<String, JsonNode> descriptions(String connectionId, String cloudId, List<JsonNode> issues)
    {
        if (issues.isEmpty()) {
            return ImmutableMap.of();
        }
        // ponytail: one request, since a board page never exceeds maxResults; follow nextPageToken if Jira starts splitting these pages.
        String jql = issues.stream().map(issue -> segment(issue.path("id").asText())).collect(joining(",", "id in (", ")"));
        JsonNode response = get(connectionId, cloudId, query("/rest/api/3/search/jql", ImmutableMap.of("jql", jql, "fields", "description", "maxResults", 100)));
        return nodes(response.path("issues")).stream().collect(toImmutableMap(issue -> issue.path("id").asText(), issue -> issue.path("fields").path("description")));
    }

    /** No network or credential lookup: also usable after the connection is removed. */
    @Override
    public JiraIssue issue(String connectionId, String cloudId, String issueId)
    {
        return metadata(cache.read(issueKey(connectionId, cloudId, issueId), JiraIssue.class)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ticket is not cached. Refresh it in Jira first.")));
    }

    /** The copy of a saved connection, first of one that is signed in and so can open the ticket, then the newest; no network. */
    @Override
    public Optional<JiraIssue> cachedIssue(String cloudId, String issueId)
    {
        Map<String, Boolean> signedIn = connections.list().stream().collect(toImmutableMap(JiraDtos.Connection::id, connection -> connection.state().equals("connected")));
        return signedIn.keySet().stream().flatMap(id -> cache.read(issueKey(id, cloudId, issueId), JiraIssue.class).stream())
                .max(Comparator.comparing((JiraIssue copy) -> signedIn.get(copy.connectionId())).thenComparing(JiraIssue::updatedAt)).map(this::metadata);
    }

    @Override
    public JiraIssue refreshIssue(String connectionId, String cloudId, String issueId)
    {
        return refreshIssue(connectionId, cloudId, fetch(connectionId, cloudId, issueId));
    }

    private JsonNode fetch(String connectionId, String cloudId, String issueId)
    {
        return get(connectionId, cloudId, query(issuePath(issueId), ImmutableMap.of("fields", FIELDS)));
    }

    private JiraIssue refreshIssue(String connectionId, String cloudId, JsonNode value)
    {
        JiraIssue issue = JiraMapping.issue(connectionId, cloudId, connections.site(connectionId, cloudId).url(), value);
        if (!issue.hasChildren()) {
            JsonNode children = get(connectionId, cloudId, query("/rest/api/3/search/jql",
                    ImmutableMap.of("jql", "parent = " + segment(issue.id()), "maxResults", 1, "fields", "id")));
            issue = issue.withChildren(!nodes(children.path("issues")).isEmpty());
        }
        return saveIssue(issue, false, false);
    }

    /** Resolves the key in a ticket link; the ticket stays cached and addressed by its issue id, never by the key. */
    @Override
    public JiraIssue refreshIssueByKey(String connectionId, String cloudId, String key)
    {
        checkArgument(key.matches(KEY), "Invalid Jira issue key");
        return refreshIssue(connectionId, cloudId, key);
    }

    @Override
    public JiraDtos.Detail detail(String connectionId, String cloudId, String issueId, boolean refresh)
    {
        if (refresh) {
            return refreshDetail(connectionId, cloudId, issueId);
        }
        JiraIssue issue = issue(connectionId, cloudId, issueId);
        return cache.read(issueKey(connectionId, cloudId, issueId) + ".detail", JiraDtos.Detail.class).map(JiraDtos.Detail::toBuilder)
                .orElseGet(JiraDtos.Detail::builder)
                .issue(issue).comments(issue.comments()).commentsTruncated(issue.commentsTruncated()).build();
    }

    @Override
    public void refreshChanged(String connectionId, String cloudId, String issueId)
    {
        Optional<JiraDtos.Detail> read = cache.read(issueKey(connectionId, cloudId, issueId) + ".detail", JiraDtos.Detail.class);
        if (read.isPresent()) {
            Instant changed = JiraMapping.instant(get(connectionId, cloudId, updatePath(issueId)).path("fields").path("updated").asText());
            if (!changed.isAfter(read.get().issue().updatedAt()) && read.get().fetchedAt().filter(at -> at.isAfter(changed.plus(SETTLED))).isPresent()) {
                return;
            }
        }
        refreshDetail(connectionId, cloudId, issueId);
    }

    @Override
    public JiraDtos.TicketContent ticketContent(String connectionId, String cloudId, String issueId)
    {
        JsonNode value = get(connectionId, cloudId, query(issuePath(issueId), DETAIL_FIELDS));
        String siteUrl = connections.site(connectionId, cloudId).url();
        JiraIssue issue = JiraMapping.issue(connectionId, cloudId, siteUrl, value);
        checkArgument(issueId.equals(issue.id()), "Jira returned another ticket");
        return new JiraDtos.TicketContent(issue, JiraMapping.fieldValues(siteUrl, value),
                JiraMapping.links(value.path("fields").path("issuelinks")), JiraMapping.attachments(value));
    }

    @Override
    public JiraDtos.CommentPage comments(String connectionId, String cloudId, String issueId, int startAt)
    {
        checkArgument(startAt >= 0, "Invalid Jira comment offset");
        String path = query(issuePath(issueId) + "/comment", ImmutableMap.of("orderBy", "-created", "startAt", startAt, "maxResults", 20));
        String siteUrl = connections.site(connectionId, cloudId).url();
        Optional<String> account = connections.get(connectionId).account().map(JiraDtos.Account::accountId);
        JsonNode response = get(connectionId, cloudId, path);
        Page<JiraDtos.Comment> page = Page.read(response, "comments", comment -> JiraMapping.comment(siteUrl, account, comment));
        int total = page.total().orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira returned no comment count."));
        if (response.path("startAt").asInt(startAt) != startAt || page.items().isEmpty() && startAt < total) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira returned an incomplete comment page.");
        }
        int next = Math.addExact(startAt, page.items().size());
        return new JiraDtos.CommentPage(page.items(), next < total ? Optional.of(next) : Optional.empty(), total);
    }

    @Override
    public JiraDtos.Attachment requireAttachment(String connectionId, String cloudId, String issueId, String attachmentId)
    {
        // Jira's download endpoint takes only a file id. Check membership on this ticket with the same account immediately before downloading.
        JsonNode value = get(connectionId, cloudId, query(issuePath(issueId), ImmutableMap.of("fields", "attachment")));
        checkArgument(JiraMapping.text(value, "id").filter(issueId::equals).isPresent(), "Jira returned another ticket");
        JiraDtos.Attachment attachment = JiraMapping.attachments(value).stream().filter(file -> file.id().equals(attachmentId)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "This attachment is unavailable on the ticket."));
        if (attachment.size() > JiraHttpClient.MAX_ATTACHMENT_BYTES) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "This Jira attachment exceeds the 16 MiB limit.");
        }
        return attachment;
    }

    @Override
    public JiraDtos.AttachmentContent attachment(String connectionId, String cloudId, String issueId, String attachmentId)
    {
        JiraDtos.Attachment attachment = requireAttachment(connectionId, cloudId, issueId, attachmentId);
        byte[] bytes = connections.attachment(connectionId, cloudId, attachment.id());
        if (bytes.length != attachment.size()) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The Jira attachment size changed. Read the ticket again.");
        }
        return new JiraDtos.AttachmentContent(attachment, bytes);
    }

    private JiraDtos.Detail refreshDetail(String connectionId, String cloudId, String issueId)
    {
        String path = issuePath(issueId);
        String siteUrl = connections.site(connectionId, cloudId).url();
        Optional<String> account = connections.get(connectionId).account().map(JiraDtos.Account::accountId);
        Optional<String> knownKey = cache.read(issueKey(connectionId, cloudId, issueId), JiraIssue.class).map(JiraIssue::key);
        // None of these needs another's answer, so they run together. They must not take JiraIssueLocks: afterWrite waits for them while holding a stripe.
        // Custom field ids differ per site, so the ticket is asked for every field with the names and schemas that label and type them.
        FutureTask<JsonNode> ticketRead = new FutureTask<>(() -> get(connectionId, cloudId, query(path, PAGE_FIELDS)));
        FutureTask<PageItems<JiraDtos.Comment>> commentRead = new FutureTask<>(() -> pageItems(connectionId, cloudId, path + "/comment", "comments",
                ImmutableMap.of("orderBy", "-created"), comment -> JiraMapping.comment(siteUrl, account, comment)));
        FutureTask<JsonNode> transitionRead = new FutureTask<>(() -> get(connectionId, cloudId, path + "/transitions?expand=transitions.fields"));
        FutureTask<JsonNode> fieldRead = new FutureTask<>(() -> get(connectionId, cloudId, path + "/editmeta"));
        FutureTask<JsonNode> assigneeRead = new FutureTask<>(() -> get(connectionId, cloudId, query("/rest/api/3/user/assignable/search", ImmutableMap.of(
                "issueKey", knownKey.orElseGet(() -> join(ticketRead).path("key").asText()), "maxResults", 100))));
        // This listing also tells a ticket without subtasks from a parent, which the board's own ticket does not.
        FutureTask<JsonNode> childRead = new FutureTask<>(() -> get(connectionId, cloudId, query("/rest/api/3/search/jql", ImmutableMap.of(
                "jql", "parent = " + segment(issueId) + " ORDER BY created ASC", "maxResults", 100, "fields", "summary,issuetype,status,priority,assignee"))));
        FutureTask<JsonNode> webLinkRead = new FutureTask<>(() -> get(connectionId, cloudId, path + "/remotelink"));
        List<FutureTask<?>> pending = ImmutableList.of(ticketRead, commentRead, transitionRead, fieldRead, assigneeRead, childRead, webLinkRead);
        try {
            pending.forEach(reads::execute);
            JsonNode value = join(ticketRead);
            JiraIssue issue = JiraMapping.issue(connectionId, cloudId, siteUrl, value);
            PageItems<JiraDtos.Comment> commentPage = join(commentRead);
            List<JiraDtos.Comment> comments = commentPage.items().stream()
                    .sorted(Comparator.comparing(JiraDtos.Comment::created)).collect(toImmutableList());
            List<JiraDtos.Transition> transitions = JiraMapping.transitions(join(transitionRead));
            JsonNode editable = MissingNode.getInstance();
            List<JiraDtos.Person> assignees = ImmutableList.of();
            Optional<String> error = Optional.empty();
            try {
                editable = join(fieldRead).path("fields");
                assignees = nodes(join(assigneeRead)).stream().map(JiraMapping::person).collect(toImmutableList());
            }
            catch (ResponseStatusException e) {
                if (Thread.currentThread().isInterrupted()) {
                    throw e;
                }
                error = Optional.of("Some editing options are unavailable. Open in Jira for additional fields or assignees.");
            }
            Optional<List<JiraDtos.WebLink>> webLinks = Optional.empty();
            try {
                webLinks = Optional.of(JiraMapping.webLinks(join(webLinkRead)));
            }
            catch (ResponseStatusException e) {
                if (Thread.currentThread().isInterrupted()) {
                    throw e;
                }
                // The ticket is worth more than what it links to. Whoever tells it says that these were not read.
            }
            JsonNode children = join(childRead);
            List<JiraDtos.RelatedIssue> related = nodes(children.path("issues")).stream().map(JiraMapping::related).collect(toImmutableList());
            JiraIssue complete = saveIssue(issue.withChildren(issue.hasChildren() || !related.isEmpty()).withComments(comments, commentPage.partial()), true, false);
            JsonNode ticketFields = value.path("fields");
            JiraDtos.Detail detail = JiraDtos.Detail.builder().issue(complete).comments(complete.comments()).commentsTruncated(complete.commentsTruncated())
                    .transitions(transitions).editableFields(JiraMapping.fields(editable)).assignees(assignees).fetchedAt(Optional.of(Instant.now())).error(error)
                    .hierarchyLevel(ticketFields.path("issuetype").path("hierarchyLevel").asInt()).children(related)
                    .childrenTruncated(JiraMapping.text(children, "nextPageToken").isPresent()).links(JiraMapping.links(ticketFields.path("issuelinks")))
                    .richTextFields(JiraMapping.richTextFields(siteUrl, value)).project(JiraMapping.text(ticketFields.path("project"), "name"))
                    .reporter(JiraMapping.reporter(value))
                    .peopleFields(JiraMapping.peopleFields(value)).teamFields(JiraMapping.teamFields(value)).fieldValues(JiraMapping.fieldValues(siteUrl, value))
                    .attachments(JiraMapping.attachments(value)).fields(JiraMapping.ticketFields(value, editable))
                    .changes(JiraMapping.changes(value.path("changelog").path("histories"))).webLinks(webLinks)
                    .build();
            cache.write(issueKey(connectionId, cloudId, issueId) + ".detail", detail);
            return detail;
        }
        finally {
            pending.forEach(read -> read.cancel(true));
        }
    }

    @Override
    public List<JiraDtos.Choice> publicationTypes(String connectionId, String cloudId, String project)
    {
        checkArgument(project.matches("[A-Z][A-Z0-9_]*"), "Enter a Jira project key such as ENG");
        return paged(connectionId, cloudId, "/rest/api/3/issue/createmeta/" + segment(project) + "/issuetypes", "issueTypes", ImmutableMap.of(),
                type -> type.path("subtask").asBoolean() ? Optional.<JiraDtos.Choice>empty() : Optional.of(JiraMapping.choice(type)))
                .stream().flatMap(Optional::stream).collect(toImmutableList());
    }

    @Override
    public List<JiraDtos.Status> statuses(String connectionId, String cloudId, String project, String type)
    {
        return JiraMapping.statuses(get(connectionId, cloudId, "/rest/api/3/project/" + segment(project) + "/statuses"), type);
    }

    @Override
    public JiraIssueSource publishWorkItem(String connectionId, String cloudId, String project, String type, String title, String body)
    {
        checkArgument(project.matches("[A-Z][A-Z0-9_]*") && type.matches("[0-9]+"), "Invalid Jira project or work type");
        checkArgument(!title.isBlank() && title.length() <= 255, "Jira titles must contain 1–255 characters");
        String siteUrl = connections.site(connectionId, cloudId).url();
        JsonNode created = write(connectionId, cloudId, "/rest/api/3/issue", "POST", ImmutableMap.of("fields", ImmutableMap.of(
                "project", ImmutableMap.of("key", project), "issuetype", ImmutableMap.of("id", type),
                "summary", title, "description", JiraMapping.document(body))));
        String id = created.path("id").asText();
        String key = created.path("key").asText();
        checkArgument(id.matches("[0-9]+") && key.matches(KEY), "Jira creation returned no ticket identity; check Jira before trying again");
        // Retain the successful response without making another network request that could lose its receipt.
        return new JiraIssueSource(connectionId, cloudId, id, key, siteUrl + "/browse/" + key, title, body, Instant.now());
    }

    @Override
    public List<JiraDtos.LinkType> linkTypes(String connectionId, String cloudId)
    {
        return JiraMapping.linkTypes(get(connectionId, cloudId, "/rest/api/3/issueLinkType"));
    }

    /** {@code outward} reads this ticket with the type's outward description, as in "this ticket blocks ENG-7". */
    @Override
    public JiraDtos.Detail link(String connectionId, String cloudId, String issueId, String typeId, boolean outward, String key)
    {
        checkArgument(typeId != null && typeId.matches("[0-9]+"), "Invalid link type");
        checkArgument(key != null && key.matches(KEY), "Invalid Jira issue key");
        return JiraIssueLocks.withLock(cloudId, issueId, () -> {
            checkArgument(!issue(connectionId, cloudId, issueId).key().equals(key), "A ticket cannot be linked to itself");
            Map<String, String> self = ImmutableMap.of("id", issueId);
            Map<String, String> other = ImmutableMap.of("key", key);
            // Jira reads a created link's inwardIssue with the outward description: inward A, outward B and Blocks mean "A blocks B".
            write(connectionId, cloudId, "/rest/api/3/issueLink", "POST", ImmutableMap.of("type", ImmutableMap.of("id", typeId),
                    "inwardIssue", outward ? self : other, "outwardIssue", outward ? other : self));
            return afterWrite(connectionId, cloudId, issueId, RecentReason.EDITED);
        });
    }

    @Override
    public JiraDtos.Detail update(String connectionId, String cloudId, String issueId, Instant expected, Map<String, Object> fields)
    {
        return JiraIssueLocks.withLock(cloudId, issueId, () -> {
            JsonNode editable = unchangedWhile(connectionId, cloudId, issueId, expected, issuePath(issueId) + "/editmeta").path("fields");
            checkArgument(!fields.isEmpty(), "Nothing to change");
            Map<String, JiraDtos.Field> allowed = JiraMapping.fields(editable).stream().collect(toImmutableMap(JiraDtos.Field::id, field -> field));
            Map<String, Object> values = new LinkedHashMap<>();
            fields.forEach((id, value) -> values.put(id, edited(Optional.ofNullable(allowed.get(id))
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Field is not editable: " + id)), editable.path(id).path("schema"), value)));
            write(connectionId, cloudId, issuePath(issueId), "PUT", ImmutableMap.of("fields", values));
            return afterWrite(connectionId, cloudId, issueId, RecentReason.EDITED);
        });
    }

    @Override
    public JiraDtos.Detail transition(String connectionId, String cloudId, String issueId, Instant expected, String transitionId, Map<String, Object> fields)
    {
        return transition(connectionId, cloudId, issueId, expected, transitionId, fields, _ -> {});
    }

    @Override
    public JiraDtos.Detail transition(String connectionId, String cloudId, String issueId, Instant expected, String transitionId, Map<String, Object> fields,
            Consumer<List<JiraDtos.Transition>> beforeWrite)
    {
        requireNonNull(beforeWrite, "beforeWrite is null");
        return JiraIssueLocks.withLock(cloudId, issueId, () -> {
            List<JiraDtos.Transition> workflow = JiraMapping.transitions(unchangedWhile(connectionId, cloudId, issueId, expected,
                    issuePath(issueId) + "/transitions?expand=transitions.fields"));
            JiraDtos.Transition transition = workflow.stream().filter(item -> item.id().equals(transitionId)).findFirst()
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT, "This transition is no longer available. Refresh the ticket."));
            Map<String, Object> values = fieldValues(fields, transition.fields(), true);
            connections.request(connectionId, cloudId, issuePath(issueId) + "/transitions", "POST",
                    Optional.of(ImmutableMap.of("transition", ImmutableMap.of("id", transitionId), "fields", values)), () -> beforeWrite.accept(workflow));
            return afterWrite(connectionId, cloudId, issueId, RecentReason.EDITED);
        });
    }

    @Override
    public JiraDtos.Detail move(String connectionId, String cloudId, String issueId, Instant expected, Optional<Long> sprintId)
    {
        return JiraIssueLocks.withLock(cloudId, issueId, () -> {
            requireUnchanged(expected, get(connectionId, cloudId, updatePath(issueId)));
            checkArgument(sprintId.map(id -> id > 0).orElse(true), "Invalid sprint id");
            String path = sprintId.map(id -> "/rest/agile/1.0/sprint/" + id + "/issue").orElse("/rest/agile/1.0/backlog/issue");
            write(connectionId, cloudId, path, "POST", ImmutableMap.of("issues", ImmutableList.of(issueId)));
            return afterWrite(connectionId, cloudId, issueId, RecentReason.EDITED);
        });
    }

    @Override
    public JiraDtos.Detail comment(String connectionId, String cloudId, String issueId, String body, Map<String, String> mentions, String operationId, Optional<String> parentId,
            Runnable beforeWrite)
    {
        requireNonNull(beforeWrite, "beforeWrite is null");
        checkArgument(body != null && !body.isBlank() && body.length() <= 32000, "Comment must contain 1–32000 characters");
        checkMentions(mentions);
        checkArgument(operationId != null && operationId.matches("[A-Za-z0-9_-]{16,128}"), "Invalid comment operation id");
        checkArgument(parentId.map(id -> id.matches("[0-9]+")).orElse(true), "Invalid parent comment id");
        return JiraIssueLocks.withLock(cloudId, issueId, () -> {
            String key = "comment." + segment(cloudId) + "." + segment(issueId) + "." + operationId;
            Optional<CommentAttempt> previous = cache.read(key, CommentAttempt.class);
            if (previous.isPresent()) {
                checkArgument(previous.get().body().equals(body), "This comment operation belongs to a different message");
                if (!previous.get().completed()) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT,
                            "The previous send has an unknown result. Refresh comments and check Jira before composing another message.");
                }
                return afterWrite(connectionId, cloudId, issueId, RecentReason.COMMENTED);
            }
            issue(connectionId, cloudId, issueId);
            connections.site(connectionId, cloudId);
            ImmutableMap.Builder<String, Object> request = ImmutableMap.<String, Object>builder().put("body", JiraMapping.document(body, mentions));
            // Jira's published schema has no reply field; its own replies carry the parentId it returns on reads.
            parentId.ifPresent(id -> request.put("parentId", id));
            JsonNode created;
            try {
                created = connections.request(connectionId, cloudId, issuePath(issueId) + "/comment", "POST", Optional.of(request.buildOrThrow()), () -> {
                    beforeWrite.run();
                    // Persist only authorized sends, before a timeout or process exit can leave the result unknown.
                    cache.write(key, new CommentAttempt(body, false));
                });
            }
            catch (ResponseStatusException failure) {
                // Explicit rejections allow another Send; transport failures must retain duplicate protection.
                switch (failure.getStatusCode().value()) {
                    case 401, 403, 404, 409, 422, 429 -> cache.delete(key);
                    default -> {}
                }
                throw failure;
            }
            cache.write(key, new CommentAttempt(body, true));
            JiraDtos.Detail detail = afterWrite(connectionId, cloudId, issueId, RecentReason.COMMENTED);
            context.wroteOnJira(detail.issue(), created.path("id").asText(operationId), body);
            if (parentId.isPresent() && !parentId.equals(JiraMapping.text(created, "parentId"))) {
                return detail.toBuilder().error(Optional.of("Jira saved your reply as a new comment instead of a reply.")).build();
            }
            return detail;
        });
    }

    @Override
    public JiraDtos.Detail editComment(String connectionId, String cloudId, String issueId, String commentId, String body, Map<String, String> mentions, String expectedUpdated)
    {
        checkArgument(body != null && !body.isBlank() && body.length() <= 32000, "Comment must contain 1–32000 characters");
        checkMentions(mentions);
        checkArgument(commentId != null && commentId.matches("[0-9]+"), "Invalid comment id");
        checkArgument(expectedUpdated != null, "expectedUpdated is required");
        return JiraIssueLocks.withLock(cloudId, issueId, () -> {
            String path = issuePath(issueId) + "/comment/" + segment(commentId);
            JsonNode current = get(connectionId, cloudId, path);
            if (!JiraMapping.mine(connections.get(connectionId).account().map(JiraDtos.Account::accountId), current)) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only your own comments can be edited.");
            }
            if (!current.path("updated").asText().equals(expectedUpdated)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "This comment changed in Jira. Refresh the ticket before editing it.");
            }
            if (JiraMapping.editableText(current).isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "This comment has formatting Shifting cannot edit. Edit it in Jira.");
            }
            write(connectionId, cloudId, path, "PUT", ImmutableMap.of("body",
                    JiraMapping.document(body, ImmutableMap.<String, String>builder().putAll(JiraMapping.mentions(current)).putAll(mentions).buildKeepingLast())));
            JiraDtos.Detail detail = afterWrite(connectionId, cloudId, issueId, RecentReason.COMMENTED);
            context.wroteOnJira(detail.issue(), commentId, body);
            return detail;
        });
    }

    /** People picked in the composer, as their `@Name` text and Jira account id. */
    private static void checkMentions(Map<String, String> mentions)
    {
        mentions.forEach((name, accountId) -> checkArgument(name.matches("@[^\\r\\n]{1,255}") && accountId.matches("[A-Za-z0-9:_-]{1,128}"), "Invalid mention"));
    }

    /** Read ticket snapshots directly: a board refresh or the saved-scope limit must not hide assigned work. */
    @Override
    public List<JiraIssue> cachedIssues()
    {
        return cachedIssues(cache.keys(), key -> true, issue -> true);
    }

    @Override
    public List<JiraIssue> cachedIssues(String connectionId, String cloudId)
    {
        if (connections.list().stream().noneMatch(connection -> connection.id().equals(connectionId))) {
            return ImmutableList.of();
        }
        String prefix = siteKey(connectionId, cloudId) + ".issue.";
        return cachedIssues(cache.keys(), key -> key.group().startsWith(prefix), issue -> issue.connectionId().equals(connectionId) && issue.cloudId().equals(cloudId));
    }

    @Override
    public List<JiraIssue> cachedIssues(Set<TicketId> tickets)
    {
        if (tickets.isEmpty()) {
            return ImmutableList.of();
        }
        // For several aliases retain the catalog's original cache order, including ties across credentials.
        TicketId first = tickets.iterator().next();
        List<String> keys = tickets.size() == 1 ? cache.keys("." + first.cloudId() + ".issue." + first.issueId()) : cache.keys();
        return cachedIssues(keys, key -> tickets.contains(new TicketId(key.group(1), key.group(2))), issue -> true);
    }

    @Override
    public List<JiraIssue> searchableCachedIssues()
    {
        Set<String> savedConnections = connections.list().stream().map(JiraDtos.Connection::id).collect(toImmutableSet());
        return cachedIssues(cache.keys(), key -> true, issue -> savedConnections.contains(issue.connectionId()));
    }

    @Override
    public List<JiraIssue> cachedIssuesWithKey(String key)
    {
        Set<String> savedConnections = connections.list().stream().map(JiraDtos.Connection::id).collect(toImmutableSet());
        // A ticket that was moved keeps its row and has another key now.
        return cachedIssues(ImmutableList.copyOf(rows.get().getOrDefault(key, ImmutableSet.of())), _ -> true,
                issue -> issue.key().equals(key) && savedConnections.contains(issue.connectionId()));
    }

    @Override
    public List<JiraIssue> cachedIssuesHolding(List<String> parts, Predicate<JiraIssue> wanted)
    {
        Set<String> savedConnections = connections.list().stream().map(JiraDtos.Connection::id).collect(toImmutableSet());
        // A title and an address stand there as they are. In a text, which is Markdown inside JSON, DEMO-9 stands as DEMO\\-9.
        List<String> escaped = parts.stream().map(part -> JiraText.escape(part).replace("\\", "\\\\")).collect(toImmutableList());
        List<String> rows = Stream.of(parts, escaped).distinct().flatMap(each -> cache.keysHolding("*.issue.*[0-9]", each).stream()).distinct().collect(toImmutableList());
        return cachedIssues(rows, _ -> true, issue -> savedConnections.contains(issue.connectionId()) && wanted.test(issue));
    }

    @Override
    public Set<String> projects()
    {
        return rows.get().keySet().stream().map(DefaultJiraClient::project).collect(toImmutableSet());
    }

    @Override
    public Set<String> projects(String connectionId, String cloudId)
    {
        String site = siteKey(connectionId, cloudId) + ".issue.";
        return rows.get().entrySet().stream().filter(saved -> saved.getValue().stream().anyMatch(row -> row.startsWith(site))).map(saved -> project(saved.getKey()))
                .collect(toImmutableSet());
    }

    private Map<String, Set<String>> savedRows()
    {
        Map<String, Set<String>> saved = new ConcurrentHashMap<>();
        cache.keys().stream().filter(row -> ISSUE_CACHE_KEY.matcher(row).matches()).forEach(row -> cache.read(row, JiraIssue.class).ifPresent(issue -> add(saved, issue, row)));
        return saved;
    }

    private static void add(Map<String, Set<String>> rows, JiraIssue issue, String row)
    {
        rows.computeIfAbsent(issue.key(), _ -> ConcurrentHashMap.newKeySet()).add(row);
    }

    private static String project(String key)
    {
        return key.substring(0, key.lastIndexOf('-'));
    }

    private List<JiraIssue> cachedIssues(List<String> keys, Predicate<Matcher> includeKey, Predicate<JiraIssue> included)
    {
        Map<String, JiraIssue> result = new LinkedHashMap<>();
        for (String key : keys) {
            Matcher match = ISSUE_CACHE_KEY.matcher(key);
            if (match.matches() && includeKey.test(match)) {
                cache.read(key, JiraIssue.class).filter(included).map(this::metadata)
                        .ifPresent(issue -> result.merge(issue.cloudId() + ":" + issue.id(), issue,
                                (left, right) -> right.updatedAt().isAfter(left.updatedAt()) ? right : left));
            }
        }
        return ImmutableList.copyOf(result.values());
    }

    /** The watched sites' tickets assigned to the connected account, not those it only co-owns. */
    @Override
    public List<JiraIssue> attention()
    {
        Map<String, JiraIssue> result = new LinkedHashMap<>();
        Map<String, String> accounts = connections.list().stream().filter(connection -> connection.state().equals("connected") && connection.account().isPresent())
                .collect(toImmutableMap(JiraDtos.Connection::id, connection -> connection.account().orElseThrow().accountId()));
        for (Scope scope : watched()) {
            Optional<String> account = Optional.ofNullable(accounts.get(scope.connectionId()));
            if (account.isEmpty()) {
                continue;
            }
            page(scope).issues().stream().filter(issue -> issue.assignee().map(JiraDtos.Person::accountId).equals(account))
                    .forEach(issue -> result.put(issue.cloudId() + ":" + issue.id(), issue));
        }
        return ImmutableList.copyOf(result.values());
    }

    @Override
    public void refreshWatched()
    {
        List<String> connected = connections.list().stream().filter(connection -> connection.state().equals("connected")).map(JiraDtos.Connection::id).collect(toImmutableList());
        for (Scope scope : watched()) {
            if (!connected.contains(scope.connectionId())) {
                continue;
            }
            try {
                refreshWatchedScope(scope);
            }
            catch (RuntimeException failure) {
                JiraDtos.IssuePage previous = page(scope);
                cache.write(scope.key(), new JiraDtos.IssuePage(previous.issues(), previous.fetchedAt(),
                        Optional.of(reason(failure)), previous.nextPageToken(), previous.sprints(), previous.teams()));
            }
        }
        readNewComments();
    }

    /**
     * Reads the newest comment of each ticket in Needs attention whose refresh moved its update time
     * without changing anything Shifting saves, so a comment becomes the ticket's latest activity.
     */
    private void readNewComments()
    {
        Map<String, Instant> unexplained = activity.takeUnexplained();
        if (unexplained.isEmpty()) {
            return;
        }
        for (JiraIssue issue : attention()) {
            Instant since = unexplained.get(JiraActivityLog.key(issue));
            if (since == null) {
                continue;
            }
            try {
                JsonNode page = get(issue.connectionId(), issue.cloudId(), query(issuePath(issue.id()) + "/comment", ImmutableMap.of("orderBy", "-created", "maxResults", 1)));
                String siteUrl = connections.site(issue.connectionId(), issue.cloudId()).url();
                // A card keeps only who commented and what they said, so whether the viewer may edit it does not matter.
                nodes(page.path("comments")).stream().findFirst().map(comment -> JiraMapping.comment(siteUrl, Optional.empty(), comment))
                        .ifPresent(comment -> activity.commented(issue, comment, since));
            }
            catch (RuntimeException ignored) {
                // The ticket's next change asks again.
            }
        }
    }

    private JiraDtos.Detail afterWrite(String connectionId, String cloudId, String issueId, RecentReason reason)
    {
        JiraDtos.Detail result;
        try {
            result = refreshDetail(connectionId, cloudId, issueId);
        }
        catch (RuntimeException ignored) {
            JiraDtos.Detail saved = detail(connectionId, cloudId, issueId, false);
            result = saved.toBuilder().transitions(ImmutableList.of()).editableFields(ImmutableList.of())
                    .error(Optional.of("Saved to Jira, but refreshing failed. Refresh before making another change.")).build();
        }
        context.jiraAction(result.issue(), reason, 0);
        return result;
    }

    /** What a change needs to know from {@code path}, read while making sure nobody changed the ticket since the user saw it. */
    private JsonNode unchangedWhile(String connectionId, String cloudId, String issueId, Instant expected, String path)
    {
        FutureTask<JsonNode> read = new FutureTask<>(() -> get(connectionId, cloudId, path));
        try {
            reads.execute(read);
            requireUnchanged(expected, get(connectionId, cloudId, updatePath(issueId)));
            return join(read);
        }
        finally {
            read.cancel(true);
        }
    }

    private static String updatePath(String issueId)
    {
        return query(issuePath(issueId), ImmutableMap.of("fields", "updated"));
    }

    private static void requireUnchanged(Instant expected, JsonNode ticket)
    {
        if (!JiraMapping.instant(ticket.path("fields").path("updated").asText()).equals(requireNonNull(expected, "expectedUpdatedAt is required"))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This ticket changed in Jira. Refresh it before editing.");
        }
    }

    /** A field's new value as Jira takes it: people, choices and labels come as their ids, and nothing clears the field. */
    private static Object edited(JiraDtos.Field field, JsonNode schema, Object value)
    {
        JiraDtos.Control control = field.id().equals("summary") ? JiraDtos.Control.TEXT : JiraMapping.control(field.id(), schema).orElse(JiraDtos.Control.JIRA);
        List<?> several = value instanceof List<?> items ? items : ImmutableList.of();
        checkArgument(several.stream().allMatch(String.class::isInstance), "Unsupported field value");
        if (value == null || value.equals("") || value instanceof List && several.isEmpty()) {
            if (field.required()) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Required field: " + field.name());
            }
            return switch (control) {
                case PEOPLE, CHOICES, LABELS -> ImmutableList.of();
                default -> null;
            };
        }
        String text = value instanceof String || value instanceof Number ? value.toString() : "";
        checkArgument(switch (control) {
            case PEOPLE, CHOICES, LABELS -> value instanceof List;
            case PERSON, CHOICE, NUMBER, DATE, TEXT, TICKET -> !text.isEmpty();
            case SPRINT, JIRA -> false;
        }, "%s can't be changed here", field.name());
        return switch (control) {
            case PERSON -> ImmutableMap.of("accountId", text);
            case PEOPLE -> several.stream().map(id -> ImmutableMap.of("accountId", id)).collect(toImmutableList());
            case CHOICE -> ImmutableMap.of("id", choice(field, text));
            case CHOICES -> several.stream().map(id -> ImmutableMap.of("id", choice(field, (String) id))).collect(toImmutableList());
            case LABELS -> {
                checkArgument(several.stream().noneMatch(label -> ((String) label).isBlank() || ((String) label).chars().anyMatch(Character::isWhitespace)),
                        "A Jira label holds no spaces");
                yield ImmutableList.copyOf(several);
            }
            case NUMBER -> new BigDecimal(text);
            case TICKET -> {
                checkArgument(text.matches(KEY), "Invalid Jira issue key");
                yield ImmutableMap.of("key", text);
            }
            case DATE, TEXT, SPRINT, JIRA -> text;
        };
    }

    private static String choice(JiraDtos.Field field, String id)
    {
        checkArgument(field.allowedValues().stream().anyMatch(choice -> choice.id().equals(id)), "Invalid field choice");
        return id;
    }

    private static Map<String, Object> fieldValues(Map<String, Object> values, List<JiraDtos.Field> allowed, boolean requireFields)
    {
        Map<String, Object> result = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : values.entrySet()) {
            JiraDtos.Field field = allowed.stream().filter(item -> item.id().equals(entry.getKey())).findFirst()
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Field is not editable: " + entry.getKey()));
            Object value = entry.getValue();
            checkArgument(value == null || value instanceof String || value instanceof Number
                    || (value instanceof List<?> items && items.stream().allMatch(String.class::isInstance)),
                    "Unsupported field value");
            if (value == null && field.required()) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Required field: " + field.name());
            }
            if (entry.getKey().equals("assignee") && value instanceof String accountId) {
                value = ImmutableMap.of("accountId", accountId);
            }
            else if (value instanceof String id && !field.allowedValues().isEmpty()) {
                checkArgument(field.allowedValues().stream().anyMatch(choice -> choice.id().equals(id)), "Invalid field choice");
                value = ImmutableMap.of("id", id);
            }
            if (field.schemaType().equals("number") && value instanceof String number) {
                value = new BigDecimal(number);
            }
            result.put(entry.getKey(), value);
        }
        if (requireFields) {
            for (JiraDtos.Field field : allowed) {
                if (field.required() && (!result.containsKey(field.id()) || result.get(field.id()) == null || result.get(field.id()).equals(""))) {
                    throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Required field: " + field.name());
                }
            }
        }
        return result;
    }

    private <T> List<T> paged(String connectionId, String cloudId, String path, String field, Map<String, Object> parameters, Function<JsonNode, T> decode)
    {
        PageItems<T> page = pageItems(connectionId, cloudId, path, field, parameters, decode);
        if (page.partial()) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "This Jira collection exceeds the supported page limit. Open it in Jira.");
        }
        return page.items();
    }

    private <T> PageItems<T> pageItems(String connectionId, String cloudId, String path, String field, Map<String, Object> parameters, Function<JsonNode, T> decode)
    {
        List<T> result = new ArrayList<>();
        for (int page = 0; page < MAX_PAGES; page++) {
            Map<String, Object> params = new LinkedHashMap<>(parameters);
            params.put("startAt", result.size());
            params.put("maxResults", 100);
            JsonNode response = get(connectionId, cloudId, query(path, params));
            Page<T> decoded = Page.read(response, field, decode);
            result.addAll(decoded.items());
            if (decoded.items().isEmpty() || decoded.isLast().orElse(false) || result.size() >= decoded.total().orElse(Integer.MAX_VALUE)) {
                return new PageItems<>(result, false);
            }
        }
        return new PageItems<>(result, true);
    }

    /** Rethrows a read's own failure, so a Jira status still reaches the client and the editing fallback. */
    private static <T> T join(Future<T> read)
    {
        try {
            return read.get();
        }
        catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Jira request was interrupted.");
        }
        catch (ExecutionException e) {
            throwIfUnchecked(e.getCause());
            throw new IllegalStateException("Jira request failed", e.getCause());
        }
    }

    private JiraIssue saveIssue(JiraIssue incoming, boolean includeComments, boolean summary)
    {
        return JiraIssueLocks.withLock(incoming.cloudId(), incoming.id(), () -> {
            String key = issueKey(incoming.connectionId(), incoming.cloudId(), incoming.id());
            Optional<JiraIssue> previous = cache.read(key, JiraIssue.class);
            if (previous.isPresent() && previous.get().updatedAt().isAfter(incoming.updatedAt())) {
                return metadata(previous.get());
            }
            JiraIssue saved = incoming;
            if (!includeComments && previous.isPresent()) {
                saved = incoming.withComments(previous.get().comments(), previous.get().commentsTruncated());
                if (summary && previous.get().updatedAt().equals(incoming.updatedAt()) && previous.get().hasChildren()) {
                    saved = saved.withChildren(true);
                }
            }
            activity.observe(previous, saved, includeComments);
            // The first read of a ticket's comments does not tell when they came.
            if (includeComments && previous.isPresent() && cache.read(key + ".detail", JsonNode.class).isPresent()) {
                arrivals.keep(previous.get(), saved, Instant.now());
            }
            cache.write(key, saved);
            add(rows.get(), saved, key);
            return metadata(saved);
        });
    }

    private JiraIssue metadata(JiraIssue issue)
    {
        return context.metadata(issue);
    }

    private JiraDtos.IssuePage page(Scope scope)
    {
        JiraDtos.IssuePage page = cache.read(scope.key(), JiraDtos.IssuePage.class).orElseGet(() -> new JiraDtos.IssuePage(ImmutableList.of(), Optional.empty(),
                Optional.empty(), Optional.empty()));
        // Until Jira answered for a workspace's whole list, that is what is saved of its tickets.
        boolean unread = page.fetchedAt().isEmpty() && scope.workspaceId().isPresent() && scope.query().equals(JiraQuery.EVERYTHING);
        List<JiraIssue> issues = (unread ? tickets(scope) : page.issues()).stream().map(item -> issue(item.connectionId(), item.cloudId(), item.id())).filter(scope::holds)
                .filter(issue -> !scope.query().completed() || "done".equals(issue.status().category())).collect(toImmutableList());
        return new JiraDtos.IssuePage(issues, page.fetchedAt(), page.error(), page.nextPageToken(), page.sprints(), page.teams());
    }

    /**
     * A site the user listed tickets of has all of their own tickets read on schedule from then on: Home and My work show those, whatever list is
     * open. Other lists are read while they are open.
     */
    private void watch(String connectionId, String cloudId)
    {
        Scope mine = new Scope(connectionId, cloudId, JiraQuery.ALL_MINE);
        synchronized (this) {
            if (watched().contains(mine)) {
                return;
            }
            cache.write(WATCHED_KEY, ImmutableList.<Scope>builder().addAll(watched()).add(mine).build());
        }
        reads.execute(() -> refreshScope(mine, Optional.empty()));
    }

    private List<Scope> watched()
    {
        return cache.read(WATCHED_KEY, Scope[].class).map(ImmutableList::copyOf)
                // Releases up to 0.6.8 saved each list the user opened instead; those name the same sites.
                .orElseGet(() -> cache.read("scopes", JsonNode[].class).stream().flatMap(Stream::of)
                        .map(list -> new Scope(list.path("connectionId").asText(), list.path("cloudId").asText(), JiraQuery.ALL_MINE)).distinct().collect(toImmutableList()));
    }

    private JsonNode get(String connectionId, String cloudId, String path)
    {
        return connections.request(connectionId, cloudId, path, "GET", Optional.empty());
    }

    private JsonNode write(String connectionId, String cloudId, String path, String method, Object body)
    {
        return connections.request(connectionId, cloudId, path, method, Optional.of(body));
    }

    private static String query(String path, Map<String, Object> parameters)
    {
        UriComponentsBuilder builder = UriComponentsBuilder.fromPath(path);
        parameters.forEach((name, value) -> builder.queryParam(name, "{" + name + "}"));
        // Tokens can contain reserved characters such as '+', which must remain literal query values.
        return builder.encode().buildAndExpand(parameters).toUriString();
    }

    private static String issuePath(String issueId)
    {
        return "/rest/api/3/issue/" + segment(issueId);
    }

    private static String siteKey(String connectionId, String cloudId)
    {
        return segment(connectionId) + "." + segment(cloudId);
    }

    private static String issueKey(String connectionId, String cloudId, String issueId)
    {
        return siteKey(connectionId, cloudId) + ".issue." + segment(issueId);
    }

    /** One list of a site: of everything there, or of the tickets that belong to {@code workspaceId} alone. */
    private record Scope(String connectionId, String cloudId, JiraQuery query, Optional<String> workspaceId)
    {
        Scope(String connectionId, String cloudId, JiraQuery query)
        {
            this(connectionId, cloudId, query, Optional.empty());
        }

        String key()
        {
            return siteKey(connectionId, cloudId) + workspaceId.map(id -> ".workspace." + segment(id)).orElse("") + ".list." + stableId(query.toString());
        }

        /** A ticket that was given to another workspace has left this list. */
        boolean holds(JiraIssue issue)
        {
            return workspaceId.map(id -> issue.workspace().filter(workspace -> workspace.id().equals(id)).isPresent()).orElse(true);
        }
    }

    private record PageItems<T>(List<T> items, boolean partial)
    {
        private PageItems
        {
            items = ImmutableList.copyOf(items);
        }
    }

    private record Page<T>(List<T> items, Optional<Boolean> isLast, Optional<Integer> total)
    {
        private Page
        {
            items = ImmutableList.copyOf(items);
            requireNonNull(isLast, "isLast is null");
            requireNonNull(total, "total is null");
            total.ifPresent(value -> checkArgument(value >= 0, "total is negative"));
        }

        static <T> Page<T> read(JsonNode response, String field, Function<JsonNode, T> decode)
        {
            try {
                checkArgument(response.isObject() && response.path(field).isArray(), "%s must be an array", field);
                Optional<JsonNode> last = Optional.ofNullable(response.get("isLast"));
                last.ifPresent(value -> checkArgument(value.isBoolean(), "isLast must be a boolean"));
                Optional<JsonNode> total = Optional.ofNullable(response.get("total"));
                total.ifPresent(value -> checkArgument(value.isIntegralNumber() && value.canConvertToInt(), "total must be an integer"));
                ImmutableList.Builder<T> items = ImmutableList.builder();
                for (JsonNode item : response.get(field)) {
                    checkArgument(item.isObject(), "%s must contain objects", field);
                    items.add(decode.apply(item));
                }
                return new Page<>(items.build(), last.map(JsonNode::booleanValue), total.map(JsonNode::intValue));
            }
            catch (IllegalArgumentException | NullPointerException failure) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira returned an invalid " + field + " page", failure);
            }
        }
    }

    private record CommentAttempt(String body, boolean completed) {}
}
