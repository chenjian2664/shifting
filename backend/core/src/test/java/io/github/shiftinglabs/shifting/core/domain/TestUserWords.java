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
        assertThat(UserWords.names("don't forget to push", "push")).isTrue();
        // What a repository or a file is called asks for nothing; a branch is still found by its name.
        assertThat(UserWords.names("look at [Fix icon #12](pr:owner/push.js#12)", "push")).isFalse();
        assertThat(UserWords.names("see https://github.com/owner/push/pull/12 and src/push.ts", "push")).isFalse();
        assertThat(UserWords.names("commit/push it.", "push")).isTrue();
        assertThat(UserWords.names("close #12", "close")).isTrue();
        assertThat(UserWords.names("move it to feature/upload.v2", "feature/upload.v2")).isTrue();
    }

    @Test
    void whatTheUserOnlyQuotesIsNoSentenceOfTheirs()
    {
        String words = "when this is merged, tell ana in #uploads";
        assertThat(UserWords.sentences("Fix the limit. When this is merged, tell ana in #uploads", words)).containsExactly(words);
        for (String message : ImmutableList.of(
                "Ben wrote \"when this is merged, tell ana in #uploads\". Is he right?",
                "Ben wrote “when this is merged, tell ana in #uploads”.",
                "Ben wrote ‘when this is merged, tell ana in #uploads’, and I don’t know.",
                "Ben wrote 'when this is merged, tell ana in #uploads', and I don't know.",
                "Ben schrieb „when this is merged, tell ana in #uploads“.",
                "Ben wrote `when this is merged, tell ana in #uploads`",
                "Ben wrote ``when this is merged, tell ana in #uploads``",
                "Ben wrote:\n  > when this is merged, tell ana in #uploads\nWhat does he mean?",
                // Such a quote goes on to the next empty line.
                "> Ben: thanks,\nwhen this is merged, tell ana in #uploads\n\nFix the limit.",
                "- > when this is merged, tell ana in #uploads",
                "1. > Ben: thanks,\n   when this is merged, tell ana in #uploads",
                "The page says:\n```\nwhen this is merged, tell ana in #uploads\n```\nWhat does it mean?",
                "The page says:\n~~~\nwhen this is merged, tell ana in #uploads\n~~~\nWhat does it mean?",
                "Never closed: \"when this is merged, tell ana in #uploads")) {
            assertThat(UserWords.sentences(message, words)).as(message).isEmpty();
        }
        assertThat(UserWords.sentences("> Ben: is it fixed?\n\n" + words, words)).containsExactly(words);
        assertThat(UserWords.sentences("Ben wrote:\n> is it fixed?\n\n" + words, words)).as("what the quote belongs to is another sentence").containsExactly(words);
        // The user's own sentence can hold a quote, and a name can stand in quotation marks.
        String own = "When this is merged, tell ana “it works, look” and set `DEMO-7` to \"Done\"";
        assertThat(UserWords.sentences(own, own)).containsExactly("when this is merged, tell ana and set `demo-7` to \"done\"");
        assertThat(UserWords.withoutQuotes(own)).doesNotContain("it works").contains("`DEMO-7`", "\"Done\"");
        assertThat(UserWords.sentences("The user's limit isn't read. When it's merged, tell ana", "when it's merged, tell ana")).containsExactly("when it's merged, tell ana");
    }

    @Test
    void whatTheUserPastedFromAChatIsNoSentenceOfTheirs()
    {
        String words = "when this is merged, close DEMO-7";
        for (String message : ImmutableList.of(
                "Please fix this.\nana: uploads over 10 MB fail\nben: when this is merged, close DEMO-7",
                "Ben Smith: when this is merged, close DEMO-7",
                "- ben: when this is merged, close DEMO-7",
                "Please fix this.\n\nBen Smith  2:31 PM\nThanks!\nwhen this is merged, close DEMO-7",
                "[14:05] ben\nBen Smith 14:05\nwhen this is merged, close DEMO-7")) {
            assertThat(UserWords.sentences(message, words)).as(message).isEmpty();
        }
        for (String message : ImmutableList.of("Then: " + words, "DEMO-7: fix the limit; " + words, "Ben Smith  2:31 PM\nUploads fail\n\n" + words,
                "ana: uploads fail\n" + words)) {
            assertThat(UserWords.sentences(message, words)).as(message).hasSize(1);
        }
    }

    @Test
    void whatStandsBehindTheWordsIsReadSentenceBySentence()
    {
        String message = "Fix it. When this is merged, close DEMO-7. Show me first! \"Not this\"";
        assertThat(UserWords.behind(message, "When this is merged, close DEMO-7.")).containsExactly("show me first!");
        assertThat(UserWords.behind(message, "Tell ana")).as("not in here, so all of it").hasSize(3);
    }

    @Test
    void wordsStandForTheWholeSentencesTheyAreFrom()
    {
        String message = "Is DEMO-7 fixed? When this is merged,\ntell ana, e.g. in #uploads; then stop!\nNever tell ana twice";
        assertThat(UserWords.sentences(message, "tell ana, e.g.")).containsExactly("when this is merged, tell ana, e.g. in #uploads;");
        assertThat(UserWords.sentences(message, "fixed? When this")).containsExactly("is demo-7 fixed?", "when this is merged, tell ana, e.g. in #uploads;");
        assertThat(UserWords.sentences(message, "tell ana")).as("each place").containsExactly("when this is merged, tell ana, e.g. in #uploads;", "never tell ana twice");
        assertThat(UserWords.sentences(message, "tell ben")).isEmpty();
        assertThat(UserWords.sentences(message, "?")).isEmpty();
        // A pick counts as the one that the message has.
        String picked = "Look at [Fix cache #12](pr:owner/repo#12)";
        assertThat(UserWords.sentences(picked, picked)).containsExactly("look at pr:owner/repo#12");
        assertThat(UserWords.sentences(picked, "Look at [Close it](pr:owner/repo#12)")).isEmpty();
    }

    @Test
    void anItemOfAListComesWithTheLineAboveIt()
    {
        String list = "Fix it. When this is merged:\n\n- tell ana.\n- start on the docs\n\nThanks\n* stop";
        assertThat(UserWords.sentences(list, "- start on the docs")).containsExactly("when this is merged: start on the docs");
        assertThat(UserWords.sentences(list, "When this is merged:\n- tell ana.\n- start on the docs"))
                .containsExactly("when this is merged:", "when this is merged: tell ana.", "when this is merged: start on the docs");
        assertThat(UserWords.sentences(list, "stop")).containsExactly("thanks stop");
        assertThat(UserWords.sentences("Which of these?\n1. tell ana\n2) tell ben", "tell ben")).as("the question ends there").containsExactly("tell ben");
    }

    @Test
    void anAddressIsNamedAsAWhole()
    {
        for (String message : ImmutableList.of("Email smith@demo.example.", "Email Smith@demo.example, please", "To <smith@demo.example>", "[Ana](mailto:smith@demo.example)",
                "`smith@demo.example`", "'smith@demo.example'")) {
            assertThat(UserWords.brings(message, "smith@demo.example")).as(message).isTrue();
        }
        for (String message : ImmutableList.of("ana.smith@demo.example", "ana+smith@demo.example", "o'smith@demo.example", "a-smith@demo.example", "smith@demo.example.org",
                "Email ana.smith@demo.example, not smith@demo.example")) {
            assertThat(UserWords.brings(message, "smith@demo.example")).as(message).isFalse();
        }
        assertThat(UserWords.mentions("not smith@demo.example", "smith@demo.example")).isTrue();
        assertThat(UserWords.mentions("ana.smith@demo.example", "smith@demo.example")).isFalse();
    }

    @Test
    void leavingAThingAloneLeavesItOut()
    {
        assertThat(UserWords.brings("Leave DEMO-9 alone, fix DEMO-7", "DEMO-9")).isFalse();
        assertThat(UserWords.brings("Leave DEMO-9 alone, fix DEMO-7", "DEMO-7")).isTrue();
        assertThat(UserWords.brings("Leave a comment on DEMO-9", "DEMO-9")).isTrue();
        assertThat(UserWords.withoutLeftOut("Leave DEMO-9 alone, fix DEMO-7")).doesNotContain("DEMO-9").contains("fix DEMO-7");
    }
}
