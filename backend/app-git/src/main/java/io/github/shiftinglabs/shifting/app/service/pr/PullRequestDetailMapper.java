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
package io.github.shiftinglabs.shifting.app.service.pr;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.GithubReviewState;
import io.github.shiftinglabs.shifting.core.domain.PrCheckRunState;
import io.github.shiftinglabs.shifting.core.domain.PrRawDetail;
import io.github.shiftinglabs.shifting.core.domain.PrReviewState;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;

import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;

final class PullRequestDetailMapper
{
    private PullRequestDetailMapper() {}

    /**
     * {@code ciStatus} is the stored row's, GitHub's combined status, so the detail and its card agree; a pull request no summary has
     * read yet shows its runs' verdict.
     */
    static PullRequestDetail toPullRequestDetail(long id, String repo, int number, StoredPrDetail stored, boolean viewerCanWrite,
            Optional<PullRequestDetail.CiStatus> ciStatus)
    {
        PrRawDetail raw = stored.raw();
        return new PullRequestDetail(
                id,
                repo,
                number,
                raw.title(),
                raw.htmlUrl(),
                raw.state(),
                raw.draft(),
                raw.mergeable(),
                raw.mergeableState(),
                raw.author(),
                raw.authorAvatarUrl(),
                raw.createdAt(),
                raw.updatedAt(),
                raw.mergedAt(),
                raw.baseRef(),
                raw.headRef(),
                raw.headSha(),
                raw.body(),
                raw.labels().stream()
                        .map(label -> new PullRequestDetail.Label(label, raw.labelColors().get(label)))
                        .collect(toImmutableList()),
                raw.assignees(),
                raw.milestone(),
                reviewers(stored),
                raw.additions(),
                raw.deletions(),
                raw.changedFiles(),
                countApprovals(stored.reviews()),
                ciStatus.orElseGet(() -> aggregateCiStatus(stored.checkRuns())),
                toActivityItems(stored),
                toCheckRuns(stored.checkRuns()),
                stored.unavailableSections(),
                viewerCanWrite);
    }

    // A workflow re-run by a PR edit adds a new run under the same name on the same commit. The store
    // keeps rows in first-seen order, so the newest run must be picked by id, which GitHub assigns in
    // creation order, not by position.
    static List<PrCheckRunState> dedupeCheckRunsByName(List<PrCheckRunState> checkRuns)
    {
        Map<String, PrCheckRunState> latestByName = new LinkedHashMap<>();
        for (int i = 0; i < checkRuns.size(); i++) {
            PrCheckRunState checkRun = checkRuns.get(i);
            String key = checkRun.name() == null || checkRun.name().isBlank() ? "__anonymous__" + i : checkRun.name();
            latestByName.merge(key, checkRun, (kept, next) -> isNewer(next, kept) ? next : kept);
        }
        return ImmutableList.copyOf(latestByName.values());
    }

    private static boolean isNewer(PrCheckRunState candidate, PrCheckRunState kept)
    {
        return candidate.remoteId() != null && (kept.remoteId() == null || candidate.remoteId() > kept.remoteId());
    }

    static StoredChecks storedChecks(List<PrCheckRunState> checkRuns)
    {
        List<PrCheckRunState> latest = dedupeCheckRunsByName(checkRuns);
        int passed = (int) latest.stream().filter(checkRun -> checkCiStatus(checkRun) == PullRequestDetail.CiStatus.PASSING).count();
        return new StoredChecks(aggregateCiStatus(checkRuns), new PassedChecks(passed, latest.size()), failingCheckNames(checkRuns));
    }

    /** The names of the latest runs that fail, in the order the aggregate CI status reads them. */
    static List<String> failingCheckNames(List<PrCheckRunState> checkRuns)
    {
        return dedupeCheckRunsByName(checkRuns).stream()
                .filter(checkRun -> checkCiStatus(checkRun) == PullRequestDetail.CiStatus.FAILING)
                .map(PrCheckRunState::name)
                .collect(toImmutableList());
    }

    static List<PullRequestDetail.CheckRun> toCheckRuns(List<PrCheckRunState> checkRuns)
    {
        return dedupeCheckRunsByName(checkRuns).stream()
                .map(checkRun -> new PullRequestDetail.CheckRun(
                        checkRun.remoteId(),
                        checkRun.name(),
                        checkRun.status(),
                        checkRun.conclusion(),
                        checkRun.detailsUrl(),
                        checkRun.source(),
                        checkCategory(checkRun),
                        checkRun.startedAt(),
                        checkRun.completedAt()))
                .collect(toImmutableList());
    }

    static int countApprovals(List<PrReviewState> reviews)
    {
        return (int) latestReviews(reviews).values().stream()
                .filter(review -> GithubReviewState.APPROVED.equals(review.state()))
                .count();
    }

    static PullRequestDetail.CiStatus aggregateCiStatus(List<PrCheckRunState> checkRuns)
    {
        List<PullRequestDetail.CiStatus> latest = dedupeCheckRunsByName(checkRuns).stream().map(PullRequestDetailMapper::checkCiStatus).collect(toImmutableList());
        if (latest.isEmpty()) {
            return PullRequestDetail.CiStatus.NONE;
        }
        if (latest.contains(PullRequestDetail.CiStatus.FAILING)) {
            return PullRequestDetail.CiStatus.FAILING;
        }
        if (latest.contains(PullRequestDetail.CiStatus.PENDING)) {
            return PullRequestDetail.CiStatus.PENDING;
        }
        return PullRequestDetail.CiStatus.PASSING;
    }

