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
package io.github.shiftinglabs.shifting.core.hosting;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestPostedPicture
{
    private static final int LARGEST = 10 * 1024 * 1024;

    @ParameterizedTest
    @ValueSource(strings = {"", "a b.png", "a\"b.png", "a\r\nb.png", "../a.png", "a/b.png", ".png"})
    void refusesANameThatWouldBreakAnAddressOrAHeader(String name)
    {
        assertThatThrownBy(() -> new PostedPicture(name, "image/png", new byte[] {1})).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void takesOnlyPicturesOfASizeTheHostTakes()
    {
        assertThatCode(() -> new PostedPicture("a.gif", "image/gif", new byte[LARGEST])).doesNotThrowAnyException();
        assertThatThrownBy(() -> new PostedPicture("a.png", "image/png", new byte[LARGEST + 1])).hasMessage("The picture is larger than 10 MB");
        assertThatThrownBy(() -> new PostedPicture("a.png", "image/png", new byte[0])).hasMessage("The picture is empty");
        assertThatThrownBy(() -> new PostedPicture("a.svg", "image/svg+xml", new byte[] {1})).hasMessage("Use a PNG, JPEG or GIF picture");
    }
}
