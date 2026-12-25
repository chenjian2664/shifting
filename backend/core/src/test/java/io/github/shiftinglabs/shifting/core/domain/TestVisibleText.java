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
import org.junit.jupiter.api.Test;

import static io.github.shiftinglabs.shifting.core.domain.VisibleText.visible;
import static java.util.stream.Collectors.joining;
import static org.assertj.core.api.Assertions.assertThat;

class TestVisibleText
{
    @Test
    void nothingStaysThatNoEyeSees()
    {
        String tags = "key=abc123".codePoints().mapToObj(letter -> Character.toString(0xE0000 + letter)).collect(joining());
        String selectors = "key".codePoints().mapToObj(letter -> Character.toString(0xE0100 + letter)).collect(joining());
        String joiners = "\u200D\u200C\u200D\u200D";
        for (String hidden : ImmutableList.of(tags, selectors, joiners, "\u200B", "\u202E", "\u2066", "\uFEFF", "\u00AD", "\u2800", "\u3164", "\uFE01", "\uFE0F", "\u0085", "\r")) {
            assertThat(visible("20 MB" + hidden + " work" + hidden + "\n\tnow" + hidden)).as(hidden).isEqualTo("20 MB work\n\tnow");
        }
        assertThat(visible("🙂" + tags + joiners)).isEqualTo("🙂");
        assertThat(visible(null)).isEmpty();
    }

    @Test
    void whatAnEmojiOrAScriptNeedsStays()
    {
        for (String text : ImmutableList.of("👩‍💻 👩🏽‍🚀 🏳️‍🌈 ❤️ 1️⃣", "می‌خواهم", "क्‍ष", "Größe, naïve, 上传讨论, #émission", "“20 MB”\n- it's done — see https://demo.example/a?b=1")) {
            assertThat(visible(text)).isEqualTo(text);
        }
    }
}
