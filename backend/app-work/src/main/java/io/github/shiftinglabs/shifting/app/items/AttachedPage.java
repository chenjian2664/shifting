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

import com.google.common.base.Splitter;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.SentWords;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.regex.MatchResult;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.base.MoreObjects.firstNonNull;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.toCollection;

/**
 * A web page in a message, as the app's {@code pageBlocks.ts} writes it behind the user's words. One without a text and a file came by its address
 * alone: with a picture, with words that the user marked on it, or because it could not be read. A ticket can stand there by its key.
 *
 * @param title blank when only the address is known
 * @param text its visible text, when the message holds it
 * @param file where the task's folder has the text, when it was too long for the message
 * @param links the first links on it
 * @param linkCount how many there are in all
 */
record AttachedPage(String title, String address, Optional<String> text, Optional<String> file, List<Link> links, int linkCount)
{
    // Only a line feed ends a line here (?d), as in the app: a title can hold what Java takes for the end of one.
    // A title holds no closing quote, so the last one in the line ends it, whatever the page is called.
    private static final Pattern ADDRESS = Pattern.compile("(?dm)^(?:Text|Picture) of “.*” from (\\S+?)[,.:]?(?=\\s|$)");
    // The page stands in the first line of the fence, where nothing of its text can be.
    private static final Pattern MARKED = Pattern.compile("(?dm)^Added here: “What I marked on the page”.*\\n`{3,}\\nFrom (\\S+)$");
    // A page or a ticket that something else in the message is about, by its address alone.
    private static final Pattern ABOUT = Pattern.compile("(?dm)^Added here: “The (?:page|ticket) I [^”]*”.*\\n`{3,}\\n(https?://\\S+)$");
    // Ask can have read more for its answer than the pages it was asked about, which its conversation knows.
    private static final Pattern ANSWERED = Pattern.compile("(?dm)^Added here: “What Ask answered”\\..* Ask conversation ([\\w-]+)\\.\\n`{3,}$");
    private static final Pattern START = Pattern.compile("(?:\\A|\\n\\n)(?=(?:Picture of|Text of|File|Pull request) “|Added here: “)");
    private static final Pattern TEXT = Pattern.compile("(?d)Text of “(.*?)” from (\\S+?)(?::|\\. Written by the page.*)\\n(`{3,})\\n");
    private static final Pattern SAVED = Pattern.compile("(?d)Text of “(.*?)” from (\\S+), saved as (\\S+) \\([^()\\n]+\\)\\. .*");
    private static final Pattern FENCE = Pattern.compile("`{3,}");
    private static final Pattern EMPTY_LINES = Pattern.compile("\n{3,}");
    private static final Pattern LINKS_FOLLOW = Pattern.compile("Added here: “\\d{1,9} links? on ");
    private static final Pattern NOTE = Pattern.compile("(?d)Added here: “(.*?)”\\. .*\\n(`{3,})\\n");
    private static final Pattern OTHER = Pattern.compile("(?d)(?:Picture of|File|Pull request) “.*”.*");
    // A card's text can end with such a line inside its quotation marks, and then it is that card's.
    private static final Pattern PICTURE = Pattern.compile("(?d)Picture of “(.*?)” from (\\S+), attached as [^\\s”]+(?: [^”]*)?");
    // The title of a note and what it holds. Of a page's own text only what comes after the first line can be in there.
    private static final Pattern SUBJECT = Pattern.compile("(?d)What I marked on the page\\nFrom (https?://\\S+)(?:\\n(?s:.*))?"
            + "|The (?:page|ticket) I .*\\n(https?://\\S+|[A-Za-z]\\w*-\\d+)");
    private static final Pattern LINKS = Pattern.compile("(?d)(\\d{1,9}) links? on (.*)");
    private static final Pattern LINK = Pattern.compile("(?dm)^- (?:(.*) · )?(https?://\\S+)$");

    /**
     * @param words what the page calls it; blank when that is only a picture
     */
    record Link(String words, String address)
    {
        Link
        {
            requireNonNull(words, "words is null");
            requireNonNull(address, "address is null");
        }
    }

    AttachedPage
    {
        requireNonNull(title, "title is null");
        requireNonNull(address, "address is null");
        requireNonNull(text, "text is null");
        requireNonNull(file, "file is null");
        links = ImmutableList.copyOf(links);
    }

    /**
     * Where every page is that a text says it holds something of, a picture or what the user marked too, as far as it can be told: more than the
     * pages that count as attached.
     */
    static List<String> addresses(String beside)
    {
        return Stream.of(ADDRESS, MARKED).flatMap(where -> where.matcher(beside).results()).map(page -> page.group(1)).collect(toImmutableList());
    }

    /** Where the pages are that a text says it is about, such as those that Ask was asked about. What Ask answered may retell them. */
    static List<String> about(String beside)
    {
        return ABOUT.matcher(beside).results().map(page -> page.group(1)).collect(toImmutableList());
    }

    /** The conversations that the answers in a text are from. */
    static List<String> answered(String beside)
    {
        return ANSWERED.matcher(beside).results().map(answer -> answer.group(1)).collect(toImmutableList());
    }

    private static AttachedPage bare(String title, String address)
    {
        return new AttachedPage(title, address, Optional.empty(), Optional.empty(), ImmutableList.of(), 0);
    }

    /** Whether its text came along, in the message or as a file. */
    boolean hasText()
    {
        return text.isPresent() || file.isPresent();
    }

