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

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

class TestSlackAddress
{
    private static final SlackAddress THREAD = new SlackAddress("demo.slack.com", "C1", "1797079000.000001");

    @Test
    void aLinkToAnyMessageOfAThreadLeadsToTheThread()
    {
        assertThat(SlackAddress.of("https://demo.slack.com/archives/C1/p1797079000000001")).contains(THREAD);
        assertThat(SlackAddress.of("https://demo.slack.com/archives/C1/p1797079500000002?thread_ts=1797079000.000001&cid=C1")).contains(THREAD);
        assertThat(SlackAddress.of("https://Demo.slack.com/archives/C1/p1797079500000002?cid=C1&amp;thread_ts=1797079000.000001")).contains(THREAD);
        assertThat(SlackAddress.of("https://acme.enterprise.slack.com/archives/C1/p1797079000000001").orElseThrow().host()).isEqualTo("acme.enterprise.slack.com");

        assertThat(THREAD.link()).isEqualTo("https://demo.slack.com/archives/C1/p1797079000000001");
        assertThat(SlackCards.isKey(THREAD.card())).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://demo.slack.com/archives/C1", "https://app.slack.com/client/T1/C1", "https://slack.com/archives/C1/p1797079000000001",
            "https://demo.slack.com.evil.example/archives/C1/p1797079000000001", "http://demo.slack.com/archives/C1/p1797079000000001",
            "https://demo.slack.com/archives/C1/p179707900000000199", "https://demo.slack.com/archives/C1/p1797079000000001 and more", "#uploads", ""})
    void anythingElseIsNoMessage(String name)
    {
        assertThat(SlackAddress.of(name)).isEmpty();
    }

    @Test
    void aTextCannotHoldUpATurn()
    {
        String links = "https://demo.slack.com/archives/C1/p1797079000000001?a&".repeat(20_000);

        assertTimeoutPreemptively(Duration.ofSeconds(5), () -> assertThat(SlackAddress.in(links)).containsExactly(THREAD));
    }

    @Test
    void aTextCanNameTheThreadWhereItLinksToAnAnswer()
    {
        assertThat(SlackAddress.toThreads("Not https://demo.slack.com/archives/C1/p1797079500000002?thread_ts=1797079000.000001&cid=C1, but $1 and https://demo.example/a?b=1"))
                .isEqualTo("Not https://demo.slack.com/archives/C1/p1797079000000001&cid=C1, but $1 and https://demo.example/a?b=1");
    }

    @Test
    void findsTheThreadsThatATextLinksToEachOnce()
    {
        assertThat(SlackAddress.in("""
                See [the question](https://demo.slack.com/archives/C1/p1797079000000001), [Ben's answer](https://demo.slack.com/archives/C1/p1797079500000002?thread_ts=1797079000.000001&cid=C1),
                <https://demo.slack.com/archives/C2/p1797079600000003|this> and https://demo.example/archives/C1/p1797079000000009.""".strip()))
                .containsExactly(THREAD, new SlackAddress("demo.slack.com", "C2", "1797079600.000003"));
    }
}
