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

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.datatype.jdk8.Jdk8Module;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentQuestion;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport;
import io.github.shiftinglabs.shifting.agent.spi.ReviewDecision;
import io.github.shiftinglabs.shifting.agent.spi.ReviewReplyForm;
import io.github.shiftinglabs.shifting.agent.spi.ReviewThreadReply;
import io.github.shiftinglabs.shifting.agent.spi.TestRun;
import io.github.shiftinglabs.shifting.agent.spi.ToolSchemas;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;

/**
 * The development report tool's strict input and its receipt. The tool returns the receipt, and Shifting
 * records the report only when the root agent's own live call of the current turn completed with it.
 */
public final class DevelopmentResultTool
{
    public static final String TOOL_NAME = "report_development_result";
    private static final ObjectMapper MAPPER = new ObjectMapper().registerModule(new Jdk8Module()).setSerializationInclusion(JsonInclude.Include.NON_ABSENT);
    private static final Set<String> ARGUMENTS = ImmutableSet.of("readyForDelivery", "message", "reviewReplies", "question", "tests");
    private static final Set<String> REPLY_FIELDS = ImmutableSet.of("commentId", "body", "fixed", "test", "decision");
    private static final Set<String> DECISION_FIELDS = ImmutableSet.of("question", "choices");
    private static final Set<String> CHOICE_FIELDS = ImmutableSet.of("label", "reason", "reply", "change");
    private static final Set<String> TEST_FIELDS = ImmutableSet.of("result", "failing");
    private static final Set<String> QUESTION_FIELDS = ImmutableSet.of("text", "options");
    private static final int MAXIMUM_RECEIPT_LENGTH = 512_000;

    private DevelopmentResultTool() {}

    public static DevelopmentResultReport parse(JsonNode arguments)
    {
        object("arguments", arguments, ARGUMENTS);
        checkArgument(arguments.path("readyForDelivery").isBoolean(), "readyForDelivery must be a boolean");
        return new DevelopmentResultReport(arguments.get("readyForDelivery").booleanValue(), text(arguments, "message"),
                arguments.has("reviewReplies") ? replies(arguments.get("reviewReplies")) : ImmutableList.of(),
                arguments.has("question") ? Optional.of(question(arguments.get("question"))) : Optional.empty(),
                arguments.has("tests") ? Optional.of(tests(arguments.get("tests"))) : Optional.empty());
    }

    public static DevelopmentResultReport parse(JsonNode arguments, ReviewReplies replies)
    {
        DevelopmentResultReport report = parse(arguments);
        checkAllowed(replies, report);
        return report;
    }

    public static Map<String, Object> schema(ReviewReplies replies)
    {
        ImmutableMap.Builder<String, Object> properties = ImmutableMap.<String, Object>builder()
                .put("readyForDelivery", ImmutableMap.of("type", "boolean"))
                .put("message", string(DevelopmentResultReport.MAXIMUM_MESSAGE_LENGTH))
                .put("question", ImmutableMap.of(
                        "type", "object",
                        "properties", ImmutableMap.of(
                                "text", string(DevelopmentQuestion.MAXIMUM_TEXT_LENGTH),
                                "options", ImmutableMap.of("type", "array", "maxItems", DevelopmentQuestion.MAXIMUM_OPTIONS,
                                        "items", string(DevelopmentQuestion.MAXIMUM_OPENING_LENGTH))),
                        "required", ImmutableList.of("text"), "additionalProperties", false,
                        "description", "Only with readyForDelivery=false: the one decision left open when the turn ends, as the user reads it alone "
                                + "in Shifting's Assistant, not in the task; it is not the question card. "
                                + "text is a direct question in plain words, such as Keep the old setting name working for one more release?, "
                                + "with no commit hash, file path, or tool name. options are short answers to click, your recommendation first, such as Keep it and Remove it, "
                                + "each of at most " + DevelopmentQuestion.MAXIMUM_OPTION_LENGTH + " characters unless it is Open and the name of what to open; "
                                + "omit them when the answer needs the user's own words."));
        if (replies != ReviewReplies.NONE) {
            boolean held = replies == ReviewReplies.HELD;
            ImmutableMap.Builder<String, Object> reply = ImmutableMap.<String, Object>builder()
                    .put("commentId", ImmutableMap.of("type", "integer", "minimum", 1))
                    .put("body", string(ReviewThreadReply.MAXIMUM_BODY_LENGTH))
                    .put("fixed", ImmutableMap.of("type", "boolean"));
            if (held) {
                reply.put("test", string(TestRun.MAXIMUM_NAME_LENGTH)).put("decision", decisionSchema());
                properties.put("tests", ImmutableMap.of(
                        "type", "object",
                        "properties", ImmutableMap.of(
                                "result", ImmutableMap.of("type", "string", "enum", Stream.of(TestRun.Result.values()).map(Enum::name).collect(toImmutableList())),
                                "failing", string(TestRun.MAXIMUM_NAME_LENGTH)),
                        "required", ImmutableList.of("result"), "additionalProperties", false,
                        "description", "How the tests that cover your change ended when you ran them here; failing names one that still fails."));
            }
            properties.put("reviewReplies", ImmutableMap.of(
                    "type", "array", "maxItems", DevelopmentResultReport.MAXIMUM_REVIEW_REPLIES,
                    "items", ImmutableMap.of("type", "object", "properties", reply.buildOrThrow(),
                            "required", ImmutableList.of("commentId", "body", "fixed"), "additionalProperties", false),
                    "description", "One reply per review comment this turn was asked to fix; Shifting posts them "
                            + (held ? "once the user sends them." : "after the fix is pushed.")));
        }
        return ToolSchemas.object(properties.buildOrThrow(), "readyForDelivery");
    }

