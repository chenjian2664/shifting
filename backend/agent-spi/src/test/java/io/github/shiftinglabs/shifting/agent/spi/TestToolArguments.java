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
import com.google.common.collect.ImmutableSet;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestToolArguments
{
    @Test
    void readsAnObject()
    {
        assertThat(ToolArguments.object("{\"kind\":\"PAGE\",\"page\":2}")).hasValueSatisfying(arguments -> {
            assertThat(arguments.path("kind").textValue()).isEqualTo("PAGE");
            assertThat(arguments.path("page").intValue()).isEqualTo(2);
        });
        assertThat(ToolArguments.object("{}")).hasValueSatisfying(arguments -> assertThat(arguments.isEmpty()).isTrue());
    }

    @Test
    void refusesEverythingElse()
    {
        for (String arguments : ImmutableList.of("", "  ", "null", "[]", "[{}]", "\"text\"", "1", "true", "not json", "{\"kind\":")) {
            assertThat(ToolArguments.object(arguments)).as(arguments).isEmpty();
        }
    }

    @Test
    void refusesWithTheToolsOwnWords()
    {
        assertThat(ToolArguments.require("{\"page\":2}").path("page").intValue()).isEqualTo(2);
        assertThatThrownBy(() -> ToolArguments.require("[]")).isInstanceOf(IllegalArgumentException.class).hasMessage("arguments must be an object");
        assertThatThrownBy(() -> ToolArguments.require("[]", "Give a page")).isInstanceOf(IllegalArgumentException.class).hasMessage("Give a page");
    }

    @Test
    void takesExactlyTheFieldsItNames()
    {
        ToolArguments.checkFields(ToolArguments.require("{\"ticket\":\"DEMO-7\"}"), ImmutableSet.of("ticket"));
        assertThatThrownBy(() -> ToolArguments.checkFields(ToolArguments.require("{\"ticket\":\"DEMO-7\",\"site\":\"other\"}"), ImmutableSet.of("ticket")))
                .hasMessage("unknown argument: site");
        assertThatThrownBy(() -> ToolArguments.checkFields(ToolArguments.require("{\"site\":\"other\"}"), ImmutableSet.of("ticket"))).hasMessage("missing argument: ticket");
    }

    @Test
    void theAgentHearsWhichToolRefusedItsArgumentsAndWhy()
    {
        assertThat(ToolArguments.<String>read("rename_task", () -> "Fix ordering")).isEqualTo("Fix ordering");
        assertThatThrownBy(() -> ToolArguments.read("rename_task", () -> ToolArguments.require("[]")))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("Invalid rename_task arguments: arguments must be an object");
        // What fails for another reason is not the agent's mistake.
        assertThatThrownBy(() -> ToolArguments.read("rename_task", () -> {
            throw new IllegalStateException("The task is closed");
        })).isInstanceOf(IllegalStateException.class).hasMessage("The task is closed");
    }

    @Test
    void takesTextWithinItsLimit()
    {
        assertThat(ToolArguments.text(ToolArguments.require("{\"title\":\"abcde\"}"), "title", 5)).isEqualTo("abcde");
        for (String title : ImmutableList.of("\"abcdef\"", "\" \"", "7", "null")) {
            assertThatThrownBy(() -> ToolArguments.text(ToolArguments.require("{\"title\":" + title + "}"), "title", 5)).as(title)
                    .isInstanceOf(IllegalArgumentException.class).hasMessage("title must be text of at most 5 characters");
        }
        assertThat(ToolArguments.optionalText(ToolArguments.require("{}"), "title")).isEmpty();
        assertThat(ToolArguments.optionalText(ToolArguments.require("{\"title\":\"\"}"), "title")).contains("");
        assertThatThrownBy(() -> ToolArguments.optionalText(ToolArguments.require("{\"title\":null}"), "title")).hasMessage("title must be a string");
    }

    @Test
    void takesTheUsersWordsBesideTheFieldsItNeeds()
    {
        assertThat(ToolArguments.words(ToolArguments.require("{\"branch\":\"fix\"}"), "Give a branch", "branch")).isEmpty();
        assertThat(ToolArguments.words(ToolArguments.require("{\"branch\":\"fix\",\"words\":\"call it fix\"}"), "Give a branch", "branch")).contains("call it fix");
        for (String arguments : ImmutableList.of("{}", "{\"words\":\"call it fix\"}", "{\"branch\":\"fix\",\"force\":true}", "{\"branch\":\"fix\",\"words\":\" \"}",
                "{\"branch\":\"fix\",\"words\":7}", "{\"branch\":\"fix\",\"words\":\"" + "x".repeat(2001) + "\"}")) {
            assertThatThrownBy(() -> ToolArguments.words(ToolArguments.require(arguments), "Give a branch", "branch")).as(arguments)
                    .isInstanceOf(IllegalArgumentException.class).hasMessage("Give a branch");
        }
    }
}
