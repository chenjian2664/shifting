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

import com.google.common.base.Strings;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.agent.runtime.LaneAgents;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingConnectionService;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrations;
import io.github.shiftinglabs.shifting.app.service.pr.CheckProgress;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingRead;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.domain.ClosingPullRequest;
import io.github.shiftinglabs.shifting.core.domain.HostedIssuePreview;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.IssueStanding;
import io.github.shiftinglabs.shifting.core.domain.IssueStatus;
import io.github.shiftinglabs.shifting.core.domain.IssueTask;
import io.github.shiftinglabs.shifting.core.domain.LinkedIssue;
import io.github.shiftinglabs.shifting.core.domain.PrRawDetail;
import io.github.shiftinglabs.shifting.core.domain.PrReviewState;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssue;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssueDetail;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingFailure;
import io.github.shiftinglabs.shifting.core.hosting.HostingIntegration;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.IssueDevelopmentStore;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueDetailStore;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;
import java.util.function.Supplier;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkState;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.items.ItemText.ago;
import static io.github.shiftinglabs.shifting.app.items.ItemText.day;
import static io.github.shiftinglabs.shifting.app.items.ItemText.labels;
import static io.github.shiftinglabs.shifting.app.items.ItemText.quoted;
import static io.github.shiftinglabs.shifting.app.items.ItemText.visible;
import static io.github.shiftinglabs.shifting.core.domain.StoredPrDetail.CHECKS;
import static io.github.shiftinglabs.shifting.core.domain.StoredPrDetail.COMMENTS;
import static io.github.shiftinglabs.shifting.core.domain.StoredPrDetail.REVIEWS;
import static io.github.shiftinglabs.shifting.core.domain.StoredPrDetail.REVIEW_THREADS;
import static io.github.shiftinglabs.shifting.core.domain.StoredPrDetail.TIMELINE;
import static io.github.shiftinglabs.shifting.core.domain.WorkRef.ISSUE;
import static io.github.shiftinglabs.shifting.core.domain.WorkRef.LINK;
import static io.github.shiftinglabs.shifting.core.domain.WorkRef.PULL_REQUEST;
import static io.github.shiftinglabs.shifting.core.hosting.HostingFailure.Kind.INVALID_RESPONSE;
import static io.github.shiftinglabs.shifting.core.hosting.HostingProvider.GITLAB;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PUBLIC;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.UNKNOWN;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/** Issues and pull or merge requests on the task's own host, read with its workspace's account. */
@Component
class HostedItems
        implements ItemReader
{
    // Neither "." nor "..", and no longer and no deeper than a host allows, so that a long word is no name.
    private static final String FOLDER = "(?!\\.\\.?(?![\\w.-]))[\\w.-]{1,255}";
    private static final String NUMBER = "([1-9]\\d{0,8})\\b";
    // A character's code such as "&#39;" is no name.
    private static final String NAME = "(?<![\\w./#!&>-])(" + FOLDER + "(?:/" + FOLDER + "){1,20})?([%s])" + NUMBER;
    private static final String ADDRESS = "/(" + FOLDER + "(?:/" + FOLDER + "){1,20}?)/(?:-/)?(pulls?|merge_requests|issues|work_items)/" + NUMBER + "[^\\s)\\]>\"'`]*";
    private static final Pattern REQUEST_PAGE = Pattern.compile("/(?:pulls?|merge_requests)/\\d");
    // Code, and the label of a link, whose address says which one is meant.
    private static final Pattern ASIDE = Pattern.compile("(?s)```.*?(?:```|\\z)|~~~.*?(?:~~~|\\z)|`[^`\\n]+`|\\[[^\\[\\]\\n]*]\\(");
    /** How long a copy counts as current when nobody tells Shifting what changes in its repository. */
    private static final Duration UNWATCHED = Duration.ofHours(1);
    private static final Pattern CLOSING = Pattern.compile("(?i)\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\\s+$");
    /** The parts of a request that an answer tells, as an agent calls them. */
    private static final Map<String, String> PARTS = ImmutableMap.of(REVIEWS, "reviews", COMMENTS, "comments", REVIEW_THREADS, "review threads", TIMELINE, "mentions");
    /** So many sub-issues are asked for, and the host does not say whether there are more. */
    private static final int SUB_ISSUES = 50;
    private static final String KEPT = "this task's model account may only be used for its own repository";
    /** So many texts of each kind are looked at for a name. */
    private static final int NAMING = 100;

    private final WorkspaceStore workspaces;
    private final WorkspaceHostingService hosting;
    private final HostingConnectionService connections;
    private final HostingIntegrations integrations;
    private final HostingIdentityStore identities;
    private final PullRequestStore pullRequests;
    private final PrDetailStore details;
    private final RepositoryIssueStore issues;
    private final RepositoryIssueDetailStore issueDetails;
    private final IssueDevelopmentStore starts;
    private final TaskPullRequestOwnership ownership;
    private final LaneAgents lanes;
    private final Clock clock;

    HostedItems(WorkspaceStore workspaces, WorkspaceHostingService hosting, HostingConnectionService connections, HostingIntegrations integrations,
            HostingIdentityStore identities, PullRequestStore pullRequests, PrDetailStore details, RepositoryIssueStore issues, RepositoryIssueDetailStore issueDetails,
            IssueDevelopmentStore starts, TaskPullRequestOwnership ownership, LaneAgents lanes, Clock clock)
    {
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.hosting = requireNonNull(hosting, "hosting is null");
        this.connections = requireNonNull(connections, "connections is null");
        this.integrations = requireNonNull(integrations, "integrations is null");
        this.identities = requireNonNull(identities, "identities is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.details = requireNonNull(details, "details is null");
        this.issues = requireNonNull(issues, "issues is null");
        this.issueDetails = requireNonNull(issueDetails, "issueDetails is null");
        this.starts = requireNonNull(starts, "starts is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.lanes = requireNonNull(lanes, "lanes is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** What stands in a name: a repository's path, whether it is marked as a request, and the number, which is 0 when the path stands alone. */
    record Named(String path, boolean request, int number)
    {
        static Named of(String name)
        {
            int mark = Math.max(name.lastIndexOf('#'), name.lastIndexOf('!'));
            return mark < 0 ? new Named(name, false, 0) : new Named(name.substring(0, mark), name.charAt(mark) == '!', Integer.parseInt(name.substring(mark + 1)));
        }
    }

    @Override
    public Optional<String> name(Viewer viewer, String asked)
    {
        // As a pick in a message names it.
        AgendaRefs.Kind kind = AgendaRefs.kind(asked);
        if (kind == AgendaRefs.Kind.PR || kind == AgendaRefs.Kind.ISSUE) {
            return AgendaRefs.numbered(asked).map(picked -> name(viewer, picked.repo(), kind == AgendaRefs.Kind.PR, picked.number()));
        }
        return names(viewer).matcher(asked).results().filter(match -> match.group().equals(asked)).findFirst().map(match -> name(viewer, match, viewer.repository()));
    }

    @Override
    public List<String> named(Viewer viewer, String text, Optional<String> home)
    {
        return matches(viewer, text).filter(match -> home.isPresent() || !bare(match)).map(match -> name(viewer, match, home.orElse(""))).distinct().collect(toImmutableList());
    }

    /** Of an issue or a request the host itself tells who names it. */
    @Override
    public List<Item.Link> naming(Viewer viewer, Item item, List<String> parts, Predicate<String> names)
    {
        if (ImmutableSet.of(ISSUE, PULL_REQUEST).contains(item.ref().kind())) {
            return ImmutableList.of();
        }
        List<PullRequest> requests = pullRequests.findHolding(parts, NAMING);
        Map<Long, String> bodies = details.findBodies(requests.stream().map(PullRequest::id).collect(toImmutableSet()));
        return Stream.concat(requests.stream().filter(request -> names.test(request.title() + "\n" + bodies.getOrDefault(request.id(), "")))
                                .flatMap(request -> pullRequests.findHostingIdentity(request.id()).stream()
                                        .flatMap(row -> here(viewer, row.repositoryId())).map(path -> name(viewer, path, true, request.number()))),
                        issues.findHolding(parts, NAMING).stream().filter(row -> names.test(row.issue().title() + "\n" + row.issue().body()))
                                .flatMap(row -> here(viewer, row.repositoryId()).map(path -> name(viewer, path, false, row.issue().number()))))
                .map(name -> new Item.Link(LookUp.NAMES_IT, name)).collect(toImmutableList());
    }

    /** What a repository on the task's own host is called now. */
    private Stream<String> here(Viewer viewer, long repositoryId)
    {
        return identities.findRepository(repositoryId).filter(repository -> identities.findInstance(repository.instanceId())
                .filter(host -> host.webBaseUrl().equals(viewer.server().webBaseUrl())).isPresent()).map(HostingRepository::fullPath).stream();
    }

    /** The request that a name means, without asking the host; empty for any other name. */
    Optional<AgendaRefs.Numbered> request(Viewer viewer, String asked)
    {
        return name(viewer, asked).map(Named::of).filter(named -> named.request() || viewer.server().provider() != GITLAB)
                .map(named -> new AgendaRefs.Numbered(named.path(), named.number()));
    }

    /** The names in a text. A number alone in code is none: a stack trace numbers its lines the same way. */
    private static Stream<MatchResult> matches(Viewer viewer, String text)
    {
        String prose = ASIDE.matcher(text).replaceAll(aside -> " ".repeat(aside.group().length()));
        return names(viewer).matcher(text).results().filter(match -> !bare(match) || prose.charAt(match.start(5)) != ' ');
    }

    private static boolean bare(MatchResult match)
    {
        return match.group(1) == null && match.group(4) == null;
    }

    private static Pattern names(Viewer viewer)
    {
        return Pattern.compile(Pattern.quote(viewer.server().webBaseUrl().toString()) + ADDRESS + "|" + NAME.formatted(viewer.server().provider() == GITLAB ? "#!" : "#"));
    }

    private static String name(Viewer viewer, MatchResult match, String home)
    {
        boolean address = match.group(1) != null;
        String path = address ? match.group(1) : Optional.ofNullable(match.group(4)).orElse(home);
        boolean request = address ? match.group(2).equals("merge_requests") : match.group(5).equals("!");
        return name(viewer, path, request, address ? match.group(3) : match.group(6));
    }

    /** GitLab numbers its merge requests apart from its issues and marks them with "!". */
    static String name(Viewer viewer, String path, boolean request, Object number)
    {
        return path + (request && viewer.server().provider() == GITLAB ? "!" : "#") + number;
    }

    @Override
    public Optional<String> closed(Viewer viewer, String name)
    {
        Named named = Named.of(name);
        return known(viewer, named.path()).flatMap(repository -> only(viewer, name, repository, membersOnly(issue(named, repository)))).flatMap(viewer::closed);
    }

    @Override
    public Optional<WorkRef> line(Viewer viewer, String name)
    {
        Named named = Named.of(name);
        return known(viewer, named.path()).flatMap(repository -> {
            // Nobody tells Shifting what changes in a repository that it does not watch.
            String then = viewer.own(repository.fullPath()) || watched(repository) ? "" : " when it was saved";
            return request(viewer, named, repository).filter(_ -> reads(viewer, repository, false))
                    .map(request -> ref(viewer, PULL_REQUEST, name, request.title(),
                            state(request.state(), request.draft(), request.mergedAt()) + (request.mergedAt() == null ? then : "")))
                    .or(() -> issue(named, repository).filter(issue -> reads(viewer, repository, issue.confidential()))
                            .map(issue -> ref(viewer, ISSUE, name, issue.title(), "open" + then)));
        });
    }

    /** GitHub numbers its issues and requests together, so there only an address tells. */
    @Override
    public String kind(Viewer viewer, String name)
    {
        if (name.contains("://")) {
            return REQUEST_PAGE.matcher(name).find() ? PULL_REQUEST : ISSUE;
        }
        return viewer.server().provider() != GITLAB ? LINK : Named.of(name).request() ? PULL_REQUEST : ISSUE;
    }

    /** As a list shows it. The state begins with the word for it, and an issue may be in one of the user's own that is open. */
    private static WorkRef ref(Viewer viewer, String kind, String name, String title, String state)
    {
        Named named = Named.of(name);
        HostingServer server = viewer.server();
        URI address = kind.equals(ISSUE) ? server.provider().issueUrl(server.webBaseUrl(), named.path(), named.number())
                : server.provider().pullRequestUrl(server.webBaseUrl(), named.path(), named.number());
        return new WorkRef(kind, name, Strings.nullToEmpty(title), state, Stream.of("merged", "closed").filter(state::startsWith).findFirst()
                .orElse(state.startsWith("open as a draft") ? "draft" : "open"), Optional.of(address.toString()), Optional.empty());
    }

    @Override
    public boolean isPublic(Viewer viewer, String name)
    {
        Named named = Named.of(name);
        // A closed issue is no longer saved, and on GitLab it may have been for members only.
        return known(viewer, named.path()).filter(repository -> open(viewer, repository))
                .filter(repository -> viewer.server().provider() != GITLAB || named.request() || issue(named, repository).filter(issue -> !issue.confidential()).isPresent())
                .isPresent();
    }

    @Override
    public Item read(Viewer viewer, String name)
    {
        Named named = Named.of(name);
        Optional<HostingRepository> known = known(viewer, named.path());
        // What is saved of the repository decides before its host is asked.
        known.ifPresent(repository -> check(viewer, name, repository, Optional.empty()));
        Optional<Copy> saved = known.filter(repository -> copies(viewer, repository)).flatMap(repository -> saved(viewer, name, named, repository));
        if (saved.filter(copy -> copy.current() || viewer.local()).isPresent()) {
            return saved.orElseThrow().item().get();
        }
        if (viewer.local()) {
            throw new ItemUnavailableException("not saved yet");
        }
        try {
            return live(viewer, name, named);
        }
        catch (ItemUnavailableException refused) {
            throw refused;
        }
        catch (RuntimeException failure) {
            String reason = ItemUnavailableException.reason(failure);
            return saved.map(copy -> copy.item().get().failed(reason)).orElseThrow(() -> new ItemUnavailableException(reason));
        }
    }

    /**
     * What is saved of an issue or a request.
     *
     * @param current whether the host is not known to have more
     */
    private record Copy(boolean current, Supplier<Item> item) {}

    private Optional<Copy> saved(Viewer viewer, String name, Named named, HostingRepository repository)
    {
        Optional<PullRequest> request = request(viewer, named, repository);
        if (request.isPresent()) {
            PullRequest pull = request.orElseThrow();
            Optional<Instant> latest = Optional.ofNullable(pull.activityAt()).or(() -> Optional.ofNullable(pull.updatedAt()));
            return details.findFreshness(pull.id()).discussionAt().flatMap(readAt -> details.find(pull.id()).map(detail -> {
                boolean outdated = latest.filter(readAt::isBefore).isPresent();
                // The row may know of a merge that the copy does not.
                String state = outdated ? state(pull.state(), pull.draft(), pull.mergedAt()) : state(detail.raw());
                return new Copy(!outdated && followed(repository, readAt),
                        () -> request(viewer, name, repository, named.number(), told(viewer, repository, detail), state, age(readAt)));
            }));
        }
        return issue(named, repository).flatMap(issue -> issueDetails.find(repository.id(), named.number()).flatMap(detail -> detail.refreshedAt()
                .map(readAt -> new Copy(!readAt.isBefore(issue.updatedAt()) && followed(repository, readAt), () -> {
                    check(viewer, name, repository, membersOnly(Optional.of(issue)));
                    return issue(viewer, name, repository, issue.preview("open"), told(viewer, repository, detail), age(readAt));
                }))));
    }

    private String age(Instant readAt)
    {
        return "saved " + ago(Duration.between(readAt, clock.instant())) + " ago";
    }

    /** The copy without what another account saw of repositories that the task's own may not see. */
    private StoredPrDetail told(Viewer viewer, HostingRepository repository, StoredPrDetail detail)
    {
        return mine(viewer, repository) ? detail : new StoredPrDetail(detail.raw(), detail.reviews(), viewer.gate().everyones(detail.timeline()), detail.checkRuns(),
                detail.unavailableSections(), detail.viewerCanWrite());
    }

    private RepositoryIssueDetail told(Viewer viewer, HostingRepository repository, RepositoryIssueDetail detail)
    {
        return mine(viewer, repository) ? detail : new RepositoryIssueDetail(detail.repositoryId(), detail.issueNumber(), viewer.gate().everyones(detail.timeline()),
                detail.currentType(), detail.availableTypes(), detail.refreshedAt(), detail.standing().map(all -> new IssueStanding(all.status(), all.choices(), all.milestone(),
                        all.parent().filter(parent -> open(viewer, parent.repository())),
                        all.children().stream().filter(child -> open(viewer, child.repository())).collect(toImmutableList()),
                        all.pullRequests().stream().filter(request -> open(viewer, request.repository())).collect(toImmutableList()))));
    }

    private boolean open(Viewer viewer, String path)
    {
        return known(viewer, path).filter(repository -> open(viewer, repository)).isPresent();
    }

    /** Whether Shifting would know of a change since: it reads what changes in the repositories it watches. */
    private boolean followed(HostingRepository repository, Instant readAt)
    {
        return watched(repository) || readAt.isAfter(clock.instant().minus(UNWATCHED));
    }

    private boolean watched(HostingRepository repository)
    {
        return watching(repository).filter(workspace -> workspaces.isWatched(workspace.id())).isPresent();
    }

    private Item live(Viewer viewer, String name, Named named)
    {
        HostingTarget target = target(viewer, name, named.path());
        HostingRepository repository = target.repository();
        // By the repository's present name, by which a saved link finds it again.
        String now = name(viewer, repository.fullPath(), named.request(), named.number());
        HostingIntegration integration = integrations.of(target);
        // A number on GitHub is an issue or a request. What is saved tells, else the host.
        Optional<HostedIssuePreview> issue = named.request() || request(viewer, named, repository).isPresent() ? Optional.empty()
                : Optional.of(integration.issues().preview(target, named.number())).filter(preview -> !preview.pullRequest());
        if (issue.isPresent()) {
            HostedIssuePreview found = issue.orElseThrow();
            // The host leads on to where an issue was moved, which may be a repository that not everyone reads.
            if (name(viewer, found.htmlUrl()).filter(now::equalsIgnoreCase).isEmpty()) {
                ItemUnavailableException.refuse("it was moved to " + (viewer.guarded() ? "another repository" : found.htmlUrl()));
            }
            check(viewer, name, repository, Optional.of(found.id()).filter(_ -> found.confidential()));
            return issue(viewer, now, repository, found, integration.issues().detail(target, named.number()), "read now");
        }
        PrRawDetail raw = integration.pullRequests().fetch(target, named.number(), Optional.empty()).detail()
                .orElseThrow(() -> new HostingFailure(INVALID_RESPONSE, "The host returned no detail"));
        return request(viewer, now, repository, named.number(), integration.contents().discussion(target, named.number(), StoredPrDetail.unread(raw), Optional.empty()),
                state(raw), "read now");
    }

    private Item request(Viewer viewer, String name, HostingRepository repository, int number, StoredPrDetail detail, String state, String age)
    {
        PrRawDetail raw = detail.raw();
        String verdicts = state.startsWith("merged") ? "" : PrReviewState.latestVerdicts(detail.reviews()).stream().filter(review -> !review.state().equals("DISMISSED"))
                .map(review -> ", " + words(review.state()) + " by " + review.login()).sorted().collect(joining());
        String body = Strings.nullToEmpty(raw.body());
        List<PrTimelineEvent> told = withoutNotes(viewer, detail.timeline());
        List<Item.Link> links = ImmutableList.<Item.Link>builder()
                .addAll(closing(viewer, raw.title() + "\n" + body, repository.fullPath()).stream().map(closed -> new Item.Link("Closes", closed)).iterator())
                .addAll(mentions(viewer, repository, told)).build();
        int failed = state.startsWith("open") ? CheckProgress.failed(detail.checkRuns()) : 0;
        String checks = failed == 0 ? "" : ", " + failed + (failed == 1 ? " failed check" : " failed checks");
        return new Item(WorkLink.pullRequest(repository.id(), number), ref(viewer, PULL_REQUEST, name, raw.title(), state + checks + verdicts),
                age + unread(PARTS.entrySet().stream().filter(part -> detail.unavailableSections().contains(part.getKey())).map(Map.Entry::getValue).collect(joining(", ")))
                        // Nothing about them would read as if none had failed.
                        + (state.startsWith("open") && detail.checkRuns().isEmpty() && detail.unavailableSections().contains(CHECKS) ? "; its checks were not looked at" : ""),
                !open(viewer, repository), viewer.own(repository.fullPath()) ? ownership.makers(viewer.workspaceId(), number) : ImmutableSet.of(),
                Optional.of(repository.fullPath()),
                ImmutableList.of("By " + raw.author() + " · " + quoted(Strings.nullToEmpty(raw.headRef())) + " into " + quoted(Strings.nullToEmpty(raw.baseRef()))
                                + labels(raw.labels()), Strings.nullToEmpty(raw.htmlUrl()), leftOut(detail.timeline().size() - told.size())),
                body, Discussion.told(told), links, ImmutableList.of());
    }

    private Item issue(Viewer viewer, String name, HostingRepository repository, HostedIssuePreview issue, RepositoryIssueDetail detail, String age)
    {
        List<PrTimelineEvent> told = withoutNotes(viewer, detail.timeline());
        ImmutableList.Builder<Item.Link> links = ImmutableList.builder();
        detail.standing().ifPresent(standing -> {
            standing.parent().ifPresent(parent -> links.add(link(viewer, "Part of", parent)));
            standing.children().forEach(child -> links.add(link(viewer, "Sub-issues", child)));
            String how = issue.state().equals("closed") ? "Closed by" : "Would be closed by";
            standing.pullRequests().forEach(request -> {
                String closing = name(viewer, request.repository(), true, request.number());
                links.add(new Item.Link(how, closing, heard(viewer, request.repository(), ref(viewer, PULL_REQUEST, closing, request.title(), state(request)))));
            });
        });
        links.addAll(mentions(viewer, repository, told));
        String state = detail.standing().map(standing -> state(standing.status())).filter(_ -> issue.state().equals("closed")).orElse(issue.state());
        Set<String> tasks = viewer.own(repository.fullPath()) ? ImmutableSet.copyOf(starts.findTaskIds(viewer.server().host(), issue.id())) : ImmutableSet.of();
        Item item = new Item(WorkItemLink.issueIdentity(viewer.server().host(), issue.id()), ref(viewer, ISSUE, name, issue.title(), state),
                age + unread(detail.standing().isPresent() ? "" : "its parent, sub-issues and closing pull requests"),
                // Anyone can file an issue for members only.
                !open(viewer, repository), tasks, Optional.of(repository.fullPath()),
                ImmutableList.of("By " + issue.author() + labels(issue.labels()), issue.htmlUrl(),
                        detail.standing().filter(standing -> standing.children().size() >= SUB_ISSUES).map(_ -> "It may have more sub-issues than are here").orElse(""),
                        leftOut(detail.timeline().size() - told.size())),
                issue.body(), Discussion.told(told), links.build(), ImmutableList.of());
        return start(viewer).filter(start -> start.source().issueId() == issue.id())
                .map(start -> item.startedFrom(start.createdAt(), start.source().title(), start.source().body(),
                        start.source().title().strip().equals(issue.title().strip()) && start.source().body().strip().equals(issue.body().strip()))).orElse(item);
    }

    private Optional<IssueTask> start(Viewer viewer)
    {
        return starts.findByTaskId(viewer.task().id().toString()).filter(start -> start.source().host().equals(viewer.server().host()));
    }

    @Override
    public Optional<Item> accepted(Viewer viewer, String asked)
    {
        return start(viewer).filter(start -> asked.equalsIgnoreCase(start.source().repo() + "#" + start.source().number()) || asked.equalsIgnoreCase(start.source().url()))
                .map(start -> {
                    HostedIssueSource source = start.source();
                    return new Item(WorkItemLink.issueIdentity(source.host(), source.issueId()), new WorkRef(ISSUE, source.repo() + "#" + source.number(), source.title(), "", "",
                            Optional.of(source.url()), Optional.empty()), "accepted by this task on " + day(start.createdAt()), false, ImmutableSet.of(),
                            Optional.of(source.repo()), ImmutableList.of(source.url()), source.body(), ImmutableList.of(), ImmutableList.of(), ImmutableList.of());
                });
    }

    private static String unread(String parts)
    {
        return parts.isEmpty() ? "" : "; could not be read: " + parts;
    }

    /** What GitLab shows to members only stays out of a task whose own words everyone reads. */
    private static List<PrTimelineEvent> withoutNotes(Viewer viewer, List<PrTimelineEvent> timeline)
    {
        return timeline.stream().filter(event -> !viewer.guarded() || !event.payload().internal()).collect(toImmutableList());
    }

    private static String leftOut(int notes)
    {
        return notes == 0 ? "" : "Notes for members only that are left out: " + notes;
    }

    private Item.Link link(Viewer viewer, String how, LinkedIssue issue)
    {
        String name = issue.repository() + "#" + issue.number();
        return new Item.Link(how, name, heard(viewer, issue.repository(), ref(viewer, ISSUE, name, issue.title(), state(issue.status()))));
    }

    /** What the host just told of something it links, when the task may hear it. */
    private Optional<WorkRef> heard(Viewer viewer, String path, WorkRef line)
    {
        Optional<HostingRepository> repository = known(viewer, path);
        // A repository may have turned private since it was read, and only for a watched one would Shifting know.
        return Optional.of(line).filter(_ -> viewer.own(path) || repository.filter(this::isPublic).filter(open -> !viewer.guarded() || watched(open)).isPresent()
                || !viewer.guarded() && lanes.availableIn(viewer.lane(), repository.flatMap(this::watching).map(Workspace::id)));
    }

    /** Where else the host saw it named. GitLab says so in a note of its own, such as "mentioned in merge request !9". */
    private static List<Item.Link> mentions(Viewer viewer, HostingRepository repository, List<PrTimelineEvent> timeline)
    {
        return timeline.stream().flatMap(event -> switch (Strings.nullToEmpty(event.event())) {
            case "cross-referenced" -> matches(viewer, Strings.nullToEmpty(event.payload().sourceUrl()));
            case "system", "system_note" -> matches(viewer, Strings.nullToEmpty(event.body())).filter(_ -> event.body().startsWith("mentioned in"));
            default -> Stream.<MatchResult>empty();
        }).map(match -> name(viewer, match, repository.fullPath())).distinct().map(name -> new Item.Link("Named in", name)).collect(toImmutableList());
    }

    private static List<String> closing(Viewer viewer, String markdown, String home)
    {
        String text = visible(markdown);
        return matches(viewer, text).filter(match -> CLOSING.matcher(text.substring(Math.max(0, match.start() - 20), match.start())).find())
                .map(match -> name(viewer, match, home)).distinct().collect(toImmutableList());
    }

    private Optional<PullRequest> request(Viewer viewer, Named named, HostingRepository repository)
    {
        return viewer.server().provider() == GITLAB && !named.request() ? Optional.empty() : pullRequests.findByHostingRepository(repository.id(), named.number());
    }

    /** The saved issue. On GitLab a request with the same number is something else. */
    private Optional<RepositoryIssue> issue(Named named, HostingRepository repository)
    {
        return named.request() ? Optional.empty() : issues.find(repository.id(), named.number());
    }

    /** The repository as saved, when that tells which one it is and who can read it. Else only its host knows. */
    private Optional<HostingRepository> known(Viewer viewer, String path)
    {
        if (viewer.own(path)) {
            return identities.findRepository(viewer.binding().monitoredRepositoryId());
        }
        List<HostingRepository> repositories = identities.findRepositories(viewer.server(), path);
        return repositories.size() == 1 ? Optional.of(repositories.getFirst()).filter(repository -> identities.visibility(repository.id()) != UNKNOWN) : Optional.empty();
    }

    /**
     * Where the host is asked, through the workspace's account. The host just told who can read the repository, which may have changed since
     * it was saved.
     *
     * @param name what the user would name to bring it in
     * @throws ItemUnavailableException when the task may not read there
     */
    HostingTarget target(Viewer viewer, String name, String path)
    {
        WorkspaceHostingRead route = hosting.captureRead(viewer.workspaceId());
        checkState(route.session().accountId() == viewer.binding().accountId() && route.repository().id() == viewer.binding().monitoredRepositoryId()
                && route.session().access().server().equals(viewer.server()), "The workspace's account or repository changed");
        HostingTarget target = viewer.own(path) ? route.target() : new HostingTarget(route.session().access(), connections.resolveRepository(route.session(), path));
        check(viewer, name, target.repository(), Optional.empty());
        return target;
    }

    /** The id of an issue that only members of its project see. */
    private static Optional<Long> membersOnly(Optional<RepositoryIssue> issue)
    {
        return issue.filter(RepositoryIssue::confidential).map(RepositoryIssue::id);
    }

    /** Stops here when the task may not read something in the repository, or only after the user's next message. */
    private void check(Viewer viewer, String name, HostingRepository repository, Optional<Long> membersOnly)
    {
        only(viewer, name, repository, membersOnly).ifPresent(names -> viewer.check(name, names));
        if (!usable(viewer, repository, membersOnly.isPresent())) {
            ItemUnavailableException.refuse(KEPT);
        }
    }

    /**
     * Everything it goes by when only some people can read it; empty when everyone can.
     *
     * @param membersOnly the id of an issue that only members of its project see
     */
    private Optional<List<String>> only(Viewer viewer, String name, HostingRepository repository, Optional<Long> membersOnly)
    {
        Named named = Named.of(name);
        if (!open(viewer, repository)) {
            // Work can have come from the address of an issue that is closed, since Shifting has no other key of it. On GitLab a request has numbers of its own.
            Stream<String> request = named.request() || viewer.server().provider() != GITLAB ? Stream.of(WorkLink.pullRequest(repository.id(), named.number())) : Stream.of();
            Stream<String> issue = named.request() ? Stream.of()
                    : Stream.of(viewer.server().provider().issueUrl(viewer.server().webBaseUrl(), repository.fullPath(), named.number()).toString());
            return Optional.of(Stream.of(Stream.of(name, named.path(), repository.fullPath()), request, issue).flatMap(each -> each).collect(toImmutableList()));
        }
        String address = viewer.server().webBaseUrl() + "/" + repository.fullPath() + "/-/";
        // Naming a public repository brings nothing that its members keep to themselves.
        return membersOnly.map(id -> ImmutableList.<String>builder().add(name, address + "issues/" + named.number(), address + "work_items/" + named.number(),
                WorkItemLink.issueIdentity(viewer.server().host(), id)).addAll(viewer.own(repository.fullPath()) ? ImmutableList.of("#" + named.number()) : ImmutableList.of())
                .build());
    }

    private boolean open(Viewer viewer, HostingRepository repository)
    {
        return viewer.own(repository.fullPath()) || isPublic(repository);
    }

    /** Whether the task's own account could read this line of what is saved: another account may have read it. */
    private boolean reads(Viewer viewer, HostingRepository repository, boolean confidential)
    {
        return usable(viewer, repository, confidential) && (mine(viewer, repository) || !confidential && isPublic(repository));
    }

    /**
     * Whether a saved copy tells the task nothing that it may not read. On GitLab it may hold notes for members only, and it need not say which
     * they are.
     */
    private boolean copies(Viewer viewer, HostingRepository repository)
    {
        boolean mine = mine(viewer, repository);
        return viewer.server().provider() == GITLAB ? mine && !viewer.guarded() : mine || isPublic(repository);
    }

    /** Whether the task's own account read what is saved of the repository. */
    private boolean mine(Viewer viewer, HostingRepository repository)
    {
        return viewer.own(repository.fullPath()) || watching(repository).flatMap(workspace -> workspaces.findHostingBinding(workspace.id()))
                .filter(binding -> binding.accountId() == viewer.binding().accountId()).isPresent();
    }

    /** Whether the task's model account may be given it: one that belongs to a repository gets of others only what everyone reads. */
    private boolean usable(Viewer viewer, HostingRepository repository, boolean confidential)
    {
        return viewer.own(repository.fullPath()) || !confidential && isPublic(repository) || lanes.availableIn(viewer.lane(), watching(repository).map(Workspace::id));
    }

    private Optional<Workspace> watching(HostingRepository repository)
    {
        return workspaces.findByHostingRepositoryId(repository.id());
    }

    private boolean isPublic(HostingRepository repository)
    {
        return identities.visibility(repository.id()) == PUBLIC;
    }

    private static String state(String state, boolean draft, Instant mergedAt)
    {
        // A row that was not synced yet has no state, and is open for the rest of the app too.
        return mergedAt != null ? "merged " + day(mergedAt) : "merged".equalsIgnoreCase(state) ? "merged"
                : state != null && !"open".equalsIgnoreCase(state) ? "closed without merging" : draft ? "open as a draft" : "open";
    }

    private static String state(PrRawDetail raw)
    {
        return state(raw.state(), raw.draft(), raw.mergedAt());
    }

    /** A status such as "Not planned" does not say by itself that the issue is closed. */
    private static String state(IssueStatus status)
    {
        String name = words(status.name());
        return status.closes() && !name.equals("closed") ? "closed as " + name : name;
    }

    private static String state(ClosingPullRequest request)
    {
        return switch (request.state()) {
            case "draft" -> "open as a draft";
            case "closed" -> "closed without merging";
            default -> request.state();
        };
    }

    private static String words(String state)
    {
        return state.toLowerCase(Locale.ROOT).replace('_', ' ');
    }
}
