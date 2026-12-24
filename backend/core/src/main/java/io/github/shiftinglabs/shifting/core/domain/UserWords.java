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

import java.util.Locale;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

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
    private static final Pattern NEGATION = Pattern.compile("\\b(?:not|never|don't|dont|doesn't|didn't|can't|cannot|won't|wouldn't|shouldn't|mustn't|isn't|aren't|wasn't"
            + "|stop|avoid|without|neither|nor|except|instead of|rather than)\\b");
    // What leaves a private thing out. Saying what does not work, as in "we can't reproduce DEMO-7", names it like any other sentence.
    private static final Pattern LEAVES_OUT = Pattern.compile("\\b(?:not|never|don't|dont|stop|avoid|without|neither|nor|except|skip|ignore|instead of|rather than)\\b");
    // ponytail: a comma or a contrast ends the clause, so "don't push, open a PR" allows the PR, but a list after a comma ("don't push, merge
    // or tag") escapes; asking the user to confirm the words would close that.
    private static final Pattern CLAUSE_END = Pattern.compile("[,.!?;:]|\\b(?:but|then|otherwise)\\b");
    private static final Pattern LEFT_OUT = Pattern.compile("(?im)" + LEAVES_OUT + ".*?(?=" + CLAUSE_END + "|$)");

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
        return said.length() >= 2 && normal(message).contains(said) && PICK.matcher(words).results().allMatch(pick -> message.contains(pick.group()));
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
        String named = normal(name);
        String said = normal(words);
        // A file is no repository: "owner/service.js".
        return Pattern.compile("(?<![\\w-])" + Pattern.quote(named) + "(?![\\w-]|\\.\\w)").matcher(said).find() && !negated(said, named, LEAVES_OUT);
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
        return negated(message, words, NEGATION);
    }

    private static boolean negated(String message, String words, Pattern negation)
    {
        boolean found = false;
        for (int at = message.indexOf(words); at >= 0; at = message.indexOf(words, at + 1)) {
            found = true;
            String before = message.substring(0, at);
            Matcher end = CLAUSE_END.matcher(before);
            int clause = 0;
            while (end.find()) {
                clause = end.end();
            }
            if (!negation.matcher(before.substring(clause)).find()) {
                return false;
            }
        }
        return found;
    }
}
