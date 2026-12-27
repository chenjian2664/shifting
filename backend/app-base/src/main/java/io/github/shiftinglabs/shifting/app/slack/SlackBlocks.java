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
package io.github.shiftinglabs.shifting.app.slack;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.databind.JsonNode;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.Streams;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.ellipsize;

/**
 * What Slack's blocks say, in which apps write: a line for each part, in the markup that a message's own text has. What only a click in Slack can
 * do is left out, and so are pictures.
 *
 * @param typed whether a person may have typed all of it, so that the text beside the blocks says the same
 */
record SlackBlocks(String words, boolean typed)
{
    static final SlackBlocks NONE = new SlackBlocks("", true);
    /** How much of what stands in one place is kept, in blocks or as text. */
    static final int LENGTH = 8_000;
    /** Where words and further parts stand, in the order Slack shows them. */
    private static final List<String> PARTS = ImmutableList.of("title", "subtitle", "text", "body", "fields", "description", "rows", "elements", "child_blocks", "accessory",
            "actions");

    /** Takes any JSON, since a block of a kind that nobody knew yet must not cost the rest of the message. */
    @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
    static SlackBlocks read(JsonNode listed)
    {
        // A forwarded message has its blocks one level down.
        List<JsonNode> blocks = Streams.stream(listed).flatMap(each -> each.has("message") ? Streams.stream(each.path("message").path("blocks")) : Stream.of(each))
                .collect(toImmutableList());
        List<String> lines = new ArrayList<>();
        for (JsonNode block : blocks) {
            read(block, lines);
        }
        lines.removeIf(String::isBlank);
        return new SlackBlocks(ellipsize(String.join("\n", lines), LENGTH), blocks.stream().allMatch(block -> block.path("type").asText().equals("rich_text")));
    }

    /**
     * The same, once the whole text beside the blocks is known. What a person types stands there with more marks. An app can write the same kind of
     * blocks, with less in its text for the notifications. One that says the same in both, or posts plain text, passes for a person.
     */
    SlackBlocks beside(String text)
    {
        return new SlackBlocks(words, typed && text.length() >= words.length());
    }

    private static void read(JsonNode node, List<String> lines)
    {
        if (node.isTextual()) {
            lines.add(node.textValue());
        }
        else if (node.isArray()) {
            for (JsonNode part : node) {
                read(part, lines);
            }
        }
        else if (node.isObject()) {
            String url = text(node, "url");
            switch (text(node, "type")) {
                case "rich_text_section", "rich_text_quote", "rich_text_preformatted" -> {
                    StringBuilder line = new StringBuilder();
                    node.path("elements").forEach(element -> line.append(inline(element)));
                    lines.add(line.toString());
                }
                case "button" -> {
                    if (!url.isEmpty()) {
                        // Such an address can do something once it is opened, and then the key for that stands in its query.
                        lines.add(link(url.replaceFirst("[?#].*", ""), node.path("text").isTextual() ? text(node, "text") : text(node.path("text"), "text")));
                    }
                }
                default -> {
                    // Only a field of an attachment has a value in words.
                    if (node.path("value").isTextual()) {
                        lines.add((text(node, "title").isEmpty() ? "" : text(node, "title") + ": ") + text(node, "value"));
                    }
                    else {
                        for (String part : PARTS) {
                            read(node.path(part), lines);
                        }
                    }
                }
            }
        }
    }

    private static String inline(JsonNode element)
    {
        return switch (text(element, "type")) {
            case "user" -> "<@" + text(element, "user_id") + ">";
            case "usergroup" -> "<!subteam^" + text(element, "usergroup_id") + ">";
            case "channel" -> "<#" + text(element, "channel_id") + ">";
            case "broadcast" -> "<!" + text(element, "range") + ">";
            case "emoji" -> ":" + text(element, "name") + ":";
            case "link" -> link(text(element, "url"), text(element, "text"));
            case "date" -> text(element, "fallback");
            default -> text(element, "text");
        };
    }

    private static String link(String url, String label)
    {
        return "<" + url + (label.isEmpty() ? "" : "|" + label) + ">";
    }

    private static String text(JsonNode node, String field)
    {
        return node.path(field).asText("");
    }
}
