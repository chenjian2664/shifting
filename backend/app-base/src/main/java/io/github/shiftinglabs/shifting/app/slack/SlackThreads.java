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
import io.github.shiftinglabs.shifting.agent.spi.AgentUnavailableException;
import io.github.shiftinglabs.shifting.core.store.SlackMessageStore;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static java.util.Objects.requireNonNull;

/**
 * The Slack thread a card stands for. The desktop reads it in the Slack group's page when the card comes up and hands a copy here for
 * Polish, Draft a reply, a hand-off and the rest; the copy lasts while the user works on the card.
 */
@Service
public class SlackThreads
{
    private static final Duration KEPT = Duration.ofHours(1);
    private static final Pattern GROUP_TEAM = Pattern.compile("[TE][A-Z0-9]{1,31}");

    private final SlackMessageStore messages;
    private final SlackCards cards;
    private final Clock clock;
    private final Map<String, Read> given = new ConcurrentHashMap<>();

    /** A thread as it was at that time. */
    public record Read(Instant at, SlackThread thread) {}

    public SlackThreads(SlackMessageStore messages, SlackCards cards, Clock clock)
    {
        this.messages = requireNonNull(messages, "messages is null");
        this.cards = requireNonNull(cards, "cards is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** The thread whose first message is {@code threadTs}, in the Slack workspace that found its card. */
    public SlackThread read(String channelId, String threadTs)
    {
        return read(messages.serverId(channelId).orElseThrow(() -> new IllegalArgumentException("This Slack conversation is not on Home")), channelId, threadTs);
    }

    /**
     * The conversation a card's key names: its thread with what reached the card since the thread was read, or a channel's catch-up, which has
     * no thread and is its card's messages on Home.
     */
    public SlackThread ofCard(String card)
    {
        checkArgument(SlackCards.isKey(card), "That is not a Slack card");
        String[] key = card.split(":");
        Optional<SlackThread> onHome = cards.cards().stream().filter(found -> found.key().equals(card)).findFirst().map(SlackThread::of);
        if (key[2].equals("catchup")) {
            return onHome.orElseThrow(() -> new IllegalArgumentException("This catch-up is not on Home"));
        }
        SlackThread thread = read(key[1], key[2]);
        // Slack's ts are all ten digits, a dot and six, so text order is time order.
        Map<String, SlackThread.Post> posts = new TreeMap<>();
        Stream.concat(thread.posts().stream(), onHome.stream().flatMap(found -> found.posts().stream())).forEach(post -> posts.put(post.ts(), post));
        return new SlackThread(thread.channelId(), thread.channelName(), ImmutableList.copyOf(posts.values()));
    }

    /** Keeps a Slack group's thread as the desktop read it from the group's page. */
    public void given(String team, SlackThread thread, String threadTs)
    {
        check(team, Optional.of(thread.channelId()), Optional.of(threadTs));
        Instant now = clock.instant();
        given.values().removeIf(old -> old.at().isBefore(now.minus(KEPT)));
        given.put(team + ":" + thread.channelId() + ":" + threadTs, new Read(now, thread));
    }

    /** The thread in one Slack group's workspace, as the desktop last handed it over. */
    public SlackThread read(String team, String channelId, String threadTs)
    {
        return kept(team, channelId, threadTs).map(Read::thread)
                .orElseThrow(() -> new AgentUnavailableException("Open the card again so Shifting reads its thread from its Slack page"));
    }

    /** The same, while the copy is kept. */
    public Optional<Read> kept(String team, String channelId, String threadTs)
    {
        check(team, Optional.of(channelId), Optional.of(threadTs));
        return Optional.ofNullable(given.get(team + ":" + channelId + ":" + threadTs)).filter(read -> !read.at().isBefore(clock.instant().minus(KEPT)));
    }

    /** Refuses what is none of Slack's ids. */
    static void check(String team, Optional<String> channelId, Optional<String> threadTs)
    {
        checkArgument(GROUP_TEAM.matcher(team).matches(), "Unknown Slack workspace");
        checkArgument(channelId.filter(id -> !id.matches("[A-Z0-9]{1,32}")).isEmpty() && threadTs.filter(ts -> !ts.matches("\\d{1,16}\\.\\d{1,8}")).isEmpty(),
                "Unknown Slack thread");
    }
}
