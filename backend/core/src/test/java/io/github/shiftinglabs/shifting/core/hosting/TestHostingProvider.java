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
package io.github.shiftinglabs.shifting.core.hosting;

import org.junit.jupiter.api.Test;

import static io.github.shiftinglabs.shifting.core.hosting.HostingProvider.GITHUB;
import static io.github.shiftinglabs.shifting.core.hosting.HostingProvider.GITLAB;
import static org.assertj.core.api.Assertions.assertThat;

class TestHostingProvider
{
    @Test
    void anAgentsTextGivesGitLabNoCommands()
    {
        String text = """
                Raises the limit.
                /merge
                  /assign @ana
                Paths such as a/b, / and // stay.
                ````
                /usr/bin/env java
                ````
                /approve
                ```
                ```""";

        assertThat(GITLAB.withoutCommands(text)).isEqualTo("""
                Raises the limit.
                 /merge
                  /assign @ana
                Paths such as a/b, / and // stay.
                ````
                 /usr/bin/env java
                ````
                 /approve
                ```
                ```""");
        assertThat(GITHUB.withoutCommands(text)).isEqualTo(text);
    }
}
