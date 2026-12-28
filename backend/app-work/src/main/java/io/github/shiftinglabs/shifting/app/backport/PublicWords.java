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
package io.github.shiftinglabs.shifting.app.backport;

import com.google.common.base.Splitter;

import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;

/**
 * What may be said to a public pull request by somebody who has seen a private fork: names the public code has, and nothing that only the fork
 * has. It finds names, not meaning, so the user still reads every word before it goes.
 */
final class PublicWords
{
    /** One name with what belongs to it, such as {@code Manifest.entries()} or {@code Reader(Path, Cache)}. Two names side by side would be a sentence. */
    private static final Pattern NAME = Pattern.compile("[\\w$]+(?:(?:\\.|::|#)[\\w$]+)*(?:<[\\w$.,<>?\\[\\]]*>)?(?:\\((?:[\\w$.<>\\[\\]]+(?:, ?[\\w$.<>\\[\\]]+)*)?\\))?");
    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}_$]+(?:[-./][\\p{L}\\p{N}_$]+)*");
    private static final Pattern PART = Pattern.compile("[\\p{L}\\p{N}_$]+");

    private PublicWords() {}

    /**
     * @param published whether the public code has a word
     * @param changed whether the pull request changes a line with it
     */
    static void checkName(String name, Predicate<String> published, Predicate<String> changed)
    {
        checkArgument(NAME.matcher(name).matches(), "“%s” is not one name from the public code, such as Reader.read(Path)", name);
        List<String> parts = parts(name);
        parts.stream().filter(published.negate()).findFirst().ifPresent(part -> {
            throw new IllegalArgumentException("“" + part + "” is not in the pull request's own code. Name what it changed there, not what uses it here.");
        });
        String own = Splitter.on('(').splitToList(name).getFirst();
        checkArgument(parts(own).stream().anyMatch(changed), "The pull request does not change %s", own);
    }

    // ponytail: a plain word that the fork has and the public code has not is refused, too, even an everyday one; a word list would let those go.
    /** The first word that must not go; empty when all of them may. */
    static Optional<String> privateWord(String text, Predicate<String> published, Predicate<String> forks)
    {
        Matcher whole = WORD.matcher(text);
        while (whole.find()) {
            // The first word of a sentence has a capital of its own.
            String before = text.substring(0, whole.start());
            boolean first = before.isBlank() || before.stripTrailing().matches("(?s).*[.!?:-]") || before.stripTrailing().length() < before.lastIndexOf('\n') + 1;
            // A path or a package is a name in each of its parts.
            boolean path = whole.group().matches(".*[./].*");
            for (String part : parts(whole.group())) {
                String word = first && part.matches("\\p{Lu}[\\p{Ll}']*") ? part.toLowerCase(Locale.ROOT) : part;
                if (!published.test(word) && (path || isName(word) || forks.test(word))) {
                    return Optional.of(word);
                }
            }
        }
        return Optional.empty();
    }

    private static boolean isName(String word)
    {
        return !word.matches("\\p{Ll}+|\\p{N}+|I|A");
    }

    private static List<String> parts(String name)
    {
        return PART.matcher(name).results().map(found -> found.group()).filter(part -> !part.isBlank()).distinct().collect(toImmutableList());
    }
}
