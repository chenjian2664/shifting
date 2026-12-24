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
package io.github.shiftinglabs.shifting.app.composer;

import com.google.common.base.CharMatcher;
import com.google.common.base.Splitter;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ActivityState;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.domain.IssueFilter;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestPage;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.ellipsize;
import static java.util.Objects.requireNonNull;

/**
 * The pull requests, issues, Jira tickets and work items a composer's pr:, issue:, jira: and work: lists offer, the same and the user's
 * tasks for the app's search, and what a task's agent is told about the ones a message picked or links. Everything is read from what
 * Shifting stores, except a linked Jira ticket it has not saved yet.
 */
@Service
public class ComposerItems
{
    /** A pick as the composer writes it: its label, then its ref. */
    private static final Pattern PICKED = Pattern.compile("\\[([^\\]\\n]+)\\]\\(((?:pr|issue|jira|work):[^)\\s]+)\\)");
    /** A Jira ticket's browser address: its site's host, then its key. */
    private static final Pattern TICKET_LINK = Pattern.compile("https://([^/\\s]+)/browse/([A-Za-z][A-Za-z0-9_]*-[1-9][0-9]*)\\b");
    /** The tool name a linked ticket's read from Jira shows under in the turn. */
    public static final String JIRA_READ = "Jira";
    private static final int LIMIT = 30;
    private static final int PULL_REQUESTS = 500;
    /** How many of a repository's newest pull requests are looked through for the start of a number. */
    private static final int NUMBERED = 100;
    // ponytail: an archived task takes up a place here too; a query for the others once a repository has this many.
    private static final int TASKS = 500;
    private static final Splitter WORDS = Splitter.on(CharMatcher.whitespace()).omitEmptyStrings();
    private static final int DESCRIPTION = 2000;

    private final WorkspaceStore workspaces;
    private final WorkspaceHostingService hosting;
    private final PullRequestStore pullRequests;
    private final PrDetailStore details;
    private final RepositoryIssueStore issues;
    private final JiraService jira;
    private final WorkItemStore workItems;
    private final AgentTaskStore tasks;

