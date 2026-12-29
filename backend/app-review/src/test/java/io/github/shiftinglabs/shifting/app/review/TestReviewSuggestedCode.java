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

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.review.ReviewAnchor;
import io.github.shiftinglabs.shifting.core.review.ReviewEvidence;
import io.github.shiftinglabs.shifting.core.review.ReviewInvalidRequestException;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestReviewSuggestedCode
{
    private static final String SUGGESTION = "could one of them take the rows of the others?\n```java\nPool merged = pools.get(0);\nmerged.addAll(pools);\n```";
    private static final ReviewEvidence SOURCE = new ReviewEvidence("E1", "src/main/java/Pool.java L1–L9", "source read from frozen commit abc", "", "");
    private static final ReviewEvidence RUN = new ReviewEvidence("E-command-1", "command output: mvn test", "", "", "");

    @Test
    void codeThatChangesWhatAFileDoesNeedsTheCasesThatCouldBreakIt()
    {
        assertThat(in("src/main/java/Pool.java", SUGGESTION)).isTrue();
        assertThat(in("src/main/java/Pool.java", "```suggestion\nclose(all);\n```", "all.close();")).isTrue();
        // Taking lines out changes what the file does too.
        assertThat(in("src/main/java/Pool.java", "this check can go\n```suggestion\n```", "checkOpen();")).isTrue();
        assertThat(in("pom.xml", "```suggestion\n<scope>test</scope>\n```", "<scope>runtime</scope>")).isTrue();
        assertThat(in("app/pool.py", "```\nreturn pools[0]\n```")).isTrue();
    }

    @Test
    void wordsCommentsTestsAndExamplesNeedNone()
    {
        assertThat(in("src/main/java/Pool.java", "this lookup can go")).isFalse();
        // The same code under another comment, and a comment that goes.
        assertThat(in("src/main/java/Pool.java", "```suggestion\n    // Closes every pool, also when one fails\n    all.close();\n```", "// closes", "all.close();")).isFalse();
        assertThat(in("src/main/java/Pool.java", "```suggestion\n```", "// closes all")).isFalse();
        assertThat(in("src/main/java/Pool.java", "can we add one?\n```java\n@Test\nvoid closesAll()\n{\n    assertThat(pool.open()).isZero();\n}\n```")).isFalse();
        assertThat(in("src/main/java/Pool.java", "this fails:\n```sql\nSELECT 1\n```")).isFalse();
        assertThat(in("src/test/java/TestPool.java", SUGGESTION)).isFalse();
        assertThat(in("docs/pool.md", SUGGESTION)).isFalse();
        assertThat(ReviewSuggestedCode.in(SUGGESTION, Optional.empty())).isFalse();
    }

    @Test
    void theUserReadsTheCasesFirstAndWhetherTheCodeRan()
    {
        ObjectNode arguments = cases("No pool is free", "nothing happens", "nothing happens", "SAME");
        arguments.withArray("codeCases").addObject().put("case", "Two pools\nare free").put("current", "two small pages").put("suggested", "one page").put("result", "BETTER");

        assertThat(told(arguments, SOURCE)).contains("""
                **Hardest cases for the suggested code**

                * **No pool is free.** Now: nothing happens. Suggested: nothing happens.
                * **Two pools are free.** Now: two small pages. Suggested: one page.

                The reviewer found it worse in none of these. It was only read, not run.""");
        assertThat(told(arguments, SOURCE, RUN).orElseThrow()).endsWith("The reviewer found it worse in none of these.");
        assertThat(ReviewSuggestedCode.cases(new ObjectMapper().createObjectNode(), "this lookup can go", anchor("src/main/java/Pool.java"), ImmutableList.of(SOURCE))).isEmpty();
    }

    @Test
    void theCasesOfAnEarlierRevisionGo()
    {
        String cases = told(cases("No pool is free", "nothing happens", "nothing happens", "SAME"), SOURCE).orElseThrow();

        assertThat(ReviewSuggestedCode.withoutCases(cases)).isEmpty();
        assertThat(ReviewSuggestedCode.withoutCases(cases + ReviewSuggestedCode.STEPS + "Input: one pool.")).contains("Input: one pool.");
        assertThat(ReviewSuggestedCode.withoutCases("Input: one pool.")).contains("Input: one pool.");
    }

    @Test
    void codeThatIsOrMayBeWorseIsRefused()
    {
        assertThatThrownBy(() -> told(new ObjectMapper().createObjectNode(), SOURCE)).isInstanceOf(ReviewInvalidRequestException.class)
                .hasMessageContaining("codeCases: this comment suggests code for src/main/java/Pool.java").hasMessageContaining("Assume it was merged and gave a wrong result");
        for (String result : ImmutableList.of("WORSE", "UNKNOWN")) {
            ObjectNode arguments = cases("Two pools are free", "two small pages", "one page", "BETTER");
            arguments.withArray("codeCases").addObject().put("case", "No pool is free").put("current", "nothing happens").put("suggested", "it throws").put("result", result);
            assertThatThrownBy(() -> told(arguments, SOURCE, RUN)).isInstanceOf(ReviewInvalidRequestException.class)
                    .hasMessageContaining("is or may be worse here: No pool is free. Correct comes before clean").hasMessageContaining("MAY_BREAK");
        }
        assertThatThrownBy(() -> told(cases("No pool is free", "nothing", "nothing", "FINE"), SOURCE)).hasMessageContaining("result: use SAME, BETTER, WORSE, or UNKNOWN");
    }

    private static boolean in(String path, String comment, String... current)
    {
        return ReviewSuggestedCode.in(comment, anchor(path, current));
    }

    private static Optional<String> told(ObjectNode arguments, ReviewEvidence... evidence)
    {
        return ReviewSuggestedCode.cases(arguments, SUGGESTION, anchor("src/main/java/Pool.java"), ImmutableList.copyOf(evidence));
    }

    private static ObjectNode cases(String situation, String current, String suggested, String result)
    {
        ObjectNode arguments = new ObjectMapper().createObjectNode();
        arguments.withArray("codeCases").addObject().put("case", situation).put("current", current).put("suggested", suggested).put("result", result);
        return arguments;
    }

    private static Optional<ReviewAnchor> anchor(String path, String... lines)
    {
        return Optional.of(new ReviewAnchor(path, "RIGHT", 1, Math.max(1, lines.length), ImmutableList.copyOf(lines), ImmutableList.of(1)));
    }
}
