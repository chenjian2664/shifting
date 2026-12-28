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
package io.github.shiftinglabs.shifting.app.review;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineComment;
import io.github.shiftinglabs.shifting.core.domain.PrTimelinePayload;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail.ActivityItem;

import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;

import static com.google.common.base.Strings.nullToEmpty;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.lineExcerpt;
import static java.util.Comparator.comparing;
import static java.util.Comparator.reverseOrder;
import static java.util.Objects.requireNonNullElse;
import static java.util.stream.Collectors.joining;

/** What anyone said on a pull request, read from its stored activity, one line each: what a review of it must not say again. */
final class ReviewEarlierComments
{
    private static final int MAX_LISTED = 60;
    // Most comments on a line fit, and a longer one asks first.
    private static final int MAX_LINE_COMMENT_BYTES = 600;
    // The text of a review can hold several asks.
    private static final int MAX_TEXT_BYTES = 2000;

    private ReviewEarlierComments() {}

    /** What is still open first, then the latest. */
    static List<String> of(PullRequestDetail detail, String login)
    {
        List<ActivityItem> said = detail.recentActivity().stream().filter(ReviewEarlierComments::listed)
                .sorted(comparing((ActivityItem item) -> item.payload().resolved()).thenComparing(ReviewEarlierComments::lastAt, reverseOrder()))
                .collect(toImmutableList());
        ImmutableList.Builder<String> lines = ImmutableList.builder();
        said.stream().limit(MAX_LISTED).map(item -> line(item, login)).forEach(lines::add);
        if (said.size() > MAX_LISTED) {
            lines.add("- and " + (said.size() - MAX_LISTED) + " more, resolved or older");
        }
        return lines.build();
    }

    /**
     * Whether an activity is listed: words that everyone may read, as everyone may read what the review posts, and no bot's summary or build note.
     * ponytail: a review bot can fold small asks into its summary, and those are missed; list its text if that shows.
     */
    private static boolean listed(ActivityItem item)
    {
        if (item.payload() == null || item.payload().internal()) {
            return false;
        }
        return switch (nullToEmpty(item.eventType())) {
            case "review_thread" -> !item.payload().comments().isEmpty();
            case "reviewed", "commented" -> !item.payload().actorBot() && !nullToEmpty(item.body()).isBlank();
            default -> false;
        };
    }

    private static Instant lastAt(ActivityItem item)
    {
        List<PrTimelineComment> comments = item.payload().comments();
        return Optional.ofNullable(comments.isEmpty() ? item.timestamp() : comments.getLast().timestamp()).orElse(Instant.EPOCH);
    }

    private static String line(ActivityItem item, String login)
    {
        PrTimelinePayload payload = item.payload();
        if (payload.comments().isEmpty()) {
            return (item.eventType().equals("reviewed") ? "- the text of a review. " : "- the conversation. ") + words(item.actor(), item.body(), MAX_TEXT_BYTES, login);
        }
        PrTimelineComment first = payload.comments().getFirst();
        PrTimelineComment last = payload.comments().getLast();
        return "- " + place(payload) + (payload.resolved() ? ", resolved. " : ", open. ") + words(first.actor(), first.body(), MAX_LINE_COMMENT_BYTES, login)
                + (last == first ? "" : " / last reply by " + words(last.actor(), last.body(), MAX_LINE_COMMENT_BYTES, login));
    }

    private static String place(PrTimelinePayload payload)
    {
        if (payload.path() == null) {
            return "the conversation";
        }
        Integer line = payload.outdated() ? payload.originalLine() : payload.line();
        return payload.path() + (line == null ? "" : ("LEFT".equals(payload.side()) ? " old line " : " line ") + line) + (payload.outdated() ? " before a later push" : "");
    }

    private static String words(String actor, String body, int maximumBytes, String login)
    {
        return (login.equalsIgnoreCase(actor) ? "the user" : requireNonNullElse(actor, "someone")) + ": " + lineExcerpt(unfolded(nullToEmpty(body)), maximumBytes);
    }

    /** A review bot folds away the scripts it ran and its prompts, before and after what it says. */
    private static String unfolded(String body)
    {
        return Arrays.stream(body.split("</details>")).map(part -> part.split("<details", 2)[0]).collect(joining(" "));
    }
}
