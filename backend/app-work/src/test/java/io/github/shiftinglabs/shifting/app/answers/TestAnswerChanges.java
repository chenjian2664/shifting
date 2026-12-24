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
package io.github.shiftinglabs.shifting.app.answers;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.answers.AnswersView.Change;
import io.github.shiftinglabs.shifting.app.git.GitBrowseService.DiffFile;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class TestAnswerChanges
{
    @Test
    void eachPartOfACommentedFileGoesToItsNearestCommentAndEveryOtherFileStandsAlone()
    {
        String near = "@@ -10,2 +10,2 @@ class A\n same\n-old\n+new";
        String far = "@@ -90,1 +90,2 @@ class A\n same\n+more";
        AnswerChanges changes = AnswerChanges.of(ImmutableList.of(
                        new DiffFile("src/A.java", "modified", 2, 1, Optional.of("diff --git a/src/A.java b/src/A.java\n--- a/src/A.java\n+++ b/src/A.java\n" + near + "\n" + far)),
                        new DiffFile("src/ATest.java", "added", 1, 0, Optional.of("@@ -0,0 +1 @@\n+test")),
                        new DiffFile("logo.png", "modified", 0, 0, Optional.empty())),
                ImmutableList.of(new AnswerChanges.Place(1, "src/A.java", Optional.of(12)), new AnswerChanges.Place(2, "src/A.java", Optional.of(88)),
                        new AnswerChanges.Place(3, "src/B.java", Optional.of(1))));

        assertThat(changes.byComment()).hasSize(2)
                .containsEntry(1L, new Change("src/A.java", 1, 1, near, false))
                .containsEntry(2L, new Change("src/A.java", 1, 0, far, false));
        assertThat(changes.others()).containsExactly(new Change("src/ATest.java", 1, 0, "@@ -0,0 +1 @@\n+test", false), new Change("logo.png", 0, 0, "", false));
    }

    @Test
    void aLongChangeIsCutAndSaysSo()
    {
        AnswerChanges changes = AnswerChanges.of(ImmutableList.of(new DiffFile("src/A.java", "modified", 300, 0, Optional.of("@@ -1,0 +1,300 @@" + "\n+line".repeat(300)))),
                ImmutableList.of(new AnswerChanges.Place(1, "src/A.java", Optional.empty())));

        Change change = changes.byComment().get(1L);
        assertThat(change.cut()).isTrue();
        assertThat(change.patch().lines()).hasSize(200);
        // The counts are those of the whole change.
        assertThat(change.additions()).isEqualTo(300);
    }
}
