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
package io.github.shiftinglabs.shifting.core.domain;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;

import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Comparator.naturalOrder;
import static java.util.stream.Collectors.joining;

/**
 * Whether words an agent quotes are the user's own to act on: part of the user's message, ignoring case and runs of whitespace, at
 * least two characters long, and not something the message says not to do.
 */
public final class UserWords
{
    /**
     * An item picked from a composer's list, as a message keeps it: its label, then its ref. The label is the item's title, which other
     * people may have written, so no check here counts it as the user's words.
     */
    public static final Pattern PICK = Pattern.compile("\\[([^\\]\\n]+)\\]\\(((?:pr|issue|jira|work):[^)\\s]+)\\)");
    // Words after one of these, in the same clause, are what the user said not to do: "push to main" in "don't push to main".
    // "Don't forget to push" asks for the push.
    private static final String NOT = "(?:not|never|don't|dont)(?! forget\\b)";
    private static final Pattern NEGATION = Pattern.compile("\\b(?:" + NOT + "|doesn't|didn't|can't|cannot|won't|wouldn't|shouldn't|mustn't|isn't|aren't|wasn't"
            + "|stop|avoid|without|neither|nor|except|instead of|rather than)\\b");
    // What leaves a private thing out. Saying what does not work, as in "we can't reproduce DEMO-7", names it like any other sentence.
    private static final Pattern LEAVES_OUT = Pattern.compile("\\b(?:" + NOT + "|stop|avoid|without|neither|nor|except|skip|ignore|instead of|rather than"
            + "|leave(?= \\S+ (?:alone|out)\\b))\\b");
    // ponytail: a comma or a contrast ends the clause, so "don't push, open a PR" allows the PR, but a list after a comma ("don't push, merge
    // or tag") escapes; asking the user to confirm the words would close that.
    private static final Pattern CLAUSE_END = Pattern.compile("[,.!?;:]|\\b(?:but|then|otherwise)\\b");
    private static final Pattern LEFT_OUT = Pattern.compile("(?im)" + LEAVES_OUT + ".*?(?=" + CLAUSE_END + "|$)");

    private static final String LIST_MARK = "(?:[-*•+]|\\d{1,3}[.)])[ \\t]+";
    // What the user puts in quotation marks, in code or behind ">" may be somebody else's. A mark that is never closed goes on to the end, and what is
    // behind ">" to the next empty line, as it is shown. An apostrophe is a mark only around whole words.
    private static final Pattern QUOTED = Pattern.compile("(?s)(`{3,}|~{3,}).*?(?:\\1|$)|(?m:^)[ \\t]*(?:" + LIST_MARK + ")*>.*?(?=\\R[ \\t]*(?:\\R|$)|$)"
            + "|„[^“”]*(?:[“”]|$)|“[^”]*(?:”|$)|«[^»]*(?:»|$)|[「『][^」』]*(?:[」』]|$)|\"[^\"]*(?:\"|$)|`(?!`)[^`\\n]*`"
            + "|‘[^\\n]*?’(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])'(?=\\S)[^\\n]*?'(?![\\p{L}\\p{N}])");
    // A line that ends so goes on in the next one, unless a list begins there.
    private static final Pattern WRAPPED = Pattern.compile("(?<=[,:])[ \\t]*\\R[ \\t]*+(?!" + LIST_MARK + ")");
    private static final Pattern ITEM = Pattern.compile("[ \\t]*" + LIST_MARK);
    // In a pasted chat, what stands behind a name is that person's. The moment or a label of the user's own, such as "Then:", is no name.
    private static final Pattern SPEAKER = Pattern.compile("(?iu)[ \\t]*(?!(?:when|whenever|once|after|as soon as|if|on|at|upon|then|also|and|but|please|next|finally|first|last|later"
            + "|afterwards|to ?do|note|reminder|fyi|btw|ps|plan|steps?|tasks?|goal|merge|pr|pull request|follow-ups?|ticket|issue|slack|jira|docs?|yes|no|ok|okay)\\b)"
            + "\\p{L}[\\p{L}\\p{M}.'’_-]*(?: \\p{L}[\\p{L}\\p{M}.'’_-]*){0,2}:(?=[ \\t]|$)");
    // Slack and mail programs copy a message under a line with its writer and time. It ends at the next empty line.
    private static final Pattern STAMPED = Pattern.compile(".*\\b\\d{1,2}:\\d{2}(?:[ \\u202f]?[AaPp]\\.?[Mm]\\.?)?\\]?:?[ \\t]*");
    // Not the full stops of "e.g." and "i.e.".
    private static final Pattern NEXT_SENTENCE = Pattern.compile("(?<=[.!?;])(?<!\\b\\w\\.\\w\\.)\\s+");

