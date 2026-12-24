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
package io.github.shiftinglabs.shifting.app.discussion;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.core.domain.PrRawDetail;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineComment;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.PrTimelinePayload;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;

/** Pull request 12 by {@code me} and the review threads on it, as its cached detail holds them. */
public final class ReviewThreadFixtures
{
    public static final Instant CREATED = Instant.parse("2026-10-01T00:00:00Z");
    public static final String REPO = "owner/repo";
    public static final String URL = "https://github.com/owner/repo/pull/12";

    private ReviewThreadFixtures() {}

    public static PullRequest pullRequest()
    {
        return new PullRequest(12, REPO, 12, "Task", "me", URL, CREATED, CREATED, PullRequest.Origin.AUTHORED, ImmutableList.of(), ImmutableMap.of(), false, null, null,
                null, ImmutableList.of(), null, 1, 1, 0, "open", null, null, null, null, CREATED, "branch", null, null, null, null);
    }

    public static StoredPrDetail detail(PrTimelineEvent... timeline)
    {
        PrRawDetail raw = new PrRawDetail(null, null, null, null, null, null, null, null, "Body", ImmutableList.of(), null, ImmutableList.of(), null, false, null,
                "unknown", 0, 0, 0, 0, ImmutableList.of(), "b".repeat(40), "branch", null);
        return new StoredPrDetail(raw, ImmutableList.of(), ImmutableList.copyOf(timeline), ImmutableList.of(), ImmutableList.of(), false);
    }

    public static PrTimelineEvent thread(long id, PrTimelineComment... comments)
    {
        return thread(id, PrTimelinePayload.builder(), comments);
    }

    public static PrTimelineEvent thread(long id, PrTimelinePayload.Builder payload, PrTimelineComment... comments)
    {
        List<PrTimelineComment> withRoot = ImmutableList.<PrTimelineComment>builder()
                .add(new PrTimelineComment(id, "reviewer", null, false, CREATED.plusSeconds(1), "Thread opened.", URL + "#r" + id, null, null, ImmutableList.of()))
                .addAll(ImmutableList.copyOf(comments).stream()
                        .map(comment -> new PrTimelineComment(comment.remoteId(), comment.actor(), null, comment.actorBot(), comment.timestamp(), comment.body(),
                                comment.htmlUrl(), null, id, ImmutableList.of()))
                        .collect(toImmutableList()))
                .build();
        return new PrTimelineEvent(id, "review_thread", "reviewer", CREATED, null, payload.path("src/A.java").line(3).comments(withRoot).build(), Optional.empty());
    }

    public static PrTimelineComment comment(Long id, String actor, boolean bot, String body)
    {
        return new PrTimelineComment(id, actor, null, bot, CREATED.plusSeconds(id), body, URL + "#r" + id, null, null, ImmutableList.of());
    }
}
