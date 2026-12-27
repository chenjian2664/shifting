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
package io.github.shiftinglabs.shifting.agent.spi;

import com.google.common.collect.ImmutableList;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

class TestReviewReplyForm
{
    @ParameterizedTest
    @ValueSource(strings = {
            "done",
            "Fixed in 1a2b3c4d.",
            "done, but the retry stays, the store needs it",
            "done. want it in the docs too?",
            "not yet, only against the test container",
            "I'd keep it: `close()` runs twice when the task is cancelled",
            "done\n```java\none two three four five six seven eight nine ten eleven twelve thirteen fourteen\n```",
    })
    void acceptsAReplyAPersonTypes(String body)
    {
        assertThat(ReviewReplyForm.problem(body, true)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "Done. The cache now drops the entry before it closes the file, and the test covers both orders.",
            "Fixed in 1a2b3c4d: the cache now drops the entry before it closes the file, and a test covers it",
            "Done\n\nThe cache now drops the entry before it closes the file, and the test covers both orders.",
    })
    void refusesDoneFollowedByTheChangeToldAgain(String body)
    {
        assertThat(ReviewReplyForm.problem(body, false)).hasValueSatisfying(problem -> assertThat(problem).contains("retells the change"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"done", "Done.", "fixed!", "Good catch, fixed", "done, thanks", "Yes, removed. Thank you!", "done \uD83D\uDC4D", " updated\n"})
    void aReplyThatOnlySaysItIsDoneNeedsNoReading(String body)
    {
        assertThat(ReviewReplyForm.onlyDone(body)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "not done", "partly done", "done, but the retry stays", "Done: the cache drops the entry", "renamed to retryCount", "Fixed in 1a2b3c4d.", "yes",
            "done, \u4F46\u6CA1\u6709\u6D4B\u8BD5", "done\n```java\nclose();\n```", "on purpose", "why not throw?"})
    void aReplyThatSaysMoreIsReadFirst(String body)
    {
        assertThat(ReviewReplyForm.onlyDone(body)).isFalse();
    }

    @Test
    void givesAnAnswerMoreRoomThanAChangeThatWasMade()
    {
        String words = "word ".repeat(ReviewReplyForm.MAX_DONE_WORDS);
        assertThat(ReviewReplyForm.problem("it " + words, false)).isEmpty();
        assertThat(ReviewReplyForm.problem("it " + words, true)).hasValueSatisfying(problem -> assertThat(problem).contains("26 words", "limit is 25"));
        // The reply's own opening says the change was made, whatever the writer reported.
        assertThat(ReviewReplyForm.problem("Good catch, removed " + words, false)).isPresent();
        assertThat(ReviewReplyForm.problem("it " + "word ".repeat(ReviewReplyForm.MAX_WORDS), false)).isPresent();
    }

    @Test
    void listsTheUsersCommentsAsSamples()
    {
        assertThat(ReviewReplyForm.samples(ImmutableList.of())).isEmpty();
        assertThat(ReviewReplyForm.samples(ImmutableList.of("static import", "why not\nthrow?"))).endsWith("\n- static import\n- why not\n  throw?\n");
    }
}