    /**
     * The pages that the user put beside their words. The app writes them behind these: what stands in front of them, or in a message that nobody
     * typed, is Shifting's or another agent's. A message from before messages said what was typed is one text.
     */
    static List<AttachedPage> attached(SentWords message)
    {
        return in(message.typed().map(part -> message.text().substring(part.to())).orElse(message.text()));
    }

    /** The pages of a message. Only blocks that end it count, so nothing that a message quotes is taken for one. */
    static List<AttachedPage> in(String message)
    {
        return START.matcher(message).results().map(start -> blocks(message, start.end())).flatMap(Optional::stream).findFirst().orElse(ImmutableList.of());
    }

    /** What stood beside a message, with each page by its name alone: its text and its links open there. */
    static String named(String beside)
    {
        // Line by line, since other people wrote the texts, and one long line of theirs can hold up a pattern for minutes.
        List<String> lines = Splitter.on('\n').splitToList(beside);
        StringBuilder named = new StringBuilder();
        for (int line = 0; line < lines.size(); line++) {
            String head = lines.get(line);
            boolean text = head.startsWith("Text of “");
            String fence = line + 1 < lines.size() && (text || LINKS_FOLLOW.matcher(head).lookingAt()) ? lines.get(line + 1) : "";
            // The fence is longer than any inside, so the first line that is one closes it.
            int inside = FENCE.matcher(fence).matches() ? lines.subList(line + 2, lines.size()).indexOf(fence) : -1;
            if (inside >= 0) {
                line += inside + 2;
                head = text ? head.replaceFirst("(?:\\. Written by the page|:$).*", "") : "";
            }
            named.append(head).append('\n');
        }
        return EMPTY_LINES.matcher(named.toString().strip()).replaceAll("\n\n");
    }

    /** A message without the blocks that end it. */
    static String without(String message)
    {
        return START.matcher(message).results().filter(start -> blocks(message, start.end()).isPresent()).findFirst()
                .map(start -> message.substring(0, start.start())).orElse(message);
    }

    /** What the blocks from here on hold, when there is nothing else up to the end. */
    private static Optional<List<AttachedPage>> blocks(String message, int start)
    {
        ImmutableList.Builder<AttachedPage> found = ImmutableList.builder();
        List<AttachedPage> bare = new ArrayList<>();
        Optional<AttachedPage> last = Optional.empty();
        int at = start;
        while (true) {
            Matcher text = at(TEXT, message, at);
            Matcher note = at(NOTE, message, at);
            Matcher saved = at(SAVED, message, at);
            Optional<AttachedPage> page = Optional.empty();
            int end;
            if (text.lookingAt() || note.lookingAt()) {
                Matcher head = text.lookingAt() ? text : note;
                String fence = head.group(head.groupCount());
                // The fence is longer than any run of backticks inside, so the first line that is one closes it.
                int close = message.indexOf("\n" + fence, head.end() - 1);
                end = close + 1 + fence.length();
                if (close < 0) {
                    return Optional.empty();
                }
                String inside = message.substring(head.end(), Math.max(close, head.end()));
                if (head == text) {
                    page = Optional.of(new AttachedPage(text.group(1), text.group(2), Optional.of(inside), Optional.empty(), ImmutableList.of(), 0));
                }
                else {
                    last = last.map(before -> before.with(note.group(1), inside));
                    Matcher subject = SUBJECT.matcher(note.group(1) + "\n" + inside);
                    if (subject.matches()) {
                        bare.add(bare("", firstNonNull(subject.group(1), subject.group(2))));
                    }
                }
            }
            else if (saved.lookingAt()) {
                page = Optional.of(new AttachedPage(saved.group(1), saved.group(2), Optional.empty(), Optional.of(saved.group(3)), ImmutableList.of(), 0));
                end = saved.end();
            }
            else {
                Matcher other = at(OTHER, message, at);
                if (!other.lookingAt()) {
                    return Optional.empty();
                }
                end = other.end();
                Matcher picture = PICTURE.matcher(other.group());
                if (picture.matches()) {
                    // It alone knows what the page is called.
                    bare.addFirst(bare(picture.group(1), picture.group(2)));
                }
            }
            if (page.isPresent()) {
                last.ifPresent(found::add);
                last = page;
            }
            if (end == message.length()) {
                last.ifPresent(found::add);
                List<AttachedPage> pages = found.build();
                Set<String> known = pages.stream().map(AttachedPage::address).collect(toCollection(HashSet::new));
                return Optional.of(Stream.concat(pages.stream(), bare.stream().filter(each -> known.add(each.address()))).collect(toImmutableList()));
            }
            if (!message.startsWith("\n\n", end)) {
                return Optional.empty();
            }
            at = end + 2;
        }
    }

    private static Matcher at(Pattern block, String message, int start)
    {
        return block.matcher(message).region(start, message.length());
    }

    /** The page with its links, when the note right after it holds them. */
    private AttachedPage with(String note, String lines)
    {
        Matcher count = LINKS.matcher(note);
        if (!count.matches() || !count.group(2).equals(title) || linkCount > 0) {
            return this;
        }
        return new AttachedPage(title, address, text, file, LINK.matcher(lines).results().map(AttachedPage::link).toList(), Integer.parseInt(count.group(1)));
    }

    private static Link link(MatchResult line)
    {
        return new Link(Optional.ofNullable(line.group(1)).orElse(""), line.group(2));
    }
}