    public ComposerItems(WorkspaceStore workspaces, WorkspaceHostingService hosting, PullRequestStore pullRequests, PrDetailStore details, RepositoryIssueStore issues,
            JiraService jira, WorkItemStore workItems, AgentTaskStore tasks)
    {
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.hosting = requireNonNull(hosting, "hosting is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.details = requireNonNull(details, "details is null");
        this.issues = requireNonNull(issues, "issues is null");
        this.jira = requireNonNull(jira, "jira is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
    }

    public enum Kind
    {
        PR,
        ISSUE,
        JIRA,
        WORK,
        /** The user's own tasks that are not archived. A composer offers none; the app's search does. */
        TASK
    }

    /**
     * Up to thirty items of one kind whose title holds every word of the search, in any order and ignoring case, or whose number it names;
     * the item the search numbers exactly leads, then the newest. With a workspace, only that repository's items, and the Jira tickets linked
     * to it when any are.
     */
    public List<ComposerItem> search(Kind kind, String search, Optional<String> workspaceId)
    {
        requireNonNull(kind, "kind is null");
        requireNonNull(search, "search is null");
        checkArgument(search.length() <= 200, "search must be at most 200 characters");
        List<String> words = WORDS.splitToList(search.toLowerCase(Locale.ROOT));
        List<Workspace> scope = workspaceId.<List<Workspace>>map(id -> ImmutableList.of(workspace(id))).orElseGet(workspaces::findAll);
        // Two reads, or two workspaces on one repository, can find the same item.
        Map<String, ComposerItem> found = new LinkedHashMap<>();
        Consumer<ComposerItem> add = item -> found.putIfAbsent(item.ref(), item);
        switch (kind) {
            case PR -> scope.forEach(workspace -> pullRequests(workspace, words, add));
            case ISSUE -> scope.forEach(workspace -> issues(workspace, words, add));
            case JIRA -> {
                List<JiraIssue> tickets = jira.searchableCachedIssues();
                List<JiraIssue> linked = workspaceId.<List<JiraIssue>>map(id -> tickets.stream()
                        .filter(ticket -> ticket.workspace().filter(link -> link.id().equals(id)).isPresent()).collect(toImmutableList())).orElse(tickets);
                (linked.isEmpty() ? tickets : linked).stream()
                        .filter(ticket -> matches(words, ticket.title(), ticket.key()))
                        .forEach(ticket -> add.accept(new ComposerItem(AgendaRefs.jira(ticket.cloudId(), ticket.id()), ticket.title(), Optional.of(ticket.key()),
                                project(ticket.key()), ticket.updatedAt(), Optional.empty(), ticket.workspace().map(link -> link.id()), Optional.of(ticket.url()))));
            }
            case WORK -> scope.forEach(workspace -> workItems.list(workspace.id()).stream()
                    .filter(item -> matches(words, item.title(), ""))
                    .forEach(item -> add.accept(new ComposerItem(AgendaRefs.work(item.id()), item.title(), Optional.empty(), workspace.monitoredRepository().fullName(),
                            item.updatedAt(), Optional.empty(), Optional.of(workspace.id()), Optional.empty()))));
            case TASK -> scope.forEach(workspace -> tasks.listRecentInteractive(workspace.id(), TASKS).stream()
                    .filter(task -> task.archivedAt().isEmpty() && matches(words, task.title(), ""))
                    .forEach(task -> add.accept(new ComposerItem(AgendaRefs.task(task.id().toString()), task.title(), Optional.empty(),
                            workspace.monitoredRepository().fullName(), task.updatedAt(), Optional.empty(), Optional.of(workspace.id()), Optional.empty()))));
        }
        String number = withoutHash(search.strip());
        return found.values().stream()
                .sorted(Comparator.comparing((ComposerItem item) -> !item.number().map(value -> withoutHash(value).equalsIgnoreCase(number)).orElse(false))
                        .thenComparing(ComposerItem::at, Comparator.reverseOrder()))
                .limit(LIMIT)
                .collect(toImmutableList());
    }

    private Workspace workspace(String id)
    {
        return workspaces.findById(id).orElseThrow(() -> new IllegalArgumentException("Unknown workspace " + id));
    }

    /** The message as it reads, each pick as its label. */
    public static String shown(String message)
    {
        return PICKED.matcher(message).replaceAll(match -> Matcher.quoteReplacement(match.group(1)));
    }

    /** The refs of the items a message picked, in order, each once. */
    public static List<String> picked(String message)
    {
        Set<String> refs = new LinkedHashSet<>();
        Matcher matcher = PICKED.matcher(message);
        while (matcher.find()) {
            refs.add(matcher.group(2));
        }
        return ImmutableList.copyOf(refs);
    }

    /**
     * The message with what Shifting has stored for each item it picked, and each Jira ticket it links by address: title, link and
     * description. The agent cannot read Jira tickets or work items itself, and the user's message keeps only their labels. A message that
     * names none, or only items no longer stored, is returned as it is. {@code reading} hears each linked ticket read from Jira now, by its
     * step's item id, as a {@link #JIRA_READ} step that starts and then ends.
     */
    public String describe(String message, BiConsumer<String, AgentEventPayload.ToolActivity> reading)
    {
        // Browser evidence and assistant notes cannot select another ticket or trigger a remote read.
        String words = SentWords.of(message);
        Set<String> refs = new LinkedHashSet<>(picked(words));
        refs.addAll(linkedTickets(words, reading));
        List<String> described = refs.stream().map(this::described).flatMap(Optional::stream).collect(toImmutableList());
        if (described.isEmpty()) {
            return message;
        }
        return message + "\n\nThe items the message names, as Shifting has them stored:\n\n" + String.join("\n\n", described);
    }

    /**
     * The refs of the Jira tickets a message links. Pasting a link already saves its ticket; one typed, or sent before that read finished,
     * is read now and the turn waits for it. A ticket on a site no connected account has stays a bare link, without a step.
     */
    private List<String> linkedTickets(String message, BiConsumer<String, AgentEventPayload.ToolActivity> reading)
    {
        List<TicketLink> links = TICKET_LINK.matcher(message).results()
                .map(link -> new TicketLink(link.group(1).toLowerCase(Locale.ROOT), link.group(2).toUpperCase(Locale.ROOT))).distinct().collect(toImmutableList());
        if (links.isEmpty()) {
            return ImmutableList.of();
        }
        // ponytail: scans every cached ticket, only for a message that links one; a key index in the cache if that ever shows in Send timing.
        List<JiraIssue> cached = jira.searchableCachedIssues();
        return links.stream()
                .flatMap(link -> cached.stream().filter(link::names).findFirst().or(() -> read(link, reading)).stream())
                .map(ticket -> AgendaRefs.jira(ticket.cloudId(), ticket.id()))
                .collect(toImmutableList());
    }

    /**
     * The ticket as a connected account with its site reads it now; the read saves it like any other. Each Jira request has its own timeout,
     * which bounds the wait.
     */
    private Optional<JiraIssue> read(TicketLink link, BiConsumer<String, AgentEventPayload.ToolActivity> reading)
    {
        String item = "jira:" + link.key();
        long started = System.nanoTime();
        try {
            Optional<JiraIssue> ticket = jira.readByKey(link.key(), Optional.of(link.host()), () -> reading.accept(item,
                    new AgentEventPayload.ToolActivity(JIRA_READ, ActivityState.STARTED, "", Optional.empty(), Optional.of("Searching Jira " + link.key()))));
            ticket.ifPresent(found -> reading.accept(item, new AgentEventPayload.ToolActivity(JIRA_READ, ActivityState.COMPLETED, "", took(started),
                    Optional.of("Read Jira " + found.key() + " · " + found.title()))));
            return ticket;
        }
        catch (RuntimeException failure) {
            reading.accept(item, new AgentEventPayload.ToolActivity(JIRA_READ, ActivityState.FAILED, Optional.ofNullable(failure.getMessage()).orElse(failure.toString()),
                    took(started), Optional.of("Couldn't read Jira " + link.key())));
            return Optional.empty();
        }
    }

    private static Optional<Long> took(long started)
    {
        return Optional.of(Duration.ofNanos(System.nanoTime() - started).toMillis());
    }

    private record TicketLink(String host, String key)
    {
        boolean names(JiraIssue ticket)
        {
            return ticket.key().equalsIgnoreCase(key) && ticket.url().toLowerCase(Locale.ROOT).startsWith("https://" + host + "/");
        }
    }

    private Optional<String> described(String ref)
    {
        return switch (AgendaRefs.kind(ref)) {
            case PR -> AgendaRefs.numbered(ref).flatMap(number -> pullRequests.findIdByRepoAndNumber(number.repo(), number.number())).flatMap(pullRequests::findById)
                    .map(pr -> item(ref, pr.repo() + "#" + pr.number() + " " + pr.title(), Optional.ofNullable(pr.htmlUrl()), body(pr)));
            case ISSUE -> AgendaRefs.numbered(ref).flatMap(number -> AgendaRefs.issueWorkspace(number, workspaces)
                    .flatMap(workspace -> issues.find(workspaces, workspace, number.number()).map(issue -> item(ref,
                            workspace.monitoredRepository().fullName() + "#" + issue.number() + " " + issue.title(), Optional.ofNullable(issue.htmlUrl()),
                            Optional.ofNullable(issue.body())))));
            case JIRA -> Optional.of(Splitter.on(':').limit(2).splitToList(AgendaRefs.id(ref))).filter(parts -> parts.size() == 2)
                    .flatMap(parts -> jira.cachedIssue(parts.get(0), parts.get(1)))
                    .map(ticket -> item(ref, ticket.key() + " " + ticket.title(), Optional.ofNullable(ticket.url()), Optional.ofNullable(ticket.body())));
            case WORK -> workItems.find(AgendaRefs.id(ref)).map(work -> item(ref, work.title(), Optional.empty(), Optional.of(work.acceptanceCriteria())));
            default -> Optional.empty();
        };
    }

    private Optional<String> body(PullRequest pr)
    {
        return details.find(pr.id()).map(detail -> detail.raw().body());
    }

    private static String item(String ref, String title, Optional<String> link, Optional<String> description)
    {
        StringBuilder text = new StringBuilder(ref).append(": ").append(title);
        link.filter(value -> !value.isBlank()).ifPresent(value -> text.append("\nLink: ").append(value));
        description.map(String::strip).filter(value -> !value.isEmpty()).ifPresent(value -> text.append("\nDescription:\n").append(ellipsize(value, DESCRIPTION)));
        return text.toString();
    }

    /** The repository's stored pull requests that match, the newest first, until there are enough. */
    private void pullRequests(Workspace workspace, List<String> words, Consumer<ComposerItem> found)
    {
        if (words.isEmpty()) {
            hosting.cachedPullRequests(workspace.id(), 0, LIMIT, "").pullRequests().forEach(pr -> found.accept(pullRequest(workspace, pr)));
            return;
        }
        if (words.size() == 1 && isNumber(words.getFirst())) {
            // The store finds a number only when it is typed in full; the start of one finds a recent pull request.
            hosting.cachedPullRequests(workspace.id(), 0, NUMBERED, "").pullRequests().stream()
                    .filter(pr -> matches(words, pr.title(), "#" + pr.number()))
                    .forEach(pr -> found.accept(pullRequest(workspace, pr)));
        }
        String narrowest = narrowest(words);
        // One word is the store's whole match, so the first rows are enough.
        int size = words.size() == 1 ? LIMIT : PULL_REQUESTS;
        int matched = 0;
        PullRequestPage read;
        int page = 0;
        do {
            read = hosting.cachedPullRequests(workspace.id(), page++, size, narrowest);
            for (PullRequest pr : read.pullRequests()) {
                if (matches(words, pr.title(), "#" + pr.number())) {
                    found.accept(pullRequest(workspace, pr));
                    matched++;
                }
            }
        }
        while (read.hasMore() && matched < LIMIT);
    }

    private static ComposerItem pullRequest(Workspace workspace, PullRequest pr)
    {
        return new ComposerItem(AgendaRefs.pull(pr.repo(), pr.number()), pr.title(), Optional.of("#" + pr.number()), pr.repo(), pr.updatedAt(),
                Optional.ofNullable(pr.draft() && "open".equals(pr.state()) ? "draft" : pr.state()), Optional.of(workspace.id()), Optional.ofNullable(pr.htmlUrl()));
    }

    /** The repository's stored open issues that match; the store keeps no closed ones. */
    private void issues(Workspace workspace, List<String> words, Consumer<ComposerItem> found)
    {
        RepoRef repo = workspace.monitoredRepository();
        IssueFilter filter = new IssueFilter(narrowest(words), Optional.empty(), Optional.empty(), Optional.empty());
        workspaces.findHostingRepositoryId(workspace.id()).ifPresent(id -> issues.findPage(id, repo, filter, 0, words.isEmpty() ? LIMIT : Integer.MAX_VALUE).issues().stream()
                .filter(issue -> matches(words, issue.title(), "#" + issue.number()))
                .forEach(issue -> found.accept(new ComposerItem(AgendaRefs.issue(workspace, issue.number()), issue.title(), Optional.of("#" + issue.number()), repo.fullName(),
                        issue.updatedAt(), Optional.empty(), Optional.of(workspace.id()), Optional.of(issue.htmlUrl())))));
    }

    /**
     * What the stores narrow to: the only word, a number with its # so that titles holding its digits do not crowd it out, or else the longest,
     * which few titles hold. A number beside other words can be in the title too, so it is matched here.
     */
    private static String narrowest(List<String> words)
    {
        if (words.size() == 1) {
            String word = words.getFirst();
            return isNumber(word) ? "#" + withoutHash(word) : word;
        }
        return words.stream().filter(word -> !isNumber(word)).max(Comparator.comparingInt(String::length)).orElse("");
    }

    private static boolean isNumber(String word)
    {
        return CharMatcher.inRange('0', '9').matchesAllOf(withoutHash(word));
    }

    /**
     * Whether the title holds every word. A word can name the number instead: any part of it when it is the only word, so "#12" and "12" both
     * find #123, and all of it beside other words.
     */
    private static boolean matches(List<String> words, String title, String number)
    {
        String text = title.toLowerCase(Locale.ROOT);
        String key = withoutHash(number.toLowerCase(Locale.ROOT));
        return words.stream().allMatch(word -> {
            String named = withoutHash(word);
            return text.contains(word) || (!named.isEmpty() && (words.size() == 1 ? key.contains(named) : key.equals(named)));
        });
    }

    private static String withoutHash(String number)
    {
        return number.startsWith("#") ? number.substring(1) : number;
    }

    private static String project(String key)
    {
        int dash = key.indexOf('-');
        return dash < 0 ? key : key.substring(0, dash);
    }
}
