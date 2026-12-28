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

import com.google.common.collect.ImmutableSet;
import org.junit.jupiter.api.Test;

import java.util.Locale;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestPublicWords
{
    private static final Set<String> PUBLIC = ImmutableSet.of("manifest", "manifestreader", "entries", "path", "cache", "string", "keep", "the", "old", "constructor",
            "of", "so", "that", "existing", "callers", "still", "compile", "please", "java");
    private static final Set<String> FORK = ImmutableSet.of("tenantmanifestreader", "zanzibar", "manifest", "keep");

    @Test
    void aNameIsOnePlaceInThePublicCode()
    {
        for (String name : new String[] {"ManifestReader", "ManifestReader(Path)", "ManifestReader(Path, Cache)", "Manifest.entries()", "Manifest#entries",
                "ManifestReader<String>"}) {
            assertThatCode(() -> name(name)).doesNotThrowAnyException();
        }
        // Words side by side would be a message, also when the public code has each of them.
        for (String name : new String[] {"ManifestReader keep the old", "keep, the, old", "ManifestReader(Path) that callers",
                "Manifest\nentries", "https://cache.java/path", ""}) {
            assertThatThrownBy(() -> name(name)).as(name).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("not one name");
        }
        assertThatThrownBy(() -> name("TenantManifestReader(Path)")).hasMessageContaining("“TenantManifestReader” is not in the pull request's own code");
        assertThatThrownBy(() -> name("ManifestReader(Zanzibar)")).hasMessageContaining("“Zanzibar”");
        assertThatThrownBy(() -> name("Cache(ManifestReader)")).hasMessageContaining("does not change Cache");
    }

    @Test
    void ownWordsGoOnlyWithoutANameThatThePublicCodeDoesNotHave()
    {
        assertThat(word("Keep the old constructor of ManifestReader, so that existing callers still compile.")).isEmpty();
        assertThat(word("Keep it. TenantManifestReader still calls it.")).isEqualTo("TenantManifestReader");
        assertThat(word("keep the old constructor for zanzibar")).isEqualTo("zanzibar");
        assertThat(word("Zanzibar keeps the old one")).isEqualTo("zanzibar");
        assertThat(word("Keep com.company.billing.Manifest")).isNotEmpty();
        assertThat(word("Keep the old one, see JIRA-1234")).isEqualTo("JIRA");
        // An everyday word that neither side has names nothing.
        assertThat(word("please keep the old constructor alongside")).isEmpty();
    }

    private static void name(String name)
    {
        PublicWords.checkName(name, word -> PUBLIC.contains(word.toLowerCase(Locale.ROOT)), word -> word.toLowerCase(Locale.ROOT).startsWith("manifest"));
    }

    private static String word(String text)
    {
        return PublicWords.privateWord(text, word -> PUBLIC.contains(word.toLowerCase(Locale.ROOT)), word -> FORK.contains(word.toLowerCase(Locale.ROOT))).orElse("");
    }
}
