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
package io.github.shiftinglabs.shifting.app.notices;

import com.google.common.base.Splitter;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport;
import io.github.shiftinglabs.shifting.app.agent.RelatedPullRequests;
import io.github.shiftinglabs.shifting.app.config.WriteVersion;
import io.github.shiftinglabs.shifting.app.service.recent.PrMovement;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PrActivitySummary;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingProvider;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Comparator.comparing;
import static java.util.Comparator.naturalOrder;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/**
 * Where a task's pull request stands and what happened on it, from stored rows alone, so a card that waits on the user can tell that its
 * pull request moved since it was asked.
 */
@Component
public class PullFacts
{
    /** What the facts are read from. */
    public static final List<String> TABLES = ImmutableList.of("pull_requests", "pr_timeline", "pull_request_task");
    /** Evidence on a decision that only concerns whether a pull request should go in. */
    public static final String REVIEW_OF = "review-of:";
    public static final String NO_REVIEW = REVIEW_OF + "none";
    private static final Set<String> SAID = ImmutableSet.of("commented", "reviewed", "review_commented");
    private static final int SUMMARIZED = 3;
    private static final Splitter PARTS = Splitter.on('|');
    private static final int HEAD = 1;
    private static final int CONFLICT = 2;
    private static final int CHECKS = 3;
    private static final String CLEAN = "clean";
    private static final String PASSING = "passing";
    private static final Pattern SENTENCE = Pattern.compile("(?<=[.!?])\\s+");
    private static final Pattern VERDICT = Pattern.compile("(?i)\\b(?:merge|approve|review|request changes on)\\s+(?:(?:pr|pull request)\\s+)?(?=#|[\\w.-]+/|https?://)"
            + "|\\d\\b\\s+(?:is |looks )?(?:(?:ready|safe) to merge|mergeable|has no merge blockers?)\\b");
    private static final Pattern IMPLICIT_VERDICT = Pattern.compile("(?i)\\b(?:merge|approve|review) (?:it|this)\\b|\\b(?:ready|safe) to merge\\b");

    private final TaskPullRequestOwnership ownership;
    private final PullRequestStore pullRequests;
    private final PrDetailStore details;
    private final WorkspaceStore workspaces;
    private final AgentTurnStore turns;
    private final WriteVersion writes;
    // Read on every poll for each waiting card, so each task's is kept until one of the tables is written.
    private final Map<TaskId, Held> held = new ConcurrentHashMap<>();