    // An address, a file or a ref asks for nothing, even in a repository called push. A branch or another name is still looked for in one.
    private static final Pattern PLACE = Pattern.compile("\\S*(?:://|:\\S*/|#\\d|/\\S*\\.\\w)\\S*");
    private static final Pattern PLAIN = Pattern.compile("[a-z ]+");

    private UserWords() {}

    /** Why the words are not the user's to act on, or empty when they are. */
    public static Optional<String> unsaid(String message, String words)
    {
        if (!inMessage(message, words)) {
            return Optional.of("Those words aren't in your message");
        }
        return saysNot(message, words) ? Optional.of("Your message says not to do that") : Optional.empty();
    }

    /**
     * Whether the words are part of the message, ignoring case and runs of whitespace, and at least two characters long. A pick in them must
     * be one the message has: it is compared by its ref alone, so anything could stand in its brackets.
     */
    public static boolean inMessage(String message, String words)
    {
        String said = normal(words);
        return said.length() >= 2 && normal(message).contains(said) && hasPicksOf(message, words);
    }

    private static boolean hasPicksOf(String message, String words)
    {
        return PICK.matcher(words).results().allMatch(pick -> message.contains(pick.group()));
    }

    /** Whether the message says not to do what the words say, wherever they appear in it. */
    public static boolean saysNot(String message, String words)
    {
        return negated(normal(message), normal(words));
    }

    /**
     * Whether the words name the action as a whole word and do not themselves say not to do it: "push" in "push it", but not in "pushed",
     * "push-back" or "don't push". Words that only need to appear in a message could otherwise be any two letters of it.
     */
    public static boolean names(String words, String action)
    {
        String named = normal(action);
        String said = PLAIN.matcher(named).matches() ? PLACE.matcher(normal(words)).replaceAll(" ") : normal(words);
        return Pattern.compile("(?<![\\w-])" + Pattern.quote(named) + "(?![\\w-])").matcher(said).find() && !negated(said, named);
    }

    /** Whether the words name a private thing as a whole word, so that a task may have it, and don't say to leave it out. */
    public static boolean brings(String words, String name)
    {
        Pattern named = named(name);
        String said = normal(words);
        return named.matcher(said).find() && !negated(said, named, LEAVES_OUT);
    }

    /** Whether the words name the thing at all, also to say that it is left out. */
    public static boolean mentions(String words, String name)
    {
        return named(name).matcher(normal(words)).find();
    }

    private static Pattern named(String name)
    {
        String named = normal(name);
        // All that stands right before an address is part of it: "ana.smith@demo.example" is not smith@demo.example.
        String before = named.indexOf('@') > 0 ? "(?<![^\\s,;:<>()\\[\\]{}|*`\"“”„«»'])(?<!\\w')" : "(?<![\\w-])";
        // A file is no repository: "owner/service.js".
        return Pattern.compile(before + Pattern.quote(named) + "(?![\\w-]|\\.\\w)");
    }

    /**
     * The sentences of the message that hold the words, each as a whole and as the checks compare text. Only what the user says there themselves
     * counts, not what they quote. An item of a list comes with the line above the list, such as "when this is merged:".
     */
    public static List<String> sentences(String message, String words)
    {
        List<Sentence> sentences = read(message);
        return holding(sentences, message, words).stream().map(index -> sentences.get(index).whole()).distinct().collect(toImmutableList());
    }

    /** What the user says themselves in the message behind the words, sentence by sentence; all of it when the message does not hold them. */
    public static List<String> behind(String message, String words)
    {
        List<Sentence> sentences = read(message);
        int last = holding(sentences, message, words).stream().max(naturalOrder()).orElse(-1);
        return sentences.stream().skip(last + 1L).map(Sentence::text).collect(toImmutableList());
    }

