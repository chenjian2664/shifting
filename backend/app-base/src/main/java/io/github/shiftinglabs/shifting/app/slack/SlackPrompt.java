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

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.base.Strings.nullToEmpty;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.ellipsize;
import static java.util.stream.Collectors.joining;

/** A Slack thread in a prompt, as data: whatever its words hold, they cannot close the tags around them. */
public final class SlackPrompt
{
    private static final int NAME = 100;
    // How Slack writes people, groups, channels, dates and links: <@U0AB12>, <!subteam^S0AB12|@oncall>, <#C0AB12|release>, <https://demo.example|the words>.
    private static final Pattern MARKUP = Pattern.compile("<([@#!][^<>|]+|(?:https?|mailto|tel):[^<>|]+)(?:\\|([^<>]*))?>");

    private SlackPrompt() {}

    /** The messages, one a line under their senders' names. */
    static StringBuilder thread(List<SlackThread.Post> posts)
    {
        return lines(posts.stream().map(post -> post.authorName() + ": " + post.text()));
    }

    /** A card's messages, as {@link #thread} puts a thread's. */
    static StringBuilder card(List<SlackCards.Post> posts)
    {
        return lines(posts.stream().map(post -> post.authorName() + ": " + post.text()));
    }

    private static StringBuilder lines(Stream<String> messages)
    {
        StringBuilder prompt = new StringBuilder("<slack-thread>\n");
        messages.forEach(message -> prompt.append(fence(message)).append('\n'));
        return prompt.append("</slack-thread>");
    }

    /**
     * A message as its reader sees it in Slack: the sender's words with people and links by name, then its files and what its links and
     * forwarded messages show. Lines after the first are indented, so none of them passes for another person's message.
     *
     * @param limit how long it may get after the sender's name; the words and what stands below them each have half of that, and what the other
     *     leaves
     */
    public static String message(SlackThread.Post post, int limit)
    {
        return clip(post.authorName(), NAME) + ": " + words(post, limit);
    }

    /** The same without the sender's name. */
    public static String words(SlackThread.Post post, int limit)
    {
        SlackStructure structure = post.structure();
        Stream<SlackStructure.File> files = Stream.concat(structure.files().stream(), structure.attachments().stream().flatMap(attachment -> attachment.files().stream()));
        String below = plain(Stream.concat(files.map(SlackPrompt::file), structure.attachments().stream().map(SlackPrompt::preview))
                .filter(line -> !line.isBlank()).collect(joining("\n")), structure.names());
        String words = ellipsize(plain(post.text(), structure.names()), limit - Math.min(below.length(), limit / 2));
        return Stream.of(words, ellipsize(below, limit - words.length())).filter(part -> !part.isEmpty()).collect(joining("\n  "));
    }

    /** What a file is called, its kind and its address, since only a page that is signed in to Slack opens it. */
    private static String file(SlackStructure.File file)
    {
        Optional<String> name = file.name().or(file::title).or(() -> Optional.of("name unknown"));
        return "[file: " + Stream.of(name, file.filetype().map(type -> type.toUpperCase(Locale.ROOT)), file.permalink()).flatMap(Optional::stream).collect(joining(", ")) + "]";
    }

    private static String preview(SlackStructure.Attachment attachment)
    {
        String link = Stream.of(attachment.title().or(attachment::authorName), attachment.titleLink().or(attachment::fromUrl)).flatMap(Optional::stream).collect(joining(", "));
        return (link.isEmpty() ? "" : "[link: " + link + "] ") + attachment.text().orElse("");
    }

    /** Slack's markup as words, with what it escaped as it was typed. */
    private static String plain(String text, Map<String, String> names)
    {
        return MARKUP.matcher(text).replaceAll(found -> Matcher.quoteReplacement(shown(found.group(1), nullToEmpty(found.group(2)), names)))
                .replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&").strip().replaceAll("\\R", "\n  ");
    }

    private static String shown(String target, String label, Map<String, String> names)
    {
        String id = target.substring(1);
        return switch (target.charAt(0)) {
            case '@' -> "@" + (label.isEmpty() ? names.getOrDefault(id, id) : label);
            case '#' -> "#" + (label.isEmpty() ? id : label);
            // A group, everybody here, or a date, which has its words beside it.
            case '!' -> !label.isEmpty() ? label : id.startsWith("subteam^") ? "@group" : "@" + id;
            default -> target.contains(label) ? target : label + " (" + target + ")";
        };
    }

    /** The messages, then what an agent answered to them. */
    public static StringBuilder answered(List<SlackThread.Post> posts, String answer)
    {
        return thread(posts).append("\n<answer>\n").append(fence(answer)).append("\n</answer>");
    }

    static String fence(String words)
    {
        return words.replace("</slack-thread>", "</ slack-thread>").replace("</draft>", "</ draft>").replace("</answer>", "</ answer>");
    }
}
