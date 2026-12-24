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
package io.github.shiftinglabs.shifting.integration.jira;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static io.github.shiftinglabs.shifting.integration.jira.JiraText.escape;
import static io.github.shiftinglabs.shifting.integration.jira.JiraText.unescape;
import static org.assertj.core.api.Assertions.assertThat;

class TestJiraText
{
    @ParameterizedTest
    @ValueSource(strings = {"Same as DEMO-9, see owner/repo#31.", "if (a < b && b > c) { return *p; }", "C:\\logs\\new_file (1)", "&amp; is an entity, `this` is code", ""})
    void readsAsItWasTyped(String typed)
    {
        assertThat(unescape(escape(typed))).isEqualTo(typed);
    }

    @Test
    void codeWasNeverEscaped()
    {
        assertThat(unescape("Match `\\.java$` or\n\n```\na\\-b &amp; c\n```\n\nas DEMO\\-9 says\\."))
                .isEqualTo("Match `\\.java$` or\n\n```\na\\-b &amp; c\n```\n\nas DEMO-9 says.");
    }
}
