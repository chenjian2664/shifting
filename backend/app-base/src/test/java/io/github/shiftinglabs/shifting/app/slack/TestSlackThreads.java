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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.SlackMessage;
import io.github.shiftinglabs.shifting.core.store.SlackMessageStore;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TestSlackThreads
{
    private final SlackMessageStore messages = mock(SlackMessageStore.class);
    private final SlackCards cards = mock(SlackCards.class);
    private final SlackThreads threads = new SlackThreads(messages, cards, Clock.fixed(Instant.ofEpochSecond(1796725500), ZoneOffset.UTC));

    @Test
    void refusesAConversationNoCardHolds()
    {
        when(messages.serverId("C0ELSEWHERE")).thenReturn(Optional.empty());

        assertThatThrownBy(() -> threads.read("C0ELSEWHERE", "1796724964.417239")).hasMessageContaining("not on Home");
    }

    @Test
    void readsASlackGroupsThreadFromTheCopyTheDesktopGave()
    {
        SlackThread thread = new SlackThread("C0RELEASE", Optional.of("#release"),
                ImmutableList.of(SlackThread.Post.read("1796724964.417239", "U1", "Ada", "Is the build green?", Optional.empty())));
        when(messages.serverId("C0RELEASE")).thenReturn(Optional.of("T0ACME"));

        assertThatThrownBy(() -> threads.read("C0RELEASE", "1796724964.417239")).hasMessageContaining("Open the card again");
        threads.given("T0ACME", thread, "1796724964.417239");

        assertThat(threads.read("C0RELEASE", "1796724964.417239")).isEqualTo(thread);
        assertThatThrownBy(() -> threads.given("slack-1", thread, "1796724964.417239")).hasMessageContaining("Unknown Slack workspace");
        assertThatThrownBy(() -> threads.read("slack-1", "C0RELEASE", "1796724964.417239")).hasMessageContaining("Unknown Slack workspace");
        assertThat(threads.ofCard("slack:C0RELEASE:1796724964.417239")).isEqualTo(thread);
    }

    @Test
    void whatReachedTheCardSinceItsThreadWasReadJoinsTheThread()
    {
        when(messages.serverId("C0RELEASE")).thenReturn(Optional.of("T0ACME"));
        threads.given("T0ACME", new SlackThread("C0RELEASE", Optional.of("#release"), ImmutableList.of(
                SlackThread.Post.read("1796724964.417239", "U1", "Ana", "Is the build green?", Optional.empty()),
                SlackThread.Post.read("1796725000.000100", "U2", "Ben", "Which one?", Optional.empty()),
                SlackThread.Post.read("1796725100.000100", "U1", "Ana", "The one for 4.11", Optional.empty()))), "1796724964.417239");
        // Ana corrected one message and wrote another while the card was open.
        when(cards.cards()).thenReturn(ImmutableList.of(card("slack:C0RELEASE:1796724964.417239", SlackMessage.Kind.THREAD,
                post("1796725100.000100", "The one for 4.12", Optional.empty()),
                post("1796725200.000100", "See the log", Optional.of("{\"files\":[{\"name\":\"build.log\"}]}")))));

        SlackThread thread = threads.ofCard("slack:C0RELEASE:1796724964.417239");

        assertThat(thread.posts()).extracting(SlackThread.Post::text).containsExactly("Is the build green?", "Which one?", "The one for 4.12", "See the log");
        assertThat(thread.posts().getLast().structure().files()).extracting(SlackStructure.File::name).containsExactly(Optional.of("build.log"));
    }

    @Test
    void readsACatchUpFromItsCardOnHome()
    {
        SlackCards.Post post = post("1796724964.417239", "Why does UPDATE fail?", Optional.empty());
        when(cards.cards()).thenReturn(ImmutableList.of(card("slack:C0RELEASE:catchup", SlackMessage.Kind.CATCHUP, post)));

        assertThat(threads.ofCard("slack:C0RELEASE:catchup"))
                .isEqualTo(new SlackThread("C0RELEASE", Optional.of("#release"),
                        ImmutableList.of(SlackThread.Post.read("1796724964.417239", "U1", "Ana", "Why does UPDATE fail?", Optional.empty()))));
        assertThatThrownBy(() -> threads.ofCard("slack:C0OTHER:catchup")).hasMessageContaining("not on Home");
        assertThatThrownBy(() -> threads.ofCard("pr:acme/engine#12")).hasMessageContaining("not a Slack card");
    }

    private static SlackCards.Card card(String key, SlackMessage.Kind kind, SlackCards.Post... posts)
    {
        return new SlackCards.Card(key, "T0ACME", "C0RELEASE", "#release", "1796724964.417239", kind, false, Optional.empty(), ImmutableList.copyOf(posts), Optional.empty());
    }

    private static SlackCards.Post post(String ts, String text, Optional<String> blocks)
    {
        return new SlackCards.Post(ts, "U1", "Ana", text, "https://demo.slack.com/p", Instant.EPOCH, blocks);
    }
}
