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
package io.github.shiftinglabs.shifting.app.review;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class TestReviewNewLines
{
    @Test
    void aRebaseBringsNoNewLines()
    {
        DiffFile reviewed = file("src/App.java", "@@ -10,3 +10,4 @@", " before", "-old", "+first", "+second", " after");
        DiffFile rebased = file("src/App.java", "@@ -40,3 +52,4 @@", " before", "-old", "+first", "+second", " moved context");

        assertThat(ReviewNewLines.between(ImmutableList.of(reviewed), ImmutableList.of(rebased))).isEqualTo(new ReviewNewLines(0, ImmutableList.of(), ""));
    }

    @Test
    void countsEachLineTheReviewedDiffDidNotAdd()
    {
        DiffFile reviewed = file("src/App.java", "@@ -1,1 +1,3 @@", " class App", "+first", "+}");
        // The kept line was indented and moved, one brace of the two is new, and the blank line says nothing.
        DiffFile current = file("src/App.java", "@@ -1,1 +1,6 @@", " class App", "+}", "+    first", "+", "+second", "+}", "@@ -20,1 +25,2 @@", " end", "+last");
        DiffFile added = file("src/New.java", "@@ -0,0 +1,2 @@", "+one", "+two");

        assertThat(ReviewNewLines.between(ImmutableList.of(reviewed), ImmutableList.of(current, added)))
                .isEqualTo(new ReviewNewLines(5, ImmutableList.of("src/App.java", "src/New.java"), "- src/App.java: 5-6, 26\n- src/New.java: 1-2"));
    }

    @Test
    void namesFilesThatOnlyLostLines()
    {
        DiffFile helper = file("src/App.java", "@@ -1,2 +1,3 @@", " class App", "+helper", " end");
        DiffFile dropped = file("src/Dropped.java", "@@ -0,0 +1,1 @@", "+gone");
        DiffFile same = file("src/Same.java", "@@ -1,2 +1,1 @@", "-old", " end");
        DiffFile deletes = file("src/App.java", "@@ -1,2 +1,1 @@", " class App", "-end");

        assertThat(ReviewNewLines.between(ImmutableList.of(helper, dropped, same), ImmutableList.of(deletes, same)))
                .isEqualTo(new ReviewNewLines(0, ImmutableList.of("src/App.java", "src/Dropped.java"),
                        "- src/App.java: no new line, but some were taken out\n- src/Dropped.java: no new line, but some were taken out"));
    }

    @Test
    void aFileWithoutASavedDiffCountsAllItAdds()
    {
        DiffFile unsaved = new DiffFile("generated.json", "modified", 5000, 10, null);
        DiffFile image = new DiffFile("logo.png", "modified", 0, 0, null);
        DiffFile first = file("src/App.java", "@@ -0,0 +1,1 @@", "+first");

        assertThat(ReviewNewLines.between(ImmutableList.of(unsaved, image, new DiffFile("src/App.java", "added", 1, 0, null)), ImmutableList.of(unsaved, image, first)))
                .isEqualTo(new ReviewNewLines(5001, ImmutableList.of("generated.json", "src/App.java"),
                        "- generated.json: its diff is too large to list, so all 5000 added lines count as new\n- src/App.java: 1"));
    }

    private static DiffFile file(String name, String... lines)
    {
        return new DiffFile(name, "modified", 1, 1, String.join("\n", lines));
    }
}