    /**
     * The stored activity, oldest first, each review with the commit it was made on. Only the stored reviews name that commit: in the
     * stored timeline it would change the hash that tells new activity.
     */
    static List<PullRequestDetail.ActivityItem> toActivityItems(StoredPrDetail stored)
    {
        Map<Long, String> commits = stored.reviews().stream().filter(review -> review.remoteId() != null && review.commitId() != null)
                .collect(toImmutableMap(PrReviewState::remoteId, PrReviewState::commitId, (_, last) -> last));
        return stored.timeline().stream()
                .sorted(Comparator.comparing(PullRequestDetailMapper::time)
                        .thenComparing(event -> Optional.ofNullable(event.remoteId()).orElse(Long.MAX_VALUE)))
                .map(event -> new PullRequestDetail.ActivityItem(event.actor(), event.event(), event.timestamp(), event.body(), event.remoteId(),
                        "reviewed".equals(event.event()) && commits.containsKey(event.remoteId()) ? event.payload().toBuilder().commitSha(commits.get(event.remoteId())).build()
                                : event.payload()))
                .collect(toImmutableList());
    }

    /** Approximation: count "commented" events in the stored timeline window. */
    static int countComments(List<PrTimelineEvent> timeline)
    {
        return (int) timeline.stream()
                .filter(event -> "commented".equals(event.event()))
                .count();
    }

    static Instant latestPushAt(List<PrTimelineEvent> timeline)
    {
        if (timeline == null) {
            return null;
        }
        return timeline.stream()
                .filter(event -> "committed".equals(event.event()) && event.timestamp() != null)
                .map(PrTimelineEvent::timestamp)
                .max(Instant::compareTo)
                .orElse(null);
    }

    private static List<PullRequestDetail.Reviewer> reviewers(StoredPrDetail stored)
    {
        Map<String, PullRequestDetail.Reviewer> out = new LinkedHashMap<>();
        for (String login : stored.raw().requestedReviewers()) {
            out.put(login, new PullRequestDetail.Reviewer(login, null, "PENDING"));
        }
        latestReviews(stored.reviews()).forEach((login, review) -> out.put(login, new PullRequestDetail.Reviewer(login, review.avatarUrl(),
                out.containsKey(login) && askedSinceTheirReview(login, stored) ? "PENDING" : review.state())));
        out.remove(stored.raw().author());
        return ImmutableList.copyOf(out.values());
    }

    /** A review sent from here is stored before the next read takes its author off the requested ones, so the times decide. */
    private static boolean askedSinceTheirReview(String login, StoredPrDetail stored)
    {
        Instant reviewed = stored.reviews().stream()
                .filter(review -> login.equals(review.login()))
                .map(PrReviewState::submittedAt)
                .filter(Objects::nonNull)
                .max(Instant::compareTo)
                .orElse(Instant.EPOCH);
        return stored.timeline().stream()
                .anyMatch(event -> "review_requested".equals(event.event()) && login.equalsIgnoreCase(event.payload().requestedReviewer()) && time(event).isAfter(reviewed));
    }

    /** Each person's latest review. A comment, which is also what GitHub files a reply in a thread as, takes no verdict back. */
    private static Map<String, PrReviewState> latestReviews(List<PrReviewState> reviews)
    {
        Map<String, PrReviewState> latest = new LinkedHashMap<>();
        reviews.stream()
                .filter(review -> review.login() != null && review.state() != null)
                .sorted(Comparator.comparing(review -> Optional.ofNullable(review.submittedAt()).orElse(Instant.EPOCH)))
                .forEach(review -> latest.merge(review.login(), review,
                        (last, next) -> GithubReviewState.COMMENTED.equals(next.state()) && !"PENDING".equals(last.state()) ? last : next));
        return latest;
    }

    private static String checkCategory(PrCheckRunState check)
    {
        if ("queued".equals(check.status()) || "in_progress".equals(check.status())) {
            return "pending";
        }
        return switch (Optional.ofNullable(check.conclusion()).orElse("")) {
            case "success" -> "successful";
            case "failure", "timed_out", "action_required", "startup_failure" -> "failing";
            case "cancelled" -> "cancelled";
            case "skipped" -> "skipped";
            case "neutral", "stale" -> "neutral";
            default -> "pending";
        };
    }

    private static PullRequestDetail.CiStatus checkCiStatus(PrCheckRunState check)
    {
        return switch (checkCategory(check)) {
            case "failing", "cancelled" -> PullRequestDetail.CiStatus.FAILING;
            case "successful", "neutral", "skipped" -> PullRequestDetail.CiStatus.PASSING;
            default -> PullRequestDetail.CiStatus.PENDING;
        };
    }

    private static Instant time(PrTimelineEvent event)
    {
        return event.timestamp() != null ? event.timestamp() : Instant.EPOCH;
    }
}
