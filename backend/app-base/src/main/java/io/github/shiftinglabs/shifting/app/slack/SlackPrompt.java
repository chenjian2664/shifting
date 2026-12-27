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
import java.util.function.Predicate;
import java.util.regex.MatchResult;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.base.Strings.nullToEmpty;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceAccess.NOT_ALLOWED;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.ellipsize;
import static java.util.stream.Collectors.joining;

/** A Slack thread in a prompt, as data: whatever its words hold, they cannot close the tags around them. */
public final class SlackPrompt
{
    private static final int NAME = 100;
    private static final int LINE = 200;
    private static final Pattern ADDRESS = Pattern.compile("https?://[^\\s<>|\\],]+");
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
     * @param allowed whether who reads it may have something of the page at this address. What Slack or an app shows of any other stays out
     */
    public static String message(SlackThread.Post post, int limit, Predicate<String> allowed)
    {
        return clip(post.authorName(), NAME) + ": " + words(post, limit, allowed);
    }

    /** The same without the sender's name. */
    public static String words(SlackThread.Post post, int limit, Predicate<String> allowed)
    {
        SlackStructure structure = post.structure();
        Stream<SlackStructure.File> files = Stream.concat(structure.files().stream(), structure.attachments().stream().flatMap(attachment -> attachment.files().stream()));
        String below = plain(Stream.concat(files.map(SlackPrompt::file), structure.attachments().stream().map(attachment -> attached(attachment, allowed)))
                .filter(line -> !line.isBlank()).collect(joining("\n")), structure.names());
        SlackBlocks blocks = structure.blocks().beside(post.text());
        String said = said(post.text(), blocks);
        // A person's own words are theirs to send anywhere, whatever they link to.
        String open = blocks.typed() ? said : refused(said, allowed).map(SlackPrompt::closed).orElse(said);
        String words = ellipsize(plain(open, structure.names()), limit - Math.min(below.length(), limit / 2));
        return Stream.of(words, ellipsize(below, limit - words.length())).filter(part -> !part.isEmpty()).collect(joining("\n  "));
    }

    /** Of what an app wrote in blocks Slack shows these. The text beside them is for its notifications, and may say less or nothing. */
    private static String said(String text, SlackBlocks blocks)
    {
        return blocks.words().isEmpty() || blocks.typed() ? text : blocks.words();
    }

    /** What a file is called, its kind and its address, since only a page that is signed in to Slack opens it. */
    private static String file(SlackStructure.File file)
    {
        Optional<String> name = file.name().or(file::title).or(() -> Optional.of("name unknown"));
        return "[file: " + Stream.of(name, file.filetype().map(type -> type.toUpperCase(Locale.ROOT)), file.permalink()).flatMap(Optional::stream).collect(joining(", ")) + "]";
    }

    private static String attached(SlackStructure.Attachment attachment, Predicate<String> allowed)
    {
        List<String> from = Stream.of(attachment.titleLink(), attachment.fromUrl()).flatMap(Optional::stream).collect(toImmutableList());
        String link = Stream.of(attachment.title().or(attachment::authorName), from.stream().filter(SlackStructure::fits).findFirst()).flatMap(Optional::stream)
                .collect(joining(", "));
        String shown = (link.isEmpty() ? "" : "[link: " + link + "] ") + said(attachment.text().orElse(""), attachment.blocks());
        String words = Stream.of(attachment.pretext().orElse(""), shown.strip(), attachment.fields().words(), attachment.actions().words()).filter(part -> !part.isBlank())
                .collect(joining("\n"));
        // What an app wrote is as closed as the page that it links. A preview is of the page it is from, and a person's words may link anything.
        boolean app = from.isEmpty() || !attachment.blocks().typed() || !attachment.fields().words().isEmpty() || !attachment.actions().words().isEmpty();
        String pages = String.join(" ", from);
        return refused(app ? pages + " " + words : pages, allowed).map(SlackPrompt::closed).orElse(words);
    }

    private static String closed(String address)
    {
        return "[link: " + ellipsize(address, LINE) + ", " + NOT_ALLOWED + "]";
    }

    /** The first address in there that the reader may have nothing of. */
    private static Optional<String> refused(String words, Predicate<String> allowed)
    {
        return ADDRESS.matcher(words).results().map(MatchResult::group).filter(allowed.negate()).findFirst();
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
