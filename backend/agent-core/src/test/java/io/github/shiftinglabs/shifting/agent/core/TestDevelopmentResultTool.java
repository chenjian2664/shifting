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
package io.github.shiftinglabs.shifting.agent.core;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentQuestion;
import io.github.shiftinglabs.shifting.agent.spi.ReviewDecision;
import io.github.shiftinglabs.shifting.agent.spi.ReviewThreadReply;
import io.github.shiftinglabs.shifting.agent.spi.TestRun;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestDevelopmentResultTool
{
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void reportsRoundTripWithoutChangingReadiness()
            throws Exception
    {
        for (boolean ready : ImmutableList.of(false, true)) {
            var report = DevelopmentResultTool.parse(json.readTree("""
                    {"readyForDelivery":%s,"message":"Development result"}
                    """.formatted(ready)));
            assertThat(report.readyForDelivery()).isEqualTo(ready);
            assertThat(report.message()).contains("Development result");
            assertThat(DevelopmentResultTool.readReceipt(DevelopmentResultTool.receipt("turn-1", report), "turn-1")).contains(report);
            // A receipt from another turn is no report for this one.
            assertThat(DevelopmentResultTool.readReceipt(DevelopmentResultTool.receipt("turn-1", report), "turn-2")).isEmpty();
        }
        assertThat(DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":false}")).message()).isEmpty();
    }

    @Test
    void anOpenDecisionIsAskedAsItsOwnQuestion()
            throws Exception
    {
        var report = DevelopmentResultTool.parse(json.readTree("""
                {"readyForDelivery":false,"message":"Two callers still read the old setting name.",
                 "question":{"text":"Keep the old setting name?","options":["Keep it","Remove it"]}}
                """), ReviewReplies.NONE);
        assertThat(report.question()).hasValue(new DevelopmentQuestion("Keep the old setting name?", ImmutableList.of("Keep it", "Remove it")));
        assertThat(DevelopmentResultTool.readReceipt(DevelopmentResultTool.receipt("turn-1", report), "turn-1")).contains(report);
        assertThat(DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":false,\"question\":{\"text\":\"Which name?\"}}")).question())
                .hasValueSatisfying(question -> assertThat(question.options()).isEmpty());
        assertThat(json.valueToTree(DevelopmentResultTool.schema(ReviewReplies.NONE)).at("/properties/question/required")).isEqualTo(json.readTree("[\"text\"]"));

        for (String question : ImmutableList.of("{\"options\":[\"Yes\"]}", "{\"text\":\" \"}", "{\"text\":\"Go?\",\"options\":[\"a\",\"b\",\"c\",\"d\"]}",
                "{\"text\":\"Go?\",\"options\":[1]}", "{\"text\":\"Go?\",\"why\":\"x\"}", "{\"text\":\"%s\"}".formatted("x".repeat(DevelopmentQuestion.MAXIMUM_TEXT_LENGTH + 1)))) {
            assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":false,\"question\":" + question + "}")))
                    .isInstanceOf(IllegalArgumentException.class);
        }
        // A ready turn waits on nothing.
        assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":true,\"question\":{\"text\":\"Push it?\"}}")))
                .hasMessage("a ready report has no open question");
    }

    @Test
    void anAnswerIsShortUnlessItNamesWhatToOpen()
            throws Exception
    {
        String open = "Open https://demo.slack.com/archives/C0123ABCDEF/p1797079000000001";
        assertThat(DevelopmentResultTool.parse(json.readTree(asking(open))).question().orElseThrow().options()).containsExactly(open);
        assertThat(json.valueToTree(DevelopmentResultTool.schema(ReviewReplies.NONE)).at("/properties/question/properties/options/items/maxLength").asInt()).isEqualTo(200);

        assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree(asking("x".repeat(41))))).hasMessage("option exceeds 40 characters");
        assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree(asking("Open " + "x".repeat(196))))).hasMessage("option exceeds 200 characters");
    }

    private static String asking(String answer)
    {
        return "{\"readyForDelivery\":false,\"question\":{\"text\":\"May I read it?\",\"options\":[\"" + answer + "\"]}}";
    }

    @Test
    void reviewRepliesAreAcceptedOnlyWhileReviewFixIsOn()
            throws Exception
    {
        var input = json.readTree("""
                {"readyForDelivery":true,"reviewReplies":[
                  {"commentId":42,"body":"Renamed it","fixed":true},{"commentId":43,"body":"Kept the name: it is public API.","fixed":false}]}
                """);
        var report = DevelopmentResultTool.parse(input, ReviewReplies.POSTED);
        assertThat(report.reviewReplies()).containsExactly(
                new ReviewThreadReply(42, "Renamed it", true), new ReviewThreadReply(43, "Kept the name: it is public API.", false));
        assertThatThrownBy(() -> DevelopmentResultTool.parse(input, ReviewReplies.NONE)).hasMessageContaining("only accepted while Auto-Review fix is on");

        assertThat(DevelopmentResultTool.readReceipt(DevelopmentResultTool.receipt("turn-1", report), "turn-1")).contains(report);
        assertThat(DevelopmentResultTool.receipt("turn-1", DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":true}")))).doesNotContain("reviewReplies");

        assertThat(DevelopmentResultTool.schema(ReviewReplies.NONE).toString()).doesNotContain("reviewReplies");
        var replySchema = json.valueToTree(DevelopmentResultTool.schema(ReviewReplies.POSTED)).at("/properties/reviewReplies/items");
        assertThat(replySchema.path("required")).isEqualTo(json.readTree("[\"commentId\",\"body\",\"fixed\"]"));
        for (String reply : ImmutableList.of("{\"commentId\":\"42\",\"body\":\"x\",\"fixed\":true}", "{\"commentId\":42,\"body\":\"x\"}",
                "{\"commentId\":42,\"body\":\"x\",\"fixed\":true,\"resolve\":true}", "{\"commentId\":0,\"body\":\"x\",\"fixed\":true}")) {
            assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":true,\"reviewReplies\":[" + reply + "]}"), ReviewReplies.POSTED))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void onlyHeldWorkReportsItsTestsAndLeavesADecisionToTheUser()
            throws Exception
    {
        String decision = """
                {"question":"Retry a 404 too?","choices":[{"label":"Only a 503","reason":"A 404 does not come back.","reply":"only a 503, a 404 stays","change":false},
                  {"label":"Both","reason":"Some mirrors lag.","reply":"both now","change":true}]}""";
        var input = json.readTree("""
                {"readyForDelivery":true,"tests":{"result":"PASSED"},"reviewReplies":[{"commentId":42,"body":"done","fixed":true,"test":"TestRetry"},
                  {"commentId":43,"body":"only a 503, a 404 stays","fixed":false,"decision":%s}]}
                """.formatted(decision));
        var report = DevelopmentResultTool.parse(input, ReviewReplies.HELD);
        assertThat(report.tests()).hasValue(new TestRun(TestRun.Result.PASSED, Optional.empty()));
        assertThat(report.reviewReplies()).containsExactly(new ReviewThreadReply(42, "done", true, Optional.of("TestRetry"), Optional.empty()),
                new ReviewThreadReply(43, "only a 503, a 404 stays", false, Optional.empty(), Optional.of(new ReviewDecision("Retry a 404 too?", ImmutableList.of(
                        new ReviewDecision.Choice("Only a 503", "A 404 does not come back.", "only a 503, a 404 stays", false),
                        new ReviewDecision.Choice("Both", "Some mirrors lag.", "both now", true))))));
        assertThat(DevelopmentResultTool.readReceipt(DevelopmentResultTool.receipt("turn-1", report), "turn-1")).contains(report);
        assertThat(DevelopmentResultTool.schema(ReviewReplies.HELD).toString()).contains("choices", "failing", "once the user sends them");

        assertThatThrownBy(() -> DevelopmentResultTool.parse(input, ReviewReplies.POSTED)).hasMessageContaining("only accepted in a turn Shifting holds");
        assertThat(DevelopmentResultTool.schema(ReviewReplies.POSTED).toString()).doesNotContain("choices", "failing");

        String changed = "\"reviewReplies\":[{\"commentId\":42,\"body\":\"done\",\"fixed\":true}]}";
        assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":true," + changed), ReviewReplies.HELD)).hasMessageContaining("tests must say");
        assertThat(DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":true," + changed), ReviewReplies.POSTED).tests()).isEmpty();

        // Work whose tests fail is never ready, and a comment the user decides on is not fixed yet.
        String failed = "\"tests\":{\"result\":\"FAILED\",\"failing\":\"TestRetry\"}";
        assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":true," + failed + "}"), ReviewReplies.HELD)).hasMessageContaining("not ready");
        assertThat(DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":false," + failed + "}"), ReviewReplies.HELD).tests().orElseThrow().failing())
                .contains("TestRetry");
        for (String reply : ImmutableList.of("\"fixed\":true,\"decision\":" + decision, "\"fixed\":false,\"decision\":{\"question\":\"Go?\",\"choices\":[]}",
                "\"fixed\":false,\"decision\":" + decision.replace("both now", "word ".repeat(60).strip()))) {
            String replies = "\"reviewReplies\":[{\"commentId\":42,\"body\":\"x\"," + reply + "}]";
            assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":true," + replies + "}"), ReviewReplies.HELD))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void aReasonNamesThePartOfTheReportThatIsWrong()
    {
        String reply = "\"reviewReplies\":[{\"commentId\":42,\"fixed\":false,\"body\":";
        ImmutableMap.<String, String>builder()
                .put("\"question\":\"Which name?\"", "question must be an object")
                .put("\"question\":{\"text\":\"Which name?\",\"options\":[\"a\",\"b\",\"c\",\"d\"]}", "a question has at most 3 options")
                .put("\"tests\":\"PASSED\"", "tests must be an object")
                .put("\"reviewReplies\":{}", "reviewReplies must be an array of at most 10 replies")
                .put("\"reviewReplies\":[\"done\"]", "each reply must be an object")
                .put(reply + "\"" + "x".repeat(4001) + "\"}]", "body exceeds 4000 characters")
                .put(reply + "\"x\",\"decision\":\"Retry it?\"}]", "decision must be an object")
                .put(reply + "\"x\",\"decision\":{\"question\":\"Retry it?\",\"choices\":[\"yes\",\"no\"]}}]", "each choice must be an object")
                .buildOrThrow()
                .forEach((part, reason) -> assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":false," + part + "}"))).as(part)
                        .isInstanceOf(IllegalArgumentException.class).hasMessage(reason));
    }

    @Test
    void aLongReviewReplyIsSentBackButAStoredOneStillReads()
            throws Exception
    {
        String report = "{\"readyForDelivery\":true,\"reviewReplies\":[{\"commentId\":42,\"body\":\"" + "word ".repeat(30) + "\",\"fixed\":true}]}";
        assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree(report), ReviewReplies.POSTED))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("comment 42").hasMessageContaining("30 words");
        assertThat(DevelopmentResultTool.readReceipt("{\"turnId\":\"turn-1\",\"report\":" + report + "}", "turn-1")).isPresent();
    }

    @Test
    void reportsCannotSetDeliveryPolicy()
            throws Exception
    {
        for (String value : ImmutableList.of("local_changes", "commits", "draft", "ci")) {
            String report = """
                    {"readyForDelivery":true,"stopAfter":"%s"}
                    """.formatted(value);
            assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree(report)))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessage("unknown argument: stopAfter");
            assertThat(DevelopmentResultTool.readReceipt("{\"turnId\":\"turn-1\",\"report\":" + report + "}", "turn-1")).isEmpty();
        }
    }

    @Test
    void malformedReceiptsNeverBecomeReady()
            throws Exception
    {
        for (String text : ImmutableList.of("", "null", "{}", "true", "broken", "{\"turnId\":\"turn-1\",\"report\":{}}",
                "{\"turnId\":\"turn-1\",\"report\":{\"readyForDelivery\":\"true\"}}")) {
            assertThat(DevelopmentResultTool.readReceipt(text, "turn-1")).isEmpty();
        }
        assertThatThrownBy(() -> DevelopmentResultTool.parse(json.readTree("{\"readyForDelivery\":true,\"message\":\" \"}")))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
