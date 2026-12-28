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
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

class TestReviewEarlierComments
{
    private static final Instant NOW = Instant.parse("2026-01-01T00:00:00Z");

    @Test
    void listsLinesReviewTextsAndTheConversationWithWhatIsOpenFirstThenTheLatest()
    {
        assertThat(said(
                thread(line(3).resolved(true), comment("bob", 900, "Rename   this\nfield."), comment("author", 901, "Done.")),
                thread(line(5), comment("bob", 100, "This can throw."), comment("carol", 150, "Agreed."), comment("author", 200, "It cannot.")),
                text("reviewed", "bob", 400, PrTimelinePayload.builder(), "- Consider wrapping the exception.\n- Consider a follow-up for the reader."),
                text("commented", "ME", 300, PrTimelinePayload.builder(), "Could you squash the commits?"),
                thread(line(null).originalLine(7).outdated(true), comment("me", 50, "Why not throw here?")),
                thread(line(8).side("LEFT"), comment(null, 40, "This was needed.")))).containsExactly(
                "- the text of a review. bob: - Consider wrapping the exception. - Consider a follow-up for the reader.",
                "- the conversation. the user: Could you squash the commits?",
                "- src/App.java line 5, open. bob: This can throw. / last reply by author: It cannot.",
                "- src/App.java line 7 before a later push, open. the user: Why not throw here?",
                "- src/App.java old line 8, open. someone: This was needed.",
                "- src/App.java line 3, resolved. bob: Rename this field. / last reply by author: Done.");
    }

    @Test
    void leavesOutWhatAsksForNothingOrIsNotForEveryone()
    {
        PrTimelinePayload.Builder bot = PrTimelinePayload.builder().actorBot(true);
        assertThat(said(
                text("reviewed", "bob", 1, PrTimelinePayload.builder(), " "),
                text("reviewed", "review-bot", 2, bot, "3 comments posted"),
                text("commented", "build-bot", 3, bot, "Coverage went down"),
                text("labeled", "bob", 4, PrTimelinePayload.builder(), "bug"),
                // Only members of a GitLab project see these.
                text("commented", "bob", 5, PrTimelinePayload.builder().state(PrTimelinePayload.INTERNAL), "The customer is ACME"),
                thread(line(3).state(PrTimelinePayload.INTERNAL), comment("bob", 6, "Do not tell them yet")),
                new ActivityItem("bob", "committed", NOW, "Add the loader", null, null))).isEmpty();
    }

    @Test
    void aReviewBotsLineCommentIsWhatItSaysWithoutWhatItFoldsAway()
    {
        assertThat(said(thread(line(5), comment("review-bot", 1, """
                **Minor**

                <details>
                <summary>Script executed</summary>

                rg -n 'valueCount' src | head -100
                </details>

                **Return unknown when a count is missing.** A missing count is read as zero.

                <details><summary>Suggested fix</summary>

                ```diff
                -long count = counts.getOrDefault(id, 0L);
                ```
                </details>
                """)))).containsExactly("- src/App.java line 5, open. review-bot: **Minor** **Return unknown when a count is missing.** A missing count is read as zero.");
    }

    @Test
    void cutsLongWordsAndSaysHowManyMoreThereAre()
    {
        List<String> said = said(IntStream.rangeClosed(1, 63).mapToObj(index -> index == 63
                ? text("reviewed", "bob", 1000, PrTimelinePayload.builder(), "y".repeat(3000))
                : thread(line(index), comment("bob", index, "x".repeat(700)))).toArray(ActivityItem[]::new));

        assertThat(said).hasSize(61);
        assertThat(said.getFirst()).isEqualTo("- the text of a review. bob: " + "y".repeat(1997) + "…");
        assertThat(said.get(1)).isEqualTo("- src/App.java line 62, open. bob: " + "x".repeat(597) + "…");
        assertThat(said.getLast()).isEqualTo("- and 3 more, resolved or older");
    }

    @Test
    void aThreadOnNoLineBelongsToTheConversation()
    {
        assertThat(said(thread(PrTimelinePayload.builder(), comment("bob", 1, "Is this still needed?"), comment("me", 2, "Yes.")))).containsExactly(
                "- the conversation, open. bob: Is this still needed? / last reply by the user: Yes.");
    }

    private static List<String> said(ActivityItem... activity)
    {
        return ReviewEarlierComments.of(new PullRequestDetail(12, "acme/widgets", 42, "Selected pull request", "https://github.com/acme/widgets/pull/42",
                "open", false, null, "unknown", "author", "", NOW, NOW, NOW, "main", "feature", "head", "", ImmutableList.of(), ImmutableList.of(), null,
                ImmutableList.of(), 3, 1, 2, 1, PullRequestDetail.CiStatus.PASSING, ImmutableList.copyOf(activity), ImmutableList.of(), ImmutableList.of(), false), "me");
    }

    private static PrTimelinePayload.Builder line(Integer line)
    {
        return PrTimelinePayload.builder().path("src/App.java").line(line).side("RIGHT");
    }

    private static ActivityItem thread(PrTimelinePayload.Builder payload, PrTimelineComment... comments)
    {
        return new ActivityItem(comments[0].actor(), "review_thread", NOW, null, 1L, payload.comments(ImmutableList.copyOf(comments)).build());
    }

    private static ActivityItem text(String event, String actor, int seconds, PrTimelinePayload.Builder payload, String body)
    {
        return new ActivityItem(actor, event, NOW.plusSeconds(seconds), body, (long) seconds, payload.build());
    }

    private static PrTimelineComment comment(String actor, int seconds, String body)
    {
        return new PrTimelineComment((long) seconds, actor, null, false, NOW.plusSeconds(seconds), body, null, 7L, null, ImmutableList.of());
    }
}