    private static Map<String, Object> decisionSchema()
    {
        return ImmutableMap.of(
                "type", "object",
                "properties", ImmutableMap.of(
                        "question", string(ReviewDecision.MAXIMUM_QUESTION_LENGTH),
                        "choices", ImmutableMap.of("type", "array", "minItems", ReviewDecision.CHOICES, "maxItems", ReviewDecision.CHOICES,
                                "items", ImmutableMap.of("type", "object",
                                        "properties", ImmutableMap.of(
                                                "label", string(ReviewDecision.MAXIMUM_LABEL_LENGTH),
                                                "reason", string(ReviewDecision.MAXIMUM_REASON_LENGTH),
                                                "reply", string(ReviewThreadReply.MAXIMUM_BODY_LENGTH),
                                                "change", ImmutableMap.of("type", "boolean")),
                                        "required", ImmutableList.of("label", "reason", "reply", "change"), "additionalProperties", false))),
                "required", ImmutableList.of("question", "choices"), "additionalProperties", false,
                "description", "Only for a comment whose answer is the user's to decide: the reviewer's question and two answers, your recommendation first. "
                        + "change says whether the code must still change for that answer.");
    }

    public static String receipt(String turnId, DevelopmentResultReport report)
    {
        var result = MAPPER.createObjectNode().put("turnId", turnId);
        ObjectNode reported = MAPPER.valueToTree(report);
        if (report.reviewReplies().isEmpty()) {
            reported.remove("reviewReplies");
        }
        result.set("report", reported);
        return result.toString();
    }

    /** The report a receipt for {@code turnId} carries; any other text is no report. */
    public static Optional<DevelopmentResultReport> readReceipt(String text, String turnId)
    {
        if (text.length() > MAXIMUM_RECEIPT_LENGTH) {
            return Optional.empty();
        }
        try {
            JsonNode receipt = MAPPER.readTree(text);
            if (receipt == null || !receipt.isObject() || receipt.size() != 2
                    || !receipt.path("turnId").isTextual() || !receipt.path("turnId").textValue().equals(turnId) || !receipt.has("report")) {
                return Optional.empty();
            }
            return Optional.of(parse(receipt.get("report")));
        }
        catch (JsonProcessingException | IllegalArgumentException failure) {
            return Optional.empty();
        }
    }

    private static DevelopmentQuestion question(JsonNode value)
    {
        object("question", value, QUESTION_FIELDS);
        JsonNode options = value.path("options");
        checkArgument(options.isMissingNode() || options.isArray(), "options must be an array");
        ImmutableList.Builder<String> answers = ImmutableList.builder();
        options.forEach(option -> {
            checkArgument(option.isTextual(), "each option must be a string");
            answers.add(option.textValue());
        });
        return new DevelopmentQuestion(requiredText(value, "text"), answers.build());
    }