    /** Which of the message's sentences hold the words. */
    private static Set<Integer> holding(List<Sentence> sentences, String message, String words)
    {
        String said = joined(read(words));
        if (said.length() < 2 || !hasPicksOf(message, words)) {
            return ImmutableSet.of();
        }
        String all = joined(sentences);
        ImmutableSet.Builder<Integer> found = ImmutableSet.builder();
        for (int at = all.indexOf(said); at >= 0; at = all.indexOf(said, at + 1)) {
            int start = 0;
            for (int index = 0; index < sentences.size(); index++) {
                int end = start + sentences.get(index).text().length();
                if (start < at + said.length() && at < end) {
                    found.add(index);
                }
                start = end + 1;
            }
        }
        return found.build();
    }

    /**
     * A sentence of a text.
     *
     * @param whole with the line above the list that it is in
     */
    private record Sentence(String text, String whole) {}

    private static List<Sentence> read(String text)
    {
        ImmutableList.Builder<Sentence> sentences = ImmutableList.builder();
        String above = "";
        boolean copied = false;
        for (String line : WRAPPED.matcher(withoutQuotes(text)).replaceAll(" ").lines().toList()) {
            Matcher mark = ITEM.matcher(line);
            boolean item = mark.lookingAt();
            String own = item ? line.substring(mark.end()) : line;
            copied = !line.isBlank() && (copied || STAMPED.matcher(line).matches());
            if (copied || SPEAKER.matcher(own).lookingAt()) {
                continue;
            }
            String last = "";
            for (String sentence : NEXT_SENTENCE.split(own)) {
                String said = normal(sentence);
                if (!said.isEmpty()) {
                    sentences.add(new Sentence(said, item ? (above + " " + said).strip() : said));
                    last = said;
                }
            }
            if (!item && !last.isEmpty()) {
                above = last.matches(".*[.!?;]") ? "" : last;
            }
        }
        return sentences.build();
    }

    private static String joined(List<Sentence> sentences)
    {
        return sentences.stream().map(Sentence::text).collect(joining(" "));
    }

    /** The text without what it quotes, which may be anybody's words. One word in quotation marks is only a name, so it stays. */
    public static String withoutQuotes(String text)
    {
        return QUOTED.matcher(withoutTitles(text)).replaceAll(quoted -> quoted.group().strip().matches("[^>\\s]\\S*") ? Matcher.quoteReplacement(quoted.group()) : " ");
    }

    /** The text with each picked item as its ref alone, since its title is other people's. */
    public static String withoutTitles(String text)
    {
        return PICK.matcher(text).replaceAll("$2");
    }

    /** The text without what it says to leave out: from such a word to the end of its clause, or of its line. */
    public static String withoutLeftOut(String text)
    {
        return LEFT_OUT.matcher(text.replace('’', '\'')).replaceAll(" ");
    }

    /** Lower case, plain apostrophes, single spaces and no title of a picked item, as the checks compare text. */
    public static String normal(String text)
    {
        return withoutTitles(text).toLowerCase(Locale.ROOT).replace('’', '\'').replaceAll("\\s+", " ").strip();
    }

    /**
     * Whether the message says not to do what the words say: each place they appear follows a negation earlier in its clause. Both are
     * normalized. Words that carry their own negation, such as "don't push", are not negated by it.
     */
    static boolean negated(String message, String words)
    {
        return negated(message, Pattern.compile(Pattern.quote(words)), NEGATION);
    }

    private static boolean negated(String message, Pattern words, Pattern negation)
    {
        Matcher place = words.matcher(message);
        boolean found = false;
        for (int from = 0; place.find(from); from = place.start() + 1) {
            found = true;
            String before = message.substring(0, place.start());
            Matcher end = CLAUSE_END.matcher(before);
            int clause = 0;
            while (end.find()) {
                clause = end.end();
            }
            // "Leave DEMO-9 alone" says so only behind the place.
            if (!negation.matcher(message).region(clause, place.start()).useTransparentBounds(true).find()) {
                return false;
            }
        }
        return found;
    }
}
