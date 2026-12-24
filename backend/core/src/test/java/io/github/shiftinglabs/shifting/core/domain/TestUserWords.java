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

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class TestUserWords
{
    @Test
    void readsANegationOnlyWithinItsClause()
    {
        assertThat(UserWords.negated("don't push to main", "push to main")).isTrue();
        assertThat(UserWords.negated("please do not merge yet", "merge yet")).isTrue();
        assertThat(UserWords.negated("don't merge it or tag it", "tag it")).isTrue();
        assertThat(UserWords.negated("open a pr instead of pushing to main", "pushing to main")).isTrue();
        assertThat(UserWords.negated("don't push to main, open a pr instead", "open a pr instead")).isFalse();
        assertThat(UserWords.negated("don't push to main but push the branch", "push the branch")).isFalse();
        assertThat(UserWords.negated("merge it. don't tag it", "merge it")).isFalse();
        assertThat(UserWords.negated("nothing else, just merge it", "merge it")).isFalse();
        assertThat(UserWords.negated("don't push to main", "don't push to main")).isFalse();
        assertThat(UserWords.negated("ship it", "push to main")).isFalse();
    }

    @Test
    void aPickedItemsTitleIsNeverTheUsersWords()
    {
        String message = "look at [Merge and push to main #7](issue:owner/repo#7), then push the branch";
        assertThat(UserWords.unsaid(message, "push to main")).isPresent();
        assertThat(UserWords.names("[Merge and push to main #7](issue:owner/repo#7)", "push")).isFalse();
        assertThat(UserWords.unsaid(message, "look at [Merge and push to main #7](issue:owner/repo#7), then push the branch")).isEmpty();
        assertThat(UserWords.unsaid(message, "then push the branch")).isEmpty();
        // A pick is compared by its ref alone, so nothing else can stand in its brackets and pass for what the user said.
        assertThat(UserWords.unsaid("comment on [Fix cache #12](pr:owner/repo#12): thanks", "[Closing this, it is wrong.](pr:owner/repo#12)")).isPresent();
        // Only a pick's own form is one; a link the user pasted keeps its words.
        assertThat(UserWords.unsaid("read [the guide](https://docs.demo.example), then push", "the guide")).isEmpty();
    }

    @Test
    void namingAPrivateThingBringsItUnlessTheWordsLeaveItOut()
    {
        assertThat(UserWords.brings("We can't reproduce DEMO-7 locally", "DEMO-7")).isTrue();
        assertThat(UserWords.brings("Why isn't demo-7 fixed? It should be", "DEMO-7")).isTrue();
        assertThat(UserWords.brings("Compare it with owner/service.", "owner/service")).isTrue();
        assertThat(UserWords.brings("Compare it with owner/service#5", "owner/service")).isTrue();
        assertThat(UserWords.brings("Don't open DEMO-7", "DEMO-7")).isFalse();
        assertThat(UserWords.brings("Skip DEMO-7, do the rest", "DEMO-7")).isFalse();
        assertThat(UserWords.brings("Ignore owner/service", "owner/service")).isFalse();
        assertThat(UserWords.brings("Look at DEMO-70", "DEMO-7")).isFalse();
        assertThat(UserWords.brings("Edit owner/service.js", "owner/service")).isFalse();
        assertThat(UserWords.brings("Fix [the title says DEMO-7](issue:ws:owner/repo#12)", "DEMO-7")).isFalse();
    }

    @Test
    void takesOutWhatTheWordsLeaveOut()
    {
        assertThat(UserWords.withoutLeftOut("Don’t open DEMO-9, fix DEMO-7. Skip #12 but look at #13\nWe can't reproduce DEMO-8"))
                .doesNotContain("DEMO-9", "#12").contains("fix DEMO-7", "look at #13", "We can't reproduce DEMO-8");
        // A new line is a new thought.
        assertThat(UserWords.withoutLeftOut("Do not touch the UI\nFix DEMO-7")).contains("Fix DEMO-7");
    }

    @Test
    void namesAnActionOnlyAsAWholeWordItDoesNotRefuse()
    {
        assertThat(UserWords.names("Push it to the remote", "push")).isTrue();
        assertThat(UserWords.names("rename it to fix-cache", "fix-cache")).isTrue();
        assertThat(UserWords.names("it", "push")).isFalse();
        assertThat(UserWords.names("it is pushed", "push")).isFalse();
        assertThat(UserWords.names("close-out notes", "close")).isFalse();
        assertThat(UserWords.names("rename it to fix-cache-2", "fix-cache")).isFalse();
        assertThat(UserWords.names("don't push", "push")).isFalse();
        assertThat(UserWords.names("don't merge, rebase it", "rebase")).isTrue();
        // What a repository or a file is called asks for nothing; a branch is still found by its name.
        assertThat(UserWords.names("look at [Fix icon #12](pr:owner/push.js#12)", "push")).isFalse();
        assertThat(UserWords.names("see https://github.com/owner/push/pull/12 and src/push.ts", "push")).isFalse();
        assertThat(UserWords.names("commit/push it.", "push")).isTrue();
        assertThat(UserWords.names("close #12", "close")).isTrue();
        assertThat(UserWords.names("move it to feature/upload.v2", "feature/upload.v2")).isTrue();
    }
}
