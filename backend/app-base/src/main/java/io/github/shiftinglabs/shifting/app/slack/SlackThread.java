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

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/**
 * A Slack thread as the Slack group's page read it: its first message, then the replies, oldest first. The last messages of a channel are read
 * the same way.
 *
 * @param channelId the channel the thread is in
 * @param channelName what Slack calls it, such as {@code #release}, or {@code DM}; empty when Slack did not say
 * @param posts the first message, then each reply
 */
public record SlackThread(String channelId, Optional<String> channelName, List<Post> posts)
{
    /** One message in its sender's words, and what Slack keeps beside them. */
    public record Post(String ts, String authorId, String authorName, String text, SlackStructure structure)
    {
        /**
         * A message as the desktop read it.
         *
         * @param blocks Slack's own structure of it as JSON
         */
        public static Post read(String ts, String authorId, String authorName, String text, Optional<String> blocks)
        {
            return new Post(ts, authorId, authorName, text, SlackStructure.read(blocks));
        }

        public Instant sentAt()
        {
            return SlackCards.sentAt(ts);
        }
    }

    public SlackThread
    {
        requireNonNull(channelId, "channelId is null");
        requireNonNull(channelName, "channelName is null");
        posts = ImmutableList.copyOf(posts);
    }

    /** The messages on a card, which are those for the user since their own last word. */
    public static SlackThread of(SlackCards.Card card)
    {
        return new SlackThread(card.channelId(), Optional.of(card.channelName()), card.posts().stream()
                .map(post -> Post.read(post.ts(), post.authorId(), post.authorName(), post.text(), post.blocks())).collect(toImmutableList()));
    }
}
