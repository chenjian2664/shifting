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

import com.google.common.base.CharMatcher;

import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.MatchResult;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/**
 * Where a thread is in Slack, as Slack's own link to any message in it says. A message that nobody answered is a thread of one.
 *
 * @param host the workspace's own, such as {@code demo.slack.com}
 * @param ts the thread's first message, by its time as Slack writes it
 */
public record SlackAddress(String host, String channel, String ts)
{
    // A link has the message's time without its dot. One to an answer also says which thread it is in. Other people write these texts, and a turn waits
    // until one is gone through, so no link is looked at further than a real one goes.
    private static final Pattern LINK = Pattern.compile("(?i:https://([a-z0-9][a-z0-9.-]*\\.slack\\.com))/archives/([A-Z0-9]{1,32})/p(\\d{10})(\\d{6})(?!\\d)"
            + "(?:\\?(?:[^\\s<>()\\[\\]\"|]{0,200}?&(?:amp;)?)?thread_ts=(\\d{10}\\.\\d{6}))?");

    public SlackAddress
    {
        requireNonNull(host, "host is null");
        requireNonNull(channel, "channel is null");
        requireNonNull(ts, "ts is null");
    }

    /** What a link leads to; empty for any other address or name. */
    public static Optional<SlackAddress> of(String link)
    {
        Matcher found = LINK.matcher(link);
        return found.lookingAt() && CharMatcher.whitespace().matchesNoneOf(link) ? Optional.of(read(found)) : Optional.empty();
    }

    /** The threads that a text links to, in its order, each once. */
    public static List<SlackAddress> in(String text)
    {
        return LINK.matcher(text).results().map(SlackAddress::read).distinct().collect(toImmutableList());
    }

    /** The text with each link to an answer as the link to its thread, so that a search for the one finds the other. */
    public static String toThreads(String text)
    {
        return LINK.matcher(text).replaceAll(link -> Matcher.quoteReplacement(read(link).link()));
    }

    private static SlackAddress read(MatchResult link)
    {
        return new SlackAddress(link.group(1).toLowerCase(Locale.ROOT), link.group(2), Optional.ofNullable(link.group(5)).orElseGet(() -> link.group(3) + "." + link.group(4)));
    }

    /** The link to its first message. */
    public String link()
    {
        return "https://" + host + "/archives/" + channel + "/p" + ts.replace(".", "");
    }

    /** The key of the card that Home shows for it. */
    public String card()
    {
        return SlackCards.key(channel, ts);
    }
}
