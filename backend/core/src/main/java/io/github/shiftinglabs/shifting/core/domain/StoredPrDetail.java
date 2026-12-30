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
package io.github.shiftinglabs.shifting.core.domain;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;

import java.util.List;
import java.util.Set;

import static java.util.Objects.requireNonNull;

public record StoredPrDetail(
        PrRawDetail raw,
        List<PrReviewState> reviews,
        List<PrTimelineEvent> timeline,
        List<PrCheckRunState> checkRuns,
        List<String> unavailableSections,
        boolean viewerCanWrite)
{
    public static final String REVIEWS = "reviews";
    public static final String CHECKS = "checks";
    public static final String TIMELINE = "timeline";
    public static final String COMMENTS = "comments";
    public static final String COMMITS = "commits";
    public static final String REVIEW_THREADS = "reviewThreads";
    public static final String REACTIONS = "reactions";

    private static final List<String> TIMELINE_SOURCES = ImmutableList.of(TIMELINE, COMMENTS, COMMITS, REVIEW_THREADS, REACTIONS);
    private static final Set<String> MERGE_ASKED = ImmutableSet.of("auto_merge_enabled", "auto_rebase_enabled", "auto_squash_enabled", "added_to_merge_queue");
    private static final Set<String> MERGE_TAKEN_BACK = ImmutableSet.of("auto_merge_disabled", "removed_from_merge_queue", "closed", "merged", "convert_to_draft");

    /** A request of which only its metadata was read. */
    public static StoredPrDetail unread(PrRawDetail raw)
    {
        return new StoredPrDetail(raw, ImmutableList.of(), ImmutableList.of(), ImmutableList.of(),
                ImmutableList.of(REVIEWS, TIMELINE, COMMENTS, COMMITS, REVIEW_THREADS, REACTIONS, CHECKS), false);
    }

    public StoredPrDetail
    {
        requireNonNull(raw, "raw is null");
        reviews = ImmutableList.copyOf(reviews);
        timeline = ImmutableList.copyOf(timeline);
        checkRuns = ImmutableList.copyOf(checkRuns);
        unavailableSections = ImmutableList.copyOf(unavailableSections);
    }

    /**
     * Whether every source behind a section answered. A section that failed
     * arrives as an empty list, which is indistinguishable from "the provider says
     * there are none" — so callers that would delete rows the list omits must
     * check this first.
     */
    public boolean reviewsComplete()
    {
        return !unavailableSections.contains(REVIEWS);
    }

    public boolean timelineComplete()
    {
        return timelineComplete(unavailableSections);
    }

    public static boolean timelineComplete(List<String> unavailableSections)
    {
        return TIMELINE_SOURCES.stream().noneMatch(unavailableSections::contains);
    }

    public boolean checkRunsComplete()
    {
        return !unavailableSections.contains(CHECKS);
    }

    /**
     * Whether the host may merge it without another click: somebody told it to, by itself or through the merge queue, and nothing took that back
     * since, or the timeline that would tell could not be read.
     */
    public boolean mayMergeByItself()
    {
        return unavailableSections.contains(TIMELINE) || timeline.stream().filter(event -> MERGE_ASKED.contains(event.event()) || MERGE_TAKEN_BACK.contains(event.event()))
                .reduce((_, later) -> later).filter(event -> MERGE_ASKED.contains(event.event())).isPresent();
    }
}
