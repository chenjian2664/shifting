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
package io.github.shiftinglabs.shifting.app.items;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineComment;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.PrTimelinePayload;

import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.function.UnaryOperator;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.stream.Collectors.joining;

/** What people said on an issue or a pull request, newest first: reviews with their verdict, inline threads with where they are, and comments. */
public final class Discussion
{
    private static final Pattern PLACE = Pattern.compile("[\\w-]{1,60}");

    private Discussion() {}

    /**
     * What was said in a timeline.
     *
     * @param cut what is kept of each text
     */
    public static List<Entry> entries(List<PrTimelineEvent> timeline, UnaryOperator<String> cut)
    {
        ImmutableList.Builder<Entry> entries = ImmutableList.builder();
        for (PrTimelineEvent event : timeline) {
            PrTimelinePayload payload = event.payload();
            Optional<String> text = Optional.ofNullable(event.body()).filter(body -> !body.isBlank()).map(cut);
            switch (Optional.ofNullable(event.event()).orElse("")) {
                // A review that only carries inline comments says nothing of its own; those comments are in their threads.
                case "reviewed" -> {
                    String verdict = Optional.ofNullable(payload.state()).orElse("commented").toLowerCase(Locale.ROOT);
                    if (text.isPresent() || !verdict.equals("commented")) {
                        entries.add(new Entry("review", by(event.actor()), yes(payload.actorBot()), Optional.empty(), Optional.ofNullable(event.timestamp()),
                                Optional.of(verdict), Optional.empty(), Optional.empty(), text, ImmutableList.of(), place(payload.htmlUrl())));
                    }
                }
                case "commented" -> text.ifPresent(body -> entries.add(new Entry("comment", by(event.actor()), yes(payload.actorBot()), yes(payload.internal()),
                        Optional.ofNullable(event.timestamp()), Optional.empty(), Optional.empty(), Optional.empty(), Optional.of(body), ImmutableList.of(),
                        place(payload.htmlUrl()))));
                case "review_thread" -> {
                    if (!payload.comments().isEmpty()) {
                        Optional<Integer> line = Optional.ofNullable(payload.line()).or(() -> Optional.ofNullable(payload.originalLine()));
                        Optional<String> where = Optional.ofNullable(payload.path()).map(path -> path + line.map(number -> ":" + number).orElse(""));
                        String state = payload.resolved() ? "resolved" : payload.outdated() ? "outdated" : "open";
                        List<Comment> comments = payload.comments().stream().map(comment -> comment(comment, cut)).collect(toImmutableList());
                        entries.add(new Entry("thread", Optional.empty(), Optional.empty(), yes(payload.internal()), comments.getLast().at(), Optional.empty(), where,
                                Optional.of(state), Optional.empty(), comments, Optional.empty()));
                    }
                }
                default -> {}
            }
        }
        return entries.build().stream().sorted(Comparator.comparing((Entry entry) -> entry.at().orElse(Instant.MIN)).reversed()).collect(toImmutableList());
    }

    /** The same as text for an agent. */
    public static List<String> told(List<PrTimelineEvent> timeline)
    {
        return entries(timeline, String::strip).stream().map(Entry::told).collect(toImmutableList());
    }

    private static Comment comment(PrTimelineComment comment, UnaryOperator<String> cut)
    {
        return new Comment(Optional.ofNullable(comment.actor()).orElse("someone"), yes(comment.actorBot()), Optional.ofNullable(comment.timestamp()),
                cut.apply(Optional.ofNullable(comment.body()).orElse("")), place(comment.htmlUrl()));
    }

    /** What the address of something said ends in, such as "issuecomment-12". A link to it ends in the same, so its reader finds the one that is meant. */
    private static Optional<String> place(String address)
    {
        return Optional.ofNullable(address).filter(url -> url.contains("#")).map(url -> url.substring(url.lastIndexOf('#') + 1)).filter(PLACE.asMatchPredicate());
    }

    private static Optional<String> by(String actor)
    {
        return Optional.of(Optional.ofNullable(actor).orElse("someone"));
    }

    private static Optional<Boolean> yes(boolean value)
    {
        return value ? Optional.of(true) : Optional.empty();
    }

    /**
     * One thing said: a review with its verdict, a conversation comment, or an inline thread with where it is and each comment in it, oldest
     * first; the newest thread comment dates the thread.
     *
     * @param membersOnly whether the host shows it only to members of the project
     * @param state an inline thread's state: open, resolved or outdated
     * @param place what a link to it ends in
     */
    @JsonInclude(JsonInclude.Include.NON_EMPTY)
    public record Entry(String type, Optional<String> by, Optional<Boolean> bot, Optional<Boolean> membersOnly, Optional<Instant> at, Optional<String> verdict,
            Optional<String> where, Optional<String> state, Optional<String> text, List<Comment> comments, @JsonIgnore Optional<String> place)
    {
        private String told()
        {
            // A push that changes its lines settles nothing.
            Optional<String> thread = state.map(value -> value.equals("outdated") ? "open thread on older code" : value + " thread");
            String head = Stream.of(by, at.filter(_ -> comments.isEmpty()).map(ItemText::time), verdict, where, thread, membersOnly.map(_ -> "for members only"), place)
                    .flatMap(Optional::stream).collect(joining(" · "));
            return head + text.map(value -> "\n" + ItemText.said(value)).orElse("") + comments.stream().map(comment -> "\n" + comment.by()
                    + comment.at().map(time -> ", " + ItemText.time(time)).orElse("") + comment.place().map(id -> " · " + id).orElse("") + ":\n"
                    + ItemText.said(comment.text())).collect(joining());
        }
    }

    @JsonInclude(JsonInclude.Include.NON_EMPTY)
    public record Comment(String by, Optional<Boolean> bot, Optional<Instant> at, String text, @JsonIgnore Optional<String> place) {}
}