    public PullFacts(TaskPullRequestOwnership ownership, PullRequestStore pullRequests, PrDetailStore details, WorkspaceStore workspaces, AgentTurnStore turns, WriteVersion writes)
    {
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.details = requireNonNull(details, "details is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.writes = requireNonNull(writes, "writes is null");
    }

    /**
     * @param facts what can settle a question: its state, newest commit, conflict, finished checks, reviewers, decision and newest words.
     *         Labels and running checks settle nothing and change often, so they are left out.
     */
    public record Standing(PullRequest pull, String facts)
    {
        public Standing
        {
            requireNonNull(pull, "pull is null");
            requireNonNull(facts, "facts is null");
        }
    }

    private record Held(String version, Optional<Standing> standing) {}

    /** One thing that happened, such as "you requested a review from sam", and the words that came with it. */
    public record Change(Instant at, String text, Optional<String> words) {}

    /** The task's own pull request as last synced; empty while it has none. */
    public Optional<Standing> standing(AgentTask task)
    {
        // The version is read before the rows, so a write landing in between makes the next call read them again.
        String version = writes.current(TABLES);
        Held known = held.get(task.id());
        if (known == null || !known.version().equals(version)) {
            known = new Held(version, ownership.linkedPullRequest(task).map(pull -> new Standing(pull, facts(pull))));
            held.put(task.id(), known);
        }
        return known.standing();
    }

    /** A development conversation can review somebody else's pull request without owning its branch. Only its decision follows that request. */
    Optional<String> endedQuestion(AppNotice card)
    {
        if (!card.id().startsWith(WaitingCards.QUESTION) || card.reviewId().isPresent() || card.expiresAt().isPresent()) {
            return Optional.empty();
        }
        if (card.pullRequest().isPresent()) {
            return card.pullRequest().flatMap(PullRequestRef::parse).filter(ref -> ref.repoFullName().equalsIgnoreCase(card.repository()))
                    .flatMap(ref -> stored(card, ref.number())).flatMap(pull -> ended(pull, card.occurredAt()));
        }
        // Only infer a subject for questions that were never assessed for one.
        if (card.report().filter(report -> report.offer().isPresent() || report.evidence().contains(NO_REVIEW)).isPresent()) {
            return Optional.empty();
        }
        String verdict = SENTENCE.split(card.message(), 2)[0];
        Optional<String> subject = card.report().stream().flatMap(report -> report.evidence().stream()).filter(ref -> ref.startsWith(REVIEW_OF))
                .map(ref -> ref.substring(REVIEW_OF.length())).findFirst().or(() -> Optional.of(verdict).filter(text -> VERDICT.matcher(text).find()));
        if (subject.isEmpty() && (!IMPLICIT_VERDICT.matcher(verdict).find() || !RelatedPullRequests.references(card.message(), card.repository()).isEmpty())) {
            return Optional.empty();
        }
        // A review can finish after the merge. A new request made after it, on the other hand, may ask for follow-up work.
        return card.turnId().map(TurnId::valueOf).flatMap(turns::find)
                .filter(turn -> turn.developmentResult().flatMap(DevelopmentResultReport::message)
                        .filter(message -> message.contains(DevelopmentResultReport.PUSH_TOOL_NAME) || message.contains(DevelopmentResultReport.CLOSE_TOOL_NAME)).isEmpty())
                .flatMap(turn -> discussed(card, turn, subject).flatMap(pull -> ended(pull, turn.createdAt())));
    }

    private Optional<PullRequest> discussed(AppNotice card, AgentTurn turn, Optional<String> subject)
    {
        // The verdict names the subject. Its evidence and the rest of the conversation may name other changes it builds on.
        Set<RelatedPullRequests.Ref> refs = subject.map(text -> RelatedPullRequests.references(text, card.repository()))
                .orElseGet(() -> turn.start().stream().flatMap(start -> start.from().stream()).filter(ref -> ref.kind().equals(WorkRef.PULL_REQUEST))
                        .flatMap(ref -> RelatedPullRequests.references(ref.name(), card.repository()).stream()).collect(ImmutableSet.toImmutableSet()));
        if (refs.size() != 1) {
            return Optional.empty();
        }
        RelatedPullRequests.Ref ref = refs.iterator().next();
        if (!ref.repo().equalsIgnoreCase(card.repository())) {
            return Optional.empty();
        }
        // On GitLab #N is an issue, and a github.com URL cannot name a request on an enterprise host.
        return workspaces.findById(card.workspaceId()).filter(workspace -> workspace.provider() == HostingProvider.GITHUB)
                .map(Workspace::server).filter(server -> server.equals(HostingServer.GITHUB_COM) || subject.filter(text -> text.contains("://")).isEmpty())
                .flatMap(_ -> stored(card, ref.number()));
    }

    private Optional<PullRequest> stored(AppNotice card, int number)
    {
        return workspaces.findHostingRepositoryId(card.workspaceId()).flatMap(repository -> pullRequests.findByHostingRepository(repository, number));
    }

    static Optional<String> ended(PullRequest pull, Instant since)
    {
        boolean merged = pull.mergedAt() != null || "merged".equalsIgnoreCase(pull.state());
        if (!merged && !"closed".equalsIgnoreCase(pull.state())) {
            return Optional.empty();
        }
        // A detail read can supply the terminal state without a close time.
        Instant ended = Optional.ofNullable(pull.mergedAt()).or(() -> Optional.ofNullable(pull.closedAt())).orElse(pull.updatedAt());
        return ended.isAfter(since) ? Optional.of(merged ? "the pull request was merged" : "the pull request was closed") : Optional.empty();
    }

    private String facts(PullRequest pull)
    {
        if (pull.mergedAt() != null || pull.closedAt() != null) {
            return pull.mergedAt() != null ? "merged" : "closed";
        }
        String conflict = pull.mergeable() == null ? "" : pull.mergeable() ? CLEAN : "conflict";
        String checks = pull.ciStatus() == null ? "" : switch (pull.ciStatus()) {
            case PASSING -> PASSING;
            case FAILING -> "failing";
            case PENDING, NONE -> "";
        };
        return String.join("|", pull.draft() ? "draft" : "open", Optional.ofNullable(pull.headPushedAt()).map(Instant::toString).orElse(""), conflict, checks,
                pull.requestedReviewers().stream().sorted().collect(joining(",")), Optional.ofNullable(pull.reviewDecision()).orElse(""),
                newestWords(pull).map(Instant::toString).orElse(""));
    }

    /**
     * Whether what was asked on {@code before} at {@code since} may no longer hold. A pull request whose merge or checks are still being
     * worked out says nothing yet, a good answer after that was to be expected, and a commit made before the question is the asking turn's.
     */
    public static boolean moved(Optional<String> before, Optional<String> now, Instant since)
    {
        if (now.isEmpty() || before.isEmpty()) {
            return now.isPresent();
        }
        List<String> old = PARTS.splitToList(before.orElseThrow());
        List<String> current = PARTS.splitToList(now.orElseThrow());
        if (old.size() != current.size()) {
            return true;
        }
        for (int part = 0; part < current.size(); part++) {
            String value = current.get(part);
            if (value.equals(old.get(part))) {
                continue;
            }
            boolean expected = switch (part) {
                case HEAD -> value.isEmpty() || !Instant.parse(value).isAfter(since);
                case CONFLICT, CHECKS -> value.isEmpty() || old.get(part).isEmpty() && (value.equals(CLEAN) || value.equals(PASSING));
                default -> false;
            };
            if (!expected) {
                return true;
            }
        }
        return false;
    }

    /** Whether the checks finished and passed since the question was asked on {@code before}. */
    static boolean nowPassing(String before, String now)
    {
        List<String> old = PARTS.splitToList(before);
        List<String> current = PARTS.splitToList(now);
        return old.size() > CHECKS && current.size() > CHECKS && !old.get(CHECKS).equals(PASSING) && current.get(CHECKS).equals(PASSING);
    }

    /** The commit the pull request was last seen at; empty until its page was read. */
    Optional<String> head(PullRequest pull)
    {
        return details.find(pull.id()).map(detail -> detail.raw().headSha());
    }

    /** When a person last commented or reviewed: the card's summary can know it before the timeline is read again. */
    private Optional<Instant> newestWords(PullRequest pull)
    {
        Stream<Instant> summary = Optional.ofNullable(pullRequests.findActivities(ImmutableSet.of(pull.id())).get(pull.id())).stream()
                .filter(activity -> SAID.contains(activity.event()) && activity.actor().filter(PrMovement::bot).isEmpty()).map(PrActivitySummary::timestamp);
        return Stream.concat(summary, timeline(pull).stream().flatMap(event -> event.event().equals("review_thread")
                        ? event.payload().comments().stream().filter(comment -> !comment.actorBot() && !PrMovement.bot(comment.actor())).map(comment -> comment.timestamp())
                        : Stream.of(event).filter(said -> SAID.contains(said.event()) && !bot(said)).map(PrTimelineEvent::timestamp)))
                .filter(at -> at != null).max(naturalOrder());
    }

    private List<PrTimelineEvent> timeline(PullRequest pull)
    {
        return details.find(pull.id()).map(StoredPrDetail::timeline).orElse(ImmutableList.of());
    }

    /** What people did on the pull request after {@code since}, oldest first. The user's own steps say "you". */
    public List<Change> changes(PullRequest pull, Instant since)
    {
        List<Change> changes = new ArrayList<>();
        for (PrTimelineEvent event : timeline(pull)) {
            if (event.event().equals("review_thread")) {
                event.payload().comments().stream().filter(comment -> !comment.actorBot() && !PrMovement.bot(comment.actor())).forEach(comment ->
                        add(changes, comment.timestamp(), since, who(pull, comment.actor()) + " commented on the code", comment.body()));
            }
            else if (!bot(event)) {
                did(event).ifPresent(did -> add(changes, event.timestamp(), since, event.event().equals("committed") ? did : who(pull, event.actor()) + " " + did,
                        SAID.contains(event.event()) ? event.body() : null));
            }
        }
        return changes.stream().sorted(comparing(Change::at)).collect(toImmutableList());
    }

    private static void add(List<Change> changes, Instant at, Instant since, String text, String words)
    {
        if (at != null && at.isAfter(since)) {
            changes.add(new Change(at, text, Optional.ofNullable(words).filter(said -> !said.isBlank())));
        }
    }

    private static Optional<String> did(PrTimelineEvent event)
    {
        String reviewer = Optional.ofNullable(event.payload().requestedReviewer()).orElse("a team");
        return Optional.ofNullable(switch (event.event()) {
            case "review_requested" -> "requested a review from " + reviewer;
            case "review_request_removed" -> "took back the review request for " + reviewer;
            case "commented" -> "commented";
            case "reviewed" -> "APPROVED".equalsIgnoreCase(event.payload().state()) ? "approved it"
                    : "CHANGES_REQUESTED".equalsIgnoreCase(event.payload().state()) ? "asked for changes" : "reviewed it";
            case "committed" -> "new commits were pushed";
            case "head_ref_force_pushed" -> "pushed the branch again";
            case "ready_for_review" -> "marked it ready for review";
            case "convert_to_draft" -> "turned it back into a draft";
            case "merged" -> "merged it";
            case "closed" -> "closed it";
            case "reopened" -> "reopened it";
            default -> null;
        });
    }

    /**
     * What moved since a question was asked on {@code before} at {@code since}, in one line, such as "you requested reviews from alex and
     * sam". The stored timeline can lag behind the facts, so it can only say that the pull request changed.
     */
    public String summary(Standing now, Optional<String> before, Instant since)
    {
        String asked = " requested a review from ";
        Map<String, List<String>> parts = new LinkedHashMap<>();
        for (Change change : changes(now.pull(), since)) {
            int split = change.text().indexOf(asked);
            List<String> reviewers = parts.computeIfAbsent(split < 0 ? change.text() : change.text().substring(0, split), _ -> new ArrayList<>());
            if (split >= 0) {
                reviewers.add(change.text().substring(split + asked.length()));
            }
        }
        // The timeline has no line for a conflict or for checks.
        List<String> old = before.map(PARTS::splitToList).orElse(ImmutableList.of());
        List<String> current = PARTS.splitToList(now.facts());
        if (old.size() == current.size() && old.size() > CHECKS) {
            if (!old.get(CONFLICT).equals(current.get(CONFLICT)) && !current.get(CONFLICT).isEmpty() && !(old.get(CONFLICT).isEmpty() && current.get(CONFLICT).equals(CLEAN))) {
                parts.put(current.get(CONFLICT).equals(CLEAN) ? "the conflicts are gone" : "the branch now has conflicts", ImmutableList.of());
            }
            if (!old.get(CHECKS).equals(current.get(CHECKS)) && !current.get(CHECKS).isEmpty()) {
                parts.put(current.get(CHECKS).equals(PASSING) ? "the checks pass now" : "the checks fail now", ImmutableList.of());
            }
        }
        if (parts.isEmpty()) {
            return "the pull request changed";
        }
        return and(Stream.concat(parts.entrySet().stream().limit(SUMMARIZED).map(part -> switch (part.getValue().size()) {
            case 0 -> part.getKey();
            case 1 -> part.getKey() + asked + part.getValue().getFirst();
            default -> part.getKey() + " requested reviews from " + and(part.getValue().stream().distinct().collect(toImmutableList()));
        }), parts.size() > SUMMARIZED ? Stream.of("more happened") : Stream.empty()).collect(toImmutableList()));
    }

    private static String and(List<String> items)
    {
        return items.size() == 1 ? items.getFirst() : String.join(", ", items.subList(0, items.size() - 1)) + " and " + items.getLast();
    }

    private static String who(PullRequest pull, String actor)
    {
        String name = Optional.ofNullable(actor).orElse("someone");
        return pull.origin() == PullRequest.Origin.AUTHORED && name.equalsIgnoreCase(pull.author()) ? "you" : name;
    }

    private static boolean bot(PrTimelineEvent event)
    {
        return event.payload().actorBot() || PrMovement.bot(event.actor());
    }
}
