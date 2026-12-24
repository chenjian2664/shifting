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

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.google.common.collect.ImmutableSet;
import com.google.common.collect.Streams;

import java.util.Optional;
import java.util.Set;
import java.util.function.Supplier;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Failures.message;

/** The JSON arguments an agent passes a native or MCP tool. Each tool words its own refusal, which the agent reads to fix its call. */
public final class ToolArguments
{
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private ToolArguments() {}

    /** The arguments when they are one JSON object; empty for any other JSON value and for text that is not JSON. */
    public static Optional<ObjectNode> object(String arguments)
    {
        try {
            return MAPPER.readTree(arguments) instanceof ObjectNode object ? Optional.of(object) : Optional.empty();
        }
        catch (JsonProcessingException notJson) {
            return Optional.empty();
        }
    }

    /** The arguments as one JSON object; anything else is refused. */
    public static JsonNode require(String arguments)
    {
        return require(arguments, "arguments must be an object");
    }

    /** The arguments as one JSON object; anything else is refused with these words. */
    public static JsonNode require(String arguments, String refusal)
    {
        return object(arguments).orElseThrow(() -> new IllegalArgumentException(refusal));
    }

    /** What a tool reads from its arguments. When it refuses them, the agent hears why, so it can call again. */
    public static <T> T read(String tool, Supplier<T> arguments)
    {
        try {
            return arguments.get();
        }
        catch (IllegalArgumentException refused) {
            throw new IllegalArgumentException("Invalid " + tool + " arguments: " + message(refused), refused);
        }
    }

    /** Refuses arguments that are not exactly these. */
    public static void checkFields(JsonNode arguments, Set<String> fields)
    {
        fields.forEach(field -> checkArgument(arguments.has(field), "missing argument: %s", field));
        arguments.fieldNames().forEachRemaining(field -> checkArgument(fields.contains(field), "unknown argument: %s", field));
    }

    public static String text(JsonNode arguments, String field, int maximumCharacters)
    {
        JsonNode value = arguments.get(field);
        checkArgument(value.isTextual() && !value.asText().isBlank() && value.asText().length() <= maximumCharacters, "%s must be text of at most %s characters", field,
                maximumCharacters);
        return value.asText();
    }

    public static Optional<String> optionalText(JsonNode arguments, String field)
    {
        checkArgument(!arguments.has(field) || arguments.get(field).isTextual(), "%s must be a string", field);
        return arguments.has(field) ? Optional.of(arguments.get(field).textValue()) : Optional.empty();
    }

    /** The user's words when the agent quotes them as {@link ToolSchemas#WORDS}; any other argument besides {@code fields}, which it needs, is refused. */
    public static Optional<String> words(JsonNode arguments, String refusal, String... fields)
    {
        Set<String> allowed = ImmutableSet.<String>builder().add(fields).add("words").build();
        checkArgument(Streams.stream(arguments.fieldNames()).allMatch(allowed::contains) && Stream.of(fields).allMatch(arguments::has), refusal);
        JsonNode words = arguments.path("words");
        if (words.isMissingNode()) {
            return Optional.empty();
        }
        checkArgument(words.isTextual() && !words.asText().isBlank() && words.asText().length() <= ToolSchemas.MAXIMUM_WORDS_CHARACTERS, refusal);
        return Optional.of(words.asText());
    }
}
