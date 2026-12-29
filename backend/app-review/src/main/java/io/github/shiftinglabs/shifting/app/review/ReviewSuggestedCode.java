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

import com.fasterxml.jackson.databind.JsonNode;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.review.ReviewAnchor;
import io.github.shiftinglabs.shifting.core.review.ReviewEvidence;
import io.github.shiftinglabs.shifting.core.review.ReviewInvalidRequestException;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.review.ReviewContextReader.COMMAND_EVIDENCE_SOURCE;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.array;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.choice;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.text;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.oneLine;

/**
 * Code that a comment suggests in place of code that works today. It must be right wherever the current code is, so its reviewer names the cases most
 * likely to make it worse and says what both versions do there. Code that is worse in one of them, or may be, is refused, and the user reads the
 * others before posting.
 */
final class ReviewSuggestedCode
{
    static final int MAX_CASES = 6;
    static final int MAX_CASE = 400;
    /** Opens what follows the cases in a walkthrough. */
    static final String STEPS = "\n\n**Step by step**\n\n";
    private static final String CASES = "**Hardest cases for the suggested code**\n\n";
    private static final Pattern BLOCK = Pattern.compile("(?ms)^\\h*(?:```|~~~)(\\w*)[^\\n]*\\n(.*?)^\\h*(?:```|~~~)");
    private static final Pattern COMMENT = Pattern.compile("//|/\\*|\\*|#|<!--|--");
    private static final Pattern TEST = Pattern.compile("@(?:\\w*Test)\\b|\\bassert\\w*\\s*\\(|\\bdef test_|\\b(?:describe|it|test)\\(");
    // Examples and wording beside the code, such as a query, its output or a release note.
    private static final Pattern NOT_CODE = Pattern.compile("(?i)markdown|md|text|txt|sql|json|console|bash|sh");

    private ReviewSuggestedCode() {}

    /** How the suggested code does in a case, against the code that is there. */
    enum Result
    {
        SAME,
        BETTER,
        WORSE,
        UNKNOWN
    }

    /** Whether a comment holds code that would change what a file does, other than a test or a document. */
    static boolean in(String comment, Optional<ReviewAnchor> anchor)
    {
        if (anchor.filter(lines -> ReviewTestPaths.product(lines.path())).isEmpty()) {
            return false;
        }
        List<String> current = statements(anchor.orElseThrow().excerpt().stream());
        return BLOCK.matcher(comment).results().anyMatch(block -> {
            List<String> code = statements(block.group(2).lines());
            if (block.group(1).equals("suggestion")) {
                return !code.equals(current);
            }
            return !code.isEmpty() && !NOT_CODE.matcher(block.group(1)).matches() && !TEST.matcher(block.group(2)).find();
        });
    }

    /**
     * What the user reads before posting such a comment: the cases tried, and whether the code ran. Empty for a comment without such code.
     *
     * @throws ReviewInvalidRequestException when no case was tried, or the code is or may be worse in one
     */
    static Optional<String> cases(JsonNode arguments, String comment, Optional<ReviewAnchor> anchor, List<ReviewEvidence> evidence)
    {
        if (!in(comment, anchor)) {
            return Optional.empty();
        }
        List<JsonNode> cases = arguments.has("codeCases") ? array(arguments, "codeCases", MAX_CASES) : ImmutableList.of();
        if (cases.isEmpty()) {
            throw new ReviewInvalidRequestException("codeCases: this comment suggests code for " + anchor.orElseThrow().path()
                    + ". Assume it was merged and gave a wrong result, look for the case, and say what the current and the new code do there. "
                    + "Do not suggest code you cannot do that for");
        }
        List<String> told = new ArrayList<>();
        List<String> worse = new ArrayList<>();
        for (JsonNode value : cases) {
            String situation = sentence(value, "case");
            told.add("* **" + situation + "** Now: " + sentence(value, "current") + " Suggested: " + sentence(value, "suggested"));
            switch (choice(value, "result", Result.class, "SAME, BETTER, WORSE, or UNKNOWN")) {
                case WORSE, UNKNOWN -> worse.add(situation);
                case SAME, BETTER -> {}
            }
        }
        if (!worse.isEmpty()) {
            throw new ReviewInvalidRequestException("codeCases: the new code is or may be worse here: " + String.join(" ", worse)
                    + " Correct comes before clean, so do not suggest it: reject a cleanup as MAY_BREAK; "
                    + "for a defect, take the code out of the body and say in words what should change");
        }
        boolean ran = evidence.stream().anyMatch(item -> item.source().startsWith(COMMAND_EVIDENCE_SOURCE));
        return Optional.of(CASES + String.join("\n", told)
                + "\n\nThe reviewer found it worse in none of these." + (ran ? "" : " It was only read, not run."));
    }

    /** A walkthrough without its cases. A reviewer that revises a finding may pass back what it read, and those cases are about the earlier code. */
    static Optional<String> withoutCases(String walkthrough)
    {
        if (!walkthrough.startsWith(CASES)) {
            return Optional.of(walkthrough);
        }
        int steps = walkthrough.indexOf(STEPS);
        return steps < 0 ? Optional.empty() : Optional.of(walkthrough.substring(steps + STEPS.length()));
    }

    private static String sentence(JsonNode value, String field)
    {
        String words = oneLine(text(value, field, MAX_CASE));
        return words.endsWith(".") ? words : words + ".";
    }

    /** The lines that do something: without blank lines, comments and indentation. */
    private static List<String> statements(Stream<String> lines)
    {
        return lines.map(String::strip).filter(line -> !line.isEmpty() && !COMMENT.matcher(line).lookingAt()).collect(toImmutableList());
    }
}
