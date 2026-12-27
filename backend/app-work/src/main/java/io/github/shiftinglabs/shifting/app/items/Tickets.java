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
package io.github.shiftinglabs.shifting.app.items;

import com.google.common.base.Splitter;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.jira.JiraContextReader;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.jira.JiraTicketReference;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueTask;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import io.github.shiftinglabs.shifting.integration.jira.JiraNews;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.items.ItemText.ago;
import static io.github.shiftinglabs.shifting.app.items.ItemText.day;
import static io.github.shiftinglabs.shifting.app.items.ItemText.labels;
import static io.github.shiftinglabs.shifting.app.items.ItemText.quoted;
import static io.github.shiftinglabs.shifting.app.items.ItemText.said;
import static io.github.shiftinglabs.shifting.app.items.ItemText.time;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceAccess.NOT_ALLOWED;
import static io.github.shiftinglabs.shifting.integration.jira.JiraText.unescape;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/** Jira tickets on the sites the user connected. */
@Component
class Tickets
        implements ItemReader
{
    private static final int REQUESTS = 50;
    private static final Pattern PICK = Pattern.compile("\\bjira:[\\w-]+:\\d+");
    private static final String SIGN_IN_ENDED = "sign-in ended";
    // As Jira writes the time of a comment, with an offset such as +0000.
    private static final DateTimeFormatter SAID = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS[XXX][Z]");

    private final JiraConnections connections;
    private final JiraClient jira;
    private final JiraNews news;
    private final JiraService service;
    private final JiraContextReader reader;
    private final JiraIssueTaskStore starts;
    private final PullRequestStore pullRequests;
    private final HostingIdentityStore identities;
    private final SourceAccess access;
    private final Clock clock;

    Tickets(JiraConnections connections, JiraClient jira, JiraNews news, JiraService service, JiraContextReader reader, JiraIssueTaskStore starts,
            PullRequestStore pullRequests, HostingIdentityStore identities, SourceAccess access, Clock clock)
    {
        this.connections = requireNonNull(connections, "connections is null");
        this.jira = requireNonNull(jira, "jira is null");
        this.news = requireNonNull(news, "news is null");
        this.service = requireNonNull(service, "service is null");
        this.reader = requireNonNull(reader, "reader is null");
        this.starts = requireNonNull(starts, "starts is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.identities = requireNonNull(identities, "identities is null");
        this.access = requireNonNull(access, "access is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    @Override
    public Optional<String> name(Viewer viewer, String asked)
    {
        List<String> pick = Splitter.on(':').splitToList(asked);
        try {
            // A pick names the ticket by its site and id, and a board's page in its query. Anybody can write one with an id that no ticket can have.
            String reference = pick.size() == 3 && pick.getFirst().equals("jira") ? jira.cachedIssue(pick.get(1), pick.get(2)).map(JiraIssue::url).orElse(asked) : asked;
            // What stands behind the key in an address, such as the comment it goes to.
            String plain = reference.replaceFirst("(?i)^(https://[^/]+)/.*[?&]selectedIssue=([a-z][a-z0-9_]*-\\d+).*$", "$1/browse/$2").replaceFirst("/?[?#].*$", "");
            return Optional.of(usual(plain));
        }
        catch (IllegalArgumentException notATicket) {
            return Optional.empty();
        }
    }

    @Override
    public List<String> named(Viewer viewer, String text, Optional<String> home)
    {
        List<String> candidates = JiraTicketReference.candidates(text);
        // "UTF-8" is no ticket, so a key alone counts only when Shifting has one like it.
        Set<String> projects = candidates.isEmpty() ? ImmutableSet.of() : jira.projects();
        return Stream.concat(PICK.matcher(text).results().map(MatchResult::group),
                        candidates.stream().filter(candidate -> candidate.contains("/") || projects.contains(JiraTicketReference.project(candidate))))
                .flatMap(candidate -> named(viewer, candidate).stream()).distinct().collect(toImmutableList());
    }

    @Override
    public List<Item.Link> naming(Viewer viewer, Item item, List<String> parts, Predicate<String> names)
    {
        // ponytail: its fields are saved elsewhere, so a name that stands in one of them alone is not found from here.
        return jira.cachedIssuesHolding(parts, ticket -> names.test(Stream.concat(Stream.of(ticket.title(), unescape(ticket.body())),
                        ticket.comments().stream().map(comment -> unescape(comment.body()))).collect(joining("\n")))).stream()
                .sorted(Comparator.comparing(JiraIssue::updatedAt).reversed()).map(ticket -> new Item.Link(LookUp.NAMES_IT, AgendaRefs.jira(ticket.cloudId(), ticket.id())))
                .collect(toImmutableList());
    }

    private Optional<String> named(Viewer viewer, String candidate)
    {
        try {
            return name(viewer, candidate);
        }
        catch (ItemUnavailableException unclear) {
            // The text still means a ticket, though nothing opens it now.
            return Optional.of(candidate).filter(name -> !name.contains("/") || unclear.getMessage().equals(SIGN_IN_ENDED));
        }
    }

    /** What a ticket goes by: its key when only its site is connected, else its address. */
    private String usual(String name)
    {
        JiraTicketReference ticket = ticket(name);
        return JiraTicketReference.keyIsEnough(connections, ticket.cloudId()) ? ticket.key()
                : saved(ticket).map(JiraIssue::url).orElseGet(() -> name.substring(0, name.lastIndexOf('/') + 1) + ticket.key());
    }

    /**
     * Where a ticket is. One that is saved tells it when no sign-in does: its site's ended, or a key alone could be on several sites.
     *
     * @throws ItemUnavailableException when the name does not say which ticket is meant
     */
    private JiraTicketReference ticket(String name)
    {
        try {
            JiraTicketReference connected = JiraTicketReference.resolve(connections, name);
            // The only connected site need not be the one that has this project.
            return name.contains("/") || jira.projects(connected.connectionId(), connected.cloudId()).contains(JiraTicketReference.project(connected.key())) ? connected
                    : onlySaved(name).orElse(connected);
        }
        catch (IllegalStateException unclear) {
            return onlySaved(name).orElseThrow(() -> new ItemUnavailableException(why(name, unclear)));
        }
    }

    /** The saved ticket that a name means, when there is just one. */
    private Optional<JiraTicketReference> onlySaved(String name)
    {
        List<JiraIssue> found = jira.cachedIssuesWithKey(name.substring(name.lastIndexOf('/') + 1).toUpperCase(Locale.ROOT)).stream()
                .filter(ticket -> !name.contains("/") || ticket.url().equalsIgnoreCase(name)).collect(toImmutableList());
        return found.size() == 1 ? Optional.of(new JiraTicketReference(found.getFirst().connectionId(), found.getFirst().cloudId(), found.getFirst().key())) : Optional.empty();
    }

    private String why(String name, IllegalStateException unclear)
    {
        // A site stays listed when its sign-in ends.
        boolean ended = connections.list().stream().filter(connection -> !connection.state().equals("connected"))
                .anyMatch(connection -> !JiraTicketReference.available(connections) || connection.sites().stream().anyMatch(site -> name.startsWith(site.url() + "/")));
        return ended ? SIGN_IN_ENDED : name.contains("/") || !JiraTicketReference.available(connections) ? unclear.getMessage()
                : "several Jira sites are connected; SEARCH " + name + " tells its address";
    }

    private Optional<JiraIssue> saved(JiraTicketReference ticket)
    {
        return jira.cachedIssuesWithKey(ticket.key()).stream().filter(issue -> issue.cloudId().equals(ticket.cloudId())).findFirst();
    }

    @Override
    public Optional<String> limit(Viewer viewer, String name)
    {
        return closedSite(viewer, ticket(name).cloudId());
    }

    private Optional<String> closedSite(Viewer viewer, String cloudId)
    {
        return access.refusal(viewer.workspaceId(), cloudId).map(_ -> NOT_ALLOWED);
    }

    @Override
    public Optional<String> closed(Viewer viewer, String name)
    {
        JiraTicketReference ticket = ticket(name);
        return viewer.closed(names(name, ticket, saved(ticket)));
    }

    @Override
    public Optional<WorkRef> line(Viewer viewer, String name)
    {
        return saved(ticket(name)).map(ticket -> ref(name, ticket.title(), ticket.status().name(), ticket.url()));
    }

    @Override
    public String kind(Viewer viewer, String name)
    {
        return WorkRef.TICKET;
    }

    private static WorkRef ref(String name, String title, String state, String address)
    {
        return new WorkRef(WorkRef.TICKET, name, title, state, "", Optional.of(address), Optional.empty());
    }

    @Override
    public Item read(Viewer viewer, String name)
    {
        JiraTicketReference ticket = ticket(name);
        Optional<JiraIssue> known = saved(ticket);
        viewer.check(shared(ticket) ? name : ticket.key(), names(name, ticket, known));
        if (viewer.attended()) {
            try {
                // An old key still leads to a ticket that was moved.
                String id = known.map(JiraIssue::id).orElseGet(() -> jira.refreshIssueByKey(ticket.connectionId(), ticket.cloudId(), ticket.key()).id());
                return item(viewer, ticket, jira.detail(ticket.connectionId(), ticket.cloudId(), id, true), "read now");
            }
            catch (RuntimeException failure) {
                String reason = ItemUnavailableException.reason(failure);
                return known.map(issue -> copy(viewer, ticket, issue).failed(reason)).orElseThrow(() -> new ItemUnavailableException(reason));
            }
        }
        return known.map(issue -> copy(viewer, ticket, issue))
                .orElseThrow(() -> new ItemUnavailableException("not saved yet, and Shifting asks Jira only in a turn the user starts"));
    }

    @Override
    public int commentsReadBetween(Viewer viewer, String name, Instant after, Instant until)
    {
        return saved(ticket(name)).map(ticket -> news.commentsReadBetween(ticket, after, until)).orElse(0);
    }

    @Override
    public String file(Viewer viewer, Item item, String id)
    {
        if (!viewer.attended()) {
            throw new ItemUnavailableException("Shifting asks Jira only in a turn the user starts");
        }
        JiraTicketReference ticket = ticket(item.name());
        return reader.file(ticket.connectionId(), ticket.cloudId(), item.key().substring(item.key().lastIndexOf(':') + 1), id, viewer.lane(), viewer.model(),
                Optional.of(viewer.workspaceId()));
    }

    private Item copy(Viewer viewer, JiraTicketReference ticket, JiraIssue issue)
    {
        JiraDtos.Detail detail = jira.detail(ticket.connectionId(), ticket.cloudId(), issue.id(), false);
        // One that was only listed or linked somewhere came without the rest. Every other one has a field, such as when it was created.
        String age = detail.fetchedAt().map(at -> "saved " + ago(Duration.between(at, clock.instant())) + " ago" + (detail.fieldValues().isEmpty()
                        ? ", without its fields and files" : ""))
                .orElseGet(() -> "saved without its comments, links, fields and files, last changed " + time(issue.updatedAt()));
        return item(viewer, ticket, detail, age);
    }

    private Item item(Viewer viewer, JiraTicketReference ticket, JiraDtos.Detail detail, String age)
    {
        JiraIssue issue = detail.issue();
        String site = issue.url().substring(0, issue.url().lastIndexOf('/') + 1);
        // Jira tells the title and state of what it links. Of the parent it tells the title alone, which a saved one knows better.
        Map<String, WorkRef> told = new HashMap<>();
        issue.parent().filter(parent -> jira.cachedIssuesWithKey(parent.key()).isEmpty())
                .ifPresent(parent -> told.put(parent.key(), ref(name(ticket, site + parent.key()), parent.title(), "", site + parent.key())));
        detail.links().stream().map(JiraDtos.IssueLink::issue).forEach(other -> told.put(other.key(), related(ticket, site, other)));
        ImmutableList.Builder<Item.Link> links = ImmutableList.builder();
        service.linkedTickets(issue, detail.links()).forEach(linked -> links.add(new Item.Link(capital(linked.relation()), name(ticket, site + linked.key()),
                Optional.ofNullable(told.get(linked.key())))));
        detail.children().forEach(child -> links.add(new Item.Link("Parts", name(ticket, site + child.key()), Optional.of(related(ticket, site, child)))));
        // One that is an issue or a ticket opens as that.
        detail.webLinks().stream().flatMap(List::stream).forEach(page -> {
            // The user can keep the website out of the repository, and then the ticket gives no title of it away.
            boolean open = access.pageRefusal(viewer.workspaceId(), page.url()).isEmpty();
            links.add(new Item.Link("Web links", page.url(), Optional.of(new WorkRef(WorkRef.LINK, page.url(), open ? page.title() : "", open ? "" : NOT_ALLOWED, "",
                    Optional.of(page.url()), Optional.empty()))));
        });
        naming(viewer, ImmutableSet.of(issue.key(), ticket.key())).forEach(request -> links.add(new Item.Link(LookUp.NAMED_BY,
                HostedItems.name(viewer, path(request), true, request.number()))));
        String fields = detail.fieldValues().stream().map(field -> field.name() + ": " + field.value()).collect(joining("\n"));
        Item item = new Item(WorkLink.jira(issue.cloudId(), issue.id()), ref(name(ticket, issue.url()), issue.title(),
                issue.status().name() + (issue.key().equals(ticket.key()) ? "" : ", moved from " + ticket.key()), issue.url()), age, true,
                ImmutableSet.copyOf(starts.findTaskIds(issue.cloudId(), issue.id())), Optional.empty(),
                Stream.of(issue.type() + " · for " + issue.assignee().map(person -> quoted(person.displayName())).orElse("nobody")
                                + issue.priority().map(choice -> " · priority " + choice.name()).orElse("") + labels(issue.labels()),
                        issue.url(), detail.commentsTruncated() ? "Its oldest comments are not here" : "", detail.childrenTruncated() ? "It has more parts than are here" : "",
                        detail.webLinks().isEmpty() ? "What stands under its web links was not read" : "")
                        .filter(fact -> !fact.isEmpty()).collect(toImmutableList()),
                (unescape(issue.body()) + (fields.isEmpty() ? "" : "\n\nFields\n" + fields)).strip(),
                // A link to a comment ends in its id.
                detail.comments().reversed().stream().map(comment -> comment.author().displayName() + " · " + when(comment.created()) + " · comment " + comment.id() + "\n"
                                + said(unescape(comment.body())))
                        .collect(toImmutableList()),
                links.build(),
                detail.attachments().stream().map(file -> file.id() + " · " + file.filename() + " · " + file.mimeType() + " · " + Math.max(1, file.size() / 1024) + " KB")
                        .collect(toImmutableList()));
        return start(viewer).filter(start -> WorkLink.jira(start.source().cloudId(), start.source().issueId()).equals(item.key()))
                .map(start -> item.startedFrom(start.createdAt(), start.source().title(), unescape(start.source().body()),
                        start.source().title().equals(issue.title()) && start.source().body().equals(issue.body()))).orElse(item);
    }

    private Optional<JiraIssueTask> start(Viewer viewer)
    {
        return starts.findByTaskId(viewer.task().id().toString());
    }

    @Override
    public Optional<Item> accepted(Viewer viewer, String asked)
    {
        return start(viewer).filter(start -> closedSite(viewer, start.source().cloudId()).isEmpty())
                .filter(start -> Stream.of(start.source().key(), start.source().url(), AgendaRefs.jira(start.source().cloudId(), start.source().issueId()))
                .anyMatch(asked::equalsIgnoreCase)).map(start -> new Item(WorkLink.jira(start.source().cloudId(), start.source().issueId()),
                        ref(start.source().key(), start.source().title(), "", start.source().url()), "accepted by this task on " + day(start.createdAt()), true,
                        ImmutableSet.of(), Optional.empty(), ImmutableList.of(start.source().url()), unescape(start.source().body()), ImmutableList.of(), ImmutableList.of(),
                        ImmutableList.of()));
    }

    private WorkRef related(JiraTicketReference near, String site, JiraDtos.RelatedIssue other)
    {
        return ref(name(near, site + other.key()), other.title(), other.status().name(), site + other.key());
    }

    /** Saved pull requests on the task's own host whose title, branch or description names the ticket by one of its keys. */
    private Stream<PullRequest> naming(Viewer viewer, Set<String> keys)
    {
        return keys.stream().flatMap(key -> pullRequests.findNaming(key, REQUESTS).stream()).distinct()
                .filter(request -> !identities.findRepositories(viewer.server(), path(request)).isEmpty());
    }

    /** The present path of its repository. The row keeps the one from when it was read. */
    private String path(PullRequest request)
    {
        return pullRequests.findHostingIdentity(request.id()).flatMap(row -> identities.findRepository(row.repositoryId())).map(HostingRepository::fullPath).orElse(request.repo());
    }

    private static String when(String created)
    {
        try {
            return time(OffsetDateTime.parse(created, SAID).toInstant());
        }
        catch (DateTimeParseException e) {
            return created;
        }
    }

    /** What the ticket with this address on the same site goes by. */
    private String name(JiraTicketReference near, String address)
    {
        return JiraTicketReference.keyIsEnough(connections, near.cloudId()) ? address.substring(address.lastIndexOf('/') + 1) : address;
    }

    /** Everything the ticket goes by: its address, its key unless two sites have it, a pick's ref and its own key. */
    private List<String> names(String name, JiraTicketReference ticket, Optional<JiraIssue> saved)
    {
        return ImmutableList.<String>builder().add(name).addAll(shared(ticket) ? ImmutableList.of() : ImmutableList.of(ticket.key()))
                .addAll(saved.stream().flatMap(issue -> Stream.of(AgendaRefs.jira(issue.cloudId(), issue.id()), WorkLink.jira(issue.cloudId(), issue.id()))).iterator())
                .build();
    }

    private boolean shared(JiraTicketReference ticket)
    {
        return jira.cachedIssuesWithKey(ticket.key()).stream().anyMatch(issue -> !issue.cloudId().equals(ticket.cloudId()));
    }

    /** How a link reads as a heading. A site need not name each direction of its links. */
    private static String capital(String relation)
    {
        return relation.isEmpty() ? "Linked" : relation.substring(0, 1).toUpperCase(Locale.ROOT) + relation.substring(1);
    }
}
