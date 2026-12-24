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
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;

import java.io.UncheckedIOException;
import java.util.Map;

/** Object input schemas shared by native and MCP tools. */
public final class ToolSchemas
{
    public static final int MAXIMUM_WORDS_CHARACTERS = 2_000;
    /** The property in which an agent quotes the user, so a write they asked for needs no card. */
    public static final ImmutableMap<String, Object> WORDS = ImmutableMap.of("type", "string", "minLength", 1, "maxLength", MAXIMUM_WORDS_CHARACTERS,
            "description", "The user's exact words in their message in this turn that ask for this action, when they did");
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private ToolSchemas() {}

    public static Map<String, Object> object(Map<String, Object> properties, String... required)
    {
        ImmutableMap.Builder<String, Object> schema = ImmutableMap.<String, Object>builder()
                .put("type", "object")
                .put("properties", properties);
        if (required.length > 0) {
            schema.put("required", ImmutableList.copyOf(required));
        }
        return schema.put("additionalProperties", false).buildOrThrow();
    }

    public static String json(Map<String, Object> schema)
    {
        try {
            return MAPPER.writeValueAsString(schema);
        }
        catch (JsonProcessingException failure) {
            throw new UncheckedIOException(failure);
        }
    }
}