    private static void checkAllowed(ReviewReplies replies, DevelopmentResultReport report)
    {
        checkArgument(replies != ReviewReplies.NONE || report.reviewReplies().isEmpty(), "reviewReplies are only accepted while Auto-Review fix is on");
        checkArgument(replies == ReviewReplies.HELD || report.tests().isEmpty() && report.reviewReplies().stream().noneMatch(reply -> reply.decision().isPresent()),
                "tests and decision are only accepted in a turn Shifting holds for the user");
        checkArgument(replies != ReviewReplies.HELD || !report.readyForDelivery() || report.tests().isPresent()
                        || report.reviewReplies().stream().noneMatch(ReviewThreadReply::fixed),
                "a reply says the code changed, so tests must say how the tests that cover it ended");
        report.reviewReplies().forEach(reply -> {
            checkForm(reply.commentId(), reply.body(), reply.fixed());
            reply.decision().ifPresent(decision -> decision.choices().forEach(choice -> checkForm(reply.commentId(), choice.reply(), choice.change())));
        });
    }

    private static void checkForm(long commentId, String body, boolean done)
    {
        ReviewReplyForm.problem(body, done).ifPresent(problem -> {
            throw new IllegalArgumentException("reviewReplies for comment " + commentId + ": " + problem);
        });
    }

    private static List<ReviewThreadReply> replies(JsonNode value)
    {
        checkArgument(value.isArray() && value.size() <= DevelopmentResultReport.MAXIMUM_REVIEW_REPLIES, "reviewReplies must be an array of at most %s replies",
                DevelopmentResultReport.MAXIMUM_REVIEW_REPLIES);
        ImmutableList.Builder<ReviewThreadReply> replies = ImmutableList.builder();
        value.forEach(reply -> {
            object("each reply", reply, REPLY_FIELDS);
            checkArgument(reply.path("commentId").canConvertToExactIntegral() && reply.path("fixed").isBoolean(), "commentId must be an integer and fixed a boolean");
            replies.add(new ReviewThreadReply(reply.get("commentId").longValue(), requiredText(reply, "body"), reply.get("fixed").booleanValue(),
                    text(reply, "test"), reply.has("decision") ? Optional.of(decision(reply.get("decision"))) : Optional.empty()));
        });
        return replies.build();
    }

    private static ReviewDecision decision(JsonNode value)
    {
        object("decision", value, DECISION_FIELDS);
        checkArgument(value.path("choices").isArray(), "choices must be an array");
        ImmutableList.Builder<ReviewDecision.Choice> choices = ImmutableList.builder();
        value.get("choices").forEach(choice -> {
            object("each choice", choice, CHOICE_FIELDS);
            checkArgument(choice.path("change").isBoolean(), "change must be a boolean");
            choices.add(new ReviewDecision.Choice(requiredText(choice, "label"), requiredText(choice, "reason"), requiredText(choice, "reply"),
                    choice.get("change").booleanValue()));
        });
        return new ReviewDecision(requiredText(value, "question"), choices.build());
    }

    private static TestRun tests(JsonNode value)
    {
        object("tests", value, TEST_FIELDS);
        String result = requiredText(value, "result");
        return new TestRun(Stream.of(TestRun.Result.values()).filter(each -> each.name().equals(result)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("unknown test result: " + result)), text(value, "failing"));
    }

    private static void object(String name, JsonNode value, Set<String> fields)
    {
        checkArgument(value != null && value.isObject(), "%s must be an object", name);
        value.fieldNames().forEachRemaining(field -> checkArgument(fields.contains(field), "unknown argument: %s", field));
    }

    private static Optional<String> text(JsonNode arguments, String name)
    {
        if (!arguments.has(name)) {
            return Optional.empty();
        }
        checkArgument(arguments.get(name).isTextual(), "%s must be a string", name);
        return Optional.of(arguments.get(name).textValue());
    }

    private static String requiredText(JsonNode arguments, String name)
    {
        return text(arguments, name).orElseThrow(() -> new IllegalArgumentException(name + " is required"));
    }

    private static Map<String, Object> string(int maximumLength)
    {
        return ImmutableMap.of("type", "string", "minLength", 1, "maxLength", maximumLength);
    }
}
